// 天梯出界落水演出：纯逻辑单测（无浏览器）
//   node tests/sky_tower_fall.test.mjs
// 覆盖：层数越高掉得越久 / 房主与客机同一 payload 逐帧位姿完全一致 /
//       两端各自预测、f 不同时以房主 payload 对齐且不回弹 / End 是唯一回场信号 /
//       异常落点夹紧 / 重复 Start 幂等。
import { SKY_TOWER, layerY } from '../src/data/skyTowerRun.js';
import { SkyTowerFall } from '../src/game/SkyTowerFall.js';
import { arenaStandWall } from '../src/game/ArenaStadium.js';

let fails = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { fails++; console.log('  ✗ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
};
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

function boat() {
  return {
    pos: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    prevPos: { copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; } },
    vel: { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } },
    heading: 0, collisionRoll: 0, airborne: false,
    diveTargetY: null, diveVel: 0, vy: 0, speed: 12,
    towerFall: null, lastPoseT: 0, poses: 0,
    remoteSnaps: [], remotePlayT: null, remoteInterval: null, skyLayer: 0,
    refreshPose() { this.poses++; },
  };
}

function rig(id, isHost, wall = null) {
  const b = boat();
  const p = { id, layer: 3, alive: true, invuln: 0, overheat: 5, dashTimes: [1, 2] };
  const sent = [];
  const splashes = [];
  const fxlog = [];
  const f = new SkyTowerFall({
    boats: new Map([[id, b]]), players: new Map([[id, p]]),
    isHost, solo: false, myId: 'me', wall,
    fx: { play: (...a) => fxlog.push(a) },
    netSend: (m) => sent.push(m),
    onSplash: (sid, layer) => splashes.push([sid, layer]),
  });
  return { b, p, f, sent, splashes, fxlog };
}

function spec(layer = 3, f = 'fall-1') {
  return {
    id: 'p1', f, layer,
    x: 50, y: layerY(layer) + 0.4, z: 12,
    vx: 8, vz: -6, h: 1.1,
    safe: { x: 30, z: 8, h: 0.9 },
    duration: SkyTowerFall.duration(layer),
  };
}

const DT = 1 / 60;

console.log('[1] 时长按层递增并封顶');
{
  const ds = Array.from({ length: 10 }, (_, i) => SkyTowerFall.duration(i));
  ok(ds.every((d, i) => i === 0 || d > ds[i - 1] || d === SKY_TOWER.FALL.TIME_MAX),
    '逐层不递减', ds.map((d) => +d.toFixed(2)));
  ok(ds[9] > ds[0], '第 10 层明显长于第 1 层', { first: ds[0], last: ds[9] });
  ok(ds.every((d) => d >= SKY_TOWER.FALL.TIME_BASE && d <= SKY_TOWER.FALL.TIME_MAX),
    '全部落在配置区间内');
}

console.log('[2] 房主 / 客机同一 payload 逐帧位姿一致');
{
  const h = rig('p1', true);
  const c = rig('p1', false);
  h.f.start(spec(), false);
  c.f.applyStart(spec());
  let maxDiff = 0;
  let minY = Infinity;
  for (let i = 0; i < 240; i++) {
    h.f.update(DT, i * DT);
    c.f.update(DT, i * DT);
    minY = Math.min(minY, h.b.pos.y);
    maxDiff = Math.max(maxDiff,
      Math.abs(h.b.pos.x - c.b.pos.x), Math.abs(h.b.pos.y - c.b.pos.y),
      Math.abs(h.b.pos.z - c.b.pos.z), Math.abs(h.b.vy - c.b.vy),
      Math.abs(h.b.collisionRoll - c.b.collisionRoll));
  }
  ok(maxDiff < 1e-9, '240 帧 x/y/z/vy/侧倾零差异', { maxDiff });
  ok(minY <= SKY_TOWER.WATER_Y + 1e-6, '中途落到水面', { minY });
  ok(h.b.poses === c.b.poses, '两端外观刷新次数一致', { h: h.b.poses, c: c.b.poses });
}

