// 竞技场 2026-12-13 严格 LoL 加点 + 仿 LOL 商店 + 点泉水开店
//   ① 1 级：技能全 0 级、送 1 点、只有 1 号技能有「↑」
//   ② 点「↑」学技能；没点数时其余技能不能加
//   ③ 2 级起 2~6 号都能加；上限 ceil(等级/2)（4 级=2、9 级=5）
//   ④ 大招 6 级才解锁（6/11/16 → 3 档）
//   ⑤ 未学习技能不能释放（不进入 CD）
//   ⑥ 左键点泉水商店开店，太远只提示；底部提示已删除；悬停高亮 + 手型
//   ⑦ 商店结构（三页签/搜索/筛选/左栏/分组/详情）+ 搜索/筛选/双击购买/详情购买
//   ⑧ M6 新属性（法强/护甲/魔抗/急速/重伤）+ 6 格上限 + 出售返还 70% + 主动装备（中娅/救赎）
// 用法：node tests/arena_shop_skill_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-shop-' + Date.now());
const port = 9591;
const httpPort = 5189;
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
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1000,640',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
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

  // ---- 进入竞技场 ----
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
  await ev('(function(){const g=window.__game;g.renderer.setSize(960,600);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev(`(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = 'fight'; return 1; })()`);
  await wait(400);

  // ---------- ① 1 级：只有 1 号技能可加 ----------
  const s1 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    const hud = b.hudData();
    return JSON.stringify({
      level: me.level, sp: me.skillPoints,
      ranks: me.skills.map(s => s.rank),
      canLevel: hud.heroSkills.map(s => !!s.canLevel),
      plus: [...document.querySelectorAll('#hero-skill-bar [data-skill-slot]')].map(e => +e.dataset.skillSlot),
      unlearned: document.querySelectorAll('#hero-skill-bar .hs-slot.unlearned').length,
      ultLocked: !!hud.heroUlt?.locked, ultRank: me.ultRank,
    });
  })()`));
  console.log('① 1 级：', JSON.stringify(s1));
  ok(s1.level === 1 && s1.sp === 1, '1 级送 1 技能点');
  ok(s1.ranks.every((r) => r === 0), '初始 4 个技能全为 0 级（未学习）');
  ok(s1.canLevel[0] === true && s1.canLevel.slice(1).every((v) => v === false), '1 级只有 1 号技能可加点');
  ok(s1.plus.length === 1 && s1.plus[0] === 1, '技能栏只有 1 号技能头顶有「↑」', s1.plus);
  ok(s1.unlearned === 4, '4 格全部是未学习压暗态');
  ok(s1.ultLocked === true && s1.ultRank === 0, '1 级大招锁定');

  // ---------- ② 点「↑」学 1 号技能 ----------
  await ev(`document.querySelector('#hero-skill-bar [data-skill-slot="1"]')?.click()`);
  await wait(350);
  const s2 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    const hud = b.hudData();
    return JSON.stringify({
      rank1: me.skills[0].rank, sp: me.skillPoints,
      plus: document.querySelectorAll('#hero-skill-bar [data-skill-slot]').length,
      dmg: me.skills[0].dmg,
      canLevel2: hud.heroSkills.map(s => !!s.canLevel),
    });
  })()`));
  console.log('② 学技能：', JSON.stringify(s2));
  ok(s2.rank1 === 1 && s2.sp === 0, '点「↑」消耗 1 点、技能 1 变 1 级');
  ok(s2.plus === 0, '点完没有剩余点数 → 「↑」消失（其他技能也加不了）');
  ok(s2.canLevel2.every((v) => v === false), '没有点数时任何技能都不能加');
  ok(s2.dmg > 0, '学会后技能伤害生效（0 级时伤害为 0）');

  // ---------- ③ 2 级起 2~6 号都能加 ----------
  await ev(`(() => { const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.exp = 300; b._passiveXpAcc = 1; return 1; })()`);
  await wait(500);
  const s3 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    const hud = b.hudData();
    return JSON.stringify({
      level: me.level, sp: me.skillPoints,
      plus: [...document.querySelectorAll('#hero-skill-bar [data-skill-slot]')].map(e => +e.dataset.skillSlot),
      canLevel: hud.heroSkills.map(s => !!s.canLevel),
      maxRank: hud.heroSkills.map(s => s.maxRank),
    });
  })()`));
  console.log('③ 2 级：', JSON.stringify(s3));
  ok(s3.level === 2 && s3.sp === 1, '升到 2 级、获得 1 点');
  ok(s3.canLevel[0] === false, '技能 1 已到上限（2 级上限 1）');
  ok(s3.canLevel.slice(1).every((v) => v === true), '2 级起 2~4 号技能全部可加');
  ok(s3.plus.length === 3 && !s3.plus.includes(1), '「↑」出现在 2~4 号技能上', s3.plus);

  // 点 2 号技能
  await ev(`document.querySelector('#hero-skill-bar [data-skill-slot="2"]')?.click()`);
  await wait(350);
  const s4 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    return JSON.stringify({ rank2: me.skills[1].rank, sp: me.skillPoints,
      plus: document.querySelectorAll('#hero-skill-bar [data-skill-slot]').length });
  })()`));
  console.log('③ 加 2 号：', JSON.stringify(s4));
  ok(s4.rank2 === 1 && s4.sp === 0 && s4.plus === 0, '2 号技能可学、点完箭头全部消失');

  // ---------- ④ 上限 ceil(等级/2) ----------
  await ev(`(() => { const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.exp = 1140; b._passiveXpAcc = 1; return 1; })()`);
  await wait(500);
  const cap4 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    const hud = b.hudData();
    return JSON.stringify({ level: me.level, maxRank: hud.heroSkills[0].maxRank });
  })()`));
  console.log('④ 4 级上限：', JSON.stringify(cap4));
  ok(cap4.level === 4 && cap4.maxRank === 2, '4 级单技能上限 = ceil(4/2) = 2');

  // ---------- ⑤ 大招 6 级解锁（先在 5 级验证仍锁定） ----------
  await ev(`(() => { const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.exp = 1720; b._passiveXpAcc = 1; return 1; })()`);
  await wait(500);
  const ult5 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    const hud = b.hudData();
    return JSON.stringify({ level: me.level, ultRank: me.ultRank, locked: !!hud.heroUlt?.locked });
  })()`));
  console.log('⑤ 5 级大招：', JSON.stringify(ult5));
  ok(ult5.level === 5 && ult5.ultRank === 0 && ult5.locked === true, '5 级大招仍锁定（0 级）');
  await ev(`(() => { const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.exp = 2400; b._passiveXpAcc = 1; return 1; })()`);
  await wait(500);
  const ult6 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    const hud = b.hudData();
    return JSON.stringify({ level: me.level, ultRank: me.ultRank, locked: !!hud.heroUlt?.locked });
  })()`));
  console.log('⑤ 6 级大招：', JSON.stringify(ult6));
  ok(ult6.level === 6 && ult6.ultRank === 1 && ult6.locked === false, '6 级大招解锁（1 级）');

  // 9 级上限 5
  await ev(`(() => { const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.exp = 5040; b._passiveXpAcc = 1; return 1; })()`);
  await wait(500);
  const cap9 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.update(0.016);
    const hud = b.hudData();
    return JSON.stringify({ level: me.level, maxRank: hud.heroSkills[0].maxRank });
  })()`));
  console.log('④ 9 级上限：', JSON.stringify(cap9));
  ok(cap9.level === 9 && cap9.maxRank === 5, '9 级单技能上限 = 5（LoL 满级）');

  // ---------- ⑥ 未学习技能不能释放 ----------
  const cast0 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const s = me.skills[2]; // 3 号技能仍是 0 级
    s.cdLeft = 0;
    b.input.keys.add(s.key);
    b.update(0.05);
    b.input.keys.delete(s.key);
    return JSON.stringify({ rank: s.rank, cd: s.cdLeft });
  })()`));
  console.log('⑥ 0 级释放：', JSON.stringify(cast0));
  ok(cast0.rank === 0 && cast0.cd === 0, '未学习技能按了不进 CD（不能释放）');

  // ---------- ⑦ 左键点泉水商店 ----------
  await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const spot = b.arena.shopPoint(me.team);
    // 站在泉水靠赛道一侧，镜头朝商店
    me.footPos.x = spot.x;
    me.footPos.z = spot.z + (me.team === 'blue' ? 2.8 : -2.8);
    me.footHeading = me.team === 'blue' ? Math.PI : 0;
    b.camYaw = me.footHeading;
    b.footCameraTarget.camYaw = b.camYaw;
    b.shopOpen = false;
    b.update(0.016);
    return 1;
  })()`);
  await wait(900); // 让追尾相机自己就位（探针不改相机姿态，避免和 CameraRig 打架）

  const geo = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const canvas = b.canvas;
    const stall = b.arena.shopSpots[me.team].stall;
    const V = b.camera.position.constructor;
    const v = new V(stall.position.x, 2.1, stall.position.z).project(b.camera);
    const rect = canvas.getBoundingClientRect();
    const spot = b.arena.shopPoint(me.team);
    return JSON.stringify({
      cx: rect.left + (v.x + 1) / 2 * rect.width,
      cy: rect.top + (1 - v.y) / 2 * rect.height,
      onScreen: Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1,
      dist: +Math.hypot(me.footPos.x - spot.x, me.footPos.z - spot.z).toFixed(1),
      hits: (b.arena.shopHits || []).length,
    });
  })()`));
  console.log('⑦ 商店位置：', JSON.stringify(geo));
  ok(geo.onScreen && geo.dist <= 15 && geo.hits >= 2, '商店在屏幕内、距离 15m 内、两端各 1 个命中盒', geo);

  // 悬停：同一帧里算坐标再派发，避免相机漂移
  const hover = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const canvas = b.canvas;
    const stall = b.arena.shopSpots[me.team].stall;
    const V = b.camera.position.constructor;
    const v = new V(stall.position.x, 2.1, stall.position.z).project(b.camera);
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + (v.x + 1) / 2 * rect.width;
    const cy = rect.top + (1 - v.y) / 2 * rect.height;
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: cx, clientY: cy, bubbles: true }));
    const ring = b.arena.shopSpots[me.team].ring;
    return JSON.stringify({ cx, cy, ring: ring.visible, cursor: canvas.style.cursor,
      tip: (document.getElementById('arena-shop-hover') || {}).textContent || '' });
  })()`));
  console.log('⑦ 悬停：', JSON.stringify(hover));
  ok(hover.ring === true && hover.cursor === 'pointer', '悬停商店：建筑高亮 + 手型光标');
  ok(/装备商店/.test(hover.tip), '悬停出现「装备商店」提示');

  // 左键点击开店
  const clickOpen = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const canvas = b.canvas;
    const stall = b.arena.shopSpots[me.team].stall;
    const V = b.camera.position.constructor;
    const v = new V(stall.position.x, 2.1, stall.position.z).project(b.camera);
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + (v.x + 1) / 2 * rect.width;
    const cy = rect.top + (1 - v.y) / 2 * rect.height;
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: cx, clientY: cy, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: cx, clientY: cy, bubbles: true }));
    b.update(0.016);
    return JSON.stringify({ open: b.shopOpen,
      shown: !document.getElementById('arena-shop').classList.contains('hidden'),
      hint: !!document.getElementById('arena-shop-hint') });
  })()`));
  console.log('⑦ 点击开店：', JSON.stringify(clickOpen));
  ok(clickOpen.open === true && clickOpen.shown === true, '左键点泉水商店 → 商店弹出');
  ok(clickOpen.hint === false, '旧的底部「点击开商店」提示已删除');

  // 离泉水太远点同一个位置 → 只提示，不开店
  const far = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const canvas = b.canvas;
    b.shopOpen = false; b.update(0.016);
    me.footPos.x = 0; me.footPos.z = 0;
    const stall = b.arena.shopSpots[me.team].stall;
    const V = b.camera.position.constructor;
    const v = new V(stall.position.x, 2.1, stall.position.z).project(b.camera);
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + (v.x + 1) / 2 * rect.width;
    const cy = rect.top + (1 - v.y) / 2 * rect.height;
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: cx, clientY: cy, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: cx, clientY: cy, bubbles: true }));
    b.update(0.016);
    const spot = b.arena.shopPoint(me.team);
    return JSON.stringify({ open: b.shopOpen, dist: +Math.hypot(me.footPos.x - spot.x, me.footPos.z - spot.z).toFixed(1) });
  })()`));
  console.log('⑦ 远距离点击：', JSON.stringify(far));
  ok(far.dist > 15 && far.open === false, '离泉水太远点商店不会打开');

  // ---------- ⑧ 商店结构 + 搜索/筛选/购买 ----------
  await ev(`(() => { const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.footPos.x = b.arena.shopPoint(me.team).x; me.footPos.z = b.arena.shopPoint(me.team).z;
    me.gold = 5000; b.shopOpen = true; b.update(0.016); return 1; })()`);
  await wait(200);
  const ui = JSON.parse(await ev(`(() => {
    const root = document.getElementById('arena-shop');
    return JSON.stringify({
      tabs: [...root.querySelectorAll('[data-tab]')].map(b => b.textContent),
      search: !!root.querySelector('[data-as-search]'),
      filters: root.querySelectorAll('.as-filter').length,
      rail: root.querySelectorAll('.as-rail-btn').length,
      groups: [...root.querySelectorAll('.as-group-h')].map(h => h.firstChild.textContent),
      items: root.querySelectorAll('[data-item]').length,
      side: !!root.querySelector('.as-side'),
      foot: !!root.querySelector('.as-foot'),
    });
  })()`));
  console.log('⑧ 结构：', JSON.stringify(ui));
  ok(ui.tabs.join('/') === '装备/推荐装备/物品套装', '顶部三页签与截图一致', ui.tabs);
  ok(ui.search && ui.filters >= 8, '搜索框 + 属性筛选行');
  ok(ui.rail >= 7 && ui.groups.length === 3 && ui.items === 45, '左分类栏 + 三个分组 + 45 件装备', { groups: ui.groups });

  // 搜索
  const search = JSON.parse(await ev(`(() => {
    const root = document.getElementById('arena-shop');
    const inp = root.querySelector('[data-as-search]');
    inp.value = '长剑'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    const n1 = root.querySelectorAll('[data-item]').length;
    const id1 = [...root.querySelectorAll('[data-item]')].map(e => e.dataset.item);
    inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));
    return JSON.stringify({ n1, id1, n2: root.querySelectorAll('[data-item]').length });
  })()`));
  console.log('⑧ 搜索：', JSON.stringify(search));
  ok(search.n1 === 1 && search.id1[0] === 'longSword' && search.n2 === 45, '搜索「长剑」只剩 1 件，清空恢复 45 件');

  // 筛选：生命
  const filt = JSON.parse(await ev(`(() => {
    const root = document.getElementById('arena-shop');
    root.querySelector('[data-filter="hp"]')?.click();
    const ids = [...root.querySelectorAll('[data-item]')].map(e => e.dataset.item);
    root.querySelector('[data-filter="reset"]')?.click();
    return JSON.stringify({ n: ids.length, ids });
  })()`));
  console.log('⑧ 筛选生命：', JSON.stringify(filt));
  ok(filt.n === 13 && filt.ids.includes('rubyCrystal') && !filt.ids.includes('longSword'), '生命筛选只留 13 件生命装', { n: filt.n });

  // 双击购买
  const dbl = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const root = document.getElementById('arena-shop');
    const g0 = me.gold;
    const el = root.querySelector('[data-item="longSword"]');
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return JSON.stringify({ g0, g1: me.gold, items: (me.items || []).slice() });
  })()`));
  console.log('⑧ 双击购买：', JSON.stringify(dbl));
  ok(dbl.g1 === dbl.g0 - 350 && dbl.items.length >= 1, '双击装备直接购买并扣金');

  // 单击选中 → 右侧详情 → 购买
  const detail = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const root = document.getElementById('arena-shop');
    root.querySelector('[data-item="rubyCrystal"]')?.click();
    const name = root.querySelector('.as-d-name')?.textContent || '';
    const cost = root.querySelector('.as-d-cost')?.textContent || '';
    const buyBtn = root.querySelector('[data-shop-buy="rubyCrystal"]');
    const g0 = me.gold;
    buyBtn?.click();
    return JSON.stringify({ name, cost, hasBtn: !!buyBtn, g0, g1: me.gold, items: (me.items || []).slice() });
  })()`));
  console.log('⑧ 详情购买：', JSON.stringify(detail));
  ok(detail.name === '红水晶' && /400/.test(detail.cost), '单击选中后右侧出详情（名称/价格）');
  ok(detail.hasBtn && detail.g1 === detail.g0 - 400 && detail.items.includes('rubyCrystal'), '详情里点购买也能买到');

  // ---------- ⑨ M6：新属性 / 6 格上限 / 出售 / 主动装备 ----------
  const m6 = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const root = document.getElementById('arena-shop');
    // 详情选中态会占掉右侧列表，先切回页签让「物品套装/出售」显示
    root.querySelector('[data-tab="装备"]')?.click();
    me.gold = 60000;
    const buy = (id) => root.querySelector('[data-item="' + id + '"]')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    buy('chainVest'); buy('blastingWand'); buy('nullMagic'); buy('kindlegem');
    b.update(0.016);
    const n6 = me.items.length, g6 = me.gold;
    // 第 7 件必须被拒（不扣金、不占格）
    buy('thornmail'); buy('sunfire');
    b.update(0.016);
    return JSON.stringify({
      n6, g6, n7: me.items.length, g7: me.gold,
      armor: me.armor, ap: me.ap, mr: me.mr, haste: me.haste,
      sellBtn: !!root.querySelector('.as-sell[data-shop-sell="0"]'),
      fullHint: (document.getElementById('arena-shop').textContent || '').includes('6/6'),
    });
  })()`));
  console.log('⑨ 属性/上限：', JSON.stringify(m6));
  ok(m6.n6 === 6 && m6.armor === 35 && m6.ap === 40 && m6.mr === 15 && m6.haste === 10,
    '锁子甲/爆裂魔杖/抗魔斗篷/燃烧宝石 → 护甲35 法强40 魔抗15 急速10', m6);
  ok(m6.n7 === 6 && m6.g7 === m6.g6, '装备栏 6 格上限：第 7 件被拒绝且不扣金', { n7: m6.n7 });
  ok(m6.sellBtn && m6.fullHint, '右侧列出出售按钮并显示 6/6 满格');

  const sell = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const root = document.getElementById('arena-shop');
    const g0 = me.gold, id0 = me.items[0];
    root.querySelector('.as-sell[data-shop-sell="0"]')?.click();
    b.update(0.016);
    return JSON.stringify({ id0, g0, g1: me.gold, n: me.items.length });
  })()`));
  console.log('⑨ 出售：', JSON.stringify(sell));
  ok(sell.id0 === 'longSword' && sell.g1 === sell.g0 + 245 && sell.n === 5,
    '出售长剑返还 350×70%=245，装备栏 6→5', sell);

  const legend = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const root = document.getElementById('arena-shop');
    root.querySelector('[data-item="thornmail"]')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    b.update(0.016);
    return JSON.stringify({ n: me.items.length, armor: me.armor, grievous: !!me.grievous });
  })()`));
  console.log('⑨ 传说装：', JSON.stringify(legend));
  ok(legend.n === 6 && legend.armor === 105 && legend.grievous === true,
    '荆棘之甲：护甲 35+70=105，并开启重伤被动', legend);

  // 主动装备：5 键中娅沙漏（2s 凝滞无敌 + 75s CD） / 6 键救赎（8m 群疗 + 90s CD）
  const act = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const root = document.getElementById('arena-shop');
    for (let i = 0; i < 6; i++) {
      b.update(0.016);
      root.querySelector('.as-sell[data-shop-sell="0"]')?.click();
    }
    b.update(0.016);
    const empty = me.items.length;
    me.gold = 60000;
    const buy = (id) => root.querySelector('[data-item="' + id + '"]')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    buy('zhonya');
    b.update(0.016);
    return JSON.stringify({ empty, items: me.items.slice() });
  })()`));
  console.log('⑨ 清空/买主动：', JSON.stringify(act));
  ok(act.empty === 0 && act.items.includes('zhonya'), '可逐件出售清空装备栏，再买中娅沙漏', act);

  const stasis = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    b.shopOpen = false;
    const keys = window.__game.opts.input.keys;
    keys.add('5');
    b.update(0.016);
    const r = {
      t: +(me.stasisT || 0).toFixed(2), cd: Math.round(me.stasisCd || 0),
      inv: +(me.invuln || 0).toFixed(2),
    };
    keys.delete('5');
    b.update(0.016);
    return JSON.stringify(r);
  })()`));
  console.log('⑨ 中娅沙漏：', JSON.stringify(stasis));
  ok(stasis.t > 1.5 && stasis.cd === 75 && stasis.inv > 1.5,
    '5 键中娅沙漏：凝滞 2s + 无敌 + 75s CD', stasis);

  const redeem = JSON.parse(await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const root = document.getElementById('arena-shop');
    b.shopOpen = true; b.update(0.016);
    root.querySelector('[data-item="redemption"]')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    b.update(0.016);
    me.hp = Math.max(1, me.maxHp - 500);
    const hp0 = me.hp;
    b.shopOpen = false;
    const keys = window.__game.opts.input.keys;
    keys.add('6');
    b.update(0.016);
    const out = {
      items: me.items.slice(), cd: Math.round(me.redeemCd || 0),
      hp0: Math.round(hp0), hp1: Math.round(me.hp),
    };
    keys.delete('6');
    b.update(0.016);
    return JSON.stringify(out);
  })()`));
  console.log('⑨ 救赎：', JSON.stringify(redeem));
  ok(redeem.items.includes('redemption') && redeem.cd === 90 && redeem.hp1 > redeem.hp0,
    '6 键救赎：自身回血 + 90s CD', redeem);

  ok(errors.length === 0, '无运行时异常：' + errors.join(' | '));
  console.log('arena shop/skill probe PASS');
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
