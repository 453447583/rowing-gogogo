import * as THREE from 'three';
import { SakuraActionFx, SakuraProgressRing, SakuraProps } from './skyTowerSakuraVisuals.js';
import { SKY_TOWER, layerY, layerRadius } from '../data/skyTowerRun.js';
import { ItemManager } from './Items.js';
import { cloneProp } from './propLoader.js';
import { addPoleCollider, addArchColliders } from './skyTowerPropColliders.js';
import { audio } from '../audio/AudioEngine.js';

/**
 * 第 3 层：烫手山芋（炸弹传递）。
 *
 * 用户口径（2026-12-08，2026-12-11 改随机持弹）
 * -------------------------------------------------
 * 原来的「道具箱大乱斗」整层都在吃箱子，没有对抗感。现在改成炸弹传递：
 *   - 开局房主随机挑一人持弹，之后每次爆炸也会再随机挑一人（避开刚被炸的人），
 *     保证全程都有人拿着炸弹 —— 旧版把炸弹放中圈等人碰，结果大家全躲着，
 *     整层 0 分也没人扣分；
 *   - 持有者碰到**对手**就把炸弹塞过去（传球 +1；组队模式不能传队友，杜绝互刷）；
 *   - 引信 6 秒，**不因传球刷新**（否则可以无限传），烧完炸在手里的人身上
 *     （-2 分 + 击飞 + 短暂僵直），然后炸弹再随机落到下一个人头上；
 *   - 持弹者极速 ×1.08，避免 1v1 时拿弹的人永远追不上、只能等炸；
 *   - 道具箱只在外圈刷辅助道具（护盾 / 加速 / 天使 / 墨鱼），不再刷攻击道具；
 *   - 有护盾 / 无敌时爆炸不扣分也不击飞（护盾因此变成「敢接炸弹」的资本）。
 *
 * 权威 & 网络
 * -----------
 * 炸弹归属 / 传球 / 爆炸全归房主（solo 时房主就是本地），客机只做表现：
 *   towerBombState  0.12s 一次的状态快照（持有者 / 位置 / 引信剩余）
 *   towerBombPass   一次传球（+1 分在房主端结算，客机只记次数与提示）
 *   towerBombBoom   一次爆炸（含被击飞的船与方向，各自客户端只位移自己的船）
 * 道具箱仍然复用 Items.js 的 ItemManager（itemPick/itemUse/itemHeld/itemFx）。
 *
 * 视觉：不新造任何几何体
 * ---------------------
 * 炸弹 = 用户提供的卡通炸弹 GLB `props/comical_bomb.glb`（压缩版），爆炸 = 现有 `explosion` 特效；
 * 场边灯柱 / 石拱也都是现成 GLB。
 */

const D = SKY_TOWER.ITEMRUSH;
const TWO_PI = Math.PI * 2;
const BOMB_MODEL = '/models/props/comical_bomb.glb';

/** 这一层只允许抽到辅助道具：加速 / 护盾 / 天使 / 墨鱼（烟雾） */
const POOL = ['nitro', 'shield', 'angel', 'ink'];

export class SkyTowerItemRush {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.layer = D.LAYER;
    this.deckY = layerY(this.layer) + 0.30;
    this.myId = opts.myId;
    this.isHost = opts.isHost !== false;
    this.solo = !!opts.solo;
    this.onScore = opts.onScore || (() => {});
    this.onEvent = opts.onEvent || (() => {});
    this.onToast = opts.onToast || (() => {});
    this.net = opts.net || { send() {} };
    this.teamOf = typeof opts.teamOf === 'function' ? opts.teamOf : null;
    this.fx = opts.fx || null;
    this.colliders = opts.colliders || null;

    this.boats = new Map();
    this.pass = new Map();        // id -> 成功传球次数
    this.boom = new Map();        // id -> 被炸次数
    this.passLock = new Map();    // id -> 这段时间内不能再接回炸弹（elapsed）
    this.assignments = new Map();
    this.scoredPassers = new Set();
    this.started = false;
    this.running = true;
    this.timeLeft = D.DURATION;
    this.elapsed = 0;
    this.disposed = false;
    this._rankCache = null;
    this._rankFrame = -1;
    this._stateT = 0;
    // 上一次被炸的人：下一次随机持弹尽量避开他，避免连续两轮同一人倒霉
    this._lastAssignId = null;
    this._cdBucket = -1;   // 头顶倒计时当前显示的数字（只在变化时重绘贴图）

