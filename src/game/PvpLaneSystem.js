import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import {
  LANE_RULES as L, LANE_MINIONS, LANE_TARGET_PRIORITY, ARENA_GROWTH as G,
} from '../data/arenaPvp.js';
import { loadProp, cloneProp, normalizeProp } from './propLoader.js';
import { PvpProjectileFx } from './PvpProjectileFx.js';
import { drawLolBar } from './LolHpBar.js';

/**
 * PVP 大乱斗（ARAM 3D）单路兵线系统。
 *
 * 房主权威：小兵/塔/水晶的全部逻辑只在 isHost 端推进，客机只应用 arenaWave 快照。
 * 玩家→NPC 伤害：房主本地直接结算，客机发 arenaLaneHit 给房主。
 * NPC→玩家伤害：走既有 arenaDmg（target 是玩家 id），复用受击方权威。
 *
 * 仇恨/塔规则对齐 LOL Wiki + LeagueSandbox/GameServer 的 ClassifyUnit 优先级，
 * 数值见 arenaPvp.js#LANE_RULES。视觉程序化建模，GLB 到位后自动替换。
 */

// GLB 接口（2026-12-11：近战兵换成用户给的真人士兵 + 上举剑 + 5 段骨骼动作）：
//   fangyuta → 防御塔 / paoche → 攻城炮车 / shuijin → 基地水晶
//   pvp_minion_melee → 近战兵（walk / idle / attack1 / attack2 / death，2.1MB / 6.6 万面）
//   远程兵仍用带骨骼的螃蟹 GLB 过渡，程序化模型兜底。
const GLB = {
  tower: '/models/props/pvp_tower.glb',
  melee: '/models/props/pvp_minion_melee.glb',
  // 远程兵：2026-12-14 换混元3D 法师模型（5 段动作 + 法杖），替换原 crab.glb 过渡。
  caster: '/models/props/pvp_minion_caster.glb',
  siege: '/models/props/pvp_minion_siege.glb',
  nexus: '/models/props/pvp_nexus.glb',
  // 水晶兵营：2026-12-12 换混元3D「冰封水晶兵营」，替代原来复用的缩比水晶。
  inhib: '/models/props/pvp_inhib.glb',
  // 血包：2026-12-13 换混元3D「治疗圣物」，只换视觉，拾取/回复判定不变。
  relic: '/models/props/heal_relic.glb',
};
// 带骨骼的小怪走 SkeletonUtils.clone + AnimationMixer，静态道具走 cloneProp。
const ANIMATED = new Set(['melee', 'caster']);
// 每个小兵按队服轻微染色，蓝/红一眼可辨（不改原材质贴图，只做色相叠加）。
const TEAM_TINT = { blue: new THREE.Color(0x8fbaff), red: new THREE.Color(0xff9b8f) };
const BLUE = 0x6fa8ff;
const RED = 0xff7a6f;
const _v = new THREE.Vector3();

/**
 * 建筑模型整体放大倍率（2026-12-13 用户口径）。
 *
 * 背景：英雄 rig 这一版放大到 2.0 倍（ArenaPvpMode#HERO_SCALE，约 1.84m），
 * 而塔 / 水晶 / 兵营 / 商店还是按 0.92m 的小个子调的尺寸，结果英雄快和塔一样高。
 * 这里给建筑一套统一倍率，把「英雄 : 建筑」的观感拉回放英雄之前：
 *   原比例（按高度）塔 7.2x / 水晶 5.1x / 兵营 4.8x / 商店 4.6x（相对英雄身高）。
 * 取 2.0 与 HERO_SCALE 严格对齐 —— 放大后这四条比例和放英雄之前完全一致：
 *   塔 13.2/1.84=7.2、水晶 9.4/1.84=5.1、兵营 8.8/1.84=4.8、商店 8.4/1.84=4.6。
 * 代价是塔视觉半径涨到 4.11m：原地不动会压到石板路正中、还会插进水晶台基，
 * 所以塔位同步从 x=+-4.6 外移到 TOWER_X，让塔像 LOL 那样立在路沿平台上，
 * 内缘（TOWER_X-4.11 约 3.1m）仍留出走位空间；水晶/兵营/商店位置不动，
 * 三者按 2.0 倍后依旧是「基地一坨」的贴合造型（原本就相互叠压）。
 *
 * 只放大视觉体量，射程 / 血量 / 推塔顺序等逻辑数值一律不动：
 * 表内所有高度锚点（血条、弹道出膛点、点选采样、挡路半透明半径）
 * 都由 BUILDING_SCALE 换算，避免出现「塔变高、血条还挂半空」的错位。
 */
export const BUILDING_SCALE = 2.0;

/** 塔中心到路中线的横向距离（m）：外移到路沿，给放大后的塔身让出走位空间。 */
export const TOWER_X = 7.2;

/** 哪些单位算「建筑」——只有这三类跟随 BUILDING_SCALE，小兵保持原尺寸。 */
export function isBuildingKind(kind) {
  return kind === 'tower' || kind === 'nexus' || kind === 'inhib';
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * meshopt 量化会把剑节点的原点从握柄挪走，直接挂到手骨上就会「刀悬空」。
 * 这里按剑网格的实际包围盒，把剑柄（最低端 + 水平中心）挪回手骨原点。
 * 必须在归一化之后调用（此时世界缩放已定）。
 */
function alignSwordGrip(sword, hand, root) {
  root.updateMatrixWorld(true);
  // 关键：用「剑自身局部坐标」里固定的握柄点，而不是世界 AABB 最低点。
  // 世界 AABB 在挥砍旋转时会换顶点，导致剑柄随动作上下漂（用户说的悬空）。
  // 该 GLB 由 .tmp_build/build_minion_glb.mjs 生成；meshopt 量化后剑柄在
  // 剑模局部 (0,-0.409,0)，运行时缓存 bbox 可能是量化前旧值，不能用。
  sword.updateMatrix();
  const gripLocal = new THREE.Vector3(0, -0.409, 0);
  const gripBefore = gripLocal.clone().applyMatrix4(sword.matrix);
  // 把这个固定点挪到手骨局部原点；之后无论手骨怎么转，剑柄都贴着手心。
  sword.position.sub(gripBefore);
  sword.updateMatrix();
  root.updateMatrixWorld(true);
  const gripWorld = gripLocal.clone().applyMatrix4(sword.matrixWorld);
  const handPos = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld);
  sword.userData.gripLocal = gripLocal.toArray().map((v) => +v.toFixed(3));
  sword.userData.swordPos = sword.position.toArray().map((v) => +v.toFixed(3));
  sword.userData.gripOffset = [
    +(gripWorld.x - handPos.x).toFixed(2),
    +(gripWorld.y - handPos.y).toFixed(2),
    +(gripWorld.z - handPos.z).toFixed(2),
  ];
}

function teamColor(team) { return team === 'blue' ? BLUE : RED; }
function dirOf(team) { return team === 'blue' ? 1 : -1; } // 推进方向：blue 从 -z 向 +z
function baseSide(team) { return team === 'blue' ? -1 : 1; } // 基地所在端：blue 在 -z
// 2026-12-15 C2/C3：近战口径（近战兵 + 超级兵）统一判断；超级兵复用近战骨骼/动作。
const isMeleeKind = (k) => k === 'melee' || k === 'super';
// 2026-12-15 C3：快照 subKind 编码（0 近战 / 1 远程 / 2 炮车 / 3 超级兵）。
// 只扩第 3 位已有字段的取值，不新增消息类型；老客户端遇到 3 会按炮车兜底渲染但逻辑不炸。
const subFlagOf = (k) => (k === 'melee' ? 0 : k === 'caster' ? 1 : k === 'super' ? 3 : 2);
const subKindOf = (f) => (f === 0 ? 'melee' : f === 1 ? 'caster' : f === 3 ? 'super' : 'siege');

/**
 * 小兵着底力（kinematic acceleration/friction）：把目标速度逼近成实际速度。
 * 接近目标点时按「刹停距离」提前收油，避免滑过锚点来回振荡。
 * 返回 {x,z} 本帧位移；调用方仍用原目标点/射程判定，命中口径不变。
 */
function groundStep(vel, dx, dz, d, maxSpeed, dt, brake) {
  const dirX = d > 1e-4 ? dx / d : 0;
  const dirZ = d > 1e-4 ? dz / d : 0;
  // brake=true：接近目标时线性收油，到点刹停（追击/队形落位）。
  // brake=false：沿兵线推进，没有可打目标也必须保持满速前进。
  // 2026-12-13 修复：原实现推进分支把 want 写成 0，导致小兵只会在
  // 「12m 内已有目标」时才动 —— 出兵后整波站在泉水里不动，第二波同理。
  let want = brake ? Math.min(maxSpeed, d / Math.max(dt, 1e-3)) : maxSpeed;
  if (d <= 0.08) want = 0;
  const tx = dirX * want;
  const tz = dirZ * want;
  const rate = (want > 0.01 ? L.MINION_ACCEL : L.MINION_FRICTION) * dt;
  const dvx = tx - vel.x; const dvz = tz - vel.z;
  const dv = Math.hypot(dvx, dvz);
  if (dv <= rate || dv < 1e-5) { vel.x = tx; vel.z = tz; }
  else { vel.x += dvx / dv * rate; vel.z += dvz / dv * rate; }
  return { x: vel.x * dt, z: vel.z * dt };
}

/**
 * LOL 风格血条：sprite + canvas，永远面向相机。
 * 建筑（塔/水晶）用更宽更厚的条 + 数字，小兵用细条。
 */
