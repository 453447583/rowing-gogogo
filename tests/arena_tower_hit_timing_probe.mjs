// 验收：塔/小兵的伤害发生在「弹道命中帧」，而非「发射帧」。
//   node tests/arena_tower_hit_timing_probe.mjs
//
// 方法：钩 projectileFx.update 逐帧采样 [弹道数, 玩家HP]；
//   - 发射后、弹道仍在飞时应 HP 不掉；
//   - HP 首次下降应不早于弹道开始消失（命中）。
// 另测追踪：弹道飞行中移动目标，命中点应跟随目标。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-hit-timing2-' + Date.now());
const port = 9532;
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
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      m.error ? q.rej(new Error(m.error.message)) : q.res(m.result);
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
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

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
  await waitFor('!!window.__game && window.__game.mode === "arena"', 60000, 'game boot');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 60000, 'fight');
  console.log('fight 已进入\n');

  // ============ ① 塔命中时序 ============
  console.log('--- ① 塔：发射不掉血，命中才掉血 ---');
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId),L=b.lane;
    for(const p of b.players.values()) if(p!==me){p.aiT=999;p.panel.speed=0;}
    for(const m of [...L.minions.values()]) m.alive=false;
    const t=L.towers.find(q=>q.alive&&q.team!==me.team);
    t.warm=0; t.atkT=0.01; t.warmT=0; t.callT=0;
    me.footPos.set(t.x,0.55,t.z+5); me.footY=0.55; me.invuln=0; me.noTarget=0;
    me.hp=100000; me.maxHp=100000; me.alive=true;
    window.__seq=[];
    const fx=L.projectileFx;
    const orig=fx.update.bind(fx);
    fx.update=function(dt){
      const meteors=(fx.items||[]).filter(it=>!it.beam&&it.meteor);
      window.__seq.push({m:meteors.length,hp:Math.round(me.hp),
        // 弹道当前进度：0=刚发射，1=命中
        k:meteors.length?Math.max(...meteors.map(it=>Math.min(1,it.t/it.life))):null});
      if(window.__seq.length>500) fx.update=orig;
      return orig(dt);
    };
    return 1;
  })()`);
  await wait(3000);
  const samples = JSON.parse(await ev('JSON.stringify(window.__seq)'));
  // 找到 HP 首次下降的采样点，以及当时是否有弹道在飞
  const startHp = 100000;
  let dropIdx = -1;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].hp < samples[i - 1].hp) { dropIdx = i; break; }
  }
  const beforeDrop = dropIdx > 0 ? samples.slice(0, dropIdx) : [];
  const flyingNoDrop = beforeDrop.filter((x) => x.m > 0 && x.hp === startHp).length;
  const dropSample = dropIdx >= 0 ? samples[dropIdx] : null;
  console.log(`  采样 ${samples.length} 帧；弹道在飞且HP未掉的帧数=${flyingNoDrop}`);
  console.log(`  掉血帧: ${JSON.stringify(dropSample)}（前帧 ${JSON.stringify(samples[dropIdx-1])}）`);
  ok(flyingNoDrop >= 1, '弹道飞行期间 HP 保持不掉（发射帧不掉血）');
  ok(!!dropSample, '弹道命中后确实掉血');
  if (dropSample && dropIdx > 0) {
    const prev = samples[dropIdx - 1];
    // 命中帧特征：掉血前一帧还有弹道在飞（且进度接近/达到1），
    // 掉血这一帧弹道数减少（命中那颗被销毁）。k 是"剩余弹道"里最慢的一颗，可能<1，
    // 所以判据用"弹道数减少 + 前帧有高进度弹道"。
    ok(dropSample.m < prev.m && prev.k !== null && prev.k >= 0.7,
      '掉血发生在弹道命中时（弹道数减少/前帧接近命中）',
      { prev, drop: dropSample });
  }

  // ============ ② 塔弹追踪目标 ============
  console.log('\n--- ② 塔弹飞行中追踪移动的目标 ---');
  const track = await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId),L=b.lane;
    const t=L.towers.find(q=>q.alive&&q.team!==me.team);
    me.hp=100000; me.invuln=0; me.alive=true;
    t.warm=0; t.atkT=0.01;
    // 发射点：目标在 t.z+5；记录弹道初始 to
    me.footPos.set(t.x,0.55,t.z+5);
    return 1;
  })()`);
  await wait(90); // 让塔开火，弹道刚起
  const moved = await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId),L=b.lane;
    const t=L.towers.find(q=>q.alive&&q.team!==me.team);
    // 把目标横向拉远 8m
    me.footPos.set(t.x+8,0.55,t.z+5);
    const meteors=(L.projectileFx.items||[]).filter(it=>!it.beam&&it.meteor);
    window.__trackStart=meteors.length?{toX:meteors[0].to.x,toZ:meteors[0].to.z}:null;
    return window.__trackStart?JSON.stringify(window.__trackStart):'none';
  })()`);
  await wait(250);
  const trackEnd = await ev(`(function(){
    const L=window.__game.bossMode.lane;
    const meteors=(L.projectileFx.items||[]).filter(it=>!it.beam&&it.meteor);
    // 命中后弹道会被销毁，所以查最后记录的追踪落点：重新造一次慢弹观察 to 变化
    return JSON.stringify({start:window.__trackStart,
      nowMeteors:meteors.length,
      toNow:meteors.length?{x:meteors[0].to.x,z:meteors[0].to.z}:null});
  })()`);
  console.log('  追踪起/终：', moved, trackEnd);
  // 目标从 t.x=-4.6 移到 t.x+8=3.4；弹道 to.x 应从 -4.6 追到接近 3.4。
  const startObj = moved !== 'none' ? JSON.parse(moved) : null;
  const endObj = JSON.parse(trackEnd);
  ok(!!startObj && !!endObj.toNow && Math.abs(startObj.toX - endObj.toNow.x) > 4,
    '弹道飞行中追踪移动目标（落点从 -4.6 跟到 3.4）',
    { startX: startObj?.toX, endX: endObj.toNow?.x });

  // ============ ③ 小兵激光也有飞行阶段（travel），命中才 onArrive ============
  console.log('\n--- ③ 小兵激光：有 travel 飞行阶段，命中才结算 ---');
  const beamCheck = await ev(`(function(){
    const L=window.__game.bossMode.lane, fx=L.projectileFx;
    let arrived=0;
    const it=fx.fire({from:{x:0,y:1,z:0},to:{x:0,y:1,z:8},color:0x88ccff,
      size:0.4,arc:0,speed:34,kind:'beam',onArrive:()=>{arrived++;}});
    const atFire={phase:it.phase,travel:+it.travel.toFixed(3),arrived};
    // 手动推进到飞行一半，再推进到命中
    fx.update(it.travel*0.5);
    const mid={arrived,phase:it.phase};
    fx.update(it.travel*0.6);
    const done={arrived,phase:it.phase};
    fx.clear();
    return JSON.stringify({atFire,mid,done});
  })()`);
  const bc = JSON.parse(beamCheck);
  console.log('  激光阶段：', JSON.stringify(bc));
  ok(bc.atFire.phase === 'travel' && bc.atFire.arrived === 0, '激光发射后处于 travel 阶段、未结算', bc.atFire);
  ok(bc.mid.arrived === 0, '激光飞行中未掉血（onArrive 未触发）', bc.mid);
  ok(bc.done.arrived === 1, '激光命中时触发 onArrive（此时才结算伤害）', bc.done);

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
  console.log('\n塔命中时序验收：' + (failures ? failures + ' 项失败' : 'PASS'));
  setTimeout(() => process.exit(failures ? 1 : 0), 200);
}
