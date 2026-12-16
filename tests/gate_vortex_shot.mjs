// 第二关深渊召唤门截图：确认程序化火环已删、石拱门 + three.js 黑色漩涡贴合门洞。
// node tests/gate_vortex_shot.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'D:/3dgame-tmp/gate_vortex_shot';
fs.mkdirSync(OUT, { recursive: true });
const profile = path.resolve('D:/3dgame-tmp/browser/gatevortex-' + Date.now());
const port = 9559;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
let ws;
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
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 30000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await ev(expr); if (last) return last; await wait(200); }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await wait(1000);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector(\'#lobby-pick-body [data-mode="boss"]\')', 20000, 'mode drawer');
  await ev('document.querySelector(\'#lobby-pick-body [data-mode="boss"]\').click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "boss" && !!window.__game.bossMode', 60000, 'boss boot');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('fight entered');

  // 切第二关，等召唤门自然触发；门出现后把镜头对准第一道门并放大窗口
  console.log('before stage:', await ev('(function(){const b=window.__game.bossMode;return JSON.stringify({stage:b.stage,phase:b.phase,variant:b.variant,levels:b.constructor.name});})()'));
  console.log('startStage result:', await ev('(function(){const b=window.__game.bossMode;const r=b.startStage(2);return JSON.stringify({ret:String(r),stage:b.stage});})()'));
  await waitFor('window.__game.bossMode.stage === 2', 15000, 'stage2');
  await wait(1000);
  await ev('(function(){const g=window.__game;g.renderer.setSize(1280,720);return 1})()');

  // 等待门出现（life 3.5s），一出现就冻结时间轴并把镜头对准门
  const gate = await waitFor(`(function(){
    const b=window.__game.bossMode;
    const v=(b.gateVisuals||[]).find(x=>x.arch);
    return v ? JSON.stringify({x:v.group.position.x,z:v.group.position.z}) : false;
  })()`, 75000, 'gate visual');
  console.log('gate:', gate);
  const { x, z } = JSON.parse(gate);

  // 把 BOSS 定住避免门淡出太快：反复把 t 拉回 0，并把镜头放到门正前方
  const dataUrl = await ev(`(function(){
    const g=window.__game, b=g.bossMode;
    const v=b.gateVisuals.find(x=>x.arch);
    if(!v) return 'ERR:no gate visual';
    v.t=0; v.life=9999; v.vortexMat.uniforms.uTime.value=3.0;
    // 不改相机（避免破坏游戏的相机状态/后处理），把门搬到相机正前方并正对镜头
    const cam=g.camera;
    const e=cam.matrixWorld.elements;
    const dx=-e[8], dz=-e[10]; // 相机前向水平分量（three.js 相机 -Z 为前）
    const len=Math.hypot(dx,dz)||1;
    const px=cam.position.x + dx/len*15, pz=cam.position.z + dz/len*15;
    v.group.position.set(px, 0, pz);
    v.group.rotation.y = Math.atan2(cam.position.x-px, cam.position.z-pz);
    v.group.updateMatrixWorld(true);
    g.fx.update(0.016);
    g.post.render(0.016);
    if(!g.post.isActive) g.fx.draw(g.camera);
    return g.renderer.domElement.toDataURL('image/jpeg', 0.9);
  })()`);
  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image')) {
    fs.writeFileSync(path.join(OUT, 'gate_vortex.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log('SHOT', path.join(OUT, 'gate_vortex.png'));
  } else {
    console.log('SHOT FAILED', String(dataUrl).slice(0, 100));
  }
} finally {
  try { ws?.close(); } catch {}
  child.kill();
  server.kill();
}