console.log('[3] 两端各自预测、f 不同时以房主 payload 对齐（不回弹/不双状态）');
{
  const c = rig('p1', false);
  const own = spec(3, 'guest-f');
  c.f.start(own, true);
  for (let i = 0; i < 30; i++) c.f.update(DT, i * DT);
  const tBefore = c.f.states.get('p1').t;
  const yBefore = c.b.pos.y;
  const hostSpec = { ...spec(3, 'host-f'), x: 51, z: 13 };
  c.f.applyStart(hostSpec);
  const st = c.f.states.get('p1');
  ok(c.f.states.size === 1, '仍然只有一条状态');
  ok(st.f === 'host-f' && st.confirmed && !st.predicted, '以房主 f 为准且已确认');
  ok(near(st.t, tBefore, 1e-9), '保留已播相位（没有从 0 重播）', { tBefore, t: st.t });
  ok(c.b.pos.y < yBefore + 2, '没有弹回平台高度', { yBefore, y: c.b.pos.y });
  ok(near(st.from.x, 51), '起点换成房主 payload', { x: st.from.x });
}

console.log('[4] 回场只认房主 End，落点与安全点一致');
{
  const h = rig('p1', true);
  const c = rig('p1', false);
  const s = spec();
  h.f.start(s, false);
  c.f.start({ ...s, f: 'other-f' }, true);
  // 房主跑到自己计时结束并广播 End；客机同一时刻还没收到，仍在预测状态
  for (let i = 0; i < 180; i++) { h.f.update(DT, i * DT); if (i < 60) c.f.update(DT, i * DT); }
  ok(h.sent.some((m) => m.t === 'towerFallEnd'), '房主计时结束广播了 End');
  ok(c.b.towerFall != null, '客机预测未收到 End 前不自行回场');
  const end = { id: 'p1', f: s.f, layer: s.layer, x: s.safe.x, z: s.safe.z, y: layerY(s.layer) + 0.4, h: s.safe.h };
  h.f.applyEnd(end);
  c.f.applyEnd(end);
  for (const r of [h, c]) {
    ok(r.b.towerFall === null, 'End 后落水状态清空');
    ok(near(r.b.pos.x, s.safe.x) && near(r.b.pos.z, s.safe.z), '回到房主下发的安全点',
      { x: r.b.pos.x, z: r.b.pos.z });
    ok(near(r.b.pos.y, layerY(s.layer) + 0.4), '高度回到本层甲板');
    ok(r.p.invuln >= SKY_TOWER.FALL.INVULN, '回场无敌时间和旧重置一致');
    ok(r.p.overheat === 0 && r.p.dashTimes.length === 0, '过热/冲刺记录与旧重置一致');
  }
  ok(!c.sent.some((m) => m.t === 'towerFallEnd'), '客机不广播 End');
}

console.log('[5] 没收到 Start 也能按 End 落位 + 异常落点夹紧');
{
  const c = rig('p1', false);
  c.f.applyEnd({ id: 'p1', f: 'x', layer: 2, x: 999, z: 999, h: 0 });
  const maxR = SKY_TOWER.LAYER_R[2] * 0.9;
  ok(Math.hypot(c.b.pos.x, c.b.pos.z) <= maxR + 1e-6, '越界落点被夹回台内',
    { d: Math.hypot(c.b.pos.x, c.b.pos.z), maxR });
}

console.log('[6] 同一 f 重复 Start 幂等');
{
  const c = rig('p1', false);
  const s = spec();
  c.f.applyStart(s);
  const first = c.f.states.get('p1');
  c.f.applyStart(s);
  ok(c.f.states.size === 1 && c.f.states.get('p1') === first, '不会产生第二条动画');
  ok(c.b.poses === 1, '外观没有重复刷新', { poses: c.b.poses });
}

