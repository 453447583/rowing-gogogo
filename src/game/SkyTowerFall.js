import { SKY_TOWER, layerY, layerRadius } from '../data/skyTowerRun.js';
import { SakuraActionFx } from './skyTowerSakuraVisuals.js';

const F = SKY_TOWER.FALL;
const WATER_Y = SKY_TOWER.WATER_Y;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
let FALL_SEQ = 0;

/** 水平飞行距离：速度驱动，只防异常速度；两端共用同一函数 */
function travelOf(from, duration) {
  const sp = Math.hypot(from.vx, from.vz);
  return Math.min(F.TRAVEL_MAX, sp * duration * (F.TRAVEL_SCALE ?? 1));
}

/**
 * 看台内壁回弹（纯函数，不依赖 three / DOM）。
 *
 * 看台是正 n 边形，每个面的外法线 = (cos a, sin a)，a=(i+0.5)*2π/n；
 * 内壁平面方程 N·p = innerR。只在船的高度落在看台真实区间 [bottomY, topY] 内
 * 且从内向外穿过该平面时反弹，避免"在 160m 高空撞空气墙"。
 * 反射后保速 70%，最多弹 maxBounces 次；房主/客机用同一 payload 必然得到同一串事件。
 */
export function computeStandBounces(spec, wall) {
  const events = [];
  if (!wall || !(wall.innerR > 0)) return events;
  const prepare = spec.prepare ?? F.PREPARE;
  const duration = spec.duration ?? SkyTowerFall.duration(spec.layer | 0);
  const endT = prepare + duration;
  const travel = travelOf(spec, duration);
  const sp = Math.hypot(spec.vx, spec.vz);
  if (sp < 0.01 || travel < 0.01) return events;

  let dx = sp > 0.01 ? spec.vx / sp : Math.sin(spec.h || 0);
  let dz = sp > 0.01 ? spec.vz / sp : Math.cos(spec.h || 0);
  let speed = travel / duration;
  let px = spec.x, pz = spec.z, t = prepare;
  const yAt = (tt) => {
    const u = clamp((tt - prepare) / Math.max(0.001, duration), 0, 1);
    return spec.y + (WATER_Y - spec.y) * u * u;
  };
  const n = Math.max(3, wall.n | 0);
  const restitution = clamp(wall.bounce ?? 0.7, 0.1, 0.95);
  const maxB = Math.max(0, wall.maxBounces | 0);
  const bottom = wall.bottomY ?? 0;
  const top = wall.topY ?? Infinity;

  // 高层从看台顶上方掠过时：下落到顶棚高度时若水平已经压在看台占地里，
  // 视为砸到看台顶（而不是穿进座位）。竖直小回弹 + 水平朝场内反射，
  // 剩余时间用定加速度收口，保证仍然准点落水、两端落点一致。
  if (spec.y > top && Number.isFinite(top)) {
    const uTop2 = (spec.y - top) / Math.max(0.001, spec.y - WATER_Y);
    const uTop = Math.sqrt(clamp(uTop2, 0, 1));
    const tt = prepare + duration * uTop;
    if (tt > prepare && tt < endT) {
      const rx = spec.x + dx * travel * uTop;
      const rz = spec.z + dz * travel * uTop;
      const rr = Math.hypot(rx, rz);
      if (rr >= wall.innerR && rr <= wall.innerR + (wall.depth || 0)) {
        const nx = rx / rr, nz = rz / rr;
        const dot = dx * nx + dz * nz;
        const ox = dx, oz = dz;
        dx -= 2 * dot * nx; dz -= 2 * dot * nz;
        const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
        const vDown = (spec.y - WATER_Y) * 2 * uTop / duration;
        const vy0 = vDown * clamp(wall.roofBounce ?? 0.3, 0.05, 0.6);
        const R = Math.max(0.05, endT - tt);
        const g = 2 * (WATER_Y - top - vy0 * R) / (R * R);
        // 穿透修正：命中时船已经压在看台占地里，直接把它放到内壁内侧，
        // 否则下坠的那 0.05s 里会从座位中间穿过去（物理引擎的 penetration resolve）。
        px = nx * (wall.innerR - 0.5);
        pz = nz * (wall.innerR - 0.5);
        events.push({
          t: tt, x: px, z: pz, y: top,
          hitX: rx, hitZ: rz,
          dx, dz, speed: speed * restitution,
          turn: Math.sign(ox * dz - oz * dx) || 1,
          roof: true, vy0, g,
        });
        t = tt; speed *= restitution;
      }
    }
  }

  for (let k = 0; k < maxB; k++) {
    let hit = null;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      const nx = Math.cos(a), nz = Math.sin(a);
      const toward = dx * nx + dz * nz;
      if (toward <= 1e-6) continue;
      const gap = wall.innerR - (nx * px + nz * pz);
      if (gap < -0.02) continue;           // 已在这个面外，不重复弹
      const tt = t + gap / (speed * toward);
      if (!(tt > t + 1e-4 && tt <= endT)) continue;
      const y = yAt(tt);
      if (y < bottom || y > top) continue; // 高空飞过看台顶不算撞
      if (!hit || tt < hit.t) hit = { t: tt, nx, nz, y };
    }
    if (!hit) break;

    px += dx * speed * (hit.t - t);
    pz += dz * speed * (hit.t - t);
    const dot = dx * hit.nx + dz * hit.nz;
    const ox = dx, oz = dz;
    dx -= 2 * dot * hit.nx;
    dz -= 2 * dot * hit.nz;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    events.push({
      t: hit.t, x: px, z: pz, y: hit.y,
      dx, dz, speed: speed * restitution,
      // 转向符号给船体侧倾用：顺着反射方向歪一下，看起来像擦着看台弹开
      turn: Math.sign(ox * dz - oz * dx) || 1,
    });
    speed *= restitution;
    t = hit.t;
  }
  return events;
}

