import * as THREE from 'three';
import { SKY_TOWER, layerY } from '../data/skyTowerRun.js';
import { audio } from '../audio/AudioEngine.js';
import { loadProp } from './propLoader.js';

/**
 * 云端天梯第 8 层：云端射击馆（人物 · 第一人称固定射击台）。
 *
 * 用户口径（2026-12-06）
 * --------------------
 * - 所有玩家并排站在固定射击台上，镜头是第一人称（本地角色隐藏）；
 * - 星星 / 金桃 / 星核 / 炸弹从天空左右横飞，鼠标自由光标瞄准、左键或 J 射击；
 * - 命中加分、漏过不扣分；打中炸弹 -1，并沿塔外方向震退，
 *   被震出射击台就掉下去 -10，播完坠落动画回自己的射击台；
 * - 60 秒结束：命中分封顶 HIT_CAP=12，层末再按命中分给 SCORE_RANK [6,3,1]。
 *
 * 美术
 * ----
 * - 射击台 / 栈道 / 旗门 / 所有飞行目标全部用现有 GLB，不在运行时手搓几何体；
 * - 只保留准星 / 命中飘字这类屏幕 UI。
 *
 * 联机一致性
 * ----------
 * - 房主生成并推进目标、判定命中、模拟 AI，12Hz 广播目标快照；
 * - 客机本地先做射线检测以便即时反馈，只上报「打中了哪个目标」，
 *   由房主最终判定并广播命中 / 扣分；
 * - 炸弹震退由各客户端在本机执行（房主负责 AI），掉落由各自客户端上报。
 */

const D = SKY_TOWER.DROP;
const DECK_Y = layerY(D.LAYER) + 0.30;
const TWO_PI = Math.PI * 2;

const GLB = {
  pad: '/models/launch_platform.glb',
  walk: '/models/track/boardwalk_deck.glb',
  flag: '/models/props/flag_gate.glb',
  buoy: '/models/props/buoy_fallback.glb',
  crown: '/models/props/golden_crown.glb',
  planet: '/models/planets/purple_planet.glb',
  bomb: '/models/magma/obsidian_shard.glb',
};

// 子弹视觉：复用现有 Effekseer 的 Laser03（missile），自带拖尾光点，适合当弹丸
const BULLET_FX = 'missile';