console.log('[7] 水平飞行距离随速度变化（慢近快远）');
{
  const distanceFor = (vx) => {
    const r = rig('p1', true);
    const s = spec(9, `v${vx}`);
    s.vx = vx; s.vz = 0;
    s.safe = { x: 0, z: 0, h: 0 };
    r.f.start(s, false);
    let far = 0;
    for (let i = 0; i < 260 && r.f.has('p1'); i++) {
      r.f.update(DT, i * DT);
      // 只在坠落演出里量；结束后会瞬间回到安全点，不计入飞行距离
      if (r.f.has('p1')) far = Math.max(far, Math.hypot(r.b.pos.x - s.x, r.b.pos.z - s.z));
    }
    return far;
  };
  const slow = distanceFor(5);
  const fast = distanceFor(30);
  ok(slow > 5 && slow < 25, '慢速出界就近落水', { slow: +slow.toFixed(1) });
  ok(fast > 60, '高速出界明显飞离天梯', { fast: +fast.toFixed(1) });
  ok(fast > slow * 3, '距离跟速度成正比（旧版 16m 硬上限会挂）', { slow, fast });
}

console.log('[8] 入水扣分回调：每次坠落只触发一次，相位对齐不重复');
{
  const host = rig('p1', true);
  host.f.start(spec(4), false);
  for (let i = 0; i < 240; i++) host.f.update(DT, i * DT);
  ok(host.splashes.length === 1, '房主每次坠落只回调一次扣分', host.splashes);
  ok(host.splashes[0][1] === 4, '回调带回正确层号', host.splashes);

  const guest = rig('p1', false);
  guest.f.start(spec(4, 'guest-f'), true);
  for (let i = 0; i < 30; i++) guest.f.update(DT, i * DT);
  guest.f.applyStart(spec(4, 'host-f'));
  for (let i = 30; i < 240; i++) guest.f.update(DT, i * DT);
  ok(guest.splashes.length === 1, '预测→房主对齐后仍只回调一次', guest.splashes);
}

