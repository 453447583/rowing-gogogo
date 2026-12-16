import * as THREE from 'three';
import {
  SKY_TOWER, layerY, layerRadius, layerCount, pickupRadius, weatherForLayer,
} from '../data/skyTowerRun.js';
import { SkyTowerArena } from './SkyTowerArena.js';
import { SkyTowerScenery } from './SkyTowerScenery.js';
import { SkyTowerFootball } from './SkyTowerFootball.js';
import { SkyTowerBubbleRun } from './SkyTowerBubbleRun.js';
import { SkyTowerItemRush } from './SkyTowerItemRush.js';
import { SkyTowerBossRun } from './SkyTowerBossRun.js';
import { SkyTowerThunderRun } from './SkyTowerThunderRun.js';
import { SkyTowerDefense } from './SkyTowerDefense.js';
import { SkyTowerShrinkRun } from './SkyTowerShrinkRun.js';
import { SkyTowerDropRun } from './SkyTowerDropRun.js';
import { SkyTowerBridgeRun } from './SkyTowerBridgeRun.js';
import { SkyTowerCrownRun } from './SkyTowerCrownRun.js';
import { SkyTowerFloorArt } from './SkyTowerFloorArt.js';
import { towerPodiumAnchor } from './SkyTowerPodium.js';
import {
  setTowerPreviewCamera, THUNDER_DRUM_HIT, THUNDER_FLOOR, THUNDER_REVEAL_LEFT,
  ThunderFestival, TOWER_START_CUE, towerFloorTips,
} from './SkyTowerPresentation.js';
import { scoreTowerLayer, towerEventLayer } from './skyTowerScoring.js';
import { SkyTowerFall } from './SkyTowerFall.js';
import { BOAT_DRIVER_SEATS } from '../data/characters.js';
// 看台内壁的几何参数从这里取，保证碰撞和视觉共用同一份数字
import { arenaStandWall } from './ArenaStadium.js';
// 第 3 层道具栏图标/名称/说明直接取道具赛那张表（HUD 三条槽用的是同一份结构）
import { ITEM_DEFS } from './Items.js';
// 2026-11-28 天梯专属 BGM / 事件音（攀爬循环 + 终局 + 升降门）
import { audio } from '../audio/AudioEngine.js';
// 规则卡 / 左上规则入口用的楼层真 PNG（A 糖果琉璃方案）
import { iconSrc, SKY_TOWER_ICON } from '../ui/icons.js';

const TOWER_LAYER_ICON_KEYS = [
  SKY_TOWER_ICON.l1, SKY_TOWER_ICON.l2, SKY_TOWER_ICON.l3, SKY_TOWER_ICON.l4, SKY_TOWER_ICON.l5,
  SKY_TOWER_ICON.l6, SKY_TOWER_ICON.l7, SKY_TOWER_ICON.l8, SKY_TOWER_ICON.l9, SKY_TOWER_ICON.l10,
];
const cardEsc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// 留出入画、落位和全队定格的时间。
const GLORY_FLY_DUR = 2.4;
const GLORY_HOVER = 1.75;
const GLORY_END_TIME = GLORY_FLY_DUR + GLORY_HOVER + 0.25;

/**
 * 云端天梯关卡控制器（赛场中央高塔 · 10 层）。
 *
 * 接口对齐 BossMode/ArenaMode，Game 主循环里那串 `this.bossMode.*` 原样复用：
 *   canControl / driveBoat / driveAi / constrainBoat / update / updateCamera / hudData / handleNet
 *
 * 玩法：捡货 → 浮空上楼 → 撞人掉货+推下平台 → 顶层入账 → 回底层重新抢。
 * 每层拾取半径逐层缩小；过热只锁转向不判负。
 *
 * 2026-11-24 两次改动（用户要求）：
 *   ① 每层天空复用现有天气：第 n 层 = weatherForLayer(n, 大厅选的天气)，
 *      同一份 WEATHERS 也喂给 env（雨/雪/星空）和 water（水色），一层一张脸。
 *   ② 第一层浮在竞技场海面上（水面整体下沉到 WATER_Y）。
 *
 * 2026-11-27 用户要求：
 *   ① 取消 1 分钟收集期：开球即开启升降光柱，随时能上楼；
 *   ② 取消所有楼层的"出界坠落/淘汰"：开出平台只把船重置回本层内侧（不掉层、不落水、不扣货）。
 */

const R = SKY_TOWER;
const TWO_PI = Math.PI * 2;
// 人物层移动用：把相机的水平前方取出来（和 BossMode 的步行操控同口径）
const CAM_FWD = new THREE.Vector3();
// 人物掉落：先播 death 骨骼动作 + 自由落体，落够时间再回安全点。
// 和赛艇落水同口径（扣 10 分），但人物不需要飞 100 多米，1.35 秒足够看清。
const FOOT_FALL_TIME = 1.35;
const FOOT_FALL_GRAVITY = 26;
// 人物模式镜头：转向速率和注视点跟随都放慢，减轻晕 3D。
// 追尾距离/高度与赛艇层接近，保证看的还是角色背后的正常视角。
const FOOT_CAM = {
  dist: 10.2,
  height: 4.0,
  lookAhead: 5.0,
  yawRate: 2.0,
  posRate: 4.2,
  lookRate: 3.4,
};

function skipCinemaByUrl() {
  try {
    if (typeof location === 'undefined') return false;
    return new URLSearchParams(location.search).get('towerCinema') === '0';
  } catch { return false; }
}

export class SkyTowerMode {
  constructor(opts) {
    this.scene = opts.scene;
    this.fx = opts.fx;
    this.net = opts.net;
    this.myId = opts.myId;
    this.solo = !!opts.solo;
    this.isHost = opts.isHost !== false;
    this.opts = opts;
    this.boats = opts.boats;
    this.localBoat = opts.localBoat;
    this.camera = opts.camera;
    // 第 8 层第一人称需要画布做鼠标坐标 -> NDC + 拾取射击事件
    this.canvas = opts.canvas || null;
    this.input = opts.input;
    this.order = opts.order || [];
    // 第 8/9 层是人物小游戏：角色 rig 由 Game 统一创建（所有玩家都有）
    this.characterRigs = opts.characterRigs || new Map();
    // 练习模式直达层（0 基）；联机 start 消息没有这个字段
    this.startLayer = Number.isFinite(+opts.startLayer)
      ? Math.max(0, Math.min(layerCount() - 1, (+opts.startLayer | 0) - 1))
      : 0;
    // 组队赛制下的队伍名：HUD 右上角队伍对抗条要用
    this.teamNames = opts.teamNames || { blue: '蓝队', red: '红队' };
    // 订单里带 team 就是组队局（最多 3v3）；个人局保持原来的 3 人上限
    this.teamMode = this.order.some((e) => e.team === 'blue' || e.team === 'red');
    this.onToast = opts.onToast || (() => {});
    this.onEnd = opts.onEnd || (() => {});
    this.onCinemaEnd = opts.onCinemaEnd || null;
    this.onTowerPodium = opts.onTowerPodium || null;
    // 落水/重生后把镜头硬切回船尾（Game 传 cameraRig.snapTo）
    this.onRespawn = opts.onRespawn || null;
    // 每层天气（WEATHERS 里的对象）：第一层用大厅选的天气，往上按天气表循环
    this.baseWeatherId = opts.weather?.id || 'day';

    // 场景归本类；场地物理用 Game 创建的那一份（Game 每帧调 track.constrain 驱动边界/上楼）
    this.scenery = new SkyTowerScenery(this.scene, {
      realSky: opts.realSky,
      weather: weatherForLayer(0, this.baseWeatherId),
    });
    this.arena = opts.arena;
    if (!this.arena) throw new Error('SkyTowerMode: 缺少 arena（须由 Game 传入）');
    this.arena.opts.onFall = (boat, layer) => this.#onFall(boat, layer);
    this.arena.opts.onClimb = (boat, layer) => this.#onClimb(boat, layer);
    this.arena.opts.onLanded = (boat, layer) => this.#onLanded(boat, layer);

    // 第 1 层改成水球赛（2026-11-24 用户改玩法）：球 + 球门 + 障碍独立成模块，
    // 障碍同时塞进 arena.shoreColliders，船会和礁石/熔岩柱硬碰（Boat 的扫掠圆直接认）。
    // 其余 9 层暂时还是原来的运货玩法，等各层小游戏做好再逐层替换。
    this.football = new SkyTowerFootball(this.scene, {
      fx: this.fx,
      authority: this.isHost,
      colliders: this.arena.shoreColliders,
      // 线上 RTT 高时，客机先本地踢球再用 footBall 补报；复用同一条白名单消息
      myId: this.myId,
      netSend: (msg) => this.#netEvent(msg),
      rtt: () => Number(this.net?.rtt) || 0,
      // 组队局：蓝队固定攻 +X 门、红队攻 -X 门；个人局仍按序号奇偶分边
      teamOf: (id) => this.players.get(id)?.team || null,
      onGoal: (side, lastTouch) => this.#onFootballGoal(side, lastTouch),
      onEvent: (e) => this.#onFootballEvent(e),
    });

    // 第 2 层：泡泡送包子。货物归属与泡泡判定都归房主，客机只放视觉。
    this.deliver = new SkyTowerBubbleRun(this.scene, {
      fx: this.fx,
      colliders: this.arena.shoreColliders,
      authority: this.isHost,
      myId: this.myId,
      indexOf: (id) => this.ids.indexOf(id),
      teamOf: (id) => this.players.get(id)?.team || null,
      netSend: (msg) => this.#netEvent(msg),
      onScore: (id, pts) => this.#onDeliverScore(id, pts),
      onEvent: (e) => this.#onDeliverEvent(e),
    });

    // 中央水晶塔柱的碰撞圆（只给船用）。
    // 塔身从第 2 层地板起（SPIRE_BASE_Y），所以 bottomY 写塔基：
    // 第 1 层的球场在地板 y=0.4，会被 verticalPad 过滤掉，中圈照样干净；
    // 第 2 层往上则实打实挡船 —— 否则玩家会直接开进一根 7.6m 粗的水晶柱。
    // 注意要在 football/deliver 构造之后再 push：football 构造时会把
    // arena.shoreColliders 当成"球场平面碰撞"读一遍（它只认 2D 圆）。
    this.spireCollider = {
      x: 0, z: 0, r: R.SPIRE_R,
      bottomY: R.SPIRE_BASE_Y,
      topY: R.SPIRE_BASE_Y + R.SPIRE_H,
    };
    this.arena.shoreColliders.push(this.spireCollider);

    // 玩家状态
    this.players = new Map();
    for (const e of this.order.slice(0, this.teamMode ? 6 : 3)) {
      this.players.set(e.id, {
        id: e.id, name: e.name || e.id, ai: !!e.ai, avatar: e.avatar || '',
        team: e.team || '',
        style: e.style || null,
        score: 0, layerPts: new Map(), cargo: [], layer: 0, alive: true, falls: 0,
        energy: R.DASH_ENERGY_MAX, overheat: 0, dashTimes: [], ramCd: 0,
        respawn: 0, invuln: 0, pushCd: 0,
        // 第 8/9 层人物状态：脚离甲板高度 / 跳跃 / 短冲 / 登场标记
        footY: 0, footVy: 0, footJumpCd: 0, footDashT: 0, footDashCd: 0,
        footOn: false, footAnim: '', footStun: 0, footDetached: false,
        // 坠落演出：非空时人物正在掉下去，输入锁死，落地动画播完再回安全点
        footFalling: false, footFall: null,
      });
    }
    // 组队赛制最多 3v3（6 人）同场；个人局仍沿用原来的前 3 人
    this.ids = [...this.players.keys()];
    this.layerResults = new Map();
    this.individualStandings = new Map();
    this.teamStandings = new Map();
    this.fallPenalties = new Map();
    this.contributions = new Map();
    this.gloryIds = null;
    // BOSS 层「伤害 → 赋分」的已发放分（按累计伤害取整，零头不丢）
    this.bossAwarded = new Map();

    // 2026-11-30 出界落水演出（视觉版）：房主唯一权威，客机先本地预测再对齐房主 payload。
    // 实例放在这里是因为它需要 players / boats / ids 全部就位。
    this.fall = new SkyTowerFall({
      scene: this.scene,
      boats: this.boats,
      players: this.players,
      fx: this.fx,
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      // 竞技场看台内壁：边界 r 取自天梯 arena（88），和 Game 建看台时用同一个值
      wall: arenaStandWall(this.arena?.boundary?.r ?? 88),
      netSend: (msg) => this.#netEvent(msg),
      onToast: (m) => this.onToast(m),
      onRespawn: () => this.onRespawn?.(),
      // 入水扣分：只有房主 / solo 真的改分，客机只收 towerScore 的绝对值
      onSplash: (id, layer) => this.#onWaterSplash(id, layer),
      // 结算用：确认落水/掉层各记一次，房主与客机都按权威 Start 累计同一口径
      onFallCount: (id) => {
        const p = this.players.get(id);
        if (p) p.falls = (p.falls || 0) + 1;
      },
    });

    // 第 3 层：烫手山芋（炸弹传递；道具箱只刷辅助道具，见 SkyTowerItemRush 顶部注释）
    this.itemRush = new SkyTowerItemRush(this.scene, {
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      track: this.arena,
      fx: this.fx,
      colliders: this.arena.shoreColliders,
      // ItemManager 直接调 net.send()，所以这里包一层（solo 时 #netEvent 自己会吞掉）
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, pts, kind) => this.#onItemRushScore(id, pts, kind),
      onEvent: (e) => this.#onItemRushEvent(e),
      teamOf: (id) => this.players.get(id)?.team || null,
    });

