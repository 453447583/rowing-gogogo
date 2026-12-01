// 天梯第 10 层「辉夜镇关神像」验收：模型加载 / 悬浮+自转 / 华丽 FX / 玩法无回归
//   node tests/kaguya_guardian_probe.mjs
// 截图：shots/verify/kaguya-guardian.png
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/kaguya-${stamp}`);
const port = 9940 + (Number(stamp.slice(-2)) % 20);
const httpPort = 5199;
const url = `http://127.0.0.1:${httpPort}/?towerCinema=0`;
const shots = path.resolve('shots/verify');
await fs.mkdir(shots, { recursive: true });

// 自带 vite（独立缓存目录，避开 safe-delete 守卫）
const vite = await (await import('vite')).createServer({
  root: process.cwd(), logLevel: 'error',
  cacheDir: path.resolve('.tmp_build/vite-cache-kaguya'),
  server: { port: httpPort, strictPort: true, hmr: false },
});
await vite.listen();

const child = spawn(edge, [
  '--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1440,810', 'about:blank',
], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map(); const errors = [];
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
const fails = [];
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { fails.push(label); console.log('  ✗ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
};
const j = async (expr) => {
  const raw = val(await evaluate(expr));
  if (typeof raw !== 'string' || (raw[0] !== '{' && raw[0] !== '[')) {
    throw new Error('非 JSON 返回: ' + String(raw).slice(0, 400));
  }
  return JSON.parse(raw);
};
async function waitHttp(u, timeout = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(u); if (r.ok) return; } catch {}
    await sleep(200);
  }
  throw new Error('timeout ' + u);
}
async function waitFor(expr, timeout = 45000) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < timeout) {
    last = val(await evaluate(expr));
    if (last) return last;
    await sleep(200);
  }
  throw new Error('timeout waiting ' + expr + ' (last=' + JSON.stringify(last) + ')');
}
async function shot(file) {
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(path.join(shots, file), Buffer.from(r.data, 'base64'));
  ok(true, '截图 ' + file);
}

