// 天梯第 9 层断桥环跑：精准掉落判定 + 风车切向推落验收
//   node tests/sky_tower_bridge_fall_probe.mjs
// 用 vite dev server 直接跑源码，不依赖 dist。
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const src = fs.readFileSync(path.resolve('src/game/SkyTowerMode.js'), 'utf8');
const bridgeSrc = fs.readFileSync(path.resolve('src/game/SkyTowerBridgeRun.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.resolve('src/data/skyTowerRun.js'), 'utf8');
let fails = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { fails++; console.error('  FAIL ' + label, extra ?? ''); }
};

// 静态：核心口径必须先落地
ok(/FOOT_R:\s*0\.12/.test(cfgSrc)
  && !/SNAP_DEPTH/.test(cfgSrc) && !/COYOTE_GRACE/.test(cfgSrc),
  '掉落只看每帧脚掌下方是否有板（无吸附深度 / 无离板宽限）');
ok(/MOVER_PUSH_TAN:\s*13/.test(cfgSrc) && /MOVER_PUSH_OUT:\s*3\.5/.test(cfgSrc),
  '风车切向/径向推力已配置');
ok(/if \(canDrop && !supported && p\.footY <= 0\) p\.footAirborne = true/.test(src),
  '只在脚已落到板面高度时才锁定坠落（跳跃滞空不锁）');
ok(/if \(!p\.footAirborne && supported && p\.footVy <= 0 && p\.footY <= 0\)/.test(src)
  && !/prevFootY >= 0/.test(src),
  '脚下有板就落地站住，不限 snap 深度');
ok(/const tx = -nz \* spin, tz = nx \* spin/.test(bridgeSrc)
  && /B\.MOVER_PUSH_TAN/.test(bridgeSrc),
  '风车推力沿扇叶旋转的切向方向');
ok(!/this\.noteFall\(id, boat\)/.test(bridgeSrc.slice(
  bridgeSrc.indexOf('#checkMover('), bridgeSrc.indexOf('#checkCheckpoints('))),
  '风车命中不再立即判定掉落');
ok(/rotor\.scale\.set\(kxz, 1, kxz\)/.test(bridgeSrc)
  && /o\.userData\.__bridgeShaft\) o\.scale\.set\(1 \/ kxz, 1, 1 \/ kxz\)/.test(bridgeSrc),
  '风车整组缩放 + 立柱反向缩放（视觉叶片铺满判定射线）');
