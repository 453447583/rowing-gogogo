// 第 10 层辉夜神像「真实流程」验收：不走手动对焦相机，完全用游戏自己的镜头
//   node tests/kaguya_layer10_real_probe.mjs
// 目的：复现用户「进入第 10 层没看到神像」的场景
//   1) 真实切层链路：喂 towerLayer 消息（客机/房主都会走的同一条）→ #applyLayerState
//      → #applyLayerWeather(9) → scenery.setWeather(w,9) → 中央塔收起
//   2) 不覆盖相机：只在正常游玩位置放船，用游戏跟随镜头截图
//   3) 用投影判断神像是否真的落在画面里（不是靠肉眼猜）
// 截图：shots/verify/kaguya-real-*.png
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/kaguya-real-${stamp}`);
const port = 9960 + (Number(stamp.slice(-2)) % 20);
const httpPort = 5203;
const url = `http://127.0.0.1:${httpPort}/?towerCinema=0`;
const shots = path.resolve('shots/verify');
await fs.mkdir(shots, { recursive: true });

const vite = await (await import('vite')).createServer({
  root: process.cwd(), logLevel: 'error',
  cacheDir: path.resolve('.tmp_build/vite-cache-kaguya-real'),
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
    try { const r = await fetch(u); if (r.ok) return; } catch { /* 还没起 */ }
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
}

const DECK10 = 162.3;
try {
  const token = await ensureTestAccount('http://127.0.0.1:3000', 'kaguya真实流程');
  if (!token) throw new Error('拿不到测试账号 token');
  await waitHttp(`http://127.0.0.1:${httpPort}/`);
  let info = [];
  for (let i = 0; i < 80; i++) {
    try {
      info = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      if (info.some((t) => t.type === 'page')) break;
    } catch { /* 还没起 */ }
    await sleep(250);
  }
  const page = info.find((t) => t.type === 'page');
  if (!page) throw new Error('Edge 调试端口没起来');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m.result); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    }
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false });

  console.log('\n[1] 进天梯（单人）');
  await cdp('Page.navigate', { url });
  await sleep(3000);
  try { await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 30000); }
  catch {
    await cdp('Page.reload', { ignoreCache: true }); await sleep(3000);
    await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 30000);
  }
  await evaluate(seedExpr({ name: 'kaguya真实流程', token }));
  await evaluate(`document.querySelector('#btn-solo').click();1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 30000);
  await evaluate(`document.querySelector('#btn-lobby-mode').click();1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, 20000);
  await evaluate(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click();1`);
  await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await evaluate(`(()=>{const s=document.querySelector('#sel-ai');if(s){s.value='0';if(s.onchange)s.onchange();}return 1;})()`);
  await evaluate(`document.querySelector('#btn-start-race').click();1`);
  await waitFor(`!!window.__game?.localBoat`, 60000);
  await sleep(1500);
  ok(true, '进入天梯对局');

  console.log('\n[2] 用真实 towerLayer 消息切到第 10 层（不手动设天气）');
  const before = await j(`JSON.stringify({spire:window.__game.scene.getObjectByName('sky-tower-spire')?.visible,
    layer:window.__game.bossMode.layerIndex})`);
  ok(before.spire === true, '第 1 层时中央塔仍在（对照）', before);
  // 与房主 #beginLayer 发出的 towerLayer 同构；客机就是靠这条消息进层
  await evaluate(`(()=>{const b=window.__game.bossMode;
    b.handleNet({t:'towerLayer', layer:9, ph:'cutscene', left:90, wait:5});
    return 1;})()`);
  await sleep(600);
  const after = await j(`(()=>{const b=window.__game.bossMode;const s=window.__game.scene.getObjectByName('sky-tower-spire');
    return JSON.stringify({layer:b.layerIndex, layerPhase:b.layerPhase, spire:s?.visible,
      spireY:s?+s.position.y.toFixed(1):null});})()`);
  console.log('  ' + JSON.stringify(after));
  ok(after.layer === 9, '真实链路把 layerIndex 切到 9（第 10 层）', after);
  ok(after.spire === false, '中央水晶塔被 setWeather(w,9) 收起（走的是真实路径）', after);

  console.log('\n[3] 等神像模型加载');
  try { await waitFor(`(window.__game.bossMode.crown.guardian?.children.length||0) > 0`, 25000); }
  catch { console.log('  [warn] 25s 内未加载'); }
  const gd = await j(`(()=>{const c=window.__game.bossMode.crown,g=c.guardian;
    return JSON.stringify({hasModel:(g?.children.length||0)>0, baseY:c.guardianBaseY,
      local:[g.position.x,g.position.y,g.position.z], deckY:c.deckY});})()`);
  console.log('  ' + JSON.stringify(gd));
  ok(gd.hasModel, '神像模型已在真实流程中加载', gd);

  console.log('\n[4] 规则过场（真实镜头，不覆盖相机）');
  await sleep(1200);
  const cine = await j(`(()=>{const cam=window.__game.camera;const c=window.__game.bossMode.crown,g=c.guardian;
    const V=cam.position.constructor;cam.updateMatrixWorld(true);g.updateMatrixWorld(true);
    const wp=g.localToWorld(new V(0,5.5,0));const p=wp.clone().project(cam);
    const dir=cam.getWorldDirection(new V());
    return JSON.stringify({phase:window.__game.bossMode.layerPhase,
      cam:[+cam.position.x.toFixed(1),+cam.position.y.toFixed(1),+cam.position.z.toFixed(1)],
      dir:[+dir.x.toFixed(2),+dir.y.toFixed(2),+dir.z.toFixed(2)],
      guardWorld:[+wp.x.toFixed(1),+wp.y.toFixed(1),+wp.z.toFixed(1)],
      proj:[+p.x.toFixed(2),+p.y.toFixed(2),+p.z.toFixed(2)],
      inView:p.x>-1&&p.x<1&&p.y>-1&&p.y<1&&p.z>-1&&p.z<1});})()`);
  console.log('  ' + JSON.stringify(cine));
  await shot('kaguya-real-cutscene.png');
  ok(true, '截图 kaguya-real-cutscene.png');

  console.log('\n[5] 正常游玩（船停在平台内圈、朝场地中心）');
  await evaluate(`(()=>{const b=window.__game.bossMode,me=window.__game.localBoat;
    // 模拟玩家刚上平台：站在半径 14 的位置，船头朝场地中心
    me.pos.set(0,${DECK10},14);me.vel.set(0,0);me.speed=0;
    me.heading=Math.PI;           // 朝 -z（场地中心方向）
    const p=b.players.get(b.myId);if(p){p.layer=9;p.alive=true;}
    if(b.crown){b.crown.layer=9;}
    return 1;})()`);
  await sleep(1500);
  const play = await j(`(()=>{const cam=window.__game.camera;const c=window.__game.bossMode.crown,g=c.guardian;
    const V=cam.position.constructor;cam.updateMatrixWorld(true);g.updateMatrixWorld(true);
    const pts=[[0,0,0],[0,5.5,0],[0,11,0]].map(([x,y,z])=>{
      const wp=g.localToWorld(new V(x,y,z));const p=wp.project(cam);
      return {x:+p.x.toFixed(2),y:+p.y.toFixed(2),z:+p.z.toFixed(2)};});
    const me=window.__game.localBoat;
    return JSON.stringify({boat:[+me.pos.x.toFixed(1),+me.pos.y.toFixed(1),+me.pos.z.toFixed(1)],
      cam:[+cam.position.x.toFixed(1),+cam.position.y.toFixed(1),+cam.position.z.toFixed(1)],
      pts});})()`);
  console.log('  ' + JSON.stringify(play));
  await shot('kaguya-real-play.png');
  ok(true, '截图 kaguya-real-play.png');

  console.log('\n[5b] 对照：临时隐藏神像再截一张（确认那团黑影就是它）');
  const detail = await j(`(()=>{const c=window.__game.bossMode.crown,g=c.guardian,m=g.children[0];
    g.updateMatrixWorld(true);m.updateMatrixWorld(true);
    let minx=1e9,miny=1e9,minz=1e9,maxx=-1e9,maxy=-1e9,maxz=-1e9,meshes=0,maps=0,types=new Set();
    m.traverse((o)=>{if(!o.isMesh)return;meshes++;
      const mm=o.material; if(mm?.map)maps++;
      if(mm)types.add(mm.type);
      const p=o.geometry?.attributes?.position;if(!p)return;
      o.geometry.computeBoundingBox();
      const bb=o.geometry.boundingBox;if(!bb)return;
      const V=g.position.constructor;
      for(const cx of [bb.min.x,bb.max.x])for(const cy of [bb.min.y,bb.max.y])for(const cz of [bb.min.z,bb.max.z]){
        const w=o.localToWorld(new V(cx,cy,cz));
        minx=Math.min(minx,w.x);miny=Math.min(miny,w.y);minz=Math.min(minz,w.z);
        maxx=Math.max(maxx,w.x);maxy=Math.max(maxy,w.y);maxz=Math.max(maxz,w.z);}
    });
    const cam=window.__game.camera;cam.updateMatrixWorld(true);
    const V=g.position.constructor;
    const topW=new V(0,maxy,0).project(cam), botW=new V(0,miny,0).project(cam);
    return JSON.stringify({meshes,maps,types:[...types],visible:g.visible,
      box:{min:[+minx.toFixed(1),+miny.toFixed(1),+minz.toFixed(1)],
           max:[+maxx.toFixed(1),+maxy.toFixed(1),+maxz.toFixed(1)]},
      ndcTop:[+topW.x.toFixed(2),+topW.y.toFixed(2)],
      ndcBottom:[+botW.x.toFixed(2),+botW.y.toFixed(2)],
      camY:+cam.position.y.toFixed(1)});})()`);
  console.log('  ' + JSON.stringify(detail));
  ok(detail.visible === true && detail.meshes > 0, '神像在渲染（可见且有网格）', detail);
  ok(detail.maps > 0, '贴图已绑定（不是丢图变黑）', { maps: detail.maps, meshes: detail.meshes });
  await evaluate(`(()=>{window.__game.bossMode.crown.guardian.visible=false;return 1;})()`);
  await sleep(500);
  await shot('kaguya-real-play-nostatue.png');
  await evaluate(`(()=>{window.__game.bossMode.crown.guardian.visible=true;return 1;})()`);
  const sharp = (await import('sharp')).default;
  const a = await sharp(path.join(shots, 'kaguya-real-play.png')).raw().toBuffer({ resolveWithObject: true });
  const b = await sharp(path.join(shots, 'kaguya-real-play-nostatue.png')).raw().toBuffer({ resolveWithObject: true });
  let diff = 0;
  for (let i = 0; i < a.data.length; i += a.info.channels) {
    if (Math.abs(a.data[i] - b.data[i]) > 8) diff += 1;
  }
  const ratio = diff / (a.info.width * a.info.height);
  ok(ratio > 0.01, `隐藏神像后画面明显变化（差异像素 ${(ratio * 100).toFixed(2)}%），那团黑影就是神像`, { ratio });

  console.log('\n[5c] 诊断：场地中心那根黑色柱状物是什么');
  const near = await j(`(()=>{const g=window.__game,sc=g.scene,b=g.bossMode,c=b.crown;
    const out=[];const V=g.camera.position.constructor;
    sc.updateMatrixWorld(true);
    sc.traverse((o)=>{
      if(!o.isMesh&&!o.isGroup&&!o.isSprite)return;
      const p=new V();o.getWorldPosition(p);
      const r=Math.hypot(p.x,p.z);
      if(r>7)return;
      if(p.y<${DECK10}-1||p.y>${DECK10}+8)return;
      if(!o.visible)return;
      let name=o.name||'';let parent=o.parent?.name||'';
      out.push({name,parent,type:o.type,y:+p.y.toFixed(2),r:+r.toFixed(2)});
    });
    return JSON.stringify({crownPos:[+c.crown.x.toFixed(1),+c.crown.z.toFixed(1)],
      crownState:c.crown.state, crownGroupPos:[+c.crownGroup.position.x.toFixed(1),+c.crownGroup.position.y.toFixed(1),+c.crownGroup.position.z.toFixed(1)],
      near:out.slice(0,14)});})()`);
  console.log('  ' + JSON.stringify(near));

  console.log('\n[6] 结论：神像在玩家正常视角里是否完整可见');
  const vis = play.pts.some((p) => p.x > -1 && p.x < 1 && p.y > -1 && p.y < 1 && p.z > -1 && p.z < 1);
  ok(vis, '神像至少一部分落在画面内', play.pts);
  // 完整可见 = 底和顶都在画面竖直范围内
  const bottomIn = detail.ndcBottom[1] > -1 && detail.ndcBottom[1] < 1;
  const topIn = detail.ndcTop[1] > -1 && detail.ndcTop[1] < 1;
  ok(bottomIn, '神像底部在画面内', detail.ndcBottom);
  ok(topIn, '神像顶部在画面内（没被画面上沿切掉）', { ndcTop: detail.ndcTop, camY: detail.camY });

  console.log('\n[7] 控制台无异常');
  ok(errors.length === 0, '无 JS 报错', errors.slice(0, 3));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
  try { await vite.close(); } catch { /* ignore */ }
}

console.log('\n========================================');
if (fails.length) {
  console.log(`结果: 失败 ${fails.length} 项`);
  fails.forEach((f) => console.log('  - ' + f));
  process.exitCode = 1;
} else {
  console.log('结果: 全部通过');
}