const DECK10 = 162.3;
try {
  const token = await ensureTestAccount('http://127.0.0.1:3000', 'kaguya探针');
  if (!token) throw new Error('拿不到测试账号 token');
  await waitHttp(`http://127.0.0.1:${httpPort}/`);
  const info = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const page = info.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    }
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false });

  console.log('\n[1] 进天梯（单人 + 1 AI）');
  await cdp('Page.navigate', { url });
  await sleep(3000);
  try { await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 30000); }
  catch { await cdp('Page.reload', { ignoreCache: true }); await sleep(3000);
    await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 30000); }
  await evaluate(seedExpr({ name: 'kaguya探针', token }));
  await evaluate(`document.querySelector('#btn-solo').click();1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 30000);
  await evaluate(`document.querySelector('#btn-lobby-mode').click();1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, 20000);
  await evaluate(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click();1`);
  await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await evaluate(`(()=>{const s=document.querySelector('#sel-ai');if(s){s.value='1';if(s.onchange)s.onchange();}return 1;})()`);
  await evaluate(`document.querySelector('#btn-start-race').click();1`);
  await waitFor(`!!window.__game?.localBoat`, 60000);
  await evaluate(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0;b.phase='fight';
    document.getElementById('tower-intro')?.remove();document.body.classList.remove('intro-on');return 1;})()`);
  await sleep(300);

  console.log('\n[2] 切到第 10 层（加冕仪式）');
  await evaluate(`(()=>{const b=window.__game.bossMode;
    for(const [id,p] of b.players){p.layer=9;const bt=b.boats.get(id);if(!bt)continue;
      p.alive=true;p.fallWater=null;p.invuln=0;bt.skyFall=false;bt.liftRide=null;bt.skyLayer=9;
      bt.diveTargetY=${DECK10};bt.vel.set(0,0);bt.vy=0;bt.speed=0;}
    const me=window.__game.localBoat;me.pos.set(0,${DECK10},16);me.heading=Math.PI;
    const foe=[...b.boats.values()].find(x=>x!==me);if(foe)foe.pos.set(18,${DECK10},18);
    // 探针瞬移层数不走 applyLayerWeather，手动补一次（真实游戏切层会自动调）
    b.scenery?.setWeather?.(b.weather||{id:'day'},9);
    return 1;})()`);
  // 轮询等 GLB 异步加载（5.8MB 在无头浏览器里可能要几秒）
  try { await waitFor(`(window.__game.bossMode.crown.guardian?.children.length||0) > 0`, 20000); }
  catch { console.log('  [warn] 辉夜模型未在 20s 内出现'); }

  console.log('\n[3] 神像对象 / 悬浮 / 自转');
  const g0 = await j(`(()=>{const b=window.__game.bossMode,c=b.crown,g=c.guardian;
    const m=g?.children?.[0];
    const box=m?new (window.__game.THREE?.Box3||Object)():null;
    return JSON.stringify({hasGuardian:!!g,baseY:+(c.guardianBaseY||0).toFixed(2),
      guardZ:g?+g.position.z.toFixed(2):null,
      hasModel:!!m, modelChildren:m?m.children.length:0,
      posY:g?+g.position.y.toFixed(3):null, rotY:g?+g.rotation.y.toFixed(4):null,
      layer:c.layer, running:c.running});})()`);
  console.log('  ' + JSON.stringify(g0));
  ok(g0.hasGuardian && g0.hasModel, '神像 group + 辉夜模型已加载', g0);
  ok(g0.baseY >= 4 && g0.baseY <= 6 && Math.abs(g0.guardZ) < 0.1,
    '神像居中悬在甲板上方约 4.8m（塔身已收起、整尊在镜头内）', g0);
  const spire = await j(`JSON.stringify({spireVisible:window.__game.scene.getObjectByName('sky-tower-spire')?.visible,
    layer:window.__game.bossMode.crown.layer})`);
  console.log('  塔身: ' + JSON.stringify(spire));
  ok(spire.spireVisible === false, '第 10 层中央水晶塔已收起，神像完整展示', spire);
  await sleep(900);
  const g1 = await j(`(()=>{const g=window.__game.bossMode.crown.guardian;
    return JSON.stringify({posY:+g.position.y.toFixed(3),rotY:+g.rotation.y.toFixed(4)});})()`);
  console.log('  ' + JSON.stringify(g1));
  ok(Math.abs(g1.posY - g0.posY) > 0.01, '上下浮动生效', { a: g0.posY, b: g1.posY });
  ok(g1.rotY > g0.rotY, '缓慢自转生效', { a: g0.rotY, b: g1.rotY });

  console.log('\n[4] 玩法无回归：加冕模块仍完好');
  const play = await j(`(()=>{const c=window.__game.bossMode.crown;
    return JSON.stringify({hasCrown:!!c.crownGroup,state:c.crown.state,
      layer:c.layer,running:c.running,hasZones:c.zones?.length||0,
      hasBeam:!!c.beam,guardianSeparate:!!(c.guardian&&c.crownGroup!==c.guardian)});})()`);
  console.log('  ' + JSON.stringify(play));
  ok(play.hasCrown && play.hasBeam && play.hasZones === 2 && play.guardianSeparate,
    '皇冠/加冕区/光柱完好，神像是独立 group（未干扰玩法对象）', play);

  console.log('\n[5] 截图：把相机对准神像（探针瞬移层数后相机不会自动跟随，故手动对焦）');
  // 神像挂在 group(0,9,-4) 下，模型由 cloneProp 归一到高 11m、底部贴 y=0，
  // 故世界中心 ≈ (0, deckY+9+5.5, -4)=176.8
  const cy = (162.3 + 9 + 5.5).toFixed(2);
  // 同一 JS 任务里：设相机 → 手动渲染 → 导出 dataURL，避免游戏下一帧把相机改回去
  const dataUrl = val(await evaluate(`(()=>{
    const g=window.__game,cam=g.camera;
    cam.position.set(2,${Number(cy) + 3},26);
    cam.lookAt(0,${cy},0);cam.updateMatrixWorld(true);
    g.post.render(0);
    return g.renderer.domElement.toDataURL('image/png');})()`));
  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png;base64,')) {
    await fs.writeFile(path.join(shots, 'kaguya-guardian.png'),
      Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64'));
    ok(true, '截图 kaguya-guardian.png（手动渲染对焦神像）');
  } else {
    ok(false, '手动渲染截图失败', String(dataUrl).slice(0, 120));
  }

  console.log('\n[6] 控制台错误');
  const real = errors.filter((e) => !/effekseer\.min\.js|wasm:\/\/wasm/.test(e));
  ok(real.length === 0, '无未捕获异常', real.slice(0, 3));

  console.log('\n结果: ' + (fails.length ? `失败 ${fails.length} 项` : '全部通过'));
  if (fails.length) console.log(fails.join('\n'));
} catch (e) {
  console.error('探针异常: ' + (e?.stack || e));
  console.error('页面异常: ' + JSON.stringify(errors.slice(0, 6)));
  fails.push('PROBE EXCEPTION: ' + e.message);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { await vite.close(); } catch {}
}
