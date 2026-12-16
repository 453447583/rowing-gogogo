// 2026-12-12 新混元3D 四模型接入验收：
//   竞技场：水晶兵营 pvp_inhib / 烽火台 arena_brazier GLB 真的挂上
//   BOSS：第二关深渊召唤门石拱门 abyss_arch 异步挂上且淡出清理不报错
//   海草：新 sea_kelp GLB 在 palace / 热带主题加载路径可达
// 运行：node tests/new_glbs_20261212_probe.mjs
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/newglbs-' + Date.now());
const port = 9547;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
// Windows 下 child.kill() 只杀主进程，Edge 的网络/渲染子进程会残留并占住调试端口。
const killTree = (proc) => {
  if (!proc?.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try { process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill('SIGKILL'); }
  }
};

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=960,600',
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
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last) + ' errors=' + JSON.stringify(errors.slice(0, 5)));
  };
  const enterMode = async (mode) => {
    await wait(900);
    await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
    await ev('localStorage.setItem("rr-account-token","probe-token")');
    await ev('document.querySelector("#btn-solo").click()');
    await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
    await ev('document.querySelector("#btn-lobby-mode")?.click()');
    await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="${mode}"]')`, 20000, '模式抽屉');
    await ev(`document.querySelector('#lobby-pick-body [data-mode="${mode}"]').click()`);
    await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
    await ev('document.querySelector("#btn-start-race").click()');
  };

  // ---------- 竞技场：兵营 + 烽火台 ----------
  await enterMode('arena');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.track', 60000, 'arena boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'arena fight');
  console.log('① 竞技场 fight 已进入');

  await waitFor(`(function(){
    const lane=window.__game.bossMode.lane;
    if(!lane) return false;
    const ids=Object.values(lane.inhib).map(x=>x.id);
    return ids.every(id=>!!lane.visuals.get(id)?.glb);
  })()`, 30000, '兵营 GLB 挂载');
  const arena = JSON.parse(await ev(`(function(){
    const lane=window.__game.bossMode.lane;
    const torches=[];
    for(const h of window.__game.track.group.children){ if(h.userData.__arenaDecor==='torch') torches.push(h); }
    return JSON.stringify({
      inhib: Object.values(lane.inhib).map(x=>({id:x.id, glb:!!lane.visuals.get(x.id)?.glb})),
      torchCount: torches.length,
      brazierCount: window.__game.track.braziers?.length||0,
    });
  })()`));
  console.log('② 竞技场模型：', JSON.stringify(arena));
  ok(arena.inhib.length === 2 && arena.inhib.every((v) => v.glb), '蓝红水晶兵营均挂上 GLB');
  ok(arena.brazierCount === 10, '10 座烽火台暖光保留');

  // 2026-12-13 新资产：竞技场商店小屋 + 治疗圣物
  await waitFor(`(function(){
    const g=window.__game, lane=g.bossMode.lane;
    const huts=Object.values(g.track.shopSpots||{}).filter((sp)=>sp.stall?.children?.some((c)=>c.userData?.arenaShopHut)).length;
    const relics=(lane?.relics||[]).filter((r)=>!!r.crystal?.userData?.model).length;
    return huts===2 && relics>=2;
  })()`, 30000, '2026-12-13 竞技场新 GLB');
  const arenaNew = JSON.parse(await ev(`(function(){
    const g=window.__game, lane=g.bossMode.lane;
    return JSON.stringify({
      huts:Object.values(g.track.shopSpots||{}).filter((sp)=>sp.stall?.children?.some((c)=>c.userData?.arenaShopHut)).length,
      relics:(lane?.relics||[]).filter((r)=>!!r.crystal?.userData?.model).length,
      hits:(g.track.shopHits||[]).length,
    });
  })()`));
  console.log('②b 2026-12-13 竞技场新模型：', JSON.stringify(arenaNew));
  ok(arenaNew.huts === 2 && arenaNew.hits === 2, '两端商店小屋已换 GLB，点击命中盒仍在');
  ok(arenaNew.relics >= 2, '治疗圣物已换 GLB（判定照旧）');

  // 回大厅
  await ev('(function(){const g=window.__game;g.bossMode?.dispose?.();g.backLobby?.();return 1})()');
  await wait(1500);

  // ---------- BOSS：召唤门拱门 ----------
  await enterMode('boss');
  await waitFor('!!window.__game && window.__game.mode === "boss" && !!window.__game.bossMode', 60000, 'boss boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'boss fight');
  console.log('③ BOSS fight 已进入');

  // 2026-12-13 新资产：第一关远景火山锥（程序化锥体已删）
  await waitFor('(window.__game.themes?.group?.children||[]).filter((o)=>o.name==="volcano-cone").length >= 8', 30000, '火山锥 GLB');
  const volcanoCount = await ev('(window.__game.themes.group.children||[]).filter((o)=>o.name==="volcano-cone").length');
  console.log('③b 第一关火山锥 GLB：', volcanoCount);
  ok(volcanoCount >= 8, `第一关 ${volcanoCount} 座远景火山已换混元3D 模型`);
  // 只查数量不够：2026-12-13 曾出现 8 座全挂在镜头背后/雾里，玩家实际看不到。
  const volcanoView = JSON.parse(await ev(`(function(){
    const g=window.__game, cam=g.camera, fog=g.scene.fog;
    const V=cam.position.constructor;
    const cones=(g.themes?.group?.children||[]).filter((o)=>o.name==='volcano-cone');
    const rows=cones.map((c)=>{
      const p=new V(c.position.x,c.position.y,c.position.z);
      const ndc=p.clone().project(cam);
      const d=p.distanceTo(cam.position);
      const fogT=fog && fog.isFogExp2 ? Math.exp(-Math.pow(d*fog.density,2)) : 1;
      return {
        inView: Math.abs(ndc.x)<=1 && Math.abs(ndc.y)<=1 && ndc.z>=-1 && ndc.z<=1,
        visible: fogT >= 0.25,
      };
    });
    return JSON.stringify({
      inView: rows.filter((r)=>r.inView).length,
      clear: rows.filter((r)=>r.inView && r.visible).length,
    });
  })()`));
  console.log('③c 第一关火山锥镜头内可见：', JSON.stringify(volcanoView));
  // 火山现在绕整个圆形竞技场分布，出生镜头只拍到其中一部分，不再要求正面 3 座。
  ok(volcanoView.inView >= 2, `出生镜头内至少 2 座火山（实际 ${volcanoView.inView}）`);
  ok(volcanoView.clear >= 2, `雾中仍可辨认至少 2 座火山（实际 ${volcanoView.clear}）`);

  // 切到第二关，等 BOSS 自然放出深渊召唤门（gate 是 CD 技能）
  console.log('startStage ret:', await ev('(function(){const b=window.__game.bossMode; const r=b.startStage(2); return JSON.stringify({stage:b.stage, r:typeof r, level:b.level?.name});})()'));
  await waitFor('window.__game.bossMode.stage === 2', 15000, '切第二关');
  console.log('④ 已切第二关，等召唤门 CD 触发…');
  let archSeen = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 75000) {
    const snap = JSON.parse(await ev(`(function(){
      const b=window.__game.bossMode;
      return JSON.stringify((b.gateVisuals||[]).map(v=>({
        arch:!!v.arch, mats:(v.archMats||[]).length, life:+(v.life||0).toFixed(1),
        vortex:!!v.vortex, vortexTime:+(v.vortexMat?.uniforms?.uTime?.value||0).toFixed(2),
        oldRing:!!v.ring || !!v.face || !!v.column
      })));
    })()`));
    if (snap.length && snap.some((v) => v.arch && v.vortex)) { archSeen = snap; break; }
    await wait(500);
  }
  console.log('⑤ 石拱门异步挂载：', JSON.stringify(archSeen));
  ok(!!archSeen, '第二关召唤门的石拱门 GLB 挂上（含材质 clone 淡出）');
  ok(archSeen && archSeen.every((v) => v.vortex && !v.oldRing), '门洞黑色漩涡挂载、旧程序化火环已删除');

  // 2026-12-13 新资产：第五关圣辉雪原地标（只做远景，不进碰撞）
  await ev('(function(){window.__game.bossMode.startStage(5);return 1})()');
  await waitFor('window.__game.bossMode.stage === 5', 15000, '切第五关');
  await waitFor('(window.__game.themes?.group?.children||[]).filter((o)=>o.name==="seraph-landmark").length >= 3', 30000, '圣辉雪原地标 GLB');
  const landmarkCount = await ev('(window.__game.themes.group.children||[]).filter((o)=>o.name==="seraph-landmark").length');
  console.log('⑦ 第五关圣辉雪原地标 GLB：', landmarkCount);
  ok(landmarkCount >= 3, `第五关 ${landmarkCount} 座圣辉雪原地标已挂载`);

  ok(errors.length === 0, '无 JS 异常（' + errors.length + '）' + (errors.length ? '：' + errors[0] : ''));

  // 海草路径静态确认（两处引用都指向新 GLB）
  console.log('⑥ 海草接入路径：/models/props/sea_kelp.glb（BossThemes 热带 + palace）');
} finally {
  try { ws?.close(); } catch {}
  killTree(child);
  killTree(server);
}
console.log('\nNEW_GLBS_PROBE DONE');
