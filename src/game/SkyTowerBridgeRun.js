import * as THREE from 'three';
import { SKY_TOWER, layerY } from '../data/skyTowerRun.js';
import { audio } from '../audio/AudioEngine.js';
import { loadProp } from './propLoader.js';
import { towerSign, disposeTowerDecoration } from './skyTowerSign.js';
import { SakuraProps } from './skyTowerSakuraVisuals.js';

/**
 * 云端天梯第 9 层：断桥环跑（人物 · 普通追尾视角）。
 *
 * 用户口径（2026-12-05）
 * --------------------
 * - 不用赛艇，镜头和其他层一样跟在角色背后；
 * - 环形浮空跑道、检查点旗门、旋转风车全部用现有 GLB 拼装，
 *   不再用 BufferGeometry 手搓跑道/旗门/扫杆；
 * - 每 1/4 圈一个检查点 +1，整圈额外 +2；跑动分封顶 12；
 * - 跑道有缺口、旋转风车、伸缩板；掉下去与赛艇落水同口径 -10，
 *   先播人物坠落动画，再回上一个检查点。
 * - 60 秒结算，按跑动进度排名给 [6,3,1]。
 *
 * 联机一致性
 * ----------
 * 检查点与扣分只由房主判定；客机只上报自己的掉落（位置由船主自己负责），
 * 房主收到后统一扣分并广播 towerScore 绝对值。检查点事件带人/圈/序号，
 * 重复到达不会重复加分。
 */

const B = SKY_TOWER.BRIDGE;
const DECK_Y = layerY(B.LAYER) + 0.30;
const TWO_PI = Math.PI * 2;
const HALF_W = B.TRACK_W / 2;
// 跑道分段数：越多越贴合圆弧，缺口也能干净地空出来。
// 每段都用一块 GLB 栈道，缩放到本段弧长和跑道宽度。
const DECK_SEGS = 60;

// 现有 GLB（全部是 Blender 导出的米制素材）：
//   栈道：boardwalk_deck（17.8m 长 × 2.4m 宽，正好适合按段缩放）
//   旗门：flag_gate（7 个节点：双旗 + 双柱 + 横梁）
//   风车：rotating_obstacle（底座 + 四臂转子）
const GLB = {
  deck: '/models/track/boardwalk_deck.glb',
  post: '/models/track/rail_post.glb',
  gate: '/models/props/flag_gate.glb',
  windmill: '/models/props/skytower_sakura_windmill.glb',
  fallbackWindmill: '/models/props/rotating_obstacle.glb',
};
const SWEEP_LEAD = .57;
export function bridgeSweepAngle(base, elapsed, dir) {
  return base + elapsed * B.MOVER_SPEED * dir;
}
const norm = (a) => {
  let x = a % TWO_PI;
  if (x < 0) x += TWO_PI;
  return x;
};
const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= TWO_PI;
  while (d < -Math.PI) d += TWO_PI;
  return d;
};

/** 把模型顶面贴到 y=0、水平居中；所有 GLB 构件共用。 */
function seatOnTop(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  root.position.x -= (box.min.x + box.max.x) * 0.5;
  root.position.z -= (box.min.z + box.max.z) * 0.5;
  root.position.y -= box.max.y;
  root.updateMatrixWorld(true);
}

export class SkyTowerBridgeRun {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.layer = B.LAYER;
    this.deckY = DECK_Y;
    this.myId = opts.myId;
    this.isHost = opts.isHost !== false;
    this.solo = !!opts.solo;
    this.fx = opts.fx || null;
    this.net = opts.net || { send() {} };
    this.onScore = opts.onScore || (() => 0);
    this.onEvent = opts.onEvent || (() => {});
    this.onToast = opts.onToast || (() => {});
    // 坠落演出交给 SkyTowerMode：这里只负责扣分/复活点/网络
    this.onFootFall = typeof opts.onFootFall === 'function' ? opts.onFootFall : null;
    this.teamOf = typeof opts.teamOf === 'function' ? opts.teamOf : null;
    this.isAi = typeof opts.isAi === 'function' ? opts.isAi : () => false;

    this.boats = new Map();
    this.footY = new Map();
    this.seen = new Set();
    this.nextCp = new Map();         // id -> 下一个要过的检查点
    this.cpCount = new Map();        // id -> 本层累计通过检查点
    this.laps = new Map();           // id -> 完成圈数
    this.movePts = new Map();        // id -> 已发的跑动分（封顶用）
    this.insideCp = new Map();       // id -> 当前所在检查点（离圈后才能再次触发）
    this.falls = new Map();
    this.fallLock = new Map();
    this.order = [];
    this.teams = [];
    this.timeLeft = B.DURATION;
    this.elapsed = 0;
    this.started = false;
    this.clockOn = false;
    this.running = true;
    this.disposed = false;
    this._stateT = 0;
    this.cpSeen = new Set();
    this.glbReady = false;
    // GLB 旗门立柱的静态碰撞圆：人物不能穿过去
    this.solids = [];
    // 视觉甲板每一块的矩形足迹：掉落支撑直接按这块算，和画面一一对应
    this.deckRects = [];

    this.group = new THREE.Group();
    this.group.name = 'sky-tower-bridge';
    this.group.position.y = this.deckY;
    scene.add(this.group);

