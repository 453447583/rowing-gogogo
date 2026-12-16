// 大乱斗布景修正验收：
//   ① 半透明白色圆顶冰丘（程序化，非整块 GLB）左右匀称散布路两侧雪地
//   ② 海草加密（6 坨 × 20 = 120）、深蓝近地板色、每株带地面阴影贴图
//   ③ 烽火台挂 Effekseer 真火焰（fx.attached 常驻 key）
//   ④ 镜头只在按住左键拖动时转：不按/右键拖动 camYaw 不变；左键拖动才变
//
//   node tests/arena_decor_fix_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-decor-' + Date.now());
const port = 9503;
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
      if (/texImage2D|getParameter|effekseer|null function/.test(msg)) return;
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
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① fight 已进入');

  // 圆顶冰丘是同步生成的，但仍轮询以兼容异步布景顺序
  await waitFor(`(function(){let n=0;for(const h of window.__game.track.group.children){if(h.userData.__arenaDecor==='ice')n++;}return n>=3;})()`, 30000, '冰丘散布完成');
  await wait(1200);

  // ---------- ① 圆顶冰丘：数量 / 左右匀称 / 不在中路 / 雪顶冰丘 GLB（缺资源时程序化兜底） ----------
  const ice = JSON.parse(await ev(`(function(){
    const g=window.__game, tr=g.track;
    const list=[];
    for(const h of tr.group.children){ if(h.userData.__arenaDecor!=='ice') continue;
      const meshes=[]; h.traverse(o=>{ if(o.isMesh) meshes.push(o); });
      const m=h.children.find(c=>c.isMesh);
      const par=m?.geometry?.parameters||{};
      const isProc=!!m?.geometry?.type?.includes('Sphere') && par.thetaLength>1.5 && par.thetaLength<1.8;
      const isGlb=meshes.some(o=>o.material&&o.material.map);
      list.push({
        x:+h.position.x.toFixed(1), z:+h.position.z.toFixed(1), y:+h.position.y.toFixed(2),
        dome: isGlb || (isProc && +(m?.scale?.y||0).toFixed(2) < 1),
      });
    }
    const inLane=list.filter(p=>Math.abs(p.x)<11.5).length;
    const radii=list.map(p=>Math.hypot(p.x,p.z));
    return JSON.stringify({count:list.length,inLane,left:list.filter(p=>p.x<0).length,right:list.filter(p=>p.x>0).length,
      maxR:+Math.max(0,...radii).toFixed(1), radius:tr.radius,
      dome:list.every(p=>p.dome)});
  })()`));
  console.log('① 圆顶冰丘：', JSON.stringify(ice));
  ok(ice.count === 4, '左右各 2 块圆顶冰丘');
  ok(ice.left === 2 && ice.right === 2, '左右数量匀称');
  ok(ice.inLane === 0, '不挡石板路/中路（|x|≥11.5）');
  ok(ice.maxR <= ice.radius, '全在岛面内');
  ok(ice.dome, '雪顶冰丘（arena_ice_dome.glb，缺资源退回程序化半球）');

  // ---------- ② 海草：120 株 / 深蓝 / 阴影 ----------
  const kelp = JSON.parse(await ev(`(function(){
    const tr=window.__game.track;
    let n=0,shadow=0,r=0,g=0,b=0,ns=0;
    for(const h of tr.group.children){
      const tag=h.userData.__arenaDecor;
      if(tag==='brushShadow') shadow++;
      if(tag==='brushKelp'){
        n++;
        h.traverse(o=>{ if(o.isMesh&&o.material&&o.material.color&&ns<2000){const c=o.material.color;r+=c.r;g+=c.g;b+=c.b;ns++;} });
      }
    }
    return JSON.stringify({kelp:n,shadow,avgr:ns?+(r/ns).toFixed(3):0,avgg:ns?+(g/ns).toFixed(3):0,avgbl:ns?+(b/ns).toFixed(3):0});
  })()`));
  console.log('② 海草：', JSON.stringify(kelp));
  ok(kelp.kelp >= 110, '海草加密到 ~120 株');
  ok(kelp.shadow >= 110, '每株海草都有地面阴影贴图');
  ok(kelp.avgbl > kelp.avgr && kelp.avgbl > kelp.avgg, '海草整体偏深蓝（蓝通道最高）');

  // ---------- ③ 烽火台：取消火焰，保留暖光（2026-12-11） ----------
  const fire = JSON.parse(await ev(`(function(){
    const g=window.__game, tr=g.track;
    let torch=0, glow=0;
    for(const h of tr.group.children){ if(h.userData.__arenaDecor==='torch') torch++; }
    tr.group.traverse(o=>{ if(o.isPointLight && o.color && o.color.getHex()===0xff8a3c) glow++; });
    const keys=[...(g.fx?.attached?.keys?.()||[])].filter(k=>k.startsWith('arenaFire:'));
    return JSON.stringify({torch,glow,fireKeys:keys.length,keySample:keys[0]||''});
  })()`));
  console.log('③ 烽火台：', JSON.stringify(fire));
  ok(fire.torch === 10, '10 座烽火台塔身');
  ok(fire.glow === 10, '10 座烽火台保留暖光点光源');
  ok(fire.fireKeys === 0, '不再挂常驻火焰特效（性能）');

  // ---------- ④ 镜头：只有左键拖动才转 ----------
  const yaw0 = await ev('window.__game.bossMode.camYaw');
  // 发一串 mousemove（不带 mousedown）
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 360 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 360 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 420 });
  await wait(300);
  const yaw1 = await ev('window.__game.bossMode.camYaw');
  ok(Math.abs(yaw1 - yaw0) < 1e-6, '不按鼠标移动：镜头朝向不变');
  // 右键拖动不再转镜头（右键改为点地板移动/点选敌人）
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 360, button: 'right', buttons: 2, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 840, y: 360, button: 'right', buttons: 2 });
  await wait(200);
  const yawR = await ev('window.__game.bossMode.camYaw');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 840, y: 360, button: 'right', buttons: 0, clickCount: 1 });
  ok(Math.abs(yawR - yaw1) < 1e-6, '按住右键拖动：镜头朝向不变');
  // 左键拖动才转镜头
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 360, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 840, y: 360, button: 'left', buttons: 1 });
  await wait(200);
  const yaw2 = await ev('window.__game.bossMode.camYaw');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 840, y: 360, button: 'left', buttons: 0, clickCount: 1 });
  ok(Math.abs(yaw2 - yawR) > 0.05, '按住左键拖动：镜头朝向改变');

  // ---------- ⑤ 受击圆圈特效已删：塔开火命中后无 burst 环 ----------
  const burst = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, lane=b.lane, fx=lane.projectileFx;
    // 清掉旧的，放英雄进红塔射程催一次开火，等命中后看有没有圆圈
    fx.clear();
    for(const [id,m] of [...lane.minions]){ lane.minions.delete(id); m.alive=false; }
    const t=lane.towers.find(q=>q.team==='red'&&q.alive);
    const me=b.players.get(b.myId);
    me.team='blue'; me.alive=true; me.invuln=999;
    me.footPos.set(t.x,0.55,t.z+3); me.boat.pos.x=me.footPos.x; me.boat.pos.z=me.footPos.z;
    t.atkT=0;
    return JSON.stringify({ok:true});
  })()`));
  await wait(2500);
  const hitFx = JSON.parse(await ev(`(function(){
    const fx=window.__game.bossMode.lane.projectileFx;
    return JSON.stringify({bursts:fx.bursts?.length||0,flashes:fx.flashes?.length||0});
  })()`));
  console.log('⑤ 受击特效：', JSON.stringify(hitFx));
  ok(hitFx.bursts === 0 && hitFx.flashes === 0, '塔弹命中不再产生圆圈/白光特效');

  // ---------- 截图 ----------
  try {
    await ev(`(function(){
      const g=window.__game, b=g.bossMode;
      b.__probeOrigCam=b.updateCamera; b.updateCamera=function(){};
      g.camera.position.set(0,46,62); g.camera.lookAt(0,0,0); g.camera.updateMatrixWorld(true);
      g.renderer.setSize(960,560); g.post.render(1/60); return 1;
    })()`);
    const s = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    const fs = await import('node:fs');
    fs.mkdirSync('D:/3dgame-tmp', { recursive: true });
    fs.writeFileSync('D:/3dgame-tmp/arena_decor_fix.jpg', Buffer.from(s.data, 'base64'));
    console.log('   截图 -> D:/3dgame-tmp/arena_decor_fix.jpg');
    // 塔顶特写：查火焰实例并近拍
        await ev(`(function(){const g=window.__game;g.camera.position.set(-11.2,7.5,-1);g.camera.lookAt(-11.2,5.2,-2);g.camera.updateMatrixWorld(true);g.renderer.setSize(960,560);g.post.render(1/60);return 1;})()`);
    const s2 = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    fs.writeFileSync('D:/3dgame-tmp/arena_fire_close.jpg', Buffer.from(s2.data, 'base64'));
    console.log('   塔顶特写 -> D:/3dgame-tmp/arena_fire_close.jpg');
    // 冰丘近景：斜俯拍第一块，确认「半块圆顶浮在冰面上」而不是整块冰山
    const shot = await ev(`(function(){
      const g=window.__game;
      const h=g.track.group.children.find(o=>o.userData.__arenaDecor==='ice');
      if(!h) return '';
      g.camera.position.set(h.position.x+4, 8, h.position.z+8);
      g.camera.lookAt(h.position.x, 0.8, h.position.z); g.camera.updateMatrixWorld(true);
      g.renderer.setSize(960,560); g.post.render(1/60);
      return g.renderer.domElement.toDataURL('image/jpeg',0.86);
    })()`);
    if (typeof shot === 'string' && shot.startsWith('data:')) {
      fs.writeFileSync('D:/3dgame-tmp/arena_ice_dome.jpg', Buffer.from(shot.split(',')[1], 'base64'));
    }
    console.log('   冰丘近景 -> D:/3dgame-tmp/arena_ice_dome.jpg');
  } catch (e) { console.log('   (截图跳过:', e.message, ')'); }

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n大乱斗布景修正验收：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
