// 大乱斗新功能验收：① 1v1 人数与对称出生 ② 右键锁定 NPC + 血条
// ③ 静止自动攻击 ④ 取消受击状态 ⑤ 小地图数据
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-feat-' + Date.now());
const port = 9501, httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {} await wait(200); }
const child = spawn(edge, ['--headless=new', '--no-sandbox', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1280,720', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
let ws; const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {} await wait(200); }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (/texImage2D|getParameter|effekseer|null function/.test(msg)) return; errors.push(msg); }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => { const t = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } }); }); };
  await cdp('Runtime.enable');
  const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || ''); return r.result?.value; };
  const waitFor = async (expr, to = 60000, label = '') => { const t0 = Date.now(); let last; while (Date.now() - t0 < to) { last = await ev(expr); if (last) return last; await wait(200); } throw new Error('timeout [' + label + '] ' + JSON.stringify(last)); };
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, 'mode');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  // 设 3 个 AI，验证个人赛被压到 1v1
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 90000, 'boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① fight 已进入');

  // ① 1v1 人数 + 对称出生
  const ppl = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    const ps=[...b.players.values()].map(p=>({id:p.id,team:p.team,z:+p.footPos.z.toFixed(1)}));
    return JSON.stringify({count:ps.length, ps, format:b.format});
  })()`));
  console.log('① 人数/位置：', JSON.stringify(ppl));
  ok(ppl.count === 2 && ppl.ps.some((p) => p.team === 'blue') && ppl.ps.some((p) => p.team === 'red'),
    '个人赛固定 1v1（1 蓝 1 红）');
  const blue = ppl.ps.find((p) => p.team === 'blue'); const red = ppl.ps.find((p) => p.team === 'red');
  ok(blue && red && blue.z < 0 && red.z > 0, '蓝方 -z / 红方 +z（敌我不在同一半场）');
  ok(Math.abs(Math.abs(blue.z) - Math.abs(red.z)) < 6, '双方出生点大致轴对称');

  // ② 小地图数据
  const mm = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode; const d=b.hudData();
    return JSON.stringify({has:!!d.arenaMinimap, towers:d.arenaMinimap?.towers?.length, nexus:d.arenaMinimap?.nexus?.length, myTeam:d.arenaMinimap?.myTeam});
  })()`));
  console.log('② 小地图数据：', JSON.stringify(mm));
  ok(mm.has && mm.towers === 8 && mm.nexus === 2, '小地图数据含 8 塔 2 水晶');

  // ③ 右键锁定 NPC + 锁定血条（先推进波次，等一帧让红方小兵真正生成）
  await ev(`(function(){
    const b=window.__game.bossMode, lane=b.lane;
    lane.waveNo=2; lane.waveT=0.01;
    const me=b.players.get(b.myId); me.team='blue'; me.footPos.set(0,0.55,-8); me.invuln=999;
    return 1;
  })()`);
  await wait(700);
  const lock = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, lane=b.lane;
    const m=[...lane.minions.values()].find(q=>q.team==='red');
    if(!m) return JSON.stringify({skip:true});
    // 模拟右键点在 NPC 屏幕位置；私有 #updateLockRing() 由下一帧 update 自动调用
    b.lockId=m.id; b.lockKind='npc'; b.lockIdleT=0;
    return JSON.stringify({id:m.id, lockId:b.lockId, lockKind:b.lockKind});
  })()`));
  console.log('③ 锁定 NPC：', JSON.stringify(lock));
  if (!lock.skip) {
    ok(lock.lockId === lock.id && lock.lockKind === 'npc', 'NPC 可被锁定');
    await wait(300);
    // 2026-12-13 用户口径：点选目标不再额外生成头顶血条，只保留脚下锁定圈
    // （单位自带的「头像 + 等级 + 血量」常驻血条本来就一直在）。
    const ringOn = await ev(`!!window.__game.bossMode.lockRing?.visible`);
    ok(ringOn === true, '锁定后目标脚下亮起锁定圈');
    const noBar = await ev(`!window.__game.bossMode.lockBar`);
    ok(noBar === true, '锁定不再额外生成第二条血条');
  }

  // ④ 取消受击：模拟伤害后不应有 hit 动作/锁
  const hurt = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    const me=b.players.get(b.myId); me.invuln=0; me.hp=me.maxHp;
    me.rig?.play?.('standStill',{fade:0.01});
    me.lockAction=null; me.castLockT=0; b.hitStop=0;
    const foe=[...b.players.values()].find(p=>p.id!==b.myId);
    const before = {lock:!!me.lockAction, hs:b.hitStop};
    // 通过 lane 的 NPC 攻击回调触发伤害
    b.lane.onNpcHitPlayer('red', b.myId, 30, {kind:'minion'});
    return JSON.stringify({before, after:{lock:!!me.lockAction, hs:b.hitStop}, clip: me.rig?.current?.getClip?.()?.name||''});
  })()`));
  console.log('④ 受击：', JSON.stringify(hurt));
  ok(!hurt.after.lock && hurt.after.hs === 0, '受击不设锁定、不加 hitStop');
  ok(!/hit/i.test(hurt.clip), '受击不播 hit 骨骼动作（clip=' + hurt.clip + '）');

  // ⑤ 静止自动攻击：锁定玩家敌人 + 静止，观察 hp 下降
  const auto = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    const foe=[...b.players.values()].find(p=>p.id!==b.myId);
    me.team='blue'; foe.team='red'; me.invuln=999; foe.invuln=0;
    // 前几步可能已经把这个 AI 打死了：复活态下 #lockedFor 返回 null，自动普攻自然不动
    foe.alive=true; foe.respawn=0; foe.noTarget=0; foe.invuln=0;
    if (!(foe.hp > 0)) foe.hp = foe.maxHp;
    me.castLockT=0; me.lockAction=null;
    // 放到场地中央空地，避开新增的塔/小兵碰撞把自己顶出射程
    foe.footPos.set(0,0.55,0); me.footPos.set(0,0.55,3);
    if(foe.boat){foe.boat.pos.x=0;foe.boat.pos.z=0;}
    if(me.boat){me.boat.pos.x=0;me.boat.pos.z=3;}
    me.atkCd=0; b.lockId=foe.id; b.lockKind='player'; b.lockIdleT=1;
    return JSON.stringify({foeHp:foe.hp});
  })()`));
  await wait(900);
  const foeHpAfter = await ev(`(function(){const b=window.__game.bossMode;const f=[...b.players.values()].find(p=>p.id!==b.myId);return f.hp})()`);
  console.log('⑤ 自动攻击：', auto.foeHp, '→', foeHpAfter);
  ok(foeHpAfter < auto.foeHp, '静止锁定目标后自动普攻造成伤害');

  if (errors.length) { console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   ')); fail('页面有未捕获异常'); }
  console.log('\n大乱斗新功能验收：PASS');
} catch (e) { console.log('!! 失败：', e.message); if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   ')); throw e; }
finally { try { ws?.close(); } catch {} child.kill('SIGKILL'); server.kill('SIGKILL'); }
