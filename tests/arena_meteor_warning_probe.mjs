// 大乱斗「塔流星弹 + 敌方塔射程红色警示圈」实机验收：
//   ① 塔开火生成 kind=meteor 的投射物（白热核心 + 9 段尾焰 + 橙红落点爆点）
//   ② 飞行速度已降速（14m 射程 life ≈ 0.54s，旧值 38m/s 时 ≈ 0.37s）
//   ③ 快照第 11 位 'm' 能让客机重放出同样的流星弹（旧包无该位仍能渲染）
//   ④ 本地玩家进入敌方塔射程 → 地面红色警示圈淡入并跟随最近敌塔；离开 → 淡出
//
//   node tests/arena_meteor_warning_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-meteor-' + Date.now());
const port = 9499;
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
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① fight 已进入');

  // ---------- 准备：清兵、冻结 AI、把本地玩家放到红塔射程内 ----------
  const setup = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, lane=b.lane;
    for(const [id,m] of [...lane.minions]){ lane.minions.delete(id); lane['#dropVisual']?.(id); m.alive=false; }
    for(const p of b.players.values()){ if(p.id!==b.myId){ p.ai=false; p.alive=false; } }
    const t=lane.towers.find(q=>q.team==='red' && q.alive);
    const me=b.players.get(b.myId);
    me.team='blue'; me.alive=true; me.invuln=999; me.noTarget=0;
    me.footPos.set(t.x, 0.55, t.z + 4); me.boat.pos.x=me.footPos.x; me.boat.pos.z=me.footPos.z;
    t.atkT=0;
    return JSON.stringify({tx:t.x,tz:t.z,id:t.id});
  })()`));
  console.log('① 目标红塔：', JSON.stringify(setup));

  // ---------- ② 塔开火 → 捕获流星弹 ----------
  let meteor = null;
  for (let i = 0; i < 45; i++) {
    const m = JSON.parse(await ev(`(function(){
      const fx=window.__game.bossMode.lane.projectileFx;
      const it=(fx?.items||[]).find(q=>q.meteor);
      if(!it) return 'null';
      return JSON.stringify({meteor:it.meteor,trail:it.trail.length,color:it.color,
        life:+it.life.toFixed(3),size:it.size,speedHint:+(Math.hypot(it.to.x-it.from.x,it.to.z-it.from.z)/it.life).toFixed(1)});
    })()`) || 'null');
    if (m && m !== 'null') { meteor = m; break; }
    await wait(100);
  }
  console.log('② 流星弹：', JSON.stringify(meteor));
  ok(!!meteor && meteor.meteor === true, '塔开火生成 meteor 类型投射物');
  ok(meteor?.trail === 9, '流星带 9 段渐隐尾焰');
  ok(meteor?.color === 0xff5f2e, '流星为橙红色（参考图口径）');
  ok(meteor?.speedHint < 34, '塔弹已降速（水平速度 < 34m/s）');

  // ---------- ③ 快照第 11 位 'm' + 客机重放 ----------
  await ev(`(function(){
    const lane=window.__game.bossMode.lane;
    const wasSolo=lane.solo, wasNet=lane.net, wasSend=lane.sendSnapshot;
    lane.solo=false; lane.net={};
    window.__probeSnap={wasSolo,wasNet,wasSend,lane,rows:[]};
    // 拦截真实广播，捕获 shots 行（broadcast 会 splice 清空 shotQueue）
    lane.sendSnapshot=(s)=>{ if(s.shots) window.__probeSnap.rows.push(...s.shots); };
    const t=lane.towers.find(q=>q.team==='red'&&q.alive); t.atkT=0;
    return 1;
  })()`);
  await wait(1800); // 塔 interval 1.15s，等到至少一次开火并被广播
  const snap = JSON.parse(await ev(`(function(){
    const p=window.__probeSnap, lane=p.lane, fx=lane.projectileFx;
    const row=p.rows[p.rows.length-1];
    lane.solo=p.wasSolo; lane.net=p.wasNet; lane.sendSnapshot=p.wasSend;
    // 客机侧：用快照重放同一条，检查生成的是流星
    fx.clear();
    lane.isHost=false;
    if(row) lane.applySnapshot({shots:[row]});
    const replayed=(fx.items||[]).find(q=>q.meteor);
    const out={rows:p.rows.length,rowLen:row?.length||0,flag:row?.[10]||'',replayed:!!replayed,replayTrail:replayed?.trail.length||0};
    lane.isHost=true; fx.clear(); lane.shotQueue.length=0;
    return JSON.stringify(out);
  })()`));
  console.log('③ 快照重放：', JSON.stringify(snap));
  ok(snap.rowLen === 11 && snap.flag === 'm', '快照第 11 位携带流星标记');
  ok(snap.replayed && snap.replayTrail === 9, '客机按快照重放出同样的流星弹');

  // ---------- ④ 敌方塔射程红色警示圈 ----------
  await wait(700);
  const warnIn = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, w=b.towerWarn;
    if(!w) return JSON.stringify({error:'no towerWarn'});
    const g=w.group, t=b.lane.towers.find(q=>q.team==='red'&&q.alive);
    return JSON.stringify({visible:g.visible,mix:+w.mix.toFixed(2),
      pos:[+g.position.x.toFixed(1),+g.position.z.toFixed(1)],
      tower:[+t.x.toFixed(1),+t.z.toFixed(1)],
      scale:+g.scale.x.toFixed(1),opacity:+w.mats[1].m.opacity.toFixed(2),children:g.children.length});
  })()`));
  console.log('④ 进圈：', JSON.stringify(warnIn));
  ok(warnIn.visible === true && warnIn.mix > 0.5, '进入敌方塔射程 → 警示圈淡入');
  ok(Math.abs(warnIn.pos[0] - warnIn.tower[0]) < 0.3 && Math.abs(warnIn.pos[1] - warnIn.tower[1]) < 0.3, '警示圈跟随最近的敌方塔');
  ok(warnIn.scale > 13 && warnIn.children >= 7, '警示圈半径=塔射程且含符文纹样');

  // 截图：镜头俯视红塔 + 警示圈
  try {
    await ev(`(function(){
      const g=window.__game, b=g.bossMode, t=b.lane.towers.find(q=>q.team==='red'&&q.alive);
      // 跟随相机会每帧把镜头拉回，先临时摘掉（项目惯例，探针内有效）
      b.__probeOrigCam = b.updateCamera; b.updateCamera = function(){};
      g.camera.position.set(t.x+2, 34, t.z+32); g.camera.lookAt(t.x, 0, t.z); g.camera.updateMatrixWorld(true);
      g.renderer.setSize(960,560); g.post.render(1/60); return 1;
    })()`);
    const s = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    const fs = await import('node:fs');
    fs.mkdirSync('D:/3dgame-tmp', { recursive: true });
    fs.writeFileSync('D:/3dgame-tmp/arena_meteor_warning.jpg', Buffer.from(s.data, 'base64'));
    console.log('   截图 -> D:/3dgame-tmp/arena_meteor_warning.jpg');
  } catch (e) { console.log('   (截图跳过:', e.message, ')'); }

  // 离场淡出：把玩家挪到远离所有塔的位置
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    // 撤到蓝方基地端：距所有红塔 > 14m（(0,0) 离红外塔只有 8.4m，仍在圈内）
    me.footPos.set(0,0.55,-35); me.boat.pos.x=0; me.boat.pos.z=-35; return 1;
  })()`);
  // 轮询等淡出（碰撞/AI 可能把脚点推回，单次 sleep 不稳）
  let warnOut = { visible: true, mix: 1 };
  for (let i = 0; i < 30; i++) {
    await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);me.footPos.set(0,0.55,-35);me.boat.pos.x=0;me.boat.pos.z=-35;return 1;})()`);
    warnOut = JSON.parse(await ev(`(function(){
      const w=window.__game.bossMode.towerWarn;
      return JSON.stringify({visible:w.group.visible,mix:+w.mix.toFixed(2)});
    })()`));
    if (!warnOut.visible && warnOut.mix < 0.02) break;
    await wait(120);
  }
  console.log('④ 离圈：', JSON.stringify(warnOut));
  ok(warnOut.visible === false && warnOut.mix < 0.02, '离开塔射程 → 警示圈淡出并隐藏');

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n大乱斗流星弹+塔射程警示验收：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
