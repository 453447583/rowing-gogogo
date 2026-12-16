import { astralMap, bandGeometry, runeBand } from './AstralArt.js';
import * as THREE from 'three';
import { loadEffectTexture } from './effectTextures.js';

// 技能雪片贴图：六角雪花（中心实、六条短臂），比暴风雪降雪那张柔边圆点更“实”。
// 柔边圆点被喷到近景会放大成糊在屏幕上的白团，而六角形哪怕放大也还是雪片。
let flakeSprite = null;
function getFlakeSprite() {
  if (flakeSprite) return flakeSprite;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.translate(size / 2, size / 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.fillStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const arm = (r0, r1, ang) => {
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
      ctx.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
      ctx.stroke();
    };
    arm(4, 18, a);
    // 小枝晶：远看是一粒，凑近才看出是雪花
    arm(10, 14, a + 0.6);
    arm(10, 14, a - 0.6);
  }
  ctx.beginPath();
  ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
  ctx.fill();
  flakeSprite = new THREE.CanvasTexture(canvas);
  flakeSprite.colorSpace = THREE.SRGBColorSpace;
  return flakeSprite;
}

// BOSS 技能的程序化粒子特效：直接用 effects 目录里现成的贴图
// （Flame01 / Thunder01 / Cloud01 / Splash01），不再复用“烟花”爆炸。
const TEX = {
  flame: '/effects/Basic/Texture/Flame01.png',
  thunder: '/effects/Basic/Texture/Thunder01.png',
  cloud: '/effects/Basic/Texture/Cloud01.png',
  splash: '/effects/Basic/Texture/Splash01.png',
  spark: '/effects/Basic/Texture/Particle01.png',
};

function combatTexture(visual) {
  switch (visual) {
    case 'ice': return 'snow';
    case 'water': return 'spray';
    case 'blood': return 'mist';
    case 'thunder': return 'fork';
    case 'holy': return 'glint';
    default: return 'flame';
  }
}

const PALETTE = {
  fire: { color: 0xff8a33, tint: 0xffd08a, size: 3.2, speed: 20 },
  ice: { color: 0x9fe8ff, tint: 0xffffff, size: 2.6, speed: 13 },
  thunder: { color: 0xa9c9ff, tint: 0xffffff, size: 2.4, speed: 26 },
  water: { color: 0x74d7ff, tint: 0xd8fbff, size: 2.8, speed: 15 },
  // 第四关血魔：吸取/瞬移/全屏血幕统一用暗红，和第三关的冰蓝彻底区分
  blood: { color: 0xc81f3c, tint: 0xff7d92, size: 2.9, speed: 18 },
  // 第五关传令官：圣裁圣光用金橙色，和火焰的橙、雷霆的冷白都拉开
  holy: { color: 0xffc84a, tint: 0xfff0bc, size: 2.8, speed: 17 },
};

/**
 * 技能视觉层：喷火 / 冰霜 / 闪电 / 水花。
 * 只负责画面表现，不参与任何命中判定。
 */
export class SkillFx {
  constructor(scene, { combat = false } = {}) {
    this.combat = combat;
    this.scene = scene;
    this.loader = new THREE.TextureLoader();
    this.tex = {};
    for (const [key, url] of Object.entries(TEX)) {
      this.tex[key] = loadEffectTexture(this.loader, url);
    }
    // 雪花用六角雪片贴图：喷出去是一粒一粒的雪，不再是 Cloud01 那种糊成一片的雾
    this.tex.snow = getFlakeSprite();
    if (combat) {
      for (const name of ['pyre','rime','glint','spray','trail','flare','plume','veil','fault']) this.tex[name] = astralMap(name);
      const art = '/effects/EffectMaterials/Textures/';
      this.tex.fork = this.loader.load(art + 'tx_lightning06_128x256.png');
      this.tex.mist = this.loader.load(art + 'tx_smoke02_256.png');
      this.tex.shear = this.loader.load(art + 'tx_trail03_256.png');
      this.tex.fissure = this.loader.load(art + 'tx_crack02_256.png');
      this.tex.cinder = this.loader.load(art + 'tx_crack01_256.png');
      this.tex.spark = this.tex.glint;
      this.tex.flame = this.tex.pyre;
      this.tex.cloud = this.tex.mist;
    }
    this.particles = [];
    this.streams = [];
    this.charges = [];
    this.bolts = [];
    this.flashes = [];
    // 第四关专属：吸取漩涡 / 水柱 / 扩散浪
    this.vortices = [];
    this.pillars = [];
    this.waves = [];
    // 守护领域：贴地金色圆盘（薄透、低频，只标范围不挡角色）
    this.fields = [];
    // D1/D2（2026-12-15）：命中元素层（斩击弧 / 魔法星 / 冰碎）与技能拖尾残留
    this.shapes = [];
    this._starTex = null;
    this.maxShapes = 36;
  }

