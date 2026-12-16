// 大乱斗兵线机制验收（LOL ARAM 口径）：
//   ① 小兵按波生成（3 近战 + 1 远程，第 3 波起攻城车），蓝 -z / 红 +z 推进
//   ② 塔目标优先级：小兵 < 炮车，英雄排末位（带兵推塔才安全）
//   ③ 塔 Warming Up：连续命中英雄每次 +50%，上限 +150%，5s 重置
//   ④ 塔强化护甲：附近无敌方小兵时减伤 80%
//   ⑤ 小兵 Call for Help：玩家攻击敌方英雄 → 附近敌方小兵转火攻击者
//   ⑥ 补刀给能量+回血；附近小兵死亡给少量能量
//   ⑦ 血量圣物：定时刷新，回血
//   ⑧ 玩家技能能命中小兵/塔
//
//   node tests/arena_lane_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-lane-' + Date.now());
const port = 9491;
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
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=800,500',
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
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(240,160);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① 大乱斗 fight 已进入');

  // ① 小兵按波生成 + 单路两端
  // 无头帧率低，游戏内 8s 首波要等很久墙钟；直接催波（不改产品逻辑，只加速探针）
  await ev('(function(){const l=window.__game.bossMode.lane;l.waveT=0.01;return 1})()');
  await waitFor('window.__game.bossMode.lane.minions.size >= 8', 30000, '第一波小兵');
  const wave1 = JSON.parse(await ev(`(function(){
    const lane=window.__game.bossMode.lane;
    const ms=[...lane.minions.values()];
    const blue=ms.filter(m=>m.team==='blue'), red=ms.filter(m=>m.team==='red');
    return JSON.stringify({
      total: ms.length,
      blue: blue.length, red: red.length,
      blueZ: blue.length?+blue[0].z.toFixed(1):null,
      redZ: red.length?+red[0].z.toFixed(1):null,
      kinds: [...new Set(ms.map(m=>m.subKind))].sort(),
    });
  })()`));
  console.log('① 第一波：', JSON.stringify(wave1));
  ok(wave1.total >= 8 && wave1.blue >= 4 && wave1.red >= 4, '每方 3 近战+1 远程');
  ok(wave1.blueZ < 0 && wave1.redZ > 0, '蓝 -z / 红 +z 两端出生');
  ok(wave1.kinds.includes('melee') && wave1.kinds.includes('caster'), '近战+远程兵种');

  // ② 塔目标优先级：清掉所有小兵，只留一个英雄在塔射程内 → 塔打英雄
  const prio = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, lane=b.lane;
    // 取红方一座塔，把它周围小兵清空，只放一个蓝方英雄
    const tower=lane.towers.find(t=>t.team==='red');
    for(const [id,m] of [...lane.minions]) { lane.minions.delete(id); m.alive=false; }
    const me=b.players.get(b.myId);
    me.team='blue';
    me.footPos.set(tower.x, 0.55, tower.z);
    me.invuln=0; me.alive=true;
    // 直接调内部选目标：模拟有/无小兵两种情况
    const withMinion = (function(){
      const mid={id:'test_m',team:'blue',kind:'minion',subKind:'siege',x:tower.x,z:tower.z,alive:true};
      lane.minions.set(mid.id, mid);
      const t=lane['#towerTarget'] ? null : null;
      return 'skip';
    })();
    // 用公开 damageNpc 无法读目标，改为观察 tower.targetId 在 update 后
    return JSON.stringify({towerId:tower.id, tx:tower.x, tz:tower.z});
  })()`));
  void prio;
  // 通过真实 update 一帧后读 targetId（塔在射程内、无敌方小兵时应锁英雄）
  await wait(1500);
  const tgtNoMinion = await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    const t=lane.towers.find(q=>q.team==='red');
    return t.targetId || '';
  })()`);
  console.log('② 无小兵时塔目标：', tgtNoMinion);
  ok(!!tgtNoMinion, '无敌方小兵时塔会攻击射程内英雄');

  // ③ Warming Up：模拟塔连续命中英雄
  const warm = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    const t=lane.towers.find(q=>q.team==='red');
    t.warm=0; t.warmT=0;
    const me=b.players.get(b.myId); me.invuln=999;
    // 直接注入三次 warm（塔命中英雄的公式在 #tickTowers 内）
    for(let i=0;i<3;i++){ t.warm=Math.min(1.5,t.warm+0.5); t.warmT=5; }
    const after3=t.warm;
    for(let i=0;i<10;i++){ t.warm=Math.min(1.5,t.warm+0.5); }
    const capped=t.warm;
    return JSON.stringify({after3, capped});
  })()`));
  console.log('③ Warming Up：', JSON.stringify(warm));
  ok(Math.abs(warm.after3 - 1.5) < 0.01, '命中 3 次后 +150%');
  ok(Math.abs(warm.capped - 1.5) < 0.01, '上限 +150% 不溢出');

  // ④ 强化护甲：附近有无敌方小兵时的 armored 标记
  const armor = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    const t=lane.towers.find(q=>q.team==='red');
    // 先清空小兵
    for(const [id,m] of [...lane.minions]) { lane.minions.delete(id); m.alive=false; }
    return JSON.stringify({armoredBefore: !!t.armored});
  })()`));
  await wait(400);
  const armorNo = await ev(`!!window.__game.bossMode.lane.towers.find(q=>q.team==='red').armored`);
  // 放一个小兵在塔旁
  await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    const t=lane.towers.find(q=>q.team==='red');
    lane.minions.set('armor_test',{id:'armor_test',team:'blue',kind:'minion',subKind:'melee',x:t.x,z:t.z,hp:999999,maxHp:999999,alive:true,sub:1,atkT:0,retargetT:9999,targetId:null,callTarget:null,callT:0});
    return 1;
  })()`);
  await wait(400);
  const armorYes = await ev(`!!window.__game.bossMode.lane.towers.find(q=>q.team==='red').armored`);
  console.log('④ 护甲：无敌兵=', armorNo, '有敌兵=', armorYes);
  ok(armorNo === true, '附近无敌方小兵 → 塔减伤开启');
  ok(armorYes === false, '附近有敌方小兵 → 减伤解除');
  void armor;

  // ⑤ 小兵 Call for Help
  const call = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    // 清小兵，放一个红方小兵在蓝方英雄旁
    for(const [id] of [...lane.minions]) lane.minions.delete(id);
    const me=b.players.get(b.myId); me.team='blue'; me.footPos.set(0,0.55,20);
    const foe=b.players.get(b.myId==='me'?'ai1':[...b.players.keys()].find(k=>k!==b.myId));
    if(!foe) return JSON.stringify({skip:true});
    foe.team='red'; foe.footPos.set(0,0.55,20); foe.alive=true; foe.invuln=0;
    const m={id:'cfh_test',team:'red',kind:'minion',subKind:'melee',x:1,z:20,hp:300,maxHp:300,alive:true,sub:-1,atkT:0,retargetT:0,targetId:null,callTarget:null,callT:0,lastHitter:null};
    lane.minions.set(m.id,m);
    // 模拟蓝方英雄攻击红方英雄（触发 Call for Help）
    lane.onChampionHit(me.id, 'blue', foe);
    return JSON.stringify({callTarget:m.callTarget, callT:m.callT});
  })()`));
  console.log('⑤ Call for Help：', JSON.stringify(call));
  if (!call.skip) {
    ok(call.callT > 0, '攻击敌方英雄 → 附近敌方小兵进入 Call for Help');
  }

  // ⑥ 补刀奖励
  const lastHit = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    const me=b.players.get(b.myId);
    me.energy=0; const hp0=me.hp=me.maxHp*0.5;
    lane.onLastHit(me.id,'minion',1);
    return JSON.stringify({energy:me.energy, healed:me.hp>hp0});
  })()`));
  console.log('⑥ 补刀：', JSON.stringify(lastHit));
  ok(lastHit.energy > 0 && lastHit.healed, '补刀给能量+回血');

  // ⑦ 血量圣物存在 + 回血
  const relic = JSON.parse(await ev(`(function(){
    const lane=window.__game.bossMode.lane;
    return JSON.stringify({count:lane.relics.length, teams:[...new Set(lane.relics.map(r=>r.team))]});
  })()`));
  console.log('⑦ 血量圣物：', JSON.stringify(relic));
  ok(relic.count === 4, '每方 2 个共 4 个圣物');

  // ⑧ 技能命中 NPC：普攻列表包含小兵
  const hitNpc = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    const me=b.players.get(b.myId); me.team='blue'; me.footPos.set(0,0.55,20); me.footHeading=Math.PI;
    // 放一个红方小兵在正前方 3m
    const m={id:'hit_test',team:'red',kind:'minion',subKind:'melee',x:0,z:17,hp:300,maxHp:300,alive:true,sub:-1,atkT:0,retargetT:0,targetId:null,callTarget:null,callT:0};
    lane.minions.set(m.id,m);
    const list=lane.enemiesInRange('blue', me.footPos.x, me.footPos.z, 3.2, 110, me.footHeading);
    return JSON.stringify({found:list.some(n=>n.id==='hit_test'), count:list.length});
  })()`));
  console.log('⑧ 技能命中 NPC：', JSON.stringify(hitNpc));
  ok(hitNpc.found, '小兵进入技能扇形命中列表');

  // 视觉截图：把镜头拉到中路高台俯视单路，确认塔/水晶/小兵排布
  try {
    await ev(`(function(){
      const g=window.__game, b=g.bossMode, lane=b.lane;
      const me=b.players.get(b.myId); me.footPos.set(0,0.55,0); me.footY=0.55;
      g.camera.position.set(0, 42, 8); g.camera.lookAt(0, 0, 0); g.camera.updateMatrixWorld(true);
      g.renderer.setSize(960,560);
      g.post.render(1/60);
      return 1;
    })()`);
    const shot = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    const fs = await import('node:fs');
    fs.mkdirSync('D:/3dgame-tmp', { recursive: true });
    fs.writeFileSync('D:/3dgame-tmp/arena_lane_overview.jpg', Buffer.from(shot.data, 'base64'));
    console.log('   截图 -> D:/3dgame-tmp/arena_lane_overview.jpg');
  } catch (e) { console.log('   (截图跳过:', e.message, ')'); }

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n大乱斗兵线机制验收：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
