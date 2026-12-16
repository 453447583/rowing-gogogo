// 驾驶人角色：一份 GLB（100 骨骼 + 多段 clip）在多个模块里复用。
//
// 关键约定：
// - 素材里的 run/walk/attack 带 root motion（Hip 平移最多 1.68m）。这里在克隆 clip 时
//   把 Hip 的 X/Z 位移减掉，只保留 Y（死亡下蹲需要）。不这么做角色会滑出驾驶座。
// - AnimationClip 不直接改原始 gltf.animations，避免一份动作被一个模块「剥」过之后影响别的模块。
// - 没有模型 / 缺 clip 时全部静默降级：不影响现有赛艇和 BOSS 玩法。
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { createGLTFLoader } from './gltfLoader.js';
import { CHARACTERS, getCharacter, getSlot, DEFAULT_CHARACTER_ID } from '../data/characters.js';

const loadCache = new Map();

/**
 * 角色 / 武器 GLB 的缓存版本号。
 *
 * 为什么需要：server.js 给非 /assets/ 的静态文件下的是 `Cache-Control: max-age=604800`
 * （7 天强缓存 + 30 天 stale-while-revalidate），而 models 里的角色模型一直是**同名覆盖**。
 * 换模型（比如给 girl01 补 6 段 slash_* 招式动作）之后，老玩家浏览器里仍然是旧 GLB：
 * J/K 用的 attack_magic / attack_magic2 旧包里就有 → 有动作；
 * 1~6 用的 slash_double…slash_combo4 旧包里没有 → actions 里取不到，
 * play() 回落到 walk 基础姿态，表现就是「按 1-6 没有骨骼动作」。
 *
 * 口径：**每次替换同名模型必须 +1**，URL 带上版本号即可绕开旧缓存。
 */
export const MODEL_CACHE_VERSION = '2026-12-14.4';

/** 翻滚残影参数（见 #spawnRollGhost）：最多 3 具同时在场，低配不会掉帧。 */
const ROLL_GHOST_MAX = 3;
const ROLL_GHOST_LIFE = 0.2;
const ROLL_GHOST_GAP = 0.08;
const ROLL_GHOST_OPACITY = 0.34;
const ROLL_GHOST_COLOR = 0xbfe8ff;

/** 给模型 URL 挂版本号；已经有 query 的按 & 拼，不覆盖调用方自定义参数。 */
function versioned(url) {
  if (!url || typeof url !== 'string') return url;
  if (/[?&]v=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'v=' + MODEL_CACHE_VERSION;
}

function loadGlb(rawUrl) {
  const url = versioned(rawUrl);
  if (!loadCache.has(url)) {
    loadCache.set(url, new Promise((resolve, reject) => {
      createGLTFLoader().load(url, resolve, undefined, reject);
    }));
  }
  return loadCache.get(url);
}

/**
 * 后台预热四份领奖台胜利姿势 GLB。
 * 领奖台只有 10 秒，等冲线后才加载会来不及（podiumRigs 被清空 → 台上没人）。
 * 开赛后空闲时预热，冲线时直接命中 loadCache，台上立刻有人。
 */
export function preloadPodiumModels() {
  const urls = [...new Set(Object.values(CHARACTERS).map((d) => d.podiumModel).filter(Boolean))];
  return Promise.allSettled(urls.map((url) => loadGlb(url)));
}

/**
 * 从剑模顶点实测「柄部几何中心」和「剑尖中心」。
 *
 * 两个必须避开的坑（2026-12-03 用户截图悬空反馈的根因）：
 * 1. Sparks 特效只有 4 个顶点，却把 bbox 从 y[-0.398,0.422] 撑到 [-0.95,1.05]。
 *    按 bbox 比例取「柄区 y>0.61」在主网格上一个点都取不到，grip/tip 全走
 *    fallback 落到剑外的凭空点，剑自然悬空。所以特效面片（顶点数极少）必须排除。
 * 2. 剑模是沿 X 轴横放的（主网格 x[-1.08,0.87]，y/z 都不到 0.5），不是沿 Y。
 *    主轴必须按实际跨度取，不能写死 Y。
 *
 * 握柄端判定：黑曜石剑的柄是带缠纹的细杆（末端 12% 有 4043 顶点），而剑尖
 * 是光滑宽刃（另一端只有 46 顶点）。所以顶点多的一端 = 柄，少的一端 = 尖。
 */
function bladeAnchors(sword) {
  const pts = [];
  const v = new THREE.Vector3();
  sword.updateWorldMatrix(true, true);
  const inv = sword.matrixWorld.clone().invert();
  sword.traverse((o) => {
    if (!o.isMesh || o.visible === false || !o.geometry) return;
    const pos = o.geometry.getAttribute('position');
    // Sparks 发光面片仅 4 顶点；按顶点数过滤，不依赖材质名，换同类素材也稳。
    if (!pos || pos.count < 50) return;
    for (let i = 0; i < pos.count; i++) {
      pts.push(v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv).clone());
    }
  });
  if (!pts.length) return null;

  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const p of pts) { min.min(p); max.max(p); }
  const size = max.clone().sub(min);
  // 主轴 = 跨度最大的轴。本项目剑沿 X 横放；换竖放的剑模也能自适应。
  const axis = size.x >= size.y ? (size.x >= size.z ? 'x' : 'z') : (size.y >= size.z ? 'y' : 'z');
  const span = size[axis] || 1;
  const band = span * 0.12;
  const loPts = [], hiPts = [];
  for (const p of pts) {
    if (p[axis] <= min[axis] + band) loPts.push(p);
    if (p[axis] >= max[axis] - band) hiPts.push(p);
  }
  const gripPts = loPts.length >= hiPts.length ? loPts : hiPts;
  const tipPts = loPts.length >= hiPts.length ? hiPts : loPts;
  const grip = new THREE.Vector3();
  for (const p of gripPts) grip.add(p);
  if (gripPts.length) grip.divideScalar(gripPts.length);
  const tip = new THREE.Vector3();
  for (const p of tipPts) tip.add(p);
  if (tipPts.length) tip.divideScalar(tipPts.length);
  return { grip, tip, span };
}

/**
 * 钉死根骨的水平位移，保留垂直位移（死亡下蹲要用）。
 *
 * 为什么不是「减首帧」：那只会把轨迹起点归零，整段幅度一点不变。实测本项目
 * walk 的 Hip 沿 Z 仍有 0.92m、run 仍有 1.68m 的水平位移，动画每循环一轮身体
 * 就前窜近 1 米再瞬间跳回起点 —— 表现为「按住方向键走一段又从前面重复」。
 * 标准第三人称控制器（three.js 官方示例 / Alex-DG 控制器）的口径是：动画只
 * 负责姿态，世界位移完全由代码 per-frame 累加（BossMode#updateOnFoot 已在做）。
 * 因此这里把 X/Z 整段钉成首帧常量，Y 原样保留。
 */
function stripRootMotion(clip) {
  const out = clip.clone();
  out.tracks = out.tracks.map((track) => {
    if (!/\.position$/.test(track.name)) return track;
    // 女角色根骨叫 Hip，男角色是 Mixamo 的 mixamorigHips，两种都要剥。
    if (!/(^|\/)(Hip|Hips|mixamorigHips|HIFER)\.position$/.test(track.name) && track.name !== 'position') return track;
    const values = Array.from(track.values || []);
    if (values.length < 3) return track;
    const ox = values[0] || 0;
    const oz = values[2] || 0;
    let changed = false;
    for (let i = 0; i < values.length; i += 3) {
      // 整段钉成首帧常量，而不是减首帧：这样幅度归零，动画循环不再推着身体跑。
      // Y（values[i+1]）保持原样，下蹲/跃起等垂直姿态不受影响。
      if (values[i] !== ox || values[i + 2] !== oz) changed = true;
      values[i] = ox;
      values[i + 2] = oz;
    }
    if (!changed) return track;
    return new THREE.VectorKeyframeTrack(track.name, Array.from(track.times), values);
  });
  return out;
}

