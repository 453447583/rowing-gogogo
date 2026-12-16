import * as THREE from 'three';
import { getBossTheme } from '../data/bossThemes.js';
import { waveHeight, setWaveScale } from '../utils/waves.js';
import { instantiateMonsterModel, loadMonsterModel } from './Boss.js';
import { createGLTFLoader } from './gltfLoader.js';

// 主题布景用的 GLB 缓存：同一关反复进出只加载一次，实例共享几何/贴图。
const decorCache = new Map();
function loadDecorScene(url) {
  if (!decorCache.has(url)) {
    decorCache.set(url, new Promise((resolve) => {
      createGLTFLoader().load(url, (g) => resolve(g.scene), undefined, (err) => {
        console.warn('BOSS 布景模型加载失败', url, err);
        resolve(null);
      });
    }));
  }
  return decorCache.get(url);
}

// 只服务于怪物模式：每关换一套天空/水色/浮岩外观 + 专属布景。
// 所有物件都挂在自己的 Group 下，换关时整组销毁，不会污染竞速等其它模式。

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 径向柔光贴图（蒸汽/烟雾/薄雾共用） */
function radialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.34)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** 极光幕布贴图：竖向渐变 + 几条垂帘，横向可重复滚动 */
function auroraTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  const base = ctx.createLinearGradient(0, 0, 0, 256);
  base.addColorStop(0, 'rgba(120,255,210,0)');
  base.addColorStop(0.35, 'rgba(110,255,200,0.55)');
  base.addColorStop(0.62, 'rgba(150,110,255,0.42)');
  base.addColorStop(1, 'rgba(90,60,200,0)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * 512;
    const w = 4 + Math.random() * 14;
    const grad = ctx.createLinearGradient(0, 20, 0, 250);
    grad.addColorStop(0, 'rgba(180,255,230,0)');
    grad.addColorStop(0.4, `rgba(120,255,205,${0.12 + Math.random() * 0.22})`);
    grad.addColorStop(1, 'rgba(140,110,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 15, w, 240);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** 太阳表面：米粒组织 + 稀疏黑子，给巨大圣阳一颗有细节的核心。 */
function sunSkin(seed) {
  const w = 512;
  const h = 256;
  const rnd = mulberry32(seed);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const lattice = (gw, gh) => {
    const a = new Float32Array(gw * gh);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    return { a, gw, gh };
  };
  const grids = [lattice(16, 8), lattice(32, 16), lattice(64, 32), lattice(128, 64)];
  const sample = (l, u, v) => {
    const x = u * l.gw;
    const y = Math.min(Math.max(v, 0), 1) * (l.gh - 1);
    const x0 = Math.floor(x);
    const y0 = Math.min(Math.floor(y), l.gh - 2);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const at = (gx, gy) => l.a[gy * l.gw + (((gx % l.gw) + l.gw) % l.gw)];
    const top = at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx;
    const bot = at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx;
    return top * (1 - sy) + bot * sy;
  };
  const noise = (i, u, v) => sample(grids[i], u, v);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      const n = noise(0, u, v) * 0.44 + noise(1, u + 0.31, v) * 0.28
        + noise(2, u + 0.67, v) * 0.18 + noise(3, u + 0.12, v) * 0.1;
      const t = Math.min(1, Math.max(0, (n - 0.28) / 0.5));
      const i = (y * w + x) * 4;
      img.data[i] = 226 + t * 29;
      img.data[i + 1] = 108 + t * 116;
      img.data[i + 2] = 26 + t * 96;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 9; i++) {
    const cx = rnd() * w;
    const cy = h * (0.2 + rnd() * 0.6);
    const r = 3 + rnd() * 11;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(90,38,6,0.78)');
    g.addColorStop(0.7, 'rgba(150,72,12,0.35)');
    g.addColorStop(1, 'rgba(255,180,60,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}


// 四关的远景山体色调：第一关熔岩（本色），其后压绿/压灰/压蓝
const MOUNTAIN_TINT = {
  1: 0xffffff,
  2: 0xa8cfae,
  3: 0xc2c0b8,
  4: 0xa9c6e6,
};

export class BossThemes {
  constructor(scene, { env, arena, water }) {
    this.scene = scene;
    this.env = env;
    this.arena = arena;
    this.water = water;
    this.current = null;
    this.stage = 0;
    this.group = null;
    this.time = 0;
    this.floaters = [];
    this.spinners = [];
    this.risers = [];
    this.pulsers = [];
    this.points = [];
    this.rockLayout = [];
    // 第六关金色主题专属的前侧补光（见 #buildSeraph），换关时移除
    this.fillLight = null;
    // 带颜色染色的 GLB 布景实例会克隆材质：这些材质由本主题独占，
    // 换关时要单独释放（几何/贴图仍来自模块级缓存，不能跟着释放）。
    this.ownedMats = [];
    // 第四关的背景鲸鱼：单独一组 + 独立 mixer，不跟主题布景一起销毁，
    // 避免把 GLB 缓存里共享的贴图释放掉。
    this.ambientGroup = null;
    this.ambientWhales = [];
    this.mixers = [];
  }

  /** 切换关卡主题：天气/水色/浮岩布局/专属布景一次性重建 */
  setTheme(stage) {
    const theme = getBossTheme(stage);
    if (this.current === theme.id) return;
    this.current = theme.id;
    this.stage = stage;
    this.rockLayout = theme.rocks.layout;
    // 换主题先撤掉上一关的装饰海草隐身区；本关若有新海草会在 #buildTropical 里重报。
    this.arena?.setDecorKelpZones?.([]);

    this.env.setWeather(theme.weather);
    // RealSky 模式下天空随主题天气自动换（雾/太阳/云都由 setWeather 接管），
    // 渐变穹顶模式则要重建穹顶配色
    this.env.refreshBossSky?.(theme.weather);
    this.water.setWeather(theme.weather);
    setWaveScale(theme.weather.waveScale ?? 1);
    // 主题自带远景与海面装饰，隐藏通用地形/海鸥浮标浮冰，避免两套背景打架
    // 远景山体：试过峡谷那套分层山脊，观感和熔岩主题打架（灰褐山脊抢戏），
    // 恢复为主题自带的 5 座火山锥 + 火山口熔岩光。山体调色板/tint 基础设施保留，以后要用随时开。
    this.env.setTerrainVisible(false);
    this.env.setMountainTint?.(MOUNTAIN_TINT[this.stage] ?? 0xffffff);
    this.env.dressing?.setDecorVisible(false);
    this.env.dayTint = null;
    this.arena.setRockLayout(theme.rocks.layout, theme.rocks.style);

    this.#clear();
    // 换主题时先撤掉上一关的浮冰碰撞体，冰海重建时再重新上报
    this.arena?.setDecorColliders?.([]);
    this.floaters = [];
    this.spinners = [];
    this.risers = [];
    this.pulsers = [];
    this.points = [];
    this.time = 0;
    this.rng = mulberry32(1000 + stage * 137);

    this.group = new THREE.Group();
    this.group.name = `boss-theme-${theme.id}`;
    this.scene.add(this.group);

    if (theme.props === 'volcano') this.#buildVolcano();
    else if (theme.props === 'tropical') this.#buildTropical();
    else if (theme.props === 'harbor') this.#buildHarbor();
    else if (theme.props === 'seraph') this.#buildSeraph();
    else if (theme.props === 'ice') {
      this.#buildIce();
      this.#buildAmbientWhale();
    }
    this.update(0, 0);
  }

  update(dt, t) {
    this.time += dt;
    const time = t || this.time;
    for (const f of this.floaters) {
      const m = f.mesh;
      m.position.y = waveHeight(m.position.x, m.position.z, time) + f.baseY;
      m.rotation.z = Math.sin(this.time * f.wobble + f.phase) * f.tilt;
      if (f.spin) m.rotation.y += f.spin * dt;
    }
    for (const s of this.spinners) s.mesh.rotation.y += s.speed * dt;
    for (const r of this.risers) {
      r.mesh.position.y += r.speed * dt;
      r.mesh.material.opacity = r.opacity * Math.max(0, 1 - (r.mesh.position.y - r.baseY) / r.span);
      if (r.mesh.position.y > r.baseY + r.span) r.mesh.position.y = r.baseY;
    }
    for (const p of this.pulsers) {
      p.mat.opacity = p.base + Math.sin(this.time * p.speed + p.phase) * p.amp;
    }
    for (const pt of this.points) pt.update(this.time, dt);
    if (this.aurora) {
      for (const a of this.aurora) {
        a.tex.offset.x = (a.tex.offset.x + dt * a.scroll) % 1;
        a.mat.opacity = a.base + Math.sin(this.time * a.speed + a.phase) * 0.12;
      }
    }
    // 第四关背景鲸鱼：绕场慢游 + 上下起伏，头朝切线方向
    for (const w of this.ambientWhales) {
      w.angle += w.speed * dt;
      w.mesh.position.set(
        Math.cos(w.angle) * w.radius,
        w.y + Math.sin(this.time * 0.5 + 1.2) * 0.35,
        Math.sin(w.angle) * w.radius,
      );
      w.mesh.rotation.y = -w.angle;
    }
    for (const m of this.mixers) m.update(dt);
  }

  // ---------- 通用小工具 ----------
  #std(opts) {
    return new THREE.MeshStandardMaterial({ flatShading: true, ...opts });
  }

  #sprite(tex, color, opacity, scale) {
    const mat = new THREE.SpriteMaterial({
      map: tex, color, transparent: true, opacity,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const s = new THREE.Sprite(mat);
    s.scale.setScalar(scale);
    this.group.add(s);
    return s;
  }

  #riseSprite(tex, color, opacity, scale, span, speed, opts = {}) {
    const s = this.#sprite(tex, color, opacity, scale);
    // 默认行为保持原样（从 y=0 起随机高度）；火山口喷发要传 baseY，
    // 否则升到 span 后会掉回海面，看起来不是从山顶喷出来。
    const baseY = opts.baseY ?? 0;
    const phase = opts.phase ?? this.rng();
    s.position.y = baseY + phase * span;
    this.risers.push({ mesh: s, baseY, span, speed, opacity });
    return s;
  }

  /** 粒子云：update 回调里改 positions，做到零 shader 依赖 */
  #particles(count, color, size, opacity, build, update) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const data = [];
    for (let i = 0; i < count; i++) {
      const p = build(i);
      data.push(p);
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color, size, transparent: true, opacity, depthWrite: false,
      blending: THREE.AdditiveBlending, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    this.group.add(pts);
    this.points.push({
      update: (time, dt) => update(data, pos, geo, time, dt),
    });
    return pts;
  }

  // ---------- 第一关：火山熔岩海 ----------
  #buildVolcano() {
    const rng = this.rng;
    // 远景火山：五座高低错落，铺在出生镜头正前方（镜头在 +Z 朝 -Z 看）。
    // 2026-12-13 修复：旧公式 `a = PI + deg; z = sin(a)*dist` 实际把 deg=0 放到了
    // +Z（镜头背后），只剩一座在 289m 外被雾吃掉，所以玩家看不到火山。
    // 正确口径：deg=0 → x=0/z=-dist；正 deg 向镜头右侧（+X）偏。
    // 雾密度 0.0066：距离压到 105~160m，透过率约 0.24~0.60，山体才看得清。
    // 模型宽高比约 2.6:1，按目标宽度归一化；熔岩口/烟柱/火星锚点跟着顶面高度。
    const volcanoSlots = [];
    // 模型原生宽高比 2:0.76；归一化按宽度后把 Y 拉 1.75 倍，实际高度≈h，
    // 这样熔岩口/烟柱/火星锚点直接用 -12+h，和原程序化锥体完全对齐。
    const volcanoTopY = (h) => -12 + h;
    const volcanoPos = (spec) => {
      const a = THREE.MathUtils.degToRad(spec.deg);
      return { x: Math.sin(a) * spec.dist, z: -Math.cos(a) * spec.dist };
    };
    const addCrater = (spec, x, z, speed, phase) => {
      const big = spec.h >= 45;
      const crater = new THREE.Mesh(
        new THREE.CircleGeometry(spec.h * (big ? 0.2 : 0.16), 20),
        new THREE.MeshBasicMaterial({
          color: big ? 0xff5a1e : 0xe04a18, transparent: true,
          opacity: big ? 0.9 : 0.72,
          blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        }),
      );
      crater.rotation.x = -Math.PI / 2;
      crater.position.set(x, volcanoTopY(spec.h) + 0.4, z);
      this.group.add(crater);
      this.pulsers.push({ mat: crater.material, base: big ? 0.7 : 0.55, amp: 0.18, speed, phase });
    };
    // 2026-12-13 布局再修正：用户要的是绕整个圆形竞技场左右分布，
    // 不是出生镜头正前方一排。deg 以场地中心为原点，0=正前方(-Z)，
    // 每 45° 一座绕满一圈：45/90/135 在右半场，225/270/315 在左半场，
    // 0/180 分别在前后中轴。转身、绕场都能看到火山，不再挤在一个扇区。
    const VOLC = [
      { deg: 0, dist: 128, h: 56 },
      { deg: 45, dist: 138, h: 46 },
      { deg: 90, dist: 132, h: 52 },
      { deg: 135, dist: 142, h: 42 },
      { deg: 180, dist: 128, h: 56 },
      { deg: 225, dist: 138, h: 46 },
      { deg: 270, dist: 132, h: 52 },
      { deg: 315, dist: 142, h: 42 },
    ];
    for (let i = 0; i < VOLC.length; i++) {
      const spec = VOLC[i];
      const { x, z } = volcanoPos(spec);
      volcanoSlots.push({
        // 实测 GLB 内部节点已把模型底面对齐到局部 y=0（不是几何 bbox 中心），
        // 所以根节点的 y 直接就是山脚高度；抬 h/2 会让山体悬空在海面上。
        x, z, y: -12, ry: rng() * Math.PI * 2,
        normalize: spec.h * 1.5, stretch: [1, 1.75, 1],
      });
      addCrater(spec, x, z, 1.4 + i * 0.22, i * 0.9);
    }
    // 模型本身非常暗（深褐近黑），远景再叠雾会只剩一团黑影；
    // 给实例材质加一点暖色自发光，保留原贴图纹理的同时让山体轮廓和火山口读得出来。
    // 尺寸修正后模型已经足够醒目，不需要额外自发光/关雾（会把整屏泛白）。
    this.#addDecorInstances('/models/props/volcano_cone.glb', volcanoSlots, 'volcano-cone');

    const smokeTex = radialTexture();
    for (const spec of VOLC) {
      if (spec.h < 45) continue;
      const { x, z } = volcanoPos(spec);
      for (let k = 0; k < 5; k++) {
        // 必须把 baseY 绑到山顶，否则 smoke 升到 span 后会掉回海面。
        const s = this.#riseSprite(smokeTex, 0x35201a, 0.3, 40 + rng() * 26, 110, 5 + rng() * 4, {
          baseY: volcanoTopY(spec.h) + 2, phase: k / 5,
        });
        s.position.x = x + (rng() - 0.5) * 26;
        s.position.z = z + (rng() - 0.5) * 26;
      }
    }

    // 山顶火光喷发：每座火山 3 枚加色柔光，沿各自山顶高度循环上溅并淡出。
    // 旧的火星粒子太细太散，单看像天上飘火花，看不出"从火山口喷出来"。
    const glowTex = radialTexture();
    for (const spec of VOLC) {
      const { x, z } = volcanoPos(spec);
      // 外层橙红烟光 + 内层亮黄核心，两层错开相位才有"溅出来"的层次。
      for (let k = 0; k < 4; k++) {
        const s = this.#riseSprite(glowTex, 0xff3d08, 0.58, spec.h * 0.75, spec.h * 1.25, spec.h * 0.3, {
          baseY: volcanoTopY(spec.h) + 1, phase: (k + rng() * 0.5) / 4,
        });
        s.position.x = x + (rng() - 0.5) * spec.h * 0.3;
        s.position.z = z + (rng() - 0.5) * spec.h * 0.3;
        s.material.fog = false;
      }
      for (let k = 0; k < 3; k++) {
        const s = this.#riseSprite(glowTex, 0xffd084, 0.95, spec.h * 0.32, spec.h * 0.95, spec.h * 0.38, {
          baseY: volcanoTopY(spec.h) + 2, phase: (k + rng() * 0.4) / 3,
        });
        s.position.x = x + (rng() - 0.5) * spec.h * 0.14;
        s.position.z = z + (rng() - 0.5) * spec.h * 0.14;
        s.material.fog = false;
      }
    }

    // 浮岩上的熔岩裂纹 + 接触海面处的蒸汽
    const lavaMat = new THREE.MeshBasicMaterial({
      color: 0xff5a1a, transparent: true, opacity: 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.pulsers.push({ mat: lavaMat, base: 0.75, amp: 0.2, speed: 2.4, phase: 0 });
    for (const spec of this.rockLayout) {
      // 地面上的橙色圆盘 + 橙色长条已经删掉（就是用户说的"随机橙色方块"）：
      // 地面只留三种标记——引导弧线、BOSS 脚下红环、技能红预警圈。
      // 裂缝发光条（贴着岩石表面）
      for (let i = 0; i < 4; i++) {
        const a = rng() * Math.PI * 2;
        const y = 0.6 + rng() * spec.r * 0.8;
        const crack = new THREE.Mesh(new THREE.BoxGeometry(0.28, spec.r * 0.9, 0.12), lavaMat);
        crack.position.set(
          spec.x + Math.cos(a) * spec.r * 0.92,
          y,
          spec.z + Math.sin(a) * spec.r * 0.92,
        );
        crack.rotation.y = -a;
        crack.rotation.z = (rng() - 0.5) * 0.5;
        this.group.add(crack);
      }
      // 蒸汽柱
      for (let i = 0; i < 3; i++) {
        const a = rng() * Math.PI * 2;
        const s = this.#riseSprite(smokeTex, 0xe8e2dd, 0.24, 9 + rng() * 8, 16, 3 + rng() * 2);
        s.position.set(spec.x + Math.cos(a) * spec.r * 1.2, 0.4, spec.z + Math.sin(a) * spec.r * 1.2);
      }
    }

    // 火山灰：缓慢飘落（PointsMaterial 默认是硬方块，套一张径向柔光贴图）
    const ashPts = this.#particles(
      520, 0x3a2620, 0.5, 0.5,
      () => ({
        x: (rng() - 0.5) * 190,
        y: 4 + rng() * 70,
        z: (rng() - 0.5) * 190,
        fall: 1.2 + rng() * 2.4,
        drift: (rng() - 0.5) * 3,
      }),
      (data, pos, geo, time, dt) => {
        for (let i = 0; i < data.length; i++) {
          const d = data[i];
          d.y -= d.fall * dt;
          d.x += d.drift * dt;
          d.z += Math.sin(time * 0.4 + i) * dt * 0.6;
          if (d.y < 1) { d.y = 60 + rng() * 16; d.x = (rng() - 0.5) * 190; d.z = (rng() - 0.5) * 190; }
          pos[i * 3] = d.x; pos[i * 3 + 1] = d.y; pos[i * 3 + 2] = d.z;
        }
        geo.attributes.position.needsUpdate = true;
      },
    );
    // 上升火星：**绑发射点**（火山口 + 岩石裂缝）。
    // 旧版是 (rng-0.5)*150 整片随机撒，看起来像"天上凭空冒火花"，看不出从哪来的。
    const sparkSources = [];
    for (const spec of VOLC) {
      const { x, z } = volcanoPos(spec);
      sparkSources.push({
        x,
        z,
        y: volcanoTopY(spec.h) - 2,
        spread: spec.h * 0.16,
        rise: 18 + spec.h * 0.55,
        weight: 4,
      });
    }
    for (const spec of this.rockLayout) {
      sparkSources.push({
        x: spec.x, z: spec.z, y: 0.7, spread: spec.r * 0.75, rise: 16, weight: 1,
      });
    }
    const pickSource = () => {
      // 按权重抽（火山口的火星更多）
      let total = 0;
      for (const src of sparkSources) total += src.weight;
      let r = rng() * total;
      for (const src of sparkSources) {
        r -= src.weight;
        if (r <= 0) return src;
      }
      return sparkSources[0];
    };
    const sparkPts = this.#particles(
      260, 0xffb050, 0.85, 1.0,
      () => {
        const src = pickSource();
        const a = rng() * Math.PI * 2;
        const rad = rng() * src.spread;
        return {
          sx: src.x, sz: src.z, baseY: src.y, rise: src.rise,
          x: src.x + Math.cos(a) * rad,
          y: src.y + rng() * 3,
          z: src.z + Math.sin(a) * rad,
          sp: 3 + rng() * 7,
        };
      },
      (data, pos, geo, time, dt) => {
        for (let i = 0; i < data.length; i++) {
          const d = data[i];
          d.y += d.sp * dt;
          d.x += Math.sin(time + i) * dt * 1.2;
          if (d.y > d.baseY + d.rise) {
            // 回到自己的发射点，而不是随机落到全图某处
            const a = Math.random() * Math.PI * 2;
            d.x = d.sx + Math.cos(a) * 2.5;
            d.z = d.sz + Math.sin(a) * 2.5;
            d.y = d.baseY + 0.4;
          }
          pos[i * 3] = d.x;
          pos[i * 3 + 1] = d.y;
          pos[i * 3 + 2] = d.z;
        }
        geo.attributes.position.needsUpdate = true;
      },
    );
    const softDot = radialTexture();
    for (const pts of [ashPts, sparkPts]) {
      if (!pts) continue;
      pts.material.map = softDot;
      pts.material.needsUpdate = true;
    }
    // 火星是远景喷发信号，别被雾压掉；火山灰仍保留雾融进环境。
    if (sparkPts) {
      sparkPts.material.fog = false;
      sparkPts.material.needsUpdate = true;
    }
  }

  // ---------- 第二关：珊瑚浅海 ----------
  #buildTropical() {
    const rng = this.rng;
    // 远景热带岛
    const sandMat = this.#std({ color: 0xf2e3b8, roughness: 0.95 });
    // 岛上的树换成和赛道边同一份真实松树 GLB：原来是"圆柱树干 + 四片锥形叶子"
    // 拼出来的卡通棕榈，远看就是几个绿色三角插在沙堆上。
    const pineSlots = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rng() * 0.3;
      const dist = 175 + rng() * 70;
      const r = 26 + rng() * 26;
      const h = 7 + rng() * 8;
      const isle = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.25, h, 9), sandMat);
      base.position.y = h * 0.32;
      isle.add(base);
      isle.position.set(Math.cos(a) * dist, -2, Math.sin(a) * dist);
      this.group.add(isle);
      // 落地面：圆柱中心在 0.32h、半高 0.5h，再加岛的 -2 → 坡顶约 0.7h。
      // 往下埋 0.1h 让树根咬进沙坡，不会悬空。
      const topY = isle.position.y + h * 0.6;
      for (let p = 0; p < 4; p++) {
        pineSlots.push({
          x: isle.position.x + (rng() - 0.5) * r * 1.1,
          y: topY,
          z: isle.position.z + (rng() - 0.5) * r * 1.1,
          h: 6 + rng() * 4.5,
          rotY: rng() * Math.PI * 2,
          slim: 0.88 + rng() * 0.24,
          variant: pineSlots.length % 3,
        });
      }
    }
    this.env?.addPineStand?.(pineSlots, this.group, { name: 'coral-pines' });

    // 浅海礁盘：原来是无贴图的彩色锥体珊瑚，用户觉得丑，且明确不要 coral_reef.glb。
    // 改用两种带贴图的小礁石 GLB 拼成礁盘，露出水面一点点，保留原分布范围。
    const coralColors = [0xff5a6e, 0xb06cff, 0xffd24a, 0xff8ad0, 0x5de0c0];
    const reefSlotsA = [];
    const reefSlotsB = [];
    for (let c = 0; c < 16; c++) {
      const a = rng() * Math.PI * 2;
      const dist = 58 + rng() * 24;
      const cx = Math.cos(a) * dist;
      const cz = Math.sin(a) * dist;
      const count = rng() < 0.45 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        (k === 0 ? reefSlotsA : reefSlotsB).push({
          x: cx + (rng() - 0.5) * 4.5,
          z: cz + (rng() - 0.5) * 4.5,
          y: -0.3 - rng() * 0.25,
          ry: rng() * Math.PI * 2,
          scale: 1.15 + rng() * 1.05,
        });
      }
    }
    this.#addDecorInstances('/models/props/rock_hazard_a.glb', reefSlotsA, 'reef-rock-a');
    this.#addDecorInstances('/models/props/rock_hazard_b.glb', reefSlotsB, 'reef-rock-b');

    // 海草：细长面片换成有体积的 hazard_kelp.glb，随风/浪轻轻摆动
    const kelpSlots = [];
    for (let i = 0; i < 34; i++) {
      const a = rng() * Math.PI * 2;
      const dist = 50 + rng() * 32;
      kelpSlots.push({
        x: Math.cos(a) * dist,
        z: Math.sin(a) * dist,
        // 根部略没入水下，随浪上下时不会整棵浮在水面
        y: -0.15,
        ry: rng() * Math.PI,
        scale: 1.0 + rng() * 1.0,
      });
    }
    // 2026-12-12 换混元3D 深海海草（有体积蓝绿带状叶），替代原面片 hazard_kelp；
    // 新模型约 1.0m 高，用 normalize=2.6 拉到与原海草相近的视觉尺度。
    // 模型换了但玩法不能丢：这些可见海草同样进隐身判定（半透明 + BOSS 断锁定）。
    // 半径按实际 scale 估，船压到叶丛上就触发，不会覆盖整片外圈海域。
    this.arena?.setDecorKelpZones?.(kelpSlots.map((s) => ({
      x: s.x, z: s.z, r: 2.2 + (s.scale ?? 1) * 0.9,
    })));
    this.#addDecorInstances('/models/props/sea_kelp.glb', kelpSlots, 'kelp', { float: true, normalize: 2.6 });

    // 木船残骸的位置不再放大型道具：shipwreck.glb 露出水面只剩一根斜插的木板，
    // 而 12m 的礁石/残骸没有碰撞体（会穿模），所以这块留给上面的礁盘。

    // 彩色浮标
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const dist = 68 + rng() * 12;
      const mat = this.#std({ color: coralColors[i % coralColors.length], roughness: 0.5, emissive: 0x111111 });
      const buoy = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 8), mat);
      buoy.position.set(Math.cos(a) * dist, 0.4, Math.sin(a) * dist);
      this.group.add(buoy);
      this.floaters.push({
        mesh: buoy, baseY: 0.4, wobble: 2, phase: i, tilt: 0.14, spin: 0,
      });
    }

    // 水下游鱼群：贴着水面穿梭
    this.#particles(
      110, 0x8ff0ff, 0.42, 0.9,
      () => ({ r: 20 + rng() * 50, a: rng() * Math.PI * 2, y: 0.35 + rng() * 1.2, sp: 0.18 + rng() * 0.25 }),
      (data, pos, geo, time) => {
        for (let i = 0; i < data.length; i++) {
          const d = data[i];
          const a = d.a + time * d.sp;
          pos[i * 3] = Math.cos(a) * d.r;
          pos[i * 3 + 1] = d.y + Math.sin(time * 2 + i) * 0.2;
          pos[i * 3 + 2] = Math.sin(a) * d.r;
        }
        geo.attributes.position.needsUpdate = true;
      },
    );
  }

  // ---------- 第三关：锈蚀港口 ----------
  #buildHarbor() {
    const rng = this.rng;
    // 岸边码头：原来 18 个锈色集装箱 Box 换成 dock_wood 木码头段，
    // 再用航道浮标点出港口纵深（没有现成的集装箱模型，Box 堆又太丑）
    const dockSlots = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rng() * 0.16;
      const dist = 96 + rng() * 18;
      dockSlots.push({
        x: Math.cos(a) * dist,
        z: Math.sin(a) * dist,
        y: 0.2 + rng() * 0.25,
        ry: a + (rng() - 0.5) * 0.35,
        scale: 0.9 + rng() * 0.3,
      });
    }
    this.#addDecorInstances('/models/shore/dock_wood.glb', dockSlots, 'harbor-dock');

    const buoySlots = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.4 + rng() * 0.3;
      const dist = 92 + rng() * 14;
      buoySlots.push({
        x: Math.cos(a) * dist, z: Math.sin(a) * dist,
        y: -0.9, ry: rng() * Math.PI * 2, scale: 1,
      });
    }
    this.#addDecorInstances('/models/props/nav_buoy.glb', buoySlots, 'harbor-buoy');

    // 半沉货轮：Box 船体换成带 3 张贴图的 yacht.glb（40m）。
    // 这个模型重心很低（甲板在包围盒下半部），y 要抬到 6 以上才露得出舷侧；
    // 半径放到 100 左右，船头船尾都不会捅进栅栏。
    this.#addDecorInstances('/models/yacht.glb', [
      { x: -96, z: 30, y: 6.8, ry: 0.55, rz: 0.12, scale: 1.05 },
    ], 'harbor-wreck');

    // 岸边起重机剪影（没有现成的起重机模型，远处剪影保留 Box 拼法）
    const hullMat = this.#std({ color: 0x4a3a32, roughness: 1.0, metalness: 0.2 });
    for (let i = 0; i < 2; i++) {
      const a = 2.2 + i * 1.5;
      const dist = 128;
      const crane = new THREE.Group();
      const tower = new THREE.Mesh(new THREE.BoxGeometry(3, 36, 3), hullMat);
      tower.position.y = 18;
      crane.add(tower);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(30, 2, 2), hullMat);
      arm.position.set(12, 35, 0);
      crane.add(arm);
      const drop = new THREE.Mesh(new THREE.BoxGeometry(0.4, 12, 0.4), hullMat);
      drop.position.set(24, 29, 0);
      crane.add(drop);
      crane.position.set(Math.cos(a) * dist, -1, Math.sin(a) * dist);
      crane.rotation.y = a;
      this.group.add(crane);
    }

    // 断裂码头桩：Cylinder 换成 boardwalk_pile（细长木桩，非等比缩放）
    const pileSlots = [];
    for (let i = 0; i < 14; i++) {
      const a = rng() * Math.PI * 2;
      const dist = 96 + rng() * 22;
      pileSlots.push({
        x: Math.cos(a) * dist, z: Math.sin(a) * dist,
        y: -1.0, ry: rng() * Math.PI * 2, rz: (rng() - 0.5) * 0.16,
        scale: [1.9 + rng() * 0.5, 4.5 + rng() * 3, 1.9 + rng() * 0.5],
      });
    }
    this.#addDecorInstances('/models/track/boardwalk_pile.glb', pileSlots, 'harbor-pile');

    // 漂浮垃圾：垃圾桶 / 木板（原来是桶 / 木箱 / 木板三个纯色几何体）
    const binSlots = [];
    const plankSlots = [];
    for (let i = 0; i < 20; i++) {
      const a = rng() * Math.PI * 2;
      const dist = 46 + rng() * 38;
      const x = Math.cos(a) * dist;
      const z = Math.sin(a) * dist;
      const ry = rng() * Math.PI * 2;
      if (i % 2 === 0) {
        binSlots.push({
          x, z, y: 0.05, ry, scale: 1.5 + rng() * 0.7,
          wobble: 1.4 + rng(), tilt: 0.1, spin: (rng() - 0.5) * 0.12,
        });
      } else {
        plankSlots.push({
          x, z, y: 0.05, ry, scale: 0.32 + rng() * 0.12,
          wobble: 1.6 + rng(), tilt: 0.1, spin: (rng() - 0.5) * 0.08,
        });
      }
    }
    this.#addDecorInstances('/models/hazards/hazard_bin.glb', binSlots, 'harbor-debris-bin', { float: true });
    this.#addDecorInstances('/models/track/boardwalk_plank.glb', plankSlots, 'harbor-debris-plank', { float: true });

    // 油污膜：暗色镜面 + 一点紫色反光
    for (let i = 0; i < 6; i++) {
      const a = rng() * Math.PI * 2;
      const dist = 40 + rng() * 40;
      const slick = new THREE.Mesh(
        new THREE.CircleGeometry(5 + rng() * 5, 22),
        new THREE.MeshBasicMaterial({
          color: 0x10161a, transparent: true, opacity: 0.62, depthWrite: false,
        }),
      );
      slick.rotation.x = -Math.PI / 2;
      slick.scale.set(1.5, 0.7, 1);
      slick.position.set(Math.cos(a) * dist, 0.05, Math.sin(a) * dist);
      this.group.add(slick);
      const sheen = new THREE.Mesh(
        new THREE.CircleGeometry(3 + rng() * 3, 18),
        new THREE.MeshBasicMaterial({
          color: 0x8a5cff, transparent: true, opacity: 0.12,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      );
      sheen.rotation.x = -Math.PI / 2;
      sheen.position.set(slick.position.x, 0.07, slick.position.z);
      this.group.add(sheen);
      this.pulsers.push({ mat: sheen.material, base: 0.12, amp: 0.06, speed: 0.7 + rng(), phase: rng() * 6 });
    }

    // 低空薄雾
    const tex = radialTexture();
    for (let i = 0; i < 10; i++) {
      const a = rng() * Math.PI * 2;
      const s = this.#sprite(tex, 0x9aa8a8, 0.1, 60 + rng() * 50);
      s.position.set(Math.cos(a) * (80 + rng() * 60), 6 + rng() * 10, Math.sin(a) * (80 + rng() * 60));
    }
  }

  // ---------- 第四关：极夜冰海 ----------
  #buildIce() {
    const rng = this.rng;
    // 远景冰山环：Icosahedron 换成 iceberg_large / iceberg_small
    // 两个模型的原点都在冰体中部（minY 为负），按 -0.34×入水深度摆，出水约 2/3
    const largeBergs = [];
    const smallBergs = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rng() * 0.3;
      const dist = 105 + rng() * 85;
      const x = Math.cos(a) * dist;
      const z = Math.sin(a) * dist;
      if (i % 3 === 2) {
        const s = 1.8 + rng() * 1.2;
        smallBergs.push({ x, z, y: -9.9 * s * 0.34, ry: rng() * Math.PI * 2, scale: s });
      } else {
        const s = 1.0 + rng() * 0.8;
        largeBergs.push({ x, z, y: -25.9 * s * 0.34, ry: rng() * Math.PI * 2, scale: s });
      }
    }
    this.#addDecorInstances('/models/props/iceberg_large.glb', largeBergs, 'iceberg-large');
    this.#addDecorInstances('/models/props/iceberg_small.glb', smallBergs, 'iceberg-small');

    // 第五关「圣辉雪原」专属地标（2026-12-13 混元3D）：
    // 只做远景视觉锚点，不进 decorColliders，判定/碰撞完全不变。
    if (this.stage === 5) {
      this.#addDecorInstances('/models/props/seraph_landmark.glb', [
        { x: 0, z: -150, y: -6, ry: 0, normalize: 46 },
        { x: -102, z: -105, y: -6, ry: 0.7, normalize: 28 },
        { x: 102, z: -105, y: -6, ry: -0.7, normalize: 28 },
      ], 'seraph-landmark');
    }

    // 场内漂浮碎冰：按原 Icosahedron 的直径（5~10m）缩 iceberg_small
    const chunkSlots = [];
    for (let i = 0; i < 8; i++) {
      const a = rng() * Math.PI * 2;
      const dist = 48 + rng() * 34;
      const s = 0.34 + rng() * 0.26;
      chunkSlots.push({
        x: Math.cos(a) * dist, z: Math.sin(a) * dist,
        y: -9.9 * s * 0.35, ry: rng() * Math.PI * 2, scale: s,
        wobble: 1.2 + rng(), tilt: 0.12, spin: (rng() - 0.5) * 0.06,
      });
    }
    this.#addDecorInstances('/models/props/iceberg_small.glb', chunkSlots, 'ice-chunk', { float: true });
    // 场内浮冰上报碰撞体：iceberg_small 水线截面半径 ≈ 7.4 × scale
    // （实测顶点数据：整模高 19.85，水线处 R/H ≈ 0.372），
    // 交给竞技场用和礁石同一套推离逻辑，船不会再穿冰而过。
    this.arena?.setDecorColliders?.(chunkSlots.map((c) => ({
      x: c.x, z: c.z, r: 7.4 * c.scale,
    })));

    // 冻在冰里的半沉船：Box 船体 + 圆柱桅杆换成 shipwreck.glb。
    // 极夜光照下这个模型是一团深色剪影，离栅栏太近会变成挡视线的黑块，
    // 所以放到 r≈165 的远景，并让船身大半没入海面（只露出船背和桅杆）。
    // 船体没有碰撞体，放场内同样会被赛艇穿过去。
    this.#addDecorInstances('/models/shipwreck.glb', [
      { x: 136, z: -93, y: -3.5, ry: 0.9, rz: 0.08, scale: 1.25 },
    ], 'ice-wreck');

    // 沉船方向的碎冰（栅栏外侧，和沉船同一条视线）
    const shardSlots = [];
    for (let i = 0; i < 6; i++) {
      const s = 0.28 + rng() * 0.22;
      shardSlots.push({
        x: 82 + rng() * 14, z: -60 + (rng() - 0.5) * 16,
        y: -9.9 * s * 0.35, ry: rng() * Math.PI * 2, scale: s,
      });
    }
    this.#addDecorInstances('/models/props/iceberg_small.glb', shardSlots, 'ice-shard');

    // 极光
    const auroraTex = auroraTexture();
    this.aurora = [];
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: auroraTex, transparent: true, opacity: 0.32,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const w = 320;
      const h = 120;
      const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 1, 1), mat);
      ribbon.position.set((i - 1) * 90, 96 + i * 16, -150);
      ribbon.rotation.y = (i - 1) * 0.25;
      this.group.add(ribbon);
      this.aurora.push({
        tex: auroraTex, mat, base: 0.3, speed: 0.5 + i * 0.2, phase: i * 2, scroll: 0.012 + i * 0.008,
      });
    }

    // 雪花
    this.#particles(
      700, 0xdff2ff, 0.38, 0.85,
      () => ({
        x: (rng() - 0.5) * 170,
        y: 3 + rng() * 55,
        z: (rng() - 0.5) * 170,
        fall: 1.6 + rng() * 3,
        sway: rng() * 6,
      }),
      (data, pos, geo, time, dt) => {
        for (let i = 0; i < data.length; i++) {
          const d = data[i];
          d.y -= d.fall * dt;
          d.x += Math.sin(time * 0.8 + d.sway) * dt * 1.4;
          if (d.y < 0.4) { d.y = 50 + rng() * 10; d.x = (rng() - 0.5) * 170; d.z = (rng() - 0.5) * 170; }
          pos[i * 3] = d.x; pos[i * 3 + 1] = d.y; pos[i * 3 + 2] = d.z;
        }
        geo.attributes.position.needsUpdate = true;
      },
    );

    // 冰面寒雾
    const tex = radialTexture();
    for (let i = 0; i < 14; i++) {
      const a = rng() * Math.PI * 2;
      const dist = 30 + rng() * 60;
      const s = this.#sprite(tex, 0xbfe8ff, 0.12, 18 + rng() * 22);
      s.position.set(Math.cos(a) * dist, 1.2 + rng() * 2, Math.sin(a) * dist);
    }
  }

  /**
   * 第六关「金色圣阳海」：巨大圣阳 + 金色云海 + 冲天光柱 + 漂浮光羽。
   * 全部用程序化贴图/粒子，不依赖新资产；颜色统一压在金色系，
   * 避免第 5 关的冷紫圣辉和这里撞车。
   */
  #buildSeraph() {
    const rng = this.rng;
    const tex = radialTexture();
    const gold = 0xffd76a;
    const pale = 0xfff4cf;

    // 远景星球在圣阳前方，朝向竞技场的一面本来是逆光死黑。
    // 补一盏只在本关存在的暖色方向光（从场地一侧打过去），
    // 让星球呈现「前侧受光 + 背后圣阳轮廓光」的立体感。
    const fill = new THREE.DirectionalLight(0xffe3b4, 0.85);
    fill.position.set(-140, 160, 320);
    this.fillLight = fill;
    this.scene.add(fill);

    // 巨大圣阳：一颗有米粒组织/黑子的发光球 + 两层外层光晕。
    // 之前中心是一张 86 像素的径向渐变贴图，近看就是一块“程序化白光”；
    // 换成贴图球以后，表面有细节，外圈仍然保留圣阳的呼吸辉光。
    const sunC = new THREE.Group();
    sunC.position.set(30, 108, -285);
    const sunBall = new THREE.Mesh(
      new THREE.SphereGeometry(44, 64, 48),
      new THREE.MeshBasicMaterial({
        map: sunSkin((rng() * 1e9) | 0),
        fog: false,
        toneMapped: false,
      }),
    );
    sunC.add(sunBall);
    this.spinners.push({ mesh: sunBall, speed: 0.012 });
    const layers = [
      { color: 0xffb020, opacity: 0.22, scale: 260, pulse: 0.06, speed: 0.55 },
      { color: gold, opacity: 0.34, scale: 180, pulse: 0.08, speed: 0.8 },
      { color: pale, opacity: 0.16, scale: 122, pulse: 0.05, speed: 1.1 },
    ];
    for (const L of layers) {
      const mat = new THREE.SpriteMaterial({
        map: tex, color: L.color, transparent: true, opacity: L.opacity,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const s = new THREE.Sprite(mat);
      s.scale.setScalar(L.scale);
      sunC.add(s);
      this.pulsers.push({ mat, base: L.opacity, amp: L.pulse, speed: L.speed, phase: rng() * 6 });
    }
    this.group.add(sunC);

    // 金色云海：沿地平线铺一圈柔光云团，慢慢呼吸
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + rng() * 0.2;
      const dist = 150 + rng() * 90;
      const s = this.#sprite(tex, i % 4 === 0 ? pale : gold, 0.16 + rng() * 0.1, 70 + rng() * 70);
      s.position.set(Math.cos(a) * dist, 26 + rng() * 40, Math.sin(a) * dist);
      this.pulsers.push({
        mat: s.material, base: s.material.opacity, amp: 0.04, speed: 0.25 + rng() * 0.2, phase: rng() * 6,
      });
    }

    // 冲天光柱：远景一圈金色光柱，缓慢明暗，像天门投下的圣光
    const pillarGeo = new THREE.CylinderGeometry(2.4, 7.5, 120, 10, 1, true);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rng() * 0.25;
      const dist = 138 + rng() * 70;
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? pale : gold, transparent: true, opacity: 0.12 + rng() * 0.08,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(pillarGeo, mat);
      m.position.set(Math.cos(a) * dist, 52, Math.sin(a) * dist);
      m.rotation.z = (rng() - 0.5) * 0.08;
      this.group.add(m);
      this.pulsers.push({
        mat, base: mat.opacity, amp: 0.05, speed: 0.4 + rng() * 0.35, phase: rng() * 6,
      });
    }

    // 光羽：从水面缓慢升起、边升边摆的金色粒子；到顶后回到底部循环
    this.#particles(
      520, 0xffe6a0, 0.9, 0.85,
      () => ({
        x: (rng() - 0.5) * 190,
        y: rng() * 70,
        z: (rng() - 0.5) * 190,
        rise: 0.8 + rng() * 2.2,
        sway: rng() * 6,
        phase: rng() * 6,
      }),
      (data, pos, geo, time, dt) => {
        for (let i = 0; i < data.length; i++) {
          const d = data[i];
          d.y += d.rise * dt;
          d.x += Math.sin(time * 0.5 + d.phase) * dt * 0.9;
          if (d.y > 78) {
            d.y = 0.5;
            d.x = (rng() - 0.5) * 190;
            d.z = (rng() - 0.5) * 190;
          }
          pos[i * 3] = d.x; pos[i * 3 + 1] = d.y; pos[i * 3 + 2] = d.z;
        }
        geo.attributes.position.needsUpdate = true;
      },
    );

    // 海面金色薄雾：贴水面一层淡淡的暖光，让水面看起来在发光
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2;
      const dist = 24 + rng() * 66;
      const s = this.#sprite(tex, 0xffd76a, 0.1, 22 + rng() * 26);
      s.position.set(Math.cos(a) * dist, 1.4 + rng() * 2.2, Math.sin(a) * dist);
    }

    // ===== 宇宙星球海洋：写实行星 / 金冠 / 金树林 / 金火山 / 流星雨 =====
    // 赛场天空环：四颗星球以竞技场圆心为轴，按 90° 均匀挂在天空里，不再固定贴着
    // 玩家初始朝向。半径 235m、高度 ~100m，从场内任意位置看都落在仰角 20° 左右的
    // 天空中部。90° 间隔小于默认水平视场(约 94°)+星球自身视角，所以不管赛艇绕到
    // 哪一侧、镜头朝哪，画面里至少有一颗；四颗高度略有错落，不会像一排挂灯。
    const skyR = 235;
    const skySpot = (deg, y) => {
      const a = (deg * Math.PI) / 180;
      return { x: Math.sin(a) * skyR, y, z: -Math.cos(a) * skyR };
    };
    this.#addPlanet('/models/planets/planet_afroditi.glb', {
      ...skySpot(-25, 88), size: 78, rx: 0.05, ry: -0.35, spin: 0.018,
    });
    this.#addPlanet('/models/planets/planet_earth.glb', {
      ...skySpot(65, 94), size: 56, rx: 0.03, ry: 0.5, spin: 0.014,
    });
    this.#addPlanet('/models/planets/purple_planet.glb', {
      ...skySpot(155, 84), size: 46, rx: 0.08, ry: 0.2, spin: 0.026,
    });
    // 第四颗复用小行星模型补上最后一个 90° 空档，保证 360° 没有看不到星球的朝向。
    this.#addPlanet('/models/planets/purple_planet.glb', {
      ...skySpot(245, 90), size: 50, rx: 0.02, ry: -0.9, spin: 0.022,
    });

    // 黄金巨冠：远景浮空的金冠遗迹，作为「圣阳王座」的意象
    this.#addDecorInstances('/models/props/golden_crown.glb', [
      { x: -44, y: 74, z: -238, ry: 0.5, rx: 0.14, normalize: 44 },
    ], 'gold-crown', { normalize: 44 });

    // 金色树林：复用 pine_trees 资产，整棵染成金色，围在场地外圈当「黄金海岸」
    {
      const slots = [];
      for (let i = 0; i < 9; i++) {
        const a = -0.55 + (i / 8) * (Math.PI * 2.1);
        const dist = 96 + rng() * 30;
        slots.push({
          x: Math.cos(a) * dist, z: Math.sin(a) * dist,
          y: -0.4, ry: rng() * Math.PI * 2,
          normalize: 15 + rng() * 8,
        });
      }
      this.#addDecorInstances('/models/pine_trees.glb', slots, 'gold-pine', {
        normalize: 16, tint: 0xffd06a,
      });
    }

    // 金色陨岩 / 火山柱：外圈散落，和场内金色掩体呼应
    {
      const boulders = [];
      for (let i = 0; i < 12; i++) {
        const a = rng() * Math.PI * 2;
        const dist = 94 + rng() * 42;
        boulders.push({
          x: Math.cos(a) * dist, z: Math.sin(a) * dist,
          y: -1.2 - rng() * 1.5, ry: rng() * Math.PI * 2,
          normalize: 7 + rng() * 6,
        });
      }
      this.#addDecorInstances('/models/rock_boulder.glb', boulders, 'gold-boulder', {
        normalize: 9, tint: 0xffc45c,
      });
      const pillars = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.35;
        const dist = 112 + rng() * 24;
        pillars.push({
          x: Math.cos(a) * dist, z: Math.sin(a) * dist,
          y: -2.5, ry: rng() * Math.PI * 2,
          normalize: 20 + rng() * 10,
        });
      }
      this.#addDecorInstances('/models/magma/volcanic_pillar.glb', pillars, 'gold-pillar', {
        normalize: 24, tint: 0xffbe4a,
      });
    }

    // 金色流星雨：斜向坠落的金色光点，落到海面后回到高空循环
    this.#particles(
      420, 0xfff0c0, 1.05, 0.92,
      () => ({
        x: (rng() - 0.5) * 340,
        y: 20 + rng() * 150,
        z: (rng() - 0.5) * 340,
        fall: 34 + rng() * 46,
        drift: -8 - rng() * 12,
        size: rng(),
      }),
      (data, pos, geo, time, dt) => {
        for (let i = 0; i < data.length; i++) {
          const d = data[i];
          d.y -= d.fall * dt;
          d.x += d.drift * dt;
          if (d.y < 0.5) {
            d.y = 130 + rng() * 50;
            d.x = (rng() - 0.5) * 340;
            d.z = (rng() - 0.5) * 340;
          }
          pos[i * 3] = d.x; pos[i * 3 + 1] = d.y; pos[i * 3 + 2] = d.z;
        }
        geo.attributes.position.needsUpdate = true;
      },
    );
  }

  /**
   * 第四关背景鲸鱼：只在冰海关卡的场地外围绕圈慢游，纯氛围、不参与战斗。
   * 模型走 Boss.js 的缓存加载，材质按实例克隆，共享贴图不在这里释放。
   */
  #buildAmbientWhale() {
    const holder = new THREE.Group();
    holder.name = 'ambient-whale';
    this.scene.add(holder);
    this.ambientGroup = holder;
    loadMonsterModel('/monsters/cartoon_whale.glb').then((gltf) => {
      // 加载回来时可能已经换关：只认当前这一关、且 holder 还是同一个
      // 第 4 / 5 关都是 ice 主题（雪原），都允许挂背景鲸
      if (this.ambientGroup !== holder || getBossTheme(this.stage).props !== 'ice') return;
      const whale = instantiateMonsterModel(gltf, { height: 7.2, sink: 1.6 });
      holder.add(whale);
      const clip = gltf.animations.find((c) => /swim/i.test(c.name)) || gltf.animations[0];
      let mixer = null;
      if (clip) {
        mixer = new THREE.AnimationMixer(whale);
        mixer.clipAction(clip).play();
        this.mixers.push(mixer);
      }
      this.ambientWhales.push({
        mesh: whale, mixer, angle: Math.PI * 1.35, radius: 112, speed: 0.045, y: -1.6,
      });
    }).catch(() => { /* 背景鲸加载失败不影响关卡 */ });
  }

  /**
   * 远景写实行星：GLB 走模块级缓存，克隆后按包围盒归一化到 size 米并居中原点。
   * Earth 这类资产的原生节点带着数万米位移与数万倍负缩放，不重置会飞到场景外，
   * 所以这里统一量包围盒再反推缩放/偏移，不依赖资产原生尺寸。
   * 外层 holder 负责摆放与俯仰，内层 spinGroup 只绕自身 Y 轴缓慢自转。
   */
  #addPlanet(url, { x, y, z, size, rx = 0, ry = 0, spin = 0.02 }) {
    const group = this.group;
    loadDecorScene(url).then((src) => {
      if (!src || !group || !group.parent) return;
      const root = src.clone(true);
      const drop = [];
      root.traverse((o) => {
        if (o.isLight || o.isCamera) { drop.push(o); return; }
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = false;
        // 原始坐标极大时包围球会离谱，视锥剔除会把整颗星球剔掉
        o.frustumCulled = false;
        o.userData.sharedAsset = true;
        const paint = (m) => {
          // 远景不吃雾，否则会被海面雾整颗糊成金白色
          m.fog = false;
          // 透射（KHR_materials_transmission）每帧要额外渲染一遍场景，
          // 远景星球不值得这个开销；关掉后仍是透明材质，观感接近、开销低得多。
          if (m.transmission > 0) {
            m.transmission = 0;
            m.depthWrite = false;
          }
          m.needsUpdate = true;
          return m;
        };
        o.material = Array.isArray(o.material) ? o.material.map(paint) : paint(o.material);
      });
      for (const o of drop) o.parent?.remove(o);
      const raw = new THREE.Box3().setFromObject(root);
      const dim = raw.getSize(new THREE.Vector3());
      const maxDim = Math.max(dim.x, dim.y, dim.z) || 1;
      const s = size / maxDim;
      const center = raw.getCenter(new THREE.Vector3());
      root.scale.multiplyScalar(s);
      root.position.set(-center.x * s, -center.y * s, -center.z * s);
      const holder = new THREE.Group();
      holder.position.set(x, y, z);
      holder.rotation.set(rx, ry, 0);
      const spinGroup = new THREE.Group();
      spinGroup.add(root);
      holder.add(spinGroup);
      group.add(holder);
      if (spin) this.spinners.push({ mesh: spinGroup, speed: spin });
    });
  }

  /**
   * 挂载 GLB 布景实例。几何/贴图来自模块级缓存，实例只克隆节点；
   * 统一打 sharedAsset 标记，换关时 #clear 跳过贴图释放（否则下次进关卡会白模）。
   *
   * opts.normalize：按包围盒最大边缩放到指定米数（不同资产原生尺寸差异很大，
   *   写死 scale 容易做出「一粒米」或「一座山」）。
   * opts.tint：给实例材质染色（金树林/金陨岩复用同一批 GLB）。染色会克隆材质，
   *   克隆体登记到 ownedMats，换关时只释放材质、不碰共享贴图。
   */
  #addDecorInstances(url, slots, name, {
    float = false, normalize = 0, tint = null, emissive = null,
    emissiveIntensity = 0.18, stretch = null, noFog = false,
  } = {}) {
    if (!slots.length) return;
    const group = this.group;
    loadDecorScene(url).then((src) => {
      if (!src || !group || !group.parent) return;
      let maxDim = 0;
      // 顶层 normalize 和逐槽位 normalize 都必须触发包围盒测量。
      // 之前只判断顶层参数，火山锥把目标尺寸写在 slot 上，maxDim 一直是 0，
      // 缩放系数退化成 1，2 米原始模型直接变成 0.7 米小土包，玩家当然看不到。
      if (normalize || slots.some((s) => s.normalize)) {
        const size = new THREE.Box3().setFromObject(src).getSize(new THREE.Vector3());
        maxDim = Math.max(size.x, size.y, size.z) || 1;
      }
      slots.forEach((s, i) => {
        const root = src.clone(true);
        root.position.set(s.x, s.y ?? 0, s.z);
        root.rotation.set(s.rx || 0, s.ry || 0, s.rz || 0);
        // scale 支持数字或 [x,y,z]：木桩这类要"细长"的件不能等比放大。
        // stretch 在归一化之后再乘，用来修正模型原生宽高比（火山锥要拉高才像山）。
        const target = s.normalize ?? normalize;
        const st = s.stretch ?? stretch;
        const k = target && maxDim ? (s.scale ?? 1) * (target / maxDim) : (s.scale ?? 1);
        if (Array.isArray(st)) root.scale.set(k * st[0], k * st[1], k * st[2]);
        else root.scale.setScalar(k);
        root.name = name;
        root.traverse((o) => {
          if (!o.isMesh) return;
          o.castShadow = true;
          o.receiveShadow = true;
          if (tint != null || emissive != null) {
            const paint = (m) => {
              const c = m.clone();
              if (tint != null && c.color) c.color.setHex(tint);
              if (c.emissive) {
                if (emissive != null) {
                  c.emissive.setHex(emissive);
                  c.emissiveIntensity = emissiveIntensity;
                } else if (tint != null) {
                  c.emissive.setHex(tint);
                  c.emissiveIntensity = Math.max(c.emissiveIntensity || 0, 0.18);
                }
              }
              // 远景山体专用：雾会把 150m 外的自发光也压成暗红，关掉雾保留轮廓。
              if (noFog) c.fog = false;
              this.ownedMats.push(c);
              return c;
            };
            o.material = Array.isArray(o.material) ? o.material.map(paint) : paint(o.material);
          }
          o.userData.sharedAsset = true;
        });
        group.add(root);
        if (float) {
          // baseY 默认取落点高度（碎冰/漂垃圾贴水面），海草在 slots 里显式给 -0.15
          this.floaters.push({
            mesh: root,
            baseY: s.baseY ?? (s.y ?? 0),
            wobble: s.wobble ?? 0.8 + (i % 6) * 0.12,
            phase: i * 1.7,
            tilt: s.tilt ?? 0.05,
            spin: s.spin ?? 0,
          });
        }
      });
    });
  }

  #clear() {
    // 换关/退出时撤掉主题海草隐身区；新主题在 #buildTropical 里重新上报。
    this.arena?.setDecorKelpZones?.([]);
    // 金色主题专属的前侧补光（见 #buildSeraph）
    if (this.fillLight) {
      this.scene.remove(this.fillLight);
      this.fillLight.dispose?.();
      this.fillLight = null;
    }
    // 背景鲸独立于主题布景：取下即可，别去遍历释放它共享的 GLB 贴图
    if (this.ambientGroup) {
      this.scene.remove(this.ambientGroup);
      this.ambientGroup = null;
    }
    for (const m of this.mixers) m.stopAllAction();
    this.mixers = [];
    this.ambientWhales = [];
    if (!this.group) return;
    this.group.traverse((o) => {
      // 松树实例共享模块级 GLB 缓存：释放掉下次进同一关会白模/黑块
      if (o.userData?.sharedAsset) return;
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const list = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of list) {
          for (const key of Object.keys(m)) {
            const v = m[key];
            if (v && v.isTexture) v.dispose();
          }
          m.dispose();
        }
      }
    });
    this.scene.remove(this.group);
    this.group = null;
    this.aurora = null;
    // 染色克隆材质：只释放材质本身，贴图仍归模块级缓存所有
    for (const m of this.ownedMats) m.dispose?.();
    this.ownedMats = [];
  }

  dispose() {
    this.#clear();
    // 主题撤掉后浮冰碰撞体也要一起清掉（否则下一关还会撞到"看不见的冰"）
    this.arena?.setDecorColliders?.([]);
    this.floaters = [];
    this.spinners = [];
    this.risers = [];
    this.pulsers = [];
    this.points = [];
  }
}