function makeBar(team, kind = 'minion', maxHp = 0) {
  const big = kind === 'tower' || kind === 'nexus' || kind === 'inhib';
  const w = big ? 144 : 100;
  const h = big ? 30 : 18;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
  const spr = new THREE.Sprite(mat);
  spr.renderOrder = 999;
  spr.scale.set(big ? 3.6 : 2.4, big ? 0.75 : 0.42, 1);
  let lastR = -1;
  const draw = (ratio, hpLabel = null) => {
    const r = clamp(ratio, 0, 1);
    const label = hpLabel === null ? (big && maxHp ? `${Math.round(r * maxHp)}` : '') : hpLabel;
    if (r === lastR && !label) return;
    lastR = r;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    drawLolBar(ctx, {
      w, h, ratio: r, team,
      label, showText: big && !!label,
      fontPx: big ? 15 : 0, border: true, glow: kind === 'nexus',
    });
    tex.needsUpdate = true;
  };
  draw(1);
  return { spr, draw, tex, mat };
}

export class PvpLaneSystem {
  constructor(opts) {
    this.scene = opts.scene;
    this.fx = opts.fx;
    this.groundY = opts.groundY ?? 0.55;
    this.isHost = !!opts.isHost;
    this.solo = !!opts.solo;
    this.myId = opts.myId;
    this.order = opts.order || [];
    this.teamOf = opts.teamOf || new Map();
    this.getPlayers = opts.getPlayers || (() => new Map());
    // 回调：NPC 命中玩家 / 玩家补刀 / 建筑被推 / 提示
    this.onNpcHitPlayer = opts.onNpcHitPlayer || (() => {});
    this.onLastHit = opts.onLastHit || (() => {});
    this.onNearDeath = opts.onNearDeath || (() => {});
    this.onNexusDown = opts.onNexusDown || (() => {});
    this.onToast = opts.onToast || (() => {});
    this.net = opts.net || null;
    this.sendSnapshot = opts.sendSnapshot || (() => {});
    // three.js 炮弹投射物（视觉层）：塔/炮车/远程兵的可见弹道。
    this.projectileFx = new PvpProjectileFx(this.scene, this.fx);
    // 带骨骼的小怪：每实例一个 AnimationMixer，循环播 idle / walk。
    this.mixers = new Set();
    // 本帧发射事件，随 arenaWave 快照发给客机（纯视觉，不新增消息类型）。
    this.shotQueue = [];

    this.group = new THREE.Group();
    this.group.name = 'pvpLaneSystem';
    this.scene.add(this.group);

    this.minions = new Map();
    this.towers = [];
    this.nexus = { blue: null, red: null };
    this.inhib = { blue: null, red: null };
    this.relics = [];
    this.waveT = L.WAVE_FIRST;
    this.waveNo = 0;
    this.elapsed = 0;
    this.snapT = 0;
    this.nextId = 1;
    this.visuals = new Map(); // id -> { root, bar, glb }
    this.glbCache = new Map();
    this.disposed = false;
    this.finished = false;

    this.#buildStructures();
    this.#buildRelics();
    this.#loadGlbs();
  }

  // ---------------------------------------------------------------- 初始化

