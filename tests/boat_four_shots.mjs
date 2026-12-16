// 四艘精致版赛艇视觉探针：大厅近景（关掉氮气/粒子）+ 赛道第三人称。
//   node tests/boat_four_shots.mjs
//   BOATS=vintage,falcon,longship,titan WB_URL=http://127.0.0.1:5199/ node ...
// 输出：shots/verify/boat4_<id>_show.png / _race.png
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/boat4-${stamp}`);
const port = 9910 + (Number(stamp.slice(-2)) % 60);
const url = process.env.WB_URL || 'http://127.0.0.1:5199/';
const shots = path.resolve('shots/verify');
const BOATS = (process.env.BOATS || 'vintage,falcon,longship,titan').split(',');
const NOMAP = process.env.NOMAP === '1'; // 诊断：关掉贴图看亮点是否来自几何/法线
const NOSHADOW = process.env.NOSHADOW === '1'; // 诊断：关掉船体投影/受影
const child = spawn(edge, [
  ...(process.env.SWIFTSHADER === '1' ? ['--headless', '--no-sandbox', '--disable-gpu'] : ['--headless=new', '--no-sandbox', '--use-angle=d3d11']),
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map(); const jsErrors = [];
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
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < timeout) {
    last = val(await evaluate(expr)); if (last) return last;
    await sleep(250);
  }
  throw new Error(`timeout ${expr} last=${JSON.stringify(last)}`);
}
async function clipShot(name) {
  const box = val(await evaluate(`(() => { const e=document.querySelector('#lobby-stage .lobby-stage-canvas') || document.getElementById('boat-stage-canvas'); if(!e) return null; const r=e.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}; })()`));
  if (!box || box.width < 100) throw new Error('展示台 canvas 未找到');
  const s = await cdp('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } }, 60000);
  if (!s?.data) throw new Error('截图无数据');
  const buf = Buffer.from(s.data, 'base64');
  await fs.writeFile(path.join(shots, name), buf);
  return buf.length;
}

async function main() {
  await fs.mkdir(shots, { recursive: true });
  await waitJson(`http://127.0.0.1:${port}/json/version`);
  const target = (await waitJson(`http://127.0.0.1:${port}/json/list`)).find((t) => t.type === 'page');
  ws = new (await import('ws')).default(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.method === 'Runtime.exceptionThrown') jsErrors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || 'exception');
    if (m.method === 'Runtime.consoleAPICalled' && (process.env.DEBUGLOG === '1' || m.params.type === 'error')) jsErrors.push(`[${m.params.type}] ` + m.params.args?.map((a) => a.value || a.description).join(' '));
    if (m.method === 'Network.loadingFailed' && process.env.DEBUGLOG === '1') jsErrors.push('[net] ' + m.params.errorText + ' ' + m.params.type);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p.resolve(m.result || m); }
  });
  await cdp('Runtime.enable');
  if (process.env.DEBUGLOG === '1') await cdp('Network.enable');
  const token = await ensureTestAccount('http://127.0.0.1:3000', '赛艇视觉探针');
  if (!token) throw new Error('拿不到测试账号 token');

  for (const id of BOATS) {
    await cdp('Page.navigate', { url });
    await sleep(900);
    await evaluate(seedExpr({ name: '赛艇视觉探针', token }));
    await cdp('Page.reload');
    await sleep(1500);
    await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 60000);
    await evaluate(seedExpr({ name: '赛艇视觉探针', token }));
    await evaluate(`document.querySelector('#btn-solo').click(); 1`);
    await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 25000);
    await waitFor(`!!window.__showcase`, 40000);
    await evaluate(`document.querySelector('#btn-lobby-boat').click(); 1`);
    await waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="${id}"]')`, 20000);
    await evaluate(`document.querySelector('#lobby-pick-body [data-boat="${id}"]').click(); 1`);
    await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click(); 1`);
    await waitFor(`window.__showcase?.boatId === '${id}' && !!window.__showcase?.model`, 60000);
    // 关掉氮气/环境粒子，近景只检查模型本身
    await evaluate(`(() => { const s=window.__showcase; if (s.fx?.attached) for (const k of Object.keys(s.fx.attached)) s.fx.stopAttached(k); try { s.fx?.ctx?.stopAll(); } catch {} s.nitroOn=false; s.nitroT=99; if (s.particles) s.particles.visible=false; return 1; })()`);
    await sleep(700);
    const showInfo = val(await evaluate(`(() => { const s=window.__showcase; let meshes=0, mats=0;
      s.model?.traverse(o=>{ if(o.isMesh){meshes++; if(o.material) mats++;} });
      return JSON.stringify({ id:s.boatId, meshes, mats }); })()`));
    const showBytes = await clipShot(`boat4_${id}_show.png`);

    await evaluate(`document.querySelector('#btn-start-race').click(); 1`);
    await waitFor(`!!window.__game?.localBoat?.modelRoot`, 50000);
    const raceInfo = val(await evaluate(`(() => {
      const g=window.__game, b=g.localBoat; g.phase='racing'; g.countdownLeft=0; b.speed=0; b.vel.set(0,0);
      if (${NOMAP ? '1' : '0'}) (b.model || b.modelRoot)?.traverse(o => { if (o.isMesh && o.material) { const ms=Array.isArray(o.material)?o.material:[o.material]; for(const m of ms){ if(m.map) m.map=null; if(m.normalMap) m.normalMap=null; m.needsUpdate=true; } } });
      if (${NOSHADOW ? '1' : '0'}) (b.model || b.modelRoot)?.traverse(o => { if (o.isMesh) { o.castShadow=false; o.receiveShadow=false; } });
      for(let i=0;i<16;i++) g.post.render(1/60);
      let box=null; if (typeof THREE!=='undefined') { const u=new THREE.Box3().setFromObject(b.model||b.group||b.mesh); const s=u.getSize(new THREE.Vector3()); box={w:+s.x.toFixed(2),h:+s.y.toFixed(2),l:+s.z.toFixed(2)}; }
      return JSON.stringify({ boat:b.def?.id, name:b.def?.name, src:b.def?.model, loaded:!!b.modelRoot, fallbackHidden:b.fallbackHull?!b.fallbackHull.visible:null, box });
    })()`));
    await sleep(400);
    const png = val(await evaluate(`(() => { const c=document.querySelector('canvas'); for(let i=0;i<4;i++) window.__game.post.render(1/60); return c.toDataURL('image/png'); })()`));
    if (!png?.startsWith('data:image/png;base64,')) throw new Error(id + ' 赛道截图失败');
    const raceBuf = Buffer.from(png.split(',')[1], 'base64');
    await fs.writeFile(path.join(shots, `boat4_${id}_race${NOMAP ? '_nomap' : ''}${NOSHADOW ? '_noshadow' : ''}.png`), raceBuf);
    console.log(`  ${id}: show=${showInfo} (${showBytes}B) | race=${raceInfo} (${raceBuf.length}B)`);
  }
}
main().catch(async (e) => {
  console.error('FAIL', e.message);
  console.error('页面错误:', JSON.stringify(jsErrors.slice(-8)));
  if (ws) {
    const info = val(await evaluate(`JSON.stringify({url:location.href,ready:document.readyState,lobby:document.querySelector('#lobby')?.className,showcase:typeof window.__showcase,game:typeof window.__game,btn:!!document.querySelector('#btn-solo')?.onclick})`).catch(() => null));
    console.error('页面状态:', info);
  }
  process.exitCode = 1;
}).finally(async () => {
  try { ws?.close(); } catch {}
  if (child.pid) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
});
