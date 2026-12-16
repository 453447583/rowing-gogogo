// 批次 C 验收（2026-12-15）：
//   C1 每波 3 近战 + 3 远程；第 3 波起每 2 波 +1 炮车
//   C2 近战小兵抬手前摇 0.35~0.45s，命中帧结算；目标走位出射程 → 不掉血（可躲）
//   C3 敌方兵营被推后，己方每波额外 +1 超级兵（高血高伤，复用近战口径）
//   C4 防御塔射程 10m（用户拍板）：10.5m 不锁敌、9m 锁敌
// 用法：node tests/arena_batch_c_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-batch-c-' + Date.now());
const port = 9641;
const httpPort = 5196;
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
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=900,560',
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
      await wait(150);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  // ---- 进入竞技场（0 AI，纯兵线） ----
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 30000, 'btn-solo');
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
  await ev(`(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = 'fight'; return 1; })()`);
  await wait(300);

  // ---- C1① 第一波：每方 3 近战 + 3 远程 ----
  await ev(`(function(){ const l=window.__game.bossMode.lane; l.waveT=0.01; return 1; })()`);
  await waitFor('window.__game.bossMode.lane.minions.size >= 12', 20000, '第一波 12 兵');
  const wave1 = JSON.parse(await ev(`(() => {
    const l = window.__game.bossMode.lane, ms = [...l.minions.values()];
    const count = (team) => { const o = {}; for (const m of ms) if (m.team===team) o[m.subKind]=(o[m.subKind]||0)+1; return o; };
    return JSON.stringify({ blue: count('blue'), red: count('red'), minX: Math.min(...ms.map(m=>m.x)), maxX: Math.max(...ms.map(m=>m.x)) });
  })()`));
  console.log('① C1 第一波：', JSON.stringify(wave1));
  ok(wave1.blue.melee === 3 && wave1.blue.caster === 3, '蓝方第一波 = 3 近战 + 3 远程', wave1.blue);
  ok(wave1.red.melee === 3 && wave1.red.caster === 3, '红方第一波 = 3 近战 + 3 远程', wave1.red);

  // ---- C1② 炮车波（wave 3）每方 +1 炮车 ----
  await ev(`(() => { const l = window.__game.bossMode.lane; for (const m of l.minions.values()) m.alive = false; l.minions.clear(); l.waveNo = 2; l.waveT = 0.01; return 1; })()`);
  await waitFor('window.__game.bossMode.lane.minions.size >= 14', 20000, '炮车波 14 兵');
  const wave3 = JSON.parse(await ev(`(() => {
    const l = window.__game.bossMode.lane, ms = [...l.minions.values()];
    const count = (team) => { const o = {}; for (const m of ms) if (m.team===team) o[m.subKind]=(o[m.subKind]||0)+1; return o; };
    return JSON.stringify({ waveNo: l.waveNo, blue: count('blue'), red: count('red') });
  })()`));
  console.log('① C1 炮车波：', JSON.stringify(wave3));
  ok(wave3.waveNo === 3 && wave3.blue.siege === 1 && wave3.red.siege === 1, '第 3 波每方 = 3+3 +1 炮车', wave3);

  // ---- C3 超级兵：敌方兵营被推后，己方每波 +1 super ----
  await ev(`(() => {
    const b = window.__game.bossMode, l = b.lane;
    for (const m of l.minions.values()) m.alive = false;
    l.minions.clear();
    l.inhib.red.alive = false;      // 红方兵营被推 → 蓝方出兵带超级兵
    l.nexus.red.shielded = false;
    l.waveNo = 4; l.waveT = 0.01;   // 下一波 = 5（非炮车波）
    return 1;
  })()`);
  await waitFor('window.__game.bossMode.lane.minions.size >= 13', 20000, '超级兵波');
  const waveS = JSON.parse(await ev(`(() => {
    const l = window.__game.bossMode.lane, ms = [...l.minions.values()];
    const count = (team) => { const o = {}; for (const m of ms) if (m.team===team) o[m.subKind]=(o[m.subKind]||0)+1; return o; };
    const sm = ms.find(m => m.subKind === 'super');
    const smv = ms.find(m => m.team === 'blue' && m.subKind === 'super');
    return JSON.stringify({ waveNo: l.waveNo, blue: count('blue'), red: count('red'),
      superHp: sm ? Math.round(sm.maxHp) : null,
      superZ: smv ? +smv.z.toFixed(1) : null, allKinds: [...new Set(ms.map(m => m.subKind))].sort() });
  })()`));
  console.log('② C3 超级兵波：', JSON.stringify(waveS));
  ok(waveS.blue.super === 1 && !waveS.red.super, '红方兵营被推 → 仅蓝方每波 +1 超级兵', waveS);
  ok(waveS.superHp === 1150, '超级兵高血（1150 vs 近战 330）', waveS.superHp);
  // 超级兵只推水晶：放在敌方半场，确认朝红方基地（+z）推进
  const supPush = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, l = b.lane;
    for (const m of l.minions.values()) { if (m.subKind !== 'super') { m.alive = false; } }
    for (const id of [...l.minions.keys()]) { if (l.minions.get(id).subKind !== 'super') l.minions.delete(id); }
    const s = [...l.minions.values()].find(m => m.subKind === 'super');
    if (!s) return JSON.stringify({ skip: true });
    for (const m of l.minions.values()) { m.x = 30; m.z = 30; m.retargetT = 999; m.callT = 0; m.target = null; m.targetId = null; }
    s.x = 0; s.z = 20; s.heading = 0; s.sub = 1; s.formed = false; s.atkT = 999; s.retargetT = 999; s.target = null; s.targetId = null;
    s.vel = { x: 0, z: 0 };
    window.__s = s;
    return JSON.stringify({ id: s.id, z0: s.z });
  })()`));
  await wait(1200);
  const supAfter = JSON.parse(await ev(`(() => {
    const s = window.__s, l = window.__game.bossMode.lane;
    return JSON.stringify({ z0: 20, z1: +s.z.toFixed(2), alive: s.alive, targetKind: s.target?.kind || null });
  })()`));
  console.log('② C3 超级兵推进：', JSON.stringify({ supPush, supAfter }));
  ok(!supPush.skip && supAfter.alive && supAfter.z1 > 20.5, '超级兵沿兵线朝红方水晶推进（未被小兵/建筑带偏）', supAfter);

  // ---- C2 近战小兵抬手前摇 + 走位可躲 ----
  const c2 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, l = b.lane;
    for (const m of l.minions.values()) m.alive = false;
    l.minions.clear();
    l.waveT = 999;
    const me = b.players.get(b.myId);
    me.team = 'blue'; me.alive = true; me.invuln = 999;
    me.footPos.set(0, 0.55, -20); me.footY = 0.55;
    if (me.boat) { me.boat.pos.x = 0; me.boat.pos.z = -20; }
    const foe = [...b.players.values()].find(p => p.id !== b.myId);
    if (!foe) return JSON.stringify({ skip: true });
    foe.team = 'red'; foe.alive = true; foe.invuln = 0; foe.aiT = 999;
    foe.hp = 100000; foe.maxHp = 100000;
    foe.footPos.set(0, 0.55, 10); foe.footY = 0.55;
    if (foe.boat) { foe.boat.pos.x = 0; foe.boat.pos.z = 10; }
    const mk = {
      id: 'c2_melee', team: 'blue', kind: 'minion', subKind: 'melee',
      x: 0, z: 8.2, hp: 330, maxHp: 330, alive: true, atkT: 0, retargetT: 0,
      targetId: null, callTarget: null, callT: 0, lastHitter: null, lastHitT: 0,
      sub: 1, tmpIgnore: new Map(), attackWaitT: 0,
      vel: { x: 0, z: 0 }, heading: 0, waveNo: 999, slot: 0, formed: false,
      anchorX: 0, anchorZ: 8.2, formX: 0, formZ: 8.2, windupT: 0, windup: null,
    };
    l.minions.set(mk.id, mk);
    window.__c2 = { foeId: foe.id, mid: mk.id };
    return JSON.stringify({ mid: mk.id, foeId: foe.id });
  })()`));
  console.log('③ C2 布置：', JSON.stringify(c2));
  ok(!c2.skip, '双人局固定靶就绪');
  // 等待前摇起手
  await waitFor(`(() => { const l=window.__game.bossMode.lane, m=l.minions.get('c2_melee'); return !!m && (m.windupT||0) > 0; })()`, 8000, '近战抬手');
  const w0 = JSON.parse(await ev(`(() => {
    const b=window.__game.bossMode, m=b.lane.minions.get('c2_melee'), foe=b.players.get(window.__c2.foeId);
    return JSON.stringify({ windupT: +(m.windupT||0).toFixed(2), foeHp: foe.hp, animSeq: m.animSeq||0 });
  })()`));
  await wait(90);
  const wMid = JSON.parse(await ev(`(() => {
    const b=window.__game.bossMode, m=b.lane.minions.get('c2_melee'), foe=b.players.get(window.__c2.foeId);
    return JSON.stringify({ windupT: +(m.windupT||0).toFixed(2), foeHp: foe.hp });
  })()`));
  console.log('③ C2 抬手期间：', JSON.stringify({ w0, wMid }));
  ok(w0.windupT >= 0.25 && w0.windupT <= 0.46, '近战兵出手进入 0.35~0.45s 抬手前摇', w0.windupT);
  ok(wMid.foeHp === 100000, '抬手期间不结算伤害（命中帧才掉血）', wMid.foeHp);
  // 目标走位出射程 → 命中帧落空
  await ev(`(() => { const foe=window.__game.bossMode.players.get(window.__c2.foeId); foe.footPos.z = 20; if(foe.boat) foe.boat.pos.z = 20; return 1; })()`);
  await wait(600);
  const wMiss = JSON.parse(await ev(`(() => {
    const b=window.__game.bossMode, m=b.lane.minions.get('c2_melee'), foe=b.players.get(window.__c2.foeId);
    return JSON.stringify({ foeHp: foe.hp, windupT: +(m.windupT||0).toFixed(2) });
  })()`));
  console.log('③ C2 走位躲避：', JSON.stringify(wMiss));
  ok(wMiss.foeHp === 100000, '抬手期间目标走出射程 → 落空不掉血（可走位躲小兵）', wMiss.foeHp);
  // 回到射程：命中帧才掉血
  await ev(`(() => { const b=window.__game.bossMode, foe=b.players.get(window.__c2.foeId), m=b.lane.minions.get('c2_melee');
    foe.footPos.z = m.z + 1.4; if(foe.boat) foe.boat.pos.z = m.z + 1.4; m.atkT = 0; m.retargetT = 0; return 1; })()`);
  await waitFor(`window.__game.bossMode.lane.minions.get('c2_melee').windupT > 0`, 8000, '第二次抬手');
  const t0 = Date.now();
  const hpStart = await ev(`window.__game.bossMode.players.get(window.__c2.foeId).hp`);
  let hpHit = hpStart; let delay = 0;
  for (let i = 0; i < 30; i++) {
    await wait(30);
    hpHit = await ev(`window.__game.bossMode.players.get(window.__c2.foeId).hp`);
    if (hpHit < hpStart) { delay = Date.now() - t0; break; }
  }
  console.log('③ C2 命中帧：', JSON.stringify({ hpStart, hpHit, delayMs: delay }));
  ok(hpHit < hpStart, '目标留在射程内 → 抬手结束后命中帧掉血', { hpStart, hpHit });
  ok(delay >= 200 && delay <= 700, '掉血延迟落在 0.35~0.45s 抬手窗口内（含帧间隔容差）', delay);

  // ---- C4 塔射程 10m ----
  const tower = JSON.parse(await ev(`(() => {
    const b=window.__game.bossMode, l=b.lane, me=b.players.get(b.myId);
    for (const m of l.minions.values()) m.alive = false;
    l.minions.clear();
    const t = l.towers.find(q => q.team === 'red' && q.idx === 0);
    me.team = 'blue'; me.alive = true; me.invuln = 999; me.hp = me.maxHp;
    me.footPos.set(t.x, 0.55, t.z - 10.6); me.footY = 0.55;
    if (me.boat) { me.boat.pos.x = t.x; me.boat.pos.z = t.z - 10.6; }
    window.__t = t;
    return JSON.stringify({ tid: t.id, tx: t.x, tz: t.z, dist: 10.6 });
  })()`));
  await wait(700);
  const tOut = await ev(`(() => { const t=window.__t; return t.targetId || ''; })()`);
  const meId = await ev('window.__game.bossMode.myId');
  ok(tOut !== meId, '距塔 10.6m（>10m 射程）塔不锁敌', { dist: 10.6, target: tOut });
  await ev(`(() => { const b=window.__game.bossMode, me=b.players.get(b.myId), t=window.__t;
    me.footPos.set(t.x, 0.55, t.z - 9.0); if (me.boat) { me.boat.pos.x = t.x; me.boat.pos.z = t.z - 9.0; } return 1; })()`);
  await waitFor(`(() => { const t=window.__t; return t.targetId === window.__game.bossMode.myId; })()`, 6000, '塔锁敌 9m');
  ok(true, '距塔 9m（<10m 射程）塔立刻锁敌', { tower: tower.tid });

  ok(errors.length === 0, '无运行时异常', errors);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
}
console.log('arena batch C probe PASS');