    // 第 4 层：雷霆龙骑士 · 双船伤害竞速（复用 Boss 实体，不接管 BossMode）
    this.bossRush = new SkyTowerBossRun(this.scene, {
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      fx: this.fx,
      camera: this.camera,
      colliders: this.arena.shoreColliders,
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, dmg, kind) => this.#onBossRushScore(id, dmg, kind),
      onEvent: (e) => this.#onBossRushEvent(e),
    });

    // 第 5 层：随机落雷 · 躲雷 + 互推（被劈次数最少者胜）
    this.thunder = new SkyTowerThunderRun(this.scene, {
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      fx: this.fx,
      colliders: this.arena.shoreColliders,
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, pts, kind) => this.#onThunderScore(id, pts, kind),
      onEvent: (e) => this.#onThunderEvent(e),
      // AI 先爬上来时不该把本层的 75 秒耗光，所以这里要能区分真人与电脑
      isAi: (id) => !!this.players.get(id)?.ai,
    });

    // 第 6 层：塔防 · 杀怪竞速（复用怪物模式的小怪 + 赛艇主炮）
    this.defense = new SkyTowerDefense(this.scene, {
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      fx: this.fx,
      camera: this.camera,
      input: this.input,
      colliders: this.arena.shoreColliders,
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, pts, kind) => this.#onDefenseScore(id, pts, kind),
      onEvent: (e) => this.#onDefenseEvent(e),
      teamOf: (id) => this.players.get(id)?.team || null,
    });

    // 第 7 层：缩圈 · 累计里程竞速（跑得多者胜，掉下去扣里程再抓回圈内）
    this.shrink = new SkyTowerShrinkRun(this.scene, {
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      fx: this.fx,
      colliders: this.arena.shoreColliders,
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, pts, kind) => this.#onShrinkScore(id, pts, kind),
      onEvent: (e) => this.#onShrinkEvent(e),
      teamOf: (id) => this.players.get(id)?.team || null,
      isAi: (id) => !!this.players.get(id)?.ai,
    });

    // 第 8 层：云端射击馆（第一人称 · 固定射击台 · 天空打靶）
    this.drop = new SkyTowerDropRun(this.scene, {
      deferVisuals: true,
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      fx: this.fx,
      camera: this.camera,
      canvas: this.canvas,
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, pts, kind) => this.#onDropScore(id, pts, kind),
      onEvent: (e) => this.#onDropEvent(e),
      // 掉下去先播人物坠落动画，再由 Mode 统一复活（不再原地瞬移）
      onFootFall: (id, boat, respawn) => this.#beginFootFall(id, boat, respawn),
      teamOf: (id) => this.players.get(id)?.team || null,
      isAi: (id) => !!this.players.get(id)?.ai,
    });

    // 第 9 层：断桥环跑（人物 · 追尾视角 · GLB 浮空环道）
    this.bridge = new SkyTowerBridgeRun(this.scene, {
      deferVisuals: true,
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      fx: this.fx,
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, pts, kind) => this.#onBridgeScore(id, pts, kind),
      onEvent: (e) => this.#onBridgeEvent(e),
      onFootFall: (id, boat, respawn) => this.#beginFootFall(id, boat, respawn),
      teamOf: (id) => this.players.get(id)?.team || null,
      isAi: (id) => !!this.players.get(id)?.ai,
    });

    // 第 10 层：加冕仪式（抢皇冠 / 加冕区读条）
    this.crown = new SkyTowerCrownRun(this.scene, {
      myId: this.myId,
      isHost: this.isHost,
      solo: this.solo,
      fx: this.fx,
      net: { send: (msg) => this.#netEvent(msg) },
      onToast: (m) => this.onToast(m),
      onScore: (id, pts, kind) => this.#onCrownScore(id, pts, kind),
      onEvent: (e) => this.#onCrownEvent(e),
      sideOf: (id) => this.#sideOf(id),
      teamMode: this.teamMode,
      isAi: (id) => !!this.players.get(id)?.ai,
      invulnOf: (id) => this.players.get(id)?.invuln || 0,
      colliders: this.arena.shoreColliders,
    });

    // 阶段：intro → cinema → countdown → fight → end
    const skip = skipCinemaByUrl();
    this.phase = 'intro';
    this.intro = skip ? 0 : R.INTRO_TIME;
    this.cinema = skip ? 0 : R.CINEMA_TIME;
    this.countdown = skip ? 0 : R.COUNTDOWN;
    this.timeLeft = R.ROUND_TIME;
    this.fightTime = 0;          // fight 阶段累计时间（结算/榜单用）
    // 2026-11-27 逐层赛制：一层一局（等待全员 → 规则过场 → 60s 比赛 → 清场开门）。
    // 升降光柱按层独立，只有当前层比赛结束时才开。
    this.layerIndex = this.startLayer;
    this.floorArt = new SkyTowerFloorArt(this.scene, this.startLayer);
    this.thunderFestival = new ThunderFestival(this.scene, this.thunder);
    this.layerReceipt = null;
    this.previewBeat = false;
    this.#preloadLayers(this.startLayer);
    // 第 8/9 层进入人物模式时记录当前层（-1 = 船模式）
    this.footLayer = -1;
    // 客机：本层固定出生点是否已经摆过（防止重复广播把玩家反复瞬移）
    this.footSpawnedLayer = -1;
    this.layerPhase = 'wait';     // wait | cutscene | round | travel | done
    // 客机专用：上一份房主确认的楼层和阶段。
    this.hostLayer = null;
    this.hostLayerPhase = null;
    this.layerTimeLeft = R.LAYER_ROUND;
    this.layerWaitLeft = R.LAYER_WAIT;
    this.cutsceneLeft = 0;
    this.layerNetT = 0;           // 主机层状态广播节流
    this.upliftOpen = false;      // HUD 口径：当前层的升降门是否已开
    this.arena.setUpliftOpen(false);
    this.scenery.setUpliftOpen(false);
    this.endTimer = 0;
    this.hitStop = 0;
    this.shakeScale = 1;
    this.finished = false;
    this.winner = null;
    this.lastLayerShown = 0;
    this.footNet = 0;             // 球位姿广播的节流计时（15Hz）
    this._cardTimer = null;
    // 终局荣耀光球演出：金球从神像双手飞向总分冠军；期间冻结船只，演完才弹结算
    this.gloryFlights = [];
    this.gloryCutT = 0;
    this.gloryCutStarted = false;

    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.#buildCinemaPath();
    this.introEl = this.intro > 0 ? this.#makeIntroOverlay() : null;

    // 货物
    this.cargos = [];
    this.cargoSeq = 0;
    this.cargoGroup = new THREE.Group();
    this.cargoGroup.name = 'sky-tower-cargo';
    this.scene.add(this.cargoGroup);
    this.#spawnAllCargo();
    this.cargoOnBoat = new Map();
    this.depositGroup = this.#buildDeposit();

    // 冲刺键：K（Input 没有现成通道，直接挂 keydown，dispose 摘除）
    // 第 3 层还要用 1/2/3 放道具：天梯里 W 是油门，不能照搬道具赛的 Q/W/E
    // （Input.itemMode 一开，W 就被道具槽吞掉，油门直接没了）。
    this.dashQueued = false;
    this.attackQueued = false;
    this.itemQueued = -1;
    this._onKeyDown = (e) => {
      if (e.repeat) return;
      if (e.code === 'KeyK' || e.key === 'k' || e.key === 'K') {
        this.dashQueued = true;
        return;
      }
      if (e.code === 'KeyJ' || e.key === 'j' || e.key === 'J') {
        this.attackQueued = true;
        return;
      }
      const slot = { Digit1: 0, Digit2: 1, Digit3: 2, Numpad1: 0, Numpad2: 1, Numpad3: 2 }[e.code];
      if (slot != null) this.itemQueued = slot;
    };
    if (typeof window !== 'undefined') window.addEventListener('keydown', this._onKeyDown);

    // AI
    this.aiState = new Map();
    for (const id of this.ids) {
      const p = this.players.get(id);
      if (p?.ai) this.aiState.set(id, { think: 0, dashAt: 2 + Math.random() * 2 });
    }

    // 出生：第 1 层按水球赛开球站位（各自半场、面向对方球门）
    // 注意要遍历 boats 而不是 ids：ids 只取前 3/6 人，多出来的真人艇同样需要
    // skyLayer 作为「天梯艇」标记，否则它上楼后快照 y 会被 Boat 当成普通高度丢掉。
    let spawnIndex = 0;
    const startL = this.startLayer;
    for (const [id, boat] of this.boats) {
      if (!boat) continue;
      const s = startL === 0
        ? this.#spawnTransform(id, spawnIndex++)
        : this.#startLayerSpawn(spawnIndex++, startL);
      boat.pos.set(s.x, layerY(startL) + 0.4, s.z);
      boat.heading = s.heading;
      boat.vel.set(0, 0, 0);
      boat.skyLayer = startL;
      boat.diveTargetY = layerY(startL) + 0.4;
      boat.waveJumpEnabled = false;
      boat.waveLaunchEnabled = false;
      const p = this.players.get(id);
      if (p) p.layer = startL;
    }

    this.hud = {};
    this.#syncHud();
    // 起始层天气立刻生效（练习模式可能直接从第 8/9 层开局）
    if (startL === R.CROWN.LAYER) this.#hideTopLayerSpire();
    this.#applyLayerWeather(startL);
  }

  /**
   * 第 10 层收起中央塔身：视觉 + 碰撞一起撤，别只藏模型留个空气墙。
   *
   * 触发时机要早于规则过场：只要有船开始爬向第 10 层就收。以前塔身只在
   * #applyLayerWeather(9)（进过场那一刻）才藏，玩家刚落地那几秒塔柱还杵在
   * 辉夜神像正前方；而碰撞体更是整局都留着，第 10 层穿过塔心会被弹开。
   */
  #hideTopLayerSpire() {
    this.scenery?.setSpireHidden?.(true);
    if (!this.spireCollider) return;
    // Boat 的 inHeightBand 按 bottomY/topY 过滤：截断在第 10 层甲板下方，
    // 低层照旧挡船，第 10 层塔心可以自由穿过。天梯单向往上，本局不再恢复。
    this.spireCollider.topY = layerY(R.CROWN.LAYER) - 1;
  }

  /**
   * 切到第 layer 层的天气：天空/灯光由 scenery 自己换，雨雪与水色交给 Game
   * （通过 onLayerWeather 回调调用 env.setWeather / water.setWeather）。
   * @returns {object} 这一层用的 WEATHERS 预设
   */
  #applyLayerWeather(layer) {
    const w = weatherForLayer(layer, this.baseWeatherId);
    this.scenery.setWeather(w, layer);
    this.opts.onLayerWeather?.(w, layer);
    this.lastLayerShown = layer;
    if (layer === R.CROWN.LAYER) this.#hideTopLayerSpire();
    return w;
  }

  // ---------------------------------------------------------------- 场景搭建

  #buildCinemaPath() {
    // 从云海下方仰视 → 绕塔螺旋上升 → 顶层俯瞰 → 落到本地船尾
    const pts = [];
    // 起点在赛场内部（看台外侧会把画面挡成一堵灰墙），从边界内侧仰视整座高塔。
    pts.push(new THREE.Vector3(0, 30, 88));
    for (let i = 0; i <= 7; i++) {
      const t = i / 7;
      const a = t * Math.PI * 1.55 + Math.PI / 2;
      const y = 30 + t * (R.SPIRE_H * 0.76);
      // 始终在平台半径外绕塔，否则会从下往上看到一层层平台的底面
      const rad = 88 - t * 6;
      pts.push(new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad));
    }
    const me = this.localBoat;
    if (me) {
      const fx = Math.sin(me.heading), fz = Math.cos(me.heading);
      pts.push(new THREE.Vector3(me.pos.x - fx * 12, me.pos.y + 6.5, me.pos.z - fz * 12));
    } else {
      pts.push(new THREE.Vector3(0, 10, 52));
    }
    this.cinemaCurve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
  }

  #buildDeposit() {
    const g = new THREE.Group();
    const y = layerY(layerCount() - 1);
    g.position.set(0, y + 0.5, 0);
    // 顶层中央入账口：金色发光圆盘（不再加旋转光环，光环太抢眼）
    const disk = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 3.2, 0.16, 40),
      new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0.55 }),
    );
    g.add(disk);
    this.scene.add(g);
    return g;
  }

  /** 按层配置刷货。货物 mesh 放在 cargoGroup，位置/层记录在 this.cargos */
  #spawnAllCargo() {
    for (let layer = 0; layer < R.LAYER_SPAWN.length; layer++) {
      // 第 1 层水球赛、第 2 层送包子、第 3 层道具箱、第 4 层打 BOSS、
      // 第 5 层躲雷、第 6 层塔防、第 7 层缩圈、第 8/9 层人物小游戏：这些层都有自己的主角，运货那套货物一律不刷
      if (layer === R.FOOTBALL.LAYER || layer === R.DELIVER.LAYER
        || layer === R.ITEMRUSH.LAYER || layer === R.BOSSRUSH.LAYER
        || layer === R.THUNDER.LAYER || layer === R.DEFENSE.LAYER
        || layer === R.SHRINK.LAYER || layer === R.DROP.LAYER
        || layer === R.BRIDGE.LAYER || layer === R.CROWN.LAYER) continue;
      const cfg = R.LAYER_SPAWN[layer];
      R.CARGO_TYPES.forEach((type, ti) => {
        for (let k = 0; k < (cfg.counts[ti] || 0); k++) this.#spawnOneCargo(type, layer);
      });
    }
  }

  #spawnOneCargo(type, layer) {
    const rad = layerRadius(layer) * (0.35 + Math.random() * 0.52);
    const a = Math.random() * TWO_PI;
    const mesh = SkyTowerArena.makeCargoMesh(type);
    const pos = new THREE.Vector3(Math.cos(a) * rad, layerY(layer) + 1.15, Math.sin(a) * rad);
    mesh.position.copy(pos);
    this.cargoGroup.add(mesh);
    this.cargos.push({
      id: ++this.cargoSeq, type, typeId: type.id, layer, mesh,
      respawnAt: 0, phase: Math.random() * TWO_PI,
    });
  }

  // ---------------------------------------------------------------- 开场动画

  #makeIntroOverlay() {
    try {
      const el = document.createElement('div');
      el.id = 'tower-intro';
      const title = '云端天梯';
      const chars = [...title].map((ch, i) =>
        `<span style="animation-delay:${Math.round(i * 45)}ms">${ch === ' ' ? '&nbsp;' : ch}</span>`).join('');
      el.innerHTML = [
        '<div class="ti-veil"></div>',
        '<div class="ti-card">',
        `<div class="ti-title">${chars}</div>`,
        '<div class="ti-rule"></div>',
        '</div>',
        '<div class="ti-count"></div>',
      ].join('');
      document.body.appendChild(el);
      document.body.classList.add('intro-on');
      return el;
    } catch { return null; }
  }

  #tickIntroCount(sec) {
    const el = this.introEl;
    if (!el) return;
    el.classList.add('ti-counting');
    const c = el.querySelector('.ti-count');
    if (!c) return;
    const n = String(Math.max(1, Math.ceil(sec)));
    if (c.dataset.n === n) return;
    c.dataset.n = n;
    c.textContent = n;
    c.classList.remove('pop');
    void c.offsetWidth;
    c.classList.add('pop');
  }

  #endIntro() {
    const el = this.introEl;
    this.introEl = null;
    document.body.classList.remove('intro-on');
    if (!el) return;
    el.classList.add('ti-done');
    setTimeout(() => el.remove(), 600);
  }

  // ---------------------------------------------------------------- 逐层规则卡

  /** A 糖果琉璃规则卡：review=true 是玩家点「?」重看，可左右切层 */
  #showLayerCard(layer, review = false) {
    try {
      if (!review) this._cardPreviewLayer = layer;
      const shown = Number.isInteger(this._cardPreviewLayer) ? this._cardPreviewLayer : layer;
      const info = R.LAYER_INFO[shown] || { name: `第 ${shown + 1} 层`, rule: '' };
      let el = document.getElementById('tower-layer-card');
      if (!el) {
        el = document.createElement('div');
        el.id = 'tower-layer-card';
        el.className = 'tower-layer-card';
        document.body.appendChild(el);
      }
      const art = iconSrc(TOWER_LAYER_ICON_KEYS[shown] || SKY_TOWER_ICON.mode);
      const parts = String(info.rule || '').split(/\s*[·•]\s*/).filter(Boolean);
      const name = String(info.name || '');
      const long = [...name].length >= 5;
      // 规则两格并排各只有 ~230 单位宽：第 3/5 层这种长句会直接顶出卡片
      // （"棋盘落雷"就是这样溢出的）。超过 9 个字就改成整行竖排，并允许换行。
      const ruleStacked = parts.length !== 2 || parts.some((t) => [...t].length > 9);
      const starPos = [
        'left:calc(16 * var(--ru));top:calc(16 * var(--ru))',
        'right:calc(16 * var(--ru));top:calc(16 * var(--ru))',
        'left:calc(16 * var(--ru));bottom:calc(16 * var(--ru))',
        'right:calc(16 * var(--ru));bottom:calc(16 * var(--ru))',
      ];
      const stars = ['#FFD25A', '#FF8A3D', '#E8D9FF', '#FFD25A']
        .map((c, i) => `<span class="star" style="${starPos[i]};color:${c}">✦</span>`).join('');
      const segs = Array.from({ length: 7 }, (_, i) => `<i class="c${i} on"></i>`).join('');
      el.classList.toggle('review', !!review);
      el.dataset.layer = String(shown);
      el.innerHTML = [
        '<div class="tlc-veil"></div>',
        '<div class="candy"><div class="candy-in">',
        stars,
        `<div class="badge"><i></i><span>第 ${shown + 1} / ${layerCount()} 层</span><i></i></div>`,
        `<h1 class="title${long ? ' long' : ''}">${cardEsc(name)}</h1>`,
        `<div class="rules${ruleStacked ? ' stacked' : ''}">`,
        ...parts.map((rule, index) => `<div class="rcell"><span class="ic">${index === 0 && art ? `<img src="${art}" alt="">` : '<span aria-hidden="true">◆</span>'}</span><span class="tx">${cardEsc(rule)}</span></div>`),
        '</div>',
        `<div class="timer"><b>${R.LAYER_ROUND}</b></div>`,
        `<div class="segs">${segs}</div>`,
        `<button class="cta" type="button">${review ? '返回本层' : this.isHost || this.solo ? '开始挑战' : '收起规则'}</button>`,
        '<div class="nav-hint">← → 切换楼层 · R 重看规则</div>',
        '</div></div>',
        '<button class="nav-btn l" type="button" aria-label="上一层">‹</button>',
        '<button class="nav-btn r" type="button" aria-label="下一层">›</button>',
      ].join('');

      el.querySelector('.cta')?.addEventListener('click', () => {
        if (review) {
          this._cardPreviewLayer = null;
          this.#hideLayerCard();
          return;
        }
        this.#hideLayerCard();
        // 点「开始挑战」= 提前跳过规则过场，直接进入本层比赛
        if ((this.isHost || this.solo) && this.layerPhase === 'cutscene') this.#startRound(this.layerIndex);
      });
      const step = (dir) => {
        if (!review) return;
        const next = Math.max(0, Math.min(layerCount() - 1, shown + dir));
        if (next !== shown) {
          this._cardPreviewLayer = next;
          this.#showLayerCard(next, true);
        }
      };
      el.querySelector('.nav-btn.l')?.addEventListener('click', () => step(-1));
      el.querySelector('.nav-btn.r')?.addEventListener('click', () => step(1));
      if (!review) {
        try { audio.play('tower_uplift_open', { gap: 300 }); } catch { /* 音频未解锁 */ }
      }

      el.classList.remove('show');
      void el.offsetWidth;
      el.classList.add('show');
      if (this._cardTimer) clearTimeout(this._cardTimer);
      this._cardTimer = review ? setTimeout(() => this.#hideLayerCard(), 5000) : null;
      this.#showLayerBanner(layer);
    } catch { /* 无 DOM 环境（探针）忽略 */ }
  }

  #hideLayerCard() {
    try {
      if (this._cardTimer) clearTimeout(this._cardTimer);
      this._cardTimer = null;
      const el = document.getElementById('tower-layer-card');
      if (el) el.classList.remove('show');
      this._cardPreviewLayer = null;
    } catch { /* ignore */ }
  }

  /** 常驻左上规则入口：LEVEL + 层名 + 楼层 PNG + 橙色问号徽章 */
  #showLayerBanner(layer) {
    try {
      let el = document.getElementById('tower-rule-btn');
      if (!el) {
        el = document.createElement('button');
        el.id = 'tower-rule-btn';
        el.type = 'button';
        el.className = 'tower-rule-btn';
        el.title = '查看本层规则';
        el.addEventListener('click', () => this.#showLayerCard(this.layerIndex, true));
        document.body.appendChild(el);
      }
      const info = R.LAYER_INFO[layer] || {};
      const art = iconSrc(TOWER_LAYER_ICON_KEYS[layer] || SKY_TOWER_ICON.mode);
      el.innerHTML = [
        `<span class="chip-ic">${art ? `<img src="${art}" alt="">` : ''}</span>`,
        `<span class="chip-tx"><em>LEVEL ${String(layer + 1).padStart(2, '0')}</em><b>${cardEsc(info.name || '')}</b></span>`,
        '<span class="chip-q"><span>?</span></span>',
      ].join('');
      el.classList.remove('hidden');
    } catch { /* ignore */ }
  }

  #hideLayerBanner() {
    try {
      const el = document.getElementById('tower-rule-btn');
      if (el) el.classList.add('hidden');
    } catch { /* ignore */ }
  }

  // ---------------------------------------------------------------- 接口：对齐 BossMode

  canControl() {
    // 规则过场期间镜头在环绕本层，暂时交给自动镜头；其余 fight 阶段正常操作。
    // 终局金球演出（gloryCutT>0）是过场：锁输入，船一律不许动。
    return this.phase === 'fight' && this.layerPhase !== 'cutscene'
      && (this.isHost || this.solo || this.layerPhase !== 'wait')
      && !this.finished && this.gloryCutT <= 0;
  }

  /** 冲刺改写输入；同时每帧把船钉在当前平台高度（浮空物理的关键） */
  driveBoat(dt, rawInput) {
    if (!this.localBoat) return rawInput;
    const p = this.players.get(this.myId);
    // 第 8/9 层：人物模式接管移动（WASD + Space 跳 + J 挥击 + K 短冲）
    if (p && this.#isFootLayer(p.layer) && this.layerPhase === 'round' && this.phase === 'fight') {
      return this.#footLocalInput(p, this.localBoat, rawInput, dt);
    }
    this.#driveOne(this.localBoat, this.myId, dt, rawInput);
    return rawInput;
  }

  // ---------------------------------------------------------------- 第 8/9 层：人物模式

  #isFootLayer(layer) {
    return layer === R.DROP.LAYER || layer === R.BRIDGE.LAYER;
  }

  #footCfg(layer) {
    return layer === R.BRIDGE.LAYER ? R.BRIDGE : R.DROP;
  }

  #footLayerDeck(layer) {
    return layerY(layer) + 0.30;
  }

  /**
   * 起跳条件：只有「双脚确实站在甲板上」才允许起跳。
   * 脚掌一旦离开甲板（缺口 / 伸缩板收起 / 被风车推出跑道），哪怕脚底还停在
   * 板面高度、还没沉下去，空格也必须立即失效 —— 这就是 Unity `isGrounded`、
   * Godot `is_on_floor()` 的通行口径。否则在坠落状态下起跳，角色会从板下
   * 顶回板面、穿过甲板模型再掉下去（第 9 层断桥穿模 bug）。
   */
  #footCanJump(p, boat) {
    if (!boat || p.footAirborne) return false;
    if (p.footY < -0.02 || p.footY > 0.02) return false;
    if (p.footVy > 0.01) return false;
    if (p.layer === R.BRIDGE.LAYER && this.bridge) {
      return this.bridge.isSupported(boat.pos.x, boat.pos.z);
    }
    return true;
  }

  /** 本地人物输入：和赛艇层一样用「相机屏幕方向」操控，镜头保持普通追尾视角 */
  #footLocalInput(p, boat, rawInput, dt) {
    // 正在坠落：操控锁死，人物由 #updateFootFall 单独推进
    if (p.footFalling) return { throttle: 0, steer: 0, drift: false, nitro: false, worldMag: 0 };
    const C = this.#footCfg(p.layer);
    boat.diveTargetY = layerY(p.layer) + 0.4;
    boat.speedMul = 1;

    // 第 8 层：固定射击台，不移动 / 不跳 / 不冲刺。
    // 鼠标瞄准与射击由 DropRun 自己监听画布；这里只保留 J 作为备用射击键。
    if (p.layer === R.DROP.LAYER) {
      this.dashQueued = false;
      if (this.attackQueued) {
        this.attackQueued = false;
        if ((p.footStun || 0) <= 0) this.drop?.fire(this.myId);
      }
      return { throttle: 0, steer: 0, drift: false, nitro: false, worldMag: 0 };
    }

    const keys = this.input?.keys;
    const stunned = (p.footStun || 0) > 0;
    let throttle = stunned ? 0 : (rawInput?.throttle || 0);
    let steer = stunned ? 0 : (rawInput?.steer || 0);
    if (!this.canControl()) { throttle = 0; steer = 0; }

    // 跳跃
    if (!stunned && keys?.has?.(' ') && p.footJumpCd <= 0 && this.#footCanJump(p, boat)) {
      p.footVy = C.JUMP_VY;
      p.footJumpCd = 0.55;
      this.#playFootAction(p.id, 'jump');
      this.fx?.play?.('jump', boat.pos.x, boat.pos.y, boat.pos.z, 0.8);
    }
    // K 短冲
    if (this.dashQueued) {
      this.dashQueued = false;
      if (!stunned && p.footDashCd <= 0) {
        p.footDashT = C.DASH_TIME;
        p.footDashCd = C.DASH_CD;
        this.fx?.play?.('nitro', boat.pos.x, boat.pos.y + 0.6, boat.pos.z, 0.9);
      }
    }
    // J：第 9 层没有可挥的东西，直接消耗掉，避免切层后残留
    if (this.attackQueued) this.attackQueued = false;

    // 屏幕上方 = 相机水平前方 f；屏幕左 = (fz, -fx)。
    // Input 的 steer：A/← 为 +1（左），D/→ 为 -1（右）。
    let fx = 0;
    let fz = 1;
    if (this.camera) {
      this.camera.getWorldDirection(CAM_FWD);
      CAM_FWD.y = 0;
      const cl = Math.hypot(CAM_FWD.x, CAM_FWD.z);
      if (cl > 1e-4) {
        fx = CAM_FWD.x / cl;
        fz = CAM_FWD.z / cl;
      }
    } else if (boat) {
      // 相机没就绪时退化到角色朝向，避免开局按 W 不动
      fx = Math.sin(boat.heading);
      fz = Math.cos(boat.heading);
    }
    const mx = fx * throttle + fz * steer;
    const mz = fz * throttle - fx * steer;
    const len = Math.hypot(mx, mz);
    if (len < 0.01) return { throttle: 0, steer: 0, drift: false, nitro: false, worldMag: 0 };
    const wx = mx / len;
    const wz = mz / len;
    const maxSpd = boat.def?.maxSpeed || 34;
    const dash = p.footDashT > 0 ? C.DASH_MUL : 1;
    return {
      throttle: 0, steer: 0, drift: false, nitro: false,
      worldX: wx, worldZ: wz,
      worldMag: Math.min(1, (C.FOOT_SPEED * dash) / Math.max(1, maxSpd)),
    };
  }

  #footAiInput(id, boat) {
    const p = this.players.get(id);
    if (!p || !boat) return { throttle: 0, steer: 0, drift: false, nitro: false };
    if (p.footFalling) return { throttle: 0, steer: 0, drift: false, nitro: false };
    const C = this.#footCfg(p.layer);
    boat.diveTargetY = layerY(p.layer) + 0.4;
    // 第 8 层：AI 站桩，开枪由 DropRun 在房主侧统一模拟
    if (p.layer === R.DROP.LAYER) {
      return { throttle: 0, steer: 0, drift: false, nitro: false };
    }
    let target = null;
    if (p.layer === R.BRIDGE.LAYER) {
      target = this.bridge?.aiTarget(boat, id) || null;
      // AI 也会跳缺口：隔一会儿起跳，空中可以跨过 1 米多的缺口；
      // 和玩家同口径——只有站在甲板上才允许起跳，坠落后不会再从空中弹起来。
      if (p.footJumpCd <= 0 && this.#footCanJump(p, boat) && Math.random() < 0.02) {
        p.footVy = C.JUMP_VY;
        p.footJumpCd = 0.6;
        this.#playFootAction(id, 'jump');
      }
    }
    if (!target) return { throttle: 0, steer: 0, drift: false, nitro: false };
    const dx = target.x - boat.pos.x;
    const dz = target.z - boat.pos.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) return { throttle: 0, steer: 0, drift: false, nitro: false };
    const maxSpd = boat.def?.maxSpeed || 34;
    return {
      throttle: 0, steer: 0, drift: false, nitro: false,
      worldX: dx / len, worldZ: dz / len,
      worldMag: Math.min(1, C.FOOT_SPEED / Math.max(1, maxSpd)),
    };
  }

  /**
   * 统一设置「当前人物层」，负责进入 / 离开人物模式。
   *
   * 房主在 `#beginLayer` 调用；客机必须在 `#applyLayerState` 也调用一次 ——
   * 2026-12-08 用户实测：加入房间的一方第 8/9 层始终留在赛艇视角，
   * 看不到第一人称射击台，也看不到断桥，就是因为客机从未设置 footLayer。
   */
  #setFootLayer(layer) {
    const want = this.#isFootLayer(layer) ? layer : -1;
    if (this.footLayer === want) return;
    if (this.footLayer >= 0) {
      for (const id of this.players.keys()) this.#exitFootFor(id);
      this.attackQueued = false;
      if (this.camera) this.camera.up.set(0, 1, 0);
    }
    if (want < 0) this.footSpawnedLayer = -1;
    this.footLayer = want;
  }

  /** 进入人物模式：摘角色、藏赛艇 */
  #enterFootFor(id, layer) {
    const p = this.players.get(id);
    const boat = this.boats.get(id);
    if (!p || !boat || p.footOn) return;
    p.footOn = true;
    p.footY = 0;
    p.footVy = 0;
    p.footJumpCd = 0;
    p.footDashT = 0;
    p.footDashCd = 0;
    p.footStun = 0;
    p.footDetached = false;
    p.footFalling = false;
    p.footFall = null;
    p.footAirborne = false;
    // 人物层镜头更慢：CameraRig 读到这个标记会降低转向速率
    boat.camFoot = true;
    boat.speedMul = 1;
    // 角色模型可能比开局晚到（练习模式直达第 8 层时尤其明显）：
    // 先保持赛艇可见，等 rig.loaded 后再摘人藏船，避免出现"看不见的人"。
    this.#attachFootRig(id, layer);
  }

  /** 角色模型就绪后摘下来放到甲板；未就绪时下一帧继续尝试 */
  #attachFootRig(id, layer) {
    const p = this.players.get(id);
    const boat = this.boats.get(id);
    const rig = this.characterRigs.get(id);
    if (!p?.footOn || !boat || p.footDetached || !rig?.loaded) return;
    p.footDetached = true;
    rig.basePose = 'standStill';
    rig.detachToWorld(boat.pos.x, this.#footLayerDeck(layer), boat.pos.z, boat.heading, 2.1);
    rig.setSpeed(1);
    rig.play('standStill', { fade: 0.1 });
    // 第 8 层是第一人称：本地玩家隐藏自己的角色，远端玩家照常显示
    if (rig.root) rig.root.visible = !(layer === R.DROP.LAYER && id === this.myId);
    boat.setVisible?.(false);
  }

  /** 退出人物模式：赛艇复原、角色回驾驶座 */
  #exitFootFor(id) {
    const p = this.players.get(id);
    const boat = this.boats.get(id);
    if (!p?.footOn || !boat) return;
    p.footOn = false;
    p.footY = 0;
    p.footVy = 0;
    p.footStun = 0;
    p.footDetached = false;
    p.footFalling = false;
    p.footFall = null;
    p.footAirborne = false;
    boat.camFoot = false;
    boat.setVisible?.(true);
    const rig = this.characterRigs.get(id);
    if (rig?.loaded) {
      // 坠落途中被强制换层：把翻滚姿态清掉，否则回驾驶座会歪着
      if (rig.root) {
        rig.root.rotation.x = 0;
        rig.root.rotation.z = 0;
        rig.root.visible = true;
      }
      if (this.camera) this.camera.up.set(0, 1, 0);
      const seat = BOAT_DRIVER_SEATS[boat.def?.id];
      boat.onModelReady?.((root) => rig.attachTo(root, seat));
      rig.basePose = 'sit';
      rig.setSpeed(1);
      rig.play('sit', { fade: 0.2 });
    }
  }

  /** 每帧推进人物高度 / 动画 / 塔柱推离；进入/退出也在这里兜底 */
  #updateFoot(dt) {
    if (this.footLayer < 0) {
      // 不在人物层：清掉 J 的排队，避免下次进第 8 层时凭空挥一刀
      this.attackQueued = false;
      return;
    }
    const layer = this.footLayer;
    const C = this.#footCfg(layer);
    for (const [id, p] of this.players) {
      if (p.layer !== layer) { if (p.footOn) this.#exitFootFor(id); continue; }
      if (!p.footOn) this.#enterFootFor(id, layer);
      else if (!p.footDetached) this.#attachFootRig(id, layer);
      const boat = this.boats.get(id);
      if (!boat) continue;
      // 坠落中：输入已锁，单独推进自由落体 + 骨骼动作，播完再复活
      if (p.footFall) { this.#updateFootFall(dt, id, p); continue; }
      p.footJumpCd = Math.max(0, p.footJumpCd - dt);
      p.footDashCd = Math.max(0, p.footDashCd - dt);
      p.footDashT = Math.max(0, p.footDashT - dt);
      p.footStun = Math.max(0, p.footStun - dt);
      // 第 9 层 Kill-plane：脚下没有支撑就真的往下掉，
      // 掉到甲板以下 KILL_DEPTH 才触发坠落/复活；空中不按角度瞬判。
      // 只对本地玩家 / 房主 AI 生效，远端玩家由他们自己的客户端判定。
      const canDrop = !!this.bridge && layer === R.BRIDGE.LAYER
        && (id === this.myId || (this.isHost && p.ai));
      const supported = !this.bridge || layer !== R.BRIDGE.LAYER
        || this.bridge.isSupported(boat.pos.x, boat.pos.z);
      // 掉落判定口径（对齐 Unity/Godot/UE 角色控制器的通行做法）：
      //   每帧只问「当前脚掌下方有没有甲板」——有就站住/落地，没有就真下坠，
      //   掉到 KILL_DEPTH 才触发坠落演出。不看历史位置、不看累计离板时间。
      //   跳跃滞空（footY>0）是正常物理，不是「离开甲板」：跳过缝隙后落到板上
      //   必须照常站住。上一版把任何一帧 !supported 都永久锁死，才导致一跳就掉。
      if (canDrop && !supported && p.footY <= 0) p.footAirborne = true;
      // 重力每帧都施加：跳跃上升、滞空、坠落都靠它，落地由下面的 snap 收住。
      p.footVy -= C.GRAVITY * dt;
      p.footY += p.footVy * dt;
      // 落地：脚下有甲板 + 正在下落 + 脚底不高于板面 + 没被「无支撑下坠」锁住。
      // 不设 snap 深度阈值：只要板还在脚下就该站住（Godot floor_snap 的语义），
      // 高速落地一帧穿透多深都能接住，不会误判成掉下去。
      if (!p.footAirborne && supported && p.footVy <= 0 && p.footY <= 0) {
        p.footY = 0;
        p.footVy = 0;
      }
      if (canDrop && p.footY < -R.BRIDGE.KILL_DEPTH) {
        this.bridge.noteFall(id, boat, true);
        continue;
      }
      boat.diveTargetY = layerY(layer) + 0.4;
      // 中央水晶塔柱 + 第 9 层 GLB 旗门立柱：人物也一样不能穿进去
      const d = Math.hypot(boat.pos.x, boat.pos.z);
      const minR = R.SPIRE_R + 0.6;
      if (d > 0.001 && d < minR && (id === this.myId || (this.isHost && p.ai))) {
        boat.pos.x = (boat.pos.x / d) * minR;
        boat.pos.z = (boat.pos.z / d) * minR;
      }
      if (this.bridge && layer === R.BRIDGE.LAYER
        && (id === this.myId || (this.isHost && p.ai))) {
        this.bridge.resolveFootCollision(boat);
      }
      const rig = this.characterRigs.get(id);
      if (!rig?.loaded || !p.footDetached) continue;
      rig.follow(boat.pos.x, this.#footLayerDeck(layer) + p.footY, boat.pos.z, boat.heading);
      if (rig.onceAction) continue;
      const spd = Math.hypot(boat.vel.x, boat.vel.y);
      const pose = spd > C.FOOT_SPEED * 0.62 ? 'run' : spd > 0.7 ? 'walk' : 'standStill';
      if (rig.basePose !== pose) rig.basePose = pose;
      rig.setSpeed(Math.min(1.7, Math.max(0.6, spd / 4.2)));
      if (rig.currentKey !== pose) rig.play(pose, { fade: 0.12 });
    }
  }

  #playFootAction(id, key) {
    const rig = this.characterRigs.get(id);
    if (!rig?.loaded) return;
    try { rig.play(key, { once: true, fade: 0.08 }); } catch { /* 动画缺失不影响玩法 */ }
  }

  /**
   * 人物掉出平台/跑道：和赛艇落水同口径，先播坠落演出再复活。
   * 扣分仍由第 8/9 层模块在房主侧结算，这里只负责「骨骼动作 + 物理 + 回场」。
   * respawn 由模块给：第 8 层回中心安全圈，第 9 层回上一个检查点。
   */
  #beginFootFall(id, boat, respawn) {
    const p = this.players.get(id);
    if (!p || p.footFall) return;
    const layer = p.layer | 0;
    // 只有当前正在跑的人物层才播坠落，防止旧层事件在换层后触发
    if (!this.#isFootLayer(layer) || this.footLayer !== layer) return;
    const b = boat || this.boats.get(id);
    const deck = this.#footLayerDeck(layer);
    const x = b ? b.pos.x : 0;
    const z = b ? b.pos.z : 0;
    p.footFalling = true;
    p.footFall = {
      t: 0,
      layer,
      x, z,
      // Kill-plane 真坠落时脚底已经在甲板下，继续从当前高度往下演，不要瞬移回台面
      y: deck + (p.footY || 0),
      // 沿出界瞬间的水平速度继续飞一段，再自由落体
      vx: b ? b.vel.x : 0,
      vz: b ? b.vel.y : 0,
      vy: p.footVy < 0 ? Math.max(-6, p.footVy) : 1.6,
      spin: Math.random() < 0.5 ? -1 : 1,
      heading: b ? b.heading : 0,
      respawn: respawn || { x: 0, z: 0, heading: 0 },
    };
    p.footY = 0;
    p.footVy = 0;
    p.footOffT = 0;
    p.footAirborne = false;
    if (b) {
      b.vel.set(0, 0);
      b.vy = 0;
      b.speed = 0;
      // 船体留在台边当"坠落原点"，镜头不会跟着人物一起栽下去；
      // 人物 rig 单独往台外掉，1.35 秒后再把船瞬移回安全点。
      b.diveTargetY = layerY(layer) + 0.4;
    }
    const rig = this.characterRigs.get(id);
    if (rig?.loaded) {
      if (rig.root) { rig.root.rotation.x = 0; rig.root.rotation.z = 0; }
      // 第 8 层第一人称：本地角色平时隐藏，只有坠落演出时临时显示
      if (rig.root && layer === R.DROP.LAYER && id === this.myId) rig.root.visible = true;
      // 现有动作里 death 最像「失去平衡摔下去」；缺这个槽时 CharacterRig 会退到 hit。
      rig.basePose = 'death';
      try { rig.play('death', { once: true, hold: true, fade: 0.1 }); } catch { /* 缺动作不影响 */ }
    }
    this.fx?.play?.('hit', x, this.#footLayerDeck(layer) + 1.0, z, 0.9);
  }

  #updateFootFall(dt, id, p) {
    const f = p.footFall;
    if (!f) return;
    f.t += dt;
    // 空气阻力很小：保留一点出界惯性，但不会飞几十米
    f.vx *= Math.exp(-0.9 * dt);
    f.vz *= Math.exp(-0.9 * dt);
    f.vy -= FOOT_FALL_GRAVITY * dt;
    f.x += f.vx * dt;
    f.z += f.vz * dt;
    f.y += f.vy * dt;
    const rig = this.characterRigs.get(id);
    if (rig?.loaded) {
      rig.follow(f.x, f.y, f.z, f.heading);
      // 翻滚：绕角色横轴前倾 + 一点侧倾，和自由落体重力方向一起读起来更自然
      if (rig.root) {
        rig.root.rotation.x = -Math.min(1.15, f.t * 2.1);
        rig.root.rotation.z = f.spin * Math.min(0.75, f.t * 1.5);
      }
    }
    if (f.t >= FOOT_FALL_TIME) this.#finishFootFall(id, p);
  }

  #finishFootFall(id, p) {
    const f = p.footFall;
    if (!f) return;
    const C = this.#footCfg(f.layer);
    const b = this.boats.get(id);
    const spawn = f.respawn || { x: 0, z: 0, heading: 0 };
    const y = layerY(f.layer) + 0.4;
    if (b) {
      b.pos.set(spawn.x, y, spawn.z);
      b.prevPos.copy(b.pos);
      b.vel.set(0, 0);
      b.vy = 0;
      b.speed = 0;
      // 坠落前被风车扇飞留下的硬直/角速度必须清掉，否则复活后会「被什么碰了一下」
      // 一样继续往跑道外滑（用户 2026-12-06 反馈的复活 bug）。
      b.stunTimer = 0;
      b.angVel = 0;
      b.heading = Number.isFinite(spawn.heading) ? spawn.heading : 0;
      b.airborne = false;
      b.diveTargetY = y;
    }
    p.footFall = null;
    p.footFalling = false;
    p.footY = 0;
    p.footVy = 0;
    p.footAirborne = false;
    // 第 9 层复活只做短暂顿挫；旧的 2.5 秒操作锁会让人以为「人物动不了」
    p.footStun = Math.max(p.footStun || 0, C.RESPAWN_STUN ?? C.RESPAWN_LOCK);
    p.invuln = Math.max(p.invuln || 0, 1.2);
    const rig = this.characterRigs.get(id);
    if (rig?.loaded) {
      if (rig.root) { rig.root.rotation.x = 0; rig.root.rotation.z = 0; }
      rig.basePose = 'standStill';
      try { rig.play('standStill', { fade: 0.15 }); } catch { /* 缺动作不影响 */ }
      if (p.footDetached) rig.follow(spawn.x, this.#footLayerDeck(f.layer), spawn.z, b?.heading || 0);
      // 第 8 层第一人称：复活后重新隐藏本地角色
      if (rig.root && f.layer === R.DROP.LAYER && id === this.myId) rig.root.visible = false;
    }
    if (f.layer === R.DROP.LAYER && this.camera) this.camera.up.set(0, 1, 0);
    this.fx?.play?.('ring', spawn.x, y, spawn.z, 1.1);
    if (id === this.myId) this.onRespawn?.();
  }

  /** 开赛时把人物摆到本层固定出生点（两端确定性一致） */
  #placeFootSpawns(layer) {
    const dropLayer = layer === this.drop?.layer;
    // 第 8 层是固定射击台：按参与人数排成一条横线，必须用同一份 ids 顺序
    const ids = dropLayer && this.ids.length ? this.ids : [...this.boats.keys()];
    if (dropLayer) this.drop.layoutStations(ids);
    ids.forEach((id, i) => {
      const boat = this.boats.get(id);
      const p = this.players.get(id);
      if (!boat || !p) return;
      const s = dropLayer
        ? (this.drop.stationOf(id) || this.drop.stationSpawn(i, ids.length))
        : this.#startLayerSpawn(i, layer);
      // 客机可能还在等自己的爬升结算，这里直接把"人在本层"写死，
      // 保证 #updateFoot 同一帧就能把角色摘下来（和房主 #startRound 同步）
      p.layer = layer;
      boat.pos.set(s.x, layerY(layer) + 0.4, s.z);
      boat.heading = s.heading;
      boat.vel.set(0, 0, 0);
      boat.vy = 0;
      boat.speed = 0;
      p.footY = 0;
      p.footVy = 0;
      p.footStun = 0;
      p.footFalling = false;
      p.footFall = null;
      p.footAirborne = false;
      const rig = this.characterRigs.get(id);
      if (rig?.root) { rig.root.rotation.x = 0; rig.root.rotation.z = 0; }
    });
  }

  #driveOne(boat, id, dt, rawInput) {
    const p = this.players.get(id);
    if (!p || !boat) return;
    // 浮空高度：螺旋爬升由 arena 推进，其余时间贴当前层
    if (!boat.liftRide) boat.diveTargetY = layerY(p.layer) + 0.4;
    // 能量恢复 & 过热
    p.energy = Math.min(R.DASH_ENERGY_MAX, p.energy + R.DASH_REGEN * dt);
    p.overheat = Math.max(0, p.overheat - dt);
    p.ramCd = Math.max(0, p.ramCd - dt);
    // invuln 不在这里递减：远端艇不跑 #driveOne，放在这里会让房主/客机
    // 对同一个人的无敌时间各算各的。统一挪到 update() 里按玩家表全量递减。
    const now = performance.now() / 1000;
    p.dashTimes = p.dashTimes.filter((t) => now - t <= R.DASH_WINDOW);

    // 过热期间：锁转向（只锁方向，速度保留 → 风险来自"你控制不了往哪开"）
    const input = rawInput;
    if (p.overheat > 0) {
      input.steer *= 0.06;
    }

    // 第 2 层：背着包子的人变慢、转向变钝，而且**不能放泡泡**（只能跑）
    const onDeliver = !!this.deliver && p.layer === R.DELIVER.LAYER;
    if (onDeliver) {
      const carry = this.deliver.isCarrier(id);
      boat.speedMul = carry ? R.DELIVER.CARRY_SPEED : 1;
      if (carry) input.steer *= R.DELIVER.CARRY_TURN;
      if (id === this.myId && this.dashQueued) {
        this.dashQueued = false;
        this.deliver.fire(id, boat, this.ids.indexOf(id));
      }
    } else if (boat.speedMul !== 1) {
      boat.speedMul = 1;
    }

    // 第 10 层：持冠者极速 ×0.78、且不能冲刺
    if (this.crown && p.layer === R.CROWN.LAYER) {
      boat.speedMul = this.crown.isHolder(id) ? R.CROWN.HOLD_SPEED : 1;
    }
    // 第 3 层：持弹者小幅提速 —— 否则 1v1 时速度相同，拿弹的人永远追不上对手，
    // 只能站着等引信烧完扣分。
    if (this.itemRush && p.layer === R.ITEMRUSH.LAYER) {
      const holding = this.itemRush.bomb.state === 'held' && this.itemRush.bomb.holder === id;
      boat.speedMul = holding ? R.ITEMRUSH.HOLD_SPEED : 1;
    }
    const holdCrown = !!this.crown && p.layer === R.CROWN.LAYER && this.crown.isHolder(id);

    // 冲刺触发：本地玩家用 K，AI 用定时
    let wantDash = false;
    if (id === this.myId) {
      wantDash = this.dashQueued;
      this.dashQueued = false;
    } else {
      const st = this.aiState.get(id);
      // 第 7 层不给 AI 冲刺：26 的爆发速度配上缩圈半径，它一冲就飞出玻璃盘
      // （探针 fallLog 里 AI 全是 arena@d≥36，里程白白清零）
      if (st && now >= st.dashAt && this.phase === 'fight' && p.layer !== R.SHRINK.LAYER) {
        // AI 只在靠近对手或顶层时冲
        const near = this.#nearestFoe(id);
        if (near && near.d < 16) { wantDash = true; st.dashAt = now + 3 + Math.random() * 3; }
      }
    }
    if (!onDeliver && !holdCrown && wantDash && p.energy >= R.DASH_COST && this.phase === 'fight' && p.alive) {
      p.energy -= R.DASH_COST;
      p.dashTimes.push(now);
      boat.boostTimer = Math.max(boat.boostTimer || 0, 0.65);
      // 速度直给：冲刺是短爆发，和氮气尾焰走同一套视觉
      const fx = Math.sin(boat.heading), fz = Math.cos(boat.heading);
      boat.vel.x += fx * R.DASH_BOOST;
      boat.vel.y += fz * R.DASH_BOOST;
      this.fx?.play?.('nitro', boat.pos.x, boat.pos.y, boat.pos.z, 1.6);
      if (p.dashTimes.length >= R.DASH_THRESHOLD) {
        p.overheat = R.OVERHEAT_TIME;
        p.dashTimes.length = 0;
        if (id === this.myId) this.onToast('⚠ 冲刺过热：转向失控 2 秒');
      }
      this.#netEvent({ t: 'towerDash', id, e: p.energy, oh: p.overheat });
    }
  }

  driveAi(dt, boat, id) {
    const p = this.players.get(id);
    const st = this.aiState.get(id);
    const idle = { throttle: 0, steer: 0, drift: false, nitro: false };
    if (!p || !boat || !st) return idle;
    if (this.phase !== 'fight') {
      if (!boat.liftRide) boat.diveTargetY = layerY(p.layer) + 0.4;
      return idle;
    }
    if (!this.#isFootLayer(p.layer)) {
      this.#driveOne(boat, id, dt, { throttle: 1, steer: 0, drift: false, nitro: false });
    }
    // 简单 AI：逐层赛制下，只有本层正在比赛才去抢目标；比赛结束（travel）先开进升降门。
    let tx = 0, tz = 0;
    if (this.layerPhase === 'travel') {
      // 还没到下一层：朝本层升降门开；已经上楼：原地等比赛开始
      if (p.layer <= this.layerIndex) {
        const up = this.arena.uplinks[p.layer];
        if (!up) return idle;
        tx = up.x; tz = up.z;
      } else {
        return idle;
      }
    } else if (this.layerPhase !== 'round') {
      return idle;
    } else if (this.#isFootLayer(p.layer)) {
      return this.#footAiInput(id, boat, dt);
    } else if (this.football && p.layer === 0) {
      // 站到球的"自家一侧"再往前顶：比直接朝球开会少很多"把球顶进自家门"的乌龙
      const t = this.football.aiTarget(id, this.ids.indexOf(id));
      tx = t.x; tz = t.z;
    } else if (this.deliver && p.layer === R.DELIVER.LAYER) {
      const plan = this.deliver.aiPlan(id, this.ids.indexOf(id), this.boats);
      tx = plan.x; tz = plan.z;
      if (plan.fire && this.phase === 'fight') this.deliver.fire(id, boat, this.ids.indexOf(id));
    } else if (this.itemRush && p.layer === R.ITEMRUSH.LAYER) {
      // 烫手山芋：自己持弹追对手传出；对手持弹追他去接；队友持弹主动让开
      const t = this.itemRush.aiTarget(boat, id);
      if (t) { tx = t.x; tz = t.z; }
      else {
        const foe = this.#nearestFoe(id);
        if (foe) { tx = foe.boat.pos.x; tz = foe.boat.pos.z; }
      }
    } else if (this.thunder && p.layer === R.THUNDER.LAYER) {
      // 棋盘落雷层：脚下是红格就往最近的暗格跑，否则去撞对手（把对手推进红格）
      const foe = this.#nearestFoe(id);
      const t = this.thunder.aiTarget(boat, foe?.boat || null);
      if (t) { tx = t.x; tz = t.z; }
      else if (foe) { tx = foe.boat.pos.x; tz = foe.boat.pos.z; }
    } else if (this.defense && p.layer === R.DEFENSE.LAYER) {
      // 塔防层：追最近的小怪（船头对着它，主炮的炮塔修正才够得着）
      const t = this.defense.aiTarget(boat);
      if (t) { tx = t.x; tz = t.z; }
      else {
        const foe = this.#nearestFoe(id);
        if (foe) { tx = foe.boat.pos.x; tz = foe.boat.pos.z; }
      }
    } else if (this.shrink && p.layer === R.SHRINK.LAYER) {
      // 缩圈层：贴着安全圈绕圈攒里程，被挤到圈外先往塔心跑
      const t = this.shrink.aiTarget(boat);
      if (t) { tx = t.x; tz = t.z; }
      else { const foe = this.#nearestFoe(id); if (foe) { tx = foe.boat.pos.x; tz = foe.boat.pos.z; } }
    } else if (this.crown && p.layer === R.CROWN.LAYER) {
      // 加冕层：空冠去抢、别人持冠去追、自己持冠回自家加冕区
      const t = this.crown.aiTarget(boat, id);
      if (t) { tx = t.x; tz = t.z; }
    } else {
      const foe = this.#nearestFoe(id);
      if (foe) { tx = foe.boat.pos.x; tz = foe.boat.pos.z; }
    }
    const want = Math.atan2(tx - boat.pos.x, tz - boat.pos.z);
    let diff = want - boat.heading;
    while (diff > Math.PI) diff -= TWO_PI;
    while (diff < -Math.PI) diff += TWO_PI;
    return {
      throttle: 1,
      steer: THREE.MathUtils.clamp(diff * 1.6, -1, 1),
      drift: false,
      nitro: false,
    };
  }

  constrainBoat(boat) {
    // 实际边界在 arena.constrain（Game 的 track.constrain 调用），这里只做船-船撞击掉货
    if (this.phase !== 'fight') return;
    const id = [...this.boats.entries()].find(([, b]) => b === boat)?.[0];
    if (!id) return;
    // 落水演出中的船不参与撞击/掉货/推人：它的位姿由动画独占，
    // 此时改 vel 或掉货会让两端结算分叉。
    if (boat.towerFall) return;
    const p = this.players.get(id);
    if (!p || p.ramCd > 0 || p.overheat > 0) return;
    for (const otherId of this.ids) {
      if (otherId === id) continue;
      const ob = this.boats.get(otherId);
      const op = this.players.get(otherId);
      if (!ob || !op || ob.towerFall) continue;
      // 不同层的船撞不到
      if (Math.abs((ob.pos.y || 0) - (boat.pos.y || 0)) > 5) continue;
      const d = Math.hypot(ob.pos.x - boat.pos.x, ob.pos.z - boat.pos.z);
      if (d > R.RAM_R) continue;
      const rel = Math.hypot(boat.vel.x - ob.vel.x, boat.vel.y - ob.vel.y);
      if (rel < R.RAM_MIN) continue;
      const idx = rel > 24 ? 2 : rel > 15 ? 1 : 0;
      const dropN = R.RAM_DROP[idx];
      this.#dropCargo(op, dropN, ob);
      p.ramCd = R.RAM_COOLDOWN;
      // 推人下平台：沿"攻击者 → 对手"方向给冲量 + 一点上抛，速度越快推得越远。
      // 这是玩家互坑的核心趣味点；冲刺撞边缘可以直接把人送下塔。
      // 第 5 层落雷竞技要把人推进红圈，推力额外放大 PUSH_SCALE（用户指定玩法）。
      if (op.pushCd <= 0) {
        const nx = d > 0.01 ? (ob.pos.x - boat.pos.x) / d : Math.sin(boat.heading);
        const nz = d > 0.01 ? (ob.pos.z - boat.pos.z) / d : Math.cos(boat.heading);
        const pushScale = p.layer === R.THUNDER.LAYER ? R.THUNDER.PUSH_SCALE : 1;
        const impulse = Math.min(R.PUSH_MAX, R.PUSH_BASE + rel * R.PUSH_PER_SPEED)
          * (1 + idx * 0.12) * pushScale;
        ob.vel.x += nx * impulse;
        ob.vel.y += nz * impulse;
        ob.vy = Math.max(ob.vy || 0, R.PUSH_LIFT);
        op.pushCd = R.PUSH_INVULN;
        //  attacker 轻反弹，撞完不会"粘"在对手身上
        boat.vel.x -= nx * impulse * 0.22;
        boat.vel.y -= nz * impulse * 0.22;
        p.pushCd = R.PUSH_INVULN * 0.5;
        if (otherId === this.myId) this.onToast('💥 被撞飞了！稳住方向');
      }
      this.fx?.play?.('hit', ob.pos.x, ob.pos.y, ob.pos.z, 1.2);
      break;
    }
  }

  update(dt, elapsed = 0) {
    if (this.disposed) return;
    this.scenery.update(dt);
    // 落水演出：安全点采样 + 两端同一套位姿公式。放在所有阶段之前，
    // 免得过场/结算期间已经有状态在播却被跳过，船停在半空。
    this.fall.update(dt, elapsed);

    // 开场流程
    if (this.phase === 'intro') {
      this.intro -= dt;
      if (this.introEl) this.introEl.classList.toggle('ti-out', this.intro <= 0.9);
      if (this.intro <= 0) {
        this.#endIntro();
        this.phase = 'cinema';
      }
      return;
    }
    if (this.phase === 'cinema') {
      this.cinema -= dt;
      if (this.cinema <= 3 && this.cinema > 0) this.#tickIntroCount(this.cinema);
      if (this.cinema <= 0) {
        // 开场动画一结束就播第 1 层规则卡，不再先锁定赛艇视角、空等倒计时。
        // 视角在 #startRound() 里规则卡收起时才 snapTo，保证「讲解 → 进入游戏」连贯。
        this.phase = 'fight';
        if (this.isHost || this.solo) this.#beginLayer(this.startLayer);
      }
      return;
    }
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.phase = 'fight';
        // 倒计时结束不直接开球：先播第 1 层的规则过场（镜头环绕），再开始 60 秒比赛。
        // 客机不自己推进阶段，等房主的 towerLayer 广播。
        if (this.isHost || this.solo) this.#beginLayer(this.startLayer);
      }
      // 倒计时期间货物/球的动画照常，但不做玩法结算
      this.#updateCargoVisual(dt, elapsed);
      this.football?.update(dt, []);
      this.deliver?.update(dt, []);
      this.thunder?.update(dt, []);
      this.defense?.update(dt, []);
      this.shrink?.update(dt, []);
      this.drop?.update(dt, []);
      this.bridge?.update(dt, []);
      this.crown?.update(dt, []);
      return;
    }
    if (this.phase === 'end') {
      this.endTimer -= dt;
      this.#updateCargoVisual(dt, elapsed);
      this.football?.update(dt, []);
      this.deliver?.update(dt, []);
      this.thunder?.update(dt, []);
      this.defense?.update(dt, []);
      this.shrink?.update(dt, []);
      this.drop?.update(dt, []);
      this.bridge?.update(dt, []);
      this.crown?.update(dt, []);
      // 终局金球飞行/悬停：end 阶段继续推进，结算页弹出前收尾
      this.#updateGloryCut(dt, elapsed);
      if (this.endTimer <= 0 && !this.finished) {
        // 结算只由房主裁决：客机若先按本地表算完再发 towerEnd，会覆盖房主的权威分数
        if (this.isHost || this.solo) {
          this.finished = true;
          this.#finish();
        }
      }
      return;
    }

    // ---- fight ----
    this.timeLeft -= dt;
    this.fightTime += dt;
    // 无敌时间按玩家表全量递减（含远端艇）：落水回场两端用同一份 End，
    // 计时口径必须一致，否则房主显示 1.5s、客机已经归零。
    for (const p of this.players.values()) {
      p.pushCd = Math.max(0, p.pushCd - dt);
      p.invuln = Math.max(0, p.invuln - dt);
    }
    // 只有「本层正在比赛」时才把船喂给该层小游戏；过场/等上楼/上楼途中一律空表，
    // 这样不会在规则过场里偷偷计分，也不会在上一层结算后继续刷分。
    const live = this.layerPhase === 'round' ? this.layerIndex : -1;
    this.#updateFloorArt(live, elapsed || 0);
    this.#updateFoot(dt);
    this.#updateCargoVisual(dt, elapsed);
    this.#updateFootball(dt, live === 0);
    this.#updateDeliver(dt, live === 1);
    this.#updateItemRush(dt, live === 2);
    this.#updateBossRush(dt, live === 3);
    this.#updateThunder(dt, live === 4);
    this.#updateDefense(dt, live === 5);
    this.#updateShrink(dt, live === 6);
    this.#updateDrop(dt, live === 7);
    this.#updateBridge(dt, live === 8);
    this.#updateCrown(dt, live === 9);
    this.#updateRespawns(dt);
    this.#watchRemoteFalls();
    this.#checkPickups();
    // 逐层状态机：等全员 → 过场 → 比赛 → 清场开门 → 上一层
    this.#updateLayerFlow(dt);
    // 客机在 done 阶段先播金球过场（房主的 towerEnd 还没到）
    this.#updateGloryCut(dt, elapsed);
      // 已在 end 阶段（第 10 层的金球过场正在播）时不能再把结算窗口压回 3.5s
    if ((this.isHost || this.solo) && this.timeLeft <= 0 && this.phase !== 'end') {
      if (this.layerPhase === 'round') this.#settleLayer(this.layerIndex);
      this.layerPhase = 'done';
      this.phase = 'end';
      this.endTimer = R.END_TIME;
      this.#syncHud();
    }
  }

  // ---------------------------------------------------------------- 逐层赛制

  /** 当前层对应的层模块（清场 / 结束本层时要单独触发一次收尾） */
  #moduleForLayer(layer) {
    switch (layer) {
      case 0: return this.football;
      case 1: return this.deliver;
      case 2: return this.itemRush;
      case 3: return this.bossRush;
      case 4: return this.thunder;
      case 5: return this.defense;
      case 6: return this.shrink;
      case 7: return this.drop;
      case 8: return this.bridge;
      case 9: return this.crown;
      default: return null;
    }
  }

  #updateFloorArt(live, elapsed) {
    this.floorArt.setViewLayer(this.layerPhase === 'travel'
      ? (this.players.get(this.myId)?.layer ?? this.layerIndex) : this.layerIndex);
    let urgency = live >= 0 && this.layerTimeLeft <= 10 ? .75 : 0;
    let objective;
    if (live === R.DELIVER.LAYER && this.deliver.carrierId === this.myId) {
      const side = this.#sideOf(this.myId);
      objective = { x: (side === 0 ? -1 : 1) * R.DELIVER.GATE_X,
        z: 0, radius: R.DELIVER.GATE_R * .87, color: side === 0 ? 0x7cd8ff : 0xffae77 };
    } else if (live === R.BOSSRUSH.LAYER && this.bossRush.boss
      && (this.isHost || this.solo ? this.bossRush.boss.staggerTimer > 0 : this.bossRush.remoteVulnerable)) {
      const boss = this.bossRush.boss;
      objective = { x: boss.pos.x, z: boss.pos.z, radius: 5, color: 0xffc56b };
      urgency = .9;
    } else if (live === R.THUNDER.LAYER && this.thunder.warnT > 0) {
      urgency = .9;
    } else if (live === R.SHRINK.LAYER && this.shrink.myOut) {
      urgency = 1;
    }
    this.floorArt.update(this.layerIndex, elapsed, urgency, objective);
  }

  /** 该层所有参战者（含 AI）是否都已在平台上、没有还在升降途中 */
  #allArrived(layer) {
    for (const id of this.ids) {
      const p = this.players.get(id);
      if (!p) continue;
      const boat = this.boats.get(id);
      if (boat?.liftRide) return false;
      if ((p.layer | 0) !== layer) return false;
    }
    return true;
  }

  #preloadLayers(layer) {
    for (const upcoming of [layer, layer + 1]) {
      this.floorArt.preload(upcoming)?.catch((error) => {
        console.warn('[skytower] 外景素材加载失败', upcoming + 1, error);
      });
      this.#moduleForLayer(upcoming)?.preloadVisuals?.().catch((error) => {
        console.warn('[skytower] 楼层素材加载失败', upcoming + 1, error);
      });
    }
  }

  /** 开始一层的规则过场（镜头环绕 + 规则卡），过场结束再开 60 秒比赛 */
  #beginLayer(layer) {
    this.layerIndex = layer;
    this.#preloadLayers(layer);
    // 第 8/9 层切人物模式：摘角色、藏赛艇；退出在 #endRound / 换层时恢复
    this.#setFootLayer(layer);
    // 第 9~10 层换终局曲，其余层保持攀爬循环；startMusic 内部会淡出旧曲，不会硬切。
    try { audio.startMusic(layer >= 8 ? 'towerFinal' : 'towerAscent'); } catch { /* 音频未解锁 */ }
    this.layerPhase = 'cutscene';
    this.cutsceneLeft = R.LAYER_CUTSCENE;
    this.previewBeat = false;
    this.layerWaitLeft = R.LAYER_WAIT;
    this.layerTimeLeft = R.LAYER_ROUND;
    this.upliftOpen = false;
    // 换层时把所有层的升降光柱一起关掉：以前只关「当前层」，上一层打完留下的
    // 光柱会一直亮着（尤其客机），看起来像"这一层刚开始梯子就开着"。
    this.arena.setUpliftOpen(false);
    this.scenery.setUpliftOpen(false);
    this.#applyLayerWeather(layer);
    this.#showLayerCard(layer, false);
    // 规则卡期间镜头在环绕本层，这里不能 snapTo 锁回赛艇；
    // 锁定统一放到 #startRound()，避免「先进游戏再补一段动画」的割裂感。
    if (this.isHost && !this.solo) this.#netEvent({ t: 'towerLayer', ...this.#layerState() });
  }

  /** 过场结束：给本层小游戏设成统一的 60 秒并正式开赛 */
  #startRound(layer) {
    this.layerPhase = 'round';
    this.layerTimeLeft = R.LAYER_ROUND;
    const mod = this.#moduleForLayer(layer);
    // 各层原来 60/75/90 秒不等；逐层赛制统一成 1 分钟，让模块自己的结算与开层同步。
    if (mod && Number.isFinite(mod.timeLeft)) {
      mod.timeLeft = R.LAYER_ROUND;
      if ('running' in mod) mod.running = true;
    }
    // 新一层正式开赛：给本层小游戏一个干净的初始状态。足球必须重置，否则
    // 上一轮遗留的 dead / resetTimer=1e9 会让客机的本地预判永久失效。
    try { mod?.startRound?.(); } catch { /* 初始状态失败不阻断开赛 */ }
    // 人物层：开赛前把所有人摆回固定出生点，避免上一层的落点导致不公平
    if (this.#isFootLayer(layer)) this.#placeFootSpawns(layer);
    this.#hideLayerCard();
    this.thunderFestival.update(null);
    // 镜头从环绕位直接切回船尾，别让玩家在开赛瞬间看着镜头慢慢飞回来
    this.onCinemaEnd?.();
    const info = R.LAYER_INFO[layer] || {};
    this.onToast(`▶ 第 ${layer + 1} 层 · ${info.name || ''} · ${R.LAYER_ROUND} 秒`);
    if (this.isHost && !this.solo) this.#netEvent({ t: 'towerLayer', ...this.#layerState() });
  }

  /** 本层比赛结束：清掉拾取物 / 目标物，开升降门；第 10 层直接结算 */
  #endRound() {
    const layer = this.layerIndex;
    // 先让本层模块跑完自己的收尾（排名分 / 播报），再清场；已经在同一帧自然结束的会跳过
    const mod = this.#moduleForLayer(layer);
    if (mod && Number.isFinite(mod.timeLeft) && mod.running !== false) {
      mod.timeLeft = 0;
      try { mod.update(0, []); } catch { /* 结算失败不阻断开层 */ }
    }
    this.#settleLayer(layer);
    // 人物层结束：先把赛艇和驾驶座恢复，再清场开升降门
    if (this.#isFootLayer(layer) && this.footLayer === layer) {
      this.#setFootLayer(-1);
    }
    this.#clearLayer(layer);
    const last = layer >= layerCount() - 1;
    if (last) {
      // 第 10 层没有上一层：1 分钟到直接进结算
      this.layerPhase = 'done';
      this.phase = 'end';
      // 等金球落位和冠军定格后再打开现有结算页。
      this.endTimer = GLORY_END_TIME;
      this.gloryIds = this.#gloryWinnerIds();
      this.podiumIds = this.teamMode ? this.gloryIds : this.#rankedPlayers().slice(0, 3).map((p) => p.id);
      this.#syncHud();
      // 终局演出：神像手上的金球本体脱手，缓慢飘向总分冠军
      this.#startGloryCut(this.gloryIds);
      if (this.isHost && !this.solo) this.#netEvent({ t: 'towerLayer', ...this.#layerState() });
      return;
    }
    this.#playLayerClear(layer);
    this.layerPhase = 'travel';
    this.layerWaitLeft = R.LAYER_WAIT;
    this.upliftOpen = true;
    this.arena.setUpliftOpen(true, layer);
    this.scenery.setUpliftOpen(true, layer);
    if (this.isHost && !this.solo) {
      this.#netEvent({ t: 'towerOpen', layer });
      this.#netEvent({ t: 'towerLayer', ...this.#layerState() });
    }
  }

  /** 清场：足球 / 货物 / 道具箱 / 泡泡 / 皇冠消失，地形与障碍保留 */
  #clearLayer(layer) {
    const mod = this.#moduleForLayer(layer);
    if (mod?.clearPickups) {
      try { mod.clearPickups(); } catch { /* 清场失败不影响流程 */ }
    }
  }

  #playLayerClear(layer) {
    if (layer === this.lastClearCue) return;
    this.lastClearCue = layer;
    audio.play('tower_layer_clear', { gap: 400 });
    audio.play('tower_uplift_open', { gap: 400, vol: .55 });
  }

  /** 逐层状态机（主机推进；客机只跟时间显示，状态由 towerLayer 驱动） */
  #updateLayerFlow(dt) {
    const host = this.isHost || this.solo;
    if (host) {
      if (this.layerPhase === 'wait') {
        this.layerWaitLeft -= dt;
        const ok = this.#allArrived(this.layerIndex);
        if (ok || this.layerWaitLeft <= 0) {
          if (!ok) this.#forcePullAll(this.layerIndex);
          this.#beginLayer(this.layerIndex);
        }
      } else if (this.layerPhase === 'cutscene') {
        this.cutsceneLeft -= dt;
        if (this.cutsceneLeft <= 0) this.#startRound(this.layerIndex);
      } else if (this.layerPhase === 'round') {
        this.layerTimeLeft -= dt;
        if (this.layerTimeLeft <= 0) this.#endRound();
      } else if (this.layerPhase === 'travel') {
        this.layerWaitLeft -= dt;
        const target = this.layerIndex + 1;
        const ok = this.#allArrived(target);
        if (ok || this.layerWaitLeft <= 0) {
          if (!ok) this.#forcePullAll(target);
          this.#beginLayer(target);
        }
      }
    } else {
      // 客机只平滑显示剩余时间，开赛和升降门由房主确认。
      if (this.layerPhase === 'cutscene') {
        this.cutsceneLeft = Math.max(0, this.cutsceneLeft - dt);
      }
      if (this.layerPhase === 'round') {
        this.layerTimeLeft = Math.max(0, this.layerTimeLeft - dt);
      }
      if (this.layerPhase === 'wait' || this.layerPhase === 'travel') {
        this.layerWaitLeft = Math.max(0, this.layerWaitLeft - dt);
      }
    }
    if (this.layerPhase === 'cutscene') {
      const sample = this.layerIndex === THUNDER_FLOOR;
      if (this.cutsceneLeft <= (sample ? THUNDER_REVEAL_LEFT : TOWER_START_CUE)
        && this._cardPreviewLayer !== null) this.#hideLayerCard();
      if (sample && !this.previewBeat && this.cutsceneLeft <= R.LAYER_CUTSCENE - THUNDER_DRUM_HIT) {
        this.previewBeat = true;
        if (this.cutsceneLeft > .35) audio.play('tower_festival_drum', { vol: .8 });
      }
    }
    const thunderPreview = this.layerPhase === 'cutscene' && this.layerIndex === THUNDER_FLOOR;
    const thunderAscent = this.layerPhase === 'travel' && this.localBoat?.liftRide?.toLayer === THUNDER_FLOOR;
    const thunderLive = this.layerPhase === 'round' && this.layerIndex === THUNDER_FLOOR;
    this.thunderFestival.update(thunderPreview ? this.cutsceneLeft : null,
      thunderAscent ? this.localBoat : null, thunderLive ? this.thunder : null);
    // 主机 2Hz 广播层状态，客机漂移会被拉回来
    if (host && !this.solo && this.net) {
      this.layerNetT -= dt;
      if (this.layerNetT <= 0) {
        this.layerNetT = 0.5;
        this.#netEvent({ t: 'towerLayer', ...this.#layerState() });
      }
    }
  }

  #layerState() {
    return {
      layer: this.layerIndex,
      ph: this.layerPhase,
      left: +this.layerTimeLeft.toFixed(2),
      wait: +this.layerWaitLeft.toFixed(2),
      ...(this.layerPhase === 'cutscene' ? { cut: Math.max(0, +this.cutsceneLeft.toFixed(2)) } : {}),
      results: [...this.layerResults.values()],
      ...(this.gloryIds ? { gloryIds: this.gloryIds } : {}),
      ...(this.podiumIds ? { podiumIds: this.podiumIds } : {}),
    };
  }

  #applyRemoteUplift(layer) {
    const L = Math.max(0, Math.min(layerCount() - 1, (layer | 0)));
    this.upliftOpen = true;
    this.arena.setUpliftOpen(true, L);
    this.scenery.setUpliftOpen(true, L);
  }

  /** 关掉所有层的升降光柱（换层 / 规则过场时必须清干净上一层的残留） */
  #closeAllUplifts() {
    this.upliftOpen = false;
    this.arena.setUpliftOpen(false);
    this.scenery.setUpliftOpen(false);
  }

  /** 忽略过期广播，同一阶段的重发只修正显示时间。 */
  #applyLayerState(e) {
    if (this.isHost || this.solo || !Number.isInteger(e.layer)
      || e.layer < 0 || e.layer >= layerCount()) return;
    const layer = e.layer;
    const phases = ['wait', 'cutscene', 'round', 'travel', 'done'];
    const step = phases.indexOf(e.ph);
    if (step < 0 || (this.hostLayer !== null && layer < this.hostLayer)
      || (layer === this.hostLayer && step < phases.indexOf(this.hostLayerPhase))) return;
    if (Array.isArray(e.results)) {
      for (const result of e.results) {
        if (!this.layerResults.has(result.layer)) {
          this.#recordLayerResult(result, result.layer === layer || result.layer === layer - 1);
        }
      }
    }
    const hostPrevLayer = this.hostLayer;
    const hostPrevPhase = this.hostLayerPhase;
    const prevLayer = this.layerIndex;
    // 房主广播的状态是否真的变了（层或阶段）
    const changed = hostPrevPhase !== e.ph || hostPrevLayer !== layer;
    this.hostLayer = layer;
    this.hostLayerPhase = e.ph || hostPrevPhase;
    this.layerIndex = layer;
    if (changed) this.#preloadLayers(layer);
    if (Number.isFinite(e.left)) {
      this.layerTimeLeft = Math.max(0, e.left);
    }
    if (Number.isFinite(e.wait)) this.layerWaitLeft = Math.max(0, e.wait);
    if (layer !== prevLayer) this.#applyLayerWeather(layer);

    // 本层比赛真正结束：同一层 round → travel/done；或者直接跳到下一层的过场
    // （说明错过了 travel 广播）。清场与房主同一口径，不会在规则过场里误触发。
    const roundEnded = hostPrevPhase === 'round' && (
      (hostPrevLayer === layer && (e.ph === 'travel' || e.ph === 'done'))
      || hostPrevLayer !== layer
    );
    if (roundEnded) {
      this.#clearLayer(hostPrevLayer);
      // 人物层打完立刻把客机也恢复成赛艇，和房主 #endRound 同一时机；
      // 否则客机停在人物模式里，走不上本层刚打开的升降门。
      if (this.footLayer >= 0) this.#setFootLayer(-1);
    }

    switch (e.ph) {
      case 'cutscene': {
        const left = Number.isFinite(e.cut) ? THREE.MathUtils.clamp(e.cut, 0, R.LAYER_CUTSCENE) : null;
        if (changed) {
          this.layerPhase = 'cutscene';
          this.cutsceneLeft = left ?? R.LAYER_CUTSCENE;
          this.previewBeat = false;
          if (this.cutsceneLeft > (layer === THUNDER_FLOOR ? THUNDER_REVEAL_LEFT : TOWER_START_CUE)) {
            this.#showLayerCard(layer, false);
          }
          // 客机也要跟着切人物模式（第 8/9 层）：否则加入房间的一方
          // 一直留在赛艇视角，看不到第一人称射击台和断桥
          this.#setFootLayer(layer);
        } else if (left !== null) {
          this.cutsceneLeft = Math.min(this.cutsceneLeft, left);
        }
        // 不论重复广播多少次都保持"本层还没开打"：升降梯一律关闭
        this.#closeAllUplifts();
        break;
      }
      case 'round':
        if (changed) {
          // 新一层开赛：模块倒计时对齐房主，并给模块一个干净的初始状态
          const mod = this.#moduleForLayer(layer);
          if (mod && Number.isFinite(mod.timeLeft)) {
            mod.timeLeft = Math.max(0, Math.min(R.LAYER_ROUND, this.layerTimeLeft));
            if ('running' in mod) mod.running = true;
          }
          try { mod?.startRound?.(); } catch { /* 初始状态失败不阻断开赛 */ }
          this.#closeAllUplifts();
        }
        this.layerPhase = 'round';
        // 人物层：客机同样切人物模式 + 摆回本层固定出生点
        // （射击台 / 断桥起跑线）；footSpawnedLayer 保证每层只摆一次。
        this.#setFootLayer(layer);
        if (this.#isFootLayer(layer) && this.footSpawnedLayer !== layer) {
          this.footSpawnedLayer = layer;
          this.#placeFootSpawns(layer);
        }
        if (changed) {
          this.#hideLayerCard();
          this.#showLayerBanner(layer);
          this.thunderFestival.update(null);
          this.onCinemaEnd?.();
        }
        break;
      case 'travel':
        this.layerPhase = 'travel';
        if (changed) {
          this.#hideLayerCard();
          this.thunderFestival.update(null);
          this.#playLayerClear(layer);
        }
        // 幂等：这一层打完 → 房主已经开梯，客机保持同一状态
        this.#applyRemoteUplift(layer);
        break;
      case 'done':
        this.layerPhase = 'done';
        this.#closeAllUplifts();
        // 客机也播终局金球过场：本地分数与房主同步，冠军口径一致；
        // 真正的结算页仍等房主 towerEnd 到了再弹。
        if (layer >= layerCount() - 1 && changed && !this.finished) {
          this.phase = 'end';
          this.#hideLayerCard();
          this.thunderFestival.update(null);
          this.podiumIds = e.podiumIds;
          this.#startGloryCut(e.gloryIds);
        }
        break;
      default:
        // wait（以及未知阶段）：保留房主口径，但不点亮任何升降梯
        if (e.ph) this.layerPhase = e.ph;
        this.#closeAllUplifts();
        break;
    }
  }

  /** 超时强拉：本地船 / AI 直接挪到目标层，客机收到 towerPull 自己挪 */
  #forcePullAll(layer) {
    const remote = [];
    for (const id of this.ids) {
      const p = this.players.get(id);
      const boat = this.boats.get(id);
      if (!p || !boat) continue;
      if ((p.layer | 0) === layer && !boat.liftRide) continue;
      // 正在播落水演出的，先取消：否则动画播完的 towerFallEnd 会把刚拉上楼的
      // 船又按回旧层安全点，客机/房主两边的楼层数从此对不上。
      this.fall?.cancel?.(id);
      if (id === this.myId || p.ai) this.#teleportToLayer(id, p, boat, layer);
      else remote.push(id);
    }
    if (remote.length && !this.solo) this.#netEvent({ t: 'towerPull', layer, ids: remote });
  }

  #teleportToLayer(id, p, boat, layer) {
    // 强拉必须打断本端所有"会把人往旧层拽"的演出：
    // 落水（房主权威）与人物坠落（第 8/9 层）都由各自的模块在播完后回旧层安全点。
    this.fall?.cancel?.(id);
    if (p.footFall || p.footFalling) {
      p.footFall = null;
      p.footFalling = false;
      p.footY = 0;
      p.footVy = 0;
    }
    const a = Math.atan2(boat.pos.z, boat.pos.x) || 0;
    const rad = layerRadius(layer) * 0.45;
    boat.pos.set(Math.cos(a) * rad, layerY(layer) + 0.4, Math.sin(a) * rad);
    boat.vel.set(0, 0, 0);
    boat.vy = 0;
    boat.airborne = false;
    boat.diveVel = 0;
    boat.speed = 0;
    boat.liftRide = null;
    boat.skyLayer = layer;
    boat.diveTargetY = layerY(layer) + 0.4;
    p.layer = layer;
    p.invuln = Math.max(p.invuln || 0, 1.5);
    if (id === this.myId) this.onRespawn?.();
    if (!this.solo) this.#netEvent({ t: 'towerLand', id, layer });
  }

  /** 落地广播：让主机/客机都拿到每个人的当前层（等全员到齐要靠它） */
  #broadcastLand(id, layer) {
    if (this.solo) return;
    this.#netEvent({ t: 'towerLand', id, layer });
  }

  #updateCargoVisual(dt, t) {
    for (const c of this.cargos) {
      if (!c.mesh.visible) continue;
      c.mesh.rotation.y += dt * 0.9;
      c.mesh.position.y = layerY(c.layer) + 1.15 + Math.sin(t * 2 + c.phase) * 0.22;
      if (c.mesh.userData.halo) c.mesh.userData.halo.rotation.z += dt * 1.4;
    }
  }

  #updateRespawns(dt) {
    for (const p of this.players.values()) {
      if (p.alive || p.respawn <= 0) continue;
      p.respawn -= dt;
      if (p.respawn > 0) continue;
      p.alive = true;
      p.invuln = 1.5;
      const boat = this.boats.get(p.id);
      if (boat) {
        const s = this.#spawnTransform(p.id, this.ids.indexOf(p.id));
        boat.pos.set(s.x, layerY(s.layer) + 0.4, s.z);
        boat.heading = s.heading;
        boat.vel.set(0, 0, 0);
        boat.skyLayer = 0;
        boat.diveTargetY = layerY(0) + 0.4;
        boat.liftRide = null;
      }
      p.layer = 0;
      if (p.id === this.myId) this.onCinemaEnd?.();
    }
  }

  // ---------------------------------------------------------------- 玩法核心

  #nearestCargo(id) {
    const p = this.players.get(id);
    const boat = this.boats.get(id);
    if (!p || !boat) return null;
    let best = null, bd = Infinity;
    for (const c of this.cargos) {
      if (!c.mesh.visible || c.layer !== p.layer) continue;
      const dx = c.mesh.position.x - boat.pos.x;
      const dz = c.mesh.position.z - boat.pos.z;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  #nearestFoe(id) {
    const boat = this.boats.get(id);
    if (!boat) return null;
    let best = null, bd = Infinity;
    for (const fid of this.ids) {
      if (fid === id) continue;
      const ob = this.boats.get(fid);
      const op = this.players.get(fid);
      if (!ob || !op?.alive) continue;
      const d = Math.hypot(ob.pos.x - boat.pos.x, ob.pos.z - boat.pos.z);
      if (d < bd) { bd = d; best = { id: fid, boat: ob, d }; }
    }
    return best;
  }

  #checkPickups() {
    for (const [id, p] of this.players) {
      const boat = this.boats.get(id);
      if (!boat || !p.alive) continue;
      // 第 8/9 层是人物小游戏，运货那套拾取完全关闭
      if (this.#isFootLayer(p.layer)) continue;
      if (p.cargo.length >= R.CARGO_MAX) continue;
      for (const c of this.cargos) {
        if (!c.mesh.visible || c.layer !== p.layer) continue;
        const d = Math.hypot(c.mesh.position.x - boat.pos.x, c.mesh.position.z - boat.pos.z);
        if (d > pickupRadius(c.layer)) continue;
        // 捡起：从场景移除，挂到船尾
        c.mesh.visible = false;
        c.respawnAt = performance.now() / 1000 + R.RESPAWN_CARGO;
        p.cargo.push(c);
        this.#attachCargo(id, c);
        if (id === this.myId) {
          this.fx?.play?.('ring', boat.pos.x, boat.pos.y, boat.pos.z, 0.5);
          this.onToast(`📦 拾取 ${c.type.name}（+${c.type.value}）`);
        }
        break;
      }
    }
    // 补货：被捡走的货在原点附近重生
    const now = performance.now() / 1000;
    for (const c of this.cargos) {
      if (c.mesh.visible || !c.respawnAt || now < c.respawnAt) continue;
      c.mesh.visible = true;
      const rad = layerRadius(c.layer) * (0.35 + Math.random() * 0.52);
      const a = Math.random() * TWO_PI;
      c.mesh.position.set(Math.cos(a) * rad, layerY(c.layer) + 1.15, Math.sin(a) * rad);
      c.respawnAt = 0;
    }
  }

  #attachCargo(id, c) {
    const boat = this.boats.get(id);
    if (!boat) return;
    let list = this.cargoOnBoat.get(id);
    if (!list) { list = []; this.cargoOnBoat.set(id, list); }
    const i = list.length;
    c.mesh.position.set(boat.pos.x - Math.sin(boat.heading) * (2 + i * 0.13),
      boat.pos.y + 0.8 + (i % 2) * 0.35, boat.pos.z - Math.cos(boat.heading) * (2 + i * 0.13));
    c.attached = true;
    list.push(c);
  }

  /** 掉货：从船上摘下 N 件，散落到当前层地面（谁都能捡） */
  #dropCargo(p, n, boat) {
    if (!p || !boat) return;
    const list = this.cargoOnBoat.get(p.id) || [];
    const drop = Math.min(n, list.length);
    for (let k = 0; k < drop; k++) {
      const c = list.pop();
      const a = Math.random() * TWO_PI;
      const rr = Math.random() * R.DROP_SPREAD;
      c.layer = p.layer;
      c.mesh.position.set(
        THREE.MathUtils.clamp(boat.pos.x + Math.cos(a) * rr, -layerRadius(p.layer) + 2, layerRadius(p.layer) - 2),
        layerY(p.layer) + 1.15,
        THREE.MathUtils.clamp(boat.pos.z + Math.sin(a) * rr, -layerRadius(p.layer) + 2, layerRadius(p.layer) - 2),
      );
      c.mesh.visible = true;
      c.attached = false;
      c.respawnAt = 0;
      const ci = p.cargo.indexOf(c);
      if (ci >= 0) p.cargo.splice(ci, 1);
    }
    // 同步船尾剩余货位置
    list.forEach((c, i) => {
      c.mesh.position.set(boat.pos.x - Math.sin(boat.heading) * (2 + i * 0.13),
        boat.pos.y + 0.8 + (i % 2) * 0.35, boat.pos.z - Math.cos(boat.heading) * (2 + i * 0.13));
    });
  }

  #onClimb(boat, nextLayer) {
    // 有人上第 10 层就立刻让塔身让位（视觉 + 碰撞），不等规则过场/开赛。
    if (nextLayer === R.CROWN.LAYER) this.#hideTopLayerSpire();
    const id = [...this.boats.entries()].find(([, b]) => b === boat)?.[0];
    const p = this.players.get(id);
    if (p && id === this.myId) {
      this.onToast(`🌀 浮空上升，前往第 ${nextLayer + 1} 层…`);
      try { audio.play('tower_uplift_rise', { gap: 500 }); } catch { /* 音频未解锁 */ }
    }
  }

  #onLanded(boat, layer) {
    // 兜底：客机可能没收到别的船的 climb 广播，自己落地时再收一次（幂等）。
    if (layer === R.CROWN.LAYER) this.#hideTopLayerSpire();
    const id = [...this.boats.entries()].find(([, b]) => b === boat)?.[0];
    const p = this.players.get(id);
    if (!p) return;
    p.layer = layer;
    boat.skyLayer = layer;
    boat.diveTargetY = layerY(layer) + 0.4;
    // 落地广播：主机判断「全员到齐」要靠每个人的当前层
    this.#broadcastLand(id, layer);
    if (id === this.myId) {
      this.fx?.play?.('ring', boat.pos.x, boat.pos.y, boat.pos.z, 1.2);
      const floor = R.LAYER_INFO[layer];
      if (floor) this.onToast(`第 ${layer + 1} 层 · ${floor.name} · ${floor.rule}`);
    }
  }

  #onFall(boat, layer) {
    const id = [...this.boats.entries()].find(([, b]) => b === boat)?.[0];
    const p = this.players.get(id);
    if (!p || !p.alive) return;
    // 落水演出期间船仍在平台半径外：跳过，否则每帧都会再触发一次（重复扣分/重复动画）
    if (boat.towerFall) return;
    const L = layer | 0;
    // 第 8/9 层：只有「人物小游戏正在跑」时才交给本层模块处理 -2 与复活点。
    // 升降门开启（travel）或整局结束后 footLayer 已经退出、模块 running=false，
    // 此时必须继续往下走通用的赛艇坠落/重置，否则这两层出界会直接悬空不掉。
    if (this.#isFootLayer(L) && this.footLayer === L
      && this.layerPhase === 'round' && this.phase === 'fight') {
      if (L === R.DROP.LAYER) this.drop?.noteFall(id, boat);
      else this.bridge?.noteFall(id, boat);
      return;
    }
    // 第 7 层缩圈有自己的"掉圈扣里程 + 抓回安全圈"口径，保持原样；
    // 但只在比赛进行中生效。升降门开启 / 整局结束后缩圈模块已停，
    // 必须继续走下面的通用赛艇坠落或回场重置，不能在这里提前 return。
    if (L === R.SHRINK.LAYER && this.layerPhase === 'round' && this.phase === 'fight') {
      this.shrink?.noteFall(id, boat);
      return;
    }
    // 皇冠层：持冠者出界先把皇冠留在原地
    if (L === R.CROWN.LAYER) this.crown?.noteFall(id);
    // 开场/结算阶段仍走原来的瞬时重置：那些阶段没有比赛，落水动画只会拖住流程
    if (this.phase !== 'fight') {
      this.#resetOnLayer(id, p, boat, L);
      return;
    }
    // 房主和客机都用同一份 payload 跑同一个公式；差异只在"谁先发现"：
    // 房主发现→广播 Start；客机先发现→本地预测 + 补报，收到房主 Start 后带着相位对齐。
    const spec = {
      id, layer: L,
      x: boat.pos.x, y: boat.pos.y, z: boat.pos.z,
      vx: boat.vel.x, vz: boat.vel.y, h: boat.heading,
      safe: this.fall.safePoint(id, L),
      duration: SkyTowerFall.duration(L),
    };
    if (this.solo) {
      this.fall.start(spec, false);
    } else if (this.isHost) {
      this.fall.announceStart(this.fall.start(spec, false));
    } else {
      this.fall.requestStart(this.fall.start(spec, true));
    }
  }

  /** 房主兜底：客机的 towerFallReq 丢了也能从快照发现自己在往下掉 */
  #watchRemoteFalls() {
    if (!this.isHost || this.solo || this.phase !== 'fight') return;
    for (const [id, boat] of this.boats) {
      if (id === this.myId || boat.towerFall) continue;
      const p = this.players.get(id);
      if (!p || !p.alive || p.ai) continue;
      const L = p.layer | 0;
      if (boat.pos.y > layerY(L) - 2) continue;
      if (Math.hypot(boat.pos.x, boat.pos.z) <= layerRadius(L) + 2) continue;
      // 用客机当前快照当起点；客机收到 Start 后会带着自己已有相位对齐，不会弹回去
      this.fall.announceStart(this.fall.start({
        id, layer: L,
        x: boat.pos.x, y: boat.pos.y, z: boat.pos.z,
        vx: boat.vel.x, vz: boat.vel.y, h: boat.heading,
        safe: this.fall.safePoint(id, L),
        duration: SkyTowerFall.duration(L),
      }, false));
    }
  }

  /** 比赛中入水由房主记录扣分，升降途中仍保留坠落与回场。 */
  #onWaterSplash(id, layer) {
    const p = this.players.get(id);
    if (!p || !p.alive) return;
    if (!this.isHost && !this.solo) return;
    if (this.phase !== 'fight' || this.layerPhase !== 'round' || layer !== this.layerIndex) return;
    const penalty = R.SCORING.BOAT_FALL_COST;
    p.score -= penalty;
    const L = layer | 0;
    const penalties = this.fallPenalties.get(L) || new Map();
    penalties.set(id, (penalties.get(id) || 0) + penalty);
    this.fallPenalties.set(L, penalties);
    if (this.isHost && !this.solo) {
      this.#netEvent({ t: 'towerScore', id, s: p.score, l: this.layerIndex, fallPenalty: 1 });
    }
    const me = this.players.get(this.myId);
    if (id === this.myId) {
      this.onToast(`💦 落水 · 本层积分 -${penalty}`);
    } else if (this.teamMode && p.team && me?.team === p.team) {
      this.onToast(`💦 队友落水 · 计入本层失误`);
    }
  }

  // ---------------------------------------------------------------- 第 1 层：水球赛

  /** 所有楼层出界：把船推回本层内侧（保留出界方向），不掉层、不扣货、短暂无敌 */
  #resetOnLayer(id, p, boat, layer) {
    const rad = layerRadius(layer) * 0.85;
    const d = Math.hypot(boat.pos.x, boat.pos.z) || 1;
    boat.pos.set((boat.pos.x / d) * rad, layerY(layer) + 0.4, (boat.pos.z / d) * rad);
    boat.vel.set(0, 0, 0);
    boat.vy = 0;
    boat.speed = 0;
    boat.liftRide = null;
    boat.skyLayer = layer;
    boat.diveTargetY = layerY(layer) + 0.4;
    p.layer = layer;
    p.invuln = 1.5;
    p.overheat = 0;
    p.dashTimes.length = 0;
    this.fx?.play?.('ring', boat.pos.x, boat.pos.y, boat.pos.z, 1.1);
    if (id === this.myId) {
      this.onRespawn?.();
      this.onToast('↩ 出界 · 已重置回本层');
    }
  }

  /** 阵营：有队伍按 blue/red，没有队伍按序号奇偶（和水球赛同口径） */
  #sideOf(id) {
    const p = this.players.get(id);
    if (p?.team === 'blue') return 0;
    if (p?.team === 'red') return 1;
    const i = this.ids.indexOf(id);
    return i > 0 && i % 2 === 1 ? 1 : 0;
  }

  /** 出生点：第 1 层走水球赛的开球站位，其余层按竞技场环形排布 */
  #spawnTransform(id, i) {
    const n = Math.max(1, this.ids.length);
    if (this.football) {
      // 组队局：同队两人分前后两个站位（lane），个人局保持原来的 index/2 算法
      const team = this.players.get(id)?.team;
      const lane = team
        ? Math.max(0, this.ids.filter((x) => this.players.get(x)?.team === team).indexOf(id))
        : null;
      return this.football.spawnTransform(id, i, n, lane);
    }
    return this.arena.spawnTransform(i, n);
  }

  /**
   * 练习模式直达层的出生点：第 8 层落在中心安全圈，第 9 层落在环道起点，
   * 其他层按平台内圈均匀铺开。不依赖第 1 层水球赛的站位。
   */
  #startLayerSpawn(i, layer) {
    if (layer === this.drop?.layer) {
      // 第 8 层：并排固定射击台，所有人面朝塔外（-z）
      return this.drop.stationSpawn(i, this.ids.length);
    }
    if (layer === this.bridge?.layer) {
      // 起跑线放在 0 号检查点之前 7~20m，避免开局就站在检查点圈里白送 1 分
      const a = -0.32 - i * 0.14;
      const R0 = R.BRIDGE.TRACK_R;
      const x = Math.cos(a) * R0;
      const z = Math.sin(a) * R0;
      // 逆时针切线方向（检查点按角度递增排列）
      return { x, z, heading: Math.atan2(-Math.sin(a), Math.cos(a)) };
    }
    const a = -Math.PI / 2 + (i / Math.max(1, this.ids.length)) * TWO_PI;
    const r = layerRadius(layer) * 0.5;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    return { x, z, heading: Math.atan2(-x, -z) };
  }

  /**
   * 联机判定用的远端船位姿（2026-11-27 修复：客机撞球 / 捡道具房主不认）。
   *
   * 根因：boat.pos 是「延迟回放插值」的渲染位 —— 固定慢 REMOTE_SAMPLE_DELAY(66ms)
   * 再叠 30Hz 采样与网络往返，房主看到的客机船滞后 200~400ms（Game.#sendState
   * 的注释也写了这个量级）。各层道具判定却拿它当"船现在的位置"，于是客机本地
   * 明明撞到球/包子/皇冠，房主用旧船位判没碰到，画面上就是穿模 + 毫无反应。
   *
   * 修法：房主判定时用客机**最新上报的快照**（boat.target，服务端刚广播的即时位）
   * 再按上报速度外推半个 RTT，补掉"上报→房主收到"这段飞行时间。
   *   - 只给房主 + 远端真人船用；本机船和房主模拟的 AI 本来就是即时位，原样返回；
   *   - 只做判定视图，不改 boat.pos —— 渲染继续用平滑回放位，画面不抖；
   *   - 用 Object.create 继承真船，def / heading / 方法照常可读；
   *     pos / vel 换成外推视图对象，球碰撞的反作用写回只落在这个临时对象上
   *     （远端船的权威速度由快照驱动，本来也不该由房主改）。
   *
   * 注意：这里同时修掉了镜像问题 —— 落雷 / BOSS 技能 / 小怪打人原本用滞后位
   * 判"客机被命中"，客机看着自己躲开了却挨劈；换成外推位后两端一致。
   *
   * 线上 RTT 接近 1s 时，0.15s 的外推上限仍不够，所以第 1/2 层的「客机主动碰道具」
   * 另走本地预判 + footBall/deliverGrab 补报；这里继续只服务房主侧的被动判定。
   */
  #judgeBoat(id, boat) {
    if (!this.isHost || this.solo || id === this.myId || !boat?.remoteSnaps?.length) return boat;
    const s = boat.remoteSnaps[boat.remoteSnaps.length - 1];
    // 快照是客机在"发出时刻"的位姿；到房主手里过了约半个 RTT（局域网通常几 ms）。
    // 外推这个飞行时间；heading 突然大变时速度外推会偏，所以上限压在 0.15s。
    const flight = Math.min(0.15, Math.max(0, (Number(this.net?.rtt) || 0) / 2000));
    const vx = Number.isFinite(s.vx) ? s.vx : boat.vel.x;
    const vz = Number.isFinite(s.vz) ? s.vz : boat.vel.y;
    const view = Object.create(boat);
    view.pos = {
      x: s.x + vx * flight,
      y: Number.isFinite(s.y) ? s.y : boat.pos.y,
      z: s.z + vz * flight,
    };
    view.vel = { x: vx, y: vz }; // Boat.vel 是 Vector2：x=X 平面速度，y=Z 平面速度
    view.heading = Number.isFinite(s.heading) ? s.heading : boat.heading;
    view.speed = Number.isFinite(s.speed) ? s.speed : boat.speed;
    // 判定视图只该用来"读位姿"。真 Boat 的方法会访问 #私有字段，
    // 在 Object.create 出来的伪实例上调用会直接抛 "Cannot access private method"
    // （客机用护盾/加速/天使时，房主端处理 itemFx 就会踩到）。
    // 需要落到状态上的调用（特效/可见性）一律转给真船。
    view.applyFx = boat.applyFx.bind(boat);
    return view;
  }

  /** 某一层上「活着」的船（各层小游戏只跟自己那一层的船打交道） */
  #layerEntries(layer) {
    const out = [];
    for (const [id, p] of this.players) {
      if (p.layer !== layer || !p.alive) continue;
      const boat = this.boats.get(id);
      if (!boat) continue;
      out.push({
        id, boat: this.#judgeBoat(id, boat), index: this.ids.indexOf(id),
        // 第 8/9 层：跳跃高度给本层判定用（跨缺口 / 扫杆命中高度）
        footY: p.footY || 0,
      });
    }
    return out;
  }

  #footEntries() { return this.#layerEntries(0); }

  #updateFootball(dt, live = false) {
    if (!this.football) return;
    this.football.update(dt, live ? this.#footEntries() : []);
    // 房主 15Hz 广播球位姿：客机只插值，物理权威永远在房主（球不像船那样每帧上报）
    if (!live || !this.net || this.solo || !this.isHost) return;
    this.footNet -= dt;
    if (this.footNet > 0) return;
    this.footNet = 1 / 15;
    this.#netEvent({ t: 'footBall', ...this.football.snapshot() });
  }

  /**
   * 进球：球进 +X 门 = 进攻方向 +X 的那一队得分。
   * 组队模式：+1 算到最后触球的进攻方球员身上（折射/乌龙时给离球最近的进攻方），
   * 队伍总分由 UI 汇总队内两人得分；个人局保持原来的按边全给。
   */
  #onFootballGoal(side, lastTouch = null) {
    this.#towerSfx('tower_football_goal', 300);
    if (!this.teamMode) {
      const scorer = this.players.get(lastTouch);
      if (!scorer || this.football.attackDir(scorer.id, this.ids.indexOf(scorer.id)) !== side) return;
      scorer.score += 1;
      this.#trackLayerPts(scorer.id, this.football.layer, 1);
      this.football.addGoal(scorer.id);
      this.onToast('⚽ ' + scorer.name + ' 进球');
      this.#netEvent({ t: 'footGoal', id: scorer.id, side, s: scorer.score });
      this.#syncHud();
      return;
    }

    const team = side > 0 ? 'blue' : 'red';
    const mates = this.ids
      .map((id) => this.players.get(id))
      .filter((p) => p && p.team === team);
    if (!mates.length) return;
    let scorer = mates.find((p) => p.id === lastTouch) || null;
    if (!scorer) {
      const ball = this.football.ball;
      let best = Infinity;
      for (const p of mates) {
        const boat = this.boats.get(p.id);
        const d = boat ? Math.hypot(boat.pos.x - ball.x, boat.pos.z - ball.z) : Infinity;
        if (d < best) { best = d; scorer = p; }
      }
      scorer = scorer || mates[0];
    }
    scorer.score += 1;
    this.#trackLayerPts(scorer.id, this.football.layer, 1);
    this.football.addGoal(scorer.id);
    this.#contribute(scorer.id, 'goals');
    const [scoringTouch, priorTouch] = this.football.recentTouches;
    if (scoringTouch?.id === scorer.id && priorTouch
      && this.players.get(priorTouch.id)?.team === team
      && this.football.elapsed - priorTouch.at < 6
      && scorer.id === lastTouch) this.#contribute(priorTouch.id, 'assists');
    const teamName = this.teamNames[team] || (team === 'blue' ? '蓝队' : '红队');
    if (scorer.id === this.myId) this.onToast(`⚽ 为${teamName}打进一球！`);
    else this.onToast(`⚽ ${scorer.name} 为${teamName}打进一球`);
    this.#netEvent({ t: 'footGoal', id: scorer.id, side, s: scorer.score, team });
    this.#syncHud();
  }

  /** 天梯音效统一入口：音频还没解锁时静默，不打断玩法 */
  #towerSfx(key, gap = 140) {
    try { audio.play(key, { gap }); } catch { /* 音频未解锁 */ }
  }

  /** 球撞上自己的船：给一点点顿挫，让"顶到球"有手感 */
  #onFootballEvent(e) {
    if (e.type === 'boat' && e.id === this.myId && e.speed > 11) {
      this.hitStop = Math.max(this.hitStop || 0, 0.045);
      this.#towerSfx('tower_football_kick', 180);
    }
  }

  // ---------------------------------------------------------------- 第 2 层：泡泡送包子

  #updateDeliver(dt, live = false) {
    if (!this.deliver) return;
    this.deliver.update(dt, live ? this.#layerEntries(R.DELIVER.LAYER) : []);
  }

  #onDeliverScore(id, pts) {
    this.#towerSfx('tower_bun_deliver', 300);
    const p = this.players.get(id);
    if (!p) return;
    p.score += pts;
    this.#trackLayerPts(id, R.DELIVER.LAYER, pts);
    this.#contribute(id, 'deliveries');
    if (id === this.myId) this.onToast('🥟 包子送达！');
    else this.onToast(`🥟 ${p.name} 已送达包子`);
    this.#syncHud();
  }

  #onDeliverEvent(e) {
    if (!e) return;
    const name = this.players.get(e.id)?.name || '对手';
    // 2026-11-28：拾货 / 放泡泡 / 泡泡炸，各用一条专属卡通音
    if (e.type === 'grab') this.#towerSfx('tower_bun_pickup', 160);
    else if (e.type === 'fire') this.#towerSfx('tower_bubble_launch', 120);
    else if (e.type === 'pop' || e.type === 'hit') this.#towerSfx('tower_bubble_pop', 160);
    if (e.type === 'hit') this.#contribute(e.by, 'intercepts');
    if (e.type === 'grab') {
      this.floorArt.nudgeSteamer();
      if (e.id === this.myId) this.onToast('🥟 抢到包子！冲向你那端的终点门（背着会变慢）');
      else if (this.teamMode && this.players.get(e.id)?.team === this.players.get(this.myId)?.team) {
        this.onToast(`🥟 ${name} 抢到包子了，护送队友回本队终点`);
      } else this.onToast(`🥟 ${name} 抢到包子了，按 K 放泡泡拦截`);
    } else if (e.type === 'hit' && e.id === this.myId) {
      this.onToast('💥 被泡泡炸中，包子掉在原地了！');
    } else if (e.type === 'drop' && e.id === this.myId) {
      this.onToast('🥟 包子掉了，回去抢');
    }
  }

  // ---------------------------------------------------------------- 第 3 层：烫手山芋

  #updateItemRush(dt, live = false) {
    if (!this.itemRush) return;
    // 1/2/3 放道具：只有站在第 3 层才有意义。别的层留给第 4 层的雷炮去消费，
    // 不能在这里一把清掉（否则第 4 层按 1 发不出炮弹）
    const me = this.players.get(this.myId);
    if (live && this.itemQueued >= 0 && (me?.layer ?? -1) === R.ITEMRUSH.LAYER) {
      // 用 try/finally 兜底：道具释放里任何异常都不能让 itemQueued 留到下帧，
      // 否则每帧重试同一次释放 → 音效被 60ms 节流成“循环播放”，画面也像卡死。
      try {
        this.itemRush.useSlot(this.itemQueued);
      } catch (err) {
        console.error('[skytower] 道具释放失败', this.itemQueued, err);
      } finally {
        this.itemQueued = -1;
      }
    }
    this.itemRush.update(dt, live ? this.#layerEntries(R.ITEMRUSH.LAYER) : []);
  }

  // ---------------------------------------------------------------- 第 4 层：双船打 BOSS

  #updateBossRush(dt, live = false) {
    if (!this.bossRush) return;
    const me = this.players.get(this.myId);
    const layer = me?.layer ?? -1;
    if (this.itemQueued >= 0) {
      // 第 4 层只认 1 键（雷炮）；K 仍然是冲刺，冲刺撞 BOSS 伤害翻倍
      if (live && layer === R.BOSSRUSH.LAYER && this.itemQueued === 0) {
        this.bossRush.fireCannon();
        this.#towerSfx('tower_boss_cannon', 120);
      }
      // 第 10 层：1 键放泡泡炸皇冠；第 8/9 层是人物玩法，不吃 1 键
      else if (live && this.itemQueued === 0 && layer === R.CROWN.LAYER) {
        this.crown?.fireBubble();
        this.#towerSfx('tower_bubble_launch', 120);
      }
      if (layer !== R.ITEMRUSH.LAYER) this.itemQueued = -1;
    }
    this.bossRush.update(dt, live ? this.#layerEntries(R.BOSSRUSH.LAYER) : []);
  }

  /**
   * BOSS 层计分：伤害 → 赋分，不再 1 伤害 = 1 分。
   * 60 秒满打通常 1200~2400 伤害，按 1:1 会变成二三百分，而其他层只有 20~40 分，
   * 后面几层再怎么追也追不回来。这里每 60 伤害折 1 分（用累计伤害取整，
   * 单次不到 60 的零头不会丢），层末再按伤害排名给 [6,3,1]。
   */
  #onBossRushScore(id, dmg, kind) {
    const p = this.players.get(id);
    if (!p) return;
    if (kind !== 'rank') this.#trackLayerPts(id, R.BOSSRUSH.LAYER, dmg);
    if (kind === 'rank') {
      // 层末排名分：dmg 位直接是分数
      p.score += dmg;
    } else {
      const total = this.bossRush?.damageBy.get(id) ?? dmg;
      const per = Math.max(1, R.BOSSRUSH.DMG_PER_POINT | 0);
      const want = Math.floor(total / per);
      const awarded = this.bossAwarded.get(id) || 0;
      if (want > awarded) {
        const pts = want - awarded;
        this.bossAwarded.set(id, want);
        p.score += pts;
      }
    }
    // 客机打 BOSS 的伤害只走 towerBossHit；不广播的话客机总分会一直落后。
    if (this.isHost && !this.solo) this.#netEvent({ t: 'towerScore', id, s: p.score, l: this.layerIndex });
    // 伤害数字本身已经飘在 BOSS 头上了，这里不再弹 toast 刷屏
    this.#syncHud();
  }

  #onBossRushEvent(e) {
    if (!e) return;
    const me = this.players.get(this.myId);
    if (e.type === 'start' && me?.layer === R.BOSSRUSH.LAYER) {
      this.onToast('⚡ 雷霆龙骑士：按 1 发雷炮 · K 冲刺撞 BOSS 翻倍 · 红圈亮起就闪开');
    } else if (e.type === 'finish') {
      const mine = this.bossRush.damageBy.get(this.myId) || 0;
      this.onToast(`⏱ 本层结束：你打出 ${Math.round(mine)} 点伤害`);
    }
  }

  // ---------------------------------------------------------------- 第 5 层：随机落雷

  #updateThunder(dt, live = false) {
    if (!this.thunder) return;
    this.thunder.update(dt, live ? this.#layerEntries(R.THUNDER.LAYER) : []);
  }

  /** 本层加分（每躲一波 +1、层结束按被劈次数排名 6/3/1）；返回总分给房主广播 */
  #onThunderScore(id, pts, kind) {
    const p = this.players.get(id);
    if (!p) return null;
    p.score += pts;
    if (kind !== 'rank') this.#trackLayerPts(id, R.THUNDER.LAYER, pts);
    if (kind === 'rank' && id === this.myId) {
      const order = this.thunder?.order || [];
      const rank = order.findIndex((r) => r.id === this.myId);
      if (rank >= 0) {
        this.onToast(`⚡ 落雷层结算：第 ${rank + 1} 名 · 被劈 ${order[rank].n} 次 · +${pts} 分`);
      }
    }
    this.#syncHud();
    return p.score;
  }

  #onThunderEvent(e) {
    if (!e) return;
    const me = this.players.get(this.myId);
    if (e.type === 'wave') {
      this.#towerSfx('tower_thunder_warning', 200);
      if (me?.layer === THUNDER_FLOOR) audio.play('tower_festival_drum', { gap: 400, vol: .58 });
    }
    if (e.type === 'start' && me?.layer === R.THUNDER.LAYER) {
      this.onToast('⚡ 第 5 层：棋盘落雷 · 红格预警 1.5 秒后落雷，躲到暗格，把对手撞进红格');
    } else if (e.type === 'hit' && e.id === this.myId) {
      // 被劈：给一下顿挫 + 震屏（伤害数字那套不适用，这层不掉血）
      this.hitStop = Math.max(this.hitStop || 0, 0.06);
      this.onToast(`⚡ 被雷劈了（第 ${e.n} 次）· 快换到暗格`);
    } else if (e.type === 'finish') {
      const rank = (e.order || []).findIndex((r) => r.id === this.myId);
      const mine = this.thunder?.struckOf(this.myId) || 0;
      const best = e.order?.find((r) => !r.dnf);
      if (this.thunder?.isDnf(this.myId)) {
        this.onToast('⚡ 你掉出了第 5 层 · 本层排名垫底，没有排名分');
      } else if (rank === 0) {
        this.onToast(`🏆 落雷层胜利：你只被劈 ${mine} 次`);
      } else if (best) {
        const name = this.players.get(best.id)?.name || '对手';
        this.onToast(`⚡ 落雷层结束：你被劈 ${mine} 次 · ${name} 最少（${best.n} 次）`);
      }
    }
  }

  // ---------------------------------------------------------------- 第 6 层：塔防

  #updateDefense(dt, live = false) {
    if (!this.defense) return;
    this.defense.update(dt, live ? this.#layerEntries(R.DEFENSE.LAYER) : []);
  }

  /** 击杀分直接进总分；层结束按队伍名次给排名分（队伍里每人都拿） */
  #onDefenseScore(id, pts, kind) {
    const p = this.players.get(id);
    if (!p) return null;
    p.score += pts;
    if (kind !== 'rank') this.#trackLayerPts(id, R.DEFENSE.LAYER, pts);
    // 击杀分原本只在房主本地加，客机只同步 kills Map；总分必须显式下发。
    if (this.isHost && !this.solo) this.#netEvent({ t: 'towerScore', id, s: p.score, l: this.layerIndex });
    if (kind === 'rank' && id === this.myId) {
      const teams = this.defense?.teamTotals || [];
      const idx = teams.findIndex((t) => t.ids.includes(this.myId));
      const mine = this.defense?.killsOf(this.myId) || 0;
      this.onToast(idx >= 0
        ? `🗡 塔防层结算：${teams.length > 1 ? `队伍第 ${idx + 1} 名` : '本层'} · 击杀 ${mine} 分 · +${pts}`
        : `🗡 塔防层结束：击杀 ${mine} 分`);
    }
    this.#syncHud();
    return p.score;
  }

  #onDefenseEvent(e) {
    if (!e) return;
    if (e.type === 'assist') this.#contribute(e.id, 'defenseAssists');
    const me = this.players.get(this.myId);
    if (e.type === 'start' && me?.layer === R.DEFENSE.LAYER) {
      this.onToast('🗡 第 6 层：塔防 · J 键开炮清怪，打掉最多的队伍获胜');
    } else if (e.type === 'hurt' && e.id === this.myId) {
      // 被小怪挠到：给一下顿挫就够，天梯不扣血
      this.hitStop = Math.max(this.hitStop || 0, 0.04);
    } else if (e.type === 'finish') {
      const mine = this.defense?.killsOf(this.myId) || 0;
      const teams = e.teams || [];
      if (teams.length > 1) {
        const idx = teams.findIndex((t) => t.ids.includes(this.myId));
        if (idx === 0) this.onToast(`🏆 塔防层：你的队伍第一（${teams[0].pts} 分）· 你打掉 ${mine} 分`);
        else if (idx > 0) this.onToast(`🗡 塔防层结束：你打掉 ${mine} 分 · 第一名队伍 ${teams[0].pts} 分`);
      } else if (mine > 0) {
        this.onToast(`🗡 塔防层结束：你打掉 ${mine} 分`);
      }
    }
  }

  // ---------------------------------------------------------------- 第 7 层：缩圈 · 里程

  #updateShrink(dt, live = false) {
    if (!this.shrink) return;
    this.shrink.update(dt, live ? this.#layerEntries(R.SHRINK.LAYER) : []);
  }

  /** 本层只有名次分（按队伍总里程排名 6/3/1），里程本身不给分 */
  #onShrinkScore(id, pts, kind) {
    const p = this.players.get(id);
    if (!p) return null;
    p.score += pts;
    if (kind === 'rank' && id === this.myId) {
      const teams = this.shrink?.teams || [];
      const idx = teams.findIndex((t) => t.ids.includes(this.myId));
      const mine = this.shrink?.metersOf(this.myId) || 0;
      this.onToast(idx === 0
        ? `🏆 缩圈层：你（队伍）里程第一 · ${mine}m`
        : `🌀 缩圈层结束：你跑了 ${mine}m${idx > 0 && teams[0] ? ` · 第一名 ${teams[0].n}m` : ''}`);
    }
    this.#syncHud();
    return p.score;
  }

  #onShrinkEvent(e) {
    if (!e) return;
    const me = this.players.get(this.myId);
    if (e.type === 'start' && me?.layer === R.SHRINK.LAYER) {
      this.onToast('🌀 第 7 层：缩圈 · 漂移/直线都算里程，跑得多的队伍获胜');
    } else if (e.type === 'fall' && e.id === this.myId) {
      // 掉下去：一顿顿挫 + 复活无敌，位置与扣分在 shrink 里已经处理
      this.hitStop = Math.max(this.hitStop || 0, 0.07);
      const p = this.players.get(this.myId);
      if (p) p.invuln = Math.max(p.invuln || 0, R.SHRINK.RESPAWN_INVULN);
      this.onToast(`🌀 被挤出安全圈！扣 ${R.SHRINK.FALL_PENALTY}m · 抓回圈内继续跑`);
    } else if (e.type === 'finish') {
      const mine = this.shrink?.metersOf(this.myId) || 0;
      const teams = e.teams || [];
      const idx = teams.findIndex((t) => t.ids.includes(this.myId));
      if (teams.length > 1 && idx > 0) {
        this.onToast(`🌀 缩圈层结束：你跑了 ${mine}m · 第一名队伍 ${teams[0].n}m`);
      }
    }
  }

  // ---------------------------------------------------------------- 第 8 层：云端射击馆

  #updateDrop(dt, live = false) {
    if (!this.drop) return;
    this.drop.update(dt, live ? this.#layerEntries(R.DROP.LAYER) : []);
  }

  #onDropScore(id, pts, kind) {
    const p = this.players.get(id);
    if (!p) return null;
    // 和赛艇落水同口径：扣分可以扣成负数，结算明细也记负数
    p.score += pts;
    if (kind !== 'rank') this.#trackLayerPts(id, R.DROP.LAYER, pts);
    if (kind === 'rank' && id === this.myId) {
      const st = this.drop?.hudState();
      if (st) {
        this.onToast(`🎯 云端射击馆结算：命中 ${st.hits} · 命中率 ${Math.round((st.acc || 0) * 100)}% · 本层名次分 +${pts}`);
      }
    }
    this.#syncHud();
    return p.score;
  }

  #onDropEvent(e) {
    if (!e) return;
    const me = this.players.get(this.myId);
    if (e.type === 'start' && me?.layer === R.DROP.LAYER) {
      this.onToast('🎯 第 8 层：云端射击馆 · 鼠标瞄准 / 左键或 J 射击 · 星星1 / 金桃2 / 星核3 · 打中炸弹 -1 并被震退');
    } else if (e.type === 'swing') {
      if (e.id !== this.myId) this.#playFootAction(e.id, 'attack');
    } else if (e.type === 'hit') {
      if (e.id !== this.myId) this.#playFootAction(e.id, 'attack');
      if (e.id === this.myId) {
        this.hitStop = Math.max(this.hitStop || 0, 0.035);
        if (e.kind === 'bomb') this.onToast('💥 打中炸弹 -1 · 被震退！');
      }
    } else if (e.type === 'fall') {
      if (e.id === this.myId) {
        // 复活锁由 #finishFootFall 在坠落动画播完后统一加
        this.onToast(`💧 掉下射击台 -${R.DROP.FALL_PENALTY} · 坠落动画后回自己的射击台`);
      } else if (e.respawn) {
        // 其他端也能看到这个人掉下去（否则只有他自己在掉，画面不一致）
        this.#beginFootFall(e.id, this.boats.get(e.id), e.respawn);
      }
    } else if (e.type === 'finish') {
      const st = this.drop?.hudState();
      if (st) {
        this.onToast(`🎯 云端射击馆结束：命中 ${st.hits} · 命中率 ${Math.round((st.acc || 0) * 100)}%（本层排名已结算）`);
      }
    }
  }

  // ---------------------------------------------------------------- 第 9 层：断桥环跑

  #updateBridge(dt, live = false) {
    if (!this.bridge) return;
    this.bridge.update(dt, live ? this.#layerEntries(R.BRIDGE.LAYER) : []);
  }

  #onBridgeScore(id, pts, kind) {
    const p = this.players.get(id);
    if (!p) return null;
    // 和赛艇落水同口径：扣分可以扣成负数，结算明细也记负数
    p.score += pts;
    if (kind !== 'rank') this.#trackLayerPts(id, R.BRIDGE.LAYER, pts);
    if (kind === 'rank' && id === this.myId) {
      const st = this.bridge?.hudState();
      if (st) this.onToast(`🏁 断桥环跑结算：${st.laps} 圈 · 本层名次分 +${pts}`);
    }
    this.#syncHud();
    return p.score;
  }

  #onBridgeEvent(e) {
    if (!e) return;
    const me = this.players.get(this.myId);
    if (e.type === 'start' && me?.layer === R.BRIDGE.LAYER) {
      this.onToast('🏁 第 9 层：每 1/4 圈 +1 · 整圈 +2 · 掉下去 -10 回检查点');
    } else if (e.type === 'cp' && e.id === this.myId && e.lap) {
      this.onToast(`🏁 完成第 ${e.laps} 圈 · 跑动分 +${e.pts}`);
    } else if (e.type === 'sweep' && e.id === this.myId) {
      this.onToast('🌀 被风车扇叶打飞！');
    } else if (e.type === 'fall') {
      if (e.id === this.myId) {
        // 复活锁由 #finishFootFall 在坠落动画播完后统一加
        this.onToast(`💧 掉下跑道 -${R.BRIDGE.FALL_PENALTY} · 坠落动画后回上一检查点`);
      } else if (e.respawn) {
        // 其他端也能看到这个人掉下去（否则只有他自己在掉，画面不一致）
        this.#beginFootFall(e.id, this.boats.get(e.id), e.respawn);
      }
    } else if (e.type === 'finish') {
      const st = this.bridge?.hudState();
      if (st) this.onToast(`🏁 断桥环跑结束：${st.laps} 圈 · ${st.passed} 个检查点`);
    }
  }

  // ---------------------------------------------------------------- 第 10 层：加冕仪式

  #updateCrown(dt, live = false) {
    if (!this.crown) return;
    this.crown.update(dt, live ? this.#layerEntries(R.CROWN.LAYER) : []);
  }

  #onCrownScore(id, pts, kind) {
    const p = this.players.get(id);
    if (!p) return null;
    p.score += pts;
    if (kind === 'crown') {
      this.#trackLayerPts(id, R.CROWN.LAYER, 1);
      this.#contribute(id, 'crowns');
    }
    this.#syncHud();
    return p.score;
  }

  #onCrownEvent(e) {
    if (!e) return;
    const me = this.players.get(this.myId);
    if (e.type === 'start' && me?.layer === R.CROWN.LAYER) {
      this.onToast(this.teamMode ? '👑 护送持冠队友加冕 · 敌人进圈会暂停进度' : '👑 抢皇冠回自己的加冕区 · 累计站满 3 秒');
    } else if (e.type === 'grab' && e.id === this.myId) {
      this.onToast('👑 抢到皇冠！冲回自家加冕区（持冠变慢、不能冲刺）');
    } else if (e.type === 'drop' && e.id === this.myId) {
      this.onToast('💥 皇冠被打掉了 · 2 秒后才能再抢');
    } else if (e.type === 'crown' && e.id === this.myId) {
      this.onToast(`👑 加冕成功！+${R.CROWN.SCORE_CROWN} 分（第 ${e.n} 次）`);
    } else if (e.type === 'finish') {
      const st = this.crown?.hudState();
      if (st) {
        this.onToast(st.mine >= st.foe
          ? `🏆 加冕仪式：我方加冕 ${st.mine} 次获胜`
          : `👑 加冕仪式结束：我方 ${st.mine} 次 · 对方 ${st.foe} 次`);
      }
    }
  }

  #onItemRushScore(id, pts, kind) {
    const p = this.players.get(id);
    if (!p) return;
    p.score += pts;
    this.#trackLayerPts(id, R.ITEMRUSH.LAYER, pts);
    if (kind === 'pass') this.#contribute(id, 'passes');
    // 客机传球 / 被炸的分数由房主 tally；必须把绝对值同步回去，
    // 否则客机 HUD 只涨/掉本层次数，总分不动。
    if (this.isHost && !this.solo) this.#netEvent({ t: 'towerScore', id, s: p.score, l: this.layerIndex });
    // 只有本地玩家和"值得播报"的事件才弹 toast，否则一局下来满屏都是 +1
    if (kind === 'pass' && id === this.myId) {
      const n = this.itemRush.pass.get(id) || 0;
      if (n === 5 || n === 10 || n === 15 || n === 20) this.onToast(`🔥 已成功传球 ${n} 次`);
    }
    this.#syncHud();
  }

  #onItemRushEvent(e) {
    if (!e) return;
    if (e.type === 'start' && this.players.get(this.myId)?.layer === R.ITEMRUSH.LAYER) {
      this.onToast('💣 撞对手传弹 · 每人每颗炸弹首传 +1 · 引信 6 秒');
    } else if (e.type === 'finish') {
      const n = this.itemRush.pass.get(this.myId) || 0;
      const b = this.itemRush.boom.get(this.myId) || 0;
      this.onToast(`⏱ 本层结束：成功传球 ${n} 次 · 被炸 ${b} 次`);
    } else if (e.type === 'assign') {
      const name = this.players.get(e.id)?.name || '对手';
      this.onToast(e.id === this.myId
        ? '💣 这轮由你持弹 · 引信 6 秒，快撞对手传出去！'
        : `💣 这轮由 ${name} 持弹`);
    } else if (e.type === 'pass' && e.from === this.myId) {
      this.onToast(e.scored === false ? '🔥 已传出 · 这颗炸弹的传弹分已拿到' : '🔥 传弹成功 +1');
    } else if (e.type === 'pass' && e.to === this.myId) {
      this.onToast('💣 炸弹传到你手上了 · 快撞别人传出去！');
    } else if (e.type === 'boom' && e.id === this.myId) {
      this.onToast(e.shielded ? '🛡 护盾挡住了爆炸' : '💥 被炸了 -2 · 下次早点传出去');
    }
  }

  /** 记录小游戏的原始表现，层末统一换算。 */
  #trackLayerPts(id, layer, pts) {
    const p = this.players.get(id);
    if ((!this.isHost && !this.solo) || this.layerResults.has(layer)
      || !p || !Number.isFinite(pts) || pts === 0) return;
    p.layerPts.set(layer, (p.layerPts.get(layer) || 0) + pts);
  }

  #contribute(id, key) {
    if (!this.teamMode || (!this.isHost && !this.solo) || !this.players.has(id)) return;
    const counts = this.contributions.get(id) || {};
    counts[key] = (counts[key] || 0) + 1;
    this.contributions.set(id, counts);
  }

  #settleLayer(layer) {
    if (this.layerResults.has(layer)) return;
    const players = this.ids.map((id) => {
      const p = this.players.get(id);
      return {
        id, team: p.team,
        raw: layer === R.SHRINK.LAYER ? this.shrink.metersOf(id) : (p.layerPts.get(layer) || 0),
        penalty: this.fallPenalties.get(layer)?.get(id) || 0,
        contributions: { ...this.contributions.get(id) },
      };
    });
    this.#recordLayerResult(scoreTowerLayer(layer, players, this.teamMode));
  }

  #recordLayerResult(result, present = true) {
    const me = this.players.get(this.myId);
    const id = this.teamMode ? me?.team : this.myId;
    const group = this.teamMode ? 'teams' : 'individuals';
    const row = result[group].find((entry) => entry.id === id);
    const previousTotal = this.#standing(id, group).score;
    this.layerResults.set(result.layer, result);
    this.#updateStandings(this.individualStandings, result.individuals, result.layer);
    this.#updateStandings(this.teamStandings, result.teams, result.layer);
    if (row && present) {
      this.layerReceipt = {
        layer: result.layer, gain: row.score, previousTotal,
        total: this.#standing(id, group).score, at: this.fightTime,
      };
    }
  }

  #updateStandings(table, rows, layer) {
    for (const row of rows) {
      const standing = table.get(row.id) || { score: 0, wins: 0, layerPts: {}, contributions: {} };
      standing.score += row.score;
      if (row.place === 1) standing.wins++;
      standing.layerPts[layer] = row.score;
      if (row.contributions) standing.contributions = row.contributions;
      table.set(row.id, standing);
    }
  }

  #standing(id, group = 'individuals') {
    const table = group === 'teams' ? this.teamStandings : this.individualStandings;
    return table.get(id) || { score: 0, wins: 0, layerPts: {}, contributions: {} };
  }

  #rankedPlayers() {
    return [...this.players.values()].map((p) => ({ ...p, ...this.#standing(p.id) }))
      .sort((a, b) => b.score - a.score || b.wins - a.wins || b.layer - a.layer);
  }

  #rankedTeams(players) {
    return ['blue', 'red'].flatMap((team) => {
      const members = players.filter((p) => p.team === team);
      if (!members.length) return [];
      return [{
        team, name: this.teamNames[team] || (team === 'blue' ? '蓝队' : '红队'),
        ...this.#standing(team, 'teams'),
        ids: members.map((p) => p.id),
        topLayer: Math.max(...members.map((p) => p.layer)),
        falls: members.reduce((total, p) => total + p.falls, 0),
        members,
        topPlayer: members[0],
      }];
    }).sort((a, b) => b.score - a.score || b.wins - a.wins || b.topLayer - a.topLayer);
  }

  #gloryWinnerIds() {
    const players = this.#rankedPlayers();
    if (this.teamMode) return this.#rankedTeams(players)[0]?.ids || [];
    return players[0] ? [players[0].id] : [];
  }

  /**
   * 保底金球外观：神像实体球还没建好时（极早退出/加载失败）才用。
   * 正常路径是神像手里那颗球本体脱手，不再另造一颗。
   */
  #buildGloryOrbMesh() {
    const group = new THREE.Group();
    group.name = 'crown-glory-fly-orb';
    group.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 20, 14),
        new THREE.MeshBasicMaterial({ color: 0xffefb0, transparent: true, opacity: 0.95 }),
      ),
      new THREE.Mesh(
        new THREE.SphereGeometry(0.4, 20, 14),
        new THREE.MeshBasicMaterial({
          color: 0xffd05a, transparent: true, opacity: 0.18,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      ),
      new THREE.Mesh(
        new THREE.SphereGeometry(0.62, 20, 14),
        new THREE.MeshBasicMaterial({
          color: 0xffb52e, transparent: true, opacity: 0.06,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      ),
    );
    this.scene.add(group);
    return group;
  }

  /**
   * 组队时多出来的金球：按神像手里那颗的造型复制一份。
   * 几何体/材质单独 clone，收场时可安全 dispose，不牵连真球的共享资源。
   */
  #cloneGloryOrbMesh(src) {
    if (!src) return this.#buildGloryOrbMesh();
    const group = src.clone(true);
    group.traverse((o) => {
      if (o.geometry) o.geometry = o.geometry.clone();
      if (o.material) {
        const wasArray = Array.isArray(o.material);
        const list = wasArray ? o.material : [o.material];
        const copies = list.map((m) => m?.clone?.() || m);
        o.material = wasArray ? copies : copies[0];
      }
    });
    this.scene.add(group);
    return group;
  }

  /**
   * 第 10 层结束：神像手里的金球本体脱手，缓慢飘向本场冠军。
   * 单人/房主/客机都走同一套本地演出，客机不额外发网络消息。
   */
  #startGloryCut(ids = this.#gloryWinnerIds()) {
    // 一次性过场：客机的 done 广播可能重发，不能让球"回到手里"再飘一次
    if (this.gloryCutStarted) return;
    this.gloryCutStarted = true;
    this.gloryCameraT = 0;
    const winner = this.players.get(ids[0]);
    const podiumIds = this.podiumIds || (this.teamMode ? ids : this.#rankedPlayers().slice(0, 3).map((p) => p.id));
    const entries = podiumIds.flatMap((id) => {
      const player = this.players.get(id);
      if (!player) return [];
      const standing = this.#standing(id);
      let highlight = '';
      if (this.teamMode) {
        const contributions = standing.contributions;
        const labels = { goals: '进球', deliveries: '送达', assists: '助攻', intercepts: '拦截',
          defenseAssists: '塔防协攻', crowns: '加冕' };
        const best = Object.entries(labels).filter(([key]) => (contributions[key] || 0) > 0)
          .sort(([a], [b]) => contributions[b] - contributions[a])[0];
        if (best) highlight = `${best[1]} ${contributions[best[0]]}`;
      } else if (id === winner?.id) {
        const top = Object.entries(standing.layerPts).filter(([, score]) => score > 0)
          .sort(([, a], [, b]) => b - a)[0];
        if (top) highlight = `第 ${Number(top[0]) + 1} 层 · +${top[1]}`;
      }
      return [{ id, name: player.name, highlight }];
    });
    if (this.onTowerPodium && winner && entries.length) {
      const group = this.teamMode ? 'teams' : 'individuals';
      const standing = this.#standing(this.teamMode ? winner.team : winner.id, group);
      this.onTowerPodium(entries, {
        team: this.teamMode, teamName: this.teamNames[winner.team], score: standing.score,
      });
      const podiumY = towerPodiumAnchor.y + (this.teamMode ? 2 : 2.7);
      this.gloryLanding = new THREE.Vector3(towerPodiumAnchor.x, podiumY + 3.65, towerPodiumAnchor.z - .8);
    }
    const hand = this.crown?.releaseGloryOrb?.();
    if (!hand?.pos || !ids.length) {
      this.gloryCutT = 0;
      // 没有冠军时把已脱手的球收掉，别留在场景里
      if (hand?.mesh) {
        hand.mesh.parent?.remove(hand.mesh);
        this.crown?.disposeGloryOrbMesh?.();
      }
      return;
    }
    // 比结算窗口多留 1s 兜底：正常由 #finish / towerEnd 收场；
    // 万一网络消息丢了，也不会把球留在半空不动。
    this.gloryCutT = GLORY_END_TIME + 1;
    (this.gloryLanding ? ids.slice(0, 1) : ids).forEach((id, i) => {
      // 第一颗就是神像手里那颗本体，后续队员依次复制同款"脱手"
      const mesh = i === 0 && hand.mesh ? hand.mesh : this.#cloneGloryOrbMesh(hand.mesh);
      const f = {
        id,
        t: -i * 0.12,             // 组队时错开 0.12s 依次飘落
        dur: GLORY_FLY_DUR,
        from: hand.pos.clone(),
        pos: hand.pos.clone(),
        phase: i * 1.7,           // 悬停上下浮动的相位，避免同步摆动
        mesh,
        owned: mesh !== hand.mesh, // 真球由 CrownRun 统一清理，克隆球这里自收
      };
      mesh.position.copy(f.from);
      mesh.scale.setScalar(1);
      this.gloryFlights.push(f);
      this.fx?.playAttached?.(`crown-glory-fly-${id}`, 'fxBenediction',
        () => f.pos, { loop: true, scale: this.teamMode ? 0.4 : 0.55, pool: 2 });
    });
  }

  /** 金球缓慢飘落 + 头顶悬停；过场期间把船钉死，读起来像结算前的短仪式 */
  #updateGloryCut(dt, elapsed) {
    if (!this.gloryCutStarted) return;
    // 冻结所有船（含 AI）：输入已被 canControl 挡住，这里再清掉残余速度
    for (const b of this.boats.values()) {
      if (!b) continue;
      if (b.vel) { b.vel.x = 0; b.vel.y = 0; }
      b.vy = 0;
    }
    this.gloryCutT -= dt;
    this.gloryCameraT += dt;
    for (const f of this.gloryFlights) {
      const arrived = f.t >= f.dur;
      f.t += dt;
      const k = THREE.MathUtils.clamp(f.t / f.dur, 0, 1);
      // smoothstep：慢起慢停，像被托着飘过去；不再叠加高抛物线（低机位会出画）
      const e = k * k * (3 - 2 * k);
      const b = this.boats.get(f.id);
      const tx = this.gloryLanding?.x ?? (Number(b?.pos?.x) || 0);
      const ty = this.gloryLanding?.y ?? ((Number(b?.pos?.y) || 0) + 2.4);
      const tz = this.gloryLanding?.z ?? (Number(b?.pos?.z) || 0);
      // 小幅抛弧和落位弹跳，让金球看起来像接住后的实物。
      const bounceT = Math.max(0, f.t - f.dur);
      const bounce = bounceT < .42 ? Math.abs(Math.sin(bounceT * 16)) * (1 - bounceT / .42) * .48 : 0;
      const bob = k >= 1
        ? bounce + Math.sin(bounceT * 4 + f.phase) * .08 * Math.min(1, bounceT * 4)
        : Math.sin(k * Math.PI) * 1.45;
      f.pos.set(
        THREE.MathUtils.lerp(f.from.x, tx, e),
        THREE.MathUtils.lerp(f.from.y, ty, e) + bob,
        THREE.MathUtils.lerp(f.from.z, tz, e),
      );
      if (!arrived && k >= 1) {
        this.crown?.showCoronation(tx, ty - (this.crown?.deckY ?? ty), tz);
      }
      if (f.mesh) {
        f.mesh.position.copy(f.pos);
        // 慢速自转 + 轻微呼吸，飞行和悬停都保留
        f.mesh.rotation.y += dt * 0.5;
        f.mesh.scale.set(1 + bounce * .2, 1 - bounce * .27, 1 + bounce * .2);
      }
    }
    if (this.gloryCutT <= 0) this.#stopGloryFlights();
  }

  #stopGloryFlights() {
    for (const f of this.gloryFlights) {
      this.fx?.stopAttached?.(`crown-glory-fly-${f.id}`);
      if (!f.mesh) continue;
      f.mesh.parent?.remove(f.mesh);
      // 神像手里那颗本体归 CrownRun 清理，这里只收组队复制出来的球
      if (f.owned) {
        f.mesh.traverse((o) => {
          o.geometry?.dispose();
          o.material?.dispose?.();
        });
      }
      f.mesh = null;
    }
    this.gloryFlights.length = 0;
    // 不重置 gloryCutStarted：一场比赛只演一次，done 广播重发不能让球回手重播
    this.gloryCutT = 0;
  }

  #finish(sendNet = true) {
    this.#hideLayerCard();
    this.#hideLayerBanner();
    // 结算页接管画面：终局金球演出到此为止
    this.#stopGloryFlights();
    const scores = this.#rankedPlayers().map((p) => ({
      id: p.id, name: p.name, score: p.score, ai: p.ai, team: p.team,
      layer: p.layer + 1, layerPts: p.layerPts, layerWins: p.wins,
      falls: p.falls + (this.shrink?.fallsOf(p.id) || 0),
      contributions: p.contributions,
    }));
    const me = scores.find((p) => p.id === this.myId);
    const layer = Math.max(1, ...scores.map((p) => p.layer));
    const teams = this.teamMode ? this.#rankedTeams(scores) : null;
    const winnerTeam = teams?.[0]?.team || null;
    this.winner = this.gloryIds?.[0] || teams?.[0]?.ids[0] || scores[0]?.id || null;
    const won = this.teamMode ? !!me?.team && me.team === winnerTeam : this.winner === this.myId;

    const data = {
      won,
      winner: this.winner,
      score: me?.score ?? 0,
      scores,
      layer,
      mode: 'skytower',
      teamMode: this.teamMode,
      teams,
      winnerTeam,
      teamNames: this.teamNames,
      myTeam: me?.team || '',
      // 统一用时口径：房主权威计时，客机只展示这份数据，避免各自算表出现不同秒数
      elapsed: Math.max(0, Math.round(this.fightTime || 0)),
      layerMax: layerCount(),
    };
    this.onEnd(data);
    // 原来只发 winner/winnerTeam，客机收到后既算不出榜单也弹不了结算页。
    // 整份 data 一起发，客机按自己的 myId/myTeam 改 won/score 后直接 showSkyTowerEnd。
    if (sendNet) this.#netEvent({ t: 'towerEnd', winner: this.winner, winnerTeam, data });
    // towerEnd 只是透明转发给客机；towerResult 由服务器专门处理（房主一份，每局一次）
    if (!this.solo && this.isHost && this.net) {
      this.net.send({
        t: 'towerResult', winner: this.winner, winnerTeam,
        scores, teams, elapsed: Math.max(1, this.fightTime || 0),
      });
    }
  }

  // ---------------------------------------------------------------- 相机

  updateCamera(camera, dt) {
    if (this.phase === 'intro' && this.cinemaCurve) {
      // 标题卡期间极缓推进，起止归零，切到飞行段不跳
      const q = 1 - Math.max(0, this.intro) / R.INTRO_TIME;
      const b = Math.sin(q * Math.PI);
      this.cinemaCurve.getPointAt(0, this.camPos);
      camera.position.set(this.camPos.x * (1 - 0.12 * b), this.camPos.y - 4 * b, this.camPos.z * (1 - 0.12 * b));
      camera.lookAt(0, 62 + 42 * b, 0);
      return true;
    }
    if (this.phase === 'cinema' && this.cinemaCurve) {
      const p = 1 - Math.max(0, this.cinema) / R.CINEMA_TIME;
      const u = p * p * (3 - 2 * p);
      this.cinemaCurve.getPointAt(Math.min(0.999, u), this.camPos);
      camera.position.copy(this.camPos);
      // 注视点：前段看塔顶，后段转向自己的船
      const me = this.localBoat;
      const k = Math.max(0, Math.min(1, (p - 0.68) / 0.32));
      this.camLook.set(
        (me ? me.pos.x : 0) * k,
        (70 + p * 70) * (1 - k) + (me ? me.pos.y + 1.2 : 1.2) * k,
        (me ? me.pos.z : 0) * k,
      );
      camera.lookAt(this.camLook);
      return true;
    }
    // 每层预览围绕本层目标，开赛后由原有镜头接管。
    if (this.phase === 'fight' && this.layerPhase === 'cutscene') {
      setTowerPreviewCamera(camera, this.layerIndex, this.cutsceneLeft, this.camLook);
      return true;
    }
    if (this.phase === 'end' && this.gloryFlights.length) {
      if (this.gloryLanding) {
        if (this.gloryCameraT >= GLORY_FLY_DUR + .24) return false;
        const t = THREE.MathUtils.smoothstep(this.gloryCameraT, 0, GLORY_FLY_DUR);
        const flight = this.gloryFlights[0];
        this.camLook.copy(flight.pos).lerp(this.gloryLanding, t * .36);
        camera.up.set(0, 1, 0);
        camera.position.set(this.camLook.x + 12 * (1 - t), this.camLook.y + 4 + t * 1.5,
          this.camLook.z - 15 - t * 3);
        camera.lookAt(this.camLook);
        return true;
      }
      this.camLook.set(0, 0, 0);
      let count = 0;
      for (const flight of this.gloryFlights) {
        const boat = this.boats.get(flight.id);
        if (!boat) continue;
        this.camLook.add(boat.pos);
        count++;
      }
      if (count) {
        this.camLook.divideScalar(count);
        let spread = 0;
        for (const flight of this.gloryFlights) {
          const boat = this.boats.get(flight.id);
          if (boat) spread = Math.max(spread, boat.pos.distanceTo(this.camLook));
        }
        const t = THREE.MathUtils.smoothstep(this.gloryCameraT, 0, GLORY_END_TIME);
        const angle = .90 - t * .75;
        const distance = 12 + spread * 2.5 + (1 - t) * 5;
        this.camLook.y += 2.4 + (1 - t) * 2;
        camera.up.set(0, 1, 0);
        camera.position.set(this.camLook.x + Math.cos(angle) * distance,
          this.camLook.y + 5 + (1 - t) * 5, this.camLook.z + Math.sin(angle) * distance);
        camera.lookAt(this.camLook);
        return true;
      }
    }
    // 第 8 层：第一人称固定射击台。
    // 相机放在角色眼睛高度，朝向塔外 + 固定仰角；本地角色已被隐藏。
    if (this.phase === 'fight' && this.layerPhase === 'round'
      && this.footLayer === R.DROP.LAYER && this.drop) {
      const me = this.players.get(this.myId);
      if (me?.layer === R.DROP.LAYER && me.footOn) {
        // 坠落演出：切到第三人称俯视，拍自己的角色掉下去
        if (me.footFall) {
          const f = me.footFall;
          const roll = Math.sin(f.t * 3.4) * 0.12;
          camera.up.set(Math.sin(roll), Math.cos(roll), 0);
          camera.position.set(f.x, f.y + 3.0, f.z + 3.2);
          camera.lookAt(f.x, f.y + 0.4, f.z);
          return true;
        }
        const b = this.boats.get(this.myId);
        if (b) {
          const pose = this.drop.cameraPose(this.myId, b);
          camera.up.set(0, 1, 0);
          camera.position.set(pose.x, pose.y, pose.z);
          camera.lookAt(pose.lx, pose.ly, pose.lz);
          return true;
        }
      }
    }
    // 第 8/9 层沿用普通追尾镜头（和赛艇其他层一致）：
    // 这里不再接管 updateCamera，交给 Game 的 CameraRig 跟人物/船体。
    return false;
  }

  /** 竞技场看台比分牌：天梯用「累计分 + 当前层 + 背包载重」代替 1v1 血量 */
  getScoreboard() {
    const me = this.players.get(this.myId);
    if (!me) return null;
    const foe = this.#rankedPlayers().find((p) => p.id !== this.myId && (!this.teamMode || p.team !== me.team));
    return {
      myName: this.teamMode ? (this.teamNames[me.team] || me.name) : me.name,
      foeName: this.teamMode ? (this.teamNames[foe?.team] || '对手') : (foe?.name || '对手'),
      myScore: this.teamMode ? this.#standing(me.team, 'teams').score : this.#standing(me.id).score,
      foeScore: this.teamMode ? this.#standing(foe?.team, 'teams').score : (foe?.score ?? 0),
      myHp: me.cargo.length / R.CARGO_MAX,
      foeHp: (foe?.cargo.length ?? 0) / R.CARGO_MAX,
      round: (me.layer ?? 0) + 1,
      phase: this.phase === 'fight' ? 'fight' : 'countdown',
    };
  }

  // ---------------------------------------------------------------- HUD

  #syncHud() {
    const me = this.players.get(this.myId);
    const cargoValue = (me?.cargo || []).reduce((s, c) => s + c.type.value, 0);
    this.hud = {
      mode: 'skytower',
      // 逐层赛制：顶栏与进度条读「本层 60 秒」，不再读整场 15 分钟
      towerTimeLeft: Math.max(0, this.layerTimeLeft),
      towerTotalTime: R.LAYER_ROUND,
      towerUpliftOpen: this.layerPhase === 'travel',
      towerLayers: layerCount(),
      // 当前进行到第几层（全员共用的赛程层号，不是某个人的物理层）
      towerLayerNo: this.layerIndex + 1,
      towerLayerPhase: this.layerPhase,
      towerLayerName: R.LAYER_INFO[this.layerIndex]?.name || `第 ${this.layerIndex + 1} 层`,
      towerLayerRule: R.LAYER_INFO[this.layerIndex]?.rule || '',
      towerLayerTip: towerFloorTips[this.layerIndex] || '',
      towerNextLayerName: R.LAYER_INFO[this.layerIndex + 1]?.name || '',
      towerLayerAscending: this.layerPhase === 'travel' && !!this.localBoat?.liftRide,
      towerReceiptTeamMode: this.teamMode,
      towerLayerReceipt: this.layerReceipt && this.layerReceipt.layer >= this.layerIndex - 1
        ? { ...this.layerReceipt, age: this.fightTime - this.layerReceipt.at + (this.gloryCameraT || 0) } : null,
      towerStartTip: this.layerPhase === 'round' && this.layerTimeLeft >= R.LAYER_ROUND - 3.5,
      towerSettledLayers: (this.teamMode ? this.#standing(me?.team, 'teams') : this.#standing(this.myId)).layerPts,
      towerWaitLeft: Math.max(0, this.layerWaitLeft),
      towerCutsceneLeft: Math.max(0, this.cutsceneLeft),
      // 组队赛制（暂未开放）时 HUD 右上角的队伍对抗条读这两个字段
      towerTeamNames: this.teamNames,
      towerScore: this.#standing(this.myId).score,
      towerTeamScores: Object.fromEntries(['blue', 'red'].map((team) =>
        [team, this.#standing(team, 'teams').score])),
      towerCargo: me?.cargo.length ?? 0,
      towerCargoValue: cargoValue,
      towerLayer: this.layerIndex + 1,
      towerEnergy: (me?.energy ?? 0) / R.DASH_ENERGY_MAX,
      towerOverheat: (me?.overheat ?? 0) > 0,
      towerCount: (this.phase === 'countdown') ? Math.max(0, this.countdown) : 0,
      towerPlayers: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, ai: p.ai, me: p.id === this.myId,
        team: p.team || '',
        style: p.style || null,
        score: this.#standing(p.id).score, layer: p.layer + 1, cargo: p.cargo.length,
        goals: this.football?.goals.get(p.id) || 0,
        deliver: this.deliver?.scores.get(p.id) || 0,
        // 第 3 层：成功传球 / 被炸次数（客机这两个 Map 由 towerBombPass/towerBombBoom 增量维护）
        passes: this.itemRush?.pass.get(p.id) || 0,
        booms: this.itemRush?.boom.get(p.id) || 0,
        dmg: Math.round(this.bossRush?.damageBy.get(p.id) || 0),
        // 第 5 层：被劈中次数（越少越好，榜单直接读它）；dnf = 掉出平台
        struck: this.thunder?.struckOf(p.id) || 0,
        dnf: this.thunder?.isDnf(p.id) || false,
        // 第 6 层：击杀积分
        kills: this.defense?.killsOf(p.id) || 0,
        // 第 7 层：累计里程（米）与掉圈次数
        meters: this.shrink?.metersOf(p.id) || 0,
        // 第 8 层：命中数；第 9 层：完成圈数
        goods: this.drop?.hitsOf(p.id) || 0,
        dropPts: this.drop?.pointsOf(p.id) || 0,
        laps: this.bridge?.lapsOf(p.id) || 0,
        falls: p.layer === R.BRIDGE.LAYER ? (this.bridge?.fallsOf(p.id) || 0)
          : p.layer === R.DROP.LAYER ? (this.drop?.fallsOf(p.id) || 0)
            : (this.shrink?.fallsOf(p.id) || 0),
        // 第 10 层：个人加冕次数
        crowns: this.crown?.playerCounts.get(p.id) || 0,
      })).sort((a, b) => b.score - a.score),
      // 第 1 层水球赛：球在场上的位置（HUD 之后要做小地图/球指示器时直接用）
      towerFootBall: this.football
        ? { x: +this.football.ball.x.toFixed(1), z: +this.football.ball.z.toFixed(1) }
        : null,
      // 站在第 1 层时 HUD 换成"进球"口径（上面的层暂时还是运货）
      towerFoot: (me?.layer ?? 0) === 0 && !!this.football,
      towerFootGoals: this.football?.goals.get(this.myId) || 0,
      // 第 2 层：谁背着包子 + 我自己是不是持货者
      towerDeliver: (me?.layer ?? 0) === R.DELIVER.LAYER && !!this.deliver,
      towerCarrier: this.deliver?.carrierId || null,
      towerCarrierName: this.deliver?.carrierId
        ? (this.players.get(this.deliver.carrierId)?.name || '对手') : '',
      towerICarry: this.deliver?.carrierId === this.myId,
      towerDeliverScore: this.deliver?.scores.get(this.myId) || 0,
      // 第 3 层烫手山芋：道具栏沿用道具赛那三条槽（键位 1/2/3），
      // 本层战绩单独给「箱子 / 命中」两项，主分是箱子
      // 第 4 层：双船打 BOSS（HUD 换成伤害口径，顶部第三格 = 本层伤害）
      towerBoss: (me?.layer ?? 0) === R.BOSSRUSH.LAYER && !!this.bossRush,
      towerBossHp: this.bossRush?.boss
        ? Math.max(0, this.bossRush.boss.hp / this.bossRush.boss.maxHp) : 0,
      towerBossDmg: Math.round(this.bossRush?.damageBy.get(this.myId) || 0),
      towerBossLeft: Math.ceil(Math.max(0, this.bossRush?.timeLeft ?? 0)),
      towerBossEnraged: !!this.bossRush?.enraged,
      towerRush: (me?.layer ?? 0) === R.ITEMRUSH.LAYER && !!this.itemRush,
      towerRushLeft: Math.ceil(Math.max(0, this.itemRush?.timeLeft ?? 0)),
      towerRushPass: this.itemRush?.pass.get(this.myId) || 0,
      towerRushBoom: this.itemRush?.boom.get(this.myId) || 0,
      towerRushCarry: !!this.itemRush && this.itemRush.bomb.holder === this.myId,
      towerRushHolder: this.itemRush?.bomb.holder || null,
      towerRushHolderName: this.itemRush?.bomb.holder
        ? (this.players.get(this.itemRush.bomb.holder)?.name || '对手') : '',
      towerRushFuse: Math.max(0, this.itemRush?.bomb.fuse ?? 0),
      // 第 5 层落雷竞技：本层口径 = 被劈次数（越少越好）+ 下一波倒计时
      towerThunder: (me?.layer ?? 0) === R.THUNDER.LAYER && !!this.thunder,
      towerThunderLeft: Math.ceil(Math.max(0, this.thunder?.timeLeft ?? 0)),
      towerThunderNext: Math.max(0, this.thunder?.nextIn ?? 0),
      towerThunderMine: this.thunder?.struckOf(this.myId) || 0,
      towerThunderWave: this.thunder?.wave || 0,
      towerThunderLeader: this.thunder?.leaderId?.() || null,
      // 第 6 层塔防：击杀积分 + 剩余时间
      towerDefense: (me?.layer ?? 0) === R.DEFENSE.LAYER && !!this.defense,
      towerDefenseLeft: Math.ceil(Math.max(0, this.defense?.timeLeft ?? 0)),
      towerDefenseKills: this.defense?.killsOf(this.myId) || 0,
      towerDefenseWave: this.defense?.wave || 0,
      // 开炮热量（复用赛艇主炮的过热口径）
      towerDefenseHeat: this.defense?.weapons.get(this.myId)?.heatRatio ?? 0,
      // 第 7 层缩圈 · 里程：本层口径 = 累计米数 + 当前安全圈半径
      towerShrink: (me?.layer ?? 0) === R.SHRINK.LAYER && !!this.shrink,
      towerShrinkLeft: Math.ceil(Math.max(0, this.shrink?.timeLeft ?? 0)),
      towerShrinkMeters: this.shrink?.metersOf(this.myId) || 0,
      towerShrinkRing: +(this.shrink?.ringR ?? 0).toFixed(1),
      towerShrinkFalls: this.shrink?.fallsOf(this.myId) || 0,
      towerShrinkLeader: this.shrink?.leaderId?.() || null,
      // 第 8 层云端射击馆：命中数 / 得分 / 命中率 / 掉落次数
      towerDrop: (me?.layer ?? 0) === R.DROP.LAYER && !!this.drop,
      towerDropLeft: Math.ceil(Math.max(0, this.drop?.timeLeft ?? 0)),
      towerDropHits: this.drop?.hitsOf(this.myId) || 0,
      towerDropPts: this.drop?.pointsOf(this.myId) || 0,
      towerDropShots: this.drop?.shotsOf(this.myId) || 0,
      towerDropAcc: this.drop?.accuracyOf(this.myId) || 0,
      towerDropFalls: this.drop?.fallsOf(this.myId) || 0,
      // 第 9 层断桥环跑：圈数 / 下一个检查点 / 跑动分
      towerBridge: (me?.layer ?? 0) === R.BRIDGE.LAYER && !!this.bridge,
      towerBridgeLeft: Math.ceil(Math.max(0, this.bridge?.timeLeft ?? 0)),
      towerBridgeLaps: this.bridge?.lapsOf(this.myId) || 0,
      towerBridgeCp: this.bridge?.cpOf(this.myId) || 0,
      towerBridgePassed: this.bridge?.cpCountOf(this.myId) || 0,
      towerBridgePts: this.bridge?.pointsOf(this.myId) || 0,
      towerBridgeFalls: this.bridge?.fallsOf(this.myId) || 0,
      // 第 10 层加冕仪式：双方次数 / 持冠者 / 加冕读条
      towerCrown: (me?.layer ?? 0) === R.CROWN.LAYER && !!this.crown,
      towerCrownMine: this.crown?.counts[this.#sideOf(this.myId)] || 0,
      towerCrownFoe: this.crown?.counts[1 - this.#sideOf(this.myId)] || 0,
      towerCrownHolder: this.crown?.holder || null,
      towerCrownHolderName: this.crown?.holder
        ? (this.players.get(this.crown.holder)?.name || '对手') : '',
      towerCrownCarry: !!this.crown && this.crown.isHolder(this.myId),
      towerCrownCharge: this.crown?.chargeRatio() ?? 0,
      towerCrownContested: this.crown?.contested ?? false,
      towerCrownAlly: !!(this.teamMode && this.crown?.holder
        && this.#sideOf(this.crown.holder) === this.#sideOf(this.myId)),
      towerCrownLeft: Math.ceil(Math.max(0, this.crown?.timeLeft ?? 0)),
      towerCrownLock: Math.max(0, (this.crown?.crownLock.get(this.myId) || 0) - (this.crown?.elapsed ?? 0)),
      // UI 只在天梯第 3 层才显示这三格（见 ui.js 的 d.towerRush 判断）
      items: this.itemRush
        ? this.itemRush.items.myItems.map((it) => (it ? ITEM_DEFS[it] : null))
        : null,
      shield: (this.boats.get(this.myId)?.shieldTimer ?? 0) > 0
        ? this.boats.get(this.myId).shieldTimer : 0,
      ink: this.itemRush?.items ? Math.max(0, this.itemRush.items.inkTimer) : 0,
    };
  }

  hudData() {
    this.#syncHud();
    return this.hud;
  }

  // ---------------------------------------------------------------- 网络（联机同步）

  #netEvent(detail) {
    if (!this.net || this.solo) return;
    this.net.send(detail);
  }

  handleNet(e) {
    if (!e || this.finished) return;
    const eventLayer = towerEventLayer(e.t);
    if (eventLayer !== null && eventLayer < this.layerIndex) return;
    if (this.isHost && eventLayer !== null
      && (eventLayer !== this.layerIndex || this.layerPhase !== 'round')) return;
    if (e.t === 'towerDash') {
      const p = this.players.get(e.id);
      if (p) { p.energy = e.e; p.overheat = e.oh; }
    } else if (e.t === 'towerScore') {
      if (this.isHost || (Number.isInteger(e.l) && e.l !== this.layerIndex)) return;
      const p = this.players.get(e.id);
      if (p) p.score = e.s;
    } else if (e.t === 'towerCrownScore') {
      if (this.isHost || this.layerIndex !== R.CROWN.LAYER || this.layerPhase !== 'round') return;
      // 客机：加冕 +8 分跟着房主的总分走（先同步分数，再交给 crown 处理次数/事件）
      const p = this.players.get(e.id);
      if (p && Number.isFinite(e.s)) p.score = e.s;
      this.crown?.applyNet(e);
    } else if (e.t === 'towerOpen') {
      if (this.isHost || e.layer !== this.layerIndex || this.layerPhase === 'done') return;
      this.#applyRemoteUplift(e.layer);
    } else if (e.t === 'towerLayer') {
      // 客机：房主权威的逐层状态（等待 / 过场 / 比赛 / 上楼 / 结算）
      this.#applyLayerState(e);
    } else if (e.t === 'towerPull') {
      if (this.isHost || !Number.isInteger(e.layer)
        || e.layer < this.layerIndex || e.layer > Math.min(layerCount() - 1, this.layerIndex + 1)) return;
      // 超时没上楼：房主点名强拉，每个客户端只挪自己的船
      if (Array.isArray(e.ids) && e.ids.includes(this.myId)) {
        const p = this.players.get(this.myId);
        const boat = this.boats.get(this.myId);
        if (p && boat) {
          if ((p.layer | 0) !== (e.layer | 0)) {
            this.#teleportToLayer(this.myId, p, boat, e.layer);
          } else {
            // 本地已经在这层（只是房主没收到落地包）：必须补一条确认，
            // 否则房主那边的楼层记录永远停在上层，双方层号对不上。
            this.#broadcastLand(this.myId, e.layer | 0);
          }
        }
      }
    } else if (e.t === 'towerLand') {
      // 别人落地：只同步逻辑层，位置由各端自己的物理/状态同步负责
      const p = this.players.get(e.id);
      const layer = Math.max(0, Math.min(layerCount() - 1, e.layer | 0));
      if (!p || layer < p.layer || layer > this.layerIndex + 1) return;
      if (layer > p.layer) this.fall.cancel(e.id);
      if (layer === R.CROWN.LAYER) this.#hideTopLayerSpire();
      if (p) p.layer = layer;
      const b = this.boats.get(e.id);
      if (b && e.id !== this.myId) b.skyLayer = layer;
    } else if (e.t === 'towerEnd') {
      // towerEnd 是房主的结算广播；房主自己不接受别人发来的结算（避免客机抢先定分）
      if (this.isHost && !this.solo) return;
      // 房主结算完成：客机也必须停表、收卡并弹出同一份结算页。
      this.winner = e.winner;
      if (this.finished) return;
      this.finished = true;
      this.phase = 'end';
      this.layerPhase = 'done';
      this.endTimer = 0;
      this.#hideLayerCard();
      this.#hideLayerBanner();
      // 房主的结算页已经弹出：客机的金球过场同步收掉
      this.#stopGloryFlights();
      if (e.data) {
        const me = this.players.get(this.myId);
        const d = { ...e.data };
        // 胜负与自己的分数要按本端玩家重算，不能照抄房主的 won/score。
        d.won = d.teamMode
          ? (!!me?.team && me.team === d.winnerTeam)
          : this.myId === (d.winner ?? e.winner);
        if (me) {
          // 分数与各层明细一律以房主那份为准：客机本地可能有同步延迟，
          // 不能让两端结算页出现不同分数 / 不同掉落次数。
          const mine = (d.scores || []).find((s) => s.id === this.myId);
          if (mine) {
            d.score = mine.score;
          } else {
            d.score = this.#standing(me.id).score;
          }
          d.myTeam = me.team || '';
        }
        this.onEnd(d);
      } else {
        // 兼容旧房主（只发 winner/winnerTeam）：本地按自己的玩家表补算，不再回发
        this.#finish(false);
      }
    } else if (e.t === 'towerFallReq') {
      // 客机先发现出界：房主用客机同一份 payload 建权威状态，再回广播 Start。
      // f 保持一致，客机收到后只确认、不重播（见 SkyTowerFall.applyStart）。
      if (!this.isHost || this.solo) return;
      const p = this.players.get(e.id);
      if (!p || !p.alive || p.layer !== e.layer
        || this.layerIndex !== e.layer || this.phase !== 'fight') return;
      if (this.fall.has(e.id)) return;
      this.fall.announceStart(this.fall.start({
        id: e.id, f: e.f, layer: e.layer | 0,
        x: e.x, y: e.y, z: e.z, vx: e.vx, vz: e.vz, h: e.h,
        safe: e.safe, duration: e.duration,
      }, false));
    } else if (e.t === 'towerFallStart') {
      // 房主是唯一权威，自己不接收别处的 Start
      if (!this.isHost && this.players.get(e.id)?.layer === e.layer) this.fall.applyStart(e);
    } else if (e.t === 'towerFallEnd') {
      // 回场只认房主 End：客机绝不自己决定落点
      if (!this.isHost && this.players.get(e.id)?.layer === e.layer) this.fall.applyEnd(e);
    } else if (e.t === 'footBall') {
      if (e.hit) {
        // 客机的"我撞到球了"补报：只让房主接受，其他客机忽略（否则会把球画乱）。
        // 用 footBall 老白名单消息，Render 服务端零改动。
        const p = this.players.get(e.id);
        if (!p || p.layer !== 0 || this.layerIndex !== 0 || this.layerPhase !== 'round') return;
        if (this.isHost && this.football?.applyHitRequest(e, this.boats.get(e.id))) {
          this.footNet = 0; // 立刻把踢完的球发回去，不等 15Hz 下一拍
        }
        return;
      }
      // 客机：不跑物理，只跟房主快照（球是全场唯一的动态刚体）
      if (this.layerIndex === 0 && this.layerPhase === 'round') this.football?.applyRemote(e);
    } else if (e.t === 'deliverGrab' && e.req) {
      // 客机的"我抢到包子了"补报：房主用即时上报位置复核后发权威 deliverGrab
      const p = this.players.get(e.id);
      if (!p || p.layer !== R.DELIVER.LAYER || this.layerIndex !== R.DELIVER.LAYER
        || this.layerPhase !== 'round') return;
      if (this.isHost) this.deliver?.applyGrabRequest(e, this.boats.get(e.id));
      return;
    } else if (e.t === 'deliverGrab' || e.t === 'deliverDrop' || e.t === 'bubbleSpawn' || e.t === 'bubblePop') {
      if (this.layerIndex === R.DELIVER.LAYER && this.layerPhase === 'round') this.deliver?.applyNet(e);
    } else if (e.t === 'deliverScore') {
      if (this.isHost || this.layerIndex !== R.DELIVER.LAYER || this.layerPhase !== 'round') return;
      if (!this.deliver?.applyNet(e)) return;
      const p = this.players.get(e.id);
      if (p) p.score += R.DELIVER.SCORE;
    } else if (e.t === 'footGoal') {
      if (this.layerIndex !== 0 || this.layerPhase !== 'round') return;
      const p = this.players.get(e.id);
      if (p) {
        p.score = e.s ?? (p.score + 1);
        this.football?.addGoal(e.id);
        this.onToast(`⚽ ${e.id === this.myId ? '你' : p.name} 打进一球`);
      }
    } else if (this.itemRush
      && (e.t === 'itemPick' || e.t === 'itemUse' || e.t === 'itemHeld'
        || e.t === 'itemHit' || e.t === 'itemFx' || e.t === 'itemRushEnd'
        || e.t === 'towerBombState' || e.t === 'towerBombPass' || e.t === 'towerBombBoom')) {
      // 第 3 层：道具箱消息交给本层 ItemManager，炸弹消息由本层自己处理
      this.itemRush.applyNet(e);
    } else if (this.bossRush && (e.t === 'towerBossState' || e.t === 'towerBossCast'
      || e.t === 'towerBossHit' || e.t === 'towerBossHurt' || e.t === 'towerBossEnd')) {
      // 第 4 层：BOSS 位姿/读条/输出/受击/结算
      this.bossRush.applyNet(e);
    } else if (this.thunder && (e.t === 'towerBoltWave' || e.t === 'towerBoltHit'
      || e.t === 'towerBoltEnd')) {
      // 第 5 层：落点广播 / 命中计数 / 本层结算
      this.thunder.applyNet(e);
    } else if (this.defense && (e.t === 'towerDefSpawn' || e.t === 'towerDefState'
      || e.t === 'towerDefHit' || e.t === 'towerDefHurt' || e.t === 'towerDefEnd')) {
      // 第 6 层：刷怪 / 小怪快照 / 客机命中上报 / 玩家受击 / 结算
      this.defense.applyNet(e);
    } else if (this.shrink && (e.t === 'towerShrinkState' || e.t === 'towerShrinkFall'
      || e.t === 'towerShrinkEnd')) {
      // 第 7 层：圈半径/里程快照 / 别人掉圈 / 本层结算
      this.shrink.applyNet(e);
    } else if (this.drop && typeof e.t === 'string' && e.t.startsWith('towerDrop')) {
      // 第 8 层：目标快照 / 射击上报 / 炸弹命中 / 掉落 / 结算
      this.drop.applyNet(e);
    } else if (this.bridge && typeof e.t === 'string' && e.t.startsWith('towerBridge')) {
      // 第 9 层：跑圈快照 / 检查点 / 掉落 / 结算
      this.bridge.applyNet(e);
    } else if (this.crown && typeof e.t === 'string' && e.t.startsWith('towerCrown')) {
      // 第 10 层：皇冠状态 / 抢冠 / 掉冠 / 加冕 / 结算
      this.crown.applyNet(e);
    }
  }

  respawnLocal() {}

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this._onKeyDown && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onKeyDown);
    }
    if (this._cardTimer) clearTimeout(this._cardTimer);
    this.#hideLayerCard();
    this.#hideLayerBanner();
    this.#endIntro();
    // 退出天梯时金球过场可能还在播，先收球再让 CrownRun 释放资源
    this.#stopGloryFlights();
    this.football?.dispose();
    this.deliver?.dispose();
    this.itemRush?.dispose();
    this.bossRush?.dispose();
    this.thunder?.dispose();
    this.defense?.dispose();
    this.shrink?.dispose();
    this.drop?.dispose();
    this.bridge?.dispose();
    this.crown?.dispose();
    this.fall?.dispose();
    this.scenery?.dispose();
    this.floorArt?.dispose();
    this.thunderFestival?.dispose();
    this.arena?.dispose();
    if (this.cargoGroup) {
      this.cargoGroup.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          ms.forEach((m) => m.dispose());
        }
      });
      this.scene.remove(this.cargoGroup);
    }
    if (this.depositGroup) {
      this.depositGroup.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      this.scene.remove(this.depositGroup);
    }
  }
}

