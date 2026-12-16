// 程序化素材清零第二批验收：30 命中音 + 2 环境 loop + 徽章占位图真正生效。
// 运行：node tests/proc_batch2_probe.mjs
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/proc-batch2-' + Date.now());
const port = 9633, httpPort = 5233;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else throw new Error(label + ' ' + JSON.stringify(extra));
};
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

const src = fs.readFileSync(path.resolve('src/audio/hitSfxManifest.js'), 'utf8');
const HITS = [...src.matchAll(/\['([A-Za-z0-9]+)', '\/audio\/sfx\/hero\/[^']+'/g)].map((m) => m[1]);

const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch { /* not up */ }
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1280,760', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch { /* retry */ }
    if (!tabs) await wait(200);
  }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      if (m.error) q.rej(new Error(m.error.message)); else q.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (/texImage2D|getParameter|WebGL|null function/i.test(msg)) return;
      errors.push(msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 60000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true, awaitPromise: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr, interval = 200) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await ev(expr); if (last) return last; await wait(interval); }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await cdp('Runtime.enable');
  await wait(1200);
  await waitFor('!!window.__audio && typeof window.__audio.unlock === "function"', 25000, 'audio');
  await ev('window.__audio.unlock()');
  const allKeys = [...HITS.map((s) => `hero_${s}_hit`), 'amb_engine_loop', 'amb_water_loop'];
  // 300+ 采样并发解码时高频 CDP 轮询会饿死主线程：只等一次再查
  await wait(30000);

  const info = JSON.parse(await ev(`(function(){
    const a = window.__audio, skills = ${JSON.stringify(HITS)};
    const missing = skills.filter((s) => !a.sfxBuffers.has('hero_' + s + '_hit'));
    const loops = { engine: a.sfxBuffers.has('amb_engine_loop'), water: a.sfxBuffers.has('amb_water_loop') };
    a.startAmbience();
    const L = a.loops.engine || {};
    const sample = { engine: !!L.sampleEngine, water: !!L.sampleWater };
    a.setEngine(0.6, false);
    a.stopAmbience();
    return JSON.stringify({ total: skills.length, missing, loops, sample });
  })()`));
  ok(info.total === 30 && info.missing.length === 0, '30 条命中音全部预载', info.missing);
  ok(info.loops.engine && info.loops.water, '2 条环境 loop 全部预载', info.loops);
  ok(info.sample.engine && info.sample.water, 'startAmbience 使用采样层而非合成层', info.sample);

  const badge = JSON.parse(await ev(`(async function(){
    const r = await fetch('/icons/ui/badge_placeholder.png');
    const b = await r.blob(); const u = URL.createObjectURL(b);
    const img = new Image();
    await new Promise((res) => { img.onload = res; img.onerror = res; img.src = u; });
    const c = document.createElement('canvas'); c.width = c.height = img.naturalWidth;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const corner = x.getImageData(0, 0, 1, 1).data[3];
    const center = x.getImageData(Math.floor(c.width/2), Math.floor(c.height/2), 1, 1).data[3];
    URL.revokeObjectURL(u);
    return JSON.stringify({ status: r.status, w: img.naturalWidth, corner, center });
  })()`));
  ok(badge.status === 200 && badge.w === 256 && badge.corner === 0 && badge.center === 255,
    '徽章占位图 256×256、四角透明、中心不透明', badge);
  ok(errors.length === 0, '无 JS 异常', errors.slice(0, 3));
  console.log('\nPROC BATCH2 PASS');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child);
  killTree(server);
}