    // 炸弹落点：不能放 (0,0) —— 中央水晶塔柱（半径 3.9）从第 2 层一直插到塔顶，
    // 正中心被柱身完全挡住，炸弹会"藏"在柱子里，玩家既看不见也开不进去。
    // 统一落在南侧 9m 处，房主/客机用同一个坐标。
    this.bombHome = { x: 0, z: -D.BOMB_SPAWN_R };

    // 炸弹状态（房主写，客机从 towerBombState 覆盖）
    this.bomb = {
      state: 'idle',      // idle | held
      holder: null,
      x: this.bombHome.x,
      z: this.bombHome.z,
      fuse: D.BOMB_FUSE,
      armT: D.BOMB_ARM,   // 落地后可拾取的准备时间
      heldT: 0,           // 当前持有者握了多久
      lastPassT: -9,      // 上一次传球的时间点（elapsed）
    };

    this.group = new THREE.Group();
    this.group.name = 'sky-tower-itemrush';
    this.group.position.y = this.deckY;
    scene.add(this.group);

    this.sakura = new SakuraProps(this.group);
    this.actionFx = new SakuraActionFx(this.group);
    this.fuseRing = new SakuraProgressRing(D.BOMB_BLAST_R, .26, 0xff9d50);
    this.fuseRing.visible = false;
    this.group.add(this.fuseRing);
    this.#buildDecor();
    this.#buildBomb();

