import * as THREE from 'three';
import { SKYFALL_ARENA, ARENA_BRUSH_ZONES } from '../data/arenaPvp.js';
import { loadProp, cloneProp } from './propLoader.js';
// 商店小屋 / 烽火台同属「建筑」，跟塔、水晶用同一套放大倍率，
// 否则英雄放大后这两件会明显偏小（视觉上和塔不在一个尺度体系里）。
import { BUILDING_SCALE } from './PvpLaneSystem.js';

/**
 * 嚎哭深渊（大乱斗单路地图）。
 *
 * 视觉（2026-12-10 重做，对齐 LOL Howling Abyss 参考图）：
 *   - 地面：程序化雪地贴图，中央一条石板路（CanvasTexture，无外部图片）
 *   - 草丛：hazard_kelp.glb 密铺成 6 坨（每方 3 坨），深蓝近地板色 + 地面阴影，触发 LOL 草丛隐身
 *   - 烽火：arena_brazier.glb 冰雪火盆塔（2026-12-12 换混元3D 模型）+ 暖光呼吸（无 Effekseer 火焰）
 *   - 冷色调：整体蓝紫冰雪氛围
 *
 * 玩法不变：单路沿 z 轴，蓝 -z / 红 +z；圆形边界碰撞 + 空的掩体列表
 * （原来的大岩石全删，不再有掩体）。接口与 BossArena 完全对齐。
 */

const KELP_URL = '/models/hazards/hazard_kelp.glb';
const TORCH_URL = '/models/props/arena_brazier.glb'; // 2026-12-12 换混元3D 冰雪烽火台；仍不挂火焰，只留暖光
const SHOP_HUT_URL = '/models/props/arena_shop_hut.glb'; // 2026-12-13 换混元3D 商店小屋；命中盒/光环保留
const ICE_DOME_URL = '/models/props/arena_ice_dome.glb';
const FLOOR_Y = 0.45; // 必须明显高于水面，否则和 y=0 的水面 z-fighting → 整屏闪
const LANE_HALF = 9; // 石板路半宽（兵线 ±7 加余量；布景摆位沿用）
// 2026-12-15 A2：石板路视觉收窄到 ±7.2、路沿贴近兵线边界（可走区仍由 LANE_HALF_WIDTH 判定）。
const LANE_VISUAL_HALF = 7.2;

