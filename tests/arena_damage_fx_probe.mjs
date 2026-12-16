// 竞技场伤害链路 + 小兵激光特效验收：
//   ① 普攻命中敌方小兵/塔/玩家 → 三类目标都真实掉血
//   ② 小兵/炮车发射 three.js 激光束（beam），不再是抛物线魔法弹
//   ③ 塔弹仍是橙红流星，未受激光改造影响
//
//   node tests/arena_damage_fx_probe.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-click-' + Date.now());
const port = 9515;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, ['--headless=new', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    await wait(200);
  }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      if (m.error) q.rej(new Error(m.error.message)); else q.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (/texImage2D|getParameter|effekseer|null function|network error/.test(msg)) return;
      errors.push(msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };
  const click = async (x, y, button) => {
    const b = button === 'right' ? 'right' : 'left';
    const bits = button === 'right' ? 2 : 1;
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: b, buttons: bits, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: b, buttons: 0, clickCount: 1 });
  };
  const drag = async (x, y, dx, button) => {
    const b = button === 'right' ? 'right' : 'left';
    const bits = button === 'right' ? 2 : 1;
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: b, buttons: bits, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y, button: b, buttons: bits });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y, button: b, buttons: 0, clickCount: 1 });
  };
  const project = async (x, z, h = 0.55) => JSON.parse(await ev(`(function(){
    const g=window.__game,b=g.bossMode;
    const v=b.camPos.clone().set(${x},${h},${z}).project(g.camera);
    const r=g.renderer.domElement.getBoundingClientRect();
    return JSON.stringify({x:Math.round(r.left+(v.x*0.5+0.5)*r.width),
      y:Math.round(r.top+(-v.y*0.5+0.5)*r.height),z:+v.z.toFixed(3)});
  })()`));
  const state = async () => JSON.parse(await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    const p=document.querySelector('#arena-target-frame');
    return JSON.stringify({
      goal:b.moveGoal?{x:+b.moveGoal.x.toFixed(2),z:+b.moveGoal.z.toFixed(2)}:null,
      x:+me.footPos.x.toFixed(2),z:+me.footPos.z.toFixed(2),
      yaw:+b.camYaw.toFixed(4),lockId:b.lockId,
      panel:p?{shown:p.style.display,name:p.querySelector('[data-atf-name]').textContent,
        hp:p.querySelector('[data-atf-text]').textContent}:null,
    });
  })()`));

  // ---------- 开局 ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.track', 60000, 'game boot');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① fight 已进入');

  // 催一波小兵，构造可控测试目标
  await ev('(function(){const l=window.__game.bossMode.lane;l.waveT=0.01;return 1})()');
  await waitFor('window.__game.bossMode.lane.minions.size >= 8', 30000, 'first wave');
  console.log('① 兵线就绪');

  const setupTarget = async (kind) => JSON.parse(await ev(`(function(){
    const kind=${JSON.stringify(kind)};
    const g=window.__game,b=g.bossMode,l=b.lane,me=b.players.get(b.myId);
    const foe=[...b.players.values()].find(p=>p!==me);
    g.opts.input.keys.clear(); g.opts.input.throttle=0; g.opts.input.steer=0;
    for(const p of b.players.values()){ p.aiT=999; p.footPos.set(0,0.55,-45); p.boat.pos.x=0; p.boat.pos.z=-45; }
    for(const m of l.minions.values()) m.alive=false;
    me.team='blue'; me.alive=true; me.invuln=999; me.noTarget=0; me.hp=me.maxHp;
    me.atkCd=0; me.castLockT=0; me.lockAction=null; me.dodgeT=0;
    try{me.rig?.play?.('standStill',{fade:0.1});}catch{}
    b.moveGoal=null; b.lockId=null; b.lockKind=null; b.lockIdleT=-999;
    b.camYaw=0;
    const range=me.panel.attack.range||3;
    let target=null,lockKind='player';
    if(kind==='minion'){
      const m=[...l.minions.values()].find(u=>u.alive)||[...l.minions.values()][0];
      m.alive=true; m.team='red'; m.hp=m.maxHp; m.x=0; m.z=range-0.4; m.sub=0; m.atkT=999;
      target={id:m.id,type:'minion',hp:m.hp,kind:'npc'}; lockKind='npc';
      me.footPos.set(0,0.55,0); me.footHeading=Math.atan2(0,1);
    } else if(kind==='tower'){
      const t=l.towers.find(q=>q.team==='red'&&q.alive);
      lockKind='npc';
      target={id:t.id,type:'tower',hp:t.hp,kind:'npc'};
      me.footPos.set(t.x,0.55,t.z-(range-0.5)); me.footHeading=0;
    } else {
      foe.team='red'; foe.alive=true; foe.invuln=0; foe.noTarget=0; foe.respawn=0;
      foe.hp=foe.maxHp; foe.footPos.set(0,0.55,range*0.7); foe.footY=0.55;
      target={id:foe.id,hp:foe.hp,kind:'player'};
      me.footPos.set(0,0.55,0); me.footHeading=0; lockKind='player';
    }
    me.footY=0.55; me.boat.pos.x=me.footPos.x; me.boat.pos.z=me.footPos.z;
    b.lockId=target.id; b.lockKind=lockKind;
    return JSON.stringify({target,range,meX:+me.footPos.x.toFixed(2),meZ:+me.footPos.z.toFixed(2),
      heading:+me.footHeading.toFixed(2),atkCd:me.atkCd});
  })()`));

  const readHp = async (kind, id) => ev(`(function(){
    const b=window.__game.bossMode,l=b.lane;
    if('${kind}'==='player') return Math.round(b.players.get('${id}')?.hp ?? -1);
    const u=l.minions.get('${id}')||l.towers.find(q=>q.id==='${id}');
    return u?Math.round(u.hp):-1;
  })()`);

  const attackOnce = async (before, kind, id) => {
    await ev('window.__game.opts.input.keys.add("j")');
    // 无头慢帧：按住直到目标真正掉血（普攻有前摇，不能按固定 260ms 读）
    for (let i = 0; i < 20; i++) {
      await wait(150);
      const hp = await readHp(kind === 'player' ? 'player' : 'npc', id);
      if (hp < before) break;
    }
    const during = await ev(`(function(){
      const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
      return JSON.stringify({sameInput:b.input===g.opts.input,keys:[...b.input.keys],
        atkCd:+(me.atkCd||0).toFixed(2),damage:me.damage,phase:b.phase,
        lockId:b.lockId,lockKind:b.lockKind,castLock:+(me.castLockT||0).toFixed(2),
        once:me.rig?.onceAction?1:0});
    })()`);
    await ev('(window.__game.opts.input.keys.delete("j"),1)');
    await wait(120);
    return during;
  };

  let damageAllPass = true;
  for (const kind of ['minion', 'tower', 'player']) {
    const setup = await setupTarget(kind);
    const before = await readHp(setup.target.kind === 'player' ? 'player' : 'npc', setup.target.id);
    const during = await attackOnce(before, setup.target.kind, setup.target.id);
    const after = await readHp(setup.target.kind === 'player' ? 'player' : 'npc', setup.target.id);
    console.log(`① ${kind}:`, JSON.stringify({ before, after, during }));
    ok(after < before, `普攻命中${kind === 'minion' ? '小兵' : kind === 'tower' ? '防御塔' : '敌方玩家'}掉血`);
    if (!(after < before)) damageAllPass = false;
  }
  void damageAllPass;

  // ---------- ② 小兵/炮车激光：Hook fire 记录 kind，并确认塔弹仍是 meteor ----------
  await ev(`(function(){
    const l=window.__game.bossMode.lane, fx=l.projectileFx;
    l.waveT=9999; l.minions.clear();
    fx.__probeKinds=[]; fx.__beamPending=false;
    if(!fx.__probeHooked){
      const orig=fx.fire.bind(fx);
      fx.fire=function(o){ fx.__probeKinds.push(o.kind||''); if(o.kind==='beam') fx.__beamPending=true; return orig(o); };
      fx.__probeHooked=true;
    }
    const proto=l.minions.values().next().value||{};
    for(const [id,m] of l.minions) m.alive=false;
    l.minions.clear();
    const mk=(id,team,x,z)=>({...proto,id,team,kind:'minion',subKind:'caster',
      x,z,hp:900,maxHp:900,alive:true,atkT:0,retargetT:0,targetId:null,
      callTarget:null,callT:0,lastHitter:null,lastHitT:0,sub:team==='blue'?1:-1});
    l.minions.set('probeBlue',mk('probeBlue','blue',0,0));
    l.minions.set('probeRed',mk('probeRed','red',0,2.5));
    for(const p of window.__game.bossMode.players.values()) p.footPos.set(0,0.55,-44);
    return 1;
  })()`);
  await wait(3000);
  const kinds = await ev('JSON.stringify(window.__game.bossMode.lane.projectileFx.__probeKinds||[])');
  const firedKinds = JSON.parse(kinds);
  console.log('② 小兵开火 kind：', kinds);
  ok(firedKinds.includes('beam'), '远程小兵发射 three.js 激光束（beam）');
  ok(!firedKinds.includes(''), '小兵不再发射旧抛物线魔法弹');
  ok(firedKinds.includes('meteor'), '塔弹仍保持橙红流星（未被激光改造）');

  // 激光近景：在小兵开火当帧同任务取 canvas，避免 0.18s 光束被下一帧刷掉
  try {
    await ev(`(function(){
      const l=window.__game.bossMode.lane;
      for(const m of l.minions.values()) m.atkT=0;
      l.projectileFx.__beamPending=false; return 1;
    })()`);
    let shot = '';
    for (let i = 0; i < 50 && !shot; i++) {
      const pending = await ev('!!window.__game.bossMode.lane.projectileFx.__beamPending');
      if (pending) {
        shot = await ev(`(function(){
          const g=window.__game;
          g.camera.position.set(8,5,1.2); g.camera.lookAt(0,1.2,1.2); g.camera.updateMatrixWorld(true);
          g.renderer.setSize(960,560); g.post.render(1/60);
          return g.renderer.domElement.toDataURL('image/jpeg',0.86);
        })()`);
      }
      if (!shot) await wait(50);
    }
    if (typeof shot === 'string' && shot.startsWith('data:')) {
      mkdirSync('D:/3dgame-tmp', { recursive: true });
      writeFileSync('D:/3dgame-tmp/arena_minion_beam.jpg', Buffer.from(shot.split(',')[1], 'base64'));
      console.log('   激光近景 -> D:/3dgame-tmp/arena_minion_beam.jpg');
    }
  } catch (e) { console.log('   (激光截图跳过:', e.message, ')'); }

  // 客机快照重放：第 11 位 'b' 必须还原成 beam（老包无该位仍按普通弹）
  const replay = await ev(`(function(){
    const l=window.__game.bossMode.lane, fx=l.projectileFx;
    const n=(fx.__probeKinds||[]).length;
    l.isHost=false;
    l.applySnapshot({shots:[[0,1,0,0,1,3,0x8fc8ff,0.3,0,26,'b']]});
    l.isHost=true;
    return JSON.stringify((fx.__probeKinds||[]).slice(n));
  })()`);
  const replayKinds = JSON.parse(replay);
  console.log('③ 快照重放 kind：', replay);
  ok(replayKinds.includes('beam'), "快照第 11 位 'b' 在客机重放为激光");

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n竞技场伤害链路 / 小兵激光验收：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
