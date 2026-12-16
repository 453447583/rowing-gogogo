// 诊断浏览器实际加载到的赛艇 GLB：面数 / 贴图尺寸 / 网络返回体积 / 缓存命中。
//   BOAT=rower|skiff|dolphin WB_URL=http://127.0.0.1:3000/ node tests/boat_model_diagnose.mjs
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/model-diag-${stamp}`);
const port = 9970 + (Number(stamp.slice(-2)) % 20);
const url = process.env.WB_URL || 'http://127.0.0.1:3000/';
const boat = process.env.BOAT || 'rower';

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
  while (Date.now() - t0 < t) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('timeout ' + u);
}
async function waitFor(expr, t = 45000) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < t) { last = val(await evaluate(expr)); if (last) return last; await sleep(250); }
  throw new Error('timeout ' + expr + ' last=' + JSON.stringify(last));
}

async function enter(token) {
  await cdp('Page.navigate', { url });
  await sleep(1200);
  await evaluate(seedExpr({ name: '模型诊断探针', token }));
  await cdp('Page.reload');
  await sleep(1600);
  await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 25000);
  await evaluate(seedExpr({ name: '模型诊断探针', token }));
  await evaluate(`document.querySelector('#btn-solo').click(); 1`);
  try { await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 6000); }
  catch {
    console.log('  debug=' + val(await evaluate(`JSON.stringify({tok:String(localStorage.getItem('rr-account-token')||'').slice(0,8),lobby:document.querySelector('#lobby')?.className,dialogs:[...document.querySelectorAll('.wood-dialog')].map(e=>e.className)})`)));
    await evaluate(seedExpr({ name: '模型诊断探针', token }));
    await evaluate(`document.querySelector('#btn-solo').click(); 1`);
    await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 20000);
  }
}

async function main() {
  await waitJson(`http://127.0.0.1:${port}/json/version`);
  const target = (await waitJson(`http://127.0.0.1:${port}/json/list`)).find((t) => t.type === 'page');
  ws = new (await import('ws')).default(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p.resolve(m.result || m); }
  });
  await cdp('Runtime.enable');
  const token = await ensureTestAccount('http://127.0.0.1:3000', '模型诊断探针');
  if (!token) throw new Error('no token');
  await enter(token);

  await evaluate(`document.querySelector('#btn-lobby-boat').click(); 1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="${boat}"]')`, 20000);
  await evaluate(`document.querySelector('#lobby-pick-body [data-boat="${boat}"]').click(); 1`);
  await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click(); 1`);
  await evaluate(`document.querySelector('#btn-start-race').click(); 1`);
  await waitFor(`!!window.__game?.localBoat?.modelRoot`, 60000);

  const out = val(await evaluate(`(() => {
    const g = window.__game, b = g.localBoat;
    let tris = 0, meshes = 0, tex = [];
    b.modelRoot.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const geo = o.geometry;
      tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m?.map?.image) tex.push([m.map.image.width, m.map.image.height]);
      }
    });
    const res = performance.getEntriesByType('resource')
      .filter((r) => /boat_(speedboat|redcar|flycar)\.glb/.test(r.name))
      .map((r) => ({ name: r.name.split('/').pop(), transfer: r.transferSize,
        decoded: r.decodedBodySize, dur: Math.round(r.duration) }));
    return JSON.stringify({ id: b.def?.id, src: b.def?.model, tris, meshes, tex,
      fallbackHidden: b.fallbackHull ? !b.fallbackHull.visible : null, res });
  })()`));
  console.log(out);
}
main().catch((e) => { console.error('FAIL', e.message); process.exitCode = 1; }).finally(async () => {
  try { ws?.close(); } catch {}
  if (child.pid) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
});
