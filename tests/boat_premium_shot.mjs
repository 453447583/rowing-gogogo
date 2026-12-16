// 三艘精致版赛艇替换后的实机截图：赤焰号 rower / 绯鲨号 skiff / 流光号 dolphin
//   node tests/boat_premium_shot.mjs     （先起 5199 + 3000）
// 输出：shots/verify/boat_premium_<id>.png
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/boat-premium-${stamp}`);
const port = 9950 + (Number(stamp.slice(-2)) % 40);
const url = process.env.WB_URL || 'http://127.0.0.1:5199/';
const shots = path.resolve('shots/verify');
const BOATS = ['rower', 'skiff', 'dolphin'];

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
const evaluate = (expression) => cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
const val = (r) => r?.result?.value ?? r?.exceptionDetails?.exception?.description;
async function waitJson(u, timeout = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('timeout ' + u);
}
async function waitFor(expr, timeout = 45000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    last = val(await evaluate(expr));
    if (last) return last;
    await sleep(250);
  }
  throw new Error('timeout ' + expr + ' last=' + JSON.stringify(last));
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
  const token = await ensureTestAccount('http://127.0.0.1:3000', '赛艇截图探针');
  if (!token) throw new Error('拿不到测试账号 token');

  for (const id of BOATS) {
    await cdp('Page.navigate', { url });
    await sleep(900);
    await evaluate(seedExpr({ name: '赛艇截图探针', token }));
    await cdp('Page.reload');
    await sleep(1700);
    // 再种一次 token：页面启动时的 /auth/session 异步校验偶尔会把它清掉
    await evaluate(seedExpr({ name: '赛艇截图探针', token }));
    await evaluate(`document.querySelector('#btn-solo').click(); 1`);
    await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 25000);
    await evaluate(`document.querySelector('#btn-lobby-boat').click(); 1`);
    await waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="${id}"]')`, 20000);
    await evaluate(`document.querySelector('#lobby-pick-body [data-boat="${id}"]').click(); 1`);
    await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click(); 1`);
    await evaluate(`document.querySelector('#btn-start-race').click(); 1`);
    await waitFor(`!!window.__game?.localBoat`, 50000);
    await waitFor(`!!window.__game?.localBoat?.modelRoot`, 40000);
    const info = val(await evaluate(`(() => {
      const g = window.__game, b = g.localBoat;
      g.phase='racing'; g.countdownLeft=0; b.speed=0; b.vel.set(0,0);
      for (let i=0;i<16;i++) g.post.render(1/60);
      const m = b.model || b.group || b.mesh;
      let box = null;
      if (m && typeof THREE !== 'undefined') { const u = new THREE.Box3().setFromObject(m); const s = u.getSize(new THREE.Vector3());
        box = { w: +s.x.toFixed(2), h: +s.y.toFixed(2), l: +s.z.toFixed(2) }; }
      return JSON.stringify({ boat: b.def?.id, modelSrc: b.def?.model, loaded: !!b.modelRoot,
        fallbackHidden: b.fallbackHull ? !b.fallbackHull.visible : null, box });
    })()`));
    await sleep(400);
    const png = val(await evaluate(`(() => {
      const c = document.querySelector('canvas');
      for (let i=0;i<4;i++) window.__game.post.render(1/60);
      return c.toDataURL('image/png');
    })()`));
    if (!png || !png.startsWith('data:image/png;base64,')) throw new Error(id + ' 截图失败');
    const buf = Buffer.from(png.split(',')[1], 'base64');
    await fs.writeFile(path.join(shots, `boat_premium_${id}.png`), buf);
    console.log(`  ${id}: ${info} → shots/verify/boat_premium_${id}.png (${buf.length}B)`);
  }
}
main().catch((e) => { console.error('FAIL', e.message); process.exitCode = 1; }).finally(async () => {
  try { ws?.close(); } catch {}
  if (child.pid) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
});