export class CharacterRig {
  /**
   * @param {object} opts
   *   scene     THREE.Scene，下车时要把角色挪到世界坐标
   *   characterId  角色 id（见 src/data/characters.js）
   *   slot      模块槽位名（register/race/bossFoot/...），只决定默认姿态和速度
   *   autoLoad  默认 true
   */
  constructor(opts = {}) {
    this.scene = opts.scene || null;
    // 独立预览（注册页 / 大厅抽屉）要把模型放进自己的场景；
    // 赛场里 rig 会由 attachTo 挂到船体上，不能先丢到世界原点闪一下。
    this.autoAdd = opts.autoAdd === true;
    this.def = getCharacter(opts.characterId || DEFAULT_CHARACTER_ID);
    // 领奖台等模块可以临时换一份轻量胜利姿势 GLB：只替换模型来源和动作表，
    // 不改角色主模型（主模型里那套 sit/attack/... 仍需保留给比赛和下车战斗）。
    this.modelUrl = opts.modelUrl || this.def.url;
    this.clips = opts.clips || this.def.clips || {};
    this.slotName = opts.slot || '';
    this.slot = getSlot(this.slotName);
    this.root = null;
    this.mixer = null;
    this.actions = new Map();
    this.current = null;
    this.currentKey = null;
    this.onceAction = null;
    this.onceHold = false;
    // 法杖（玲珑）：静态 GLB 挂右手，杖尖空节点供圣光光束取起点。
    this.staff = null;
    this.staffTip = null;
    this.staffGripLocal = null;
    this.staffCenterLocal = null;
    // 坐姿髋骨高度（模型单位）：attachTo 时用它把角色下沉到坐垫上，见 #measureSitHip
    this.sitHipHeight = 0;
    this.basePose = this.slot?.pose || 'sit';
    this.speed = this.slot?.speed ?? 1;
    this.loaded = false;
    this.failed = false;
    this._loadPromise = null;
    // 异步 load 可能被 dispose 抢先：加载完必须检查这个标记，
    // 否则旧 rig 的根会把 T-POSE 模型重新挂回场景（预览台反复切角色时的残影）。
    this._disposed = false;
    if (opts.autoLoad !== false) this.load();
  }

  async load() {
    if (!this.modelUrl || this.def.locked) return false;
    if (this._loadPromise) return this._loadPromise;
    this._loadPromise = (async () => {
      try {
        const gltf = await loadGlb(this.modelUrl);
        // 切换角色/关闭预览时本实例可能已被 dispose（构造函数里 autoLoad 已在途）。
        // 此时绝不能把 root 挂回场景：那会留下一个没有 update 驱动的绑定姿势模型，
        // 表现就是预览台上多出一具 T-POSE 残影（双开/快速切角尤其容易触发）。
        if (this._disposed) return false;
        this.root = cloneSkeleton(gltf.scene);
        this.root.name = `character_${this.def.id}`;
        // 驾驶人虽然坐在船体 modelRoot 下，但贴图永远属于角色自己。
        // 船体的海草隐身/幽灵/受击染色等临时材质遍历必须靠这个标记跳过它，
        // 否则艇毁下车后角色带着被染白的克隆材质离开船体，就再也还原不回来了。
        this.root.userData.__characterRig = true;
        if (this.autoAdd && this.scene) this.scene.add(this.root);
        // 源模型里不跟动作走的装饰层（女角色的精灵翅膀），全部隐藏，避免 T 字残影。
        for (const name of this.def.hideMeshes || []) {
          const mesh = this.root.getObjectByName(name);
          if (mesh) mesh.visible = false;
        }
        // 骨骼动画包围盒会随动作变化，关掉剔除，避免坐下/下车瞬间整个人消失。
        this.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
        this.mixer = new THREE.AnimationMixer(this.root);
        this.mixer.addEventListener('finished', (e) => {
          if (e.action !== this.onceAction) return;
          this.onceAction = null;
          if (!this.onceHold) this.play(this.basePose, { fade: 0.25 });
        });
        const byName = new Map((gltf.animations || []).map((a) => [a.name, a]));
        const missing = [];
        for (const [key, clipName] of Object.entries(this.clips)) {
          const clip = byName.get(clipName);
          if (!clip) { missing.push(`${key}→${clipName}`); continue; }
          const action = this.mixer.clipAction(stripRootMotion(clip));
          action.setLoop(THREE.LoopRepeat, Infinity);
          this.actions.set(key, action);
        }
        // 缺动作不再"静默降级"：旧缓存模型会让招式键回落到基础姿态，
        // 表现像「按键没反应」。这里把缺的槽位打出来，一眼能看出是模型版本不对。
        if (missing.length) {
          console.warn('[character] 模型缺少动作槽（多半是浏览器缓存了旧 GLB）:',
            this.def.id, missing.join(', '), '实测动画:', (gltf.animations || []).map((a) => a.name).join(','));
        }
        // 倍速只作用于当前基础姿态（走/跑），不要放在 mixer 上：
        // mixer.timeScale 会把攻击、受击、死亡这些一次性动作一起加速，
        // 看起来像快进。真正的步频匹配用 action.timeScale，见 setSpeed/play。
        this.mixer.timeScale = 1;
        this.sitHipHeight = this.#measureSitHip();
        this.loaded = true;
        if (this.slot?.pose) this.play(this.slot.pose, { fade: 0, loop: this.slot.loop !== false });
        return true;
      } catch (err) {
        this.failed = true;
        console.warn('[character] 角色模型加载失败，跳过驾驶人:', this.modelUrl, err?.message || err);
        return false;
      }
    })();
    return this._loadPromise;
  }