console.log('[9] 看台内壁回弹：只在真实高度/足够速度时触发，法线反射保速 70%');
{
  const wall = arenaStandWall(88);
  ok(wall.n === 16 && wall.innerR > 88 && wall.topY > 10,
    '碰撞几何与看台视觉共用同一份常量', wall);
  const a = Math.PI / wall.n;               // 第 0 面的外法线方向
  const nx = Math.cos(a), nz = Math.sin(a);
  const mk = (layer, speed, f) => ({
    id: 'p1', f, layer,
    x: nx * (wall.innerR - 4), z: nz * (wall.innerR - 4), y: layerY(layer) + 0.4,
    vx: nx * speed, vz: nz * speed, h: a,
    safe: { x: 0, z: 0, h: 0 },
    duration: SkyTowerFall.duration(layer),
  });

  const low = rig('p1', true, wall);
  const s = mk(0, 30, 'bounce-low');
  low.f.start(s, false);
  const ev = low.f.states.get('p1').bounces;
  ok(ev.length >= 1, '低层高速撞到看台内壁', { events: ev.length });
  if (ev.length) {
    const dot = ev[0].dx * nx + ev[0].dz * nz;
    ok(dot < -0.9, '按面法线反射回场内', { dot });
    ok(near(ev[0].speed, 21, 1e-6), '回弹后保速 70%', { speed: ev[0].speed });
    ok(ev[0].y >= wall.bottomY && ev[0].y <= wall.topY, '命中点在看台真实高度内', { y: ev[0].y });
    ok(ev.length <= wall.maxBounces, '不超过最大回弹次数', { n: ev.length });
  }

  // 连续两帧之间不能横向瞬移
  if (ev.length) {
    const cont = rig('p1', true, wall);
    cont.f.start(s, false);
    let before = null, after = null;
    for (let i = 0; i < 160 && cont.f.has('p1'); i++) {
      cont.f.update(1 / 240, i / 240);
      const st = cont.f.states.get('p1');
      const t = st ? st.t : 99;
      if (st && t < ev[0].t && t > ev[0].t - 0.02) before = { x: cont.b.pos.x, z: cont.b.pos.z };
      if (!after && t >= ev[0].t) after = { x: cont.b.pos.x, z: cont.b.pos.z };
    }
    ok(before && after, '采到回弹前后两帧');
    if (before && after) {
      const jump = Math.hypot(before.x - after.x, before.z - after.z);
      ok(jump < 0.8, '撞墙那一帧没有横向瞬移', { jump: +jump.toFixed(3) });
    }
    ok(cont.fxlog.some((e) => e[0] === 'hit'), '撞墙有轻量反馈（不用 ring）');
  }

  const high = rig('p1', true, wall);
  high.f.start(mk(9, 30, 'bounce-high'), false);
  ok(high.f.states.get('p1').bounces.length === 0,
    '高层刚飞出时高度在看台顶之上，不撞空气墙');

  const slow = rig('p1', true, wall);
  slow.f.start(mk(0, 3, 'bounce-slow'), false);
  ok(slow.f.states.get('p1').bounces.length === 0, '慢速落点够不到看台，不回弹');

  // 高层从看台顶上方掠过：下落到顶棚高度时压在看台占地内 → 砸顶回弹，不再穿过座位
  const roofSpec = mk(9, 30, 'bounce-roof');
  roofSpec.x = nx * 28; roofSpec.z = nz * 28;
  const roofRig = rig('p1', true, wall);
  roofRig.f.start(roofSpec, false);
  const roof = roofRig.f.states.get('p1').roof;
  ok(!!roof, '高层砸到看台顶触发碰撞', { roof: !!roof });
  if (roof) {
    ok(near(roof.y, wall.topY, 1e-6), '命中点正好是看台顶高度');
    const dot = roof.dx * nx + roof.dz * nz;
    ok(dot < -0.9, '撞顶后水平方向也反射回场内', { dot });
    let minY = Infinity, outsideAfter = 0, endY = null;
    for (let i = 0; i < 300; i++) {
      roofRig.f.update(DT, i * DT);
      if (!roofRig.f.has('p1')) break;
      minY = Math.min(minY, roofRig.b.pos.y);
      const r = Math.hypot(roofRig.b.pos.x, roofRig.b.pos.z);
      if (roofRig.b.pos.y < wall.topY - 0.5 && r > wall.innerR) outsideAfter++;
      endY = roofRig.b.pos.y;
    }
    ok(outsideAfter === 0, '掉到看台高度以下时已经在场内，不穿座位', { outsideAfter });
    ok(minY <= SKY_TOWER.WATER_Y + 1e-6, '仍然落水', { minY });
    ok(endY === null || near(endY, SKY_TOWER.WATER_Y, 1e-6), '落水高度稳定', { endY });
  }

  const h = rig('p1', true, wall);
  const c = rig('p1', false, wall);
  const sync = mk(0, 30, 'bounce-sync');
  h.f.start(sync, false);
  c.f.applyStart(sync);
  let maxDiff = 0;
  for (let i = 0; i < 240; i++) {
    h.f.update(DT, i * DT); c.f.update(DT, i * DT);
    maxDiff = Math.max(maxDiff,
      Math.abs(h.b.pos.x - c.b.pos.x), Math.abs(h.b.pos.z - c.b.pos.z),
      Math.abs(h.b.collisionRoll - c.b.collisionRoll));
  }
  ok(maxDiff < 1e-9, '房主/客机回弹轨迹与侧倾逐帧一致', { maxDiff });
}

console.log(fails === 0 ? '\nALL PASS' : `\nFAILED: ${fails}`);
process.exit(fails === 0 ? 0 : 1);
