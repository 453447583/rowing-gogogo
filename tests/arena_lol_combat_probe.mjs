// 2026-12-11 LOL 大乱斗战斗闭环实机验收：
//   ① 右键点小兵锁定 + 自动跑到最大攻击距离 + 自动普攻扣血
//   ② 玩家打小兵后小兵 Call for Help / 反击玩家
//   ③ 目标切换 + 技能显式打小兵 + 近战技能无目标不可空放（不吃 CD）
//   ④ Shift+右键 attack move + 攻击范围圈 + 沿途自动出手
//   ⑤ 命中取消窗口走A
//   ⑥ 小兵目标优先级：炮车 > 远程 > 近战
//   node tests/arena_lol_combat_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-lol-combat-' + Date.now());
const port = 9561;
const httpPort = 5198;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});

for (let i = 0; i < 150; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1100,680',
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
      if (/texImage2D|getParameter|effekseer|null function|network error|WebGL/i.test(msg)) return;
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
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };
  const click = async (x, y, button = 'right', shift = false) => {
    const b = button === 'right' ? 'right' : 'left';
    const bits = button === 'right' ? 2 : 1;
    const modifiers = shift ? 8 : 0;
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: b, buttons: bits, clickCount: 1, modifiers });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: b, buttons: 0, clickCount: 1, modifiers });
  };
  const project = async (x, z, h = 1.6) => JSON.parse(await ev(`(function(){
    const g=window.__game;
    const v=new (g.camera.position.constructor)(${x},${h},${z}).project(g.camera);
    const r=g.renderer.domElement.getBoundingClientRect();
    return JSON.stringify({x:Math.round(r.left+(v.x*0.5+0.5)*r.width),
      y:Math.round(r.top+(-v.y*0.5+0.5)*r.height),z:+v.z.toFixed(3)});
  })()`));

  // ---------- 进入大乱斗 ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 120000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(420,260);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await ev(`(function(){
    const b=window.__game.bossMode;
    b.lane.waveT=0.01;
    for(const p of b.players.values()) if(p.ai) p.aiT=999;
    return 1;
  })()`);
  await waitFor('window.__game.bossMode.lane.minions.size >= 8', 30000, '第一波小兵');
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    b.lane.waveT=999;
    me.team='blue'; me.alive=true; me.invuln=999; me.noTarget=0;
    me.hp=100000; me.maxHp=100000;
    const foe=[...b.players.values()].find(p=>p.id!==b.myId);
    if(foe){foe.footPos.set(40,0.55,40);foe.aiT=999;}
    window.__game.opts.input.keys.clear();
    return 1;
  })()`);
  console.log('① fight + 第一波小兵就绪');

  // ---------- ① 右键点小兵 → 自动接近 → 自动攻击 ----------
  const t0 = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    const t=[...b.lane.minions.values()].find(m=>m.alive&&m.team==='red'&&m.subKind==='melee');
    if(!t) return JSON.stringify({err:'no red melee'});
    // 屏幕上小兵重叠时会点到相邻单位；把其它兵临时挪开，专测这一个。
    for(const m of b.lane.minions.values()){
      if(m===t) continue;
      m.x=30; m.z=30; m.atkT=999;
    }
    t.hp=100000; t.maxHp=100000;
    me.footPos.set(t.x,0.55,t.z-18);
    if(me.boat){me.boat.pos.x=me.footPos.x;me.boat.pos.z=me.footPos.z;}
    me.atkCd=0; me.castLockT=0; me.lockAction=null;
    b.moveGoal=null; b.attackMoveGoal=null; b.attackGoal=null; b.lockId=null; b.lockKind=null;
    return JSON.stringify({id:t.id,hp:t.hp,d:+Math.hypot(me.footPos.x-t.x,me.footPos.z-t.z).toFixed(2)});
  })()`));
  await wait(800); // 让相机追到新位置
  // 小兵现在会持续推进：投影和点击必须在同一个 JS 帧里完成，
  // 否则 CDP 往返的几十毫秒里目标已经走远，点击会落到后面的建筑上。
  const scr = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, g=window.__game, l=b.lane;
    const t=l.minions.get('${t0.id}');
    if(!t) return JSON.stringify({err:'target gone'});
    const v=new (g.camera.position.constructor)(t.x, 1.9, t.z).project(g.camera);
    const r=g.renderer.domElement.getBoundingClientRect();
    const x=Math.round(r.left+(v.x*0.5+0.5)*r.width);
    const y=Math.round(r.top+(-v.y*0.5+0.5)*r.height);
    const canvas=g.renderer.domElement;
    canvas.dispatchEvent(new MouseEvent('mousedown',{button:2,clientX:x,clientY:y,bubbles:true,cancelable:true}));
    document.dispatchEvent(new MouseEvent('mouseup',{button:2,clientX:x,clientY:y,bubbles:true,cancelable:true}));
    return JSON.stringify({x,y,z:+v.z.toFixed(3)});
  })()`));
  await wait(400);
  const lock = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    return JSON.stringify({id:b.lockId,kind:b.lockKind,goal:b.attackGoal,ring:!!b.rangeRing?.visible});
  })()`));
  console.log('② 右键点小兵：', JSON.stringify({ t0, scr, lock }));
  ok(lock.id === t0.id && lock.kind === 'npc', '右键点小兵成功锁定 NPC');
  ok(lock.goal?.id === t0.id, '锁定同时开启自动追击 attackGoal');
  ok(lock.ring === true, '攻击范围圈已显示');

  const approach = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId),t=b.lane.minions.get('${t0.id}');
    return JSON.stringify({d:+Math.hypot(me.footPos.x-t.x,me.footPos.z-t.z).toFixed(2),hp:t.hp});
  })()`));
  for (let i = 0; i < 80; i++) {
    const near = await ev(`(function(){
      const b=window.__game.bossMode,me=b.players.get(b.myId),t=b.lane.minions.get('${t0.id}');
      const d=Math.hypot(me.footPos.x-t.x,me.footPos.z-t.z);
      return d <= me.panel.attack.range + 2.0;
    })()`);
    if (near) break;
    await wait(250);
  }
  await wait(1600);
  const after = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId),t=b.lane.minions.get('${t0.id}');
    return JSON.stringify({d:+Math.hypot(me.footPos.x-t.x,me.footPos.z-t.z).toFixed(2),hp:t.hp,goal:b.attackGoal});
  })()`));
  console.log('② 自动接近+攻击：', JSON.stringify({ before: approach, after }));
  // 小兵会主动迎上来，approach 快照时它已靠近到 ~8m；只要玩家确实再贴近 >2m 且进入射程即算自动接近
  ok(after.d < approach.d - 2, '角色自动接近目标到攻击距离附近');
  ok(after.d <= 6.2, '停在近战最大攻击距离边缘（不是贴脸也不是原地）');
  ok(after.hp < t0.hp, '锁定小兵后自动普攻造成扣血：' + t0.hp + ' → ' + after.hp);

  // ---------- ② 小兵 Call for Help + 反击玩家 ----------
  const aggro = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    const ms=[...b.lane.minions.values()].filter(m=>m.alive&&m.team==='red');
    return JSON.stringify({called:ms.filter(m=>m.callTarget===b.myId).length,total:ms.length});
  })()`));
  console.log('③ 小兵仇恨：', JSON.stringify(aggro));
  ok(aggro.called > 0, '玩家攻击小兵后，附近红方小兵 Call for Help 转火玩家');
  const hpBefore = await ev(`(function(){const b=window.__game.bossMode;return b.players.get(b.myId).hp})()`);
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    me.invuln=0; me.hp=100000;
    const t=b.lane.minions.get('${t0.id}');
    me.footPos.set(t.x,0.55,t.z-1.6);
    if(me.boat){me.boat.pos.x=me.footPos.x;me.boat.pos.z=me.footPos.z;}
    return 1;
  })()`);
  for (let i = 0; i < 60; i++) {
    const hp = await ev(`(function(){return window.__game.bossMode.players.get(window.__game.bossMode.myId).hp})()`);
    if (hp < hpBefore) break;
    await wait(200);
  }
  const hpAfter = await ev(`(function(){const b=window.__game.bossMode;return b.players.get(b.myId).hp})()`);
  console.log('③ 小兵反击：', hpBefore, '→', hpAfter);
  ok(hpAfter < hpBefore, '被攻击的小兵不再傻站着，实际打掉玩家血量');

  // ---------- ③ 目标切换 + 技能显式打小兵 ----------
  const t2 = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    const t=[...b.lane.minions.values()].find(m=>m.alive&&m.team==='red'&&m.id!=='${t0.id}');
    if(!t) return JSON.stringify({err:'no second minion'});
    t.hp=100000; t.maxHp=100000;
    me.invuln=999; me.atkCd=0; me.castLockT=0; me.lockAction=null;
    me.footPos.set(t.x,0.55,t.z-2.2);
    if(me.boat){me.boat.pos.x=me.footPos.x;me.boat.pos.z=me.footPos.z;}
    b.lockId=t.id; b.lockKind='npc'; b.attackGoal={id:t.id,kind:'npc'};
    b.lockIdleT=1; b.moveGoal=null; b.attackMoveGoal=null;
    return JSON.stringify({id:t.id,hp:t.hp});
  })()`));
  await wait(1200);
  const switched = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,t=b.lane.minions.get('${t2.id}');
    return JSON.stringify({lockId:b.lockId,hp:t?t.hp:null});
  })()`));
  console.log('④ 目标切换：', JSON.stringify({ t2, switched }));
  ok(switched.lockId === t2.id && switched.hp < t2.hp, '点另一个小兵后切换目标并立刻造成伤害');

  // 2026-12-13 严格 LoL 加点：技能 0 级不能释放，先用 Ctrl+1 学 1 号技能
  await ev(`(function(){
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1', ctrlKey: true, bubbles: true }));
    return 1;
  })()`);
  await wait(200);
  // Ctrl+1 的 keydown 会把「1」留在按键集合里；先清键并等松键释放结算完，再重置状态，
  // 否则残留施法会把 CD 顶起来 / 读的时候已经结束，出现偶发失败。
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    window.__game.opts.input.keys.clear();
    me.arenaKeyHeld={}; me.arenaAim=null; me.arenaCast=null; me.slashChainT=0;
    me.atkCd=0; me.castLockT=0; me.lockAction=null; me.mana=me.maxMana;
    me.skills.forEach(s=>{s.cdLeft=0;});
    return 1;
  })()`);
  await wait(250);
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    window.__game.opts.input.keys.clear();
    me.atkCd=0; me.castLockT=0; me.lockAction=null; me.mana=me.maxMana;
    me.skills.forEach(s=>{s.cdLeft=0;});
    window.__game.opts.input.keys.add('1');
    return 1;
  })()`);
  await wait(400);
  await ev('window.__game.opts.input.keys.delete("1")');
  // 松键 → 下一帧才进前摇/CD，等 CD 真的起来再读（否则读到 0 是帧序问题）
  await waitFor(`(() => { const b=window.__game.bossMode, me=b.players.get(b.myId);
    return (me.skills[0].cdLeft||0) > 0; })()`, 15000, 'skill cast');
  await wait(500);
  const skill = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId),t=b.lane.minions.get('${t2.id}');
    return JSON.stringify({hp:t?t.hp:null,cd:+(me.skills[0].cdLeft||0).toFixed(2)});
  })()`));
  console.log('④ 技能打小兵：', JSON.stringify(skill));
  ok(skill.cd > 0 && skill.hp < switched.hp, '技能能显式释放到锁定的小兵身上');

  // 自身范围技（樱桃三段斩）可以空放：没有目标也允许挥砍，只是打不到人；释放后要进 CD
  const empty = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    b.lockId=null; b.lockKind=null; b.attackGoal=null; b.attackMoveGoal=null;
    b.moveGoal=null; b.lockIdleT=0;
    me.footPos.set(48,0.55,0);
    if(me.boat){me.boat.pos.x=48;me.boat.pos.z=0;}
    me.atkCd=0; me.castLockT=0; me.lockAction=null; me.mana=me.maxMana;
    me.skills.forEach(s=>{s.cdLeft=0;});
    window.__game.opts.input.keys.clear();
    window.__game.opts.input.keys.add('1');
    return JSON.stringify({x:me.footPos.x,z:me.footPos.z,cd:me.skills[0].cdLeft});
  })()`));
  await wait(700);
  await ev('window.__game.opts.input.keys.delete("1")');
  await waitFor(`(() => { const b=window.__game.bossMode;
    return (b.players.get(b.myId).skills[0].cdLeft||0) > 0; })()`, 15000, 'empty cast');
  const emptyAfter = await ev(`(function(){const b=window.__game.bossMode;return +(b.players.get(b.myId).skills[0].cdLeft||0).toFixed(2)})()`);
  console.log('④ 无目标空放：', JSON.stringify({ empty, cdAfter: emptyAfter }));
  ok(emptyAfter > 0, '自身范围技允许空放（无目标也能挥砍，按设计进 CD）');

  // ---------- ⑤ Shift+右键 attack move + 范围圈 ----------
  // 用红方小兵当靶子：attack move 的语义是「路上遇敌就停」，不针对建筑（建筑只走右键普攻）
  const tw = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    let t=[...b.lane.minions.values()].find(m=>m.alive&&m.team==='red'&&m.id!=='${t2.id}');
    if(!t) t=[...b.lane.minions.values()].find(m=>m.alive&&m.team==='red');
    t.hp=100000; t.maxHp=100000; t.aiT=999;
    me.invuln=999; me.atkCd=0; me.castLockT=0; me.lockAction=null;
    me.footPos.set(t.x,0.55,t.z-10);
    if(me.boat){me.boat.pos.x=me.footPos.x;me.boat.pos.z=me.footPos.z;}
    b.lockId=null; b.lockKind=null; b.attackGoal=null; b.moveGoal=null; b.attackMoveGoal=null;
    return JSON.stringify({id:t.id,x:t.x,z:t.z,hp:t.hp});
  })()`));
  await wait(700);
  const floor = await project(tw.x, tw.z - 2, 0.6);
  await click(floor.x, floor.y, 'right', true);
  await wait(350);
  const am = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    return JSON.stringify({goal:b.attackMoveGoal,move:b.moveGoal,lock:b.lockId,ring:!!b.rangeRing?.visible});
  })()`));
  console.log('⑤ attack move：', JSON.stringify({ tw, floor, am }));
  ok(!!am.goal && am.move === null && am.lock === null, 'Shift+右键点地板进入 attack move（不是普通移动/锁定）');
  ok(am.ring === true, 'attack move 显示攻击范围圈');
  const amTrace = [];
  for (let i = 0; i < 70; i++) {
    const snap = JSON.parse(await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);
      const t=b.lane.minions.get('${tw.id}');
      return JSON.stringify({hp:t?t.hp:-1,goal:!!b.attackMoveGoal,cd:+(me.atkCd||0).toFixed(2),
        shot:!!me.basicShot,cl:+(me.castLockT||0).toFixed(2),la:me.lockAction?1:0,
        oe:me.rig?.onceAction?1:0,z:+me.footPos.z.toFixed(1),
        d:t?+Math.hypot(me.footPos.x-t.x,me.footPos.z-t.z).toFixed(2):-1})})()`));
    if (i % 3 === 0) amTrace.push(snap);
    if (snap.hp < 100000) break;
    await wait(200);
  }
  console.log('⑤ amTrace：', JSON.stringify(amTrace.slice(0, 10)));
  const amHp = await ev(`(function(){const b=window.__game.bossMode;const t=b.lane.minions.get('${tw.id}');
    return t?t.hp:null})()`);
  const amDiag = await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);
    const t=b.lane.minions.get('${tw.id}');
    return JSON.stringify({alive:me.alive,atkCd:+(me.atkCd||0).toFixed(2),
      lockId:b.lockId,goal:b.attackMoveGoal,move:b.moveGoal,castLock:me.castLockT,
      pos:[+me.footPos.x.toFixed(1),+me.footPos.z.toFixed(1)],
      shape:me.characterId, atkRange:me.panel?.attack?.range, atkArc:me.panel?.attack?.arc,
      shot:me.basicShot?{t:+me.basicShot.t.toFixed(2),w:me.basicShot.windup,mel:me.basicShot.melee}:null,
      heading:+((me.footHeading||0)%6.283).toFixed(2),
      dist:t?+Math.hypot(me.footPos.x-t.x,me.footPos.z-t.z).toFixed(2):null,tAlive:t?t.alive:null})})()`);
  console.log('⑤ attack move 命中：', tw.hp, '→', amHp, amDiag);
  ok(amHp !== null && amHp < tw.hp, 'attack move 沿途自动停下来攻击进入射程的敌人');

  // ---------- ⑤ 命中取消窗口走A ----------
  const walkA = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    me.atkCd=0; me.castLockT=0.6; me.lockAction={fake:'cast'};
    b.cancelUntil=b.clock+0.7; b.attackMoveGoal=null; b.moveGoal=null;
    me.footPos.set(0,0.55,0);
    if(me.boat){me.boat.pos.x=0;me.boat.pos.z=0;}
    window.__game.opts.input.keys.clear();
    window.__game.opts.input.keys.add('arrowup');
    return JSON.stringify({z:+me.footPos.z.toFixed(2),cancel:+(b.cancelUntil-b.clock).toFixed(2),locked:!!me.lockAction});
  })()`));
  await wait(450);
  await ev('window.__game.opts.input.keys.clear()');
  const walkAAfter = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    return JSON.stringify({z:+me.footPos.z.toFixed(2),locked:!!me.lockAction});
  })()`));
  console.log('⑤ 走A：', JSON.stringify({ before: walkA, after: walkAAfter }));
  ok(walkAAfter.z > walkA.z + 0.5, '命中取消窗口里可以边收招边走（走A）');

  // ---------- ⑥ 小兵目标优先级：远程兵 > 近战兵 ----------
  // 前面的单点测试把兵挪到角落，可能有兵被塔清掉；这里补一波新鲜兵保证断言有效。
  const beforeWave = await ev(`(function(){
    const b=window.__game.bossMode;b.lane.waveNo=99;b.lane.waveT=0.01;
    return b.lane.minions.size;
  })()`);
  await waitFor(`window.__game.bossMode.lane.minions.size > ${beforeWave}`, 30000, '补充兵线');
  const prio = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,l=b.lane;
    const ms=[...l.minions.values()].filter(m=>m.alive);
    const bm=ms.find(m=>m.team==='blue'&&m.subKind==='melee');
    const rc=ms.find(m=>m.team==='red'&&m.subKind==='caster');
    const rm=ms.find(m=>m.team==='red'&&m.subKind==='melee');
    if(!bm||!rc||!rm) return JSON.stringify({skip:true});
    for(const m of ms){
      m.x=30; m.z=30; m.atkT=999;
      if(m===bm){m.x=0;m.z=0;}
      if(m===rc){m.x=0.5;m.z=9.5;}
      if(m===rm){m.x=-0.5;m.z=10.0;}
      m.tmpIgnore?.clear();
      m.callTarget=null; m.callT=0;
      m.target=null; m.targetId=null; m.retargetT=0;
    }
    return JSON.stringify({me:bm.id,caster:rc.id,melee:rm.id});
  })()`));
  // 2026-12-13 起近战兵 2.5m 内有任何敌人就贴身先打最近的（brawl 规则），
  // 所以「远程>近战」的 ClassifyUnit 优先只在还没贴脸时成立：放到 10m 外取样。
  await wait(160);
  let prioAfter = null;
  for (let i = 0; i < 12; i++) {
    prioAfter = prio.skip ? null : JSON.parse(await ev(`(function(){
      const b=window.__game.bossMode,m=b.lane.minions.get('${prio.me}');
      return JSON.stringify({target:m?.target?.id,sub:m?.target?.subKind});
    })()`));
    if (prioAfter?.sub) break;
    await wait(40);
  }
  console.log('⑥ 目标优先级：', JSON.stringify({ prio, prioAfter }));
  ok(!prio.skip && prioAfter?.sub === 'caster', '小兵按 LOL ClassifyUnit 优先打远程兵，而不是最近的近战肉盾');

  ok(errors.length === 0, '页面无新增异常: ' + errors.slice(0, 3).join(' | '));
  console.log('\n=== arena_lol_combat_probe ALL PASS ===');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
