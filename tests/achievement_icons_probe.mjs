// 2026-12-14 成就图标 40 张验收：文件名/规格/唯一性 + 浏览器真实解码 + 透明底。
// 运行：node tests/achievement_icons_probe.mjs
//
// 覆盖：
//   ① 40 个成就 id 与文件名一一对应（不缺、不多）
//   ② PNG IHDR = 256×256 / 8bit RGBA，40 个 md5 全不同
//   ③ achIconSrc() 对 40 条全部返回真图路径（不再回落旧占位）
//   ④ 浏览器逐张解码成功、naturalWidth=256、四角 alpha=0
//   ⑤ 无 JS 异常
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import WebSocket from 'ws';

const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

// ---- 静态检查 ----
const { ACHIEVEMENTS, achIconSrc } = await import('../src/data/achievements.js');
const dir = path.resolve('public/icons/achievements');
const ids = ACHIEVEMENTS.map((a) => a.id);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
console.log('① 成就图标静态检查');
ok(files.length === 40, `目录里 40 张 PNG（实际 ${files.length}）`);
const names = files.map((f) => path.basename(f, '.png')).sort();
ok(JSON.stringify(names) === JSON.stringify([...ids].sort()), '40 个文件名与成就 id 一一对应（不缺、不多）');
const badPng = [];
const hashes = new Set();
for (const f of files) {
  const b = fs.readFileSync(path.join(dir, f));
  if (b.subarray(1, 4).toString() !== 'PNG') badPng.push({ f, why: 'not png' });
  else {
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    if (w !== 256 || h !== 256 || b[24] !== 8 || b[25] !== 6) badPng.push({ f, w, h, depth: b[24], type: b[25] });
  }
  hashes.add(crypto.createHash('md5').update(b).digest('hex'));
}
ok(badPng.length === 0, `40 张都是 256×256 / 8bit RGBA${badPng.length ? '：' + JSON.stringify(badPng.slice(0, 3)) : ''}`);
ok(hashes.size === 40, `40 张互不重复（唯一 md5 ${hashes.size}）`);
const notReal = ACHIEVEMENTS.filter((a) => achIconSrc(a) !== `/icons/achievements/${a.id}.png`);
ok(notReal.length === 0, `achIconSrc 40 条全指向真图${notReal.length ? '：' + JSON.stringify(notReal.slice(0, 3)) : ''}`);

// ---- 浏览器解码 ----
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/ach-icons-' + Date.now());
const port = 9597, httpPort = 5197;
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch { /* not up yet */ }
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11', '--no-proxy-server',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=800,600',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch { /* retry */ }
    if (!tabs) await wait(200);
  }
  if (!tabs) fail('无头浏览器没起来');
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      if (m.error) q.rej(new Error(m.error.message)); else q.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push((d.exception?.description || d.text || '').split('\n')[0]);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 120000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  for (let i = 0; i < 60; i++) {
    const r = await cdp('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (r.result?.value === 'complete') break;
    await wait(200);
  }
  console.log('\n② 浏览器真实解码');
  const rows = await cdp('Runtime.evaluate', {
    expression: `(async () => {
      const ids = ${JSON.stringify(ids)};
      const out = [];
      for (const id of ids) {
        const img = new Image();
        img.src = '/icons/achievements/' + id + '.png';
        await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('404/decode: ' + id)); });
        const c = document.createElement('canvas'); c.width = 8; c.height = 8;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 8, 8);
        const d = g.getImageData(0, 0, 8, 8).data;
        out.push({ id, w: img.naturalWidth, h: img.naturalHeight,
          corner: [d[3], d[(7 * 8 + 7) * 4 + 3]] });
      }
      return out;
    })()`,
    returnByValue: true, awaitPromise: true,
  });
  if (rows.exceptionDetails) fail('页面求值失败：' + (rows.exceptionDetails.exception?.description || ''));
  const list = rows.result.value;
  ok(list.length === 40, `40 张全部下载并解码成功（实际 ${list.length}）`);
  ok(list.every((r) => r.w === 256 && r.h === 256), '40 张 naturalWidth/Height 都是 256');
  const opaque = list.filter((r) => r.corner.some((a) => a !== 0));
  ok(opaque.length === 0, `40 张四角 alpha=0（真透明底）${opaque.length ? '：' + JSON.stringify(opaque.slice(0, 3)) : ''}`);
  console.log('   样例:', list.slice(0, 4).map((r) => `${r.id}(${r.w},alpha${r.corner[0]})`).join(' / '));
  ok(errors.length === 0, `无 JS 异常（${errors.length}）${errors.length ? '：' + errors[0] : ''}`);
  console.log('\nACHIEVEMENT_ICONS_PROBE DONE');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child); killTree(server);
}
