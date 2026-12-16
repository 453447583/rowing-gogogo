// 判断赤焰号展示台的白色粉尘是模型贴图问题，还是氮气特效粒子。
//   node tests/boat_dust_probe.mjs
// 输出：shots/verify/dust_fx_on.png / dust_fx_off.png
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/boat-dust-${stamp}`);
const port = 9990 + (Number(stamp.slice(-2)) % 10);
const url = process.env.WB_URL || 'http://127.0.0.1:3000/';
const shots = path.resolve('shots/verify');
const child = spawn(edge, [
  '--headless', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });
let ws; let seq = 0; const pending = new Map();
const cdp = (m, p = {}, timeout = 90000) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + m)); }, timeout);
    pending.set(id, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = (e) => cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
const val = (r) => r?.result?.value ?? r?.exceptionDetails?.exception?.description;
async function waitJson(u, t = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < t) { try { const r = await fetch(u); if (r.ok) return r.json(); } catch {} await sleep(150); }
  throw new Error('timeout ' + u);
}
async function waitFor(expr, t = 45000) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < t) { last = val(await evaluate(expr)); if (last) return last; await sleep(250); }
  throw new Error('timeout ' + expr + ' last=' + JSON.stringify(last));
}
async function shot(name) {
  const box = val(await evaluate(`(() => { const e=document.querySelector('#lobby-stage .lobby-stage-canvas') || document.getElementById('boat-stage-canvas'); const r=e.getBoundingClientRect();
    return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}; })()`));
  console.log('  clip=' + JSON.stringify(box));
  const s = await cdp('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } }, 60000);
  if (!s?.data) throw new Error('screenshot 无数据: ' + JSON.stringify(s).slice(0, 200));
  const buf = Buffer.from(s.data, 'base64');
  await fs.writeFile(path.join(shots, name), buf);
  console.log('  → shots/verify/' + name + ' ' + buf.length + 'B');
}

async function main() {
  await fs.mkdir(shots, { recursive: true });
  await waitJson(`http://127.0.0.1:${port}/json/version`);
  const target = (await waitJson(`http://127.0.0.1:${port}/json/list`)).find((t) => t.type === 'page');
  ws = new (await import('ws')).default(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p.resolve(m.result || m); }
  });
  await cdp('Runtime.enable');
  const token = await ensureTestAccount('http://127.0.0.1:3000', '粉尘探针');
  if (!token) throw new Error('no token');
  await cdp('Page.navigate', { url });
  await sleep(1200);
  await evaluate(seedExpr({ name: '粉尘探针', token }));
  await cdp('Page.reload');
  await sleep(1600);
  try { await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 90000); }
  catch {
    console.log('  debug=' + val(await evaluate(`JSON.stringify({ready:document.readyState,url:location.href,btn:!!document.querySelector('#btn-solo'),scripts:[...document.scripts].map(s=>s.src).slice(0,3)})`)));
    throw new Error('页面未初始化');
  }
  await evaluate(seedExpr({ name: '粉尘探针', token }));
  await evaluate(`document.querySelector('#btn-solo').click(); 1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 30000);
  await waitFor(`!!window.__showcase?.model`, 40000);
  await evaluate(`document.querySelector('#btn-lobby-boat').click(); 1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="rower"]')`, 20000);
  await evaluate(`document.querySelector('#lobby-pick-body [data-boat="rower"]').click(); 1`);
  await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click(); 1`);
  await waitFor(`window.__showcase?.boatId === 'rower'`, 30000);
  // 等氮气点火，复现用户截图的状态
  try { await waitFor(`!!window.__showcase?.nitroOn`, 30000); }
  catch {
    await evaluate(`(() => { const s=window.__showcase; s.nitroOn=true; s.nitroT=0; s.nitroK=0; return 1; })()`);
    await waitFor(`!!window.__showcase?.nitroOn`, 10000);
  }
  await sleep(250);
  console.log('  特效开：' + val(await evaluate(`JSON.stringify({boat:window.__showcase.boatId,nitro:window.__showcase.nitroOn,attached:Object.keys(window.__showcase.fx?.attached||{})})`)));
  console.log('  meshes=' + val(await evaluate(`(() => { const a=[]; window.__showcase.modelRoot?.traverse(o=>{if(o.isMesh)a.push([o.name||'',o.material?.name||'',o.geometry?.index?.count||o.geometry?.attributes?.position?.count||0]);}); return JSON.stringify(a); })()`)));
  await shot('dust_fx_on.png');
  await evaluate(`(() => { const s=window.__showcase;
    for (const k of Object.keys(s.fx?.attached||{})) s.fx.stopAttached(k);
    try { s.fx.ctx.stopAll(); } catch {}
    s.nitroOn=false; s.nitroT=99;
    if (s.particles) s.particles.visible=false;
    return 1; })()`);
  await sleep(500);
  console.log('  特效关：' + val(await evaluate(`JSON.stringify({attached:Object.keys(window.__showcase.fx?.attached||{})})`)));
  await shot('dust_fx_off.png');
  // 展示台会缓慢环绕，隔一会儿再截一张：正前/侧后都要确认没有粉尘
  await sleep(2600);
  await shot('dust_fx_off_alt.png');
}
main().catch((e) => { console.error('FAIL', e.message); process.exitCode = 1; }).finally(async () => {
  try { ws?.close(); } catch {}
  if (child.pid) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
});