  /**
   * 量一次坐姿里髋骨离根节点的高度（模型单位）。
   * 新一批 sit 动作（Blender 重定向）把髋骨抬到 ~0.27，如果直接把根节点放在座面上，
   * 整个角色会悬在坐垫上方；attachTo 用它把根节点下沉，让臀部真正压在坐垫上。
   */
  #measureSitHip() {
    const act = this.actions.get('sit');
    if (!act || !this.mixer || !this.root) return 0;
    const hip = this.root.getObjectByName('Hip')
      || this.root.getObjectByName('Hips')
      || this.root.getObjectByName('mixamorigHips')
      || this.root.getObjectByName('HIFER');
    if (!hip) return 0;
    try {
      this.mixer.stopAllAction();
      act.reset().play();
      this.mixer.update(0.25);
      this.root.updateMatrixWorld(true);
      const hp = hip.getWorldPosition(new THREE.Vector3());
      const rp = this.root.getWorldPosition(new THREE.Vector3());
      const h = (hp.y - rp.y) / (this.root.scale.y || 1);
      act.stop();
      this.mixer.stopAllAction();
      this.current = null;
      return Math.max(0, h);
    } catch {
      return 0;
    }
  }

  /** 挂到船体 / 任意父节点上（局部坐标）。 */
  attachTo(parent, seat = {}) {
    if (!this.root || !parent) return;
    const s = { ...(this.def.seat || {}), ...seat };
    let y = s.y ?? 0.92;
    // 甲板高度从实际船体网格射线取，不用手写常量：每艘船的吃水线 / 舱盖高度都不同，
    // 手写 y 必然导致一部分船悬空、一部分船陷进船壳里。
    if (s.deckRaycast && parent.isObject3D) {
      parent.updateWorldMatrix(true, true);
      const ray = new THREE.Raycaster();
      const origin = parent.localToWorld(new THREE.Vector3(s.x || 0, 20, s.z || 0));
      const dir = new THREE.Vector3(0, -1, 0).transformDirection(parent.matrixWorld);
      ray.set(origin, dir);
      const hits = ray.intersectObject(parent, true);
      if (hits.length) {
        const local = parent.worldToLocal(hits[0].point.clone());
        if (Number.isFinite(local.y)) y = local.y + (s.yOffset || 0.04);
      }
    }
    // 没有真实座舱的船（青锋 / 磐石 / 长鲸）：在舱口同一点补一张鞍座，
    // 否则角色只是落在舱盖高点上，追尾镜头里像浮在船上方。
    this.#buildDriverSeat(parent, s, y);
    parent.add(this.root);
    const seatScale = (s.scale || 1) * (this.def.visualScale || 1);
    this.root.scale.setScalar(seatScale);
    // 坐姿补偿：sit 动作把髋骨抬高（~0.27 模型单位），根节点若直接放在座面会悬空。
    // 下沉 sitHipHeight×scale - 0.05，让髋骨落在坐垫顶面上方约 5cm（臀部陷进坐垫）。
    // 骑牛（mount）等特殊挂点不参与，避免把人塞进怪物身体。
    let rootY = y;
    if (this.slot?.pose === 'sit' && this.sitHipHeight > 0 && !s.mount) {
      rootY = y - Math.max(0, this.sitHipHeight * seatScale - 0.05);
    }
    this.root.position.set(s.x || 0, rootY, s.z || 0);
    this.root.rotation.set(0, s.rotationY || 0, 0);
    this.root.visible = true;
  }

  /**
   * 驾驶座鞍座：底座 + 坐垫 + 靠背 + 背板亮条。
   * 只给 seat.saddle 有配置的船生成；挂点与角色完全同点，坐垫顶面比髋部低 2~3cm，
   * 角色看起来是"陷进坐垫"而不是悬空。重复挂载（复活 / 换关）先清掉旧的，避免叠模型。
   */
  #buildDriverSeat(parent, s, y) {
    const cfg = s.saddle;
    if (!cfg || !parent?.isObject3D) return;
    const old = parent.getObjectByName('driver-saddle');
    if (old) {
      old.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry?.dispose();
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) m?.dispose?.();
      });
      old.removeFromParent();
    }
    const w = Number(cfg.width) || 0.54;
    const d = Number(cfg.depth) || 0.6;
    const accent = new THREE.Color(cfg.accent ?? 0x7fd4ff);
    const leather = new THREE.MeshStandardMaterial({
      color: cfg.color ?? 0x202833, metalness: 0.28, roughness: 0.62,
    });
    const trim = new THREE.MeshStandardMaterial({
      color: accent, emissive: accent.clone().multiplyScalar(0.45),
      metalness: 0.45, roughness: 0.42,
    });
    const g = new THREE.Group();
    g.name = 'driver-saddle';
    g.position.set(s.x || 0, y, s.z || 0);
    const add = (geo, mat, x, yy, z, rx = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yy, z);
      m.rotation.x = rx;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
      return m;
    };
    // 底座：压住舱盖高点，鞍座边缘不会悬空
    add(new THREE.BoxGeometry(w + 0.10, 0.07, d + 0.10), leather, 0, -0.105, 0);
    // 坐垫：压扁的椭球，髋部正好陷进去 2~3cm
    const pad = add(new THREE.SphereGeometry(1, 16, 10), leather, 0, -0.03, 0.01);
    pad.scale.set(w * 0.5, 0.055, d * 0.5);
    // 靠背：压扁的椭球比方块更像包覆式座椅，向后倾 12°（船头是 +Z，靠背在 -Z 侧）
    const back = add(new THREE.SphereGeometry(1, 16, 12), leather, 0, 0.195, -d * 0.40, -0.20);
    back.scale.set(w * 0.44, 0.25, 0.055);
    // 靠背背面亮条：追尾镜头正对靠背，夜里也能一眼看出这是座椅
    add(new THREE.BoxGeometry(0.045, 0.32, 0.02), trim, 0, 0.16, -d * 0.40 - 0.055, -0.20);
    // 两侧小侧翼：把坐垫和靠背在视觉上连成一体
    const bolL = add(new THREE.SphereGeometry(1, 10, 8), leather, -w * 0.46, 0.0, -d * 0.08);
    bolL.scale.set(0.04, 0.08, d * 0.30);
    const bolR = add(new THREE.SphereGeometry(1, 10, 8), leather, w * 0.46, 0.0, -d * 0.08);
    bolR.scale.set(0.04, 0.08, d * 0.30);
    parent.add(g);
  }

  /** 下车：从船体摘下来，放到世界坐标。heading 与船头一致。 */
  detachToWorld(x, y, z, heading = 0, scale = 1) {
    if (!this.root) return;
    this.root.removeFromParent();
    if (this.scene) this.scene.add(this.root);
    this.root.position.set(x, y, z);
    this.root.rotation.set(0, heading, 0);
    this.root.scale.setScalar(scale * (this.def.visualScale || 1));
    this.root.visible = true;
  }

  /**
   * 把剑挂到右手骨骼。剑是静态 GLB（无骨骼无动画），这里做四件事：
   * 隐藏 Sparks 红色特效面片、按角色决定是否染色、归一到手持长度，
   * 并在剑尖放一个空节点供近战特效取世界坐标。
   *
   * 默认 URL / 参数走 characters.js 的角色配置（def.sword / def.swordOpts）：
   * 磐盾 2026-12-15 换成用户上传的新剑（tank_sword.glb，自带 PBR 贴图，不染色）。
   */
  async attachSword(url = (this.def?.sword || '/models/hero_sword_obsidian.glb'), opts = {}) {
    if (!this.root || this.sword) return !!this.sword;
    const o = { ...(this.def?.swordOpts || {}), ...opts };
    try {
      const gltf = await loadGlb(url);
      const sword = gltf.scene.clone(true);
      const keepMaterials = o.keepMaterials === true;
      sword.traverse((node) => {
        if (!node.isMesh) return;
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        // Sparks 是一整张巨大红色发光面片，挂在角色手上会盖住半个屏幕。
        if (mats.some((m) => /spark/i.test(m?.name || ''))) { node.visible = false; return; }
        if (keepMaterials) {
          // 新剑自带 baseColor / normal / metallicRoughness 贴图，染色会把贴图整片盖掉。
          node.material = Array.isArray(node.material)
            ? node.material.map((m) => m.clone())
            : node.material.clone();
          return;
        }
        const dyed = mats.map((m) => {
          const c = (m || new THREE.MeshStandardMaterial()).clone();
          const tank = this.def?.id === 'tank01';
          c.color = new THREE.Color(tank ? 0xbddefa : 0xffd8a8);
          c.metalness = tank ? 0.65 : 0.32;
          c.roughness = 0.42;
          c.emissive = new THREE.Color(0x2a1405);
          return c;
        });
        node.material = Array.isArray(node.material) ? dyed : dyed[0];
      });
      // 先用主体网格实测柄心/剑尖。注意必须在缩放前测：Box3.setFromObject 会把
      // Sparks 的 4 个国家面片算进去，撑大 bbox，这是上一版剑悬空的根因。
      const anchors = bladeAnchors(sword);
      if (!anchors) return false;
      sword.scale.setScalar((Number(o.span) || 1.35) / anchors.span);
      // 女角色骨骼叫 R_Hand，男角色是 Mixamo 的 mixamorigRightHand。
      const hand = this.root.getObjectByName('R_Hand') || this.root.getObjectByName('mixamorigRightHand');
      if (!hand) return false;
      hand.add(sword);

      // 把「柄 → 尖」轴对齐到角色局部的「下 + 前 + 左」（参考图7 的持剑姿势）：
      // 剑尖斜向身体反方向（左手侧）下方，不再是竖握朝天。
      // 再把柄心严格挪到手骨原点，得到右手自然垂剑的姿势。
      const tipLocal = anchors.tip;
      const gripLocal = anchors.grip;
      const bladeLocal = tipLocal.clone().sub(gripLocal).normalize();
      // 角色局部：面向 +Z，右手在 +X；-X = 身体反方向（左），-Y = 向下，
      // +Z 留一点前倾避免剑刃插进自己腿里。
      // 2026-12-05 二次修正：-0.88 过陡，剑尖会插到水面下；改折中角度，
      // 仍保持「斜向身体反方向向下」，但 y 只到 -0.62，大剑长度不动。
      const wantLocal = new THREE.Vector3(...(o.wantLocal || [-0.58, -0.62, 0.20])).normalize();
      this.root.updateWorldMatrix(true, true);
      const rootQ = new THREE.Quaternion();
      this.root.getWorldQuaternion(rootQ);
      const handQ = new THREE.Quaternion();
      hand.getWorldQuaternion(handQ);
      const wantHand = wantLocal.clone().applyQuaternion(rootQ).applyQuaternion(handQ.clone().invert());
      const gripQ = new THREE.Quaternion().setFromUnitVectors(bladeLocal, wantHand);
      sword.quaternion.copy(gripQ);
      // 记住剑模的「柄→尖」局部轴和期望角色方向：手骨会被 idle/挥砍动画持续旋转，
      // 剑作为手骨子节点会跟着飘（实测 sit 静止态剑从竖握漂成水平前指）。
      // update() 在闲时用这两值每帧把剑方向拉回竖握；攻击 onceAction 期间不校正，
      // 让挥砍骨骼动作自然带动剑。
      this.swordBladeLocal = bladeLocal.clone();
      this.swordWantLocal = wantLocal.clone();
      this.swordRecoverT = 0;
      // 握点回手心：gripLocal 先乘剑的归一缩放，再转进手骨局部。
      const gripOffset = gripLocal.clone().multiplyScalar(sword.scale.x).applyQuaternion(gripQ);
      sword.position.copy(gripOffset).negate();

      // 剑尖空节点：近战特效从这里取世界坐标，方向由 getSwordDirection() 提供。
      const tip = new THREE.Object3D();
      tip.position.copy(tipLocal);
      sword.add(tip);
      this.sword = sword;
      this.swordTip = tip;
      this.swordGripLocal = gripLocal;
      // 供剑身特效使用：握点/剑尖在剑局部空间里的实测位置（方向比 bbox 猜可靠）
      sword.userData.gripLocal = gripLocal.clone();
      sword.userData.tipLocal = tipLocal.clone();
      return true;
    } catch (err) {
      console.warn('[character] 剑加载失败，近战特效退化为手部位置:', err?.message || err);
      return false;
    }
  }

  /** 剑尖世界坐标；剑未挂好时退化为右手位置，保证特效永远有起点。 */
  getSwordTip(out = new THREE.Vector3()) {
    if (this.swordTip) return this.swordTip.getWorldPosition(out);
    const hand = this.root?.getObjectByName('R_Hand') || this.root?.getObjectByName('mixamorigRightHand');
    if (hand) return hand.getWorldPosition(out);
    return out.set(0, 1, 0);
  }

  /** 握柄点世界坐标：技能方向的起点，和剑尖连成「剑所指的方向」。 */
  getSwordGrip(out = new THREE.Vector3()) {
    if (this.sword && this.swordGripLocal) {
      this.sword.updateWorldMatrix(true, false);
      return this.sword.localToWorld(out.copy(this.swordGripLocal));
    }
    const hand = this.root?.getObjectByName('R_Hand') || this.root?.getObjectByName('mixamorigRightHand');
    if (hand) return hand.getWorldPosition(out);
    return out.set(0, 1, 0);
  }

  /** 盾牌中心世界坐标；盾未挂好时退化为左手位置，保证盾系特效永远有起点。 */
  getShieldCenter(out = new THREE.Vector3()) {
    if (this.shield) return this.shield.getWorldPosition(out);
    const hand = this.root?.getObjectByName('L_Hand') || this.root?.getObjectByName('mixamorigLeftHand');
    if (hand) return hand.getWorldPosition(out);
    return out.set(0, 1, 0);
  }

  /** 剑的世界方向（握柄 → 剑尖单位向量）；未挂剑时退化为角色前方。 */
  getSwordDirection(out = new THREE.Vector3()) {
    if (!this.swordTip || !this.sword) return out.set(0, 0, 1);
    const tip = this.swordTip.getWorldPosition(new THREE.Vector3());
    const grip = this.getSwordGrip(new THREE.Vector3());
    out.copy(tip).sub(grip);
    if (out.lengthSq() < 1e-8) return out.set(0, 0, 1);
    return out.normalize();
  }

  /**
   * 把白羽金弓挂到左手骨骼（男角色远程主力）。
   * 素材 bow_and_arrow.glb 的箭矢原本孤立在弓右侧约 1.7m（x≈1.0，弓本体 x≈-0.6），
   * 直接挂手会像箭凭空飘着。这里把箭矢 5 个 mesh 收进一个小 pivot，平移到弓弦
   * 中心并转成水平搭箭；弓弦中点再放一个空节点，供远程特效取起点。
   */
  async attachBow(url = '/models/hero_bow.glb') {
    if (!this.root || this.bow) return !!this.bow;
    try {
      const gltf = await loadGlb(url);
      const bow = gltf.scene.clone(true);
      // 弓按最长边归一到 1.9m：角色身高 1.13，持弓约到肩，画面里看得清又不夸张。
      const rawBox = new THREE.Box3().setFromObject(bow);
      const rawSize = rawBox.getSize(new THREE.Vector3());
      const rawSpan = Math.max(rawSize.x, rawSize.y, rawSize.z) || 1;
      const k = 1.9 / rawSpan;

      // 找出弓弦（Cube_Material001_0，竖直细杆）与箭矢 mesh（x≈1.0 的一组）。
      // 用模型本地 bbox 中心判定，不用写死节点名，换同类素材也能复用。
      bow.updateWorldMatrix(true, true);
      const meshes = [];
      bow.traverse((o) => { if (o.isMesh) meshes.push(o); });
      let stringMesh = null;
      const arrowMeshes = [];
      for (const m of meshes) {
        const b = new THREE.Box3().setFromObject(m);
        const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
        // 弓弦：几乎零厚度、竖向很长、位于弓身附近（x 接近 0）。
        if (s.x < 0.06 && s.y > 1.5 && Math.abs(c.x) < 0.2) stringMesh = stringMesh || m;
        // 箭矢：中心明显在弓右侧（x > 0.6）。
        if (c.x > 0.6) arrowMeshes.push(m);
      }

      // 搭箭：把箭矢收进 pivot，中心对到弓弦中点，转成水平（箭头朝弓的 -X 前方）。
      if (arrowMeshes.length) {
        const pivot = new THREE.Group();
        pivot.name = 'arrowPivot';
        bow.add(pivot);
        bow.updateWorldMatrix(true, true);
        for (const m of arrowMeshes) pivot.attach(m);
        // attach 后箭矢相对 pivot 的世界位置保留；把它整体挪到弓弦 x≈0 处。
        const ab = new THREE.Box3().setFromObject(pivot);
        const ac = ab.getCenter(new THREE.Vector3());
        pivot.position.x -= ac.x;         // 箭中心回到 x=0（弓弦所在）
        pivot.position.z -= ac.z;
        pivot.rotation.z = -Math.PI / 2;  // 竖箭转成水平搭弦
      }

      // 挂左手：男角色是 Mixamo 的 mixamorigLeftHand，女角色无此骨则不挂。
      const hand = this.root.getObjectByName('mixamorigLeftHand')
        || this.root.getObjectByName('L_Hand') || this.root.getObjectByName('LeftHand');
      if (!hand) return false;
      hand.add(bow);
      bow.scale.setScalar(k);
      // 弓身通常要沿小臂竖起；绕 X 轻微前倾让弓弦朝向角色正前方。
      bow.position.set(0, 0, 0);
      bow.rotation.set(0.12, 0, 0);
      // 关键：刚重设过挂点缩放/旋转，矩阵还是旧的。下面量弓弦世界包围盒再
      // worldToLocal()，用旧矩阵会把世界坐标当局部坐标写进去（曾算到 -34,-12,-32），
      // 结果箭从天上/几十米外发出。先刷新整条父子链。
      bow.updateWorldMatrix(true, true);

      // 弓弦中点标记：远程特效从此处发出，取不到时退化为左手世界坐标。
      const anchor = new THREE.Object3D();
      anchor.name = 'bowStringAnchor';
      if (stringMesh) {
        const sb = new THREE.Box3().setFromObject(stringMesh);
        const sc = sb.getCenter(new THREE.Vector3());
        anchor.position.copy(bow.worldToLocal(sc));
      } else {
        anchor.position.set(0, 0, 0);
      }
      bow.add(anchor);
      this.bow = bow;
      this.bowString = anchor;
      this.onBowReady?.(bow);
      return true;
    } catch (err) {
      console.warn('[character] 弓加载失败，远程特效退化为手部位置:', err?.message || err);
      return false;
    }
  }

  /** 弓弦世界坐标；弓未挂好时退化为左手位置。 */
  getBowString(out = new THREE.Vector3()) {
    if (this.bowString) return this.bowString.getWorldPosition(out);
    const hand = this.root?.getObjectByName('mixamorigLeftHand')
      || this.root?.getObjectByName('L_Hand') || this.root?.getObjectByName('LeftHand');
    if (hand) return hand.getWorldPosition(out);
    return out.set(0, 1, 0);
  }

  /**
   * 玲珑法杖：静态 GLB 挂右手 R_Hand。
   * 素材 fazhang.glb 沿 Y 轴竖立（y: 0→1.199），把底端锁到手心、杖尖放空节点，
   * 光束/治疗特效从杖尖发出，不凭空从胸口冒。
   */
  /**
   * @param {object} opts
   *   span       目标长度（默认 1.55，玲珑用的旧口径）
   *   gripRatio  握点在武器竖向的位置：0=底端，0.5=中点（默认 0.5）
   *   rotationX/Y/Z  本地旋转偏移（默认 0）
   *   quaternion 直接指定手骨局部朝向 [x,y,z,w]，优先于 rotationX/Y/Z
   *              （术士杖位用独立预览页按 standStill 姿态量出来的固定值）
   *   offsetLocal  在手骨局部的额外位移 [x,y,z]，用于把杖身挪到掌心前方
   * 术士的 fazhang.glb 是 Y 轴竖立、杖头很大：0.98m + 下 30% 握点，
   * 朝向用手骨局部四元数固定（竖直、略前倾），避免原来的「斜到背后」。
   */
  /**
   * 磐盾左手盾牌：静态 GLB 挂左手，盾面朝角色正前方、长轴竖直。
   *
   * 2026-12-14 修正（用户反馈「盾牌像垂直于身体、漂在身上穿模」）：
   *  · 旧版 `shield.quaternion = identity` 直接挂 L_Hand。手骨 rest 旋转本身带
   *    约 90° 倾斜，盾牌继承后整块**躺平**（牌面朝天），从追尾镜头看就是一块
   *    横着漂在玩家身上的板；
   *  · 旧版把包围盒中心当握点，但盾牌在模型里是偏在一侧的，越挂越歪；
   *  · 旧版按「最大跨度」归一，遇到带挂带/凸台的模型会缩成小圆片。
   * 现在统一在**世界空间**摆位：
   *  ① 本地包围盒判定最薄轴（牌面法线）/ 最长轴（竖直），构造「薄轴→+Z、
   *    长轴→+Y」的旋转，再用 rootQ / handQ 换算到手骨局部（顺带抵消手骨 rest 旋转）；
   *  ② 尺寸按长轴归一（span = 盾牌世界高度，随角色 FOOT_SCALE 等比缩放）；
   *  ③ 位置 =「手骨世界坐标 → 沿角色外侧/前方/上方微调 → 换回手骨局部」，
   *    盾背中心压在掌心上，不靠手调 offsetLocal。
   * 盾牌挂在 hand 下，格挡/挥盾动作会带着它一起转（就是这样才像握着）。
   * @param {object} opts
   *   span     盾牌高度（角色模型单位，默认 0.75）
   *   side     向角色外侧平移（默认 0.24）
   *   forward  向角色前方平移（默认 0.10）
   *   lift     向上抬高（默认 0.03）
   *   quaternion  额外的模型本地朝向修正 [x,y,z,w]（默认无）
   */
  async attachShield(url = '/models/tank_shield.glb', opts = {}) {
    if (!this.root || this.shield) return !!this.shield;
    try {
      const gltf = await loadGlb(url);
      const shield = gltf.scene.clone(true);
      const hand = this.root.getObjectByName('L_Hand')
        || this.root.getObjectByName('mixamorigLeftHand') || this.root.getObjectByName('LeftHand');
      if (!hand) return false;
      this.root.updateWorldMatrix(true, true);
      const handW = hand.getWorldPosition(new THREE.Vector3());
      const handQ = hand.getWorldQuaternion(new THREE.Quaternion());
      const handS = hand.getWorldScale(new THREE.Vector3()).x || 1;
      const rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
      const rootS = this.root.getWorldScale(new THREE.Vector3()).x || 1;

      // ① 本地包围盒（还没挂父级，量到的是模型自身坐标）
      shield.updateWorldMatrix(true, true);
      const lb = new THREE.Box3().setFromObject(shield);
      const lsize = lb.getSize(new THREE.Vector3());
      const lcenter = lb.getCenter(new THREE.Vector3());
      const rank = [['x', lsize.x], ['y', lsize.y], ['z', lsize.z]].sort((a, b) => a[1] - b[1]);
      const [thin, mid, long] = rank.map((r) => r[0]);
      const axisVec = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
      const handedness = new THREE.Vector3().crossVectors(axisVec[thin], axisVec[mid]).dot(axisVec[long]);
      const basisSrc = new THREE.Matrix4().makeBasis(axisVec[thin], axisVec[mid], axisVec[long]);
      // 薄轴→+Z（牌面朝角色前方），长轴→+Y（竖直）；中轴符号保证是纯旋转
      const basisDst = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(handedness > 0 ? 1 : -1, 0, 0),
        new THREE.Vector3(0, 1, 0),
      );
      const qModel = new THREE.Quaternion()
        .setFromRotationMatrix(basisDst.multiply(basisSrc.transpose()));
      if (Array.isArray(opts.quaternion)) {
        qModel.premultiply(new THREE.Quaternion().fromArray(opts.quaternion).normalize());
      }

      // ② 尺寸：按长轴（竖直高度）归一
      const k = (Number(opts.span) || 0.75) / (lsize[long] || 1);

      // 中间层 holder：抵消手骨自身缩放/旋转，让「span 米」在角色坐标系里成立
      const holder = new THREE.Object3D();
      holder.name = 'shieldHolder';
      holder.scale.setScalar(k * rootS / handS);
      shield.quaternion.identity();
      shield.scale.setScalar(1);
      shield.position.copy(lcenter).negate();
      holder.add(shield);
      hand.add(holder);
      this.shield = shield;
      this.shieldHolder = holder;
      // 2026-12-14 二次修正（用户反馈「盾牌不见了」）：盾牌其实挂上了，但旧版只在挂载那一帧
      // 用「当时的手骨姿态」算一次 holder 旋转。BossMode 挂盾紧跟在 play('hit') 之后，
      // 实测补偿量比站立姿态差 ~102°，盾牌被永久带成横板贴在背上。
      // 现在把「盾面朝角色正前方、长轴竖直」保存成 root 空间的固定姿态，
      // 由 #alignShield 每帧按当前手骨姿态重算（一次性动作期间冻结，让盾跟手挥）。
      this.shieldHand = hand;
      this.shieldModelQ = qModel.clone();
      this.shieldGrip = {
        side: opts.side ?? 0.24,
        forward: opts.forward ?? 0.1,
        lift: opts.lift ?? 0.03,
      };
      // ③ 握点：在 root 空间里按「外侧 / 前方 / 上方」偏移，换回手骨局部
      this.#alignShield();
      return true;
    } catch (err) {
      console.warn('[character] 盾牌加载失败:', err?.message || err);
      return false;
    }
  }

  /**
   * 每帧把盾牌摆回「盾面朝角色正前方、长轴竖直」的姿态，握点固定在手心外侧。
   *
   * 只在非一次性动作（站立 / 走 / 跑 / 格挡）里校正；挥盾、受击、翻滚这类 once 动作期间
   * 冻结 holder，让盾牌跟着手骨一起动 —— 和剑的 #keepSwordUpright 是同一套口径。
   * 不复用挂载瞬间的姿态，所以无论什么时候挂盾（哪怕正好在受击动作里）都不会永久歪掉。
   */
  #alignShield() {
    const hand = this.shieldHand;
    const holder = this.shieldHolder;
    if (!hand || !holder || !this.root || !this.shieldModelQ || !this.shieldGrip) return;
    const rootQ = this.__shieldQ1 || (this.__shieldQ1 = new THREE.Quaternion());
    const handQ = this.__shieldQ2 || (this.__shieldQ2 = new THREE.Quaternion());
    const handW = this.__shieldV1 || (this.__shieldV1 = new THREE.Vector3());
    const posW = this.__shieldV2 || (this.__shieldV2 = new THREE.Vector3());
    this.root.getWorldQuaternion(rootQ);
    hand.getWorldQuaternion(handQ);
    holder.quaternion.copy(handQ.invert().multiply(rootQ).multiply(this.shieldModelQ));
    // 握点：手骨世界点 + root 空间的横向/前向/上向偏移。横向按左手方向取反，
    // 保证盾始终在身体外侧，不会因为手骨局部轴朝向不同而翻到身后。
    hand.getWorldPosition(handW);
    const localPt = this.__shieldV3 || (this.__shieldV3 = new THREE.Vector3());
    const sideSign = this.root.worldToLocal(localPt.copy(handW)).x >= 0 ? 1 : -1;
    const xAxis = (this.__shieldX || (this.__shieldX = new THREE.Vector3())).set(1, 0, 0).applyQuaternion(rootQ);
    const zAxis = (this.__shieldZ || (this.__shieldZ = new THREE.Vector3())).set(0, 0, 1).applyQuaternion(rootQ);
    const yAxis = (this.__shieldY || (this.__shieldY = new THREE.Vector3())).set(0, 1, 0).applyQuaternion(rootQ);
    posW.copy(handW)
      .addScaledVector(xAxis, this.shieldGrip.side * sideSign)
      .addScaledVector(zAxis, this.shieldGrip.forward)
      .addScaledVector(yAxis, this.shieldGrip.lift);
    holder.position.copy(hand.worldToLocal(posW));
  }

  async attachStaff(url = '/models/hero_staff.glb', opts = {}) {
    if (!this.root || this.staff) return !!this.staff;
    try {
      const gltf = await loadGlb(url);
      const staff = gltf.scene.clone(true);
      const hand = this.root.getObjectByName('R_Hand')
        || this.root.getObjectByName('mixamorigRightHand');
      if (!hand) return false;
      // 必须在挂到手骨「之前」测局部包围盒：setFromObject 会带父级世界变换，
      // 挂完再测会把世界坐标当局部偏移用，法杖就会凭空漂到角色外面。
      staff.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(staff);
      const size = box.getSize(new THREE.Vector3());
      const maxSpan = Math.max(size.x, size.y, size.z) || 1;
      const targetSpan = Number(opts.span) || 1.55;
      // 旧素材按最大跨度归一；指定 span 时按竖向长度归一（术士的杖是 Y 轴竖立）。
      const k = targetSpan / (opts.span ? (size.y || maxSpan) : maxSpan);
      const gripRatio = opts.gripRatio ?? 0.5;
      const grip = new THREE.Vector3(
        (box.min.x + box.max.x) / 2,
        box.min.y + size.y * gripRatio,
        (box.min.z + box.max.z) / 2,
      );
      const q = Array.isArray(opts.quaternion)
        ? new THREE.Quaternion().fromArray(opts.quaternion).normalize()
        : new THREE.Quaternion().setFromEuler(new THREE.Euler(
          opts.rotationX || 0, opts.rotationY || 0, opts.rotationZ || 0,
        ));
      staff.quaternion.copy(q);
      staff.scale.setScalar(k);
      hand.add(staff);
      // 让旋转后的握点仍落在手心：position = -q * grip * k；再叠加手骨局部微调。
      const gripOffset = grip.clone().applyQuaternion(q).multiplyScalar(-k);
      if (Array.isArray(opts.offsetLocal)) {
        gripOffset.add(new THREE.Vector3().fromArray(opts.offsetLocal));
      }
      staff.position.copy(gripOffset);
      const tip = new THREE.Object3D();
      tip.name = 'staffTip';
      tip.position.set(0, box.max.y, 0);
      staff.add(tip);
      // 每帧校正握点：施法动画会转手骨，但手心到杖身的相对位置不能漂。
      this.staffGripLocal = gripOffset.clone();
      // 模型原始坐标下的握点（未乘缩放）：localToWorld 会再乘 staff.scale，
      // 用它才能拿到真实世界握点；乘过 k 的值会二次缩放，测出 0.4m+ 假误差。
      this.staffCenterLocal = grip.clone();
      this.staff = staff;
      this.staffTip = tip;
      return true;
    } catch (err) {
      console.warn('[character] 法杖加载失败，光束退化为右手位置:', err?.message || err);
      return false;
    }
  }

  /** 杖身几何中点世界坐标：应严格等于右手骨位置（握中段）。 */
  getStaffGrip(out = new THREE.Vector3()) {
    if (this.staff && this.staffCenterLocal) {
      this.staff.updateWorldMatrix(true, false);
      return this.staff.localToWorld(out.copy(this.staffCenterLocal));
    }
    const hand = this.root?.getObjectByName('R_Hand')
      || this.root?.getObjectByName('mixamorigRightHand');
    if (hand) return hand.getWorldPosition(out);
    return out.set(0, 1, 0);
  }

  /** 杖尖世界坐标；未挂好时退化为右手位置。 */
  getStaffTip(out = new THREE.Vector3()) {
    if (this.staffTip) return this.staffTip.getWorldPosition(out);
    const hand = this.root?.getObjectByName('R_Hand')
      || this.root?.getObjectByName('mixamorigRightHand');
    if (hand) return hand.getWorldPosition(out);
    return out.set(0, 1, 0);
  }

  /** 下车后跟着船走（停在船侧），不重进船体层级。 */
  follow(x, y, z, heading) {
    if (!this.root || !this.root.parent) return;
    this.root.position.set(x, y, z);
    this.root.rotation.y = heading;
  }

  hide() { if (this.root) this.root.visible = false; }
  show() { if (this.root) this.root.visible = true; }

  /**
   * 大乱斗草丛半隐身：0=完全实体，1=最淡（0.42）。
   * GLB 材质是共享的，必须先 clone 再改，退出时换回原材质并释放克隆体，
   * 否则切角色/换模式后别人也会跟着变透明（与 Boat.setStealth 同一口径）。
   */
  setStealth(t) {
    const want = Math.max(0, Math.min(1, Number(t) || 0));
    if (want <= 0.01) { this.#exitStealth(); return; }
    if (!this._stealthOn) this.#enterStealth();
    if (!this._stealthOn) return;
    const op = 1 - 0.58 * want;
    for (const m of this._stealthMats || []) m.opacity = op;
  }

  #enterStealth() {
    const root = this.root;
    if (!root) return;
    const tint = new THREE.Color(0xbfefff);
    this._stealthMats = [];
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.material || obj.userData.__stealthClone) return;
      obj.userData.__stealthClone = true;
      obj.userData.__stealthOrigMat = obj.material;
      obj.userData.__stealthCast = obj.castShadow;
      obj.castShadow = false;
      const dress = (m) => {
        if (!m) return m;
        const c = m.clone();
        c.userData.__stealthClone = true;
        c.transparent = true;
        c.depthWrite = false;
        c.opacity = 0.98;
        c.side = THREE.DoubleSide;
        if (c.color) c.color.lerp(tint, 0.26);
        if (c.emissive) {
          c.emissive.copy(tint);
          c.emissiveIntensity = Math.max(c.emissiveIntensity || 0, 0.14);
        }
        this._stealthMats.push(c);
        return c;
      };
      obj.material = Array.isArray(obj.material) ? obj.material.map(dress) : dress(obj.material);
    });
    this._stealthOn = true;
  }

  #exitStealth() {
    if (!this._stealthOn) return;
    (this.root || this.group)?.traverse?.((obj) => {
      if (!obj.userData.__stealthClone) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m?.dispose?.();
      obj.material = obj.userData.__stealthOrigMat;
      obj.castShadow = obj.userData.__stealthCast ?? true;
      delete obj.userData.__stealthOrigMat;
      delete obj.userData.__stealthCast;
      delete obj.userData.__stealthClone;
    });
    this._stealthOn = false;
    this._stealthMats = null;
  }

  /**
   * 轻受击反馈（2026-12-15 A5，纯表现层）：
   *   ① 材质闪白 0.09s（首次触发逐 rig clone 一份材质，不动共享 GLB 材质，避免同屏同角色一起闪）；
   *   ② 上半身整体后仰 + 0.1m 视觉小退步（只动 root 的旋转/位置，下一帧 follow 会重设基准，
   *      不累积；脚点 footPos、碰撞、输入锁、权威判定一律不变）；
   *   不播 once 动作、不碰 current/onceAction —— 走跑 / 施法 / 普攻动作照常继续。
   */
  flinch(strength = 1) {
    const root = this.root;
    if (!root) return;
    const amt = Math.min(1.5, Math.max(0.35, Number(strength) || 1));
    const prev = (this.__flinchT || 0) > 0 ? (this.__flinchAmt || 0) : 0;
    this.__flinchAmt = Math.max(amt, prev);
    this.__flinchT = 0.16;
    this.__flashT = Math.max(this.__flashT || 0, 0.09);
    // 草丛隐身时材质是临时克隆体（退出会整体换回原材质），此期间只做动作闪避不做材质闪白
    if (!this._flashMats && !this._stealthOn) this.#buildFlashMats();
    for (const f of this._flashMats || []) {
      if (!f.c?.emissive) continue;
      f.c.emissive.setRGB(1, 1, 1);
      f.c.emissiveIntensity = f.ei + 1.5;
    }
  }

  #buildFlashMats() {
    const root = this.root;
    this._flashMats = [];
    if (!root) return;
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const wrap = (m) => {
        if (!m || m.userData?.__flashClone) return m;
        const c = m.clone();
        c.userData = { ...(c.userData || {}), __flashClone: true };
        this._flashMats.push({
          c, em: c.emissive ? c.emissive.clone() : null, ei: c.emissiveIntensity || 0,
        });
        return c;
      };
      obj.material = Array.isArray(obj.material) ? obj.material.map(wrap) : wrap(obj.material);
    });
  }

  #tickFlinch(dt) {
    const root = this.root;
    if (!root) return;
    if ((this.__flashT || 0) > 0) {
      this.__flashT = Math.max(0, this.__flashT - dt);
      const k = this.__flashT > 0 ? Math.min(1, (this.__flashT / 0.09) * 1.6) : 0;
      for (const f of this._flashMats || []) {
        if (!f.c?.emissive) continue;
        if (k > 0) {
          f.c.emissive.setRGB(1, 1, 1);
          f.c.emissiveIntensity = f.ei + 1.5 * k;
        } else {
          f.c.emissive.copy(f.em);
          f.c.emissiveIntensity = f.ei;
        }
      }
    }
    if ((this.__flinchT || 0) > 0) {
      this.__flinchT = Math.max(0, this.__flinchT - dt);
      const k = this.__flinchT / 0.16;
      const amp = (this.__flinchAmt || 1) * Math.sin(Math.min(1, k) * Math.PI * 1.05);
      const h = root.rotation.y || 0;
      root.rotation.x = -0.2 * amp;
      root.rotation.z = 0.07 * amp * Math.sin(k * 18);
      // 纯视觉小退步：follow 每帧 position.set 回脚点基准，不会累积；不写 footPos
      root.position.x -= Math.sin(h) * 0.1 * amp;
      root.position.z -= Math.cos(h) * 0.1 * amp;
      this.__flinchOn = true;
    } else if (this.__flinchOn) {
      root.rotation.x = 0;
      root.rotation.z = 0;
      this.__flinchOn = false;
    }
  }

  /**
   * 播放语义动作。once=true 时播完自动回到 basePose；hold=true 则停在最后一帧（死亡）。
   */
  play(key, { fade = 0.18, once = false, hold = false, loop = true, speed = 1, rollGhost = true } = {}) {
    if (!this.mixer) return;
    // 坐姿小动作缺段时必须早退：下面那套「攻击兜底」会把坐在艇上的角色
    // 拉起来挥一剑（磐盾 24 段素材没有 sitFidget，用户反馈「坐艇时经常站起来」）。
    // 改成「偶尔回头望一眼」，见 #tickSeatLook；平时完全跟随 sit 骨骼，不叠加偏移。
    if (key === 'sitFidget' && !this.actions.get('sitFidget')) {
      this.__seatGlanceT = 0;
      // 左右交替：上回望左肩，这回望右肩。
      this.__seatGlanceSide = -(this.__seatGlanceSide || 1);
      return;
    }
    let next = this.actions.get(key);
    let resolved = key;
    // 轻受击缺段（磐盾素材只有 hit、没有 hitLight）：直接播重受击 hit。
    // 绝不能进下面的攻击兜底 —— 那会让「被打一下」变成「举剑挥一下」（用户反馈）。
    if (!next && key === 'hitLight') {
      const hitAct = this.actions.get('hit');
      if (hitAct) { next = hitAct; resolved = 'hit'; }
    }
    if (!next) {
      // 招式槽缺动作时**不能**回落到 basePose：walk 被当成攻击播一次，
      // 看起来就是「按 1-6 没有骨骼动作」（旧缓存 GLB 的典型症状）。
      // 这里退到同类攻击动作，至少保证有一段挥砍 / 施法演出，并打一条警告。
      for (const fb of ['attackSword', 'attack2', 'attack', 'hit']) {
        const a = this.actions.get(fb);
        if (a) { next = a; resolved = fb; break; }
      }
      if (!this._missingWarned) this._missingWarned = new Set();
      if (!this._missingWarned.has(key)) {
        this._missingWarned.add(key);
        console.warn('[character] 缺少动作槽，已退到备用动作:', this.def?.id, key, '→', resolved);
      }
    }
    next = next || this.actions.get(this.basePose) || this.actions.values().next().value;
    if (!next) return;
    if (!once && this.current === next) return;
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : (loop ? THREE.LoopRepeat : THREE.LoopOnce), once || !loop ? 1 : Infinity);
    next.clampWhenFinished = !!once || !loop;
    // 只有基础姿态（走/跑）吃速度倍率；一次性动作固定 1.0，避免挥砍/受击变快进。
    // 2026-12-13 M5：竞技场按技能表传入 speed，把 1.7~2.3s 的原始挥砍加速到 0.5~0.7s，
    // 动作长度才能和前摇/后摇对齐（不重新烘焙模型，运行时重定向）。
    next.timeScale = (!once && resolved === this.basePose)
      ? this.speed
      : Math.max(0.2, Math.min(8, Number(speed) || 1));
    next.enabled = true;
    if (this.current && this.current !== next && fade > 0) {
      next.crossFadeFrom(this.current, fade, false);
    } else if (this.current && this.current !== next) {
      this.current.stop();
    }
    next.play();
    this.current = next;
    // currentKey 记「实际播的那一段」：缺槽退回时下游（步频判断 / 联机姿态快照）不会误以为在播 slash*。
    this.currentKey = resolved;
    if (once) {
      this.onceAction = next;
      this.onceHold = !!hold;
      // 翻滚残影：所有角色的 dodge 统一留一串快速身影（见 #spawnRollGhost）。
      // 缺段退回时 resolved 不是 dodge，不会误触发。
      if (resolved === 'dodge' && rollGhost) {
        this.__rollGhostT = next.getClip?.()?.duration || 0.4;
        this.__rollGhostAcc = ROLL_GHOST_GAP;   // 起手立刻留第一具
      }
    } else {
      // 显式切回循环姿态（走/跑/待机）时，旧的一次性动作已失效。
      // 不清会让 #keepSwordUpright 一直以为「攻击中」而跳过剑朝向校正，
      // 手骨漂移无人修正 → 剑从竖握飘成水平前指（用户截图反馈）。
      // 若上一帧还在攻击，标记剑需要平滑回正（见 #keepSwordUpright）。
      if (this.onceAction) this.swordRecoverT = 0.18;
      this.onceAction = null;
      this.onceHold = false;
    }
  }

  /**
   * 技能时间轴到期：清除一次性动作的 hold 并平滑回基础姿态。
   * 与直接 play(basePose) 的区别是把「施法结束」变成显式语义，避免散落的 hold 清理。
   */
  releaseCast(pose, fade = 0.12) {
    if (!this.mixer) return;
    this.onceAction = null;
    this.onceHold = false;
    this.play(pose || this.basePose || 'standStill', { fade });
  }

  setSpeed(v) {
    this.speed = v;
    // 实时改当前基础姿态的步频；攻击/受击这类一次性动作保持 1.0。
    if (this.current && this.currentKey === this.basePose) this.current.timeScale = v;
  }

  update(dt) {
    if (this.mixer) this.mixer.update(dt);
    // 轻受击闪白 + 后仰抖动（2026-12-15 A5）：必须在 mixer.update 之后，root 变换不受骨骼动画覆盖
    this.#tickFlinch(dt);
    // 必须在 mixer.update 之后：动画每帧都会重写 Head/Spine 的 quaternion，
    // 先叠加会被覆盖，只有后置 premultiply 才留得下来。
    this.#tickSeatLook(dt);
    this.#keepSwordUpright(dt);
    // 盾牌姿态每帧回正（一次性动作期间冻结，让盾跟着手挥）。
    if (!this.onceAction) this.#alignShield();
    // 手骨动画只负责转动法杖；握点（杖身中心）必须锁定在右手，不能随动作漂走。
    if (this.staff && this.staffGripLocal) this.staff.position.copy(this.staffGripLocal);
    // 翻滚残影：必须在 mixer.update 之后跑，拷贝到的才是这一帧的真实骨骼姿态。
    this.#tickRollGhost(dt);
  }

  /**
   * 翻滚残影（用户口径：「所有角色翻滚的时候可以有一点快速的身影，类似武器的剑影」）。
   *
   * 做法：闪避期间每 0.08s 在当前姿态留一具半透明剪影，0.2s 内淡出。
   *  · 剪影是角色根的 SkeletonUtils 克隆（几何体/贴图共享，不额外占显存），
   *    材质统一换成一份加色半透明 MeshBasicMaterial —— 只出轮廓光，不带贴图，
   *    视觉上就是"一道身影"，不会和本体抢画面。
   *  · 池子上限 3 具：低配笔记本最多也就多画 3 个蒙皮网格，且只在 0.4s 翻滚内。
   *  · 不复用 mixin 动画系统：直接逐骨拷本地变换，比每具残影跑一个 mixer 便宜得多。
   */
  #spawnRollGhost() {
    if (!this.root) return;
    const pool = this.__ghostPool || (this.__ghostPool = []);
    let ghost = pool.find((g) => !(g.userData.__ghostT > 0));
    const parent = this.root.parent || this.scene;
    // 高面数角色（磐盾本体 ~31 万顶点）只留 2 具：3 具叠加在低配本上会掉帧。
    if (this.__ghostMax === undefined) {
      let verts = 0;
      this.root.traverse((o) => { if (o.isMesh) verts += o.geometry?.attributes?.position?.count || 0; });
      this.__ghostMax = verts > 120000 ? 2 : ROLL_GHOST_MAX;
    }
    if (!ghost) {
      if (pool.length >= this.__ghostMax || !parent) return;
      ghost = cloneSkeleton(this.root);
      ghost.name = `roll-ghost-${this.def?.id || 'char'}`;
      const mat = new THREE.MeshBasicMaterial({
        color: ROLL_GHOST_COLOR,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      ghost.userData.__ghostMat = mat;
      ghost.userData.__bones = new Map();
      ghost.traverse((o) => {
        if (o.isMesh) {
          o.material = mat;
          o.castShadow = false;
          o.receiveShadow = false;
          o.frustumCulled = false;
        } else if (o.isBone) {
          ghost.userData.__bones.set(o.name, o);
        }
      });
      ghost.visible = false;
      pool.push(ghost);
    }
    if (parent && ghost.parent !== parent) parent.add(ghost);
    const bones = ghost.userData.__bones;
    this.root.traverse((o) => {
      if (!o.isBone) return;
      const g = bones.get(o.name);
      if (!g) return;
      g.position.copy(o.position);
      g.quaternion.copy(o.quaternion);
      g.scale.copy(o.scale);
    });
    ghost.position.copy(this.root.position);
    ghost.quaternion.copy(this.root.quaternion);
    ghost.scale.copy(this.root.scale);
    ghost.visible = true;
    ghost.userData.__ghostT = ROLL_GHOST_LIFE;
  }

  #tickRollGhost(dt) {
    if ((this.__rollGhostT || 0) > 0) {
      this.__rollGhostT = Math.max(0, this.__rollGhostT - dt);
      this.__rollGhostAcc = (this.__rollGhostAcc || 0) + dt;
      if (this.__rollGhostAcc >= ROLL_GHOST_GAP) {
        this.__rollGhostAcc = 0;
        this.#spawnRollGhost();
      }
    }
    const pool = this.__ghostPool;
    if (!pool) return;
    for (const g of pool) {
      const t = g.userData.__ghostT || 0;
      if (t <= 0) continue;
      const next = Math.max(0, t - dt);
      g.userData.__ghostT = next;
      if (next <= 0) { g.visible = false; continue; }
      // 二次曲线淡出：刚留下一瞬间亮，之后迅速收掉，像剑影拖尾。
      const k = next / ROLL_GHOST_LIFE;
      g.userData.__ghostMat.opacity = ROLL_GHOST_OPACITY * k * k;
    }
  }

  /**
   * 艇内坐姿「偶尔回头望」：只给模型里没有 sitFidget 段的角色（磐盾）用。
   *
   * 另外四位角色有 Blender 烘的 sitFidget，Game.js 每隔 6 秒播一次；磐盾的素材
   * 只有 24 段、没有这一段，旧兜底会落到攻击动作 → 坐在艇上突然站起来挥剑。
   *
   * 2026-12-14 二次修正（用户反馈「竞速时经常在转圈、头一直歪着」）：
   * 旧版有一层**常驻**的头部扫视（±17° 摇头 + 点头），还按船体姿态算上向量，
   * 船在浪里一直俯仰横摇 → 头顶永远歪着、看起来像在转圈。
   * 现在只在 6 秒一次的 fidget 节拍里做一次「回头望」：0.85rad→回正，左右交替；
   * 其余时间一根骨骼都不碰，坐姿完全等于 sit 本体。
   */
  #tickSeatLook(dt = 0.016) {
    const head = this.root?.getObjectByName('Head') || this.root?.getObjectByName('mixamorigHead');
    const state = this.__seatLook || (this.__seatLook = new Map());
    const restore = () => {
      for (const [bone, st] of state) bone.quaternion.copy(st.pre);
      state.clear();
    };
    if (!this.loaded || !head || this.basePose !== 'sit') {
      this.__seatGlanceT = undefined;
      restore();
      return;
    }
    // 有真 sitFidget 的角色照旧播 Blender 动作，程序化张望只补空缺，避免两套动作打架。
    if (this.actions.has('sitFidget')) { restore(); return; }
    // 没有处于「回头望」节拍时，坐姿完全交给 sit 动作，不写任何骨骼偏移。
    if (this.__seatGlanceT === undefined) { restore(); return; }
    this.__seatGlanceT += dt;
    const k = this.__seatGlanceT / 1.9;
    if (k >= 1) { this.__seatGlanceT = undefined; restore(); return; }
    // 0→1→0 的包络：转过去、停一拍、再回正，不做左右来回摇头。
    const env = Math.sin(Math.PI * k);
    const yaw = env * 0.85 * (this.__seatGlanceSide || 1);
    /**
     * 叠加到单根骨：世界轴旋转换到父空间再前置乘。
     * 关键：先判断上一帧写进去的值有没有被 mixer 覆盖——
     *  · 被覆盖（该骨在 clip 里有轨道）→ 直接用新的动画值当基准；
     *  · 没被覆盖（该骨在这段 clip 里是静态的）→ 必须先把 pre 还原回去，
     *    否则每帧都在上一帧结果上继续乘，头会越转越快（实测 120 帧后自旋多圈）。
     *
     * 旋转轴固定用世界 Y：船体的横摇/俯仰不参与，头不会再被带歪。
     */
    const worldUp = new THREE.Vector3(0, 1, 0);
    const applyBone = (bone, yawK) => {
      const parent = bone.parent;
      if (!parent) return;
      let st = state.get(bone);
      if (st && bone.quaternion.angleTo(st.out) < 1e-4) bone.quaternion.copy(st.pre);
      st = { pre: bone.quaternion.clone(), out: null };
      const pInv = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      const w = new THREE.Quaternion().setFromAxisAngle(worldUp, yaw * yawK);
      const local = pInv.clone().multiply(w).multiply(pInv.clone().invert());
      bone.quaternion.premultiply(local);
      st.out = bone.quaternion.clone();
      state.set(bone, st);
    };
    applyBone(head, 0.82);
    const spine = this.root.getObjectByName('Spine02');
    if (spine) applyBone(spine, 0.18);
  }

  /**
   * 手骨随 idle/walk/挥砍动画持续旋转，剑作为 R_Hand 子节点会被带着飘。
   * 实测静止态剑会漂成「水平前指」，用户先后反馈「横放」→「朝上不对」。
   * 2026-12-05 按参考图7 改成「斜向左下垂剑」，同日二次修正为折中角度避免入水；这里在非攻击态
   * 每帧把剑的「柄→尖」轴重新对齐到角色局部期望方向，抵消手骨漂移；
   * 握柄点仍锁在 R_Hand，不会脱手。函数名保留以兼容既有调用。
   * 攻击 onceAction 期间跳过，让挥砍骨骼动作自然带动剑劈砍。
   */
  #keepSwordUpright(dt = 0.016) {
    if (!this.sword || !this.swordBladeLocal || !this.swordWantLocal || !this.root) return;
    if (this.onceAction) return; // 挥砍/受击动作进行中，交给骨骼动画
    const hand = this.root.getObjectByName('R_Hand') || this.root.getObjectByName('mixamorigRightHand');
    if (!hand) return;
    this.root.updateWorldMatrix(true, true);
    const rootQ = new THREE.Quaternion();
    this.root.getWorldQuaternion(rootQ);
    const handQ = new THREE.Quaternion();
    hand.getWorldQuaternion(handQ);
    // wantLocal（角色局部）→ 手骨局部：先按 rootQ 转世界，再按 handQ^-1 转进手骨。
    const wantHand = this.swordWantLocal.clone()
      .applyQuaternion(rootQ).applyQuaternion(handQ.clone().invert());
    const q = new THREE.Quaternion().setFromUnitVectors(this.swordBladeLocal, wantHand);
    // 攻击刚结束时 slerp 平滑回正，避免剑从挥砍位瞬跳到竖握（dt 来自 update）。
    if (this.swordRecoverT > 0) {
      this.swordRecoverT = Math.max(0, this.swordRecoverT - (dt || 0.016));
      this.sword.quaternion.slerp(q, 0.25);
    } else {
      this.sword.quaternion.copy(q);
    }
    // 握柄点始终贴合手骨：按当前剑朝向重算，保证不脱手。
    const gripOffset = this.swordGripLocal.clone()
      .multiplyScalar(this.sword.scale.x).applyQuaternion(this.sword.quaternion);
    this.sword.position.copy(gripOffset).negate();
    // 剑尖空节点跟随剑；世界方向由 getSwordDirection() 从 tip/grip 实时算，无需额外处理。
  }

  dispose() {
    // 标记优先：异步 load() 在 await 之后会检查它，避免已销毁的 rig 把模型
    // 重新 add 回场景（预览台 T-POSE 残影的根因）。
    this._disposed = true;
    this.mixer?.stopAllAction();
    this.#exitStealth();
    // 翻滚残影是独立挂在父节点上的克隆，必须一起摘掉，否则换关会留在场上。
    for (const g of this.__ghostPool || []) {
      g.userData.__ghostMat?.dispose?.();
      g.removeFromParent();
    }
    this.__ghostPool = null;
    this.root?.removeFromParent();
    for (const f of this._flashMats || []) f?.c?.dispose?.();
    this._flashMats = null;
    this.mixer = null;
    this.root = null;
    this.loaded = false;
  }
}