/**
 * 天梯出界落水演出（视觉版）。
 *
 * 硬规则：
 *  - 不改层、不淘汰；回场位置是"掉落前的安全点"，不是台边。
 *  - 2026-11-30 起加入数值：入水那一刻回调 onSplash 由房主扣分（客机不自己扣）。
 *  - 房主是唯一权威：本地先预测自己的坠落，房主补发 towerFallStart / towerFallEnd。
 *  - 客机自己的预测在收到房主 End 前不会自行回场，避免两端位置/时间分叉。
 *  - 两端用同一份 payload（起点、安全点、时长）跑同一个公式，动画完全一致。
 */
export class SkyTowerFall {
  constructor(opts = {}) {
    this.boats = opts.boats || new Map();
    this.players = opts.players || new Map();
    this.fx = opts.fx || null;
    this.actionFx = opts.scene ? new SakuraActionFx(opts.scene) : null;
    this.onToast = opts.onToast || (() => {});
    this.onRespawn = opts.onRespawn || (() => {});
    // 确认坠落计数：只在权威开始时触发一次（预测不计），供天梯结算的「掉落次数」使用
    this.onFallCount = opts.onFallCount || (() => {});
    // 入水回调：由 Mode 决定谁扣分（只有房主 / solo 会真的改分数）
    this.onSplash = opts.onSplash || (() => {});
    this.isHost = !!opts.isHost;
    this.solo = !!opts.solo;
    this.myId = opts.myId || null;
    this.netSend = opts.netSend || (() => {});
    // 竞技场看台内壁（由 ArenaStadium 的同一份几何算出；没有则退化为不回弹）
    this.wall = opts.wall || null;
    this.states = new Map();   // id → state
    this.lastCompleted = new Map();
    this.safe = new Map();     // id → [{ layer, x, z, h, t }]
    this.seq = 0;
    this.disposed = false;
  }

  static duration(layer) {
    return clamp(F.TIME_BASE + (layer | 0) * F.TIME_PER_LAYER, F.TIME_BASE, F.TIME_MAX);
  }

  static nextId(myId) {
    return `${myId}:fall:${Date.now().toString(36)}:${++FALL_SEQ}`;
  }