  /** 四芒星贴图（魔法星命中层）：只生成一次，透明底 + 白芯，用材质 color 染色。 */
  #starTexture() {
    if (this._starTex) return this._starTex;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.translate(size / 2, size / 2);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.85)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? 30 : 8;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._starTex = tex;
    return tex;
  }

  /**
   * D2 受击点元素层：按伤害类型/元素叠一层可辨形状（不参与判定）。
   * kind = 'slash'（赤金斩击弧）/ 'star'（暗紫/圣光魔法星）/ 'shatter'（冰碎）。
   * 数量超上限直接跳过，保证 5v5 团战不糊屏。
   */
  hitShape(kind, { x, y = 1.25, z, color = 0xffd28a, scale = 1 } = {}) {
    if (this.shapes.length >= this.maxShapes) return;
    const k = String(kind || 'star');
    if (this.combat) {
      this.impact(k === 'shatter' ? 'ice' : k === 'slash' ? 'thunder' : 'holy', x, y, z, scale * 1.9);
      return;
    }
    if (k === 'slash') {
      const geo = new THREE.TorusGeometry(1, 0.075, 5, 20, Math.PI * 1.12);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffe6b8, transparent: true, opacity: 0.9, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(-Math.PI / 2 + 0.55, 0, Math.random() * Math.PI * 2);
      mesh.scale.setScalar(1.15 * scale);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.shapes.push({ kind: 'slash', mesh, t: 0, life: 0.2, base: 1.15 * scale, color });
      return;
    }
    if (k === 'shatter') {
      // 一次冰碎是 6 个碎片，按剩余额度截断，保证 shapes 永远不超过 maxShapes
      const shards = Math.min(6, this.maxShapes - this.shapes.length);
      for (let i = 0; i < shards; i++) {
        const geo = new THREE.OctahedronGeometry(0.14, 0);
        const mat = new THREE.MeshBasicMaterial({
          color: i % 2 ? 0xffffff : color, transparent: true, opacity: 0.95,
          depthWrite: false, blending: THREE.AdditiveBlending,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x + (Math.random() - 0.5) * 0.5, y + (Math.random() - 0.5) * 0.4,
          z + (Math.random() - 0.5) * 0.5);
        const a = (i / 6) * Math.PI * 2 + Math.random() * 0.4;
        const sp = (3.2 + Math.random() * 2.4) * scale;
        this.scene.add(mesh);
        this.shapes.push({
          kind: 'shard', mesh, t: 0, life: 0.3 + Math.random() * 0.1,
          vx: Math.sin(a) * sp, vy: 1.2 + Math.random() * 2.0, vz: Math.cos(a) * sp,
          base: 0.8 * scale + Math.random() * 0.5,
        });
      }
      return;
    }
    // star：面向相机的四芒星 Sprite（正反都不闪）
    const mat = new THREE.SpriteMaterial({
      map: this.#starTexture(), color, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const spr = new THREE.Sprite(mat);
    spr.position.set(x, y, z);
    spr.scale.setScalar(2.0 * scale);
    this.scene.add(spr);
    this.shapes.push({
      kind: 'star', spr, mesh: spr, t: 0, life: 0.24, base: 2.0 * scale,
      rot: (Math.random() - 0.5) * 2.2,
    });
  }

  /** D1 弹道拖尾：沿飞行轨迹补低量元素粒子（token 来自技能表 fx.trail）。 */
  trail(token, { x, y = 1.2, z } = {}) {
    const cfg = {
      frostTrail: { tex: 'snow', color: 0xdff8ff, size: 0.32, vy: -0.6, grow: 0.2, life: 0.34 },
      shadowTail: { tex: 'spark', color: 0xc9a2ff, size: 0.42, vy: 0.4, grow: 0.6, life: 0.3 },
      bladeTail: { tex: 'flame', color: 0xffcf6b, size: 0.36, vy: 0.5, grow: 0.4, life: 0.28 },
      holyTrail: { tex: 'spark', color: 0x9dffd0, size: 0.38, vy: 0.6, grow: 0.5, life: 0.32 },
      goldTail: { tex: 'spark', color: 0xffd166, size: 0.4, vy: 0.5, grow: 0.5, life: 0.3 },
    }[token];
    if (!cfg) return;
    this.#push({
      tex: cfg.tex, color: cfg.color, size: cfg.size * (0.75 + Math.random() * 0.5),
      x: x + (Math.random() - 0.5) * 0.35, y: y + (Math.random() - 0.5) * 0.3,
      z: z + (Math.random() - 0.5) * 0.35,
      vx: (Math.random() - 0.5) * 1.6, vy: cfg.vy + Math.random() * 0.5,
      vz: (Math.random() - 0.5) * 1.6, life: cfg.life * (0.8 + Math.random() * 0.4),
      t: 0, grow: cfg.grow,
    });
  }

  /** D1 命中残留：按 token 留一圈短促元素残迹（元素色，低量；ring 不做常驻）。 */
  residueToken(token, { x, z, scale = 1, color = null } = {}) {
    const map = {
      shadowMist: { visual: 'blood', count: 7, up: 2.2, radius: 0.55 },
      frostMist: { visual: 'ice', count: 9, up: 2.6, radius: 0.6 },
      bladeEmbers: { visual: 'fire', count: 7, up: 2.8, radius: 0.5 },
      holyBloom: { visual: 'holy', count: 8, up: 2.6, radius: 0.55 },
      goldDust: { visual: 'holy', count: 7, up: 2.2, radius: 0.5 },
    }[token];
    if (!map) return;
    this.ringBurst(map.visual, {
      x, z, radius: map.radius * Math.max(0.6, scale), count: map.count,
      up: map.up, ring: false, color: color ?? null,
    });
  }

  #sprite(kind, color, size, opacity = 1) {
    const mat = new THREE.SpriteMaterial({
      map: this.tex[kind] || this.tex.spark,
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      // 雪片走普通混合：加法混合会把白雪花叠成一团发光雾，反而更像“雾”
      blending: ['snow', 'mist', 'flame', 'rime'].includes(kind) && (this.combat || kind === 'snow') ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.setScalar(size);
    return sprite;
  }

  /**
   * 持续喷吐：从 (x,y,z) 沿 (dx,dz) 方向喷出锥形粒子流。
   * 粒子速度按 range 反推，保证真的能喷到 range 处（考虑阻力衰减），
   * 而不是在发射点附近糊一圈。
   */
  cone(visual, {
    x, y, z, dx, dz, angle = 55, range = 26, duration = 0.8,
  }) {
    const p = PALETTE[visual] || PALETTE.fire;
    const icy = visual === 'ice';
    // 阻力让实际位移约为 v0*0.38，所以 v0 ≈ range*2.6（雪片轻，喷得稍慢）
    const speed = Math.min(160, Math.max(24, range * (icy ? 2.0 : 2.6)));
    this.streams.push({
      visual, x, y, z, dx, dz,
      half: (angle * Math.PI) / 180 / 2,
      range, t: 0, duration, rate: this.combat ? (icy ? 145 : 74) : icy ? 320 : 150, acc: 0,
      color: icy ? 0xeaf8ff : p.color, size: icy ? 0.34 : p.size, speed,
      // 雪片要“一粒一粒”落下去，不能像云一样越吹越大
      grow: icy ? 0.08 : 2.4,
      life: Math.min(0.95, Math.max(0.42, range / Math.max(1, speed) * 1.55)),
      tex: this.combat ? combatTexture(visual) : icy ? 'snow' : 'flame',
    });
  }

  /** 蓄力：粒子从四周向一点汇聚，读起来就是“在攒这一招” */
  charge(visual, { x, y, z, duration = 1.2, radius = 4 }) {
    this.charges.push({ visual, x, y, z, radius, t: 0, duration, rate: 80, acc: 0 });
  }

  /**
   * 命中火星：一小撮向上迸发、带重力的火星。
   * 玩家技能打中 BOSS 的"打中了"反馈就走这里——
   * 视觉主体交给 effekseer，这里只补一撮 three.js 粒子，不再画光圈。
   */
  sparks({ x, y, z, color = 0xffd28a, count = 14, up = 7, spread = 5 }) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = spread * (0.5 + Math.random());
      this.#push({
        tex: 'spark', color, size: (this.combat ? .55 : 1) * (1.1 + Math.random() * .9),
        x, y, z,
        vx: Math.sin(a) * sp, vy: up * (0.5 + Math.random()), vz: Math.cos(a) * sp,
        life: 0.28 + Math.random() * 0.22, t: 0,
      });
    }
  }

  /** 扩散粒子。怪物和海克斯的命中闪光与地面预警分开。
   *  color：可选覆盖色，变身演出用它强制上元素色（冰/雷的默认白会把演出洗白） */
  ringBurst(visual, { x, z, radius = 16, count = 48, up = 6, ring = true, color = null }) {
    const p = PALETTE[visual] || PALETTE.water;
    const icy = visual === 'ice';
    if (this.combat) {
      if (ring) this.impact(visual, x, 1.35, z, Math.min(6, radius * .55));
      count = Math.min(count, 24);
      ring = false;
    }
    // 贴水冲击环：标出这一下打在哪里、范围多大。
    // 之前把光环一起去掉后，远距离技能只剩几粒火星，玩家根本看不出被什么打到。
    if (ring) {
      const mesh = runeBand(
        bandGeometry(Math.max(0.5, radius * 0.86), Math.max(0.9, radius), 96),
        new THREE.MeshBasicMaterial({
          color: color ?? (icy ? 0xeaf8ff : p.color),
          transparent: true, opacity: 0.62,
          side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.55, z);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.flashes.push({ mesh, t: 0, life: 0.6, mode: 'ring', base: 0.62 });
    }
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.12;
      const sp = p.speed * (0.55 + Math.random() * 0.6);
      this.#push({
        // 冰系爆点也用雪片，不然一圈 Cloud01 又是一团雾
        tex: icy ? 'snow' : this.combat ? (i % 4 ? 'spark' : combatTexture(visual)) : visual === 'fire' ? 'flame' : 'splash',
        color: color ?? (icy ? 0xeaf8ff : p.tint),
        size: icy ? 0.55 + Math.random() * 0.35 : p.size * (0.6 + Math.random() * 0.7),
        grow: icy ? 0.1 : this.combat ? -.35 : 1.6,
        x: x + Math.sin(a) * Math.min(2.5, radius * 0.15),
        y: 0.9 + Math.random() * 1.2,
        z: z + Math.cos(a) * Math.min(2.5, radius * 0.15),
        vx: Math.sin(a) * sp, vy: up * (0.4 + Math.random()), vz: Math.cos(a) * sp,
        life: 0.55 + Math.random() * 0.35, t: 0,
      });
    }
  }

  /** 落雷：竖直闪电贴图 + 折线电弧 + 地面闪光 */
  bolt({ x, z, height = 26, color = 0xbfd4ff }) {
    if (this.combat && this.flashes.length >= 64) return;
    const sprite = this.#sprite(this.combat ? 'fork' : 'thunder', color, 9, 0.95);
    sprite.position.set(x, height * 0.5, z);
    sprite.scale.set(this.combat ? height * .44 : 3.2, height, 1);
    this.scene.add(sprite);
    this.flashes.push({ mesh: sprite, t: 0, life: 0.3, mode: 'fade', base: 0.95 });

    // The textured forks replace hard, straight line segments in PvE.
    if (this.combat) this.impact('thunder', x, 1.4, z, 3.4);
    for (let b = 0; !this.combat && b < 2; b++) {
      const pts = [];
      let px = x + (Math.random() - 0.5) * 2;
      let pz = z + (Math.random() - 0.5) * 2;
      for (let i = 0; i <= 8; i++) {
        const k = i / 8;
        pts.push(new THREE.Vector3(
          px + (Math.random() - 0.5) * (2 + k * 4),
          height * (1 - k),
          pz + (Math.random() - 0.5) * (2 + k * 4),
        ));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      this.scene.add(line);
      this.bolts.push({ line, t: 0, life: 0.16 + b * 0.05 });
    }

    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 6 + Math.random() * 12;
      this.#push({
        tex: 'spark', color, size: this.combat ? .35 + Math.random() * .45 : 1.8 + Math.random(),
        x, y: 1.2, z,
        vx: Math.sin(a) * sp, vy: 4 + Math.random() * 9, vz: Math.cos(a) * sp,
        life: 0.35 + Math.random() * 0.25, t: 0,
      });
    }
  }

  /** 冰霜新星：一片下落的小雪片（外观对齐暴风雪地图的降雪，不再是雾团） */
  frost({ x, z, radius = 20 }) {
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      this.#push({
        tex: 'snow', color: 0xeaf8ff, size: 0.5 + Math.random() * 0.4,
        x: x + Math.sin(a) * r, y: 1 + Math.random() * 9, z: z + Math.cos(a) * r,
        vx: Math.sin(a) * 1.2, vy: -1.5 - Math.random() * 2, vz: Math.cos(a) * 1.2,
        // 雪片不能越飘越大，只能轻微膨胀
        life: 1.0 + Math.random() * 0.4, t: 0, grow: 0.1,
      });
    }
  }

  /**
   * 吸取漩涡：外圈粒子一边绕圈一边被拽向中心（"被吸过去"的读法），
   * 同时在水面压一圈向中心收拢的光环，把吸取范围讲清楚。
   * 持续 duration 秒，期间逐帧补粒子。
   */
  vortex(visual, { x, z, radius = 40, height = 10, duration = 2.6, rate = 170 }) {
    const p = PALETTE[visual] || PALETTE.blood;
    if (this.combat) {
      this.vortices.push({ visual, x, z, radius, height, duration, t: 0, acc: 0, rate: Math.min(rate, 95), ring: null });
      return;
    }
    const ring = runeBand(
      bandGeometry(Math.max(0.6, radius * 0.9), Math.max(1, radius), 96),
      new THREE.MeshBasicMaterial({
        color: p.color, transparent: true, opacity: 0.55,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.55, z);
    ring.frustumCulled = false;
    this.scene.add(ring);
    this.vortices.push({
      visual, x, z, radius, height, duration, t: 0, acc: 0, rate, ring,
    });
  }

  /** 水柱：从水面竖直炸起的柱体 + 向上的水花，读起来是"脚下喷上来"
   *  color：可选覆盖色（变身演出的主题色；默认按元素 tint） */
  pillar(visual, { x, z, radius = 6, height = 22, duration = 1.1, color = null }) {
    const p = PALETTE[visual] || PALETTE.water;
    const art = { fire: 'pyre', water: 'spray', thunder: 'fork', ice: 'rime', holy: 'flare', blood: 'mist' };
    const texture = art[visual] || 'spray';
    const tint = color ?? (visual === 'fire' ? 0xffffff : p.color);
    // Uneven tongues break up the wave front. Anchor each plume at the waterline.
    for (let i = -1; i <= 1; i++) {
      const h = height * (i ? .44 + Math.random() * .36 : .84 + Math.random() * .22);
      const mesh = this.#sprite(texture, visual === 'fire' && i ? 0xff9b53 : tint, 1, 0);
      mesh.center.y = 0;
      mesh.position.set(x + i * radius * .56, .15, z + (Math.random() - .5) * radius);
      mesh.material.rotation = -i * .23;
      mesh.material.blending = visual === 'fire' || visual === 'ice' ? THREE.NormalBlending : THREE.AdditiveBlending;
      this.scene.add(mesh);
      this.pillars.push({ mesh, mat: mesh.material, t: 0, life: duration * (i ? .78 : 1),
        width: radius * (i ? 1.2 : 1.8), height: h, lean: -i * .23 + (Math.random() - .5) * .32, phase: Math.random() * 6 });
    }
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius;
      this.#push({
        tex: i < 2 ? 'mist' : visual === 'ice' ? 'snow' : visual === 'water' ? 'spray' : 'spark',
        color: i < 2 ? p.color : p.tint, opacity: i < 2 ? .36 : .85,
        size: i < 2 ? radius : .35 + Math.random() * .7,
        x: x + Math.sin(a) * r, y: .5 + Math.random() * height * .4, z: z + Math.cos(a) * r,
        vx: Math.sin(a) * 2.5, vy: height * (.35 + Math.random() * .7), vz: Math.cos(a) * 2.5,
        life: duration * (.55 + Math.random() * .48), t: 0, grow: i < 2 ? .7 : -.45,
      });
    }
  }

  impact(visual, x, y, z, size = 2.4) {
    const pal = PALETTE[visual] || PALETTE.holy;
    const electric = visual === 'thunder';
    const art = { fire:'pyre', ice:'rime', water:'spray', blood:'mist', holy:'glint', thunder:'fork' };
    const layers = electric ? 4 : 2;
    if (this.flashes.length + layers > 64) return;
    for (let i = 0; i < layers; i++) {
      const tex = i === 0 ? 'glint' : art[visual] || 'glint';
      const mesh = this.#sprite(tex, i === 0 ? pal.tint : visual === 'fire' ? 0xffffff : pal.color, size, .9);
      mesh.position.set(x, y, z);
      mesh.scale.set(size * (i ? 1.25 : 2), size * (i ? 1.8 : .38), 1);
      mesh.material.rotation = i ? i * 1.08 + Math.random() * .4 : -.13;
      if (electric && i) mesh.material.color.setHex(i === 2 ? 0xc182ff : 0x80b8ff);
      this.scene.add(mesh);
      this.flashes.push({mesh, t:0, life:i ? .31 : .18, mode:'fade', base:.9});
    }
  }

  // Curved blade strokes. Each edge tapers to a point and banks through
  // the swing. The return stroke can travel in the opposite direction.
  slash(visual, { x, y, z, heading, angle, range, reverse = false, delay = 0 }) {
    if (!this.combat || this.flashes.length > 60) return;
    const pal = PALETTE[visual] || PALETTE.fire;
    const arc = THREE.MathUtils.degToRad(angle);
    const sign = reverse ? -1 : 1;
    for (let layer = 0; layer < 2; layer++) {
      const pos = [], uv = [], indices = [];
      for (let i = 0; i <= 32; i++) {
        const u = i / 32;
        const a = (u - .5) * arc;
        const taper = Math.sin(Math.PI * u);
        for (const edge of [-1, 1]) {
          const width = edge * taper * (layer ? .055 : .24);
          const r = range * (.79 + width + layer * .17);
          pos.push(Math.sin(a) * r, sign * (u - .5 + width) * Math.min(y * 1.25, 6), Math.cos(a) * r);
          uv.push(u, (edge + 1) / 2);
        }
        const j = i * 2;
        if (i) indices.push(j-2,j-1,j, j,j-1,j+1);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(indices);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: this.tex.shear, color: layer ? pal.tint : pal.color,
        transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, toneMapped: false, forceSinglePass: true,
      }));
      mesh.position.set(x, y, z);
      this.scene.add(mesh);
      this.flashes.push({ mesh, t: -delay, life: .48, mode: 'slash', heading, sign, arc });
    }
  }

  fracture(visual, x, z, radius) {
    if (!this.combat || this.flashes.length >= 64) return;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2),
      new THREE.MeshBasicMaterial({
        map: visual === 'fire' ? this.tex.cinder : this.tex.fissure,
        color: visual === 'fire' ? 0xffffff : PALETTE[visual].color,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      }));
    mesh.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI);
    mesh.position.set(x, .48, z);
    mesh.scale.setScalar(.15);
    this.scene.add(mesh);
    this.flashes.push({ mesh, t: 0, life: .78, mode: 'fracture' });
  }

  // Only spawn in the final fraction of the countdown, even for multi-wave rain.
  falling(visual, x, z, remaining) {
    if (!this.combat || this.flashes.length >= 64) return;
    const blade = visual === 'blood';
    const mesh = this.#sprite(blade ? 'plume' : 'pyre', blade ? 0xff759a : 0xffbc68, 1, .92);
    mesh.center.y = 0;
    mesh.position.set(x + (blade ? 0 : 6), 24, z);
    mesh.scale.set(blade ? 3 : 3.6, blade ? 14 : 7, 1);
    this.scene.add(mesh);
    this.flashes.push({ mesh, t: 0, life: remaining, mode: 'fall', x, drift: blade ? 0 : 6 });
  }

  mistTrail(pos, y, dir) {
    this.#push({tex:'mist', color:0x7aabff, size:1.7, opacity:.48,
      x:pos.x, y:y+.86, z:pos.z, vx:-dir.x*2, vy:.6, vz:-dir.z*2, life:.24, grow:.5, t:0});
    this.#push({tex:'glint', color:0xa4edff, size:.54, x:pos.x, y:y+.62, z:pos.z,
      vx:-dir.x*4, vy:1.4, vz:-dir.z*4, life:.19, grow:-.8, t:0});
  }

  shockwave(visual, { x, z, speed = 24, maxRadius = 92, band = false }) {
    const p = PALETTE[visual] || PALETTE.water;
    const ring = runeBand(
      bandGeometry(0.94, 1, 128),
      new THREE.MeshBasicMaterial({
        color: p.color, transparent: true, opacity: 0.8,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.55, z);
    ring.frustumCulled = false;
    this.scene.add(ring);
    // band：在亮边后面加一圈更宽的半透明水带，读起来是“有厚度的浪”，而不是一根亮线
    let skirt = null;
    if (band) {
      skirt = runeBand(
        bandGeometry(0.82, 0.95, 128),
        new THREE.MeshBasicMaterial({
          color: p.tint, transparent: true, opacity: 0.32,
          side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
        }),
      );
      skirt.rotation.x = -Math.PI / 2;
      skirt.position.set(x, 0.5, z);
      skirt.frustumCulled = false;
      this.scene.add(skirt);
    }
    const wave = { ring, skirt, x, z, speed, maxRadius, t: 0, radius: 0, acc: 0, visual };
    this.waves.push(wave);
    return wave;
  }

  /**
   * 守护领域：贴地的一层金色半透明圆盘 + 外缘亮环 + 缓慢转动的内环。
   * 只标「领域范围」，透明度压得很低（盘 0.1 / 环 0.5），不会挡住站在里面的角色；
   * duration 秒后整体淡出，开销是三个静态网格，低配机也能扛。
   */
  field(visual, { x, z, radius = 8, duration = 2.2, color = null, y = 0.55 }) {
    const p = PALETTE[visual] || PALETTE.holy;
    const c = color ?? p.color;
    const mk = (geo, opacity) => {
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: astralMap(geo.type === 'RingGeometry' ? 'script' : 'fracture'),
        color: c, transparent: true, opacity: 0,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, y, z);
      mesh.frustumCulled = false;
      mesh.userData.baseOpacity = opacity;
      this.scene.add(mesh);
      return mesh;
    };
    const disc = mk(new THREE.CircleGeometry(radius, 64), 0.1);
    const rim = mk(bandGeometry(radius * 0.93, radius, 96), 0.5);
    const inner = mk(bandGeometry(radius * 0.42, radius * 0.445, 72), 0.22);
    this.fields.push({ disc, rim, inner, t: 0, duration, radius });
  }

  /** 残影：瞬移起点留下的暗色雾团（不是新模型，避免 clone 骨骼动画的开销） */
  residue(visual, options) {
    if (!PALETTE[visual]) return this.residueToken(visual, options);
    const { x, z, height = 8, count = 34 } = options;
    const p = PALETTE[visual] || PALETTE.blood;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 3.2;
      this.#push({
        tex: this.combat ? combatTexture(visual) : 'flame', color: i % 4 === 0 ? p.tint : p.color,
        size: 2.2 + Math.random() * 2.4,
        x: x + Math.sin(a) * r, y: 0.8 + Math.random() * height, z: z + Math.cos(a) * r,
        vx: Math.sin(a) * 1.2, vy: 1.5 + Math.random() * 3, vz: Math.cos(a) * 1.2,
        life: 0.45 + Math.random() * 0.3, t: 0, grow: 1.2,
      });
    }
    const glow = this.#sprite('cloud', p.color, height * 0.7, 0.5);
    glow.position.set(x, height * 0.5, z);
    this.scene.add(glow);
    this.flashes.push({ mesh: glow, t: 0, life: 0.5, mode: 'fade', base: 0.5 });
  }

  #push(p) {
    if (this.combat && this.particles.length >= 300) return;
    const sprite = this.#sprite(p.tex, p.color, p.size);
    sprite.position.set(p.x, p.y, p.z);
    this.scene.add(sprite);
    this.particles.push({ sprite, ...p, grow: p.grow ?? 1.6 });
  }

  update(dt, camera = null) {
    // 持续喷吐
    for (let i = this.streams.length - 1; i >= 0; i--) {
      const s = this.streams[i];
      s.t += dt;
      s.acc += s.rate * dt;
      while (s.acc >= 1) {
        s.acc -= 1;
        const spread = (Math.random() - 0.5) * s.half * 2;
        const c = Math.cos(spread);
        const sn = Math.sin(spread);
        const dx = s.dx * c - s.dz * sn;
        const dz = s.dx * sn + s.dz * c;
        const sp = s.speed * (0.75 + Math.random() * 0.5);
        const life = s.life * (0.85 + Math.random() * 0.3);
        this.#push({
          tex: s.tex,
          color: Math.random() < 0.35 ? PALETTE[s.visual]?.tint ?? 0xffffff : s.color,
          size: s.size * (0.7 + Math.random() * 0.6),
          x: s.x + dx * 1.2 + (Math.random() - 0.5) * 1.6,
          y: s.y + (Math.random() - 0.5) * 1.4,
          z: s.z + dz * 1.2 + (Math.random() - 0.5) * 1.6,
          vx: dx * sp,
          // 雪片刚喷出去就该往下掉，火/水/雷还是保持原来的上飘手感
          vy: s.visual === 'ice' ? -0.8 - Math.random() * 2.4 : (Math.random() - 0.4) * 2.2,
          vz: dz * sp,
          life, t: 0, grow: s.grow,
        });
      }
      if (s.t >= s.duration) this.streams.splice(i, 1);
    }

    // 蓄力：四周粒子向一点汇聚
    for (let i = this.charges.length - 1; i >= 0; i--) {
      const c = this.charges[i];
      c.t += dt;
      c.acc += c.rate * dt;
      const pal = PALETTE[c.visual] || PALETTE.fire;
      const tex = this.combat ? combatTexture(c.visual) : c.visual === 'ice' ? 'snow'
        : c.visual === 'thunder' ? 'spark'
        : c.visual === 'water' ? 'splash' : 'flame';
      while (c.acc >= 1) {
        c.acc -= 1;
        const a = Math.random() * Math.PI * 2;
        const r = c.radius * (0.75 + Math.random() * 0.5);
        const px = c.x + Math.sin(a) * r;
        const pz = c.z + Math.cos(a) * r;
        const py = c.y + (Math.random() - 0.5) * c.radius * 1.6;
        const sp = 22;
        this.#push({
          tex, color: Math.random() < 0.4 ? pal.tint : pal.color,
          // 冰系蓄力也是小雪片：大颗的会糊成棉絮团
          size: c.visual === 'ice' ? 0.22 + Math.random() * 0.18 : pal.size * (0.5 + Math.random() * 0.5),
          x: px, y: py, z: pz,
          vx: (c.x - px) / r * sp,
          vy: (c.y - py) / r * sp * 0.7,
          vz: (c.z - pz) / r * sp,
          life: Math.min(0.45, c.duration * 0.8), t: 0, grow: -0.55,
        });
      }
      if (c.t >= c.duration) this.charges.splice(i, 1);
    }

    // 吸取漩涡：粒子绕圈 + 向心收束
    for (let i = this.vortices.length - 1; i >= 0; i--) {
      const v = this.vortices[i];
      v.t += dt;
      v.acc += (v.rate || 160) * dt;
      const pal = PALETTE[v.visual] || PALETTE.blood;
      const tex = this.combat ? combatTexture(v.visual) : v.visual === 'ice' ? 'snow' : v.visual === 'water' ? 'splash' : 'flame';
      while (v.acc >= 1) {
        v.acc -= 1;
        const a = Math.random() * Math.PI * 2;
        const r = v.radius * (0.5 + Math.random() * 0.5);
        const px = v.x + Math.sin(a) * r;
        const pz = v.z + Math.cos(a) * r;
        const py = 0.6 + Math.random() * v.height;
        const inward = this.combat ? r * 1.55 : 16 + Math.random() * 10;
        const spin = 9 + Math.random() * 6;
        this.#push({
          tex,
          color: Math.random() < 0.4 ? pal.tint : pal.color,
          size: pal.size * (0.55 + Math.random() * 0.5),
          x: px, y: py, z: pz,
          vx: (-Math.sin(a) * inward + Math.cos(a) * spin),
          vy: (Math.random() - 0.4) * 2.2,
          vz: (-Math.cos(a) * inward - Math.sin(a) * spin),
          life: 0.42 + Math.random() * 0.25, t: 0, grow: -0.3,
        });
      }
      // 地面光环：向中心收拢并淡出，读起来就是“吸取范围在收缩”
      if (v.ring) {
        const k = Math.min(1, v.t / v.duration);
        const s = 1 - k * 0.55;
        v.ring.scale.set(s, s, 1);
        v.ring.material.opacity = 0.55 * (1 - k * 0.85);
      }
      if (v.t >= v.duration) {
        if (v.ring) {
          this.scene.remove(v.ring);
          v.ring.geometry.dispose();
          v.ring.material.dispose();
          v.ring = null;
        }
        this.vortices.splice(i, 1);
      }
    }

    // 错开各层的上升、摆动与淡出，近镜头减弱遮挡。
    for (let i = this.pillars.length - 1; i >= 0; i--) {
      const p = this.pillars[i];
      p.t += dt;
      const k = Math.min(1, p.t / p.life);
      const rise = Math.min(1, k * 5);
      const sway = Math.sin(p.phase + k * 9);
      p.mesh.scale.set(p.width * (1 + .12 * sway), p.height * (.18 + rise * .82) * (1 - .22 * k), 1);
      p.mat.rotation = p.lean + sway * .09;
      const distance = camera ? camera.position.distanceTo(p.mesh.position) : Infinity;
      p.mat.opacity = .86 * Math.min(1, k * 9) * (1 - k * k) * Math.min(1, distance / 6);
      if (p.t >= p.life) {
        this.scene.remove(p.mesh);
        p.mat.dispose();
        this.pillars.splice(i, 1);
      }
    }

    // 扩散浪：半径 = 速度 × 时间，波前持续补一圈水花
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      w.t += dt;
      w.radius = Math.min(w.maxRadius, w.speed * w.t);
      w.ring.scale.set(w.radius, w.radius, 1);
      w.ring.material.opacity = 0.8 * (1 - w.radius / Math.max(1, w.maxRadius) * 0.85);
      if (w.skirt) {
        w.skirt.scale.set(w.radius, w.radius, 1);
        w.skirt.material.opacity = 0.32 * (1 - w.radius / Math.max(1, w.maxRadius) * 0.8);
      }
      w.acc += dt;
      if (w.acc >= 0.09 && w.radius < w.maxRadius) {
        w.acc = 0;
        const pal = PALETTE[w.visual] || PALETTE.water;
        for (let n = 0; n < 7; n++) {
          const a = Math.random() * Math.PI * 2;
          const r = w.radius + (Math.random() - 0.5) * 2.5;
          this.#push({
            tex: this.combat ? combatTexture(w.visual) : 'splash', color: n % 3 === 0 ? 0xffffff : pal.tint,
            size: pal.size * (0.7 + Math.random() * 0.6),
            x: w.x + Math.sin(a) * r, y: 0.7, z: w.z + Math.cos(a) * r,
            vx: Math.sin(a) * 7, vy: 6 + Math.random() * 9, vz: Math.cos(a) * 7,
            life: 0.4 + Math.random() * 0.3, t: 0, grow: 0.6,
          });
        }
      }
      if (w.t * w.speed >= w.maxRadius + 3) {
        this.scene.remove(w.ring);
        w.ring.geometry.dispose();
        w.ring.material.dispose();
        if (w.skirt) {
          this.scene.remove(w.skirt);
          w.skirt.geometry.dispose();
          w.skirt.material.dispose();
        }
        this.waves.splice(i, 1);
      }
    }

    // 守护领域：0.18s 淡入 → 保持 → 最后 0.7s 淡出；内环缓慢反向旋转
    for (let i = this.fields.length - 1; i >= 0; i--) {
      const f = this.fields[i];
      f.t += dt;
      const k = Math.min(1, f.t / Math.max(0.2, f.duration));
      const fadeIn = Math.min(1, f.t / 0.18);
      const fadeOut = f.duration - f.t < 0.7 ? Math.max(0, (f.duration - f.t) / 0.7) : 1;
      const a = fadeIn * fadeOut;
      f.disc.material.opacity = f.disc.userData.baseOpacity * a;
      f.rim.material.opacity = f.rim.userData.baseOpacity * a;
      f.inner.material.opacity = f.inner.userData.baseOpacity * a;
      f.inner.rotation.z -= dt * 0.5;
      f.rim.scale.setScalar(1 + Math.sin(f.t * 3.2) * 0.012);
      if (k >= 1) {
        for (const m of [f.disc, f.rim, f.inner]) {
          this.scene.remove(m);
          m.geometry.dispose();
          m.material.dispose();
        }
        this.fields.splice(i, 1);
      }
    }

    // D1/D2 命中形状层（斩击弧 / 魔法星 / 冰碎）
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const s = this.shapes[i];
      s.t += dt;
      const k = Math.min(1, s.t / s.life);
      if (s.kind === 'slash') {
        s.mesh.scale.setScalar(s.base * (1 + k * 0.5));
        s.mesh.material.opacity = 0.9 * (1 - k);
        s.mesh.rotation.z += dt * 5.5;
      } else if (s.kind === 'star') {
        s.spr.material.rotation += s.rot * dt * 3.2;
        s.spr.scale.setScalar(s.base * (0.75 + k * 0.75));
        s.spr.material.opacity = 0.95 * (1 - k);
      } else {
        s.mesh.position.x += s.vx * dt;
        s.mesh.position.y += s.vy * dt;
        s.mesh.position.z += s.vz * dt;
        s.vy -= 7 * dt;
        s.mesh.rotation.x += dt * 8;
        s.mesh.rotation.y += dt * 6;
        s.mesh.material.opacity = 0.95 * (1 - k);
      }
      if (k >= 1) {
        this.scene.remove(s.mesh);
        s.mesh.material?.dispose?.();
        if (s.kind !== 'star') s.mesh.geometry?.dispose?.();
        this.shapes.splice(i, 1);
      }
    }

    // 粒子
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      const k = p.t / p.life;
      if (k >= 1) {
        this.scene.remove(p.sprite);
        p.sprite.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      p.vy -= 3.5 * dt;
      p.vx *= 1 - 1.6 * dt;
      p.vz *= 1 - 1.6 * dt;
      let scale = p.size * (1 + k * p.grow);
      // 雪片飘到镜头前会变成糊在屏幕上的大白团（暴风雪地图用近景安全圈解决同样的问题）。
      // 这里按距离收一下尺寸：4.5m 内按比例缩小，远距离保持不变。
      if (camera && p.tex === 'snow') {
        const d = p.sprite.position.distanceTo(camera.position);
        if (d < 4.5) scale *= Math.max(0.22, d / 4.5);
      }
      p.sprite.scale.setScalar(scale);
      const fade = camera && this.combat ? Math.min(1, p.sprite.position.distanceTo(camera.position) / 4) : 1;
      p.sprite.material.opacity = (p.opacity ?? 1) * (1 - k) * fade;
    }

    // 闪光/光环
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.life);
      if (f.t < 0) continue;
      if (f.mode === 'slash') {
        const sweep = 1 - (1 - k) ** 3;
        f.mesh.rotation.y = f.heading + f.sign * (sweep - .75) * f.arc * .31;
        f.mesh.scale.setScalar(.48 + sweep * .52);
        f.mesh.material.opacity = Math.min(1, k * 9) * (1 - k * k);
      } else if (f.mode === 'fracture') {
        f.mesh.scale.setScalar(Math.min(1, .15 + k * 5));
        f.mesh.material.opacity = .88 * (1 - k);
      } else if (f.mode === 'fall') {
        f.mesh.position.y = .45 + 24 * (1 - k * k);
        f.mesh.position.x = f.x + f.drift * (1 - k * k);
      } else if (f.mode === 'ring') {
        f.mesh.scale.setScalar(1 + k * 0.25);
        f.mesh.material.opacity = (f.base ?? 0.7) * (1 - k);
      } else {
        f.mesh.material.opacity = f.base * (1 - k) * (k < 0.4 ? 1 : 0.6);
      }
      if (k >= 1) {
        this.scene.remove(f.mesh);
        f.mesh.material?.dispose();
        if (!f.mesh.isSprite) f.mesh.geometry?.dispose();
        this.flashes.splice(i, 1);
      }
    }

    // 电弧
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.t += dt;
      const k = Math.min(1, b.t / b.life);
      b.line.material.opacity = 0.95 * (1 - k);
      if (k >= 1) {
        this.scene.remove(b.line);
        b.line.geometry.dispose();
        b.line.material.dispose();
        this.bolts.splice(i, 1);
      }
    }
  }

  clear() {
    for (const p of this.particles) {
      this.scene.remove(p.sprite);
      p.sprite.material.dispose();
    }
    for (const f of this.flashes) {
      this.scene.remove(f.mesh);
      f.mesh.material?.dispose();
      if (!f.mesh.isSprite) f.mesh.geometry?.dispose();
    }
    for (const b of this.bolts) {
      this.scene.remove(b.line);
      b.line.geometry.dispose();
      b.line.material.dispose();
    }
    for (const v of this.vortices) {
      if (!v.ring) continue;
      this.scene.remove(v.ring);
      v.ring.geometry.dispose();
      v.ring.material.dispose();
    }
    for (const p of this.pillars) {
      this.scene.remove(p.mesh);
      p.mat.dispose();
    }
    for (const w of this.waves) {
      this.scene.remove(w.ring);
      w.ring.geometry.dispose();
      w.ring.material.dispose();
      if (w.skirt) {
        this.scene.remove(w.skirt);
        w.skirt.geometry.dispose();
        w.skirt.material.dispose();
      }
    }
    for (const f of this.fields) {
      for (const m of [f.disc, f.rim, f.inner]) {
        this.scene.remove(m);
        m.geometry.dispose();
        m.material.dispose();
      }
    }
    for (const s of this.shapes) {
      this.scene.remove(s.mesh);
      s.mesh.material?.dispose?.();
      if (s.kind !== 'star') s.mesh.geometry?.dispose?.();
    }
    if (this._starTex) { this._starTex.dispose(); this._starTex = null; }
    this.particles = [];
    this.streams = [];
    this.charges = [];
    this.flashes = [];
    this.bolts = [];
    this.vortices = [];
    this.pillars = [];
    this.waves = [];
    this.fields = [];
    this.shapes = [];
  }
}

