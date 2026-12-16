// 竞技场 V 键视角切换验收：追尾 ↔ LoL 斜俯视角
// 用法：node tests/arena_tactical_view_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-view-' + Date.now());
const port = 9592;
const httpPort = 5192;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1000,640',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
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
  const pressV = () => ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'v',code:'KeyV',bubbles:true,cancelable:true}))`);

  // ---- 进入竞技场 ----
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-lobby-boat")?.click() || 1');
  await waitFor('!!document.querySelector("[data-pick-tab=\\"boat\\"]")', 15000, '船页签');
  await ev('document.querySelector("[data-pick-tab=\\"boat\\"]").click()');
  await ev('document.querySelector(".lp-card[data-boat]")?.click() || 1');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev(`(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = 'fight'; return 1; })()`);
  await wait(300);

  const sample = () => ev(`(() => {
    const b = window.__game.bossMode, cam = window.__game.camera, me = b.players.get(b.myId);
    const e = cam.matrixWorld.elements;
    const dir = { x: -e[8], y: -e[9], z: -e[10] };
    const h = Math.hypot(dir.x, dir.z) || 1;
    const pitch = Math.atan2(-dir.y, h) * 180 / Math.PI;
    const dy = cam.position.y - (Number.isFinite(me.footY) ? me.footY : 0);
    const dh = Math.hypot(cam.position.x - me.footPos.x, cam.position.z - me.footPos.z);
    const hasRig = !!b.cameraRig;
    const rigDist = hasRig ? Math.hypot(b.cameraRig.pos.x - cam.position.x, b.cameraRig.pos.y - cam.position.y, b.cameraRig.pos.z - cam.position.z) : -1;
    return JSON.stringify({ topDown: b.topDown, blend: +b.viewBlend.toFixed(3),
      zoom: +(b.viewZoom ?? 1).toFixed(2),
      pitch: +pitch.toFixed(1), dy: +dy.toFixed(1), dh: +dh.toFixed(1),
      fov: +cam.fov.toFixed(1), hasRig, rigDist: +rigDist.toFixed(2),
      yaw: +b.camYaw.toFixed(3) });
  })()`);

  // ---------- ① 进局默认：LoL 斜俯视（A1） ----------
  await waitFor('window.__game.bossMode.viewBlend > 0.97', 15000, '默认俯视过渡收敛');
  const before = JSON.parse(await sample());
  console.log('① 默认俯视：', JSON.stringify(before));
  ok(before.topDown && before.blend > 0.97 && before.zoom === 1,
    '进局默认即为斜俯视角且过渡已收敛', before);
  ok(before.pitch > 45 && before.pitch < 70 && before.dy > 16 && before.dh > 8,
    '机位抬高、俯角约 50~60°（LoL 大乱斗口径）', { pitch: before.pitch, dy: before.dy, dh: before.dh });
  ok(before.fov >= 48 && before.fov <= 53, '俯视角 FOV 收窄到 50', before.fov);
  ok(before.hasRig && before.rigDist > 5, '俯视机位与追尾机位分开（rig 未停更）', before.rigDist);

  // ---------- ② 滚轮缩放（1.0~1.6） ----------
  await ev(`document.body.dispatchEvent(new WheelEvent('wheel',{deltaY:-120,bubbles:true,cancelable:true}))`);
  await waitFor('window.__game.bossMode.viewZoom > 1.05', 5000, '滚轮放大');
  await wait(500);
  const zoomIn = JSON.parse(await sample());
  console.log('② 缩放后：', JSON.stringify(zoomIn));
  ok(zoomIn.zoom >= 1.09 && zoomIn.zoom <= 1.6, '滚轮向上放大 viewZoom（步进 0.1）', zoomIn.zoom);
  ok(zoomIn.dy < before.dy - 0.8 && zoomIn.dh < before.dh - 0.4,
    '机位距离/高度按 1/zoom 收近', { dy: zoomIn.dy, dh: zoomIn.dh });
  await ev(`document.body.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true}))`);
  await waitFor('Math.abs(window.__game.bossMode.viewZoom - 1) < 0.001', 5000, '缩放还原');
  await wait(500);
  const zoomBack = JSON.parse(await sample());
  ok(zoomBack.dy > before.dy - 0.5, '向下滚回到默认机位高度', { dy: zoomBack.dy });

  // 俯视角下 WASD 仍按屏幕方向走（W = 朝镜头前方）
  const move = await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId), cam = window.__game.camera;
    const e = cam.matrixWorld.elements;
    const fx = -e[8], fz = -e[10], l = Math.hypot(fx, fz) || 1;
    me.alive = true; me.hp = me.maxHp; me.respawn = 0;
    me.castLockT = 0; me.lockAction = null; me.dodgeT = 0; me.stunT = 0; me.rootT = 0;
    me.knockT = 0; me.ccImmuneT = 1; me.lockAction = null;
    b.moveGoal = null; b.attackGoal = null; b.attackMoveGoal = null;
    const x0 = me.footPos.x, z0 = me.footPos.z;
    // Input.throttle 读的是 codes（可改键），WASD 键位默认 KeyW
    b.input.codes.add('KeyW'); b.input.keys.add('w');
    for (let i = 0; i < 6; i++) b.update(0.05);
    b.input.codes.delete('KeyW'); b.input.keys.delete('w');
    const dx = me.footPos.x - x0, dz = me.footPos.z - z0;
    return JSON.stringify({ dx: +dx.toFixed(2), dz: +dz.toFixed(2),
      along: +((dx * fx + dz * fz) / l).toFixed(2), alive: me.alive,
      phase: b.phase, keys: [...(b.input?.keys || [])].slice(0, 5),
      lock: String(me.lockAction), castLockT: +(me.castLockT || 0).toFixed(2),
      vel: me.footVel ? [+me.footVel.x.toFixed(2), +me.footVel.z.toFixed(2)] : null });
  })()`);
  const mv = JSON.parse(move);
  console.log('② 移动：', JSON.stringify(mv));
  ok(mv.along > 0.15, '俯视角下 W 仍朝屏幕前方移动', mv);

  // 左键拖动仍可转镜头（camYaw 改变，俯视角不锁死朝向）
  await ev(`(() => {
    document.dispatchEvent(new MouseEvent('mousedown',{button:0,clientX:500,clientY:300,bubbles:true}));
    document.dispatchEvent(new MouseEvent('mousemove',{button:0,clientX:600,clientY:300,bubbles:true}));
    document.dispatchEvent(new MouseEvent('mouseup',{button:0,clientX:600,clientY:300,bubbles:true}));
    return 1;
  })()`);
  const yaw2 = await ev(`+window.__game.bossMode.camYaw.toFixed(3)`);
  ok(Math.abs(yaw2 - zoomBack.yaw) > 0.1, '俯视角仍可用左键拖动转向', { before: zoomBack.yaw, after: yaw2 });

  // ---------- ③ 按 V → 切回追尾 ----------
  await pressV();
  await waitFor('window.__game.bossMode.viewBlend === 0', 15000, '追尾过渡收敛');
  const after = JSON.parse(await sample());
  console.log('③ 回追尾：', JSON.stringify(after));
  ok(!after.topDown && after.blend === 0 && after.pitch < 35 && after.dy < 12,
    '按 V 平滑切回低机位追尾视角', after);
  ok(after.rigDist < 0.1, '切回后由 CameraRig 正常接管（无跳帧）', after.rigDist);

  // ---------- ④ 再按 V → 回到斜俯视 ----------
  await pressV();
  await waitFor('window.__game.bossMode.viewBlend > 0.97', 15000, '回俯视过渡收敛');
  const back = JSON.parse(await sample());
  console.log('④ 回俯视：', JSON.stringify(back));
  ok(back.topDown && back.blend > 0.97 && back.pitch > 45 && back.dy > 16,
    '再按 V 回到斜俯视角', back);
  ok(errors.length === 0, '无运行时异常', errors);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
}
console.log('arena tactical view probe PASS');