function rand(a, b) { return a + Math.random() * (b - a); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export class SkyTowerDropRun {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.layer = D.LAYER;
    this.deckY = DECK_Y;
    this.myId = opts.myId;
    this.isHost = opts.isHost !== false;
    this.solo = !!opts.solo;
    this.fx = opts.fx || null;
    this.net = opts.net || { send() {} };
    this.onScore = opts.onScore || (() => 0);
    this.onEvent = opts.onEvent || (() => {});
    this.onToast = opts.onToast || (() => {});
    // 坠落演出交给 SkyTowerMode：这里只负责扣分 / 复活点 / 网络
    this.onFootFall = typeof opts.onFootFall === 'function' ? opts.onFootFall : null;
    this.teamOf = typeof opts.teamOf === 'function' ? opts.teamOf : null;
    this.isAi = typeof opts.isAi === 'function' ? opts.isAi : () => false;
    // 第一人称需要：相机 + 画布（鼠标坐标转 NDC、绑射击事件）
    this.camera = opts.camera || null;
    this.canvas = opts.canvas || null;

    this.boats = new Map();
    this.seen = new Set();
    this.stations = new Map();
    this.targets = new Map();
    this.targetSeq = 0;
    this.hits = new Map();
    this.shots = new Map();
    this.points = new Map();
    this.falls = new Map();
    this.fallLock = new Map();
    this.fireCd = new Map();
    this.knock = new Map();
    this.bullets = new Map();
    this.bulletSeq = 0;
    this.aiT = new Map();
    this.order = [];
    this.teams = [];
    this.elapsed = 0;
    this.timeLeft = D.DURATION;
    this.spawnT = 0.8;
    this.started = false;
    this.clockOn = false;
    this.running = true;
    this.disposed = false;
    this._stateT = 0;

    this.raw = null;
    this.rawTargets = null;
    this.targetProto = null;
    this.targetClip = null;
    this.glbReady = false;
    this.stationGroup = null;

    // 第一人称瞄准
    this.aim = new THREE.Vector2(0, 0);
    this.raycaster = new THREE.Raycaster();
    this.aimOn = false;
    this.aimLock = false;
    this.aimLockT = 0;
    this.reticle = null;
    this._hitT = 0;
    this._onMove = null;
    this._onDown = null;

    this.group = new THREE.Group();
    this.group.name = 'sky-tower-drop';
    this.group.position.y = this.deckY;
    scene.add(this.group);

    this.#buildDebris();
    this.#ensureReticle();
    this.#bindInput();
    if (!opts.deferVisuals) this.preloadVisuals();
  }

  // ---------------------------------------------------------------- GLB 素材

  preloadVisuals() {
    return (this.visualLoad ||= this.#loadVisuals());
  }

  async #loadVisuals() {
    const jobs = [
      ['pad', GLB.pad], ['walk', GLB.walk], ['flag', GLB.flag],
      ['buoy', GLB.buoy], ['crown', GLB.crown], ['planet', GLB.planet], ['bomb', GLB.bomb],
    ];
    const res = await Promise.allSettled(jobs.map(([, url]) => loadProp(url)));
    if (this.disposed) return;
    const got = {};
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') got[jobs[i][0]] = r.value;
      else console.warn(`[skyTowerDrop] GLB 加载失败：${jobs[i][1]}`, r.reason?.message || r.reason);
    });
    this.raw = { pad: got.pad?.scene || null, walk: got.walk?.scene || null, flag: got.flag?.scene || null };
    this.rawTargets = got;
    this.#prepareTargets(got);
    this.glbReady = true;
    this.#buildStationVisuals();
  }

  #prepMesh(root, shadows = false) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = shadows;
      o.receiveShadow = shadows;
      o.frustumCulled = false;
    });
  }

  /** 把一个 GLB 放进 holder，按目标尺寸缩放、水平居中、顶面贴到 y=0；holder 用于摆放。 */
  #placeProp(raw, { scaleX = 0, scaleZ = 0, uniform = 0, shadows = true } = {}) {
    if (!raw) return null;
    const holder = new THREE.Group();
    const model = raw.clone(true);
    this.#prepMesh(model, shadows);
    holder.add(model);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    if (uniform > 0) {
      const k = uniform / Math.max(0.001, size.x, size.z);
      model.scale.setScalar(k);
    } else {
      model.scale.set(
        scaleX / Math.max(0.001, size.x),
        1,
        scaleZ / Math.max(0.001, size.z),
      );
    }
    holder.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(holder);
    model.position.x -= (b2.min.x + b2.max.x) * 0.5;
    model.position.z -= (b2.min.z + b2.max.z) * 0.5;
    model.position.y -= b2.max.y;
    return holder;
  }

  /** 飞行目标原型：等比缩放到 size、几何中心放到原点；之后 clone 出来只需摆位置。 */
  #fitCenter(group, targetMax) {
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const k = targetMax / maxDim;
    group.scale.setScalar(k);
    group.position.set(-center.x * k, -center.y * k, -center.z * k);
  }

  #tintBomb(root) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (!m) continue;
        if (m.emissive) {
          m.emissive.setHex(0xff3414);
          m.emissiveIntensity = 0.9;
        } else if (m.color) {
          m.color.lerp(new THREE.Color(0xff5a2a), 0.25);
        }
      }
    });
  }

  #tintCrown(root) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (!m?.emissive) continue;
        m.emissive.setHex(0x4a2f00);
        m.emissiveIntensity = 0.45;
      }
    });
  }

  #prepareTargets(got) {
    this.targetProto = {};
    this.targetClip = {};
    for (const kind of Object.keys(D.TARGET)) {
      const g = got[kind];
      if (!g?.scene) continue;
      const holder = new THREE.Group();
      const model = g.scene.clone(true);
      this.#prepMesh(model, false);
      holder.add(model);
      this.#fitCenter(holder, D.TARGET[kind].size);
      if (kind === 'bomb') this.#tintBomb(holder);
      else if (kind === 'crown') this.#tintCrown(holder);
      this.targetProto[kind] = holder;
      this.targetClip[kind] = g.animations?.[0] || null;
    }
  }

  // ---------------------------------------------------------------- 站位 / 射击台

  /** 第 i 个（共 n 个）站位：沿平台南侧排成一道弧线，所有人面朝塔外。 */
  stationSpawn(i, n = 1) {
    const count = Math.max(1, n | 0);
    const R = D.STATION_Z;
    // 沿弧线均匀铺开，保证每个人离平台边缘的径向距离完全一致
    const a = -Math.PI / 2 + (i - (count - 1) * 0.5) * (D.STATION_GAP / R);
    const ox = Math.cos(a);
    const oz = Math.sin(a);
    return {
      x: ox * R,
      z: oz * R,
      heading: Math.atan2(ox, oz),
      angle: a,
      ox,
      oz,
      // 切线方向：炸弹震退时的随机横向分量
      tx: -oz,
      tz: ox,
    };
  }

  layoutStations(ids) {
    this.stations.clear();
    const list = Array.isArray(ids) ? ids : [];
    const n = Math.max(1, list.length);
    list.forEach((id, i) => {
      const s = this.stationSpawn(i, n);
      this.stations.set(id, { ...s, index: i, n });
    });
    this.#buildStationVisuals();
  }

  stationOf(id) { return this.stations.get(id) || null; }

  /** 第一人称相机：位置跟着人物（被震退时会平移），朝向固定看塔外 + 仰角。 */
  cameraPose(id, boat) {
    const st = this.stations.get(id);
    const x = Number.isFinite(boat?.pos?.x) ? boat.pos.x : (st?.x ?? 0);
    const z = Number.isFinite(boat?.pos?.z) ? boat.pos.z : (st?.z ?? -D.STATION_Z);
    const y = this.deckY + D.EYE_H;
    const ox = st?.ox ?? 0;
    const oz = st?.oz ?? -1;
    const cp = Math.cos(D.AIM_PITCH);
    const sp = Math.sin(D.AIM_PITCH);
    return {
      x, y, z,
      lx: x + ox * cp * 12,
      ly: y + sp * 12,
      lz: z + oz * cp * 12,
    };
  }

  #buildStationVisuals() {
    if (!this.glbReady || !this.stations.size) return;
    if (this.stationGroup) {
      this.group.remove(this.stationGroup);
      this.stationGroup = null;
    }
    const ids = [...this.stations.keys()];
    const n = ids.length;
    const stations = ids.map((id) => this.stations.get(id));
    const rowW = Math.max(0, (n - 1) * D.STATION_GAP);
    const x0 = Math.min(...stations.map((s) => s.x));
    const x1 = Math.max(...stations.map((s) => s.x));
    const cx = (x0 + x1) * 0.5;

    const g = new THREE.Group();
    g.name = 'drop-stations';

    // 射击台后面的栈道：让「一排人站在边缘」读起来像搭好的射击位
    const walk = this.#placeProp(this.raw.walk, {
      scaleX: Math.max(6, rowW + 5.2),
      scaleZ: 2.2,
      shadows: true,
    });
    if (walk) {
      walk.position.set(cx, 0.02, -D.STATION_Z + 2.2);
      g.add(walk);
    }

    // 每个玩家一块 launch_platform 当射击台
    for (const st of stations) {
      const pad = this.#placeProp(this.raw.pad, { uniform: D.PAD_R * 2, shadows: true });
      if (!pad) continue;
      pad.position.set(st.x, 0.03, st.z);
      g.add(pad);
    }

    // 两端旗门：不挡视线，只做「射击位」的氛围
    for (const side of [-1, 1]) {
      const flag = this.#placeProp(this.raw.flag, { uniform: 3.2, shadows: true });
      if (!flag) continue;
      flag.position.set(side < 0 ? x0 - 2.0 : x1 + 2.0, 0.02, -D.STATION_Z + 2.15);
      g.add(flag);
    }

    this.group.add(g);
    this.stationGroup = g;
  }

  // ---------------------------------------------------------------- 飞行目标

  #rampAt(t) {
    let cfg = D.RAMP[0];
    for (const r of D.RAMP) if (t >= r.t) cfg = r;
    return cfg;
  }

  #createTargetMesh(kind, id, x, y, z) {
    const proto = this.targetProto?.[kind];
    if (!proto) return null;
    const model = proto.clone(true);
    const wrap = new THREE.Group();
    wrap.add(model);
    wrap.position.set(x, y, z);
    wrap.rotation.y = Math.random() * TWO_PI;
    this.group.add(wrap);
    const t = {
      id, kind, x, y, z,
      baseY: y, tx: x, ty: y, tz: z,
      vx: 0, bobAmp: 0, bobW: 1, bobP: 0,
      spin: wrap.rotation.y,
      mesh: wrap,
      hitR: D.TARGET[kind]?.hitR || 1.6,
      life: 0,
      mixer: null,
    };
    const clip = this.targetClip?.[kind];
    if (clip) {
      t.mixer = new THREE.AnimationMixer(wrap);
      t.mixer.clipAction(clip).play();
    }
    this.targets.set(id, t);
    return t;
  }

  #spawnTarget(cfg) {
    const startLeft = Math.random() < 0.5;
    const x = startLeft ? -D.SPAWN_X : D.SPAWN_X;
    const z = -rand(D.SPAWN_Z_MIN, D.SPAWN_Z_MAX);
    const y = rand(D.SPAWN_Y_MIN, D.SPAWN_Y_MAX);
    const roll = Math.random();
    let kind = 'buoy';
    if (roll < cfg.bomb) kind = 'bomb';
    else if (roll < cfg.bomb + cfg.planet) kind = 'planet';
    else if (roll < cfg.bomb + cfg.planet + 0.30) kind = 'crown';
    // 至少留一个能得分的靶，避免开局或清场后只刷出炸弹。
    if (kind === 'bomb' && ![...this.targets.values()].some((target) => target.kind !== 'bomb')) kind = 'buoy';

    const id = `d${++this.targetSeq}`;
    const t = this.#createTargetMesh(kind, id, x, y, z);
    if (!t) return;
    const speed = rand(cfg.speed[0], cfg.speed[1]);
    t.vx = startLeft ? speed : -speed;
    t.baseY = y;
    t.bobAmp = kind === 'planet' ? 0 : rand(0, cfg.bob);
    t.bobW = rand(0.6, 1.3);
    t.bobP = Math.random() * TWO_PI;
    t.life = 0;
  }

  #removeTarget(id) {
    const t = this.targets.get(id);
    if (!t) return;
    this.group.remove(t.mesh);
    if (t.mixer) {
      try {
        t.mixer.stopAllAction();
        t.mixer.uncacheRoot(t.mesh);
      } catch { /* 停不掉也不影响移除 */ }
      t.mixer = null;
    }
    this.targets.delete(id);
  }

  #updateTargets(dt) {
    for (const t of [...this.targets.values()]) {
      t.life += dt;
      t.x += t.vx * dt;
      t.y = t.baseY + Math.sin(t.bobP + this.elapsed * t.bobW) * t.bobAmp;
      t.spin += dt * (t.kind === 'planet' ? 0.35 : 1.1);
      t.mesh.position.set(t.x, t.y, t.z);
      t.mesh.rotation.y = t.spin;
      t.mixer?.update(dt);
      if (Math.abs(t.x) > D.SPAWN_X + 12 || t.life > 18) this.#removeTarget(t.id);
    }
  }

  #clientVisual(dt) {
    const k = 1 - Math.exp(-14 * dt);
    for (const t of this.targets.values()) {
      if (!Number.isFinite(t.tx)) continue;
      t.x += (t.tx - t.x) * k;
      t.y += (t.ty - t.y) * k;
      t.z += (t.tz - t.z) * k;
      t.mesh.position.set(t.x, t.y, t.z);
      t.spin += dt * (t.kind === 'planet' ? 0.35 : 1.1);
      t.mesh.rotation.y = t.spin;
      t.mixer?.update(dt);
    }
  }

  // ---------------------------------------------------------------- 每帧

  update(dt, entries = []) {
    if (this.disposed) return;
    this.boats = new Map(entries.map((e) => [e.id, e.boat]));
    for (const e of entries) this.seen.add(e.id);
    this.#updateDebris(dt);

    for (const [id, t] of this.fallLock) {
      const left = t - dt;
      if (left <= 0) this.fallLock.delete(id);
      else this.fallLock.set(id, left);
    }
    // 坠落演出期间临时锁准星；播完就恢复，不用等整个复活保护期
    if (this.aimLockT > 0) {
      this.aimLockT -= dt;
      if (this.aimLockT <= 0) this.aimLock = false;
    }
    for (const [id, t] of this.fireCd) {
      const left = t - dt;
      if (left <= 0) this.fireCd.delete(id); else this.fireCd.set(id, left);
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
      this.elapsed = D.DURATION - this.timeLeft;
    }

    if ((this.isHost || this.solo) && clock) {
      this.#hostSim(dt);
      for (const [id, boat] of this.boats) {
        // 远端玩家的位置由他们自己维护；房主只管自己和 AI
        if (id !== this.myId && !this.isAi(id)) continue;
        this.#stepControl(id, boat, dt);
      }
    } else if (!this.isHost && !this.solo && clock) {
      this.#clientVisual(dt);
      const boat = this.boats.get(this.myId);
      if (boat) this.#stepControl(this.myId, boat, dt);
    }
    // 子弹飞行 + 碰撞：命中完全由子弹轨迹决定，鼠标点击只决定发射方向
    if (clock) this.#updateBullets(dt);

    this.aimOn = this.running && this.started && this.timeLeft > 0 && !this.aimLock;
    this.#setReticleVisible(this.aimOn);

    if ((this.isHost || this.solo) && clock && this.running && this.timeLeft <= 0) this.#finish();

    if (this.isHost && !this.solo && this.started) {
      this._stateT -= dt;
      if (this._stateT <= 0) { this._stateT = 1 / 12; this.#sendState(); }
    }
  }

  #hostSim(dt) {
    const cfg = this.#rampAt(this.elapsed);
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.targets.size < D.MAX_ITEMS) {
      this.spawnT = cfg.interval;
      this.#spawnTarget(cfg);
    }
    this.#updateTargets(dt);
    for (const [id, boat] of this.boats) {
      if (this.isAi(id)) this.#aiThink(dt, id);
    }
  }

  /** 固定站桩：清掉移动输入，被炸弹震退时沿震退方向平移，其余时间慢慢回台心。 */
  #stepControl(id, boat, dt) {
    const st = this.stations.get(id);
    if (!st || !boat) return;
    if ((this.fallLock.get(id) || 0) > 0) return;
    const k = this.knock.get(id);
    if (k) {
      const use = Math.min(dt, k.dur - k.t);
      if (use > 0) {
        const step = k.dist * (use / k.dur);
        boat.pos.x += k.dx * step;
        boat.pos.z += k.dz * step;
        boat.prevPos.copy(boat.pos);
        k.t += use;
      }
      boat.vel.x = 0;
      boat.vel.y = 0;
      boat.speed = 0;
      boat.heading = st.heading;
      if (k.t >= k.dur - 1e-4) this.knock.delete(id);
    } else {
      const dx = st.x - boat.pos.x;
      const dz = st.z - boat.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.02) {
        const lerp = Math.min(1, 8 * dt);
        boat.pos.x += dx * lerp;
        boat.pos.z += dz * lerp;
        boat.prevPos.copy(boat.pos);
      } else {
        boat.pos.x = st.x;
        boat.pos.z = st.z;
      }
      boat.vel.x = 0;
      boat.vel.y = 0;
      boat.speed = 0;
      boat.heading = st.heading;
    }
    if (Math.hypot(boat.pos.x - st.x, boat.pos.z - st.z) > D.FALL_R) {
      this.noteFall(id, boat);
    }
  }

  // ---------------------------------------------------------------- 射击

  fire(id = this.myId) {
    if (this.disposed || !this.running || !this.started || this.timeLeft <= 0) return;
    if (id === this.myId && this.aimLock) return;
    if ((this.fireCd.get(id) || 0) > 0) return;
    this.fireCd.set(id, D.FIRE_CD);

    if (id === this.myId) {
      // 本地玩家：鼠标位置只决定子弹方向，命中交给飞行中的子弹
      const shot = this.#aimShot();
      if (!shot) return;
      this.#spawnBullet(id, shot.origin, shot.dir);
      this.shots.set(id, (this.shots.get(id) || 0) + 1);
      this.#playShotSfx();
      if (!this.isHost && !this.solo) {
        // 客机：把发射方向报给房主，由房主用同一方向模拟子弹并判定命中
        this.net.send({
          t: 'towerDropSwing', by: id,
          dx: +shot.dir.x.toFixed(3),
          dy: +shot.dir.y.toFixed(3),
          dz: +shot.dir.z.toFixed(3),
        });
      }
    } else if (this.isHost) {
      // AI：房主按命中球截面随机取点射击，打偏就打偏，同样靠子弹碰撞判定
      const shot = this.#aiShot(id);
      if (!shot) return;
      this.#spawnBullet(id, shot.origin, shot.dir);
      this.shots.set(id, (this.shots.get(id) || 0) + 1);
      this.#playShotSfx();
    }
  }

  /** 本地第一人称：鼠标 NDC → 相机射线，枪口沿射线往前挪一点。 */
  #aimShot() {
    if (!this.camera) return null;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.aim, this.camera);
    const dir = this.raycaster.ray.direction.clone().normalize();
    const origin = this.raycaster.ray.origin.clone().addScaledVector(dir, D.MUZZLE_OFFSET);
    return { origin, dir };
  }

  /** AI 瞄准：选一个目标，在命中球截面里随机取点，留一点打偏的可能。 */
  #aiShot(id) {
    if (!this.targets.size) return null;
    const list = [...this.targets.values()].filter((t) => Math.abs(t.x) < D.SPAWN_X * 0.7);
    if (!list.length) return null;
    let target = list[Math.floor(Math.random() * list.length)];
    // AI 大多数时候不打炸弹（打中会把自己震下去）
    if (target.kind === 'bomb' && Math.random() < 0.8) {
      const good = list.filter((t) => t.kind !== 'bomb');
      if (good.length) target = good[Math.floor(Math.random() * good.length)];
    }
    const st = this.stations.get(id);
    const origin = new THREE.Vector3(
      (st?.x ?? 0) + (st?.ox ?? 0) * D.MUZZLE_OFFSET,
      this.deckY + D.EYE_H,
      (st?.z ?? -D.STATION_Z) + (st?.oz ?? -1) * D.MUZZLE_OFFSET,
    );
    const aim = new THREE.Vector3(target.x, this.deckY + target.y, target.z);
    // 预判横向移动：不预判的话，子弹飞到目标身边时它已经横向跑掉好几米
    const lead = clamp(origin.distanceTo(aim) / D.BULLET_SPEED, 0, 0.9);
    aim.x += (target.vx || 0) * lead;
    const to = aim.clone().sub(origin);
    const right = new THREE.Vector3().crossVectors(to, new THREE.Vector3(0, 1, 0));
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0); else right.normalize();
    const up = new THREE.Vector3().crossVectors(right, to).normalize();
    // 散布半径 ≈ 命中球半径，命中率约六成；越快的目标照样可能擦边打偏
    const spread = clamp(target.hitR * 1.15, 0.2, 3.0);
    aim.addScaledVector(right, rand(-spread, spread)).addScaledVector(up, rand(-spread, spread));
    return { origin, dir: aim.sub(origin).normalize() };
  }

  /** 生成一颗会飞的子弹（客机本地是纯视觉，房主手里才是判定弹）。 */
  #spawnBullet(owner, origin, dir) {
    const key = `drop-bullet-${++this.bulletSeq}`;
    const b = {
      key, owner,
      x: origin.x, y: origin.y, z: origin.z,
      dx: dir.x, dy: dir.y, dz: dir.z,
      speed: D.BULLET_SPEED, life: D.BULLET_LIFE, t: 0,
    };
    this.bullets.set(key, b);
    // 复用现有 Effekseer Laser03（missile）：trail 让粒子在身后留一串，
    // 玩家能清楚看到一颗弹丸从枪口飞出去，而不是屏幕中心直接结算。
    this.fx?.playAttached?.(key, BULLET_FX, () => ({ x: b.x, y: b.y, z: b.z }), {
      life: D.BULLET_LIFE + 0.1, loop: true, loopEvery: 0.05, pool: 3, trail: true,
      scale: 0.45,
      rot: () => ({ x: 0, y: Math.atan2(b.dx, b.dz), z: 0 }),
    });
    return b;
  }

  #stopBullet(key) {
    this.fx?.stopAttached?.(key);
    this.bullets.delete(key);
  }

  #clearBullets() {
    for (const key of [...this.bullets.keys()]) this.#stopBullet(key);
  }

  /** 子弹逐帧推进 + 扫掠命中（上一帧→这一帧的线段 vs 目标命中球）。 */
  #updateBullets(dt) {
    if (!this.bullets.size) return;
    for (const [key, b] of [...this.bullets]) {
      b.t += dt;
      const px = b.x, py = b.y, pz = b.z;
      const step = b.speed * dt;
      b.x += b.dx * step;
      b.y += b.dy * step;
      b.z += b.dz * step;
      const hit = this.#sweepHit(px, py, pz, b.x, b.y, b.z);
      if (hit) {
        this.#stopBullet(key);
        // 房主 / 单人：子弹碰到目标才算命中；客机的本地弹只是视觉，等房主广播结算
        if (this.isHost || this.solo) this.#scoreHit(b.owner, hit);
        continue;
      }
      if (b.t >= b.life) this.#stopBullet(key);
    }
  }

  /** 线段与所有目标命中球的最近交点；没有则返回 null。 */
  #sweepHit(px, py, pz, x, y, z) {
    const sx = x - px, sy = y - py, sz = z - pz;
    const segLenSq = sx * sx + sy * sy + sz * sz;
    if (segLenSq < 1e-8) return null;
    let best = null;
    let bestU = 2;
    for (const t of this.targets.values()) {
      const ox = t.x, oy = this.deckY + t.y, oz = t.z;
      let u = ((ox - px) * sx + (oy - py) * sy + (oz - pz) * sz) / segLenSq;
      u = clamp(u, 0, 1);
      const cx = px + sx * u, cy = py + sy * u, cz = pz + sz * u;
      const r = t.hitR + D.BULLET_R;
      const dx = ox - cx, dy = oy - cy, dz = oz - cz;
      if (dx * dx + dy * dy + dz * dz > r * r) continue;
      if (u < bestU) { bestU = u; best = t; }
    }
    return best;
  }

  /** 房主 / 单人：子弹命中目标后结算（移除目标、加分、广播、炸弹震退）。 */
  #scoreHit(id, target) {
    if (!this.running || this.timeLeft <= 0 || !target) return false;
    const kind = target.kind;
    const cfg = D.TARGET[kind] || { pts: 0 };
    const wx = target.x;
    const wy = this.deckY + target.y;
    const wz = target.z;
    this.#removeTarget(target.id);
    this.hits.set(id, (this.hits.get(id) || 0) + 1);
    if (id === this.myId) this.#flashReticle();

    let pts = cfg.pts | 0;
    if (pts > 0) {
      const before = Math.max(0, this.points.get(id) || 0);
      pts = Math.max(0, Math.min(pts, D.HIT_CAP - before));
    }
    this.points.set(id, (this.points.get(id) || 0) + pts);
    if (pts !== 0) {
      const s = this.onScore(id, pts, pts < 0 ? 'bomb' : 'hit');
      if (!this.solo && Number.isFinite(s)) {
        this.net.send({ t: 'towerScore', id, s });
      }
    }

    this.#playHitFx(kind, wx, wy, wz);

    if (!this.solo) {
      this.net.send({
        t: 'towerDropHit',
        by: id,
        target: target.id,
        x: +wx.toFixed(2),
        y: +wy.toFixed(2),
        z: +wz.toFixed(2),
        kind,
        pts,
      });
    }

    if (kind === 'bomb' && (id === this.myId || (this.isHost && this.isAi(id)))) {
      this.#knockback(id);
    }

    this.onEvent({ type: 'hit', id, kind, pts, x: wx, y: wy, z: wz });
    return true;
  }

  #playShotSfx() {
    // 第一人称下镜头就贴在眼睛位置，舰炮炮口闪光（Light.efkefc 的金色光柱）
    // 会糊满屏幕（用户反馈），开火只留音效；弹道视觉由飞行中的子弹负责。
    this.#towerSfx('tower_boss_cannon', 55);
  }

  #playHitFx(kind, x, y, z) {
    // 击破货物：和吃道具箱同款"彩壳炸碎"——霓虹碎片 + 深黑金属片，带重力散开
    this.#burstDebris(x, y, z);
    if (kind === 'bomb') {
      this.fx?.play?.('explosion', x, y, z, 1.8);
      this.#towerSfx('tower_thunder_impact', 90);
    } else {
      this.fx?.play?.('toonHit', x, y, z, 1.3);
      this.#towerSfx('tower_bun_pickup', 45);
    }
  }

  // ---------------------------------------------------------------- 击破碎片

  /** 碎片池：一次性建好，命中时从池里取 26 片飞出去（只占 1 个 draw call）。 */
  #buildDebris() {
    this.debrisPerBurst = 26;
    this.debrisSlots = 4;
    const total = this.debrisPerBurst * this.debrisSlots;
    const geo = new THREE.BoxGeometry(0.46, 0.46, 0.12);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,           // 真实颜色走 instanceColor
      emissive: 0x000000,
      metalness: 0.25,
      roughness: 0.42,
      envMapIntensity: 1.1,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, total);
    mesh.count = total;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 3;
    this.scene.add(mesh);
    this.debrisMesh = mesh;
    this.debrisGeo = geo;
    this.debrisMat = mat;
    // 与 Items.js 道具箱破碎同一套配色：五色霓虹壳 + 深黑金属片
    this.debrisPalette = [0x35e6e0, 0x9b4bff, 0xff3d9a, 0xff7a2f, 0xffd24a, 0x14171c, 0x14171c];
    this.debrisState = Array.from({ length: total }, () => ({
      life: 0, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0, spin: 0, sc: 1,
    }));
    this._dP = new THREE.Vector3();
    this._dQ = new THREE.Quaternion();
    this._dE = new THREE.Euler();
    this._dS = new THREE.Vector3();
    this._dM = new THREE.Matrix4();
    this._dC = new THREE.Color();
    this.#hideAllDebris();
  }

  #hideAllDebris() {
    const mesh = this.debrisMesh;
    if (!mesh) return;
    this._dP.set(0, -999, 0);
    this._dQ.identity();
    this._dS.set(0.001, 0.001, 0.001);
    this._dM.compose(this._dP, this._dQ, this._dS);
    for (let i = 0; i < this.debrisState.length; i++) {
      const d = this.debrisState[i];
      d.life = 0;
      d.y = -999;
      mesh.setMatrixAt(i, this._dM);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  #burstDebris(x, y, z) {
    const mesh = this.debrisMesh;
    if (!mesh) return;
    let made = 0;
    for (let i = 0; i < this.debrisState.length; i++) {
      const d = this.debrisState[i];
      if (made >= this.debrisPerBurst) break;
      if (d.life > 0) continue;
      const a = Math.random() * Math.PI * 2;
      const sp = 3.6 + Math.random() * 6.8;
      d.life = 1.2 + Math.random() * 0.9;
      d.x = x + (Math.random() - 0.5) * 0.5;
      d.y = y + (Math.random() - 0.5) * 0.6;
      d.z = z + (Math.random() - 0.5) * 0.5;
      d.vx = Math.cos(a) * sp;
      d.vz = Math.sin(a) * sp;
      d.vy = 3.2 + Math.random() * 5.9;
      d.rx = Math.random() * Math.PI * 2;
      d.ry = Math.random() * Math.PI * 2;
      d.rz = Math.random() * Math.PI * 2;
      d.spin = (Math.random() - 0.5) * 26;
      d.sc = 0.55 + Math.random() * 0.95;
      const c = this.debrisPalette[(i + made) % this.debrisPalette.length];
      mesh.setColorAt(i, this._dC.setHex(c));
      made += 1;
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  #updateDebris(dt) {
    const mesh = this.debrisMesh;
    if (!mesh) return;
    let any = false;
    for (let i = 0; i < this.debrisState.length; i++) {
      const d = this.debrisState[i];
      if (d.life <= 0) {
        if (d.y !== -999) {
          d.y = -999;
          this._dP.set(0, -999, 0);
          this._dQ.identity();
          this._dS.set(0.001, 0.001, 0.001);
          this._dM.compose(this._dP, this._dQ, this._dS);
          mesh.setMatrixAt(i, this._dM);
          any = true;
        }
        continue;
      }
      any = true;
      d.life -= dt;
      d.vy -= 15 * dt;                 // 重力：先炸开再往下掉
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      const drag = 1 - Math.min(0.6, dt * 0.9);
      d.vx *= drag;
      d.vz *= drag;
      d.rx += d.spin * dt;
      d.ry += d.spin * 0.6 * dt;
      this._dP.set(d.x, d.y, d.z);
      this._dE.set(d.rx, d.ry, d.rz);
      this._dQ.setFromEuler(this._dE);
      const k = (d.life < 0.35 ? Math.max(0.05, d.life / 0.35) : 1) * (d.sc || 1);
      this._dS.set(k, k, k);
      this._dM.compose(this._dP, this._dQ, this._dS);
      mesh.setMatrixAt(i, this._dM);
    }
    if (any) mesh.instanceMatrix.needsUpdate = true;
  }

  #knockback(id) {
    const st = this.stations.get(id);
    if (!st) return;
    const lat = rand(-0.55, 0.55);
    // 主方向 = 塔外径向；再叠一点切线方向的随机偏移
    let dx = (st.ox ?? 0) + lat * (st.tx ?? 1);
    let dz = (st.oz ?? -1) + lat * (st.tz ?? 0);
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    this.knock.set(id, {
      t: 0,
      dur: D.KNOCK_TIME,
      dx,
      dz,
      dist: rand(D.KNOCK_MIN, D.KNOCK_MAX),
    });
    const b = this.boats.get(id);
    if (b) this.fx?.play?.('ring', b.pos.x, b.pos.y + 0.15, b.pos.z, 1.5);
  }

  #aiThink(dt, id) {
    const left = (this.aiT.get(id) || 0) - dt;
    if (left > 0) { this.aiT.set(id, left); return; }
    this.aiT.set(id, rand(D.AI_CD[0], D.AI_CD[1]));
    // 和玩家一样真打子弹：瞄偏、目标移动都会自然变成空枪
    this.fire(id);
  }

  // ---------------------------------------------------------------- 掉落

  noteFall(id, boat) {
    if (!this.running || this.disposed || !id) return;
    if ((this.fallLock.get(id) || 0) > 0) return;
    const st = this.stations.get(id);
    const b = boat || this.boats.get(id);
    const fx0 = b?.pos?.x ?? st?.x ?? 0;
    const fz0 = b?.pos?.z ?? st?.z ?? -D.STATION_Z;
    const respawn = st
      ? { x: st.x, z: st.z, heading: st.heading }
      : { x: 0, z: -D.STATION_Z, heading: Math.PI };

    this.fallLock.set(id, D.RESPAWN_LOCK);
    this.knock.delete(id);
    if (id === this.myId) {
      this.aimLock = true;
      this.aimLockT = 1.7;
      this.#setReticleVisible(false);
    }
    const hostAuth = this.isHost || this.solo;
    if (hostAuth) {
      this.#penalize(id);
      // 房主自己 / 房主模拟的 AI 掉台也要广播，客机才能同步看到坠落演出
      if (!this.solo) {
        this.net.send({
          t: 'towerDropFall', id, x: +fx0.toFixed(2), z: +fz0.toFixed(2),
        });
      }
    } else {
      this.net.send({
        t: 'towerDropFall', id, x: +fx0.toFixed(2), z: +fz0.toFixed(2),
      });
    }
    this.falls.set(id, (this.falls.get(id) || 0) + 1);

    if (this.onFootFall) this.onFootFall(id, b, respawn);
    else if (b) {
      b.pos.set(respawn.x, this.deckY + 0.4, respawn.z);
      b.prevPos.copy(b.pos);
      b.vel.set(0, 0);
      b.vy = 0;
      b.speed = 0;
      b.heading = respawn.heading;
    }
    this.onEvent({ type: 'fall', id, respawn });
  }

  #penalize(id) {
    const s = this.onScore(id, -D.FALL_PENALTY, 'fall');
    if (!this.solo && Number.isFinite(s)) {
      this.net.send({ t: 'towerScore', id, s });
    }
    return s;
  }

  // ---------------------------------------------------------------- 结算

  hitsOf(id) { return this.hits.get(id) || 0; }
  shotsOf(id) { return this.shots.get(id) || 0; }
  pointsOf(id) { return this.points.get(id) || 0; }
  fallsOf(id) { return this.falls.get(id) || 0; }
  accuracyOf(id) {
    const s = this.shotsOf(id);
    return s > 0 ? this.hitsOf(id) / s : 0;
  }

  #rankRows() {
    const ids = this.seen.size ? [...this.seen] : [...this.boats.keys()];
    const rows = ids.map((id, i) => ({
      id,
      n: this.pointsOf(id),
      h: this.hitsOf(id),
      i,
    }));
    if (this.teamOf) {
      const byTeam = new Map();
      for (const r of rows) {
        const t = this.teamOf(r.id);
        const key = t == null ? `solo:${r.id}` : `t:${t}`;
        const cur = byTeam.get(key) || { key, rows: [], n: 0, h: 0 };
        cur.rows.push(r);
        cur.n += r.n;
        cur.h += r.h;
        byTeam.set(key, cur);
      }
      const sorted = [...byTeam.values()].sort((a, b) => b.n - a.n || b.h - a.h);
      return {
        order: sorted.flatMap((t) => t.rows.sort((a, b) => b.n - a.n || b.h - a.h || a.i - b.i)
          .map((r) => ({ id: r.id, n: r.n }))),
        teams: sorted.map((t) => ({ ids: t.rows.map((r) => r.id), n: t.n })),
      };
    }
    // 命中分封顶后会出现并列：先比命中分，再比命中数，最后按房间顺序
    const sorted = rows.sort((a, b) => b.n - a.n || b.h - a.h || a.i - b.i);
    return {
      order: sorted.map((r) => ({ id: r.id, n: r.n })),
      teams: sorted.map((r) => ({ ids: [r.id], n: r.n })),
    };
  }

  #finish(remote = false, remoteOrder = null, remoteTeams = null) {
    if (!this.running) return;
    this.running = false;
    this.timeLeft = 0;
    this.#clearBullets();
    this.#setReticleVisible(false);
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
        const pts = D.SCORE_RANK[Math.min(i, D.SCORE_RANK.length - 1)];
        const s = this.onScore(r.id, pts, 'rank');
        if (!this.solo && Number.isFinite(s)) {
          this.net.send({ t: 'towerScore', id: r.id, s });
        }
      }
    }

    this.onEvent({
      type: 'finish',
      order,
      teams: teams.map((t) => ({ ids: t.ids, n: t.n })),
    });
    if (!remote && !this.solo && this.isHost) {
      this.net.send({
        t: 'towerDropEnd',
        order,
        teams: teams.map((t) => ({ ids: t.ids, n: t.n })),
      });
    }
  }

  // ---------------------------------------------------------------- 网络

  #sendState() {
    const items = [];
    for (const t of this.targets.values()) {
      items.push([t.id, t.kind, +t.x.toFixed(2), +t.y.toFixed(2), +t.z.toFixed(2)]);
    }
    const stats = {};
    for (const id of this.seen) {
      stats[id] = [this.hitsOf(id), this.pointsOf(id), this.shotsOf(id), this.fallsOf(id)];
    }
    this.net.send({
      t: 'towerDropState',
      left: +this.timeLeft.toFixed(1),
      items,
      stats,
    });
  }

  applyNet(e) {
    if (!e || this.disposed) return;
    switch (e.t) {
      case 'towerDropState': {
        if (Number.isFinite(e.left)) this.timeLeft = e.left;
        this.elapsed = D.DURATION - this.timeLeft;
        const seen = new Set();
        if (Array.isArray(e.items)) {
          for (const a of e.items) {
            const [id, kind, x, y, z] = a;
            if (!id || !kind) continue;
            seen.add(id);
            let t = this.targets.get(id);
            if (!t) t = this.#createTargetMesh(kind, id, x, y, z);
            if (!t) continue;
            t.tx = x; t.ty = y; t.tz = z;
          }
        }
        for (const id of [...this.targets.keys()]) {
          if (!seen.has(id)) this.#removeTarget(id);
        }
        if (e.stats && typeof e.stats === 'object') {
          for (const [id, a] of Object.entries(e.stats)) {
            if (!Array.isArray(a)) continue;
            this.hits.set(id, a[0] | 0);
            this.points.set(id, a[1] | 0);
            this.shots.set(id, a[2] | 0);
            this.falls.set(id, a[3] | 0);
          }
        }
        break;
      }
      case 'towerDropSwing': {
        if (e.by === this.myId) break; // 自己的上报，本地已经有视觉弹道
        if (this.isHost && !this.solo) {
          if (!this.running || !this.started || this.timeLeft <= 0) break;
          if ((this.fireCd.get(e.by) || 0) > 0) break;
          this.fireCd.set(e.by, D.FIRE_CD);
          // 用客机上报的发射方向，从这名玩家的射击台模拟一颗判定弹
          const dir = new THREE.Vector3(Number(e.dx) || 0, Number(e.dy) || 0, Number(e.dz) || 1);
          if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
          dir.normalize();
          const st = this.stations.get(e.by);
          const origin = new THREE.Vector3(
            (st?.x ?? 0) + (st?.ox ?? 0) * D.MUZZLE_OFFSET,
            this.deckY + D.EYE_H,
            (st?.z ?? -D.STATION_Z) + (st?.oz ?? -1) * D.MUZZLE_OFFSET,
          );
          this.#spawnBullet(e.by, origin, dir);
          this.shots.set(e.by, (this.shots.get(e.by) || 0) + 1);
          this.#playShotSfx();
        }
        this.onEvent({ type: 'swing', id: e.by, remote: true });
        break;
      }
      case 'towerDropHit': {
        this.#removeTarget(e.target);
        this.#playHitFx(e.kind, Number(e.x) || 0, Number(e.y) || 0, Number(e.z) || 0);
        if (e.by === this.myId) {
          this.#flashReticle();
          if (e.kind === 'bomb') this.#knockback(this.myId);
        }
        this.onEvent({ type: 'hit', id: e.by, kind: e.kind, pts: e.pts, remote: true });
        break;
      }
      case 'towerDropFall': {
        const id = e.id;
        if (!id) break;
        if (this.isHost && !this.solo && id !== this.myId
          && (this.fallLock.get(id) || 0) <= 0) {
          this.fallLock.set(id, D.RESPAWN_LOCK);
          this.#penalize(id);
          this.falls.set(id, (this.falls.get(id) || 0) + 1);
        }
        const st = this.stations.get(id);
        const respawn = st
          ? { x: st.x, z: st.z, heading: st.heading }
          : { x: 0, z: -D.STATION_Z, heading: Math.PI };
        this.onEvent({ type: 'fall', id, respawn, remote: true });
        break;
      }
      case 'towerDropEnd': {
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

  // ---------------------------------------------------------------- 第一人称输入 / 准星

  #ensureReticle() {
    if (this.reticle || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'tower-drop-reticle';
    el.innerHTML = '<span></span>';
    document.body.appendChild(el);
    this.reticle = el;
  }

  #bindInput() {
    if (!this.canvas) return;
    this._onMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.aim.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.aim.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      if (this.reticle) {
        this.reticle.style.left = `${e.clientX}px`;
        this.reticle.style.top = `${e.clientY}px`;
      }
    };
    this._onDown = (e) => {
      if (e.button !== 0 || !this.aimOn) return;
      this._onMove(e);
      this.fire(this.myId);
    };
    this.canvas.addEventListener('pointermove', this._onMove);
    this.canvas.addEventListener('pointerdown', this._onDown);
  }

  #unbindInput() {
    if (!this.canvas) return;
    if (this._onMove) this.canvas.removeEventListener('pointermove', this._onMove);
    if (this._onDown) this.canvas.removeEventListener('pointerdown', this._onDown);
    this._onMove = null;
    this._onDown = null;
    try { this.canvas.style.cursor = ''; } catch { /* 忽略 */ }
  }

  #setReticleVisible(on) {
    if (this.reticle) this.reticle.classList.toggle('on', !!on);
    if (this.canvas) {
      try { this.canvas.style.cursor = on ? 'none' : ''; } catch { /* 忽略 */ }
    }
  }

  #flashReticle() {
    if (!this.reticle) return;
    this.reticle.classList.remove('hit');
    // 强制回流，保证连续命中也能重新播动画
    void this.reticle.offsetWidth;
    this.reticle.classList.add('hit');
    clearTimeout(this._hitT);
    this._hitT = setTimeout(() => {
      this.reticle?.classList.remove('hit');
    }, 180);
  }

  // ---------------------------------------------------------------- HUD / 生命周期

  hudState() {
    return {
      left: Math.max(0, this.timeLeft),
      hits: this.hitsOf(this.myId),
      points: this.pointsOf(this.myId),
      shots: this.shotsOf(this.myId),
      acc: this.accuracyOf(this.myId),
      falls: this.fallsOf(this.myId),
      running: this.running,
      order: this.order,
    };
  }

  startRound() {
    this.running = true;
    this.started = false;
    this.clockOn = false;
    this.seen.clear();
    this.boats.clear();
    this.timeLeft = D.DURATION;
    this.elapsed = 0;
    this.spawnT = 0.8;
    this._stateT = 0;
    this.fallLock.clear();
    this.fireCd.clear();
    this.knock.clear();
    this.aiT.clear();
    this.hits.clear();
    this.shots.clear();
    this.points.clear();
    this.falls.clear();
    this.order = [];
    this.teams = [];
    this.aimLock = false;
    this.aimLockT = 0;
    this.aimOn = false;
    this.#setReticleVisible(false);
    this.#clearBullets();
    this.#hideAllDebris();
    for (const id of [...this.targets.keys()]) this.#removeTarget(id);
  }

  clearPickups() {
    for (const id of [...this.targets.keys()]) this.#removeTarget(id);
  }

  #towerSfx(key, gap = 0) {
    try { audio.play(key, { gap }); } catch { /* 音频未解锁 / 探针环境 */ }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.#unbindInput();
    this.#setReticleVisible(false);
    if (this.reticle) {
      this.reticle.remove();
      this.reticle = null;
    }
    clearTimeout(this._hitT);
    this.#clearBullets();
    this.clearPickups();
    if (this.debrisMesh) {
      this.scene.remove(this.debrisMesh);
      this.debrisMesh.dispose?.();
      this.debrisMesh = null;
    }
    this.debrisGeo?.dispose();
    this.debrisMat?.dispose();
    if (this.stationGroup) {
      this.group.remove(this.stationGroup);
      this.stationGroup = null;
    }
    // GLB 克隆共享原型几何 / 材质，只移除节点，不 dispose（否则会破坏 protoCache）
    this.scene.remove(this.group);
  }
}
