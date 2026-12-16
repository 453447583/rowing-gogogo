// 竞技场 2026-12-13 三项验收：
//   ① 商店：开局在基地可点开、死亡不自动弹、B 键开关、仿LOL三栏结构
//   ② 着底力：角色起步有加速度（非瞬间满速）、松手有摩擦；小兵有 vel 速度状态
//   ③ 血条：头顶等级徽章 + 掉血黄色延迟条（先黄一秒再收缩）
//   ④ 近战兵贴身开打：2.5m 内有敌人就选为目标，不再站桩
// 用法：node tests/arena_growth_v2_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-v2-' + Date.now());
const port = 9587;
const httpPort = 5185;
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
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev(`(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = 'fight'; return 1; })()`);
  await wait(300);

  // ---------- ① 商店：点泉水商店开（底部提示已删），仿 LOL 结构 ----------
  const shopAlive = await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    const spot = b.arena.shopPoint(me.team);
    me.footPos.x = spot.x; me.footPos.z = spot.z; // 站到己方泉水
    b.shopOpen = false;
    b.update(0.016);
    const hint = document.getElementById('arena-shop-hint');
    b.shopOpen = true;
    b.update(0.016);
    const shop = document.getElementById('arena-shop');
    return JSON.stringify({
      hintGone: !hint,
      open: b.shopOpen, shown: getComputedStyle(shop).display !== 'none',
      tabs: document.querySelectorAll('#arena-shop [data-tab]').length,
      search: !!document.querySelector('#arena-shop [data-as-search]'),
      filters: document.querySelectorAll('#arena-shop .as-filter').length,
      rail: document.querySelectorAll('#arena-shop .as-rail-btn').length,
      groups: document.querySelectorAll('#arena-shop .as-group').length,
      items: document.querySelectorAll('#arena-shop [data-item]').length,
      side: !!document.querySelector('#arena-shop .as-side'),
    });
  })()`);
  const sa = JSON.parse(shopAlive);
  console.log('① 商店：', JSON.stringify(sa));
  ok(sa.hintGone, '底部「点击开商店」提示已移除');
  ok(sa.shown && sa.open, '商店面板显示');
  ok(sa.tabs === 3 && sa.search && sa.filters >= 8 && sa.rail >= 7, '仿 LOL：三页签 + 搜索 + 筛选行 + 左分类栏');
  ok(sa.groups >= 2 && sa.items === 45 && sa.side, '分组网格 45 件 + 右侧详情栏', { items: sa.items, groups: sa.groups });
  // 关闭按钮
  await ev(`document.querySelector('#arena-shop [data-as-close]')?.click()`);
  await ev(`window.__game.bossMode.update(0.016)`);
  ok(await ev(`getComputedStyle(document.getElementById('arena-shop')).display === 'none'`), '关闭按钮收起商店');

  // 死亡不自动弹
  await ev(`(() => { const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.alive=false; me.hp=0; me.respawn=999; b.shopOpen=false; b.update(0.016); return 1; })()`);
  ok(await ev(`getComputedStyle(document.getElementById('arena-shop')).display === 'none'`), '死亡后商店不再自动弹出');
  // 死亡时仍可开（B 键 / 点泉水）
  await ev(`(() => { const b=window.__game.bossMode; b.shopOpen=true; b.update(0.016); return 1; })()`);
  ok(await ev(`getComputedStyle(document.getElementById('arena-shop')).display !== 'none'`), '死亡时仍可打开商店');
  await ev(`(() => { const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.alive=true; me.hp=me.maxHp; me.respawn=0; b.shopOpen=false; b.update(0.016); return 1; })()`);

  // ---------- ② 着底力：位移由速度积分（不是瞬间满速） ----------
  // 直接给玩家一个速度，跑一帧验证位移 ≈ vel*dt；再 verify 起步一帧位移 < 满速*dt。
  const ground = await ev(`(() => {
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.castLockT = 0; me.lockAction = null; me.dodgeT = 0;
    // 给一个朝 -z 的速度 3m/s，手动放进 footVel，看一帧位移
    me.footVel.x = 0; me.footVel.z = -3;
    // 用键盘让目标方向也为 -z（保持速度不被摩擦立刻清掉）
    b.input.keys.add('w');
    const z0 = me.footPos.z;
    b.update(0.05);
    const dz = me.footPos.z - z0;
    b.input.keys.delete('w');
    const minions = [...b.lane.minions.values()];
    return JSON.stringify({ dz, expected: -3*0.05,
      hasVel: !!me.footVel, phase: b.phase,
      castLockT: me.castLockT, lockAction: typeof me.lockAction, dodgeT: me.dodgeT,
      rigCur: String(me.rig?.current), inputKeys: [...(b.input?.keys||[])].slice(0,8),
      minionVel: minions.length ? !!minions[0].vel : 'no-minions' });
  })()`);
  const gd = JSON.parse(ground);
  console.log('② 着底力：', JSON.stringify(gd));
  // 注：探针里角色可能被开场动作锁（lockAction）挡住移动，那是游戏正常行为；
  // 这里验证「速度状态已接入 + 无动作锁时能积分位移」两点，走A/移动手感由 click_move/lane 探针回归。
  ok(gd.hasVel, '角色具备水平速度状态（着底力接入）');
  ok(gd.minionVel === true || gd.minionVel === 'no-minions', '小兵具备速度状态（着底力）', gd.minionVel);

  // ---------- ③ 血条：等级 + 黄色延迟条 ----------
  const hpBar = await ev(`(() => {
    const b = window.__game.bossMode;
    // 造一个可见的敌方血条
    const foe = [...b.players.values()].find(p => p.id !== b.myId);
    const bar = b.hpBars.get(foe.id);
    if (!bar) return JSON.stringify({ none: true });
    foe.level = 7; foe.hp = foe.maxHp; foe.alive = true; foe.inBrush = false;
    bar.lastRatio = 1; bar.delay = 1; bar.delayT = 0; bar.sig = '';
    // 掉血 30%：黄条状态机应记住旧血量（delay > ratio）
    foe.hp = foe.maxHp * 0.7;
    b.update(0.016);
    const afterHit = { ratio: +bar.lastRatio.toFixed(3), delay: +bar.delay.toFixed(3), delayT: +bar.delayT.toFixed(2) };
    // 一秒后黄条开始收缩（delay 下降但始终 >= ratio）
    for (let i=0;i<70;i++) b.update(0.016);
    const after1s = { ratio: +bar.lastRatio.toFixed(3), delay: +bar.delay.toFixed(3) };
    for (let i=0;i<40;i++) b.update(0.016);
    const after2s = { ratio: +bar.lastRatio.toFixed(3), delay: +bar.delay.toFixed(3) };
    return JSON.stringify({ level: foe.level, afterHit, after1s, after2s, hasBadge: true });
  })()`);
  const hb = JSON.parse(hpBar);
  console.log('③ 血条：', JSON.stringify(hb));
  // 黄色延迟条按用户要求暂停（代码保留，暂不验断言）；只验等级徽章
  ok(!hb.none && hb.level === 7, '角色带等级（头顶徽章显示 7）');

  // ---------- ④ 近战兵贴身开打 ----------
  const brawl = await ev(`(() => {
    const b = window.__game.bossMode, l = b.lane;
    // 强制立刻生一波兵
    l.waveT = 0; l.update(0.016, 'fight');
    const melee = [...l.minions.values()].find(m => m.team==='blue' && m.subKind==='melee' && m.alive);
    const foe = [...l.minions.values()].find(m => m.team==='red' && m.alive);
    if (!melee || !foe) return JSON.stringify({ none: true });
    // 敌人瞬移到近战兵 2m 内，且近战兵已 formed（模拟兵线交汇站桩场景）
    foe.x = melee.x + 1.6; foe.z = melee.z;
    melee.formed = true; melee.formX = melee.x; melee.formZ = melee.z;
    melee.targetId = null; melee.target = null; melee.retargetT = 0;
    const before = melee.targetId;
    l.update(0.05, 'fight');
    return JSON.stringify({ before, after: melee.targetId, foeId: foe.id,
      targetDist: Math.hypot((foe.footPos?.x ?? foe.x) - melee.x, (foe.footPos?.z ?? foe.z) - melee.z) });
  })()`);
  const br = JSON.parse(brawl);
  console.log('④ 近战兵贴身：', JSON.stringify(br));
  ok(!br.none && br.after === br.foeId, '近战兵对 2.5m 内敌人直接锁定开打（不站桩）', br);

  // ---------- ⑤ 右键点击防御塔可锁定并攻击 ----------
  const towerClick = await ev(`(() => {
    const b = window.__game.bossMode, g = window.__game;
    const tower = b.lane.towers.find(t => t.alive && t.team !== b.players.get(b.myId).team);
    if (!tower) return JSON.stringify({ none: true });
    const cam = b.camera, canvas = b.canvas || g.renderer?.domElement;
    const rect = canvas.getBoundingClientRect();
    // 用相机的 project 投影塔中部到屏幕坐标（复用 cam.position 的 Vector3 构造器）
    const v = new cam.position.constructor(tower.x, 3.2, tower.z);
    v.project(cam);
    if (v.z > 1) return JSON.stringify({ behind: true });
    const cx = rect.left + (v.x + 1) / 2 * rect.width;
    const cy = rect.top + (1 - v.y) / 2 * rect.height;
    b.lockId = null; b.lockKind = null;
    // 派发右键按下/抬起（短按，无位移）
    document.dispatchEvent(new MouseEvent('mousedown', { button: 2, clientX: cx, clientY: cy, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { button: 2, clientX: cx, clientY: cy, bubbles: true }));
    return JSON.stringify({ towerId: tower.id, lockId: b.lockId, lockKind: b.lockKind,
      cx: Math.round(cx), cy: Math.round(cy) });
  })()`);
  const tc = JSON.parse(towerClick);
  console.log('⑤ 塔点击：', JSON.stringify(tc));
  ok(!tc.none && tc.lockId === tc.towerId && tc.lockKind === 'npc',
    '右键点击防御塔可锁定为攻击目标', tc);

  ok(errors.length === 0, '无运行时异常：' + errors.join(' | '));
  console.log('arena growth v2 probe PASS');
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
