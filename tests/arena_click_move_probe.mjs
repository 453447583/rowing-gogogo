// 竞技场 LOL 式鼠标操作验收：
//   ① 右键点地板 → moveGoal + 角色走过去；WASD 一按就接管
//   ② 左键按住拖镜头才转；右键拖动不转镜头也不误点地板
//   ③ 右键点敌人锁定；顶部目标血条框显示名字/血量，小兵/塔同样能显示
//
//   node tests/arena_click_move_probe.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-click-' + Date.now());
const port = 9512;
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

  // 固定本机位置/朝向，冻结 AI，避免干扰采样
  await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    g.opts.input.keys.clear(); g.opts.input.throttle=0; g.opts.input.steer=0;
    for(const p of b.players.values()) if(p.ai) p.aiT=999;
    me.footPos.set(0,0.55,0); me.footY=0.55; me.footHeading=0; me.invuln=999;
    b.camYaw=0; b.moveGoal=null; b.lockId=null; b.lockKind=null;
    return 1;
  })()`);
  await wait(600);

  // ---------- ① 右键点地板移动 ----------
  const floor = await project(1.5, 8, 0.55);
  await click(floor.x, floor.y, 'right');
  await wait(250);
  let s = await state();
  console.log('① 点地板：', JSON.stringify(s));
  // 无头环境相机平滑仍在收敛，落点允许数米误差；方向正确即可
  ok(!!s.goal && s.goal.z > 6 && Math.abs(s.goal.x) < 6, '右键点地板生成 moveGoal');
  let arrived = false;
  for (let i = 0; i < 20; i++) {
    // 到达阈值内 moveGoal 会被自动清掉，所以到达判定要同时接受 goal=null
    arrived = await ev('(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);'
      + 'const near=b.moveGoal?Math.hypot(me.footPos.x-b.moveGoal.x,me.footPos.z-b.moveGoal.z)<1.2:false;'
      + 'return me.footPos.z>4 && (!b.moveGoal || near);})()');
    if (arrived) break;
    if (i % 4 === 0) console.log('   [move]', await ev(`(function(){
      const b=window.__game.bossMode,me=b.players.get(b.myId);
      return JSON.stringify({x:+me.footPos.x.toFixed(2),z:+me.footPos.z.toFixed(2),
        goal:b.moveGoal,lock:+(me.castLockT||0).toFixed(2),act:me.lockAction||null,
        once:me.rig?.onceAction||null,spd:me.panel.speed,keys:[...(window.__game.opts.input.keys||[])]});
    })()`));
    await wait(500);
  }
  ok(arrived, '角色实际走到落点');
  s = await state();
  ok(s.z > 4, '角色实际朝落点移动');

  // WASD 一按，点地板的自动寻路立即让位
  // Input#throttle 直接认 arrowup，keys.add('w') 只会进 keys 集合、不会改变 throttle
  await ev('(function(){const g=window.__game,b=g.bossMode;b.moveGoal={x:0,z:15};g.opts.input.keys.add("arrowup");return 1})()');
  await wait(350);
  s = await state();
  ok(s.goal === null, 'WASD 接管，moveGoal 清空');
  await ev('window.__game.opts.input.keys.clear()');

  // ---------- ② 左键拖镜头 / 右键拖动不转镜头 ----------
  const yaw0 = (await state()).yaw;
  await drag(640, 360, 200, 'right');
  await wait(250);
  const yawR = (await state()).yaw;
  ok(Math.abs(yawR - yaw0) < 1e-6, '右键拖动不转镜头');
  await drag(640, 360, 200, 'left');
  await wait(250);
  const yawL = (await state()).yaw;
  ok(Math.abs(yawL - yawR) > 0.1, '左键拖动转镜头');

  // ---------- ③ 右键点敌人 ----------
  // 2026-12-13 用户口径：点选目标只保留「脚下锁定圈」，顶部目标血条框已删除，
  // 单位头顶自带的「头像 + 等级 + 血量」常驻血条就是唯一血条。
  const aim = JSON.parse(await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    const f=[...b.players.values()].find(p=>p!==me);
    f.footPos.set(me.footPos.x+Math.sin(b.camYaw)*6,0.55,me.footPos.z+Math.cos(b.camYaw)*6);
    f.footY=0.55; f.alive=true; f.invuln=0; f.noTarget=0; f.respawn=0; f.panel.speed=0; f.aiT=999;
    const v=b.camPos.clone().set(f.footPos.x,1.55,f.footPos.z).project(g.camera);
    const r=g.renderer.domElement.getBoundingClientRect();
    return JSON.stringify({id:f.id,hp:Math.round(f.hp),maxHp:Math.round(f.maxHp),
      x:Math.round(r.left+(v.x*0.5+0.5)*r.width),y:Math.round(r.top+(-v.y*0.5+0.5)*r.height)});
  })()`));
  await click(aim.x, aim.y, 'right');
  await wait(350);
  s = await state();
  console.log('② 点敌人：', JSON.stringify({ aim, state: s }));
  ok(s.lockId === aim.id, '右键点敌人锁定目标');
  ok(!s.panel, '不再弹顶部目标血条框（只留脚下锁定圈）');
  ok(await ev('!!window.__game.bossMode.lockRing?.visible'), '锁定圈跟着目标亮起');

  // 小兵/塔：同样不该出现顶部框（名称映射随框一起下线）
  await ev(`(function(){
    const b=window.__game.bossMode,l=b.lane,me=b.players.get(b.myId);
    const t=l.towers.find(q=>q.alive && q.team!==me.team);
    b.lockId=t.id; b.lockKind='npc';
    return 1;
  })()`);
  await wait(350);
  s = await state();
  console.log('③ 塔目标：', JSON.stringify({ lock: s.lockId, panel: s.panel }));
  ok(s.lockId && !s.panel, '点塔也不出现顶部目标框');

  try {
    const shot = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    mkdirSync('D:/3dgame-tmp', { recursive: true });
    writeFileSync('D:/3dgame-tmp/arena_click_target.jpg', Buffer.from(shot.data, 'base64'));
    console.log('   截图 -> D:/3dgame-tmp/arena_click_target.jpg');
  } catch (e) { console.log('   (截图跳过:', e.message, ')'); }

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n竞技场点击移动 / 目标血条框验收：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
