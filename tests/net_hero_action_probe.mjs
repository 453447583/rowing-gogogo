// 验收：下车静止动作完全静止 + heroCast 联机消息让远端播动作。
//   CHAR=girl01|boy01|yaoshi01 node tests/net_hero_action_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { seedExpr } from './_account.mjs';

const CHAR = process.env.CHAR || 'girl01';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve(`D:/3dgame-tmp/browser/hero-net-${CHAR}-${Date.now()}`);
const cdpPort = 9520 + Math.floor(Math.random() * 9);
const httpPort = 5260 + Math.floor(Math.random() * 20);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  env: { ...process.env, PORT: String(httpPort) }, stdio: 'ignore',
});
let child, ws, failures = 0, step = 'init';
const errors = [];
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra ?? ''); }
};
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
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '';
      // 无头 Edge 的 Effekseer WebGL context 噪声，项目其他探针也过滤这条。
      if (/texImage2D|Overload resolution failed|null function or function signature mismatch|Cannot read properties of null \(reading 'getParameter'\)/.test(d)) return;
      errors.push(d.split('\n').slice(0, 3).join(' | '));
    }
  });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => pending.set(id, { res, rej }));
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(()=>{try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true,
    });
    return r.result?.value;
  };
  const nap = (ms) => cdp('Runtime.evaluate', {
    expression: `new Promise(r=>setTimeout(r,${ms}))`, awaitPromise: true,
  });
  const waitFor = async (expr, label, ms = 40000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) {
      last = await ev(expr); if (last === true || last === 'true') return true;
      await nap(250);
    }
    throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
  };

  step = 'boot';
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', '主菜单', 60000);
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '联机动作探针', token: 'hero-net-probe-token' }) });
  await ev('document.querySelector("#btn-entry-solo")?.click() || "clicked"');
  await waitFor('!document.querySelector("#lobby")?.classList.contains("hidden")', '大厅', 20000);
  await ev('document.querySelector("#btn-lobby-mode")?.click() || "clicked"');
  await waitFor('!!document.querySelector(\'#lobby-pick-body [data-mode="boss"]\')', '模式抽屉', 12000);
  await ev('document.querySelector(\'#lobby-pick-body [data-mode="boss"]:not([data-variant])\')?.click() || "clicked"');
  await ev('document.querySelector("#btn-lobby-pick-close")?.click() || "clicked"');
  await ev('document.querySelector("#btn-lobby-boat")?.click() || "clicked"');
  await waitFor('!!document.querySelector("[data-pick-tab=\\"char\\"]")', '选角页签', 12000);
  await ev('document.querySelector("[data-pick-tab=\\"char\\"]")?.click() || "clicked"');
  await waitFor(`!!document.querySelector('[data-char-id="${CHAR}"]')`, '角色卡片', 12000);
  await ev(`document.querySelector('[data-char-id="${CHAR}"]')?.click() || "clicked"`);
  await ev('document.querySelector("#btn-lobby-pick-close")?.click() || "clicked"');

  step = 'start';
  await ev('document.querySelector("#btn-start-race")?.click() || "clicked"');
  await waitFor('!!window.__game', '游戏实例', 40000);
  await waitFor('window.__game?.characterRigs?.get(window.__game.myId)?.loaded', '角色 GLB 加载', 40000);
  const clips = await ev(`(()=>{const g=window.__game,r=g.characterRigs.get(g.myId);
    return {id:r.def.id,stand:r.actions.has('standStill'),count:r.actions.size}})()`);
  ok(clips.stand === true, `${CHAR} 已加载 standStill 静止动作`, clips);

  step = 'foot';
  await waitFor('!!window.__game.bossMode', 'BOSS 控制器', 30000);
  await ev('window.__game.bossMode.introT=99; 1');
  await waitFor('["countdown","fight"].includes(window.__game.bossMode.phase)', '开打', 40000);
  if (await ev('window.__game.bossMode.phase') === 'countdown') {
    await ev('window.__game.bossMode.countdown=0.02; 1');
  }
  await waitFor('window.__game.bossMode.phase === "fight"', '战斗阶段', 20000);
  await ev('(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);m.invuln=0;m.vehicleHp=3;return 1})()');
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId)?.onFoot === true', '艇毁下车', 45000);
  // 下车瞬间会播一次 hit（受击）动作，等它结束自动回到 basePose 再测静止。
  await waitFor('window.__game.characterRigs.get(window.__game.myId)?.currentKey === "standStill"', '受击收势回静止', 12000);
  await nap(2000); // 等 crossFade 完全结束再测骨骼

  step = 'still';
  const still = await ev(`(()=>{const g=window.__game,b=g.bossMode,r=g.characterRigs.get(b.myId);
    return {key:r.currentKey,base:r.basePose,phase:b.phase}})()`);
  ok(still.key === 'standStill', '静止时切到 standStill（不再踏步）', still);
  // 采样两根骨骼的世界四元数/位置，间隔 600ms，验证骨骼完全零位移。
  const poseExpr = `(()=>{const g=window.__game,r=g.characterRigs.get(g.myId),T=r.root.position.constructor;
    r.root.updateWorldMatrix(true,true);
    const names=['Hip','mixamorigHips','R_Hand','mixamorigRightHand'];
    const out=[];for(const n of names){const o=r.root.getObjectByName(n);if(!o)continue;
      const p=o.getWorldPosition(new T()),q=o.getWorldQuaternion(new (r.root.quaternion.constructor)());
      out.push([n,+p.x.toFixed(4),+p.y.toFixed(4),+p.z.toFixed(4),+q.x.toFixed(4),+q.y.toFixed(4),+q.z.toFixed(4),+q.w.toFixed(4)]);}
    return out})()`;
  const stateExpr = `(()=>{const g=window.__game,b=g.bossMode,m=b.players.get(b.myId),r=g.characterRigs.get(b.myId);
    const running=[...r.actions.entries()].filter(([k,a])=>a.isRunning())
      .map(([k,a])=>[k,+a.getEffectiveWeight().toFixed(3),+a.time.toFixed(3)]);
    return {key:r.currentKey,time:r.current?.time,throttle:g.input?.throttle,steer:g.input?.steer,
      keys:[...(g.input?.keys||[])].join(''),foot:[+m.footPos.x.toFixed(3),+m.footPos.z.toFixed(3)],
      root:[+r.root.position.x.toFixed(3),+r.root.position.z.toFixed(3)],running}})()`;
  const poseA = await ev(poseExpr);
  const stateA = await ev(stateExpr);
  await nap(600);
  const poseB = await ev(poseExpr);
  const stateB = await ev(stateExpr);
  const same = JSON.stringify(poseA) === JSON.stringify(poseB);
  ok(same && poseA.length > 0, '静止 600ms 骨骼零位移', { a: poseA[0], b: poseB[0], stateA, stateB, same });

  step = 'net';
  // 模拟收到远端施法广播：远端 rig 应切到 slashDouble，并建立演出事件账。
  const netResult = await ev(`(()=>{const g=window.__game,b=g.bossMode;
    // 单人局没有真人远端：注入一个假玩家并借用本机 rig 验证 handleNet 通路。
    const fakeId='probe-remote';
    const rig=g.characterRigs.get(g.myId);
    const remote={id:fakeId,ai:true,alive:true,onFoot:true,hp:100,
      footPos:{x:0,y:0.28,z:0},footY:0.28,footHeading:0,
      boat:{pos:{x:0,z:0}}};
    b.players.set(fakeId,remote);
    b.charRigs.set(fakeId,rig);
    if(!rig?.loaded)return {err:'rig not loaded',id:fakeId};
    b.handleNet({t:'heroCast',by:remote.id,id:'moonSlash',clip:'slashDouble',style:'melee',kind:'sword',
      fx:'fxSword1',hitFx:'fxIceShards',multi:2,color:0xffcf6b,bx:b.boss.pos.x,bz:b.boss.pos.z,
      dx:0,dz:1,dist:10});
    return {key:rig.currentKey,once:!!rig.onceAction,cast:!!remote.remoteCast,
      beats:remote.remoteCast?.beats?.length,hasClip:rig.actions.has('slashDouble')}})()`);
  // 没有 slashDouble 的角色（男弓/玲珑）会按设计回退到 attackSword 等备用招，
  // 只要切离静止姿态、按一次性动作播放并建起事件账即为通过。
  ok(netResult.once === true && netResult.cast === true && netResult.key !== 'standStill',
    'heroCast 让远端播骨骼动作 + 建立特效事件账', netResult);

  step = 'errors';
  ok(errors.length === 0, '无 JS 运行时异常', errors.slice(0, 3));
} catch (err) {
  failures++;
  console.error(`  FAIL [${step}] ${err.stack || err.message}`);
} finally {
  if (ws) ws.close();
  if (child) child.kill();
  server.kill();
}
console.log(failures ? `\nFAILED (${failures})` : '\nALL PASS');
process.exit(failures ? 1 : 0);