export const SKY_TOWER_NET_TYPES = [
  'towerDash', 'towerScore', 'towerOpen', 'towerEnd',
  // 2026-11-27 逐层赛制：房主广播当前层/阶段/倒计时；超时强拉；每个人落地广播
  'towerLayer', 'towerPull', 'towerLand',
  // 2026-11-30 落水演出：客机补报 → 房主权威 Start → 房主 End（唯一回场信号）。
  // 服务器 RELAY_TYPES 必须同步加这三条，局域网和线上同源 /ws 都走同一张表。
  'towerFallReq', 'towerFallStart', 'towerFallEnd',
  // 第 1 层水球赛：球的位姿（房主 15Hz 广播）+ 进球
  'footBall', 'footGoal',
  // 第 2 层泡泡送包子：抢货 / 掉货 / 送达 / 泡泡生成与爆炸
  'deliverGrab', 'deliverDrop', 'deliverScore', 'bubbleSpawn', 'bubblePop',
  // 第 3 层烫手山芋：道具箱五条 + 炸弹状态 / 传球 / 爆炸 + 本层结束。
  // 前五个就是道具赛那套（服务器白名单里本来就有），天梯这边必须同样订阅，
  // 否则第 3 层在联机里"自己吃得到、看不见别人动"。
  'itemPick', 'itemUse', 'itemHeld', 'itemHit', 'itemFx', 'itemRushEnd',
  'towerBombState', 'towerBombPass', 'towerBombBoom',
  // 第 4 层雷霆龙骑士：位姿/血量/读条/输出上报/玩家受击/结算
  // 注意不要写成怪物模式的 bossState/bossHit —— 那两套消息语义完全不同
  'towerBossState', 'towerBossCast', 'towerBossHit', 'towerBossHurt', 'towerBossEnd',
  // 第 5 层随机落雷：落点广播 / 命中计数 / 本层结算。
  // 服务器 RELAY_TYPES 必须同步加上这三条，否则联机里只有房主看得见雷
  'towerBoltWave', 'towerBoltHit', 'towerBoltEnd',
  // 第 6 层塔防：房主刷怪 / 小怪快照 / 客机命中上报 / 受击 / 结算
  'towerDefSpawn', 'towerDefState', 'towerDefHit', 'towerDefHurt', 'towerDefEnd',
  // 第 7 层缩圈：圈半径+里程快照 / 掉圈上报 / 本层结算
  'towerShrinkState', 'towerShrinkFall', 'towerShrinkEnd',
  // 第 8 层云端射击馆：目标快照 / 射击上报 / 炸弹命中 / 掉落 / 结算
  'towerDropState', 'towerDropPick', 'towerDropSwing', 'towerDropHit',
  'towerDropFall', 'towerDropEnd',
  // 第 9 层断桥环跑：跑圈快照 / 检查点 / 掉落 / 结算
  'towerBridgeState', 'towerBridgeCp', 'towerBridgeFall', 'towerBridgeEnd',
  // 第 10 层加冕仪式：皇冠状态、抢冠、掉冠、加冕、泡泡、击退、掉落、结算
  'towerCrownState', 'towerCrownGrab', 'towerCrownDrop', 'towerCrownScore',
  'towerCrownFire', 'towerCrownBubble', 'towerCrownPop', 'towerCrownKnock',
  'towerCrownFall', 'towerCrownEnd',
];
