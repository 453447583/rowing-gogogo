// 8 艘船驾驶座/骑脖子验收：逐船截图并拼成对照图。
//   node tests/boat_seats_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/boat-seats-' + Date.now());
const cdpPort = 9460 + Math.floor(Math.random() * 30);
const httpPort = 5174;
const outDir = path.resolve('shots/verify/boat_seats');
fs.mkdirSync(outDir, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const BOATS = (process.env.BOATS || 'rower,skiff,falcon,titan,dolphin,vintage,longship,cow').split(',');
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  env: { ...process.env, PORT: String(httpPort) }, stdio: 'ignore',
});
let child, ws;
try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch(`http://127.0.0.1:${httpPort}/`)).ok; } catch {}
    if (!ready) await wait(200);
  }
  if (!ready) throw new Error('静态服务未就绪');
  child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--window-size=1280,760', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
  }
  if (!tabs) throw new Error('CDP 未就绪');
  ws = new WebSocket((tabs.find(t => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let seq = 0; const pending = new Map();
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); }
  });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
  const ev = async expr => (await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr});}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true }))?.result?.value;
  const nap = ms => cdp('Runtime.evaluate', { expression: `new Promise(r=>setTimeout(r,${ms}))`, awaitPromise: true });
  const waitFor = async (expr, label, ms = 40000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) { last = await ev(expr); if (last === true) return true; await nap(250); }
    throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
  };
  const token = await ensureTestAccount('http://127.0.0.1:3000', '座位探针', 'sail123456');
  if (!token) throw new Error('需要 3000 服务提供测试 token');
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '座位探针', token }) });
  await cdp('Page.reload', { ignoreCache: true });

  const tiles = [];
  for (const id of BOATS) {
    await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', '主菜单');
    await ev('document.querySelector("#btn-solo").click()');
    await waitFor('!document.querySelector("#lobby")?.classList.contains("hidden")', '大厅');
    await ev('document.querySelector("#btn-lobby-boat").click()');
    await waitFor(`!!document.querySelector('[data-boat="${id}"]')`, '选艇抽屉');
    await ev(`document.querySelector('[data-boat="${id}"]').click()`);
    await ev('(function(){const c=document.querySelector("#btn-lobby-pick-close");if(c)c.click();return 1})()');
    await ev('document.querySelector("#btn-start-race").click()');
    await waitFor(`window.__game?.localBoat?.def?.id === "${id}"`, '开赛');
    await waitFor('[...window.__game.characterRigs.values()].some(r=>r.loaded && r.root?.parent)', '角色挂载');
    await nap(700);
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    const raw = Buffer.from(shot.data, 'base64');
    const file = path.join(outDir, `${id}.png`);
    fs.writeFileSync(file, raw);
    const meta = await sharp(raw).metadata();
    const tile = await sharp(raw)
      .extract({ left: Math.round(meta.width * 0.36), top: Math.round(meta.height * 0.42), width: Math.round(meta.width * 0.28), height: Math.round(meta.height * 0.5) })
      .resize(420, 360).png().toBuffer();
    tiles.push({ id, tile });
    console.log('  shot', id);
    await cdp('Page.reload', { ignoreCache: true });
    await nap(1200);
  }
  const cellW = 420, cellH = 392;
  const sheet = sharp({ create: { width: cellW * 4, height: cellH * 2, channels: 4, background: '#1b2333' } });
  const composites = [];
  for (let i = 0; i < tiles.length; i++) {
    composites.push({ input: tiles[i].tile, left: (i % 4) * cellW, top: Math.floor(i / 4) * cellH + 32 });
  }
  await sheet.composite(composites).png().toFile(path.resolve('shots/verify/boat_seats_sheet.png'));
  console.log('OK sheet: shots/verify/boat_seats_sheet.png');
} catch (err) {
  console.error('PROBE ERROR', err?.message || err);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { child?.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
