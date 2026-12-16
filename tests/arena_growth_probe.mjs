// P0 成长闭环验收（2026-12-12）
//   ① 初始等级/金币/法力/技能点
//   ② 被动经验与被动金币（房主权威 tick）
//   ③ 升级给技能点 + Ctrl+数字加点
//   ④ 技能蓝耗
//   ⑤ 死亡商店可购买、金币扣除、属性重算
//   ⑥ arenaHp 成长字段双端同步（不新增消息类型）
// 用法：node tests/arena_growth_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-growth-' + Date.now());
const port = 9585;
const httpPort = 5183;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1000,640',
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
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  // ---------- 进入竞技场（沿用 arena_action_interrupt_probe 的稳妥大厅链） ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-lobby-boat")?.click() || 1');
  await waitFor('!!document.querySelector("[data-pick-tab=\\"boat\\"]")', 15000, '船页签');
  await ev('document.querySelector("[data-pick-tab=\\"boat\\"]").click()');
  await ev('document.querySelector(".lp-card[data-boat]")?.click() || 1');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  // 跳过开场，直接进入 fight
  await ev(`(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = 'fight'; return 1; })()`);
  await wait(300);

  const state = async () => JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    return JSON.stringify({
      level: me.level, exp: Math.round(me.exp), gold: me.gold,
      mana: Math.round(me.mana), maxMana: me.maxMana, sp: me.skillPoints,
      ranks: me.skills.map(s => s.rank), items: (me.items || []).slice(),
      hp: Math.round(me.hp), maxHp: me.maxHp, dmg: me.panel.attack.dmg,
      range: me.panel.attack.range, cd: +me.panel.attack.cd.toFixed(3),
    });
  })()`));

  // ---------- ① 初始面板 ----------
  let s = await state();
  console.log('① 初始：', JSON.stringify(s));
  ok(s.level === 1 && s.exp === 0 && s.gold === 1400 && s.maxMana === 400, '初始等级/经验/金币/法力正确');
  ok(s.ranks.every((r) => r === 0) && s.sp === 1, '初始技能全 0 级（未学习）、1 级送 1 点');

  // ---------- ② 被动经验/金币 ----------
  const before = await state();
  await ev(`(() => { const b = window.__game.bossMode; b._passiveXpAcc = 2.5; b._passiveGoldAcc = 9.95; return 1; })()`);
  await wait(300);
  s = await state();
  console.log('② 被动收益：', before.exp, '→', s.exp, '金', before.gold, '→', s.gold);
  ok(s.exp > before.exp, '被动经验生效');
  ok(s.gold >= before.gold + 60, '被动金币 60/10s 生效');

  // ---------- ③ 升级 + Ctrl+1 加点 ----------
  await ev(`(() => { const b = window.__game.bossMode; b._passiveXpAcc = 900; return 1; })()`);
  await wait(500);
  s = await state();
  console.log('③ 升级后：', JSON.stringify(s));
  ok(s.level >= 6 && s.sp >= 5, '经验曲线升到 6 级以上并给足技能点');
  ok(s.maxHp > 1200 && s.dmg > 55 && s.range > 3.2 && s.cd < 0.55, '每级固定成长已重算面板');
  const beforeRank = s.ranks[0];
  const beforeSp = s.sp;
  await ev(`(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1', ctrlKey: true, bubbles: true }));
    return 1;
  })()`);
  await wait(200);
  s = await state();
  console.log('③ 加点后：', s.ranks[0], '点', s.sp);
  ok(s.ranks[0] === beforeRank + 1 && s.sp === beforeSp - 1, 'Ctrl+1 消耗技能点并提升技能等级');

  // ---------- ④ 技能蓝耗 ----------
  // 先清干净 ③ 里 Ctrl+1 可能残留的按键/瞄准状态，并等一帧让「松键释放」结算完，
  // 否则残留的 1 键会在下面读 mpBefore 之前偷偷放一次技能、把 CD 顶起来。
  await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    window.__game.opts.input.keys.clear();
    me.arenaKeyHeld = {}; me.arenaAim = null; me.arenaCast = null; me.slashChainT = 0;
    return 1;
  })()`);
  await wait(250);
  await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const foe = [...b.players.values()].find(p => p.id !== b.myId);
    window.__game.opts.input.keys.clear();
    me.mana = 400; me.skills.forEach(sk => { sk.cdLeft = 0; });
    me.atkCd = 0; me.castLockT = 0; me.lockAction = null;
    me.footPos.set(0, 0.55, 0); me.footHeading = 0; me.invuln = 999;
    if (me.boat) { me.boat.pos.x = 0; me.boat.pos.z = 0; }
    foe.team = 'red'; foe.alive = true; foe.invuln = 0; foe.aiT = 999;
    foe.footPos.set(0, 0.55, 4); foe.maxHp = 100000; foe.hp = 100000;
    if (foe.boat) { foe.boat.pos.x = 0; foe.boat.pos.z = 4; }
    return 1;
  })()`);
  const mpBefore = (await state()).mana;
  await ev(`(() => { window.__game.opts.input.keys.add('1'); return 1; })()`);
  await wait(300);
  await ev(`(() => { window.__game.opts.input.keys.delete('1'); return 1; })()`);
  s = await state();
  console.log('④ 法力：', mpBefore, '→', s.mana);
  ok(s.mana < mpBefore, '技能释放扣除法力');

  // ---------- ⑤ 死亡商店（死亡不自动弹，需主动打开；仿LOL三栏：选中→详情购买） ----------
  await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.alive = false; me.respawn = 999; me.hp = 0; me.gold = 9999;
    b.shopOpen = false;
    b.update(0.016);
    return 1;
  })()`);
  await wait(300);
  const autoHidden = await ev(`getComputedStyle(document.getElementById('arena-shop')).display === 'none'`);
  ok(autoHidden === true, '死亡后商店不再自动弹出');
  // 死亡时按 B（等价于点泉水商店）打开
  await ev(`(() => { const b = window.__game.bossMode; b.shopOpen = true; b.update(0.016); return 1; })()`);
  await wait(200);
  const shopVisible = await ev(`getComputedStyle(document.getElementById('arena-shop')).display !== 'none'`);
  ok(shopVisible === true, '死亡后商店面板显示');
  const buyResult = await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const item = document.querySelector('#arena-shop [data-item="longSword"]');
    item?.click(); // 单击选中 → 右侧出详情
    const buy = document.querySelector('[data-shop-buy="longSword"]');
    const g0 = me.gold, d0 = me.panel.attack.dmg;
    buy?.click(); // 详情里购买
    return JSON.stringify({ ok: !!item && !!buy, gold0: g0, gold1: me.gold,
      dmg0: d0, dmg1: me.panel.attack.dmg, items: (me.items || []).slice() });
  })()`);
  const buy = JSON.parse(buyResult);
  console.log('⑤ 购买：', JSON.stringify(buy));
  ok(buy.ok && buy.items.includes('longSword'), '商店购买写入装备列表');
  ok(buy.gold1 === buy.gold0 - 350 && buy.dmg1 > buy.dmg0, '扣金并重算攻击力');

  // ---------- ⑥ arenaHp 成长字段同步 ----------
  const foeId = await ev(`[...window.__game.bossMode.players.keys()].find(id => id !== window.__game.bossMode.myId)`);
  const sync = await ev(`(() => {
    const b = window.__game.bossMode, id = '${foeId}', q = b.players.get(id);
    const before = { level: q.level, gold: q.gold, mana: q.mana };
    b.handleNet({ t: 'arenaHp', id, hp: q.hp, alive: true, lv: 9, xp: 7300,
      gp: 2345, mp: 321, mmp: 400, sp: 3, sk: [5, 4, 3, 2, 1, 1],
      it: ['trinity', 'boots'], ks: 2, ds: 1 });
    return JSON.stringify({ before, after: {
      level: q.level, gold: q.gold, mana: q.mana, sp: q.skillPoints,
      ranks: q.skills.map(s => s.rank), items: (q.items || []).slice(),
      ks: q.killStreak, ds: q.deathStreak,
    } });
  })()`);
  console.log('⑥ 同步：', JSON.stringify(sync));
  const sy = JSON.parse(sync);
  ok(sy.after.level === 9 && sy.after.gold === 2345 && sy.after.mana === 321, '等级/金币/法力按 arenaHp 同步');
  ok(sy.after.ranks[0] === 5 && sy.after.items.includes('trinity') && sy.after.ks === 2, '技能等级/装备/赏金状态同步');

  ok(errors.length === 0, '无运行时异常：' + errors.join(' | '));
  console.log('P0 growth probe PASS');
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