    this.layout = this.#boxLayout();
    this.items = new ItemManager({
      scene,
      // 这一层没有赛道：arena 就是"Track 接口桩"，boxLayout 分支根本不会碰它
      track: opts.track || null,
      net: this.net,
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      storm: false,
      getBoats: () => this.boats,
      getRank: (id) => this.rank(id),
      getGate: () => null,
      isTeammate: (a, b) => this.sameTeam(a, b),
      onToast: (m) => this.onToast(m),
      itemPool: POOL,
      boxLayout: this.layout,
      boxRespawn: D.BOX_RESPAWN,
      // 10 层玻璃盘在 xz 上完全重叠：必须按高度过滤，否则第 1 层的船会隔空
      // 吃掉第 3 层头顶 36m 的箱子（栈顶那 4m 是给弹跳/翻船浮起留的余量）
      boxYPad: 4,
      // 甲板就是"地面"：弹道 / 水柱 / 预警环全部贴在这层
      groundAt: () => this.deckY + 0.05,
      slotKeys: ['1', '2', '3'],
      fx: this.fx,
    });
  }

  // ---------------------------------------------------------------- 场地

  /** 同心圆布箱：只放外圈两环，中圈留给塔柱和炸弹落点 */
  #boxLayout() {
    const out = [];
    for (let r = 0; r < D.RING_R.length; r++) {
      const radius = D.RING_R[r];
      const n = D.RING_N[r];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TWO_PI + r * D.RING_TWIST;
        out.push({ x: Math.cos(a) * radius, z: Math.sin(a) * radius, y: this.deckY });
      }
    }
    return out;
  }

  /**
   * 场边装饰：只用现成 GLB。
   * - 场边灯柱（`low_poly_street_light_pole.glb`）沿最外圈站成一圈当泛光灯；
   * - 4 座石拱（`canyon/arch.glb`）当进场门。
   * 2026-11-29 起灯杆/门柱也写入 arena.shoreColliders，船撞上去会正常弹开；
   * 门洞本身保持通行，只把两根立柱作为碰撞圆。
   */
  #buildDecor() {
    const R = layerRadius(this.layer);
    this.sakura.festival().then((scene) => {
      const tree = scene.getObjectByName('sakura_tree');
      const flag = scene.getObjectByName('festival_banner');
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        const r = R * .93;
        this.sakura.add(i % 2 ? flag : tree, Math.cos(a) * r, .08, Math.sin(a) * r, -a, i % 2 ? 1.25 : 1.65);
      }
    }).catch(() => {});
    const shrine = this.sakura.shrine();
    for (let i = 0; i < D.POLE_COUNT; i++) {
      const a = (i / D.POLE_COUNT) * TWO_PI + Math.PI / 8;
      const px = Math.cos(a) * R * 0.97;
      const pz = Math.sin(a) * R * 0.97;
      addPoleCollider(this.colliders, px, pz, this.deckY, { r: 0.8, h: 15 });
      shrine.then((scene) => this.sakura.add(scene.getObjectByName('sakura_lantern'), px, .05, pz, -a))
        .catch(() => cloneProp('/models/low_poly_street_light_pole.glb', 15, { by: 'height' }).then((m) => {
          if (this.disposed) return;
          m.position.set(px, 0.05, pz);
          m.rotation.y = -a + Math.PI / 2;
          m.userData.glb = 'street_light_pole';
          m.name = 'rush-pole';
          m.traverse((o) => { if (o.isMesh) o.castShadow = true; });
          this.group.add(m);
        }))
        .catch(() => {});
    }
    for (let i = 0; i < D.ARCH_COUNT; i++) {
      const a = (i / D.ARCH_COUNT) * TWO_PI + Math.PI / 8;
      const px = Math.cos(a) * R * 0.88;
      const pz = Math.sin(a) * R * 0.88;
      const yaw = -a + Math.PI / 2;
      addArchColliders(this.colliders, px, pz, yaw, this.deckY, { span: 8, r: 0.9, h: 11 });
      shrine.then((scene) => this.sakura.add(scene.getObjectByName('sakura_shrine_gate'), px, .05, pz, yaw, 8 / 8.5))
        .catch(() => cloneProp('/models/canyon/arch.glb', 11, { by: 'height' }).then((m) => {
          if (this.disposed) return;
          // 摆最外圈箱子（半径 44）外侧，别盖住箱子
          m.position.set(px, 0.05, pz);
          m.rotation.y = yaw;
          m.userData.glb = 'canyon_arch';
          m.name = 'rush-arch';
          this.group.add(m);
        }))
        .catch(() => {});
    }
  }

  /** 炸弹本体：用户提供的卡通炸弹 GLB（自带贴图，不再统一染红），配红色信标灯保证远距离可见 */
  #buildBomb() {
    this.bombGroup = new THREE.Group();
    this.bombGroup.name = 'rush-bomb';
    this.bombGroup.visible = false;
    this.group.add(this.bombGroup);
    // 红色信标灯：即使隔着半个场地也能看见明显的光点
    this.bombLight = new THREE.PointLight(0xff6a24, 0, 18, 2);
    this.bombLight.position.y = 1.5;
    this.bombGroup.add(this.bombLight);

    // 头顶倒计时：HUD 顶栏在跑动时经常看不到，直接把剩余秒数顶在持弹者头上。
    // 用 Sprite + CanvasTexture（和赛艇名牌同一套做法），只在秒数变化时重绘。
    const cdCanvas = document.createElement('canvas');
    cdCanvas.width = 256;
    cdCanvas.height = 256;
    this._cdCtx = cdCanvas.getContext('2d');
    this._cdTex = new THREE.CanvasTexture(cdCanvas);
    this._cdTex.colorSpace = THREE.SRGBColorSpace;
    this._cdSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this._cdTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }));
    // 炸弹举在船顶 2.4m，倒计时再往上 2.9m ≈ 甲板上方 5.3m，压在名字牌上方
    this._cdSprite.scale.set(3.4, 3.4, 1);
    this._cdSprite.position.set(0, 2.9, 0);
    this._cdSprite.renderOrder = 999;
    this._cdSprite.visible = false;
    this.bombGroup.add(this._cdSprite);

    const useModel = (path, paint = false) => cloneProp(path, 3.6, { by: 'max' }).then((m) => {
      if (this.disposed) return null;
      if (paint) this.#paintBomb(m);
      m.userData.glb = 'bomb';
      m.name = 'rush-bomb-model';
      this.bombModel = m;
      this.bombGroup.add(m);
      return m;
    });
    // 主模型加载失败时用现成水雷兜底并染红，绝不留一颗看不见的炸弹
    useModel(BOMB_MODEL)
      .catch(() => useModel('/models/props/nav_buoy.glb', true))
      .catch(() => {});
  }

  #paintBomb(m) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xff4322,
      emissive: 0xff2a08,
      emissiveIntensity: 1.2,
      metalness: 0.2,
      roughness: 0.42,
    });
    m.traverse((o) => {
      if (!o.isMesh) return;
      o.material = mat;
      o.castShadow = true;
      o.receiveShadow = false;
    });
  }

  /** 重绘头顶倒计时数字：最后 3 秒变红加光晕 */
  #drawCountdown(sec) {
    const c = this._cdCtx;
    if (!c) return;
    const urgent = sec <= 3;
    c.clearRect(0, 0, 256, 256);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `900 ${urgent ? 176 : 160}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    // 深色粗描边保证在亮水面上也清晰
    c.lineWidth = urgent ? 18 : 16;
    c.strokeStyle = 'rgba(8, 12, 24, 0.94)';
    c.strokeText(String(sec), 128, 134);
    c.shadowColor = urgent ? 'rgba(255, 60, 40, 0.95)' : 'rgba(255, 190, 60, 0.7)';
    c.shadowBlur = urgent ? 26 : 14;
    c.fillStyle = urgent ? '#ff3b30' : '#ffe066';
    c.fillText(String(sec), 128, 134);
    c.shadowBlur = 0;
    this._cdTex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- 计分 / 名次

  sameTeam(a, b) {
    if (!this.teamOf) return false;
    const ta = this.teamOf(a), tb = this.teamOf(b);
    // 个人赛的 team 是空字符串：不能用 != null 判，否则所有人都会被当成队友，
    // 墨鱼/攻击道具在个人赛里会全部"误伤队友"而被跳过。
    return !!ta && !!tb && ta === tb;
  }

  /** 名次：按成功传球数排（道具赛的"打前一名 / 落后保底"靠这个值） */
  rank(id) {
    if (!this._rankCache || this._rankFrame !== this.elapsed) {
      const val = (i) => (this.pass.get(i) || 0) * 100 - (this.boom.get(i) || 0);
      this._rankCache = [...this.boats.keys()].sort((a, b) => val(b) - val(a));
      this._rankFrame = this.elapsed;
    }
    const i = this._rankCache.indexOf(id);
    return i < 0 ? this._rankCache.length : i + 1;
  }

  /** 本层战绩（HUD / 结算用） */
  stats() {
    const out = new Map();
    for (const id of this.boats.keys()) {
      out.set(id, { passes: this.pass.get(id) || 0, booms: this.boom.get(id) || 0 });
    }
    return out;
  }

  /** 我手上有什么（HUD 三格） */
  held() {
    return this.items ? this.items.myItems.slice() : [null, null, null];
  }

  /** AI 目标：自己持弹追对手 / 对手持弹追他去接 / 队友持弹主动让开 */
  aiTarget(boat, id) {
    if (!boat) return null;
    const b = this.bomb;
    if (b.state === 'held' && b.holder === id) {
      let best = null, bd = Infinity;
      for (const [oid, ob] of this.boats) {
        if (oid === id || !ob) continue;
        // 组队模式传不了队友，AI 持弹时只追对手
        if (this.sameTeam(id, oid)) continue;
        const d = Math.hypot(ob.pos.x - boat.pos.x, ob.pos.z - boat.pos.z);
        if (d < bd) { bd = d; best = ob; }
      }
      return best ? { x: best.pos.x, z: best.pos.z } : null;
    }
    if (b.state === 'held' && b.holder) {
      const t = this.boats.get(b.holder);
      if (!t) return { x: b.x, z: b.z };
      // 队友持弹：传不过来，主动往反方向让开，别挡队友的追人路线
      if (this.sameTeam(id, b.holder)) {
        const dx = boat.pos.x - t.pos.x;
        const dz = boat.pos.z - t.pos.z;
        const len = Math.hypot(dx, dz);
        const R = layerRadius(this.layer) * 0.8;
        let fx, fz;
        if (len > 0.5) {
          fx = boat.pos.x + (dx / len) * 14;
          fz = boat.pos.z + (dz / len) * 14;
        } else {
          const ox = boat.pos.x || 1, oz = boat.pos.z || 0;
          const ol = Math.hypot(ox, oz) || 1;
          fx = boat.pos.x + (ox / ol) * 14;
          fz = boat.pos.z + (oz / ol) * 14;
        }
        const fr = Math.hypot(fx, fz);
        if (fr > R) { fx = (fx / fr) * R; fz = (fz / fr) * R; }
        return { x: fx, z: fz };
      }
      return { x: t.pos.x, z: t.pos.z };
    }
    return { x: b.x, z: b.z };
  }

  /** 本层结束：道具箱全部消失、手上的道具清空、炸弹隐藏 */
  clearPickups() {
    this.fuseRing.visible = false;
    this.actionFx.clear();
    if (this.items) {
      for (const b of this.items.boxes) { b.active = false; b.respawn = 0; }
      this.items.myItems = [null, null, null];
    }
    this.running = false;
    this.bomb.state = 'idle';
    this.bomb.holder = null;
    if (this.bombGroup) this.bombGroup.visible = false;
  }

  /** 每层开赛前重置一份干净状态（只在第 3 层 startRound 被调用） */
  startRound() {
    this.assignments.clear();
    this.scoredPassers.clear();
    this.fuseRing.visible = false;
    this.actionFx.clear();
    this.started = false;
    this.elapsed = 0;
    this._rankCache = null;
    this._stateT = 0;
    this.pass.clear();
    this.boom.clear();
    this.passLock.clear();
    this.bomb.state = 'idle';
    this.bomb.holder = null;
    this.bomb.x = this.bombHome.x;
    this.bomb.z = this.bombHome.z;
    this.bomb.fuse = D.BOMB_FUSE;
    this.bomb.armT = D.BOMB_ARM;
    this.bomb.heldT = 0;
    this.bomb.lastPassT = -9;
    this._lastAssignId = null;
    this._cdBucket = -1;
    if (this._cdSprite) this._cdSprite.visible = false;
    if (this.bombGroup) this.bombGroup.visible = false;
    if (this.items) {
      for (const b of this.items.boxes) { b.active = true; b.respawn = 0; }
      this.items.myItems = [null, null, null];
      this.items.syncHeld?.(this.myId);
    }
  }

  // ---------------------------------------------------------------- 每帧

  /**
   * @param {number} dt
   * @param {Array<{id:string, boat:object}>} entries 本层的船
   */
  update(dt, entries = []) {
    if (this.disposed) return;
    this.actionFx.update(dt);
    this.elapsed += dt;
    this._rankCache = null;
    this.boats = new Map(entries.map((e) => [e.id, e.boat]));

    if (!this.started && entries.length) {
      this.started = true;
      this.bomb.x = this.bombHome.x;
      this.bomb.z = this.bombHome.z;
      this.bomb.state = 'idle';
      this.bomb.holder = null;
      this.bomb.fuse = D.BOMB_FUSE;
      // 不再等玩家碰中圈炸弹：短暂落地演出后由房主随机挑一人持弹
      this.bomb.armT = D.BOMB_ARM;
      this.bomb.heldT = 0;
      this.bomb.lastPassT = -9;
      this._lastAssignId = null;
      this.onEvent({ type: 'start' });
    }
    if (this.running && this.started) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) this.#finish();
    }
    // 只更新视觉（箱子藏起来、碎片播完），不再判定拾取
    this.items.update(dt, this.elapsed, performance.now() / 1000);

    if (this.running && this.started && (this.isHost || this.solo) && entries.length) {
      this.#updateBombAuthority(dt);
    }
    this.#advanceBombVisual(dt);

    // 房主 0.12s 广播一次炸弹状态（位置 / 持有者 / 引信）
    if (this.isHost && !this.solo && this.started && this.running) {
      this._stateT -= dt;
      if (this._stateT <= 0) {
        this._stateT = 0.12;
        this.net.send?.(this.#bombState());
      }
    }
  }

  #bombState() {
    const b = this.bomb;
    return {
      t: 'towerBombState', s: b.state, h: b.holder,
      x: +b.x.toFixed(2), z: +b.z.toFixed(2), f: +b.fuse.toFixed(2),
    };
  }

  /** 房主：随机持弹 / 碰撞传球 / 引信爆炸 */
  #updateBombAuthority(dt) {
    const b = this.bomb;
    if (b.state === 'idle') {
      b.armT = Math.max(0, b.armT - dt);
      if (b.armT > 0) return;
      this.#assignRandom();
      return;
    }

    // held
    const boat = this.boats.get(b.holder);
    if (!boat) { this.#dropBomb(); return; }
    b.heldT += dt;
    b.fuse -= dt;
    if (b.fuse <= 0) { this.#explode(); return; }
    if (b.heldT < D.BOMB_MIN_HOLD) return;
    if (this.elapsed - b.lastPassT < D.BOMB_PASS_CD) return;

    let target = null, td = Infinity;
    for (const [id, ob] of this.boats) {
      if (id === b.holder || !ob) continue;
      // 组队模式只能把炸弹塞给对手：队友之间互传会变成两人刷分
      if (this.sameTeam(b.holder, id)) continue;
      if ((this.passLock.get(id) || -9) > this.elapsed) continue;
      if (Math.abs(ob.pos.y - this.deckY) > 6) continue;
      const d = Math.hypot(ob.pos.x - boat.pos.x, ob.pos.z - boat.pos.z);
      if (d <= D.BOMB_PASS_R && d < td) { td = d; target = id; }
    }
    if (target) this.#giveBomb(target, 'pass');
  }

  /**
   * 优先从本层被系统分配炸弹次数最少的人中抽签。
   * 同次数时优先避开刚爆炸的人。
   */
  #assignRandom() {
    const b = this.bomb;
    const all = [];
    const fresh = [];
    for (const [id, boat] of this.boats) {
      if (!boat) continue;
      if (Math.abs(boat.pos.y - this.deckY) > 6) continue;
      all.push(id);
      if (id !== this._lastAssignId) fresh.push(id);
    }
    const fewest = Math.min(...all.map((id) => this.assignments.get(id) || 0));
    const leastAssigned = all.filter((id) => (this.assignments.get(id) || 0) === fewest);
    const preferred = leastAssigned.filter((id) => fresh.includes(id));
    const pool = preferred.length ? preferred : leastAssigned;
    // 场上暂时没人（还在升降/坠落）：隔一小会儿再试，别把炸弹卡在空闲态
    if (!pool.length) { b.armT = 0.4; return; }
    const id = pool[(Math.random() * pool.length) | 0];
    this.assignments.set(id, fewest + 1);
    this.scoredPassers.clear();
    this.#giveBomb(id, 'assign');
  }

  #giveBomb(id, reason) {
    const b = this.bomb;
    const prev = b.holder;
    const boat = this.boats.get(id);
    b.state = 'held';
    b.holder = id;
    b.heldT = 0;
    b.lastPassT = this.elapsed;
    b.armT = 0;
    if (boat) { b.x = boat.pos.x; b.z = boat.pos.z; }

    if (reason === 'pass' && prev) {
      const scored = !this.scoredPassers.has(prev);
      if (scored) {
        this.scoredPassers.add(prev);
        this.pass.set(prev, (this.pass.get(prev) || 0) + 1);
        this.onScore(prev, D.SCORE_PASS, 'pass');
      }
      // 传出去的人短时间不能再接回来，避免两人贴脸互传刷分
      this.passLock.set(prev, this.elapsed + D.BOMB_REPASS_LOCK);
      this._rankCache = null;
      this.onEvent({ type: 'pass', from: prev, to: id, scored });
      this.#showPass(prev, b.x, b.z);
      this.#sfx('item_warn_bomb', 120);
      if (!this.solo && this.isHost) {
        this.net.send?.({
          t: 'towerBombPass', from: prev, to: id, scored,
          x: +(boat?.pos.x || b.x).toFixed(2), z: +(boat?.pos.z || b.z).toFixed(2),
        });
      }
      return;
    }

    // 随机指派 / 旧版中圈拾取（拾取分支已不再使用，保留只为兼容旧调用）
    this.onEvent({ type: reason === 'assign' ? 'assign' : 'grab', id });
    this.#sfx('item_warn_bomb', 200);
    if (!this.solo && this.isHost) this.net.send?.(this.#bombState());
  }

  #showPass(from, x, z) {
    const origin = this.boats.get(from)?.pos;
    const dx = origin ? x - origin.x : 1;
    const dz = origin ? z - origin.z : 0;
    this.actionFx.shot(x, 2.25, z, dx, dz);
  }

  #dropBomb() {
    const b = this.bomb;
    b.state = 'idle';
    b.holder = null;
    b.x = this.bombHome.x;
    b.z = this.bombHome.z;
    b.fuse = D.BOMB_FUSE;
    b.armT = D.BOMB_ARM;
    b.heldT = 0;
  }

  /** 引信归零：持有者扣分 + 击飞；周围船也被冲击波推开 */
  #explode() {
    const b = this.bomb;
    const id = b.holder;
    // 下一次随机持弹避开刚被炸的人，别让同一个人连续倒霉
    this._lastAssignId = id;
    const boat = this.boats.get(id);
    const x = boat ? boat.pos.x : b.x;
    const z = boat ? boat.pos.z : b.z;
    const shielded = !!boat && this.#isProtected(boat);
    const knocks = [];

    for (const [bid, ob] of this.boats) {
      if (!ob) continue;
      const d = Math.hypot(ob.pos.x - x, ob.pos.z - z);
      if (d > D.BOMB_BLAST_R) continue;
      if (this.#isProtected(ob)) continue;
      const nx = d > 0.001 ? (ob.pos.x - x) / d : 1;
      const nz = d > 0.001 ? (ob.pos.z - z) / d : 0;
      const falloff = 1 - Math.min(1, d / D.BOMB_BLAST_R) * 0.5;
      const push = D.BOMB_BLAST_PUSH * falloff;
      // 房主只本地模拟「自己 + AI」，远端真人由各自客户端收到 boom 后自己位移
      if (bid === this.myId || (this.isHost && bid.startsWith('ai'))) {
        this.#applyKnock(ob, nx, nz, push);
      } else {
        knocks.push({ id: bid, nx: +nx.toFixed(3), nz: +nz.toFixed(3), d: +push.toFixed(2) });
      }
    }

    if (!shielded) {
      this.boom.set(id, (this.boom.get(id) || 0) + 1);
      this._rankCache = null;
      this.onScore(id, D.SCORE_BOOM, 'boom');
    }

    this.fx?.play?.('explosion', x, this.deckY + 1.2, z, 1.4);
    this.actionFx.burst(x, .6, z, 0xffa359);
    this.#sfx('item_hit_bomb', 120);
    this.onEvent({ type: 'boom', id, shielded, x, z });

    b.state = 'idle';
    b.holder = null;
    b.x = this.bombHome.x;
    b.z = this.bombHome.z;
    b.fuse = D.BOMB_FUSE;
    b.armT = D.BOMB_RESPAWN;
    b.heldT = 0;

    if (!this.solo && this.isHost) {
      this.net.send?.({
        t: 'towerBombBoom', id, x: +x.toFixed(2), z: +z.toFixed(2),
        sh: shielded, kn: knocks,
      });
      this.net.send?.(this.#bombState());
    }
  }

  #isProtected(boat) {
    // 护盾（shield / angel 共用 shieldTimer）能挡下这次爆炸
    return (boat.shieldTimer || 0) > 0;
  }

  #applyKnock(boat, nx, nz, push) {
    boat.vel.x += nx * push;
    boat.vel.y += nz * push;
    boat.speed = Math.hypot(boat.vel.x, boat.vel.y);
    boat.stunTimer = Math.max(boat.stunTimer || 0, D.BOMB_BLAST_STUN);
  }

  /** 炸弹表现：空闲在南侧呼吸，持有时贴在船顶（客机也按持有者船位跟随） */
  #advanceBombVisual(dt) {
    const b = this.bomb;
    const g = this.bombGroup;
    if (!g) return;
    const on = this.running && this.started && (b.state === 'held' || b.state === 'idle');
    g.visible = on;
    this.fuseRing.visible = on && b.state === 'held';
    // 信标灯呼吸：炸弹离得远时也能靠光点找到它
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5.2);
    if (this.bombLight) this.bombLight.intensity = on ? 2 + pulse * 5 : 0;
    if (!on) return;
    let y = 0.25 + Math.sin(this.elapsed * 2.8) * 0.14;
    if (b.state === 'held') {
      const boat = this.boats.get(b.holder);
      if (boat) { b.x = boat.pos.x; b.z = boat.pos.z; }
      // 举在赛艇正上方：行驶中也能一眼看出谁拿着炸弹
      y = 2.4 + Math.sin(this.elapsed * 4.2) * 0.18;
    }
    g.position.set(b.x, y, b.z);
    if (this.fuseRing.visible) {
      this.fuseRing.position.set(b.x, .11, b.z);
      this.fuseRing.setProgress(b.fuse / D.BOMB_FUSE, b.fuse <= 2 ? 0xff5f47 : 0xf39538);
    }
    if (this.bombModel) this.bombModel.rotation.y += dt * 1.8;

    // 头顶倒计时：只有持有状态下显示，最后 3 秒变红并放大脉动
    const cd = this._cdSprite;
    if (cd) {
      const showCd = b.state === 'held';
      cd.visible = showCd;
      if (showCd) {
        const sec = Math.max(0, Math.ceil(b.fuse - 0.001));
        if (sec !== this._cdBucket) {
          this._cdBucket = sec;
          this.#drawCountdown(sec);
        }
        const pulse = sec <= 3 ? 1 + 0.10 * (0.5 + 0.5 * Math.sin(this.elapsed * 14)) : 1;
        cd.scale.set(3.4 * pulse, 3.4 * pulse, 1);
      }
    }
  }

  #sfx(name, gap = 120) {
    try { audio.play(name, { gap }); } catch { /* 音频未解锁 */ }
  }

  /** 用第 slot 格道具（本地玩家按 1/2/3） */
  useSlot(slot) {
    if (this.disposed || !this.running) return false;
    const item = this.items.myItems[slot];
    if (!item) return false;
    const boat = this.boats.get(this.myId);
    if (!boat) return false;
    // 与竞速同口径：被炸沉/打转/关异世界时不能放道具
    if (boat.stunTimer > 0 || boat.sinkTimer > 0 || boat.spinTimer > 0
      || boat.voidTimer > 0 || boat.capsizeTimer > 0) return false;
    let consumed = true;
    try {
      consumed = this.items.useItem(this.myId, item, slot);
    } catch (err) {
      // 天使护盾这类道具出异常时也必须把格子吃掉：否则每帧重放，
      // 音效会被节流成一直循环，主循环还会被异常拖到像卡机。
      console.error('[skytower] useItem 异常', item, err);
      consumed = true;
    }
    if (consumed !== false) {
      this.items.myItems[slot] = null;
      this.items.syncHeld(this.myId);
    }
    return consumed !== false;
  }

  #finish() {
    this.running = false;
    this.timeLeft = 0;
    for (const b of this.items.boxes) { b.active = false; b.respawn = 0; }
    this.items.myItems = [null, null, null];
    this.bomb.state = 'idle';
    this.bomb.holder = null;
    if (this.bombGroup) this.bombGroup.visible = false;
    this.onToast('⏱ 本层时间到 · 按成功传球数结算');
    this.onEvent({ type: 'finish' });
    this.net.send?.({ t: 'itemRushEnd' });
  }

  // ---------------------------------------------------------------- 网络

  applyNet(e) {
    if (!e || this.disposed) return;
    if (e.t === 'itemRushEnd') {
      if (this.running) this.#finish();
      return;
    }
    // 客机侧：炸弹状态 / 传球 / 爆炸只做表现，分数等房主的 towerScore 绝对值
    if (!this.isHost) {
      switch (e.t) {
        case 'towerBombState': {
          const b = this.bomb;
          const prevHolder = b.holder;
          const prevState = b.state;
          if (typeof e.s === 'string') b.state = e.s;
          b.holder = e.h || null;
          if (Number.isFinite(e.x)) b.x = e.x;
          if (Number.isFinite(e.z)) b.z = e.z;
          if (Number.isFinite(e.f)) b.fuse = e.f;
          b.armT = 0;
          // 从空闲 → 有人持有 = 房主随机派弹（传球另有 towerBombPass，不重复播报）
          if (b.state === 'held' && b.holder && b.holder !== prevHolder && prevState !== 'held') {
            this.onEvent({ type: 'assign', id: b.holder, remote: true });
          }
          break;
        }
        case 'towerBombPass': {
          const b = this.bomb;
          const scored = e.scored !== false;
          if (e.from && scored) {
            this.pass.set(e.from, (this.pass.get(e.from) || 0) + 1);
            this._rankCache = null;
          }
          b.state = 'held';
          b.holder = e.to || null;
          b.heldT = 0;
          if (Number.isFinite(e.x)) b.x = e.x;
          if (Number.isFinite(e.z)) b.z = e.z;
          this.#showPass(e.from, b.x, b.z);
          this.onEvent({ type: 'pass', from: e.from, to: e.to, scored, remote: true });
          break;
        }
        case 'towerBombBoom': {
          const id = e.id;
          const mine = this.boats.get(this.myId);
          const selfProtected = !!mine && (mine.shieldTimer || 0) > 0;
          if (id && !e.sh && !selfProtected) {
            this.boom.set(id, (this.boom.get(id) || 0) + 1);
            this._rankCache = null;
          }
          const x = Number(e.x) || 0;
          const z = Number(e.z) || 0;
          this.fx?.play?.('explosion', x, this.deckY + 1.2, z, 1.4);
          this.actionFx.burst(x, .6, z, 0xffa359);
          this.#sfx('item_hit_bomb', 120);
          if (Array.isArray(e.kn)) {
            const k = e.kn.find((v) => v && v.id === this.myId);
            if (k && mine && !selfProtected) {
              this.#applyKnock(mine, +k.nx || 0, +k.nz || 0, +k.d || 0);
            }
          }
          const b = this.bomb;
          b.state = 'idle';
          b.holder = null;
          b.x = this.bombHome.x;
          b.z = this.bombHome.z;
          b.fuse = D.BOMB_FUSE;
          b.armT = D.BOMB_RESPAWN;
          b.heldT = 0;
          this.onEvent({ type: 'boom', id, shielded: !!e.sh, remote: true, x, z });
          break;
        }
        default: break;
      }
    }
    this.items.handleNet(e);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.sakura.dispose();
    this.actionFx.dispose();
    this.fuseRing.dispose();
    this._cdTex?.dispose();
    this.items?.dispose();
    this.items = null;
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        ms.forEach((m) => m.dispose());
      }
    });
    this.scene.remove(this.group);
  }
}
