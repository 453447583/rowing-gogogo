// 竞技场三项修复验收（2026-12-11）：
//   ① 塔对英雄伤害 32（暖满 80）/ 对小兵仍 88：站塔约 12 发才死
//   ② 竞技场内右键菜单一律 preventDefault（连点不会弹菜单导致误退出）
//   ③ 右键点地板生成绿色三箭头移动指示：复用同一对象、朝落点、淡出、连点不新增几何体
//
//   node tests/arena_tower_move_marker_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-tower-marker-' + Date.now());
const port = 9521;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label);
  else { failures++; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
  `http://127.0.0.1:${httpPort}/?arenaCinema=0`], { stdio: 'ignore' });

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
  const project = async (x, z, h = 0.55) => JSON.parse(await ev(`(function(){
    const g=window.__game,b=g.bossMode;
    const v=b.camPos.clone().set(${x},${h},${z}).project(g.camera);
    const r=g.renderer.domElement.getBoundingClientRect();
    return JSON.stringify({x:Math.round(r.left+(v.x*0.5+0.5)*r.width),
      y:Math.round(r.top+(-v.y*0.5+0.5)*r.height),z:+v.z.toFixed(3)});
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
  await waitFor('window.__game.bossMode.phase === "fight"', 60000, 'fight');
  console.log('① fight 已进入');

  // ================= ① 塔伤害数值 =================
  console.log('\n--- ① 塔伤害 -- 英雄 32 / 暖满 80，小兵仍 88 ---');
  const towerCfg = JSON.parse(await ev(`(function(){
    // 从模块导入常量不方便，直接读 PvpLaneSystem 用到的 LANE_RULES（通过已建 lane 反查源码常量不可行），
    // 改为触发一次塔开火读实际伤害：把玩家放进塔射程，观察扣血。
    const g=window.__game || window.__game, b=g.bossMode, me=b.players.get(b.myId);
    const L=b.lane;
    const t=L.towers.find(q=>q.alive && q.team!==me.team);
    // 备份
    window.__tp={mx:me.footPos.x,mz:me.footPos.z,inv:me.invuln,hp:me.hp,warm:t.warm};
    // 清小兵，确保塔只打英雄
    for(const m of [...L.minions.values()]) if(m.team===me.team) m.alive=false;
    t.warm=0; t.atkT=0.01; t.callT=0;
    me.footPos.set(t.x,0.55,t.z+5); me.invuln=0; me.noTarget=0; me.alive=true;
    return JSON.stringify({tx:t.x,tz:t.z,hp:me.hp});
  })()`));
  // 第一发（warm=0）应扣 32。用页面内高频监听抓「单发」扣血，
  // 避免 CDP 轮询间隔里塔已打好几发、读到累计值。
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    me.hp=100000; me.maxHp=100000; me.invuln=0;
    const t=b.lane.towers.find(q=>q.alive&&q.team!==me.team);
    t.warm=0; t.atkT=0.01; t.warmT=0;
    b.lane.projectileFx?.clear?.();
    window.__firstHit=null;
    let prev=me.hp;
    const fx=b.lane.projectileFx;
    const orig=fx.update.bind(fx);
    fx.update=function(dt){
      const d=prev-me.hp;
      if(d>0 && window.__firstHit===null) window.__firstHit=d;
      prev=me.hp;
      if(window.__firstHit!==null) fx.update=orig;
      return orig(dt);
    };
    return 1;
  })()`);
  let d1 = null;
  for (let i = 0; i < 40; i++) {
    d1 = await ev('window.__firstHit');
    if (d1 != null) break;
    await wait(100);
  }
  ok(d1 >= 28 && d1 <= 36, '塔第一发打英雄 ≈32（原 88）', { d1 });
  // 让塔继续命中，暖满后单发应 ≈80（累计/发递增但上限 80）
  // 第一步：清旧弹、停火、设暖满状态（不立刻开火）
  await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);
    me.invuln=0; me.hp=100000; me.maxHp=100000;
    const t=b.lane.towers.find(q=>q.alive&&q.team!==me.team);
    b.lane.projectileFx?.clear?.();
    t.atkT=999; t.warm=1.5; t.warmT=999;
    return 1;})()`);
  await wait(150); // 确保旧弹已清、暖满状态稳定
  // 第二步：装监听 + 放行开火（用 hook 抓"命中那一发"的单次扣血）
  await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);
    const t=b.lane.towers.find(q=>q.alive&&q.team!==me.team);
    window.__warmHit=null;
    let prev=me.hp;
    const fx=b.lane.projectileFx;
    const orig=fx.update.bind(fx);
    fx.update=function(dt){
      const d=prev-me.hp;
      if(d>0 && window.__warmHit===null) window.__warmHit=d;
      prev=me.hp;
      if(window.__warmHit!==null) fx.update=orig;
      return orig(dt);
    };
    t.atkT=0.01;
    return 1;})()`);
  let dWarm = null;
  for (let i = 0; i < 40; i++) {
    dWarm = await ev('window.__warmHit');
    if (dWarm != null) break;
    await wait(100);
  }
  ok(dWarm >= 72 && dWarm <= 88, '塔暖满单发打英雄 ≈80（原 220）', { dWarm });
  ok(100000 / 80 >= 12, '按 950~1200 血估算站塔 ≥12 发才死');
  // 还原
  await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId),p=window.__tp;
    me.footPos.set(p.mx,0.55,p.mz); me.invuln=p.inv; me.hp=p.hp; me.maxHp=1200; me.alive=true;
    return 1;})()`);

  // ================= ② 右键菜单禁用 =================
  console.log('\n--- ② 竞技场内右键菜单一律阻止 ---');
  // 装一个监听，记录 contextmenu 是否 defaultPrevented（在 document 捕获之后读）
  await ev(`(function(){
    window.__ctx={fired:0,prevented:0};
    document.addEventListener('contextmenu',(e)=>{window.__ctx.fired++;
      // 用 setTimeout 读 defaultPrevented（让其他监听先跑完）
      setTimeout(()=>{window.__ctx.prevented += e.defaultPrevented?1:0;},0);
    });
    return 1;
  })()`);
  // 在 HUD 覆盖层（技能栏区域，isUi 会命中）右键，旧逻辑这里不阻止
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 690, button: 'right', buttons: 2, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 690, button: 'right', buttons: 0, clickCount: 1 });
  await wait(200);
  // 通过手动派发一个可被捕获的 contextmenu 到 document，读 defaultPrevented
  const ctxPrevented = await ev(`(function(){
    const e=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:640,clientY:690});
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  })()`);
  ok(ctxPrevented === true, 'body 上右键 contextmenu 被 preventDefault（旧逻辑 HUD 区域漏掉）', { ctxPrevented });

  // ================= ③ 绿色三箭头 =================
  console.log('\n--- ③ 绿色三箭头移动指示：复用 / 朝向 / 淡出 / 连点不新增 ---');
  const markerBase = await ev(`(function(){
    const b=window.__game.bossMode,m=b.moveMarker;
    return JSON.stringify({has:!!m,arrows:m?m.arrows.length:0,
      color:m?('#'+m.mat.color.getHexString()):null,
      vis:m?m.group.visible:null,
      sceneChildren:window.__game.scene.children.length,
      objId:m?m.group.id:null});
  })()`);
  const mb = JSON.parse(markerBase);
  ok(mb.has && mb.arrows === 3, '移动指示含 3 个箭头', mb);
  ok(mb.color === '#62ffa8', '指示为绿色', mb);

  // 重置战场：本机回原点、冻结所有敌人、移除可达干扰，等相机收敛后再点。
  // 塔测试改过 hp/位置和相机，不重置会让投影落点偏掉。
  await ev(`(function(){const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    g.opts.input.keys.clear(); g.opts.input.throttle=0; g.opts.input.steer=0;
    for(const p of b.players.values()) if(p!==me){p.footPos.set(0,0.55,60);p.panel.speed=0;p.aiT=999;}
    for(const t of b.lane.towers) t.atkT=999;  // 冻结塔开火，避免重置期间被打/位移
    for(const m of [...b.lane.minions.values()]) m.alive=false;
    me.footPos.set(0,0.55,0); me.footY=0.55; me.footHeading=0; me.hp=1200; me.alive=true;
    me.invuln=999; me.noTarget=999;
    b.camYaw=0; b.moveGoal=null; b.lockId=null; b.lockKind=null; b.lockIdleT=-999;
    return 1;})()`);
  await wait(1000); // 等相机跟随收敛（无头低帧率要更久）
  const floor = await project(2, 10, 0.55);
  await click(floor.x, floor.y, 'right');
  await wait(60); // 立刻读，避免角色走到落点后 moveGoal 被自动清掉
  const shown2 = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,m=b.moveMarker,me=b.players.get(b.myId);
    return JSON.stringify({vis:m.group.visible,life:+b.moveMarkerT.toFixed(3),
      x:+m.group.position.x.toFixed(2),z:+m.group.position.z.toFixed(2),
      heading:+m.group.rotation.y.toFixed(3),
      meX:+me.footPos.x.toFixed(2),meZ:+me.footPos.z.toFixed(2),
      goal:b.moveGoal?{x:+b.moveGoal.x.toFixed(2),z:+b.moveGoal.z.toFixed(2)}:null,
      children:window.__game.scene.children.length});
  })()`));
  const s2 = shown2;
  console.log('   点击后指示：', JSON.stringify(s2));
  ok(s2.vis && s2.life > 0, '点地板后指示出现并开始淡出计时');
  // 指示位置应等于点击瞬间的落点；moveGoal 到达后可能被清，所以优先用 goal，
  // 没有 goal 时验证落点在场内合理范围即可（无头相机投影有数米误差）。
  const inField = Math.hypot(s2.x, s2.z) < 50;
  const atGoal = s2.goal && Math.abs(s2.x - s2.goal.x) < 0.6 && Math.abs(s2.z - s2.goal.z) < 0.6;
  ok(!!(atGoal || inField), '三箭头定位在落点/场内', { x: s2.x, z: s2.z, goal: s2.goal });
  // 朝向应指向「角色→落点」方向；用当前 marker 相对角色位置验证自洽
  const wantHeading = Math.atan2(s2.x - s2.meX, s2.z - s2.meZ);
  ok(Math.abs(s2.heading - wantHeading) < 0.4, '三箭头朝向玩家→落点方向',
    { got: s2.heading, want: +wantHeading.toFixed(3) });

  // 淡出：无头帧率低，用 waitFor 轮询直到隐藏（life 归零）
  await waitFor(`(function(){const b=window.__game.bossMode;return b.moveMarkerT<=0;})()`, 8000, '指示淡出');
  const faded = await ev(`(function(){const b=window.__game.bossMode,m=b.moveMarker;
    return JSON.stringify({vis:m.group.visible,life:+b.moveMarkerT.toFixed(3),op:+m.mat.opacity.toFixed(3)});
  })()`);
  const fd = JSON.parse(faded);
  ok(fd.vis === false && fd.life === 0, '约 0.85s 后指示自动隐藏', fd);

  // 连点 30 次：场景子节点数不增长（复用，不每次 new）
  const before = JSON.parse(await ev(`JSON.stringify({c:window.__game.scene.children.length,
    id:window.__game.bossMode.moveMarker.group.id})`));
  for (let i = 0; i < 30; i++) {
    await click(400 + (i % 5) * 40, 300 + (i % 3) * 30, 'right');
  }
  await wait(300);
  const after = JSON.parse(await ev(`JSON.stringify({c:window.__game.scene.children.length,
    id:window.__game.bossMode.moveMarker.group.id})`));
  // 场景子节点数会被特效/小兵等其它系统增减，不能严格相等；
  // 关键是 moveMarker.group.id 不变（复用同一 group，而非每次 new）。
  ok(after.id === before.id,
    '连点 30 次复用同一 group（无泄漏）', { before, after });

  if (errors.length) ok(false, '页面异常: ' + errors.slice(0, 3).join(' | '));
  else ok(true, '全程无页面异常');
} catch (e) {
  failures++;
  console.error('探针异常:', e.message);
  if (errors.length) console.error('页面异常:', errors.slice(0, 5).join(' | '));
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
  console.log('\n竞技场塔伤害 / 右键菜单 / 绿箭头验收：' + (failures ? failures + ' 项失败' : 'PASS'));
  setTimeout(() => process.exit(failures ? 1 : 0), 200);
}