  /**
   * 回场点归一化：两端用同一个函数处理 payload，房主的合法点不会被改动，
   * 但异常/越界坐标不会把船甩到台外（客机预测点、丢包补发的兜底也走这里）。
   */
  static clampSafe(safe, layer) {
    const x = Number(safe?.x) || 0;
    const z = Number(safe?.z) || 0;
    const d = Math.hypot(x, z);
    const maxR = layerRadius(layer) * 0.9;
    const k = d > maxR && d > 0.001 ? maxR / d : 1;
    return {
      x: x * k, z: z * k,
      h: Number.isFinite(safe?.h) ? safe.h : 0,
      y: layerY(layer) + 0.4,
    };
  }

  has(id) { return this.states.has(id); }

  /** 取回场点（Mode 在出界那一帧调用，之后两端都用同一份 payload） */
  safePoint(id, layer) {
    const boat = this.boats.get(id);
    return boat ? this.#pickSafe(id, boat, layer) : { layer, x: 0, z: 0, h: 0 };
  }

  /** 每 0.1s 记一个"离台边有余量"的位置，坠落时从这里取回场点 */
  #noteSafe(id, boat, layer, elapsed) {
    if (!boat || boat.towerFall) return;
    const d = Math.hypot(boat.pos.x, boat.pos.z);
    if (d > layerRadius(layer) - F.SAFE_MARGIN) return;
    let list = this.safe.get(id);
    if (!list) { list = []; this.safe.set(id, list); }
    const last = list[list.length - 1];
    if (last && elapsed - last.t < F.SAFE_SAMPLE) return;
    list.push({ layer, x: boat.pos.x, z: boat.pos.z, h: boat.heading, t: elapsed });
    while (list.length > 2 && elapsed - list[0].t > F.SAFE_WINDOW) list.shift();
  }

  #pickSafe(id, boat, layer) {
    const list = this.safe.get(id) || [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].layer === layer) return { ...list[i] };
    }
    // 没采到（刚上楼/刚出生）：退回台内 85%，和旧 #resetOnLayer 同一口径
    const d = Math.hypot(boat.pos.x, boat.pos.z) || 1;
    const rad = layerRadius(layer) * 0.85;
    return {
      layer, x: (boat.pos.x / d) * rad, z: (boat.pos.z / d) * rad, h: boat.heading,
    };
  }

  /** 生成一条坠落状态；predicted=true 表示是本端即时预测，还没收到房主确认 */
  start(spec, predicted = false) {
    if (!spec?.id) return null;
    const boat = this.boats.get(spec.id);
    if (!boat) return null;
    const old = this.states.get(spec.id);
    if (old && old.f === spec.f) {
      if (!predicted) old.confirmed = true;
      return old;
    }
    if (old) return old; // 同一次坠落只播一遍；房主 End 会统一纠偏

    const layer = spec.layer | 0;
    const duration = Number.isFinite(spec.duration)
      ? clamp(spec.duration, F.TIME_BASE, F.TIME_MAX)
      : SkyTowerFall.duration(layer);
    const safe = spec.safe || this.#pickSafe(spec.id, boat, layer);
    // 权威坠落只记一次：房主本地发现 / 房主确认客机补报 / 客机收到房主 Start。
    // 客机本地预测（predicted=true）不记，避免同一掉落被两端重复累计。
    if (!predicted) this.onFallCount(spec.id, layer);
    const state = {
      id: spec.id, f: spec.f || SkyTowerFall.nextId(spec.id), layer,
      prepare: F.PREPARE, duration, splash: F.SPLASH, fade: F.FADE,
      // 客机收到房主权威 Start 时可能已经本地预测播到一半：带着原相位切换 payload，
      // 不能从 0 重播（会看到船"弹回去"），也不能留两条状态。
      t: Math.max(0, Number(spec.t) || 0),
      predicted: !!predicted, confirmed: !predicted,
      from: {
        x: Number(spec.x) || boat.pos.x,
        y: Number(spec.y) || boat.pos.y,
        z: Number(spec.z) || boat.pos.z,
        vx: Number(spec.vx) || 0, vz: Number(spec.vz) || 0,
        h: Number.isFinite(spec.h) ? spec.h : boat.heading,
      },
      safe: SkyTowerFall.clampSafe(safe, layer),
      splashed: false,
    };
    // 回弹事件在坠落开始时一次算完，之后每帧只按 t 取段；
    // 两端 payload / 看台几何完全相同，事件串天然一致，不需要额外网络消息。
    state.bounces = computeStandBounces({
      x: state.from.x, y: state.from.y, z: state.from.z,
      vx: state.from.vx, vz: state.from.vz, h: state.from.h,
      prepare: state.prepare, duration: state.duration,
    }, this.wall);
    state.bounceFx = 0;
    state.roof = state.bounces.find((e) => e.roof) || null;
    this.states.set(state.id, state);
    if (state.t < .1 && Math.hypot(state.from.vx, state.from.vz) >= 14) {
      const { x, y, z, vx, vz } = state.from;
      this.actionFx?.wind(x, y + .52, z, vx, vz);
    }
    boat.towerFall = state;
    boat.airborne = true;
    boat.liftRide = null;
    boat.diveTargetY = null;
    boat.diveVel = 0;
    boat.vy = 0;
    boat.vel.set(0, 0);
    boat.speed = 0;
    // 带着相位切换 payload 时（applyStart）必须从当前 t 摆姿态，
    // 否则会从甲板高度重播一次，看起来像船"弹回去"。
    this.#pose(state, state.t);
    return state;
  }

  /**
   * 客机收到房主的权威 Start。
   * 两端可能各自独立检测到出界（f 不同）。这里以房主 payload 为准，
   * 但保留本端已播到的相位：不回弹、不重播、不产生第二条状态。
   */
  applyStart(spec) {
    if (!spec?.id) return;
    if (spec.f && this.lastCompleted.get(spec.id) === spec.f) return;
    const cur = this.states.get(spec.id);
    if (cur && cur.f === spec.f) {
      cur.confirmed = true;
      cur.predicted = false;
      return;
    }
    if (cur) {
      const phase = cur.t;
      const splashed = cur.splashed;
      this.states.delete(cur.id);
      const next = this.start({ ...spec, t: phase }, false);
      if (next) next.splashed = splashed;
      return;
    }
    this.start(spec, false);
  }

  /** 房主的 End 是唯一回场信号；即便本端没收到 Start 也要照它落位 */
  applyEnd(spec) {
    if (!spec?.id) return;
    if (spec.f && this.lastCompleted.get(spec.id) === spec.f) return;
    const state = this.states.get(spec.id);
    if (state?.confirmed && spec.f && state.f !== spec.f) return;
    if (spec.f) this.lastCompleted.set(spec.id, spec.f);
    const safe = SkyTowerFall.clampSafe(spec, spec.layer | 0);
    if (state) this.#finish(state, safe, true);
    else this.#snapOnly(spec.id, spec.layer | 0, safe);
  }

  #pose(state, t) {
    const boat = this.boats.get(state.id);
    if (!boat) return;
    const from = state.from;
    const totalDown = state.prepare + state.duration;
    // 方向只算一次：下落段和"已经入水"段必须用同一个口径，
    // 否则船头朝向与速度方向相反时，落水那一帧会横向瞬移 30m。
    const sp = Math.hypot(from.vx, from.vz);
    // 水平飞行距离由出界瞬间的速度决定：慢速就近掉，高速直接飞出去。
    // 房主和客机都用同一份 from.vx/vz + duration，所以落点天然一致。
    const travelMax = travelOf(from, state.duration);
    const bounces = state.bounces || [];
    let px = from.x, pz = from.z;
    let dirX = sp > 0.01 ? from.vx / sp : Math.sin(from.h);
    let dirZ = sp > 0.01 ? from.vz / sp : Math.cos(from.h);
    let speed = travelMax / Math.max(0.001, state.duration);
    let t0 = state.prepare;
    // 命中一次就切到该段：从同一个命中点、按反射后的方向和 70% 速度继续。
    for (const e of bounces) {
      if (t < e.t) break;
      px = e.x; pz = e.z; t0 = e.t;
      dirX = e.dx; dirZ = e.dz; speed = e.speed;
    }
    let x = px, z = pz, y = from.y, roll = 0, vy = 0;

    if (t < state.prepare) {
      const u = t / Math.max(0.001, state.prepare);
      roll = u * 0.12;
    } else if (t < totalDown) {
      const u = clamp((t - state.prepare) / Math.max(0.001, state.duration), 0, 1);
      const e = u * u; // 越掉越快，但没有真实 168m 自由落体那么久
      const roof = state.roof;
      if (roof && t >= roof.t) {
        // 砸到看台顶之后：短促上弹，再用定加速度回到水面（剩余时长不变）
        const rt = t - roof.t;
        y = roof.y + roof.vy0 * rt + 0.5 * roof.g * rt * rt;
        vy = roof.vy0 + roof.g * rt;
      } else {
        y = from.y + (WATER_Y - from.y) * e;
        // 抛物线的一次导数：让船头随下坠自然俯冲（#applyPose 的 airborne 分支读 vy）。
        // 两端由同一公式算出来，俯角不会有差别。
        vy = (WATER_Y - from.y) * (2 * u) / Math.max(0.001, state.duration);
      }
      x = px + dirX * Math.max(0, t - t0) * speed;
      z = pz + dirZ * Math.max(0, t - t0) * speed;
      roll = Math.sin(u * Math.PI) * 0.26;
    } else {
      y = WATER_Y;
      if (state.roof) vy = state.roof.vy0 + state.roof.g * Math.max(0, totalDown - state.roof.t);
      x = px + dirX * Math.max(0, totalDown - t0) * speed;
      z = pz + dirZ * Math.max(0, totalDown - t0) * speed;
      roll = 0;
    }
    // 擦着看台弹开时船体顺着反射方向歪一下，0.35s 内回正
    for (const e of bounces) {
      if (t >= e.t && t < e.t + 0.35) {
        roll += e.turn * 0.18 * (1 - (t - e.t) / 0.35);
      }
    }

    boat.pos.set(x, y, z);
    boat.prevPos.copy(boat.pos);
    boat.heading = from.h;
    boat.collisionRoll = roll;
    boat.airborne = true;
    boat.diveTargetY = null;
    boat.diveVel = 0;
    boat.vy = vy;
    boat.vel.set(0, 0);
    boat.speed = 0;
    boat.refreshPose?.();
  }

  #splash(state) {
    if (state.splashed) return;
    state.splashed = true;
    // 水花打在实际落点（不是起跳点）：双方刚跑完同一公式，取当前位姿天然一致
    const b = this.boats.get(state.id);
    const x = b?.pos.x ?? state.from.x;
    const z = b?.pos.z ?? state.from.z;
    // 2026-11-30 用户反馈：入水那圈白色冲击环会整圈套住船、很碍眼。
    // 去掉 ring，只留 hit 做"啪"一下的入水反馈。
    this.fx?.play?.('hit', x, WATER_Y + 0.6, z, 1.2);
    // 每次坠落只到这里一次（state.splashed 去重），房主据此扣分并广播绝对值
    this.onSplash(state.id, state.layer);
  }

  #snapOnly(id, layer, safe) {
    const boat = this.boats.get(id);
    if (!boat) return;
    const y = safe.y || layerY(layer) + 0.4;
    boat.pos.set(safe.x, y, safe.z);
    boat.prevPos.copy(boat.pos);
    boat.heading = safe.h || 0;
    boat.vel.set(0, 0);
    boat.vy = 0;
    boat.speed = 0;
    boat.airborne = false;
    boat.diveTargetY = y;
    boat.diveVel = 0;
    boat.collisionRoll = 0;
    boat.towerFall = null;
    boat.remoteSnaps.length = 0;
    boat.remotePlayT = null;
    boat.remoteInterval = null;
    // 回场保护：落水途中发出的旧快照可能比 towerFallEnd 晚到，
    // 结束瞬间会把船从安全点又拉回水面落点。短时间内只接受靠近安全点的快照。
    boat.remoteFallGuard = {
      x: safe.x, z: safe.z,
      until: (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 1500,
    };
    boat.refreshPose?.();
  }

  #finish(state, safe, fromHost) {
    if (state.ended) return;
    state.ended = true;
    this.states.delete(state.id);
    this.#snapOnly(state.id, state.layer, safe);
    const boat = this.boats.get(state.id);
    if (boat) boat.skyLayer = state.layer;
    // 和旧 #resetOnLayer 完全同一组收尾，视觉版不改任何平衡数值
    const p = this.players.get(state.id);
    if (p) {
      p.layer = state.layer;
      p.invuln = Math.max(p.invuln || 0, F.INVULN);
      p.overheat = 0;
      if (Array.isArray(p.dashTimes)) p.dashTimes.length = 0;
    }
    if (state.id === this.myId) {
      this.onRespawn?.();
      this.onToast('💦 落水 · 已回到掉落前位置');
    }
    if (this.isHost && !this.solo && !fromHost) {
      this.netSend({
        t: 'towerFallEnd', id: state.id, f: state.f, layer: state.layer,
        x: safe.x, z: safe.z, y: safe.y, h: safe.h,
      });
    }
  }

  /** 房主权威开始：广播给所有端；solo 不需要 */
  announceStart(state) {
    if (!this.isHost || this.solo || !state) return;
    this.netSend({
      t: 'towerFallStart', id: state.id, f: state.f, layer: state.layer,
      x: state.from.x, z: state.from.z, y: state.from.y,
      vx: state.from.vx, vz: state.from.vz, h: state.from.h,
      safe: { x: state.safe.x, z: state.safe.z, h: state.safe.h },
      duration: state.duration,
    });
  }

  /** 本端预测开始：发给房主，复用同一套 payload */
  requestStart(state) {
    if (!state || this.isHost || this.solo) return;
    this.netSend({
      t: 'towerFallReq', id: state.id, f: state.f, layer: state.layer,
      x: state.from.x, z: state.from.z, y: state.from.y,
      vx: state.from.vx, vz: state.from.vz, h: state.from.h,
      safe: { x: state.safe.x, z: state.safe.z, h: state.safe.h },
      duration: state.duration,
    });
  }

  update(dt, elapsed = 0) {
    if (this.disposed) return;
    this.actionFx?.update(dt);
    for (const [id, boat] of this.boats) {
      if (!boat || boat.towerFall) continue;
      const p = this.players.get(id);
      if (!p || !p.alive) continue;
      this.#noteSafe(id, boat, p.layer | 0, elapsed);
    }
    for (const state of [...this.states.values()]) {
      state.t += dt;
      // 撞看台反馈：小 hit，不用 ring（用户明确嫌入水白圈碍眼）
      for (const e of state.bounces || []) {
        if (!e.fx && state.t >= e.t) {
          e.fx = true;
          this.fx?.play?.('hit', e.hitX ?? e.x, e.y + 0.2, e.hitZ ?? e.z, 0.85);
        }
      }
      if (state.t >= state.prepare + state.duration && !state.splashed) this.#splash(state);
      this.#pose(state, state.t);
      // 预测的自己：没有房主 End 前不自行回场，避免前后两端分叉
      if (state.predicted && !state.confirmed) {
        state.wait = (state.wait || 0) + dt;
        if (state.wait > 8) this.#finish(state, state.safe, false); // 断线兜底（线上 RTT 1s 也留足余量）
        continue;
      }
      const total = state.prepare + state.duration + state.splash + state.fade;
      if (state.t >= total) this.#finish(state, state.safe, false);
    }
  }

  clearAll() {
    this.actionFx?.clear();
    for (const state of [...this.states.values()]) this.#finish(state, state.safe, true);
    this.states.clear();
    this.safe.clear();
  }

  /**
   * 强制换层（超时强拉）时取消某人的落水演出。
   * 只清状态、不挪回旧层安全点：调用方紧接着会把船摆到新层。
   * 不取消的话，坠落动画播完仍会发 towerFallEnd，把刚被拉上楼的船又拽回旧层，
   * 两端楼层数就对不上了（用户反馈的强拉后层号错位）。
   */
  cancel(id) {
    const state = this.states.get(id);
    if (!state) return;
    state.ended = true;
    this.states.delete(id);
    const boat = this.boats.get(id);
    if (boat) {
      boat.towerFall = null;
      // 强拉后紧接着会被摆到新层甲板：必须退出坠落/腾空姿态，
      // 否则 Boat 仍按 airborne 走重力段，会从新层甲板再掉一次。
      boat.airborne = false;
      boat.vy = 0;
      boat.diveVel = 0;
    }
  }

  dispose() {
    this.disposed = true;
    this.clearAll();
    this.actionFx?.dispose();
  }
}