  #buildStructures() {
    for (const team of ['blue', 'red']) {
      const s = baseSide(team);
      // 塔：单路两侧交替摆，留出中路空间
      L.TOWER_Z.forEach((z, i) => {
        const t = {
          id: `tw_${team}_${i}`, team, idx: i, kind: 'tower',
          x: (i % 2 === 0 ? -1 : 1) * TOWER_X,
          z: s * z,
          hp: L.TOWER_HP[i], maxHp: L.TOWER_HP[i], alive: true,
          warm: 0, warmT: 0, armorT: 0, atkT: 0, targetId: null,
        };
        this.towers.push(t);
        this.#addVisual(t, 'tower');
      });
      const ihp = L.INHIB_HP;
      const inh = {
        id: `inh_${team}`, team, kind: 'inhib',
        x: 0, z: s * (L.NEXUS_Z - 3.6), hp: ihp, maxHp: ihp, alive: true,
      };
      this.inhib[team] = inh;
      this.#addVisual(inh, 'inhib', 1);
      const nhp = L.NEXUS_HP;
      const nx = {
        id: `nx_${team}`, team, kind: 'nexus',
        x: 0, z: s * L.NEXUS_Z, hp: nhp, maxHp: nhp, alive: true,
        shielded: true, // 兵营存活时水晶免伤，必须先破兵营——LOL 口径
      };
      this.nexus[team] = nx;
      this.#addVisual(nx, 'nexus', 1);
    }
  }

  #buildRelics() {
    for (const team of ['blue', 'red']) {
      const s = baseSide(team);
      L.RELIC_Z.forEach((z, i) => {
        const g = new THREE.Group();
        // 混元3D 治疗圣物：底座贴地，仍用 crystal 组做旋转/上下浮动。
        const crystal = new THREE.Group();
        g.add(crystal);
        const fallback = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.72, 0),
          new THREE.MeshStandardMaterial({
            color: 0x8fffd0, emissive: 0x2fbf88, emissiveIntensity: 1.1,
            roughness: 0.25, metalness: 0.4,
          }),
        );
        fallback.position.y = 1.0;
        crystal.add(fallback);
        cloneProp(GLB.relic, 1.9, { by: 'height' }).then((model) => {
          if (!this.disposed) {
            fallback.visible = false;
            crystal.add(model);
            crystal.userData.model = model;
          }
        }).catch(() => {});
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.9, 1.1, 24),
          new THREE.MeshBasicMaterial({ color: 0x8fffd0, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.02;
        g.add(ring);
        g.position.set((i % 2 ? 1 : -1) * L.RELIC_X, this.groundY, s * z);
        g.visible = false;
        this.group.add(g);
        this.relics.push({ team, id: `relic_${team}_${i}`, x: g.position.x, z: g.position.z, active: false, cd: 0, root: g, crystal });
      });
    }
  }

  #loadGlbs() {
    for (const [key, url] of Object.entries(GLB)) {
      loadProp(url).then((gltf) => {
        if (this.disposed) return;
        this.glbCache.set(key, gltf);
        // GLB 异步到达时，塔/水晶这些视觉早已建好（程序化兜底）。
        // 必须回头给所有同 kind 的单位补挂，否则慢加载的 2MB 模型永远不显示。
        for (const [id, vis] of this.visuals) {
          if (vis.kind === key && !vis.glb) this.#tryGlb(id, key);
        }
      }).catch(() => {});
    }
  }

  /** 给一个单位建视觉：先程序化兜底，GLB 到位后由 #tryGlb 替换。 */
  #addVisual(unit, kind, scale = 1) {
    const isSuper = kind === 'super';
    const visKind = isSuper ? 'melee' : kind; // 2026-12-15 C3：超级兵复用近战兵模型（放大 + 金色）
    const root = new THREE.Group();
    const color = teamColor(unit.team);
    if (visKind === 'tower') {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(1.5, 1.9, 1.0, 8),
        new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.9 }),
      );
      base.position.y = 0.5;
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.85, 1.2, 5.2, 8),
        new THREE.MeshStandardMaterial({ color: 0xe6e0d2, roughness: 0.82 }),
      );
      body.position.y = 3.4;
      const crown = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.95, 0),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.8, roughness: 0.3 }),
      );
      crown.position.y = 6.6;
      root.add(base, body, crown);
    } else if (visKind === 'nexus') {
      const ped = new THREE.Mesh(
        new THREE.CylinderGeometry(2.6, 3.0, 0.7, 10),
        new THREE.MeshStandardMaterial({ color: 0xcbb98f, metalness: 0.5, roughness: 0.5 }),
      );
      ped.position.y = 0.35;
      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(2.2, 0),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.0, roughness: 0.2, metalness: 0.3 }),
      );
      core.position.y = 3.0;
      root.add(ped, core);
    } else if (visKind === 'inhib') {
      // 兵营程序化兜底：GLB 到位前先给个简单台座，避免空场。
      const ped = new THREE.Mesh(
        new THREE.CylinderGeometry(1.8, 2.2, 0.6, 10),
        new THREE.MeshStandardMaterial({ color: 0xbfc7d0, metalness: 0.4, roughness: 0.6 }),
      );
      ped.position.y = 0.3;
      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.2, 0),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.7, roughness: 0.3 }),
      );
      core.position.y = 1.9;
      root.add(ped, core);
    } else if (visKind === 'melee' || visKind === 'caster' || visKind === 'siege') {
      const bodyH = visKind === 'siege' ? 1.5 : isSuper ? 1.55 : 1.3;
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(visKind === 'siege' ? 1.9 : isSuper ? 1.15 : 0.95, bodyH, 0.8),
        new THREE.MeshStandardMaterial({ color: isSuper ? 0xd9a441 : color, roughness: 0.7, metalness: 0.2 }),
      );
      body.position.y = bodyH / 2 + (visKind === 'siege' ? 0.4 : 0.25);
      root.add(body);
      if (visKind === 'caster') {
        const staff = new THREE.Mesh(
          new THREE.CylinderGeometry(0.07, 0.07, 1.8, 6),
          new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.8 }),
        );
        staff.position.set(0.7, 1.0, 0);
        root.add(staff);
      }
    }
    // 建筑（塔/水晶/兵营）跟英雄一起放大；程序化兜底与 GLB 用同一倍率，
    // 否则 GLB 慢加载的那几秒会出现「小塔突然变高」的跳变。
    const bs = isBuildingKind(kind) ? BUILDING_SCALE : 1;
    root.scale.setScalar(scale * bs * (isSuper ? 1.18 : 1));
    root.position.set(unit.x, this.groundY, unit.z);
    this.group.add(root);
    const barTeam = unit.team === 'red' ? 'red' : 'blue';
    const bar = makeBar(barTeam, visKind, unit.maxHp || 0);
    bar.spr.position.set(unit.x, this.groundY + (visKind === 'tower' ? 7.5 : visKind === 'nexus' ? 5.6 : visKind === 'inhib' ? 5.0 : isSuper ? 2.6 : 2.2) * scale * bs, unit.z);
    this.group.add(bar.spr);
    this.visuals.set(unit.id, { root, bar, kind: visKind, isSuper, glb: null, scale, team: unit.team });
    this.#tryGlb(unit.id, visKind);
  }

  #tryGlb(id, kind) {
    const gltf = this.glbCache.get(kind);
    const vis = this.visuals.get(id);
    if (!gltf || !vis || vis.glb) return;
    // 注意：建筑倍率已经加在 root.scale 上（见 #addVisual），GLB 只是挂进 root 的
    // 子节点、自带那份缩放，这里绝不能再乘一次 BUILDING_SCALE，否则 1.8² 直接飞天。
    const scale = kind === 'nexus' ? (vis.scale || 1) * 5.2 : kind === 'tower' ? 6.6
      : kind === 'inhib' ? 4.4 : kind === 'siege' ? 2.4 : 1.7;
    const attach = (obj, mixer = null) => {
      const cur = this.visuals.get(id);
      if (!cur || this.disposed) return;
      cur.root.clear();
      cur.root.add(obj);
      cur.glb = obj;
      if (mixer) { cur.mixer = mixer; this.mixers.add(mixer); }
    };
    if (ANIMATED.has(kind)) {
      // 带骨骼小怪：SkeletonUtils.clone 保证骨架独立，AnimationMixer 循环行走/待机。
      // 蒙皮动画会改包围盒，关剔除避免转身时被误剔；材质逐实例 clone 以便按队服染色。
      try {
        const obj = cloneSkinned(gltf.scene);
        const sword = kind === 'melee' ? obj.getObjectByName('PvpMeleeSword') : null;
        // 远程兵法杖：独立静态 GLB 挂右手，按模型高度归一到 1.5m，握点在底端 30%。
        if (kind === 'caster') {
          loadProp('/models/caster_staff.glb').then((staffGltf) => {
            const cur = this.visuals.get(id);
            if (!cur || this.disposed || !cur.glb) return;
            const staff = staffGltf.scene.clone(true);
            const hand = cur.glb.getObjectByName('R_Hand') || cur.glb.getObjectByName('mixamorigRightHand');
            if (!hand) return;
            staff.updateWorldMatrix(true, true);
            const box = new THREE.Box3().setFromObject(staff);
            const size = box.getSize(new THREE.Vector3());
            const k = 1.5 / (size.y || Math.max(size.x, size.y, size.z) || 1);
            const grip = new THREE.Vector3(
              (box.min.x + box.max.x) / 2,
              box.min.y + size.y * 0.3,
              (box.min.z + box.max.z) / 2,
            );
            staff.scale.setScalar(k);
            hand.add(staff);
            staff.position.set(-grip.x * k, -grip.y * k, -grip.z * k);
            cur.staff = staff;
          }).catch(() => {});
        }
        normalizeProp(obj, sword ? 2.3 : scale, sword ? 'height' : 'max');
        const tint = TEAM_TINT[vis.team] || null;
        obj.traverse((o) => {
          if (!o.isMesh) return;
          o.frustumCulled = false;
          if (Array.isArray(o.material)) o.material = o.material.map((m) => m.clone());
          else if (o.material) o.material = o.material.clone();
          if (tint) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) if (m?.color) m.color.multiply(tint);
          }
          // 2026-12-15 C3：超级兵金色描边（复用近战兵模型，靠 emissive 区分）
          if (vis.isSuper) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) if (m?.emissive) { m.emissive.setHex(0x6b4710); m.emissiveIntensity = 0.4; }
          }
        });
        const mixer = new THREE.AnimationMixer(obj);
        const clips = gltf.animations || [];
        let actions = null;
        if (sword) {
          // 近战兵：五段动作常驻，按状态切换；attack1/attack2 交替播。
          actions = {};
          for (const key of ['idle', 'walk', 'attack1', 'attack2', 'death']) {
            const c = clips.find((q) => q.name === key);
            if (c) actions[key] = mixer.clipAction(c);
          }
          if (actions.idle) actions.idle.play();
        } else if (kind === 'caster') {
          // 远程兵：walk 常驻；attack/attack2/attack3 攻击时短播一次；death 倒地。
          actions = {};
          for (const key of ['walk', 'attack', 'attack2', 'attack3', 'death']) {
            const c = clips.find((q) => q.name === key);
            if (c) actions[key] = mixer.clipAction(c);
          }
          if (actions.walk) actions.walk.play();
        } else {
          const clip = clips.find((c) => /walk|move|run/i.test(c.name))
            || clips.find((c) => /idle|stand/i.test(c.name)) || clips[0];
          if (clip) mixer.clipAction(clip).play();
        }
        attach(obj, mixer);
        // 必须在挂进场景、矩阵刷新后再量剑柄：归一化前后几何包围盒不是一个值。
        if (sword) alignSwordGrip(sword, obj.getObjectByName('R_Hand'), obj);
        const cur = this.visuals.get(id);
        if (cur && actions) { cur.actions = actions; cur.anim = 'idle'; cur.animLockT = 0; cur.animSeq = 0; }
      } catch { /* 骨骼克隆失败则保留程序化占位 */ }
      return;
    }
    cloneProp(GLB[kind], scale).then((obj) => attach(obj)).catch(() => {});
  }

  /** 近战兵动作切换：一次动作期间不让 idle/walk 抢回来。 */
  #playMeleeAnim(vis, key, loop = true) {
    const a = vis.actions?.[key];
    if (!a) return;
    if (loop && vis.anim === key) return;
    for (const q of Object.values(vis.actions)) if (q.isRunning()) q.stop();
    a.reset();
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    a.clampWhenFinished = !loop;
    a.timeScale = loop ? 1 : Math.max(1, a.getClip().duration / 0.7);
    a.play();
    vis.anim = key;
    if (!loop) vis.animLockT = 0.7;
  }

  /** 死亡动作：视觉留 1.5s 播倒地，逻辑单位已从兵线移除。 */
  #playMeleeDeath(vis) {
    if (!vis || vis.dead || !vis.actions?.death) return false;
    vis.dead = true;
    vis.deadT = 1.5;
    vis.bar.spr.visible = false;
    this.#playMeleeAnim(vis, 'death', false);
    const a = vis.actions.death;
    a.timeScale = Math.max(1, a.getClip().duration / 1.45);
    return true;
  }

  /** 移除视觉时一并停掉该实例的骨骼混合器，避免动画空跑。 */
  #dropVisual(id) {
    const vis = this.visuals.get(id);
    if (!vis) return;
    if (vis.mixer) { vis.mixer.stopAllAction(); this.mixers.delete(vis.mixer); }
    this.group.remove(vis.root, vis.bar.spr);
    vis.bar.tex.dispose(); vis.bar.mat.dispose();
    this.visuals.delete(id);
  }

  // ---------------------------------------------------------------- 单位查询（供玩家技能命中）

  /** 供 ArenaPvpMode 的扇形命中用：返回该阵营可攻击的 NPC（伪造成玩家结构）。 */
  enemiesInRange(team, x, z, range, arcDeg = 360, heading = null) {
    const out = [];
    const consider = (u) => {
      if (!u || !u.alive || u.team === team) return;
      const dx = u.x - x;
      const dz = u.z - z;
      const d = Math.hypot(dx, dz);
      if (d > range + 1.6) return;
      if (arcDeg < 360 && heading != null) {
        const ang = Math.atan2(dx, dz);
        let diff = Math.abs(this.#wrap(ang - heading));
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff > arcDeg * Math.PI / 360) return;
      }
      out.push({
        id: u.id, team: u.team, kind: u.kind, isNpc: true, npc: u,
        // 必须带 alive：ArenaPvpMode#hit 的第一道门会读 target.alive，
        // 缺这个字段会让所有「玩家→小兵/塔/水晶」伤害在入口被静默吞掉。
        alive: !!u.alive,
        hp: u.hp, maxHp: u.maxHp, shielded: !!u.shielded,
        footPos: { x: u.x, y: this.groundY, z: u.z },
      });
    };
    for (const m of this.minions.values()) consider(m);
    for (const t of this.towers) consider(t);
    consider(this.inhib.blue); consider(this.inhib.red);
    // 兵营未破时水晶免伤，不作为可攻击目标
    if (!this.nexus.blue.shielded) consider(this.nexus.blue);
    if (!this.nexus.red.shielded) consider(this.nexus.red);
    return out;
  }

  /** 供 ArenaPvpMode 的锁定/目标框按 id 找活体（小兵/塔/兵营/水晶统一入口）。 */
  unitById(id) { return this.#unitById(id); }

  nearestUnit(team, x, z, maxDist = Infinity) {
    let best = null; let bd = maxDist;
    const consider = (u) => {
      if (!u || !u.alive || u.team === team) return;
      const d = Math.hypot(u.x - x, u.z - z);
      if (d < bd) { bd = d; best = u; }
    };
    for (const m of this.minions.values()) consider(m);
    for (const t of this.towers) consider(t);
    consider(this.inhib.blue); consider(this.inhib.red);
    if (!this.nexus.blue.shielded) consider(this.nexus.blue);
    if (!this.nexus.red.shielded) consider(this.nexus.red);
    return best;
  }

  #wrap(a) {
    let v = a;
    while (v > Math.PI) v -= Math.PI * 2;
    while (v < -Math.PI) v += Math.PI * 2;
    return v;
  }

  /** 玩家/NPC 对 NPC 造成伤害。isHost 才真正结算；客机调这里只做本地特效。 */
  damageNpc(unit, dmg, attacker) {
    if (!unit || !unit.alive) return 0;
    if (unit.kind === 'nexus' && unit.shielded) {
      return 0; // 兵营存活 → 水晶免伤
    }
    if (!this.isHost) {
      // 客机：发包给房主结算
      this.net?.send({
        t: 'arenaLaneHit', target: unit.id, dmg: Math.round(dmg),
        from: attacker?.id || this.myId,
        team: attacker?.team || null,
      });
      return 0;
    }
    // 塔减伤叠乘（LOL 口径）：
    //  - Fortification：开局 TOWER_FORTIFY_SEC 内额外减伤（进攻方前期更难硬拆）
    //  - Reinforced Armor：附近无敌方小兵时减伤（逼玩家带兵推塔）
    let real = Math.max(1, Math.round(dmg));
    if (unit.kind === 'tower') {
      if (this.elapsed < L.TOWER_FORTIFY_SEC) {
        real = Math.max(1, Math.round(real * (1 - L.TOWER_FORTIFY_REDUCE)));
      }
      if (unit.armored) real = Math.max(1, Math.round(real * (1 - L.TOWER_ARMOR_REDUCE)));
    }
    // 炮车受塔伤害减免（Anti-Tower Socks）：只有攻击者明确标记为塔时才生效。
    if (unit.kind === 'minion' && unit.subKind === 'siege' && attacker?.fromTower) {
      real = Math.max(1, Math.round(real * (1 - L.SIEGE_TOWER_DAMAGE_REDUCE)));
    }
    unit.hp = Math.max(0, unit.hp - real);
    // LOL：英雄打小兵 → 该兵与附近友军立即反击攻击者（不是傻站着挨打）。
    if (unit.kind === 'minion' && attacker?.id
      && (attacker.kind === 'champion' || this.getPlayers().has(attacker.id))) {
      this.#minionAggro(unit, attacker);
    }
    // 小兵改 three.js 激光后不再叠 Effekseer 星芒/圆圈；玩家/塔的命中反馈保持原样。
    if (attacker?.kind !== 'minion') this.fx?.play?.('fxPartsHit1', unit.x, 1.4, unit.z, 0.55);
    const vis = this.visuals.get(unit.id);
    vis?.bar?.draw(unit.hp / unit.maxHp);
    if (attacker && unit.kind !== 'tower' && unit.kind !== 'nexus' && unit.kind !== 'inhib') {
      // 小兵：记录最后一击者 + Call for Help 由 onChampionHit 处理
      unit.lastHitter = attacker.id;
      unit.lastHitT = 5;
    }
    if (unit.hp <= 0) this.#killNpc(unit, attacker);
    else if (unit.kind === 'tower') this.#towerRetargetOnHit(unit, attacker);
    return real;
  }

  #killNpc(unit, attacker) {
    unit.alive = false;
    // 近战兵留一具尸体播 death（3.45s 原动作压到 1.45s），其它单位立即移除。
    if (!(unit.kind === 'minion' && isMeleeKind(unit.subKind) && this.#playMeleeDeath(this.visuals.get(unit.id)))) {
      this.#dropVisual(unit.id);
    }
    if (unit.kind === 'minion') {
      this.minions.delete(unit.id);
      const bounty = LANE_MINIONS[unit.subKind]?.bounty || 1;
      const meta = {
        x: unit.x, z: unit.z, team: unit.team, subKind: unit.subKind, bounty,
      };
      if (attacker?.id) this.onLastHit(attacker.id, unit.kind, bounty, meta);
      // 附近敌方小兵死亡（非己补刀）也给能量/少量经验金币；整波只回调一次。
      const nearIds = [];
      for (const p of this.getPlayers().values()) {
        if (!p.alive || p.team === unit.team) continue;
        if (Math.hypot(p.footPos.x - unit.x, p.footPos.z - unit.z) <= L.NEAR_DEATH_RADIUS) {
          p.energy = Math.min(100, p.energy + L.NEAR_DEATH_ENERGY);
          nearIds.push(p.id);
        }
      }
      if (nearIds.length) this.onNearDeath({ ...meta, players: nearIds });
    } else if (unit.kind === 'tower') {
      this.onToast?.(`${unit.team === 'blue' ? '蓝方' : '红方'}防御塔被摧毁`);
    } else if (unit.kind === 'inhib') {
      this.onToast?.(`${unit.team === 'blue' ? '蓝方' : '红方'}水晶兵营被摧毁`);
      // 兵营一破，己方水晶失去护盾（可直接攻击）
      if (this.nexus[unit.team]) this.nexus[unit.team].shielded = false;
    } else if (unit.kind === 'nexus') {
      this.finished = true;
      this.onNexusDown(unit.team, attacker?.id || null);
    }
  }

  // ---------------------------------------------------------------- 玩家攻击英雄后的仇恨联动

  /**
   * ArenaPvpMode 在玩家对玩家造成伤害后调用。
   * - 附近敌方小兵 Call for Help：转火攻击者（LOL：攻击敌方英雄触发）
   * - 附近塔强制转火：若攻击者在塔 AGGRO_RADIUS 内伤害了我方英雄
   */
  onChampionHit(attackerId, attackerTeam, victim) {
    if (!this.isHost || !victim) return;
    const px = victim.footPos.x; const pz = victim.footPos.z;
    for (const m of this.minions.values()) {
      if (m.team !== victim.team) continue;
      if (Math.hypot(m.x - px, m.z - pz) > L.MINION_CALL_HELP) continue;
      const atk = this.#playerById(attackerId);
      if (atk) { m.callTarget = atk.id; m.callT = 3.0; m.retargetT = 0; }
    }
    for (const t of this.towers) {
      if (t.team !== victim.team || !t.alive) continue;
      if (Math.hypot(t.x - px, t.z - pz) > L.TOWER_AGGRO_RADIUS) continue;
      // 塔当前没在打英雄才会强制转火（LOL 口径）
      const cur = this.#playerById(t.targetId);
      if (!cur || cur.kind !== 'champion') { t.callTarget = attackerId; t.callT = 3.0; t.atkT = 0; }
    }
  }

  /**
   * 我方小兵/英雄被敌方英雄打：附近同队小兵 Call for Help 转火攻击者。
   * 与 onChampionHit 分开：这里是「打小兵」触发，LOL 里近战兵会立刻还手。
   */
  #minionAggro(victim, attacker) {
    if (!this.isHost || !victim || !attacker?.id) return;
    const p = this.getPlayers().get(attacker.id);
    const ax = p?.footPos?.x ?? attacker.x ?? 0;
    const az = p?.footPos?.z ?? attacker.z ?? 0;
    for (const m of this.minions.values()) {
      if (!m.alive || m.team !== victim.team) continue;
      if (Math.hypot(m.x - ax, m.z - az) > L.MINION_CALL_MINION) continue;
      m.callTarget = attacker.id;
      m.callT = 3.0;
      m.retargetT = 0;
      m.attackWaitT = 0;
      if (m.tmpIgnore) m.tmpIgnore.delete(attacker.id);
    }
  }

  #playerById(id) {
    const p = this.getPlayers().get(id);
    if (!p) return null;
    return { id: p.id, kind: 'champion', team: p.team, x: p.footPos.x, z: p.footPos.z, hp: p.hp, alive: p.alive };
  }

  #towerRetargetOnHit(tower, attacker) {
    // LOL 口径：攻击塔本身不会让塔立即转火你——塔严格按目标优先级选，
    // 英雄排末位。唯一能打断的是 onChampionHit（你伤害了塔附近的我方英雄）。
    // 这里保留空实现只为兼容调用点。
    void tower; void attacker;
  }

  // ---------------------------------------------------------------- 主循环

  update(dt, phase) {
    if (this.disposed || phase !== 'fight') return;
    this.elapsed += dt;
    if (this.isHost && !this.finished) {
      this.#tickWave(dt);
      this.#tickFormation();
      this.#tickMinions(dt);
      this.#tickTowers(dt);
      this.#tickRelics(dt);
      // 房主广播快照（0.1s，插值足够平滑）
      this.snapT -= dt;
      if (this.snapT <= 0) { this.snapT = 0.1; this.#broadcast(); }
    }
    this.#tickVisuals(dt);
  }

  #tickWave(dt) {
    this.waveT -= dt;
    if (this.waveT > 0) return;
    const ramp = clamp(this.elapsed / L.WAVE_RAMP_SEC, 0, 1);
    this.waveT = L.WAVE_INTERVAL_START + (L.WAVE_INTERVAL_MIN - L.WAVE_INTERVAL_START) * ramp;
    this.waveNo += 1;
    const siege = this.waveNo >= L.SIEGE_FROM_WAVE && (this.waveNo - L.SIEGE_FROM_WAVE) % L.SIEGE_EVERY === 0;
    for (const team of ['blue', 'red']) {
      const s = baseSide(team);
      const z0 = s * (L.NEXUS_Z - 5);
      // C1：每波 3 近战 + 3 远程（炮车波再 +1 炮车）
      const kinds = [...Array(L.WAVE_MELEE).fill('melee'), ...Array(L.WAVE_CASTER).fill('caster')];
      if (siege) kinds.push('siege');
      // C3：敌方兵营被推掉（己方获得推进优势）→ 每波额外 1 个超级兵，排在队首（最前排）
      const foeInhib = this.inhib[team === 'blue' ? 'red' : 'blue'];
      if (foeInhib && !foeInhib.alive) kinds.unshift(...Array(L.WAVE_SUPER).fill('super'));
      kinds.forEach((subKind, i) => {
        const def = LANE_MINIONS[subKind];
        // 2026-12-11：出生改一竖排（原先横向铺开），前排先走，后面跟一整列。
        const m = {
          id: `m${this.nextId++}`, team, kind: 'minion', subKind,
          x: 0,
          z: clamp(z0 + dirOf(team) * (kinds.length - 1 - i) * L.FORM_SPACING,
            -L.NEXUS_Z - 2, L.NEXUS_Z + 2),
          hp: def.hp, maxHp: def.hp, alive: true,
          atkT: 0, retargetT: 0, targetId: null, callTarget: null, callT: 0,
          lastHitter: null, lastHitT: 0, sub: dirOf(team),
          tmpIgnore: new Map(), attackWaitT: 0,
          vel: { x: 0, z: 0 }, // 着底力：当前速度（加速度/摩擦逼近）
          heading: dirOf(team) > 0 ? 0 : Math.PI,
          waveNo: this.waveNo, slot: i, formed: false, formX: 0, formZ: z0,
          anchorX: 0, anchorZ: z0,
        };
        this.minions.set(m.id, m);
        this.#addVisual(m, subKind);
      });
    }
  }

  /**
   * 2026-12-11 兵线队形（房主权威）：
   * 出生时所有兵 x=0 一竖排推进；双方接近到 FORM_ENGAGE 后，
   * 同一波近战以排头为锚点向左右散开成第一排，远程/炮车站后面一排。
   * 敌人清空（>FORM_RELEASE）后恢复单列推进，滞回避免来回抖。
   */
  #tickFormation() {
    const all = [...this.minions.values()].filter((m) => m.alive);
    for (const team of ['blue', 'red']) {
      const mine = all.filter((m) => m.team === team && isMeleeKind(m.subKind));
      const foes = all.filter((m) => m.team !== team);
      if (!mine.length || !foes.length) continue;
      const near = (m, r) => foes.some((f) => Math.hypot(f.x - m.x, f.z - m.z) <= r);
      // 已展开的波次：附近敌人全清才散回单列。
      const formedWaves = new Set(mine.filter((m) => m.formed).map((m) => m.waveNo));
      for (const w of formedWaves) {
        const members = all.filter((m) => m.team === team && m.waveNo === w);
        if (!members.some((m) => near(m, L.FORM_RELEASE))) {
          for (const m of members) m.formed = false;
        }
      }
      const engageWaves = new Set();
      for (const m of mine) if (!m.formed && near(m, L.FORM_ENGAGE)) engageWaves.add(m.waveNo);
      for (const w of engageWaves) this.#formWave(team, w, all);
    }
  }

  #formWave(team, waveNo, all) {
    const mine = all.filter((m) => m.alive && m.team === team && m.waveNo === waveNo);
    // 前排：近战 + 超级兵（超级兵排最前），后排：3 远程 + 炮车横排
    const melee = mine.filter((m) => isMeleeKind(m.subKind))
      .sort((a, b) => (a.subKind === b.subKind ? a.slot - b.slot : (a.subKind === 'super' ? -1 : 1)));
    if (!melee.length) return;
    const front = melee[0];
    const anchorX = front.x;
    const anchorZ = front.z + front.sub * 1.5;
    // 第 1 人原地、第 2 人右边、第 3 人左边、第 4 人更右……就是 LOL 那种散开。
    const offset = (i) => (i === 0 ? 0 : (i % 2 ? (i + 1) / 2 : -i / 2) * L.FORM_SPACING);
    melee.forEach((m, i) => {
      m.formed = true;
      m.formX = clamp(anchorX + offset(i), -L.LANE_HALF_WIDTH, L.LANE_HALF_WIDTH);
      m.formZ = anchorZ;
      m.anchorX = m.formX;
      m.anchorZ = m.formZ;
    });
    const back = mine.filter((m) => !isMeleeKind(m.subKind)).sort((a, b) => a.slot - b.slot);
    back.forEach((m, i) => {
      m.formed = true;
      m.formX = clamp(anchorX + offset(i), -L.LANE_HALF_WIDTH, L.LANE_HALF_WIDTH);
      m.formZ = anchorZ - m.sub * L.FORM_BACK_ROW;
      m.anchorX = m.formX;
      m.anchorZ = m.formZ;
    });
  }

  /** LOL 口径：草丛里的敌方英雄，只有己方小兵 4m 内才能看见。 */
  #minionReveals(m, target) {
    const tx = target.footPos?.x ?? target.x;
    const tz = target.footPos?.z ?? target.z;
    for (const q of this.minions.values()) {
      if (!q.alive || q === m || q.team !== m.team) continue;
      if (Math.hypot(q.x - tx, q.z - tz) <= L.MINION_REVEAL) return true;
    }
    return false;
  }

  #minionTarget(m) {
    const def = LANE_MINIONS[m.subKind];
    const acq = L.MINION_ACQUIRE;
    // 2026-12-13 近战兵贴身开打：2.5m 内有任何敌方单位就打最近的（小兵/英雄/塔都算），
    // 不再走「炮车>远程>近战」的优先级，也不被队形锚点钉在原地站桩。
    if (isMeleeKind(m.subKind)) {
      let near = null; let nearD = L.MELEE_BRAWL_RADIUS;
      const look = (u) => {
        if (!u || !u.alive || u.team === m.team) return;
        if ((u.kind === 'champion' || u.isChampion) && u.noTarget > 0) return;
        const d = Math.hypot(u.x - m.x, u.z - m.z);
        if (d < nearD) { near = u; nearD = d; }
      };
      for (const q of this.minions.values()) if (q !== m) look(q);
      for (const p of this.getPlayers().values()) {
        if (!p.alive || p.team === m.team) continue;
        look({ id: p.id, kind: 'champion', team: p.team,
          x: p.footPos.x, z: p.footPos.z, alive: true, noTarget: p.noTarget || 0 });
      }
      for (const t of this.towers) look(t);
      const ih = this.inhib[m.team === 'blue' ? 'red' : 'blue']; if (ih) look(ih);
      const nx = this.nexus[m.team === 'blue' ? 'red' : 'blue']; if (nx) look(nx);
      if (near) return near;
    }
    let best = null; let bestP = 99; let bestD = Infinity;
    const consider = (u, priority) => {
      if (!u || !u.alive || u.team === m.team) return;
      // LOL LaneMinionAI：临时忽略 500ms（4s 打不到的目标）
      const until = m.tmpIgnore?.get(u.id);
      if (until && until > this.elapsed) return;
      const d = Math.hypot(u.x - m.x, u.z - m.z);
      if (d > acq) return;
      // LOL：出生保护 / 草丛里的敌方英雄不可见，除非己方小兵近身揭示。
      if (u.kind === 'champion' || u.isChampion) {
        if (u.noTarget > 0) return;
        if (u.inBrush && !this.#minionReveals(m, u)) return;
      }
      // Call for Help：攻击我方英雄的敌方英雄优先
      const p = (u.id === m.callTarget && m.callT > 0) ? 0 : priority;
      if (p < bestP || (p === bestP && d < bestD)) { best = u; bestP = p; bestD = d; }
    };
    // 敌方英雄
    for (const p of this.getPlayers().values()) {
      if (!p.alive || p.team === m.team) continue;
      consider({
        id: p.id, kind: 'champion', team: p.team,
        x: p.footPos.x, z: p.footPos.z, alive: true,
        noTarget: p.noTarget || 0, inBrush: !!p.inBrush,
      }, 5);
    }
    // 敌方小兵：LOL ClassifyUnit 口径 炮车 > 远程 > 近战（别让近战兵傻站着先打肉盾）
    for (const q of this.minions.values()) {
      if (q === m) continue;
      // 小兵互打与塔不同：ClassifyUnit 口径 炮车/超级兵(1) > 远程(2) > 近战(3)
      consider(q, q.subKind === 'siege' || q.subKind === 'super' ? 1 : q.subKind === 'caster' ? 2 : 3);
    }
    // 敌方建筑（只在射程内）
    for (const t of this.towers) if (t.alive && t.team !== m.team) consider(t, 6);
    const ih = this.inhib[m.team === 'blue' ? 'red' : 'blue'];
    if (ih?.alive) consider(ih, 7);
    const nx = this.nexus[m.team === 'blue' ? 'red' : 'blue'];
    if (nx?.alive && !nx.shielded) consider(nx, 8);
    void def;
    return best;
  }

  /**
   * 2026-12-15 C2：近战小兵/超级兵抬手前摇结束的命中帧结算。
   * 目标在抬手期间死亡或走出射程 → 落空（走位可躲 / 假抬手），符合「抬手可取消」口径。
   */
  #settleMeleeMinionHit(m, w) {
    if (!m.alive || !w) return;
    const def = LANE_MINIONS[m.subKind];
    const hit = this.#unitById(w.targetId);
    if (!hit || !hit.alive) return;
    const hx = hit.footPos?.x ?? hit.x;
    const hz = hit.footPos?.z ?? hit.z;
    if (Math.hypot(hx - m.x, hz - m.z) > def.range + 0.8) return;
    if (w.champ) {
      this.onNpcHitPlayer(m.team, w.targetId, w.dmg, {
        kind: 'minion', name: m.subKind === 'super' ? '敌方超级兵' : '敌方小兵',
      });
    } else {
      this.damageNpc(hit, w.dmg, { id: m.id, team: m.team });
    }
  }

  #tickMinions(dt) {
    for (const m of this.minions.values()) {
      if (!m.alive) continue;
      // 着底力速度兜底：外部注入/旧快照的小兵可能没有 vel，缺则补，避免 groundStep 读 undefined.x
      if (!m.vel || typeof m.vel.x !== 'number') m.vel = { x: 0, z: 0 };
      // 2026-12-15 C2：近战抬手前摇（命中帧结算，可走位/死亡取消）
      if (m.windupT > 0) {
        m.windupT -= dt;
        if (m.windupT <= 0) {
          m.windupT = 0;
          const w = m.windup; m.windup = null;
          if (w) this.#settleMeleeMinionHit(m, w);
        }
      }
      m.atkT = Math.max(0, m.atkT - dt);
      m.retargetT -= dt;
      m.callT = Math.max(0, m.callT - dt);
      if (m.callT <= 0) m.callTarget = null;
      else {
        // 目标跑太远/死了就脱战回线（LOL：小兵追击有 leash，不会跟到天涯海角）。
        const ct = this.#unitById(m.callTarget);
        const cx = ct?.footPos?.x ?? ct?.x;
        const cz = ct?.footPos?.z ?? ct?.z;
        if (!ct || !Number.isFinite(cx) || Math.hypot(cx - m.x, cz - m.z) > L.MINION_AGGRO_LEASH) {
          m.callTarget = null; m.callT = 0;
        }
      }
      if (m.tmpIgnore?.size) {
        for (const [id, until] of m.tmpIgnore) if (until <= this.elapsed) m.tmpIgnore.delete(id);
      }
      // LOL：目标还活着但 4s 一次都打不到 → 临时忽略它 500ms，重新找人。
      if (m.targetId && this.#unitAlive(m.targetId)) {
        m.attackWaitT = (m.attackWaitT || 0) + dt;
        if (m.attackWaitT >= L.MINION_FORGET) {
          if (!m.tmpIgnore) m.tmpIgnore = new Map();
          m.tmpIgnore.set(m.targetId, this.elapsed + L.MINION_IGNORE);
          m.targetId = null; m.target = null; m.retargetT = 0; m.attackWaitT = 0;
        }
      } else m.attackWaitT = 0;
      if (m.retargetT <= 0 || !this.#unitAlive(m.targetId)) {
        m.target = this.#minionTarget(m);
        if (m.target?.id !== m.targetId) m.attackWaitT = 0;
        m.targetId = m.target?.id || null;
        m.retargetT = L.MINION_RETARGET + Math.random() * 0.15;
      }
      const def = LANE_MINIONS[m.subKind];
      const tgt = m.target;
      const tx = tgt ? (tgt.footPos?.x ?? tgt.x) : null;
      const tz = tgt ? (tgt.footPos?.z ?? tgt.z) : null;
      const tgtDist = tgt ? Math.hypot(tx - m.x, tz - m.z) : Infinity;
      // 被英雄攻击后短暂追击，但离队太远就回兵线（防止跟着玩家满场跑）。
      const chasingChamp = !!tgt && (tgt.kind === 'champion' || tgt.isChampion)
        && m.callTarget === tgt.id && m.callT > 0
        && tgtDist > def.range + 0.6 && tgtDist <= L.MINION_ACQUIRE + 3;
      // 有人就先转身对着他；没目标才按推进方向站正。转身期间不许挥空刀。
      const wantHeading = tgt ? Math.atan2(tx - m.x, tz - m.z) : (m.sub > 0 ? 0 : Math.PI);
      m.heading = wantHeading;
      let facing = Math.abs(wrapAngle(wantHeading - (m.renderHeading ?? wantHeading)));
      if (facing > Math.PI) facing = Math.PI * 2 - facing;
      const inRange = !!tgt && tgtDist <= def.range + 0.8 && facing <= L.MINION_ATTACK_ARC;
      if (inRange) {
        if (m.atkT <= 0) {
          m.atkT = def.interval;
          m.attackWaitT = 0; // 真的出手了，重置 4s 放弃计时
          // 挥剑次数随快照下发给客机：近战兵 attack1/attack2 交替播，零新增消息类型。
          m.animSeq = (m.animSeq || 0) + 1;
          let mul = (tgt.kind === 'tower' || tgt.kind === 'nexus' || tgt.kind === 'inhib' || tgt.kind === 'champion')
            ? L.MINION_STRUCT_MUL : 1;
          // 炮车对塔专属加成（Anti-Tower Socks）：推塔核心，LOL 口径 ×1.5。
          if (m.subKind === 'siege' && tgt.kind === 'tower') mul *= L.SIEGE_TO_TOWER_MUL;
          // 远程兵/炮车：伤害移到弹道命中帧；近战兵无弹道，挥到即命中保持即时。
          const dmg = (tgt.kind === 'minion') ? def.dmg : def.dmg * mul;
          const settle = () => {
            const hit = this.#unitById(tgt.id);
            if (!hit) return;
            if (tgt.kind === 'champion') {
              this.onNpcHitPlayer(m.team, tgt.id, dmg, { kind: 'minion', name: '敌方小兵' });
            } else {
              this.damageNpc(hit, dmg, { id: m.id, team: m.team });
            }
          };
          if (!isMeleeKind(m.subKind)) {
            // 远程兵开火时短播一次施法动作；attack/attack2/attack3 轮播，避免每发都同一姿势。
            const vis = this.visuals.get(m.id);
            if (m.subKind === 'caster' && vis?.actions?.attack) {
              const keys = ['attack', 'attack2', 'attack3'].filter((k) => vis.actions[k]);
              const key = keys[(m.animSeq || 0) % keys.length];
              if (key) this.#playMeleeAnim(vis, key, false);
              m.animSeq = (m.animSeq || 0) + 1;
            }
            this.#fireShot(m, tgt, { onArrive: settle });
          } else {
            // 2026-12-15 C2：近战兵/超级兵改为抬手 0.35~0.45s，命中帧由 #settleMeleeMinionHit 结算；
            // 抬手期间目标走位出射程或死亡 → 落空（不在出手瞬间即时扣血）。
            m.windupT = L.MELEE_WINDUP_MIN + Math.random() * (L.MELEE_WINDUP_MAX - L.MELEE_WINDUP_MIN);
            m.windup = { targetId: tgt.id, dmg, champ: tgt.kind === 'champion' || !!tgt.isChampion };
          }
        }
      } else if (m.formed) {
        // 已交汇：横排只决定「站哪一列」，不能当停车位。
        // LOL 口径：小兵一直朝可用目标推进，进入射程才停手；没有目标就继续沿兵线走。
        // 2026-12-13 修复：旧实现走到 formZ 就站住，近战兵停在距敌 4m 外（射程 1.8）
        // 永远够不着，看起来就是「两波兵互相瞪眼」。
        const ax = m.anchorX ?? m.x;
        const az = m.anchorZ ?? m.z;
        const leashOk = Math.hypot(tx - ax, tz - az) <= L.MINION_CHASE_LEASH;
        const isChamp = !!tgt && (tgt.kind === 'champion' || tgt.isChampion);
        // 英雄只在「刚打过我」的仇恨期 +  leash 内追；小兵/塔/建筑不设 leash，
        // 否则目标一旦离队锚点超过 9m 就会永久冻结（旧实现会停在射程外干瞪眼）。
        const mayChase = !!tgt && (!isChamp || (chasingChamp && leashOk));
        let gx; let gz;
        if (tgt && mayChase) {
          if (tgtDist > def.range * 0.9) {
            // 走到「刚好进射程」的位置，不贴脸穿模；推塔时留建筑半径。
            const stop = Math.max(0.6, def.range * 0.85);
            gx = tx - (tx - m.x) / Math.max(0.001, tgtDist) * stop;
            gz = tz - (tz - m.z) / Math.max(0.001, tgtDist) * stop;
            // 保留一部分横排站位，避免所有人追同一个目标时挤成一条线（视觉像单列）。
            if (m.formed && Number.isFinite(m.formX)) gx = m.formX * 0.45 + gx * 0.55;
          } else {
            // 已在射程内：原地打完这一发，不后退。
            gx = m.x; gz = m.z;
          }
        } else {
          // 没目标 / 英雄不可追：保持横排 x 列，继续沿兵线推进，绝不原地定住。
          gx = m.formed ? m.formX : m.x;
          gz = m.z + m.sub * 20;
        }
        const dx = gx - m.x; const dz = gz - m.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.08) {
          // 着底力：加速度起步、到位前收油刹停，不再瞬间变速。
          const mv = groundStep(m.vel, dx, dz, d, def.speed, dt, true);
          m.x = clamp(m.x + mv.x, -L.LANE_HALF_WIDTH, L.LANE_HALF_WIDTH);
          m.z = clamp(m.z + mv.z, -L.NEXUS_Z - 2, L.NEXUS_Z + 2);
        } else {
          m.vel.x = 0; m.vel.z = 0;
        }
      } else {
        // 前进：出生是一竖排，沿 z 轴推进；有目标则朝目标走（追英雄时 x/z 都全速）
        const gz = tgt ? tz : m.z + m.sub * 20;
        const gx = tgt ? tx : m.x;
        const dx = gx - m.x; const dz = gz - m.z;
        const d = Math.hypot(dx, dz) || 1;
        const xk = chasingChamp ? 1 : 0.35;
        // 着底力：沿路的推进锚点一直在前方，不刹车；一旦锁定目标则收油避免冲过。
        const mv = groundStep(m.vel, dx, dz, d, def.speed, dt, !!tgt);
        m.x = clamp(m.x + mv.x * xk, -L.LANE_HALF_WIDTH, L.LANE_HALF_WIDTH);
        m.z += mv.z;
        // 越过敌方基地边界就停
        const lim = L.NEXUS_Z + 2;
        m.z = clamp(m.z, -lim, lim);
      }
    }
    this.#separateMinions(dt);
  }

  /**
   * 小兵软分离（2026-12-15 B5）：两兵靠得比 0.78m 更近时沿连线轻轻互推，
   * 避免两波兵交汇后叠成一个模型；每 0.1s 刻度每人最多挪 0.06m，不影响横排阵型与推进速度。
   */
  #separateMinions(dt) {
    const list = [];
    for (const m of this.minions.values()) if (m.alive) list.push(m);
    if (list.length < 2) return;
    const dtK = Math.min(1, Math.max(0, dt) / 0.1);
    const lim = L.NEXUS_Z + 2;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (Math.abs(a.z - b.z) > 0.9 || Math.abs(a.x - b.x) > 0.9) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d >= 0.78) continue;
        const nx = d > 1e-3 ? dx / d : 1;
        const nz = d > 1e-3 ? dz / d : 0;
        const push = Math.min(0.06, (0.78 - d) * 0.5) * dtK;
        a.x = clamp(a.x - nx * push, -L.LANE_HALF_WIDTH, L.LANE_HALF_WIDTH);
        a.z = clamp(a.z - nz * push, -lim, lim);
        b.x = clamp(b.x + nx * push, -L.LANE_HALF_WIDTH, L.LANE_HALF_WIDTH);
        b.z = clamp(b.z + nz * push, -lim, lim);
      }
    }
  }

  #unitAlive(id) {
    if (!id) return false;
    if (this.minions.has(id)) return this.minions.get(id).alive;
    const t = this.towers.find((q) => q.id === id);
    if (t) return t.alive;
    for (const team of ['blue', 'red']) {
      if (this.inhib[team]?.id === id) return !!this.inhib[team].alive;
      if (this.nexus[team]?.id === id) return !!this.nexus[team].alive;
    }
    const p = this.getPlayers().get(id);
    return !!(p && p.alive);
  }

  /** 按 id 找活着的实体（玩家/小兵/塔/水晶/兵营统一入口） */
  #unitById(id) {
    if (!id) return null;
    if (this.minions.has(id)) {
      const m = this.minions.get(id);
      return m.alive ? m : null;
    }
    const t = this.towers.find((q) => q.id === id);
    if (t) return t.alive ? t : null;
    for (const team of ['blue', 'red']) {
      const nx = this.nexus[team];
      if (nx && nx.id === id) return nx.alive ? nx : null;
      const ih = this.inhib[team];
      if (ih && ih.id === id) return ih.alive ? ih : null;
    }
    const p = this.getPlayers().get(id);
    return p && p.alive ? p : null;
  }

  /**
   * 生成一个"追踪目标当前位置"的函数给弹道用。
   * 目标死了/消失就返回 null（弹道飞到最后已知落点，onArrive 里再判断不结算）。
   */
  #tracker(targetId) {
    if (!targetId) return null;
    return () => {
      const u = this.#unitById(targetId);
      if (!u) return null;
      return {
        x: u.x ?? u.footPos?.x ?? 0,
        z: u.z ?? u.footPos?.z ?? 0,
        y: this.groundY,
      };
    };
  }

  /**
   * 发射一枚可见炮弹：塔/炮车/远程兵共用。
   * shooter 是发射单位（塔或小兵），target 是命中单位（玩家/NPC）。
   * 伤害已在房主端即时结算，这里只补弹道视觉；客机由快照 shot 事件重放。
   *
   * 2026-12-10：塔弹改成参考图那种橙红流星（火头 + 拖尾 + 落点爆点），
   * 速度从 38 降到 26，让「塔开火→流星划过→命中」的因果链看得清。
   * 小兵/炮车改 three.js 阵营色激光束（瞬时、无落点圆圈），和塔的流星明确分层。
   * kind 以第 11 位 'm'/'b' 进快照；老包没有该位就按普通弹渲染，兼容不炸。
   * 2026-12-11：新增第 12 位 targetId —— 客机据此追踪同一目标，
   * 让"弹道命中"和"血量同步"两端观感一致；伤害仍只在房主 onArrive 结算。
   */
  #fireShot(shooter, target, opts = {}) {
    const isTower = shooter.kind === 'tower';
    // 2026-12-10：小兵/炮车对轰改低弧（原 1.5 抛得老高、像抛物线烟花），
    // 保留我方蓝/敌方红分阵营色，统一调亮一点更清楚。塔的橙红流星弹不动。
    // 2026-12-14：远程兵换混元3D 法师 + 法杖后，弹道同步改成紫色火球（只换视觉，
    // 伤害/CD/判定/联机同步都不动）。复用 PvpProjectileFx 的 voidBolt 紫色能量弹。
    const isCaster = shooter.subKind === 'caster';
    const color = isTower ? 0xff5f2e
      : isCaster ? 0xb06bff
        : (shooter.team === 'blue' ? 0x8fc8ff : 0xff9a86);
    const y0 = this.groundY + (isTower ? 5.7 * BUILDING_SCALE : 1.35);
    const y1 = this.groundY + (target?.isChampion || target?.kind === 'champion' ? 1.2 : 0.85);
    const from = { x: shooter.x, y: y0, z: shooter.z };
    const to = { x: target?.x ?? shooter.x, y: y1, z: target?.z ?? shooter.z };
    const size = isTower ? 0.62 : (shooter.subKind === 'siege' ? 0.52 : isCaster ? 0.46 : 0.3);
    const speed = isTower ? 26 : isCaster ? 34 : 26;
    // 2026-12-10：小兵/炮车改 three.js 激光束，不再抛弹；塔仍是橙红流星。
    // 远程兵 2026-12-14 起走 voidBolt 紫火球（代码 0 在快照里仍按 beam 重放，见下）。
    const arc = isTower ? 0.6 : 0;
    const kind = isTower ? 'meteor' : isCaster ? 'voidBolt' : 'beam';
    const targetId = target?.id || null;
    // 伤害结算延迟到命中帧：只有房主传 onArrive，客机只重放视觉。
    this.projectileFx?.fire({
      from, to, color, size, arc, speed, kind,
      getTarget: opts.getTarget || this.#tracker(targetId),
      onArrive: opts.onArrive || null,
    });
    // 记录给客机重放（保留 2 位小数，快照体积小）。
    if (!this.solo && this.net) {
      this.shotQueue.push([
        +from.x.toFixed(2), +from.y.toFixed(2), +from.z.toFixed(2),
        +to.x.toFixed(2), +to.y.toFixed(2), +to.z.toFixed(2),
        color, size, arc, speed, isTower ? 'm' : isCaster ? 'v' : 'b', targetId,
      ]);
    }
  }

  #towerTarget(t) {
    // 强制转火目标优先（LOL：塔没在打英雄时，敌方英雄伤害我方英雄→塔转火）
    // 用独立 callTarget/callT 存，不能跟 targetId 混用——后者每帧被重算覆盖。
    if (t.callT > 0 && t.callTarget) {
      const call = this.#playerById(t.callTarget);
      if (call && call.alive && Math.hypot(call.x - t.x, call.z - t.z) <= L.TOWER_AGGRO_RADIUS + 4) return call;
    }
    let best = null; let bestP = 99; let bestD = Infinity;
    const consider = (u, priority) => {
      if (!u || !u.alive || u.team === t.team) return;
      const d = Math.hypot(u.x - t.x, u.z - t.z);
      if (d > L.TOWER_RANGE) return;
      if (priority < bestP || (priority === bestP && d < bestD)) { best = u; bestP = priority; bestD = d; }
    };
    for (const m of this.minions.values()) {
      consider(m, LANE_TARGET_PRIORITY[m.subKind] ?? LANE_TARGET_PRIORITY.caster);
    }
    for (const p of this.getPlayers().values()) {
      if (!p.alive || p.team === t.team) continue;
      consider({ id: p.id, kind: 'champion', team: p.team, x: p.footPos.x, z: p.footPos.z, alive: true, isChampion: true },
        LANE_TARGET_PRIORITY.champion);
    }
    return best;
  }

  #tickTowers(dt) {
    for (const t of this.towers) {
      if (!t.alive) continue;
      // Warming Up 重置
      if (t.warmT > 0) { t.warmT -= dt; if (t.warmT <= 0) t.warm = 0; }
      // 强制转火持续时间递减
      if (t.callT > 0) { t.callT -= dt; if (t.callT <= 0) t.callTarget = null; }
      // 强化护甲：附近无敌方小兵
      let near = false;
      for (const m of this.minions.values()) {
        if (m.team !== t.team && Math.hypot(m.x - t.x, m.z - t.z) <= L.TOWER_ARMOR_RADIUS) { near = true; break; }
      }
      t.armored = !near;
      t.atkT = Math.max(0, t.atkT - dt);
      const tgt = this.#towerTarget(t);
      t.targetId = tgt?.id || null;
      if (!tgt || t.atkT > 0) continue;
      t.atkT = L.TOWER_INTERVAL;
      const warmMul = 1 + t.warm;
      // 2026-12-11：英雄与小兵用不同基础伤害。原来共用 TOWER_DMG=88，
      // 暖满 220/发让玩家 4~5 发就死；英雄改 32（暖满 80/发），约 12 发才死。
      // 小兵仍 88 由塔正常清线，不动兵线手感。
      const isChamp = !!(tgt.isChampion || tgt.kind === 'champion');
      const base = isChamp && Number.isFinite(L.TOWER_CHAMPION_DMG)
        ? L.TOWER_CHAMPION_DMG : L.TOWER_DMG;
      const dmg = base * warmMul;
      const targetId = tgt.id;
      const team = t.team;
      // 2026-12-11：伤害从"开火帧"移到"弹道命中帧"。流星飞到目标那一刻才扣血，
      // 飞行途中目标若已死/离开，onArrive 里重新解析，活着的才结算。
      this.#fireShot(t, tgt, {
        onArrive: () => {
          const hit = this.#unitById(targetId);
          if (!hit) return;
          if (isChamp) {
            // 塔命中英雄：Warming Up +50% 叠加，上限 +150%，5s 重置
            t.warm = Math.min(L.TOWER_WARM_MAX, t.warm + L.TOWER_WARM_STEP);
            t.warmT = L.TOWER_WARM_RESET;
            this.onNpcHitPlayer(team, targetId, dmg, { kind: 'tower', name: '防御塔' });
          } else {
            this.damageNpc(hit, dmg, { id: t.id, team, fromTower: true });
          }
        },
      });
    }
  }

  #tickRelics(dt) {
    const players = this.getPlayers();
    for (const r of this.relics) {
      if (!r.active) {
        r.cd -= dt;
        if (r.cd <= 0) { r.active = true; r.root.visible = true; }
        continue;
      }
      r.crystal.rotation.y += dt * 1.4;
      // GLB 底座必须贴地，只让模型本体轻微浮动；程序化兜底仍按原高度浮动。
      const bob = Math.sin(this.elapsed * 2.6) * 0.12;
      if (r.crystal.userData.model) r.crystal.userData.model.position.y = bob;
      else r.crystal.position.y = 1.0 + bob;
      for (const p of players.values()) {
        if (!p.alive || p.team !== r.team) continue;
        const maxMp = p.maxMana || G.MANA_MAX;
        if (p.hp >= p.maxHp && (p.mana ?? maxMp) >= maxMp) continue;
        if (Math.hypot(p.footPos.x - r.x, p.footPos.z - r.z) > 2.2) continue;
        p.hp = Math.min(p.maxHp, p.hp + p.maxHp * L.RELIC_HEAL_PCT);
        // P0-6：血包同时回 15% 法力（房主端权威结算，客机由 arenaHp 同步）。
        p.mana = Math.min(maxMp, (p.mana ?? 0) + maxMp * G.RELIC_MANA_PCT);
        r.active = false; r.cd = L.RELIC_INTERVAL; r.root.visible = false;
        this.fx?.play?.('fxHeal2', r.x, 1.2, r.z, 0.9);
        break;
      }
    }
  }

  #tickVisuals(dt) {
    // 带骨骼小怪的行走/待机动画 + 炮弹投射物推进（纯视觉，房主客机都跑）。
    for (const m of this.mixers) m.update(dt);
    this.projectileFx?.update(dt);
    for (const [id, vis] of [...this.visuals]) {
      if (vis.dead) {
        // 死亡动作放完再回收视觉；位置停在死亡帧，血条先隐藏。
        vis.deadT -= dt;
        if (vis.deadT <= 0) this.#dropVisual(id);
        continue;
      }
      const u = this.minions.get(id) || this.towers.find((t) => t.id === id)
        || (id.startsWith('nx_') ? this.nexus[id.slice(3)] : null)
        || (id.startsWith('inh_') ? this.inhib[id.slice(4)] : null);
      if (!u) continue;
      vis.root.position.set(u.x, this.groundY, u.z);
      vis.bar.spr.position.x = u.x;
      vis.bar.spr.position.z = u.z;
      if (u.kind === 'minion') {
        // LOL 口径：有目标先转身对着目标，没目标按推进方向站正；转身速度有限，
        // 没转正之前 #tickMinions 不允许出手（不会侧身/背身空挥）。
        const want = u.heading ?? (u.sub > 0 ? 0 : Math.PI);
        const cur = vis.root.rotation.y;
        vis.root.rotation.y = cur + clamp(wrapAngle(want - cur),
          -L.MINION_TURN_RATE * dt, L.MINION_TURN_RATE * dt);
        u.renderHeading = vis.root.rotation.y;
        if (vis.actions) {
          if (vis.animLockT > 0) vis.animLockT -= dt;
          const seq = u.animSeq || 0;
          if (seq !== vis.animSeq) {
            vis.animSeq = seq;
            // 远程兵用 attack/attack2/attack3 三连轮播；近战兵仍是 attack1/attack2。
            const atkKey = vis.kind === 'caster'
              ? ['attack', 'attack2', 'attack3'][seq % 3]
              : (seq % 2 ? 'attack2' : 'attack1');
            this.#playMeleeAnim(vis, atkKey, false);
          } else if (vis.animLockT <= 0) {
            const moved = Math.hypot(u.x - (vis.lastX ?? u.x), u.z - (vis.lastZ ?? u.z)) > 0.02;
            this.#playMeleeAnim(vis, moved ? 'walk' : (vis.kind === 'caster' ? 'walk' : 'idle'), true);
          }
          vis.lastX = u.x; vis.lastZ = u.z;
        }
      }
      // 水晶被兵营破盾后失去护盾视觉（core 变色由 GLB 接管时可再细化）
    }
  }

  // ---------------------------------------------------------------- 网络快照

  #broadcast() {
    if (this.solo || !this.net) return;
    const mins = [];
    for (const m of this.minions.values()) {
      mins.push([m.id, m.team === 'blue' ? 0 : 1, subFlagOf(m.subKind),
        +m.x.toFixed(2), +m.z.toFixed(2), Math.round(m.hp), m.animSeq || 0]);
    }
    const tws = this.towers.map((t) => [t.idx, t.team === 'blue' ? 0 : 1, t.alive ? 1 : 0, Math.round(t.hp), t.warm]);
    this.sendSnapshot({
      t: 'arenaWave',
      wave: this.waveNo,
      minions: mins,
      towers: tws,
      nexus: [Math.round(this.nexus.blue.hp), Math.round(this.nexus.red.hp)],
      inhib: [this.inhib.blue.alive ? 1 : 0, this.inhib.red.alive ? 1 : 0],
      relics: this.relics.map((r) => r.active ? 1 : 0),
      // 炮弹发射事件（纯视觉重放，不参与伤害结算）；发完即清。
      shots: this.shotQueue.splice(0),
    });
  }

  /** 客机应用房主快照：只更新已有单位 + 增删小兵视觉。 */
  applySnapshot(s) {
    if (this.isHost || !s) return;
    if (Number.isFinite(s.wave)) this.waveNo = s.wave;
    // 重放房主这一帧的弹道（视觉层；伤害已由房主在命中帧权威结算并经快照同步血量）。
    // 第 11 位 'm' = 塔流星；第 12 位 targetId = 追踪目标（命中观感两端一致）；
    // 旧包没有这些位时按普通弹渲染，不破坏兼容。
    for (const q of (s.shots || [])) {
      const [fx, fy, fz, tx, ty, tz, color, size, arc, speed, kindFlag, targetId] = q;
      this.projectileFx?.fire({
        from: { x: fx, y: fy, z: fz }, to: { x: tx, y: ty, z: tz },
        color, size, arc: arc ?? 1.2, speed: speed ?? 30,
        // 'v' = 远程兵紫火球（2026-12-14），'m' = 塔流星，'b' = 普通激光。
        kind: kindFlag === 'm' ? 'meteor' : kindFlag === 'b' ? 'beam' : kindFlag === 'v' ? 'voidBolt' : '',
        getTarget: targetId ? this.#tracker(targetId) : null,
      });
    }
    const seen = new Set();
    for (const row of (s.minions || [])) {
      const [id, teamFlag, subFlag, x, z, hp, animSeq] = row;
      seen.add(id);
      let m = this.minions.get(id);
      if (!m) {
        const subKind = subKindOf(subFlag);
        const def = LANE_MINIONS[subKind];
        m = {
          id, team: teamFlag === 0 ? 'blue' : 'red', kind: 'minion', subKind,
          x, z, hp, maxHp: def.hp, alive: true, atkT: 0, retargetT: 0,
          targetId: null, callTarget: null, callT: 0, sub: teamFlag === 0 ? 1 : -1,
          tmpIgnore: new Map(), attackWaitT: 0, vel: { x: 0, z: 0 },
          heading: teamFlag === 0 ? 0 : Math.PI,
          animSeq: animSeq || 0,
        };
        this.minions.set(id, m);
        this.#addVisual(m, subKind);
      }
      m.x += (x - m.x) * 0.6;
      m.z += (z - m.z) * 0.6;
      m.hp = hp;
      m.animSeq = animSeq || 0;
      const vis = this.visuals.get(id);
      vis?.bar?.draw(m.hp / m.maxHp);
    }
    for (const [id, m] of [...this.minions]) {
      if (!seen.has(id)) {
        this.minions.delete(id);
        const vis = this.visuals.get(id);
        // 近战兵死亡：留一具播 death 的尸体，1.5s 后再回收（房主端同口径）。
        if (vis && isMeleeKind(m.subKind) && vis.actions?.death) this.#playMeleeDeath(vis);
        else if (vis) this.#dropVisual(id);
      }
    }
    for (const row of (s.towers || [])) {
      const [idx, teamFlag, alive, hp, warm] = row;
      const t = this.towers.find((q) => q.idx === idx && q.team === (teamFlag === 0 ? 'blue' : 'red'));
      if (!t) continue;
      t.alive = !!alive; t.hp = hp; t.warm = warm || 0;
      const vis = this.visuals.get(t.id);
      if (vis) vis.bar.draw(t.hp / t.maxHp);
    }
    if (Array.isArray(s.nexus)) {
      ['blue', 'red'].forEach((team, i) => {
        const nx = this.nexus[team];
        nx.hp = s.nexus[i] ?? nx.hp;
        this.visuals.get(nx.id)?.bar?.draw(nx.hp / nx.maxHp);
      });
    }
    if (Array.isArray(s.inhib)) {
      ['blue', 'red'].forEach((team, i) => {
        const alive = !!s.inhib[i];
        this.inhib[team].alive = alive;
        // 兵营一破，水晶护盾消失（客机同步）
        if (!alive) this.nexus[team].shielded = false;
        const vis = this.visuals.get(this.inhib[team].id);
        if (!alive && vis) {
          this.group.remove(vis.root, vis.bar.spr);
          this.visuals.delete(this.inhib[team].id);
        }
      });
    }
    if (Array.isArray(s.relics)) {
      this.relics.forEach((r, i) => { r.active = !!s.relics[i]; r.root.visible = r.active; });
    }
  }

  /** 供房主处理客机的 arenaLaneHit。 */
  handleLaneHit(e) {
    if (!this.isHost) return;
    const u = this.minions.get(e.target) || this.towers.find((t) => t.id === e.target)
      || (e.target.startsWith('nx_') ? this.nexus[e.target.slice(3)] : null)
      || (e.target.startsWith('inh_') ? this.inhib[e.target.slice(4)] : null);
    if (!u) return;
    const p = this.getPlayers().get(e.from);
    this.damageNpc(u, e.dmg || 0, p ? { id: p.id, team: p.team, kind: 'champion' } : null);
    // 玩家技能/普攻命中 NPC 同样触发仇恨联动（攻击敌方单位不接受「打小兵进仇恨」，
    // 但攻击敌方英雄触发 Call for Help，由 onChampionHit 单独处理）
  }

  /** 供 HUD：水晶血量、兵线数量、波次。 */
  laneData() {
    const me = this.teamOf?.get?.(this.myId) || null;
    const myTeam = me === 'blue' || me === 'red' ? me : 'blue';
    const foe = myTeam === 'blue' ? 'red' : 'blue';
    return {
      nexusHpMe: this.nexus[myTeam].hp / this.nexus[myTeam].maxHp,
      nexusHpFoe: this.nexus[foe].hp / this.nexus[foe].maxHp,
      inhibMe: this.inhib[myTeam].alive,
      inhibFoe: this.inhib[foe].alive,
      wave: this.waveNo,
      minionsMe: [...this.minions.values()].filter((m) => m.team === myTeam).length,
      minionsFoe: [...this.minions.values()].filter((m) => m.team === foe).length,
      towersMe: this.towers.filter((t) => t.team === myTeam && t.alive).length,
      towersFoe: this.towers.filter((t) => t.team === foe && t.alive).length,
    };
  }

  dispose() {
    this.disposed = true;
    this.scene.remove(this.group);
    for (const vis of this.visuals.values()) {
      vis.mixer?.stopAllAction();
      vis.bar.tex.dispose(); vis.bar.mat.dispose();
    }
    this.mixers.clear();
    this.shotQueue.length = 0;
    this.projectileFx?.dispose();
    this.projectileFx = null;
    this.group.traverse((o) => {
      o.geometry?.dispose?.();
      if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
      else o.material?.dispose?.();
    });
    this.group.clear();
    this.minions.clear();
    this.visuals.clear();
  }
}