    this.cpAngles = Array.from({ length: B.CP_COUNT }, (_, i) => (i / B.CP_COUNT) * TWO_PI);
    // 逻辑跑道：先算出每段是否属于缺口/伸缩板；视觉 GLB 稍后异步挂上来。
    this.segments = this.#buildLogicalSegments();
    this.moverDefs = Array.from({ length: B.MOVER_COUNT }, (_, i) => ({
      base: (i / Math.max(1, B.MOVER_COUNT)) * Math.PI + 0.4,
      dir: i % 2 === 0 ? 1 : -1,
      pivot: null,
    }));
    this.gates = [];
    this.retractMeshes = [];
    this.#buildGroups();
    this.sakura = new SakuraProps(this.group);
    this.deckDetail = new THREE.Group();
    this.deckDetail.name = 'bridge-deck-markings';
    this.group.add(this.deckDetail);
    if (!opts.deferVisuals) this.preloadVisuals();
  }

  // ---------------------------------------------------------------- 逻辑跑道

  #isGapAngle(a) {
    const x = norm(a);
    for (const g of B.GAP_ANGLES) {
      if (Math.abs(angDiff(x, g)) <= B.GAP_HALF) return true;
    }
    return false;
  }

  #retractVisible(cfg, t) {
    const phase = ((t + (cfg.phase || 0)) % cfg.period + cfg.period) % cfg.period;
    return phase < cfg.on;
  }

  #retractCfgAt(a) {
    const x = norm(a);
    for (const cfg of B.RETRACT) {
      if (Math.abs(angDiff(x, cfg.angle)) <= cfg.half) return cfg;
    }
    return null;
  }

  /** 跑道逻辑分段：视觉 GLB 和掉落判定共用这一份，保证「看到有板 = 踩得住」 */
  #buildLogicalSegments() {
    const out = [];
    for (let i = 0; i < DECK_SEGS; i++) {
      const a0 = (i / DECK_SEGS) * TWO_PI;
      const a1 = ((i + 1) / DECK_SEGS) * TWO_PI;
      const mid = (a0 + a1) * 0.5;
      if (this.#isGapAngle(mid)) continue;
      out.push({
        a0, a1, mid,
        arc: a1 - a0,
        retract: this.#retractCfgAt(mid),
      });
    }
    return out;
  }

  #buildGroups() {
    this.deckGroup = new THREE.Group();
    this.deckGroup.name = 'bridge-deck';
    this.gateGroup = new THREE.Group();
    this.gateGroup.name = 'bridge-gates';
    this.moverGroup = new THREE.Group();
    this.moverGroup.name = 'bridge-movers';
    this.railGroup = new THREE.Group();
    this.railGroup.name = 'bridge-rails';
    this.group.add(this.deckGroup, this.gateGroup, this.moverGroup, this.railGroup);
  }

  // ---------------------------------------------------------------- GLB 视觉

  preloadVisuals() {
    return (this.visualLoad ||= this.#loadVisuals());
  }

  async #loadVisuals() {
    const wind = loadProp(GLB.windmill).catch(() => loadProp(GLB.fallbackWindmill));
    try {
      const [deckGltf, gateGltf, windGltf, postGltf] = await Promise.all([
        loadProp(GLB.deck), loadProp(GLB.gate), wind, loadProp(GLB.post),
      ]);
      if (this.disposed) return;
      this.#buildDeckVisuals(deckGltf.scene);
      this.#buildGates(gateGltf.scene);
      this.#buildWindmill(windGltf.scene);
      this.#buildRails(postGltf.scene);
      this.#buildDeckMarkings();
      this.glbReady = true;
    } catch (err) {
      // 不阻断玩法：没有 GLB 时逻辑跑道仍然能跑、能掉、能结算，只是看不见模型
      console.warn('[skyTowerBridge] GLB 跑道加载失败:', err?.message || err);
    }
    try {
      const scene = await this.sakura.festival();
      const tree = scene.getObjectByName('sakura_tree');
      const banner = scene.getObjectByName('festival_banner');
      const rock = await loadProp('/models/props/skytower_floating_rock.glb')
        .then(({ scene: model }) => model).catch(() => null);
      for (const [i, a] of [.54, 2.2, 3.78, 5.4].entries()) {
        const x = Math.cos(a) * 12.8;
        const z = Math.sin(a) * 12.8;
        this.sakura.add(tree, x, -.55, z, -a, .75 + i % 2 * .19);
        this.#addRockSupport(rock, x, -.55, z, 3.4, -a);
      }
      for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        this.sakura.add(banner, Math.cos(a) * 23.7, -.18, Math.sin(a) * 23.7, -a + Math.PI / 2, .74);
        this.#addRockSupport(rock, Math.cos(a) * 23.7, -.2, Math.sin(a) * 23.7, 1.1, -a);
      }
    } catch { /* 装饰素材与跑道独立 */ }
  }

  #addRockSupport(source, x, y, z, width, angle) {
    if (!source || this.disposed) return;
    const wrap = new THREE.Group();
    const rock = source.clone(true);
    const size = new THREE.Box3().setFromObject(rock).getSize(new THREE.Vector3());
    rock.scale.multiplyScalar(width / Math.max(.001, size.x, size.z));
    seatOnTop(rock);
    wrap.rotation.y = angle;
    wrap.position.set(x, y, z);
    wrap.add(rock);
    this.group.add(wrap);
  }

  #prepMesh(root) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
    });
  }

  #buildDeckVisuals(src) {
    const proto = src.clone(true);
    proto.updateMatrixWorld(true);
    const baseBox = new THREE.Box3().setFromObject(proto);
    const baseSize = baseBox.getSize(new THREE.Vector3());
    // boardwalk_deck 的长边在 X、短边在 Z；换同类栈道素材时自动判断。
    const longX = baseSize.x >= baseSize.z;
    for (const seg of this.segments) {
      const model = proto.clone(true);
      this.#prepMesh(model);
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      // 段长按弧长算，稍微多铺 6% 避免相邻板之间出现缝
      const arcLen = seg.arc * B.TRACK_R * 1.06;
      // 记录这块板在 XZ 平面的真实矩形（长边沿切线、短边沿径向）：
      // 掉落支撑按这些矩形并集算，保证「看见有板 = 踩得住」。
      this.deckRects.push({
        x: Math.cos(seg.mid) * B.TRACK_R,
        z: Math.sin(seg.mid) * B.TRACK_R,
        tx: -Math.sin(seg.mid), tz: Math.cos(seg.mid),
        rx: Math.cos(seg.mid), rz: Math.sin(seg.mid),
        hl: arcLen * 0.5,
        hw: B.TRACK_W * 0.5,
        cfg: seg.retract || null,
      });
      if (longX) {
        model.scale.set(arcLen / Math.max(0.001, size.x), 1, B.TRACK_W / Math.max(0.001, size.z));
      } else {
        model.scale.set(B.TRACK_W / Math.max(0.001, size.x), 1, arcLen / Math.max(0.001, size.z));
      }
      seatOnTop(model);
      const wrap = new THREE.Group();
      wrap.position.set(Math.cos(seg.mid) * B.TRACK_R, 0, Math.sin(seg.mid) * B.TRACK_R);
      wrap.rotation.y = longX ? -(seg.mid + Math.PI / 2) : -seg.mid;
      wrap.add(model);
      if (seg.retract) {
        // 伸缩板：整段单独控制显隐，物理支撑由 isSupported 按同一时间相位判定
        wrap.visible = this.#retractVisible(seg.retract, 0);
        this.retractMeshes.push({ wrap, cfg: seg.retract });
      }
      seg.visual = wrap;
      seg.longX = longX;
      seg.length = arcLen;
      this.deckGroup.add(wrap);
    }
  }

  #buildGates(src) {
    for (let i = 0; i < B.CP_COUNT; i++) {
      const a = this.cpAngles[i];
      const model = src.clone(true);
      // 旗门要单独染色高亮，材质必须克隆，不能改到其他旗门
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.material = Array.isArray(o.material)
          ? o.material.map((m) => m.clone())
          : o.material?.clone?.();
      });
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      // 门宽只比跑道略宽一点：立柱落在跑道边缘外，不会挡住正常跑动路线
      const k = (B.TRACK_W * 1.15) / Math.max(0.001, size.x);
      model.scale.setScalar(k);
      seatOnTop(model);
      const wrap = new THREE.Group();
      wrap.position.set(Math.cos(a) * B.TRACK_R, 0, Math.sin(a) * B.TRACK_R);
      // flag_gate 的宽度沿局部 X；绕 Y 转 -a 后正好横跨跑道（法线朝切线）
      wrap.rotation.y = -a;
      wrap.add(model);
      this.gateGroup.add(wrap);
      const mats = [];
      model.traverse((o) => {
        if (!o.isMesh) return;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) if (m?.emissive) mats.push(m);
      });
      const sign = towerSign(`检查点 ${i + 1}`, '', { width: 1.85, height: .66 });
      sign.position.set(0, Math.max(2.7, size.y * k + .28), 0);
      wrap.add(sign);
      this.gates.push({ group: wrap, mats, bright: null, sign, flip: 1 });
      // 两根旗门立柱的静态碰撞：人物不许从柱子里穿过去
      const postOff = 3.55 * k;
      for (const s of [-1, 1]) {
        this.solids.push({
          x: Math.cos(a) * B.TRACK_R + Math.cos(a) * postOff * s,
          z: Math.sin(a) * B.TRACK_R + Math.sin(a) * postOff * s,
          r: Math.max(0.42, 0.30 * k),
        });
      }
    }
  }

  #buildWindmill(src) {
    const sakuraRotor = src.getObjectByName('windmill_rotor');
    if (sakuraRotor) {
      const base = src.getObjectByName('windmill_base');
      if (base) this.moverGroup.add(base.clone(true));
      for (const m of this.moverDefs) {
        const pivot = new THREE.Group();
        pivot.rotation.y = -m.base;
        pivot.add(sakuraRotor.clone(true));
        this.moverGroup.add(pivot);
        m.pivot = pivot;
      }
      return;
    }
    const rotorSrc = src.getObjectByName('obstacle_rotor');
    if (!rotorSrc) return;
    // ⚠ GLB 的转子组自带 2.17 倍缩放 + 0.56m 偏移。旧版直接量「带节点变换」的
    // 包围盒，再把整个组覆盖成「包围盒 = 跑道直径」，实际只放大了一半：
    // 扇叶半径约 11.5m，连跑道内沿（16.7m）都够不到，玩家却会被按角度判定的
    // 隐形扇叶扫飞，看起来就是「移动中突然瞬移」。
    // 这里把节点变换清零后分别处理：
    //   · 中间立柱保持原尺寸（跟着 xz 一起放大会变成一根巨柱）
    //   · 扇叶只放大 xz，叶尖越过跑道外沿 0.6m，真正铺到跑道上
    const base = rotorSrc.clone(true);
    base.position.set(0, 0, 0);
    base.rotation.set(0, 0, 0);
    base.scale.set(1, 1, 1);
    base.updateMatrixWorld(true);
    const isShaft = (o) => {
      const bb = new THREE.Box3().setFromObject(o);
      const ss = bb.getSize(new THREE.Vector3());
      return ss.y > Math.max(ss.x, ss.z) * 3;
    };
    const bladeBox = new THREE.Box3();
    const shaftBox = new THREE.Box3();
    base.traverse((o) => {
      if (!o.isMesh) return;
      const shaft = isShaft(o);
      // Clone 会保留 userData：打标记后每个转子都能按同一份名单反向缩放立柱。
      o.userData.__bridgeShaft = shaft;
      if (shaft) shaftBox.expandByObject(o);
      else bladeBox.expandByObject(o);
    });
    const bladeR = Math.max(
      Math.abs(bladeBox.min.x), Math.abs(bladeBox.max.x),
      Math.abs(bladeBox.min.z), Math.abs(bladeBox.max.z),
    );
    const targetR = B.TRACK_R + HALF_W + 0.6;
    const kxz = targetR / Math.max(0.001, bladeR);
    // 立柱底面对齐甲板：pivot 放在甲板高度，转子整体上移到「柱底 = 0」
    const liftY = shaftBox.isEmpty() ? 0 : -shaftBox.min.y;
    for (const m of this.moverDefs) {
      const rotor = base.clone(true);
      // 关键：整组缩放 xz —— 叶片的「位置」和「自身」一起放大，才会从中心
      // 一直铺到跑道外沿。以前逐 mesh 只放大自身、不放大位置，叶片中心还停在
      // 原来的半径上，视觉与射线判定错位 → 看着穿模、只有最外端才推得到人。
      rotor.scale.set(kxz, 1, kxz);
      rotor.traverse((o) => {
        if (!o.isMesh) return;
        // 立柱在转子中心，反向缩放抵消，保持原来的细柱尺寸。
        if (o.userData.__bridgeShaft) o.scale.set(1 / kxz, 1, 1 / kxz);
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
      });
      const pivot = new THREE.Group();
      rotor.position.y = liftY;
      pivot.add(rotor);
      pivot.position.set(0, 0, 0);
      this.moverGroup.add(pivot);
      m.pivot = pivot;
    }
  }

  #buildDeckMarkings() {
    const wood = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec2 board;
        void main() {
          board = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec2 board;
        uniform float longX;
        void main() {
          vec2 uvBoard = mix(board.yx, board, longX);
          float course = uvBoard.x * 4.;
          float plank = floor(course);
          float joint = min(fract(course), 1. - fract(course));
          float shade = fract(sin((plank + .7) * 43.7) * 15753.2);
          float grain = sin(uvBoard.x * 135. + sin(uvBoard.y * 15. + plank * 7.) * 1.8);
          float bevel = smoothstep(.015, .075, joint);
          vec3 cedar = mix(vec3(.54, .30, .21), vec3(.79, .52, .34), shade * .64 + .29);
          vec3 color = mix(vec3(.28, .15, .13), cedar + grain * .023, bevel);
          gl_FragColor = vec4(color, 1.);
        }`,
      uniforms: { longX: { value: this.segments[0]?.longX ? 1 : 0 } },
    });
    this.sweepMaterial = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -2,
      uniforms: { rotor: { value: 0 }, direction: { value: 1 }, active: { value: 0 }, lead: { value: SWEEP_LEAD } },
      vertexShader: `
        varying vec2 deck;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          deck = world.xz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: `
        varying vec2 deck;
        uniform float rotor, direction, active, lead;
        void main() {
          float ahead = mod((atan(deck.y, deck.x) - rotor) * direction, 1.57079633);
          if (active < .5 || ahead < .043 || ahead > lead) discard;
          float stripe = step(.58, fract((ahead * 34. + length(deck) * .48)));
          vec3 color = mix(vec3(.94, .28, .13), vec3(1., .81, .43), stripe);
          float rim = 1. - smoothstep(.006, .025, min(ahead - .043, lead - ahead));
          gl_FragColor = vec4(color, .24 + stripe * .42 + rim * .22);
        }`,
    });
    const marking = new THREE.MeshBasicMaterial({ color: 0xffcf79, side: THREE.DoubleSide });
    const edge = new THREE.MeshBasicMaterial({ color: 0x783a3e, side: THREE.DoubleSide });
    this.markingMaterials = [wood, marking, edge];
    this.markingGeometries = [];
    const stripe = new THREE.PlaneGeometry(.29, .82);
    const landing = new THREE.PlaneGeometry(.25, B.TRACK_W - .34);
    const cap = new THREE.BoxGeometry(.18, .08, .51);
    const flagGeometry = new THREE.PlaneGeometry(.59, .27, 6, 2);
    flagGeometry.translate(.29, 0, 0);
    this.markingGeometries.push(stripe, landing, cap, flagGeometry);
    this.sweepFlags = [];
    const step = TWO_PI / DECK_SEGS;
    for (const seg of this.segments) {
      const geometry = new THREE.PlaneGeometry(
        seg.longX ? seg.length - .025 : B.TRACK_W - .14,
        seg.longX ? B.TRACK_W - .14 : seg.length - .025,
      );
      this.markingGeometries.push(geometry);
      const veneer = new THREE.Mesh(geometry, wood);
      veneer.position.y = .011;
      veneer.rotation.x = -Math.PI / 2;
      seg.visual.add(veneer);
      const warning = new THREE.Mesh(geometry, this.sweepMaterial);
      warning.position.y = .026;
      warning.rotation.x = -Math.PI / 2;
      warning.renderOrder = 4;
      seg.visual.add(warning);
      const nextGap = this.#isGapAngle(seg.mid + step);
      const previousGap = this.#isGapAngle(seg.mid - step);
      if (!nextGap && !previousGap) continue;
      const lane = new THREE.Group();
      lane.rotation.y = seg.longX ? 0 : -Math.PI / 2;
      seg.visual.add(lane);
      const addStripe = (geometry, material, x, z, rotate = 0) => {
        const piece = new THREE.Mesh(geometry, material);
        piece.rotation.set(-Math.PI / 2, 0, rotate);
        piece.position.set(x, .018, z);
        lane.add(piece);
      };
      if (nextGap) {
        addStripe(landing, edge, seg.length * .33, 0);
        for (let i = -2; i <= 2; i++) addStripe(stripe, marking, seg.length * .12, i * .88, -.55);
      }
      if (previousGap) addStripe(landing, marking, -seg.length * .33, 0);
      for (const direction of [-1, 1]) {
        if (direction < 0 ? !previousGap : !nextGap) continue;
        for (let n = -4; n <= 4; n++) {
          const block = new THREE.Mesh(cap, n % 2 ? marking : edge);
          block.position.set(direction * seg.length * .44, -.037, n * .55);
          lane.add(block);
        }
        const flag = new THREE.Mesh(flagGeometry, marking);
        flag.position.set(direction * seg.length * .43, .68, B.TRACK_W * .5 + .18);
        lane.add(flag);
        const position = flag.getWorldPosition(new THREE.Vector3());
        this.sweepFlags.push({ flag, angle: Math.atan2(position.z, position.x) });
      }
    }
  }

  #buildRails(src) {
    // 外侧每隔几段立一根木栏柱，纯装饰；真正掉下去仍然由跑道边缘判定
    const step = Math.max(2, Math.round(DECK_SEGS / 18));
    this.segments.forEach((seg, i) => {
      if (i % step !== 0) return;
      for (const side of [-1, 1]) {
        const model = src.clone(true);
        this.#prepMesh(model);
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const k = 1.15 / Math.max(0.001, size.y);
        model.scale.setScalar(k);
        seatOnTop(model);
        const wrap = new THREE.Group();
        const rr = B.TRACK_R + side * (HALF_W - 0.18);
        wrap.position.set(Math.cos(seg.mid) * rr, 0, Math.sin(seg.mid) * rr);
        wrap.rotation.y = -(seg.mid + Math.PI / 2);
        wrap.add(model);
        this.railGroup.add(wrap);
      }
    });
  }

  // ---------------------------------------------------------------- 碰撞

  /**
   * GLB 旗门立柱的静态碰撞：把人物推出柱子外。
   * 只处理本地玩家 / 房主 AI（和塔柱推离同一套权威口径）。
   */
  resolveFootCollision(boat) {
    if (!boat || !this.solids.length) return;
    for (const c of this.solids) {
      const dx = boat.pos.x - c.x;
      const dz = boat.pos.z - c.z;
      const d = Math.hypot(dx, dz);
      const min = c.r + 0.55;
      if (d > 0.0001 && d < min) {
        boat.pos.x = c.x + (dx / d) * min;
        boat.pos.z = c.z + (dz / d) * min;
      }
    }
  }

  /**
   * 脚底支撑查询（第 9 层 Kill-plane 真坠落用）：
   * 只要人物脚掌圆还有一部分压在甲板上就算站稳；脚掌完全悬空才返回 false。
   * 缺口/收起的伸缩板按「整只脚完全进入空洞」判定，避免站在边缘也掉。
   */
  isSupported(x, z) {
    const f = B.FOOT_R;
    // 有 GLB 视觉时：直接按画面上每一块甲板的真实矩形并集判定。
    // 这样视觉上的缺口/伸缩板/直板边角与掉落判定完全一致，
    // 不会再出现「看着还在板上却被判定掉下去」。
    if (this.deckRects.length) {
      for (const r of this.deckRects) {
        if (r.cfg && !this.#retractVisible(r.cfg, this.elapsed)) continue;
        const dx = x - r.x, dz = z - r.z;
        const u = dx * r.tx + dz * r.tz;
        const v = dx * r.rx + dz * r.rz;
        if (Math.abs(u) <= r.hl + f && Math.abs(v) <= r.hw + f) return true;
      }
      return false;
    }
    // GLB 未就绪时的保底：按环形逻辑段近似（和旧版一致）
    const r = Math.hypot(x, z);
    if (r < 0.001) return false;
    const inner = B.TRACK_R - HALF_W;
    const outer = B.TRACK_R + HALF_W;
    if (r < inner - f || r > outer + f) return false;
    const a = norm(Math.atan2(z, x));
    const margin = f / Math.max(1, r);
    for (const g of B.GAP_ANGLES) {
      if (Math.abs(angDiff(a, g)) <= B.GAP_HALF - margin) return false;
    }
    for (const cfg of B.RETRACT) {
      if (!this.#retractVisible(cfg, this.elapsed)
        && Math.abs(angDiff(a, cfg.angle)) <= cfg.half - margin) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- 每帧

  update(dt, entries = []) {
    if (this.disposed) return;
    this.boats = new Map(entries.map((e) => [e.id, e.boat]));
    this.footY = new Map(entries.map((e) => [e.id, Number(e.footY) || 0]));
    for (const e of entries) this.seen.add(e.id);
    for (const [id, t] of this.fallLock) {
      const left = t - dt;
      if (left <= 0) this.fallLock.delete(id); else this.fallLock.set(id, left);
    }

    if (!this.started && entries.length) {
      this.started = true;
      this.onEvent({ type: 'start' });
    }
    if ((this.isHost || this.solo) && !this.clockOn
      && entries.some((e) => !this.isAi(e.id))) {
      this.clockOn = true;
    }
    const clock = this.started && this.running && (this.clockOn || !this.isHost);

    if (clock) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this.elapsed = B.DURATION - this.timeLeft;
    }

    // 风车：视觉 + 本地判定（所有端同一套确定公式）
    for (let i = 0; i < this.moverDefs.length; i++) {
      const m = this.moverDefs[i];
      const a = bridgeSweepAngle(m.base, this.elapsed, m.dir);
      m.angle = a;
      if (m.pivot) m.pivot.rotation.y = -a;
      if (clock && this.running) this.#checkMover(i, a);
      if (i === 0 && this.sweepMaterial) {
        this.sweepMaterial.uniforms.rotor.value = a;
        this.sweepMaterial.uniforms.direction.value = m.dir;
        this.sweepMaterial.uniforms.active.value = clock && this.running && entries.length ? 1 : 0;
        for (const { flag, angle } of this.sweepFlags) {
          const ahead = THREE.MathUtils.euclideanModulo((angle - a) * m.dir, Math.PI / 2);
          const warning = clock && this.running && ahead >= .043 && ahead <= SWEEP_LEAD;
          flag.rotation.y = m.dir > 0 ? 0 : Math.PI;
          flag.rotation.z = warning ? .46 + Math.sin(this.elapsed * 29) * .13 : -1.08;
          flag.visible = warning;
        }
      }
    }
    for (const gate of this.gates) {
      gate.flip = Math.min(1, gate.flip + dt * 2.9);
      gate.sign.rotation.x = Math.PI * 2 * THREE.MathUtils.smoothstep(gate.flip, 0, 1);
    }
    // 伸缩板显隐
    for (const rm of this.retractMeshes) {
      rm.wrap.visible = this.#retractVisible(rm.cfg, this.elapsed);
    }

    if (clock && this.running) {
      // 掉落不再在这里按角度瞬判：改由人物物理在「脚下无支撑」时真实下坠，
      // 低于甲板 KILL_DEPTH 后才触发坠落/复活（Kill-plane）。
      if (this.isHost || this.solo) this.#checkCheckpoints(entries);
    }
    if ((this.isHost || this.solo) && clock && this.running && this.timeLeft <= 0) this.#finish();

    // 自己下一个检查点旗门高亮（GLB 材质发光，不额外加程序化几何体）
    const myNext = this.nextCp.get(this.myId) || 0;
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i];
      const on = i === myNext;
      if (g.bright === on) continue;
      g.bright = on;
      for (const m of g.mats) {
        m.emissive.setHex(on ? 0xffb020 : 0x000000);
        m.emissiveIntensity = on ? 0.85 : 0;
      }
    }

    if (this.isHost && !this.solo && this.started) {
      this._stateT -= dt;
      if (this._stateT <= 0) { this._stateT = 1 / 8; this.#sendState(); }
    }
  }

  #checkMover(index, angle) {
    const arms = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
    // 扇叶是从中心伸到跑道外沿的一条直线：用「点到扇叶线段」的距离判定，
    // 不再用整圈角度带。旧判定对跑道上的任何半径都生效，扇叶视觉上却够不到
    // 跑道，玩家会被看不见的东西扫中（表现为突然瞬移）。
    const armR = B.TRACK_R + HALF_W + 0.6;
    const hitR = B.MOVER_WIDTH * 0.5 + 0.5;
    for (const [id, boat] of this.boats) {
      if (!boat) continue;
      const mine = id === this.myId || (this.isHost && this.isAi(id));
      if (!mine) continue;
      // 坠落演出 / 复活锁期间不再判定，避免刚复活就被扇叶连击打回台下
      if ((this.fallLock.get(id) || 0) > 0) continue;
      const r = Math.hypot(boat.pos.x, boat.pos.z);
      if (r > armR + hitR) continue;
      if (Math.abs(r - B.TRACK_R) > HALF_W + 0.4) continue;
      const fy = this.footY.get(id) || 0;
      // 跳到扇叶上方，或已经真实掉到甲板下面，都不该再被扇叶扫中
      if (fy > 0.6 || fy < -0.3) continue;
      const pa = Math.atan2(boat.pos.z, boat.pos.x);
      // 找出离角色最近的一片扇叶（四片都要判，不再只有最外那片生效）。
      // perp 是角色相对扇叶中心线的有符号垂直距离，用来做瞬时脱离。
      let hitArm = null, hitPerp = 0;
      for (const arm of arms) {
        const ba = angle + arm;
        const d = angDiff(pa, ba);
        if (Math.abs(d) > Math.PI * 0.5) continue; // 扇叶只朝射线方向伸
        const perp = r * Math.sin(d);
        if (Math.abs(perp) <= hitR
          && (hitArm === null || Math.abs(perp) < Math.abs(hitPerp))) {
          hitArm = ba;
          hitPerp = perp;
        }
      }
      if (hitArm === null) continue;
      // 沿扇叶旋转方向的切向推落：angle = base + elapsed * MOVER_SPEED * dir，
      // 极角增加方向就是 (-sin(pa), cos(pa))，再乘 dir 得到扇叶真正扫动的方向。
      // 旧版是纯径向向外 9.5m/s + 命中即 noteFall，读起来像「被瞬移」；
      // 现在切向为主 + 少量向外分量，让重力 / Kill-plane 自然结算掉落。
      const spin = (this.moverDefs[index]?.dir || 1) >= 0 ? 1 : -1;
      // 瞬时脱离：把角色沿扇叶扫动方向挤出命中走廊，叶根/叶中/叶尖任何位置命中
      // 都不会和视觉叶片重叠穿模。sep 只到走廊外 0.3m，不是大位移瞬移。
      const sep = hitR + 0.3 - hitPerp * spin;
      boat.pos.x += -Math.sin(hitArm) * spin * sep;
      boat.pos.z += Math.cos(hitArm) * spin * sep;
      const nx = Math.cos(pa), nz = Math.sin(pa);
      const tx = -nz * spin, tz = nx * spin;
      boat.vel.x = tx * B.MOVER_PUSH_TAN + nx * B.MOVER_PUSH_OUT;
      boat.vel.y = tz * B.MOVER_PUSH_TAN + nz * B.MOVER_PUSH_OUT;
      boat.vy = Math.max(boat.vy || 0, B.MOVER_PUSH_UP);
      boat.speed = Math.hypot(boat.vel.x, boat.vel.y);
      boat.heading = Math.atan2(boat.vel.x, boat.vel.y);
      // 命中后的短冷却，避免同一片扇叶在连续帧里反复叠加冲量。
      this.fallLock.set(id, Math.max(this.fallLock.get(id) || 0, B.MOVER_HIT_LOCK));
      if (id === this.myId) this.onEvent({ type: 'sweep' });
      // 这里不再 noteFall：是否被推下甲板，交给 #updateFoot 的无支撑下坠 +
      // KILL_DEPTH 判定；被推但没出板就不掉，读起来才是正常的物理。
    }
  }

  #checkCheckpoints(entries) {
    for (const e of entries) {
      const id = e.id;
      const boat = e.boat;
      if (!boat) continue;
      const inside = this.insideCp.get(id);
      let hit = -1;
      for (let i = 0; i < B.CP_COUNT; i++) {
        const p = this.#cpPos(i);
        if (Math.hypot(boat.pos.x - p.x, boat.pos.z - p.z) <= B.CP_R) { hit = i; break; }
      }
      if (hit < 0) { this.insideCp.delete(id); continue; }
      if (inside === hit) continue;
      this.insideCp.set(id, hit);
      const next = this.nextCp.get(id) || 0;
      if (hit !== next) continue;
      this.#awardCheckpoint(id, hit);
    }
  }

  #awardCheckpoint(id, cp) {
    const before = this.movePts.get(id) || 0;
    let pts = 0;
    if (before < B.MOVE_CAP) pts += Math.min(B.CP_SCORE, B.MOVE_CAP - before);
    let laps = this.laps.get(id) || 0;
    let next = (cp + 1) % B.CP_COUNT;
    let lapNow = false;
    if (next === 0) {
      laps += 1;
      lapNow = true;
      const used = before + pts;
      if (used < B.MOVE_CAP) pts += Math.min(B.LAP_SCORE, B.MOVE_CAP - used);
    }
    this.laps.set(id, laps);
    this.nextCp.set(id, next);
    this.cpCount.set(id, (this.cpCount.get(id) || 0) + 1);
    this.movePts.set(id, before + pts);
    this.cpSeen.add(`${id}:${laps}:${cp}`);

    let s = null;
    if (pts > 0) {
      s = this.onScore(id, pts, lapNow ? 'lap' : 'cp');
      if (!this.solo && Number.isFinite(s)) {
        this.net.send({ t: 'towerScore', id, s });
      }
    }
    if (!this.solo) {
      this.net.send({
        t: 'towerBridgeCp', id, cp, next, laps,
        n: this.cpCount.get(id) || 0, pts, lap: lapNow ? 1 : 0,
      });
    }
    this.onEvent({ type: 'cp', id, cp, next, laps, pts, lap: lapNow });
    if (this.gates[cp]) this.gates[cp].flip = 0;
    this.#towerSfx(lapNow ? 'tower_bridge_lap' : 'tower_bridge_cp', 100);
  }

  noteFall(id, boat, force = false) {
    if (!this.running || this.disposed || !id) return;
    // force：Kill-plane 已经真实掉到甲板下，复活保护期也要允许再次触发
    if (!force && (this.fallLock.get(id) || 0) > 0) return;
    this.fallLock.set(id, B.RESPAWN_LOCK);
    const hostAuth = this.isHost || this.solo;
    if (!hostAuth) {
      this.net.send({
        t: 'towerBridgeFall', id,
        x: boat ? +boat.pos.x.toFixed(2) : 0,
        z: boat ? +boat.pos.z.toFixed(2) : 0,
      });
    }
    // 复活点：上一个检查点（还没过任何检查点时回起点）
    const spawn = this.#respawnFor(id);
    // 先播坠落动画，动画结束再由 SkyTowerMode 落位（不再瞬移）
    if (this.onFootFall) this.onFootFall(id, boat, spawn);
    else if (boat) {
      boat.pos.set(spawn.x, this.deckY + 0.1, spawn.z);
      boat.vel.set(0, 0);
      boat.vy = 0;
      boat.speed = 0;
      boat.heading = spawn.heading;
    }
    this.insideCp.delete(id);
    if (hostAuth) this.#penalize(id);
    this.falls.set(id, (this.falls.get(id) || 0) + 1);
    this.fx?.play?.('hit', boat?.pos.x || spawn.x, this.deckY + 0.8,
      boat?.pos.z || spawn.z, 0.9);
    // 带上复活点，其他客户端也能给这个玩家播同一段坠落演出
    this.onEvent({ type: 'fall', id, respawn: spawn });
  }

  /** 该玩家掉下去后的复活点：上一个检查点（没检查点时回起点） */
  #respawnFor(id) {
    const next = this.nextCp.get(id) || 0;
    const cp = (this.cpCount.get(id) || 0) === 0
      ? 0 : (next - 1 + B.CP_COUNT) % B.CP_COUNT;
    const p = this.#cpPos(cp);
    return {
      x: p.x,
      z: p.z,
      heading: Math.atan2(-Math.sin(p.angle), Math.cos(p.angle)),
    };
  }

  #penalize(id) {
    const s = this.onScore(id, -B.FALL_PENALTY, 'fall');
    if (!this.solo && Number.isFinite(s)) {
      this.net.send({ t: 'towerScore', id, s });
    }
    return s;
  }

  #cpPos(i) {
    const a = this.cpAngles[i % B.CP_COUNT];
    return {
      x: Math.cos(a) * B.TRACK_R,
      z: Math.sin(a) * B.TRACK_R,
      angle: a,
    };
  }

  // ---------------------------------------------------------------- 结算

  #progressOf(id) {
    return (this.laps.get(id) || 0) * B.CP_COUNT + (this.cpCount.get(id) || 0);
  }

  #rankRows() {
    const ids = this.seen.size ? [...this.seen] : [...this.boats.keys()];
    const rows = ids.map((id, i) => ({ id, n: this.#progressOf(id), i }));
    if (this.teamOf) {
      const byTeam = new Map();
      for (const r of rows) {
        const t = this.teamOf(r.id);
        const key = t == null ? `solo:${r.id}` : `t:${t}`;
        const cur = byTeam.get(key) || { key, rows: [], n: 0 };
        cur.rows.push(r);
        cur.n += r.n;
        byTeam.set(key, cur);
      }
      const sorted = [...byTeam.values()].sort((a, b) => b.n - a.n);
      return {
        order: sorted.flatMap((t) => t.rows.sort((a, b) => b.n - a.n)
          .map((r) => ({ id: r.id, n: r.n }))),
        teams: sorted.map((t) => ({ ids: t.rows.map((r) => r.id), n: t.n })),
      };
    }
    const sorted = rows.sort((a, b) => b.n - a.n || a.i - b.i);
    return {
      order: sorted.map((r) => ({ id: r.id, n: r.n })),
      teams: sorted.map((r) => ({ ids: [r.id], n: r.n })),
    };
  }

  #finish(remote = false, remoteOrder = null, remoteTeams = null) {
    if (!this.running) return;
    this.running = false;
    this.timeLeft = 0;
    let order = remoteOrder;
    let teams = remoteTeams;
    if (!order) ({ order, teams } = this.#rankRows());
    if (!teams || !teams.length) teams = order.map((o) => ({ ids: [o.id], n: o.n }));
    this.order = order;
    this.teams = teams;

    if (!remote && (this.isHost || this.solo)) {
      const rankOf = new Map();
      teams.forEach((t, i) => { for (const id of t.ids) rankOf.set(id, i); });
      for (const r of order) {
        const i = rankOf.get(r.id) ?? 0;
        const pts = B.SCORE_RANK[Math.min(i, B.SCORE_RANK.length - 1)];
        const s = this.onScore(r.id, pts, 'rank');
        if (!this.solo && Number.isFinite(s)) this.net.send({ t: 'towerScore', id: r.id, s });
      }
    }

    this.onEvent({
      type: 'finish',
      order,
      teams: teams.map((t) => ({ ids: t.ids, n: t.n })),
    });
    if (!remote && !this.solo && this.isHost) {
      this.net.send({
        t: 'towerBridgeEnd',
        order,
        teams: teams.map((t) => ({ ids: t.ids, n: t.n })),
      });
    }
  }

  // ---------------------------------------------------------------- 网络

  #sendState() {
    const p = {};
    for (const id of this.seen) {
      p[id] = [
        this.laps.get(id) || 0,
        this.nextCp.get(id) || 0,
        this.cpCount.get(id) || 0,
        this.movePts.get(id) || 0,
      ];
    }
    this.net.send({
      t: 'towerBridgeState',
      left: +this.timeLeft.toFixed(1),
      p,
    });
  }

  applyNet(e) {
    if (!e || this.disposed) return;
    switch (e.t) {
      case 'towerBridgeState': {
        if (Number.isFinite(e.left)) {
          this.timeLeft = e.left;
          this.elapsed = B.DURATION - this.timeLeft;
        }
        if (e.p) {
          for (const [id, a] of Object.entries(e.p)) {
            this.laps.set(id, a[0] | 0);
            this.nextCp.set(id, a[1] | 0);
            this.cpCount.set(id, a[2] | 0);
            this.movePts.set(id, a[3] | 0);
          }
        }
        break;
      }
      case 'towerBridgeCp': {
        const key = `${e.id}:${e.laps | 0}:${e.cp | 0}`;
        if (this.cpSeen.has(key)) break;
        this.cpSeen.add(key);
        if (this.gates[e.cp]) this.gates[e.cp].flip = 0;
        this.laps.set(e.id, e.laps | 0);
        this.nextCp.set(e.id, e.next | 0);
        this.cpCount.set(e.id, e.n | 0);
        this.movePts.set(e.id, Math.max(0, (this.movePts.get(e.id) || 0) + (e.pts | 0)));
        this.onEvent({
          type: 'cp', id: e.id, cp: e.cp | 0, next: e.next | 0,
          laps: e.laps | 0, pts: e.pts | 0, lap: !!e.lap, remote: true,
        });
        if (e.id === this.myId && (e.pts | 0) > 0) {
          this.#towerSfx(e.lap ? 'tower_bridge_lap' : 'tower_bridge_cp', 100);
        }
        break;
      }
      case 'towerBridgeFall': {
        if (this.isHost && !this.solo && e.id !== this.myId) {
          this.#penalize(e.id);
          this.falls.set(e.id, (this.falls.get(e.id) || 0) + 1);
        }
        this.onEvent({ type: 'fall', id: e.id, respawn: this.#respawnFor(e.id), remote: true });
        break;
      }
      case 'towerBridgeEnd': {
        const order = Array.isArray(e.order)
          ? e.order.map((r) => ({ id: r.id, n: r.n | 0 })) : null;
        const teams = Array.isArray(e.teams)
          ? e.teams.map((t) => ({ ids: t.ids || [], n: t.n | 0 })) : null;
        if (this.running) this.#finish(true, order, teams);
        else { if (order) this.order = order; if (teams) this.teams = teams; }
        break;
      }
      default: break;
    }
  }

  // ---------------------------------------------------------------- AI / HUD

  /** AI：沿跑道逆时针追下一个检查点，避免走弦线掉下跑道 */
  aiTarget(boat, id) {
    if (!boat) return null;
    const r = Math.hypot(boat.pos.x, boat.pos.z);
    if (r < B.TRACK_R - HALF_W - 0.4 || r > B.TRACK_R + HALF_W + 0.4) {
      const a = Math.atan2(boat.pos.z, boat.pos.x);
      return { x: Math.cos(a) * B.TRACK_R, z: Math.sin(a) * B.TRACK_R };
    }
    const next = this.nextCp.get(id) || 0;
    const target = this.#cpPos(next);
    const ca = norm(Math.atan2(boat.pos.z, boat.pos.x));
    const want = norm(target.angle);
    const diff = norm(want - ca);
    if (diff > 0.35 && diff < TWO_PI - 0.35) {
      const step = diff > Math.PI ? -0.55 : 0.55;
      const a = norm(ca + step);
      return { x: Math.cos(a) * B.TRACK_R, z: Math.sin(a) * B.TRACK_R };
    }
    return { x: target.x, z: target.z };
  }

  lapsOf(id) { return this.laps.get(id) || 0; }
  cpOf(id) { return this.nextCp.get(id) || 0; }
  cpCountOf(id) { return this.cpCount.get(id) || 0; }
  fallsOf(id) { return this.falls.get(id) || 0; }
  pointsOf(id) { return this.movePts.get(id) || 0; }

  hudState() {
    return {
      left: Math.max(0, this.timeLeft),
      laps: this.lapsOf(this.myId),
      cp: this.cpOf(this.myId),
      passed: this.cpCountOf(this.myId),
      pts: this.pointsOf(this.myId),
      falls: this.fallsOf(this.myId),
      running: this.running,
      order: this.order,
    };
  }

  startRound() {
    this.running = true;
    this.started = false;
    this.clockOn = false;
    this.timeLeft = B.DURATION;
    this.elapsed = 0;
    this.fallLock.clear();
    this.seen.clear();
    this.nextCp.clear();
    this.cpCount.clear();
    this.laps.clear();
    this.movePts.clear();
    this.insideCp.clear();
    this.falls.clear();
    this.cpSeen.clear();
    this.order = [];
    this.teams = [];
  }

  clearPickups() { /* 本层没有拾取物 */ }

  #towerSfx(key, gap = 0) {
    try { audio.play(key, { gap }); } catch { /* 音频未解锁 / 探针环境 */ }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.sakura.dispose();
    this.sweepMaterial?.dispose();
    for (const material of this.markingMaterials || []) material.dispose();
    for (const geometry of this.markingGeometries || []) geometry.dispose();
    // 旗门高亮材质独立，其他网格与 GLB 原型共享资源。
    for (const gate of this.gates) {
      disposeTowerDecoration(gate.sign);
      for (const material of gate.mats ?? []) material.dispose();
    }
    this.scene.remove(this.group);
  }
}
