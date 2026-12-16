// 竞技场视觉修复验收：
//   ① 右键目标不再额外生成血条（保留头顶带头像的常驻血条）
//   ② 角色模型比小兵高一些（LoL 大乱斗比例）
//   ③ 建筑挡住本机角色时，建筑半透明渐隐，角色始终可见
// 用法：node tests/arena_visual_fix_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-visual-' + Date.now());
const port = 9601;
const httpPort = 5201;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};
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
  for (let i = 0; i < 200 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
  }
  if (!tabs?.length) throw new Error('Edge CDP 未就绪');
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
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 120000);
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
  const waitFor = async (expr, timeout = 90000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 120000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 120000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(800,500);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 30000);
  await ev(`(() => { const b=window.__game.bossMode; b.intro=0; b.cinema=0; b.countdown=0; b.phase='fight'; b.lane.waveT=0.01; return 1; })()`);
  await waitFor('window.__game.bossMode.lane.minions.size >= 8', 30000, 'first wave');
  // 等近战兵 GLB 与角色骨骼都加载完
  await waitFor(`[...window.__game.bossMode.lane.visuals.values()].some(v=>v.kind==='melee'&&v.glb)`, 90000, 'minion glb');
  await waitFor('!!window.__game.bossMode.players.get(window.__game.bossMode.myId)?.rig?.loaded', 90000, 'hero rig');

  // 动画姿态下的真实身高：蒙皮网格的绑定姿态 bbox 会虚高（抬手/持剑），
  // 取骨骼世界坐标最高点减地面高度才是屏幕上看到的高度。
  const sizes2 = JSON.parse(await ev(`(() => {
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    const H=(root)=>{ if(!root) return 0; root.updateWorldMatrix(true,true);
      let mx=-Infinity;
      root.traverse((o)=>{ if(!o.isBone) return;
        const p=o.getWorldPosition(new (window.__game.camera.position.constructor)());
        if(p.y>mx)mx=p.y; });
      return Number.isFinite(mx)? +(mx-b.lane.groundY).toFixed(2):0; };
    const vis=[...b.lane.visuals.values()].find(v=>v.kind==='melee'&&v.glb);
    const hero=me.rig?.root;
    return JSON.stringify({ heroH: H(hero), minionH: H(vis?.root),
      heroScale: hero? +hero.scale.y.toFixed(2):0 });
  })()`));
  console.log('② 尺寸：', JSON.stringify(sizes2));
  ok(sizes2.heroH > sizes2.minionH * 1.15,
    '角色模型比近战兵高（不再是「比小兵还小」）', sizes2);

  // ---------- ① 点击目标不再生成第二条血条 ----------
  const clickInfo = JSON.parse(await ev(`(() => {
    const b=window.__game.bossMode, g=window.__game;
    // 点选只认敌方单位：固定取一个蓝方小兵会点到己方单位（不可锁定），探针须选敌军
    const me0=b.players.get(b.myId);
    const t=[...b.lane.minions.values()].find(m=>m.alive&&m.kind==='minion'&&m.team!==me0?.team);
    const v=new (g.camera.position.constructor)(t.x,1.9,t.z).project(g.camera);
    const r=g.renderer.domElement.getBoundingClientRect();
    const x=Math.round(r.left+(v.x*0.5+0.5)*r.width), y=Math.round(r.top+(-v.y*0.5+0.5)*r.height);
    g.renderer.domElement.dispatchEvent(new MouseEvent('mousedown',{button:2,clientX:x,clientY:y,bubbles:true,cancelable:true}));
    document.dispatchEvent(new MouseEvent('mouseup',{button:2,clientX:x,clientY:y,bubbles:true,cancelable:true}));
    // 锁定圈在下一帧的 #updateLockRing 里才亮，探针要手动推几帧
    for (let i = 0; i < 4; i++) b.update(0.05);
    return JSON.stringify({ locked: b.lockId, lockKind: b.lockKind,
      frame: !!document.getElementById('arena-target-frame'),
      lockBar: !!b.lockBar, lockBarVisible: !!b.lockBar?.spr?.visible,
      ring: !!b.lockRing?.visible });
  })()`));
  console.log('① 点击目标：', JSON.stringify(clickInfo));
  ok(clickInfo.locked, '右键仍能锁定目标（功能保留）');
  ok(clickInfo.ring, '锁定圈保留');
  ok(!clickInfo.frame, '顶部「点击目标血条框」已删除');
  ok(!clickInfo.lockBar || !clickInfo.lockBarVisible, '点击后不再额外生成浮动血条');

  // ---------- ③ 建筑遮挡 → 建筑半透明 ----------
  const fade = JSON.parse(await ev(`(() => {
    const b=window.__game.bossMode, me=b.players.get(b.myId), lane=b.lane, cam=window.__game.camera;
    const t=lane.towers.find(t=>t.alive);
    if(!t||!me) return JSON.stringify({none:true});
    // 把塔挪到镜头与角色之间
    t.x=me.footPos.x; t.z=me.footPos.z+6;
    lane.visuals.get(t.id).root.position.set(t.x, lane.groundY, t.z);
    cam.position.set(me.footPos.x, 6, me.footPos.z+14);
    cam.lookAt(me.footPos.x, 1, me.footPos.z);
    for(let i=0;i<20;i++) b.update(0.05);
    const mats=[]; lane.visuals.get(t.id).root.traverse(o=>{ if(o.isMesh&&o.material){
      const arr=Array.isArray(o.material)?o.material:[o.material]; for(const m of arr) mats.push(m); } });
    const minOp = mats.length ? Math.min(...mats.map(m=>m.opacity)) : 1;
    const transparent = mats.some(m=>m.transparent);
    const fading = lane.visuals.get(t.id).fade;
    // 同帧渲染一张「塔半透明，角色透出来」的取证图（主循环下一帧会把镜头拉回）
    let img = '';
    try { window.__game.renderer.render(window.__game.scene, window.__game.camera);
      img = window.__game.renderer.domElement.toDataURL('image/jpeg', 0.82); } catch {}
    // 恢复：把塔放回原位并等淡入
    t.x=0; t.z=15; lane.visuals.get(t.id).root.position.set(0, lane.groundY, 15);
    for(let i=0;i<30;i++) b.update(0.05);
    const mats2=[]; lane.visuals.get(t.id).root.traverse(o=>{ if(o.isMesh&&o.material){
      const arr=Array.isArray(o.material)?o.material:[o.material]; for(const m of arr) mats2.push(m); } });
    const maxOp = mats2.length ? Math.max(...mats2.map(m=>m.opacity)) : 1;
    return JSON.stringify({ id:t.id, mats:mats.length, minOp:+minOp.toFixed(2), transparent,
      fade:+(fading||0).toFixed(2), maxOpAfter:+maxOp.toFixed(2), img });
  })()`));
  console.log('③ 遮挡：', JSON.stringify(fade));
  if (fade.img) {
    const base = String(fade.img).split(',')[1] || '';
    if (base) {
      fs.mkdirSync('D:/3dgame-tmp/shots', { recursive: true });
      fs.writeFileSync('D:/3dgame-tmp/shots/arena_occlusion_fade.jpg', Buffer.from(base, 'base64'));
      console.log('   取证截图 -> D:/3dgame-tmp/shots/arena_occlusion_fade.jpg');
    }
  }
  ok(!fade.none && fade.mats > 0 && fade.minOp < 0.65 && fade.minOp > 0.1,
    '建筑挡在镜头与角色之间时半透明渐隐', fade);
  ok(fade.maxOpAfter > 0.95, '角色不再被挡后建筑恢复不透明', fade.maxOpAfter);
  ok(errors.length === 0, '无运行时异常', errors);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
}
console.log('arena visual fix probe PASS');