function makeIceDome(radius, height) {
  const geo = new THREE.SphereGeometry(radius, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 1 + 0.1 * Math.sin(v.x * 1.7 + v.z * 1.1) + 0.06 * Math.cos(v.z * 2.3 - v.x * 0.9);
    v.x *= k; v.z *= k; pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xdce9f8, emissive: 0x7fa6cc, emissiveIntensity: 0.2, roughness: 0.42, metalness: 0.05, transparent: true, opacity: 0.9 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.y = height / radius;
  return mesh;
}

/** 草丛地面阴影贴图：软边黑圆，贴在海草根部下方，让密铺的草有落地感。 */
function makeBrushShadowTexture(size = 128) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.05, size / 2, size / 2, size * 0.5);
  g.addColorStop(0, 'rgba(8,20,36,0.5)');
  g.addColorStop(0.6, 'rgba(8,20,36,0.22)');
  g.addColorStop(1, 'rgba(8,20,36,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 商店招牌：深底金字「装备商店」，CanvasTexture，不依赖外部图片。 */
function makeShopSignTexture(text = '装备商店') {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createLinearGradient(0, 0, 0, 160);
  g.addColorStop(0, '#123038');
  g.addColorStop(1, '#06171c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = '#d9b96a';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 144);
  ctx.strokeStyle = 'rgba(217,185,106,.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, 476, 124);
  ctx.fillStyle = '#ffe6a8';
  ctx.font = 'bold 74px "Microsoft YaHei", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(255,214,140,.55)';
  ctx.shadowBlur = 18;
  ctx.fillText(text, 256, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 雪地贴图：冷蓝白雪底 + 冰晶噪声 + 雪堆明暗。 */
function makeSnowTexture(size = 512) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#cddbe8';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 8 + Math.random() * 30;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(150,178,205,0.16)' : 'rgba(255,255,255,0.30)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(Math.random() * size, Math.random() * size, 1.2, 1.2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 7);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 石板路贴图：冷灰蓝方石 + 深色勾缝 + 冰霜斑，沿 z 方向重复铺满。 */
function makeLaneStoneTexture(size = 512) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#5c6e86';
  ctx.fillRect(0, 0, size, size);
  const cell = size / 4;
  for (let row = 0; row < 4; row++) {
    const off = (row % 2) * cell * 0.5;
    for (let col = -1; col < 5; col++) {
      const x = col * cell + off;
      const y = row * cell;
      const tone = 118 + Math.floor(Math.random() * 32);
      ctx.fillStyle = `rgb(${tone},${tone + 12},${tone + 26})`;
      ctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 3.5, y + 3.5, cell - 7, cell - 7);
      ctx.fillStyle = 'rgba(24,40,62,0.22)';
      ctx.fillRect(x + 2, y + cell - 7, cell - 4, 5);
    }
  }
  for (let i = 0; i < 380; i++) {
    ctx.fillStyle = `rgba(226,238,248,${0.05 + Math.random() * 0.16})`;
    ctx.beginPath();
    ctx.ellipse(Math.random() * size, Math.random() * size,
      6 + Math.random() * 22, 4 + Math.random() * 14, Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export class ArenaPvpArena {
  constructor(scene, fx = null) {
    this.scene = scene;
    this.fx = fx;
    this.def = SKYFALL_ARENA;
    this.radius = SKYFALL_ARENA.radius;
    this.floorY = FLOOR_Y;
    this.gates = [[0, 0], [0, 0]];
    this.gateY = [FLOOR_Y, FLOOR_Y];
    this.gateWidth = 10;
    this.startWidth = 20;
    this.arcTotal = 0;
    // Game 每帧读这些字段做「跳水/高架/开阔」判断；本图全为空实现，
    // 缺一个都会在某些模式下抛 undefined。
    this.footBallTarget = null;
    this.dives = [];
    this.shortcuts = [];

    // 掩体碰撞：大岩石全删，列表留空（constrain 仍遍历它，空数组安全）。
    this.rocks = [];

    // Game 每帧读的其它兼容字段
    this.dives = [];
    this.overpass = false;
    this.openTrack = false;
    this.gateHeights = null;
    this.faults = [];
    this.mechColliders = [];
    this.decorColliders = [];
    this.shoreColliders = [];

    this.group = new THREE.Group();
    this.group.name = 'arenaPvpArena';
    scene.add(this.group);

    this.disposed = false;
    // 环境伤害区：本图无火箭炮灼烧区，留空数组供 ArenaPvpMode 读取。
    this.hazards = [];
    this.hazardFx = null;
    this.hazardT = 0;
    this.braziers = [];
    // LOL 草丛：每方 3 坨，触发区与视觉共用这份数据（两端一致，无需网络字段）
    this.brushZones = ARENA_BRUSH_ZONES;
    this.brushMeshes = [];
    this._shadowTex = null;
    // 泉水商店（2026-12-13）：两端基地各一套，鼠标悬停高亮、左键点击开店
    this.shopHits = [];
    this.shopSpots = {};
    this.#buildBase();
    this.#buildFountainShop();
    this.#loadDecor();
  }

  // ---------------------------------------------------------------- 基础地形

  #buildBase() {
    const R = this.radius;
    // 雪地地面
    // 2026-12-15 A2 场景压暗提对比：雪地压成冷蓝灰（LoL 嚎哭深渊夜色），石板路保持相对亮一档。
    const snowTex = makeSnowTexture();
    this.floorMat = new THREE.MeshStandardMaterial({
      color: snowTex ? 0x8fa2ba : 0x8799b0,
      map: snowTex || undefined,
      roughness: 0.95, metalness: 0.02,
    });
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(R, 64), this.floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = FLOOR_Y;
    this.floor.receiveShadow = true;
    this.group.add(this.floor);

    // 中央石板路：沿 z 轴的长条，两端盖住出生点/塔/水晶。
    const stoneTex = makeLaneStoneTexture();
    if (stoneTex) stoneTex.repeat.set(1.2, 11);
    this.laneMat = new THREE.MeshStandardMaterial({
      color: stoneTex ? 0xd6e2f0 : 0xa9b9cc,
      map: stoneTex || undefined,
      roughness: 0.88, metalness: 0.03,
    });
    const laneLen = R * 2 + 6;
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(LANE_VISUAL_HALF * 2, laneLen), this.laneMat);
    lane.rotation.x = -Math.PI / 2;
    lane.position.y = FLOOR_Y + 0.012; // 略高于雪地，避免 z-fighting
    lane.receiveShadow = true;
    this.group.add(lane);
    this.laneMesh = lane;

    // 岛体侧壁：冰岩色，从地面往下收
    this.rimMat = new THREE.MeshStandardMaterial({
      color: 0x4d607b, roughness: 0.9, metalness: 0.04,
    });
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(R, R * 0.72, 7, 48, 1, true),
      this.rimMat,
    );
    rim.position.y = FLOOR_Y - 3.65;
    rim.receiveShadow = true;
    this.rimMesh = rim;
    this.group.add(rim);

    const bottom = new THREE.Mesh(new THREE.CircleGeometry(R * 0.72, 48), this.rimMat);
    bottom.rotation.x = Math.PI / 2;
    bottom.position.y = FLOOR_Y - 7;
    this.bottomMesh = bottom;
    this.group.add(bottom);

    // 路两侧的矮石沿：把石板路和雪地区分开，纯视觉不参与碰撞。2026-12-15 收到贴近 14m 可走带。
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x6c82a0, roughness: 0.9 });
    for (const sx of [-1, 1]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, laneLen), curbMat);
      curb.position.set(sx * (LANE_VISUAL_HALF + 0.15), FLOOR_Y + 0.17, 0);
      this.group.add(curb);
    }
  }

  // ---------------------------------------------------------------- 泉水商店
  /**
   * 两端基地的泉水 + 商店摊位（仿 LOL 大乱斗：商店在泉水旁，点它才开商店）。
   * 2026-12-13 用户要求：混元3D 专属 GLB 到位后替换本程序化摊位，
   * 现在的造型只做「可辨认 + 可点击」，不追求最终精度。
   */
  #buildFountainShop() {
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.86 });
    const cloth = new THREE.MeshStandardMaterial({
      color: 0x1f6f78, roughness: 0.72, emissive: 0x0b2a2e, emissiveIntensity: 0.35,
    });
    const signTex = makeShopSignTexture();

    for (const team of ['blue', 'red']) {
      const sign = team === 'blue' ? -1 : 1; // 蓝方 -z / 红方 +z
      const x = 9.4 * sign * -1; // 蓝 +x、红 -x，180° 对称
      const fz = sign * 44.4;
      const sz = sign * 48.4;

      // 泉水池程序化造型（石盆 + 金环 + 水面 + 光柱）2026-12-13 按用户要求整组删除，
      // 保留 x/z 坐标只做商店开启距离判定，视觉上不残留任何几何体。

      // 商店小屋（2026-12-13 换混元3D GLB）：程序化摊位已删，
      // 保留招牌/暖光/悬停反馈的可控材质，GLB 异步补上后整摊仍可点。
      // 整摊（含招牌、灯位）统一乘 BUILDING_SCALE，和放大后的塔保持同一尺度。
      const stall = new THREE.Group();
      stall.position.set(x, FLOOR_Y, sz);
      stall.rotation.y = sign > 0 ? Math.PI : 0;
      stall.scale.setScalar(BUILDING_SCALE);
      const signMat = new THREE.MeshBasicMaterial({
        map: signTex || undefined, transparent: true, opacity: 0.88,
        color: signTex ? 0xffffff : 0xffe6a8, side: THREE.DoubleSide,
      });
      const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.66), signMat);
      signMesh.position.set(0, 3.55, 1.22);
      stall.add(signMesh);
      // 点光不随 group.scale 变（distance/intensity 是光源自身属性），单独乘倍率。
      const lampLight = new THREE.PointLight(0xffb066, 0.95, 8 * BUILDING_SCALE, 2);
      lampLight.position.set(0, 2.5, 1.0);
      stall.add(lampLight);
      cloneProp(SHOP_HUT_URL, 4.2, { by: 'height' }).then((hut) => {
        if (!this.disposed) {
          hut.userData.arenaShopHut = true;
          stall.add(hut);
        }
      }).catch(() => {
        // GLB 没到位时留一个可辨认兜底，点击/悬停逻辑不依赖模型本体。
        const fallback = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.0, 3.0), wood);
        fallback.position.y = 1.5;
        stall.add(fallback);
      });
      this.group.add(stall);

      // 悬停光环（默认隐藏）：半径贴着放大后的摊位占地
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(2.35 * BUILDING_SCALE, 2.95 * BUILDING_SCALE, 36),
        new THREE.MeshBasicMaterial({
          color: 0xffd98a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, FLOOR_Y + 0.05, sz);
      ring.visible = false;
      this.group.add(ring);

      // 可点命中盒：不渲染但可被射线命中（整摊 + 招牌都算）
      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(4.8 * BUILDING_SCALE, 3.6 * BUILDING_SCALE, 4.2 * BUILDING_SCALE),
        new THREE.MeshBasicMaterial({
          transparent: true, opacity: 0, depthWrite: false, colorWrite: false,
        }),
      );
      hit.position.set(x, FLOOR_Y + 1.8 * BUILDING_SCALE, sz);
      hit.userData.arenaShop = team;
      this.group.add(hit);
      this.shopHits.push(hit);

      this.shopSpots[team] = {
        x, z: fz, stall, ring, signMat, cloth, lampLight,
      };
    }
  }

  /** 泉水中心（商店开启距离判定用）。 */
  shopPoint(team) {
    const spot = this.shopSpots?.[team === 'red' ? 'red' : 'blue'];
    return spot ? { x: spot.x, z: spot.z } : null;
  }

  /** 悬停高亮：范围内金色实光，太远灰光提示。 */
  setShopHover(team, near = true) {
    for (const key of Object.keys(this.shopSpots || {})) {
      const sp = this.shopSpots[key];
      const on = key === team;
      sp.ring.visible = on;
      sp.ring.material.opacity = on ? (near ? 0.9 : 0.32) : 0;
      sp.ring.material.color.set(near ? 0xffd98a : 0x7f9ea6);
      sp.lampLight.intensity = on ? (near ? 1.0 : 0.62) : 0.5;
      sp.cloth.emissiveIntensity = on ? (near ? 0.95 : 0.55) : 0.35;
      sp.signMat.opacity = on ? 1 : 0.88;
    }
  }

  // ---------------------------------------------------------------- 布景

  #place(root, { x, z, y = FLOOR_Y, ry = 0, tilt = 0, tiltZ = 0, scale = 1, tag = null }) {
    if (!root) return;
    const holder = new THREE.Group();
    holder.add(root);
    if (tag) holder.userData.__arenaDecor = tag;
    holder.position.set(x, y, z);
    holder.rotation.y = ry;
    holder.rotation.x = tilt;
    holder.rotation.z = tiltZ;
    holder.scale.setScalar(scale);
    this.group.add(holder);
    return holder;
  }

  async #prop(url, target, by = 'max') {
    try { return await cloneProp(url, target, { by }); } catch { return null; }
  }

  async #loadDecor() {
    const R = this.radius;
    await Promise.all([
      loadProp(KELP_URL).catch(() => null),
      loadProp(TORCH_URL).catch(() => null),
      loadProp(ICE_DOME_URL).catch(() => null),
    ]);
    if (this.disposed) return;
    this._shadowTex = makeBrushShadowTexture();
    try {
      // 1) 圆顶冰丘（对齐参考图）：半透明白色半球浮在冰面，下半沉入冰里。
      //    左右各 2 块、x 镜像求匀称，z 错开不死板；大小随机。避开中路与塔/水晶。
      const iceSpots = [];
      for (const side of [-1, 1]) {
        let placed = 0;
        let guard = 0;
        while (placed < 2 && guard++ < 400) {
          const x = side * (LANE_HALF + 4 + Math.random() * (R - LANE_HALF - 12));
          const z = (Math.random() * 2 - 1) * (R - 10);
          if (Math.hypot(x, z) > R - 5) continue;
          if (iceSpots.some((s) => Math.hypot(s.x - x, s.z - z) < 9)) continue;
          iceSpots.push({ x, z, r: 3.2 + Math.random() * 2.6, h: 1.6 + Math.random() * 1.4 });
          placed++;
        }
      }
      for (const spot of iceSpots) {
        if (this.disposed) return;
        let dome = null;
        try {
          dome = await cloneProp(ICE_DOME_URL, spot.r * 2, { by: 'max' });
        } catch { dome = null; }
        if (dome) {
          // cloneProp 把底部贴在 y=0；原雪顶冰丘高度/宽度比约 0.64，按目标高度压扁到参考图那种矮冰丘
          dome.updateMatrixWorld(true);
          const h0 = new THREE.Box3().setFromObject(dome).getSize(new THREE.Vector3()).y;
          dome.scale.y *= spot.h / Math.max(0.01, h0);
          dome.updateMatrixWorld(true);
          const base = new THREE.Box3().setFromObject(dome);
          dome.position.y -= base.min.y;
          this.#place(dome, {
            x: spot.x, z: spot.z, y: FLOOR_Y - spot.h * 0.12,
            ry: Math.random() * Math.PI * 2, tag: 'ice',
          });
        } else {
          const fallback = makeIceDome(spot.r, spot.h);
          // 底部沉入冰面：球体原点在赤道，抬到 FLOOR_Y - h*0.28 让下缘埋进雪里
          this.#place(fallback, {
            x: spot.x, z: spot.z, y: FLOOR_Y - spot.h * 0.28,
            ry: Math.random() * Math.PI * 2, tag: 'ice',
          });
        }
      }

      // 2) LOL 草丛：每方 3 坨密铺海草，深蓝近地板色 + 地面阴影贴图。
      const shadowGeo = new THREE.PlaneGeometry(1, 1);
      for (const zone of this.brushZones) {
        const patch = new THREE.Mesh(
          new THREE.CircleGeometry(zone.r * 1.02, 24),
          new THREE.MeshBasicMaterial({
            color: 0x183658, transparent: true, opacity: 0.42,
            depthWrite: false, side: THREE.DoubleSide,
          }),
        );
        patch.rotation.x = -Math.PI / 2;
        patch.position.set(zone.x, FLOOR_Y + 0.018, zone.z);
        this.group.add(patch);
        this.brushMeshes.push(patch);
        // 加密：每坨 20 株，但压低高度、铺开半径，避免糊成一根挡视线的柱子
        for (let j = 0; j < 20; j++) {
          const obj = await this.#prop(KELP_URL, 1.15 + Math.random() * 0.55, 'height');
          if (this.disposed) return;
          if (!obj) continue;
          obj.traverse((o) => {
            if (!o.isMesh || !o.material) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              if (!m || m.userData.__brushTint) continue;
              m.userData.__brushTint = true;
              if (m.color) m.color.lerp(new THREE.Color(0x2d5a86), 0.72); // 深蓝近地板，保留一点青
            }
          });
          const ang = Math.random() * Math.PI * 2;
          const rr = Math.sqrt(Math.random()) * zone.r * 0.92;
          const px = zone.x + Math.cos(ang) * rr;
          const pz = zone.z + Math.sin(ang) * rr;
          this.#place(obj, {
            x: px, z: pz,
            ry: Math.random() * Math.PI * 2,
            tilt: (Math.random() - 0.5) * 0.2, tiltZ: (Math.random() - 0.5) * 0.2,
            tag: 'brushKelp',
          });
          // 根部软阴影：贴地图，让密草有落地层次（不依赖 shadowMap）
          if (this._shadowTex) {
            const sh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({
              map: this._shadowTex, transparent: true, depthWrite: false,
              opacity: 0.85, side: THREE.DoubleSide,
            }));
            sh.rotation.x = -Math.PI / 2;
            sh.position.set(px, FLOOR_Y + 0.02, pz);
            sh.scale.setScalar(1.6 + Math.random() * 0.7);
            sh.userData.__arenaDecor = 'brushShadow';
            this.group.add(sh);
          }
        }
      }

      // 3) 烽火台：lighthouse.glb 灯塔塔身 + 暖光呼吸。
      //    2026-12-11 用户要求取消火焰（太卡）：不再挂 fxFireBurst，只留点光呼吸；
      //    路沿外 2.2m 不压草丛触发区。2026-12-13 按建筑倍率同步放大，
      //    否则英雄放大后这排火盆只剩腰高（原来 5.4m ≈ 5.9 个旧英雄身高）。
      const torchH = 5.4 * BUILDING_SCALE;
      for (const side of [-1, 1]) {
        for (const z of [-30, -16, -2, 12, 26]) {
          const x = side * (LANE_HALF + 2.2);
          const obj = await this.#prop(TORCH_URL, torchH, 'height');
          if (this.disposed) return;
          if (!obj) continue;
          this.#place(obj, { x, z, ry: Math.random() * Math.PI * 2, tag: 'torch' });
          // 2026-12-15 A2：暖光加强（暗场里靠火盆暖光做冷暖对比），仍不挂 Effekseer 火焰。
          const glow = new THREE.PointLight(0xff9648, 1.25, 9 * BUILDING_SCALE, 2);
          glow.position.set(x, FLOOR_Y + 4.6 * BUILDING_SCALE, z);
          this.group.add(glow);
          this.braziers.push({ glow, seed: Math.random() * 10, x, z, side });
        }
      }
    } catch {
      // 单个布景失败不影响可玩性
    }
  }

  /** 暖光轻微呼吸（2026-12-11 起不再挂 Effekseer 火焰，10 个常驻特效太卡）。 */
  #updateBraziers(dt) {
    for (const b of this.braziers) {
      b.seed += dt;
      b.glow.intensity = 1.18 + Math.sin(b.seed * 5.5) * 0.24;
    }
  }

  // ---------------------------------------------------------------- 接口

  spawnTransform(index, count = 1) {
    const list = this.def.spawns;
    const i = ((index % list.length) + list.length) % list.length;
    return { ...list[i] };
  }

  /** 圆形边界 + 掩体推出（本图掩体为空，只做边界）。 */
  constrain(boat) {
    if (!boat) return;
    const limit = this.radius - 1.2;
    const d = Math.hypot(boat.pos.x, boat.pos.z);
    if (d > limit && d > 1e-4) {
      boat.pos.x *= limit / d;
      boat.pos.z *= limit / d;
      if (boat.vel) { boat.vel.x *= 0.4; boat.vel.y *= 0.4; }
    }
    for (const r of this.rocks) {
      const dx = boat.pos.x - r.x;
      const dz = boat.pos.z - r.z;
      const dd = Math.hypot(dx, dz);
      const min = (r.r || 2) + 1.0;
      if (dd < min && dd > 1e-4) {
        boat.pos.x = r.x + (dx / dd) * min;
        boat.pos.z = r.z + (dz / dd) * min;
      }
    }
  }

  // ---- BossArena 兼容的空实现 ----
  applyMechs() {}
  updateCoaster() {}
  keepAfterFinishLine() {}
  checkGate() { return false; }
  progress() { return 0; }
  totalProgressUnits() { return 1; }
  gatePos() { return { x: 0, z: 0 }; }
  nearestGate() { return 0; }
  diveHeightAt() { return FLOOR_Y; }
  surfaceYAt() { return FLOOR_Y; }
  isWrongWay() { return false; }
  aiShortcutTarget() { return null; }
  updateVisual() {}
  updateMechs(dt) { this.#updateBraziers(dt || 0.016); }

  dispose() {
    this.disposed = true;
    this.scene?.remove(this.group);
    this.group.traverse((o) => {
      o.geometry?.dispose?.();
      if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
      else o.material?.dispose?.();
    });
    this.group.clear?.();
    this._shadowTex?.dispose?.();
    this._shadowTex = null;
  }
}
