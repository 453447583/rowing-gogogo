// 程序化素材清零第一批验收：9 条替代音真正解码 + 13 枚图标可加载/可解码。
// 运行：node tests/proc_batch1_probe.mjs
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/proc-batch1-' + Date.now());
const port = 9631, httpPort = 5231;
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

const SOUNDS = ['gridIgnition', 'lap', 'incoming_alert', 'uiOpen', 'uiClose', 'win', 'lose', 'countdown', 'countdownGo'];
const ICONS = [
  ...['all', 'ad', 'as', 'ap', 'hp', 'mp', 'tank', 'ms', 'passive'].map((id) => `/icons/arena/filter_${id}.png`),
  ...['trajectory', 'burst', 'survival', 'tempo'].map((id) => `/icons/hex/category_${id}.png`),
];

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
      if (/texImage2D|getParameter|WebGL/i.test(msg)) return;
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
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await ev(expr); if (last) return last; await wait(200); }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await cdp('Runtime.enable');
  await wait(1200);
  await waitFor('!!window.__audio && typeof window.__audio.unlock === "function"', 25000, 'audio');
  await ev('window.__audio.unlock()');
  await waitFor(SOUNDS.map((k) => `window.__audio.sfxBuffers.has('${k}')`).join(' && '), 40000, '9 sample decode');
  const audioInfo = JSON.parse(await ev(`(function(){
    const a = window.__audio, out = {};
    for (const k of ${JSON.stringify(SOUNDS)}) { const b = a.sfxBuffers.get(k); out[k] = b ? +b.duration.toFixed(2) : 0; }
    return JSON.stringify(out);
  })()`));
  ok(Object.keys(audioInfo).length === 9 && Object.values(audioInfo).every((d) => d > 0.1),
    '9 条替代音全部解码成 buffer', audioInfo);

  const iconResult = JSON.parse(await ev(`(async function(){
    const urls = ${JSON.stringify(ICONS)};
    const out = [];
    for (const u of urls) {
      const r = await fetch(u);
      const b = await r.blob();
      const url = URL.createObjectURL(b);
      const img = new Image();
      await new Promise((res) => { img.onload = res; img.onerror = res; img.src = url; });
      out.push({ u, status: r.status, w: img.naturalWidth, h: img.naturalHeight, bytes: b.size });
      URL.revokeObjectURL(url);
    }
    return JSON.stringify(out);
  })()`));
  ok(iconResult.every((r) => r.status === 200 && r.w === 64 && r.h === 64),
    '13 枚图标 HTTP 200 且解码为 64×64', iconResult.filter((r) => r.status !== 200 || r.w !== 64));
  ok(errors.length === 0, '无 JS 异常', errors.slice(0, 3));
  console.log('\nPROC BATCH1 PASS');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child);
  killTree(server);
}
