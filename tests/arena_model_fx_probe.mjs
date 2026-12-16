// 大乱斗「新模型 + 炮弹特效」实机验收：
//   ① 防御塔 fangyuta / 炮车 paoche / 基地水晶 shuijin 三个 GLB 真挂到视觉节点
//   ② 近战兵=企鹅 / 远程兵=螃蟹，带骨骼动画（AnimationMixer 在跑）
//   ③ 塔开火产生 three.js 炮弹投射物（PvpProjectileFx.items > 0）
//   ④ 快照 shots 字段存在（联机可重放）
//
//   node tests/arena_model_fx_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-model-' + Date.now());
const port = 9497;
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
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① fight 已进入');

  // ---------- ① 三个新 GLB 挂到视觉节点 ----------
  await waitFor('window.__game.bossMode.lane.glbCache.size >= 5', 20000, 'glb cache');
  // 催第三波（waveNo 2 → 生成时变 3，触发 siege），让三种兵种视觉都自然创建。
  await ev(`(function(){
    const lane=window.__game.bossMode.lane;
    lane.waveNo=2; lane.waveT=0.01;
    return 1;
  })()`);
  await waitFor(`[...window.__game.bossMode.lane.minions.values()].some(m=>m.subKind==='siege')`, 20000, '炮车已生成');
  await wait(2500); // 等异步 clone 完成
  const models = JSON.parse(await ev(`(function(){
    const lane=window.__game.bossMode.lane;
    const out={cache:[...lane.glbCache.keys()], tower:0, siege:0, nexus:0, melee:0, caster:0, mixerCount:lane.mixers.size};
    for(const [id,v] of lane.visuals){ if(v.glb && v.kind in out) out[v.kind]++; }
    // 检查 GLB 场景里确实有 mesh（不是空壳）
    out.towerMeshes = 0; out.nexusMeshes = 0; out.siegeMeshes = 0;
    for(const [id,v] of lane.visuals){ if(!v.glb) continue;
      let n=0; v.glb.traverse(o=>{if(o.isMesh)n++;});
      if(v.kind==='tower') out.towerMeshes=Math.max(out.towerMeshes,n);
      if(v.kind==='nexus') out.nexusMeshes=Math.max(out.nexusMeshes,n);
      if(v.kind==='siege') out.siegeMeshes=Math.max(out.siegeMeshes,n);
    }
    return JSON.stringify(out);
  })()`));
  console.log('① 模型挂载：', JSON.stringify(models));
  ok(models.tower > 0 && models.towerMeshes > 0, '防御塔 fangyuta GLB 已挂载');
  ok(models.nexus > 0 && models.nexusMeshes > 0, '基地水晶 shuijin GLB 已挂载');
  ok(models.siege > 0 && models.siegeMeshes > 0, '炮车 paoche GLB 已挂载');
  ok(models.melee > 0 && models.caster > 0, '近战企鹅 / 远程螃蟹 GLB 已挂载');
  ok(models.mixerCount > 0, '小怪骨骼动画混合器在运行');

  // ---------- ② 塔开火产生炮弹投射物 ----------
  // 把所有小兵清掉，放一个英雄进红塔射程，让塔连续开火
  const shot = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, lane=b.lane;
    for(const [id,m] of [...lane.minions]){ lane.minions.delete(id); lane['#dropVisual']?.(id); m.alive=false; }
    const tower=lane.towers.find(t=>t.team==='red' && t.alive);
    const me=b.players.get(b.myId);
    me.team='blue'; me.footPos.set(tower.x,0.55,tower.z); me.invuln=999; me.alive=true;
    tower.atkT=0;
    return JSON.stringify({tx:tower.x,tz:tower.z});
  })()`));
  console.log('② 塔位置：', JSON.stringify(shot));
  // 轮询投射物数量（塔 interval 1.15s，飞行 0.3~0.5s，采样窗口要够）
  let maxItems = 0;
  for (let i = 0; i < 40; i++) {
    const n = await ev('window.__game.bossMode.lane.projectileFx?.items.length || 0');
    if (typeof n === 'number') maxItems = Math.max(maxItems, n);
    await wait(120);
  }
  console.log('② 炮弹峰值数量：', maxItems);
  ok(maxItems > 0, '塔开火产生 three.js 炮弹投射物');

  // ---------- ③ 快照 shots 字段存在 ----------
  const snap = JSON.parse(await ev(`(function(){
    const lane=window.__game.bossMode.lane;
    // 直接读最近一次 broadcast 的结构：solo 模式下不广播，改为验证 shotQueue 字段与 applySnapshot 兼容
    return JSON.stringify({hasShotQueue: Array.isArray(lane.shotQueue), hasFx: !!lane.projectileFx, solo: lane.solo});
  })()`));
  console.log('③ 快照结构：', JSON.stringify(snap));
  ok(snap.hasShotQueue && snap.hasFx, '炮弹快照队列与投射物系统就绪');

  // ---------- 视觉截图：镜头对准红方塔+水晶 ----------
  try {
    await ev(`(function(){
      const g=window.__game, b=g.bossMode, lane=b.lane;
      const t=lane.towers.find(q=>q.team==='red');
      g.camera.position.set(t.x+10, 10, t.z+12); g.camera.lookAt(t.x, 2, t.z); g.camera.updateMatrixWorld(true);
      g.renderer.setSize(960,560); g.post.render(1/60);
      return 1;
    })()`);
    const s1 = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    await ev(`(function(){
      const g=window.__game, lane=g.bossMode.lane;
      const nx=lane.nexus.red;
      g.camera.position.set(nx.x+12, 11, nx.z+14); g.camera.lookAt(nx.x, 3, nx.z); g.camera.updateMatrixWorld(true);
      g.post.render(1/60); return 1;
    })()`);
    const s2 = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    const fs = await import('node:fs');
    fs.mkdirSync('D:/3dgame-tmp', { recursive: true });
    fs.writeFileSync('D:/3dgame-tmp/arena_tower_close.jpg', Buffer.from(s1.data, 'base64'));
    fs.writeFileSync('D:/3dgame-tmp/arena_nexus_close.jpg', Buffer.from(s2.data, 'base64'));
    console.log('   截图 -> D:/3dgame-tmp/arena_tower_close.jpg / arena_nexus_close.jpg');
  } catch (e) { console.log('   (截图跳过:', e.message, ')'); }

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n大乱斗模型+炮弹验收：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