ok(/const sep = hitR \+ 0\.3 - hitPerp \* spin/.test(bridgeSrc)
  && /hitArm === null/.test(bridgeSrc),
  '四片扇叶任意半径命中即挤出走廊（防穿模）');

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve('D:/3dgame-tmp/browser/bridge-fall-' + stamp);
const cdpPort = 9950 + (Number(stamp.slice(-2)) % 30);
const httpPort = 18050 + (Number(stamp.slice(-3)) % 100);
const { createServer } = await import('vite');
const vite = await createServer({
  root: process.cwd(), logLevel: 'error',
  server: { port: httpPort, strictPort: true, hmr: false },
});
await vite.listen();
const child = spawn(edge, ['--headless=new', '--no-sandbox',
  `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });

let ws, seq = 0; const pending = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cdp = (method, params = {}) => {
  const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
const evaluate = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || '').slice(0, 500));
  return r.result?.value;
};
const j = async (expr) => {
  const raw = await evaluate(expr);
  if (typeof raw !== 'string' || raw[0] !== '{') throw new Error('非 JSON: ' + String(raw).slice(0, 300));
  return JSON.parse(raw);
};
const waitFor = async (expr, label, ms = 60000) => {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < ms) {
    last = await evaluate(expr);
    if (last === true || last === 'true' || last) return true;
    await sleep(200);
  }
  throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
};

try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch(`http://127.0.0.1:${httpPort}/`)).ok; } catch {}
    if (!ready) await sleep(200);
  }
  if (!ready) throw new Error('dev server 未就绪');
  let tabs;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await sleep(200);
  }
  if (!tabs) throw new Error('CDP 未就绪');
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      m.error ? q.rej(new Error(m.error.message)) : q.res(m.result);
    }
  });
  const token = await ensureTestAccount('http://127.0.0.1:3000', '断桥探针', 'sail123456');
  if (!token) throw new Error('拿不到测试账号 token');
  await cdp('Page.navigate', { url: `http://127.0.0.1:${httpPort}/?towerCinema=0` });
  await sleep(2500);
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '断桥探针', token }) });
  await cdp('Page.reload', { ignoreCache: true });
  await sleep(2500);
  await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, '主菜单');
  await evaluate(`document.querySelector('#btn-solo').click();1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, '大厅');
  await evaluate(`document.querySelector('#btn-lobby-mode').click();1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, '模式抽屉');
  await evaluate(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click();1`);
  await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await evaluate(`(()=>{const s=document.querySelector('#sel-ai');if(s){s.value='1';if(s.onchange)s.onchange();}return 1;})()`);
  await evaluate(`document.querySelector('#btn-start-race').click();1`);
  await waitFor(`!!window.__game?.localBoat`, '天梯启动');
  await evaluate(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0;b.phase='fight';return 1;})()`);
  await evaluate(`(()=>{const b=window.__game.bossMode;
    b.footLayer=8;b.layerIndex=8;b.layerPhase='round';b.phase='fight';
    for(const [id,p] of b.players){p.layer=8;p.footOn=true;p.footDetached=true;
      const bt=b.boats.get(id);if(!bt)continue;
      p.alive=true;p.fallWater=null;p.invuln=0;bt.skyFall=false;bt.skyLayer=8;
      bt.diveTargetY=144.3;bt.vel.set(0,0);bt.vy=0;bt.speed=0;}
    return 1;})()`);
  await sleep(600);
  ok(await evaluate(`!!window.__game.bossMode.bridge`), '第 9 层断桥模块已绑定');

  // ① 跳跃后落回甲板：必须照常站住，不能因为滞空过就锁死坠落
  const jump = await j(`(()=>{
    const b=window.__game.bossMode,r=b.bridge,me=window.__game.localBoat,p=b.players.get(b.myId);
    p.footFall=null;p.footFalling=false;r.fallLock.clear();
    const a=Math.PI/4; me.pos.set(Math.cos(a)*19.5,144.3,Math.sin(a)*19.5);
    me.vel.set(0,0);me.speed=0;
    p.layer=8;p.footOn=true;p.footDetached=true;
    p.footY=0;p.footVy=7.9;p.footAirborne=false;   // 起跳（JUMP_VY 口径）
    const f0=r.fallsOf(b.myId);
    let peak=0;
    for(let i=0;i<130;i++){ b.update(0.016,0); peak=Math.max(peak,p.footY); }
    return JSON.stringify({peak:+peak.toFixed(2),y:+p.footY.toFixed(4),
      airborne:!!p.footAirborne,falls:r.fallsOf(b.myId)-f0,
      supported:r.isSupported(me.pos.x,me.pos.z)});})()`);
  ok(jump.peak > 1 && Math.abs(jump.y) < 0.01 && !jump.airborne
    && jump.falls === 0 && jump.supported,
  '跳跃后落回甲板照常站住，不触发掉落', jump);

  // ①b 跳过缝隙：空中经过缝隙不锁坠落，落到对面甲板照常站住
  const leap = await j(`(()=>{
    const b=window.__game.bossMode,r=b.bridge,me=window.__game.localBoat,p=b.players.get(b.myId);
    p.footFall=null;p.footFalling=false;r.fallLock.clear();
    const a=0.30; me.pos.set(Math.cos(a)*19.5,144.3,Math.sin(a)*19.5);
    me.vel.set(0,0);me.speed=0;
    p.layer=8;p.footOn=true;p.footDetached=true;
    p.footY=0;p.footVy=7.9;p.footAirborne=false;
    r.running=true;r.started=true;r.clockOn=false;r.elapsed=0;r.timeLeft=60;
    for(let i=0;i<10;i++){ b.update(0.016,0); r.elapsed=0;r.timeLeft=60; }
    // 空中移到缝隙正上方（脚掌无支撑，但 footY>0 属正常滞空）
    me.pos.set(Math.cos(0.35)*19.5,144.3,Math.sin(0.35)*19.5);
    const overGap=r.isSupported(me.pos.x,me.pos.z), high=p.footY;
    for(let i=0;i<10;i++){ b.update(0.016,0); r.elapsed=0;r.timeLeft=60; }
    // 落到对面甲板
    me.pos.set(Math.cos(0.45)*19.5,144.3,Math.sin(0.45)*19.5);
    const f0=r.fallsOf(b.myId);
    for(let i=0;i<100;i++){ b.update(0.016,0); r.elapsed=0;r.timeLeft=60; }
    return JSON.stringify({overGap,high:+high.toFixed(2),
      y:+p.footY.toFixed(4),falls:r.fallsOf(b.myId)-f0,airborne:!!p.footAirborne});})()`);
  ok(!leap.overGap && leap.high > 0.5 && Math.abs(leap.y) < 0.01
    && leap.falls === 0 && !leap.airborne,
  '跳过缝隙落到对面甲板 → 不触发掉落', leap);

  // ② 伸缩板在脚下收起：板没了人就必须掉
  const retract = await j(`(()=>{
    const b=window.__game.bossMode,r=b.bridge,me=window.__game.localBoat,p=b.players.get(b.myId);
    p.footFall=null;p.footFalling=false;r.fallLock.clear();
    const a=0.95;  // RETRACT[0].angle
    me.pos.set(Math.cos(a)*19.5,144.3,Math.sin(a)*19.5);
    me.vel.set(0,0);me.speed=0;
    p.layer=8;p.footOn=true;p.footDetached=true;
    p.footY=0;p.footVy=0;p.footAirborne=false;
    // running 必须保持 true（noteFall 要求），只冻结时钟让 elapsed 不漂移
    r.running=true;r.started=true;r.clockOn=false;r.elapsed=0;r.timeLeft=60;
    for(let i=0;i<4;i++) b.update(0.016,0);
    const before=r.isSupported(me.pos.x,me.pos.z);
    r.elapsed=3.5;r.timeLeft=56.5;                  // on=3.2 → 此刻板已收起
    const after=r.isSupported(me.pos.x,me.pos.z);
    const f0=r.fallsOf(b.myId);
    for(let i=0;i<60;i++){ b.update(0.016,0); r.elapsed=3.5;r.timeLeft=56.5; }
    return JSON.stringify({before,after,falls:r.fallsOf(b.myId)-f0,falling:!!p.footFalling});})()`);
  ok(retract.before && !retract.after && retract.falls > 0,
    '伸缩板在脚下收起 → 人物随板掉落', retract);

  // ③ 经过缝隙：缝隙上没有甲板，走过去就得掉
  const gap = await j(`(()=>{
    const b=window.__game.bossMode,r=b.bridge,me=window.__game.localBoat,p=b.players.get(b.myId);
    p.footFall=null;p.footFalling=false;r.fallLock.clear();
    const a=0.35;  // GAP_ANGLES[0]
    me.pos.set(Math.cos(a)*19.5,144.3,Math.sin(a)*19.5);
    me.vel.set(0,0);me.speed=0;
    p.layer=8;p.footOn=true;p.footDetached=true;
    p.footY=0;p.footVy=0;p.footAirborne=false;
    r.running=true;r.started=true;r.clockOn=false;r.elapsed=0;r.timeLeft=60;
    const supported=r.isSupported(me.pos.x,me.pos.z);
    const f0=r.fallsOf(b.myId);
    for(let i=0;i<60;i++){ b.update(0.016,0); r.elapsed=0;r.timeLeft=60; }
    return JSON.stringify({supported,falls:r.fallsOf(b.myId)-f0,falling:!!p.footFalling});})()`);
  ok(!gap.supported && gap.falls > 0,
    '经过缝隙（脚下无甲板）→ 掉落', gap);

  // ④ 被推到甲板外：跑道外沿 22.3、平台半径 26，取 24 只走断桥 Kill-plane
  const outside = await j(`(()=>{
    const b=window.__game.bossMode,r=b.bridge,me=window.__game.localBoat,p=b.players.get(b.myId);
    p.footFall=null;p.footFalling=false;r.fallLock.clear();
    me.pos.set(24,144.3,0);me.vel.set(0,0);me.speed=0;
    p.layer=8;p.footOn=true;p.footDetached=true;
    p.footY=0;p.footVy=0;p.footAirborne=false;
    r.running=true;r.started=true;r.clockOn=false;r.elapsed=0;r.timeLeft=60;
    const supported=r.isSupported(me.pos.x,me.pos.z);
    const f0=r.fallsOf(b.myId);
    for(let i=0;i<60;i++){ b.update(0.016,0); r.elapsed=0;r.timeLeft=60; }
    return JSON.stringify({supported,falls:r.fallsOf(b.myId)-f0,falling:!!p.footFalling});})()`);
  ok(!outside.supported && outside.falls > 0,
    '被推到甲板外 → 掉落', outside);

  // ③ 风车：命中给切向冲量，不立即判定掉落
  const wind = await j(`(()=>{
    const b=window.__game.bossMode,r=b.bridge,me=window.__game.localBoat,p=b.players.get(b.myId);
    p.footFall=null;p.footFalling=false;r.fallLock.clear();
    const m=r.moverDefs[0], a=m.base;
    me.pos.set(Math.cos(a)*19.5,144.3,Math.sin(a)*19.5);
    p.layer=8;p.footOn=true;p.footDetached=true;p.footY=0;p.footVy=0;p.footOffT=0;p.footAirborne=false;
    r.started=true;r.running=true;r.clockOn=true;r.elapsed=0;r.timeLeft=60;
    const falls0=r.fallsOf(b.myId);
    // 手动推进一帧：elapsed≈0 → mover 角度≈base，玩家正好在扇叶射线上
    b.update(0.016,0);
    const tx=-Math.sin(a)*(m.dir>=0?1:-1), tz=Math.cos(a)*(m.dir>=0?1:-1);
    const nx=Math.cos(a), nz=Math.sin(a);
    // 命中后角色应被挤出扇叶走廊：离最近扇叶中心线的垂直距离 > 命中半宽
    const pa2=Math.atan2(me.pos.z,me.pos.x), r2=Math.hypot(me.pos.x,me.pos.z);
    let perp=Infinity;
    for(const arm of [0,Math.PI/2,Math.PI,Math.PI*1.5]){
      let d=pa2-(m.angle+arm);
      while(d>Math.PI)d-=Math.PI*2; while(d<-Math.PI)d+=Math.PI*2;
      perp=Math.min(perp,Math.abs(r2*Math.sin(d)));
    }
    return JSON.stringify({falls0,falls1:r.fallsOf(b.myId),perpAfter:+perp.toFixed(3),
      tangential:me.vel.x*tx+me.vel.y*tz, radial:me.vel.x*nx+me.vel.y*nz,
      up:p.footVy, speed:me.speed,
      diag:{supported:r.isSupported(me.pos.x,me.pos.z),moverAngle:+m.angle.toFixed(3),
        base:+a.toFixed(3),elapsed:+r.elapsed.toFixed(3),clock:r.clockOn,
        live:b.layerPhase==='round'?b.layerIndex:-1,boats:r.boats.size,
        falling:p.footFalling,lock:r.fallLock.get(b.myId)||0}});})()`);
  ok(wind.tangential > 8 && wind.radial > 0 && wind.radial < wind.tangential,
    '风车冲量沿扇叶旋转方向（切向为主，少量向外）', wind);
  ok(wind.falls1 === wind.falls0 && wind.speed > 5,
    '风车命中不立即掉落，而是把角色推出去', wind);
  ok(wind.perpAfter > 0.85,
    '风车命中立即挤出叶片走廊（不再穿模）', wind);

  // ④ 四片扇叶的叶根/叶中/叶尖都要能推人（不是只有最外层）
  const arms = await j(`(()=>{
    const b=window.__game.bossMode,r=b.bridge,me=window.__game.localBoat,p=b.players.get(b.myId);
    const m=r.moverDefs[0], a=m.base, spin=m.dir>=0?1:-1;
    const out=[];
    for(const rr of [16.9,19.5,22.1]){
      p.footFall=null;p.footFalling=false;r.fallLock.clear();
      r.elapsed=0;r.timeLeft=60;
      p.footY=0;p.footVy=0;p.footOffT=0;p.footAirborne=false;
      me.pos.set(Math.cos(a)*rr,144.3,Math.sin(a)*rr);
      me.vel.set(0,0);me.speed=0;
      const f0=r.fallsOf(b.myId);
      b.update(0.016,0);
      const tx=-Math.sin(a)*spin,tz=Math.cos(a)*spin;
      out.push({rr,tangential:+(me.vel.x*tx+me.vel.y*tz).toFixed(3),
        lock:r.fallLock.get(b.myId)||0,falls:r.fallsOf(b.myId)-f0});
    }
    return JSON.stringify({out});})()`);
  ok(arms?.out?.length === 3
    && arms.out.every((h) => h.tangential > 8 && h.lock > 0 && h.falls === 0),
    '叶根/叶中/叶尖三个半径命中都产生切向推力且不瞬掉', arms);

  console.log(`\n${fails === 0 ? 'ALL PASS' : fails + ' FAIL'}`);
} catch (err) {
  fails++;
  console.error('ERROR', err?.stack || err);
} finally {
  try { ws?.close(); } catch {}
  try { child?.kill(); } catch {}
  try { await vite.close(); } catch {}
}
process.exit(fails ? 1 : 0);
