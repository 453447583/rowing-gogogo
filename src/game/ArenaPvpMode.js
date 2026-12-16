import * as THREE from 'three';
import {
  ARENA_PVP_RULES as R, pvpCharacter, pvpSkillsFor, pvpUltimateFor,
  LANE_RULES as L, laneTeamOf, ARENA_BRUSH_ZONES, ARENA_COLLIDERS,
  ARENA_GROWTH as G, ARENA_ITEM_MAP,
} from '../data/arenaPvp.js';
import { ArenaShopUi } from '../ui/ArenaShopUi.js';
import { arenaSkillsFor, arenaSetFor, ARENA_SNOWBALL } from '../data/arenaAbilities.js';
import { PvpLaneSystem, BUILDING_SCALE } from './PvpLaneSystem.js';
import { drawLolBar, drawAvatar, drawLevelBadge, getAvatar } from './LolHpBar.js';
import { DamageNumbers } from '../ui/damageNumbers.js';
import { audio } from '../audio/AudioEngine.js';
import {
  PVP_FEEDBACK, PVP_FX_BUDGET, pvpFeedbackTier,
} from '../data/arenaFeedback.js';
import { SkillFx } from './SkillFx.js';
import { PvpProjectileFx } from './PvpProjectileFx.js';
import { HeroShield } from './HeroShield.js';
import { makeContactShadowTexture } from './Textures.js';
import {
  buildAimIndicators, buildZoneIndicator, buildSelectRing, buildDangerArea, buildRangeRing,
} from './GroundIndicators.js';

// 命中反馈的世界投影点（避免每帧分配）
const _fbV = new THREE.Vector3();

/**
 * 终极竞技场 · 4 角色步战 PK（M0）。
 *
 * 对外接口与 ArenaMode / BossMode 完全对齐，Game 里所有 `this.bossMode.*`
 * 调用（canControl / driveBoat / driveAi / constrainBoat / updateCamera /
 * getFollowTarget / getFootLockTarget / respawnLocal / hudData / getScoreboard /
 * handleNet / update / dispose）都不需要额外分支。
 *
 * 实现要点：
 * - 隐藏赛艇只当「逻辑坐标载体」：位置/朝向由本类逐帧写入，角色 rig 才是画面。
 *   这样艇间碰撞、快照同步（Game 的 state/snap）都能直接复用。
 * - 技能数据全部来自 HeroSkills，只在数据层做 PVP 系数收敛。
 * - 伤害采用「受击方权威」：AI 由房主结算，真人由自己结算，结果经 arenaHp 广播。
 */

const _v = new THREE.Vector3();

function down(keys, k) {
  return !!(keys?.has(k) || keys?.has(k.toLowerCase()));
}

const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

// 倒地 / 受身 / 控制递减（2026-12-13 用户口径）：
// 单次重击（≥18% 最大生命，大招基本必触发）让目标倒地 0.55s；
// 倒地后 0.35s 内按 Shift 可受身，立刻起身并拿 0.3s 无敌；
// 6 秒内连续倒地时长依次 ×1 / ×0.5 / ×0.25，倒地结束再给 1.5s 控制免疫。
const KNOCK_TIME = 0.55;
const KNOCK_RECOVER_WINDOW = 0.35;
const KNOCK_IMMUNE_TIME = 1.5;
const KNOCK_DMG_RATIO = 0.18;
const KNOCK_CC_DECAY = 6;
const KNOCK_CC_SCALE = [1, 0.5, 0.25];

// 大招音效（2026-12-14 清单 P2 补齐）：5 条全部落库，按**大招技能 id** 查。
// 樱桃竞技场是「万剑归宗」（ultWanJian），和 PVE「雷狱一闪」是两条独立素材，
// 不能按角色 id 查，否则同一角色两套大招听着像同一招。
const ARENA_ULT_SFX = {
  ultWanJian: 'hero_ult_girl01_wanjian',
  ultMeteorArrow: 'hero_ult_boy01',
  ultThousandBloom: 'hero_ult_yaoshi01',
  ultBloodMoon: 'hero_ult_shushi01',
  ultAegisBastion: 'hero_ult_tank01',
};

// 有录音的 5 位角色（2026-12-14 交付包 2/2 的 25 条语音）。别的 id 一律不出声。
const VOICE_CHARS = new Set(['girl01', 'boy01', 'yaoshi01', 'shushi01', 'tank01']);

// LoL 斜俯视角（2026-12-15 A1：竞技场默认视角，V 可切回追尾）：高机位 + 固定俯角，
// 只跟随角色位置、不跟角色转身。角度约 atan((23-1)/(12+4)) ≈ 54°，和 LoL 大乱斗接近。
// 滚轮缩放：viewZoom 1.0（默认远）~ 1.6（最近），机位偏移整体除以 viewZoom。
const TACTICAL_VIEW = {
  dist: 12, height: 23, lookAhead: 4, lookY: 1, fov: 50, blend: 5.5,
  zoomMin: 1, zoomMax: 1.6, zoomStep: 0.1,
};

/**
 * 竞技场英雄放大倍率（2026-12-13 用户口径：「角色模型太小，甚至比小兵还小」）。
 * 实测骨骼顶点：原生角色约 0.92m，近战兵约 1.32m —— 步战里英雄比小兵还矮，
 * 比例完全不 LoL。乘 2.0 后英雄约 1.84m（近战兵的 1.39 倍），也是最像真人身高的尺寸。
 * 所有跟身高挂钩的高度（头顶血条、点选采样点、技能特效锚点）统一按 HERO_H 换算。
 */
const HERO_SCALE = 2.0;
/** 原生身高（scale=1 时的实际头顶高度，m） */
const HERO_H = 0.92;

/**
 * 「挡路建筑半透明」判定半径（水平圆，m）与淡出后的透明度。
 * 只处理会真的挡住角色的立式建筑：塔 / 兵营 / 水晶。
 * 小兵不参与（体积小、又是战斗主体，淡掉反而看不清血条和刀光）。
 * 半径随 BUILDING_SCALE 一起放大，否则建筑变宽后角色贴着塔身走也不会淡出。
 */
const BUILDING_FADE_R = {
  tower: 2.2 * BUILDING_SCALE,
  inhib: 3.0 * BUILDING_SCALE,
  nexus: 3.6 * BUILDING_SCALE,
};
const BUILDING_FADE_OP = 0.35;

/**
 * AI 大脑调参（2026-12-13 重构，用户口径「LoL 大乱斗电脑英雄」）。
 * 三套参考只借结构：LeagueSandbox 的显式移动指令、Dota2 Bot 的 desire 打分、
 * 开源 LoL bot 的塔下启发式（小兵扛塔才推进 / 独自在塔范围就撤 / 友多敌少才开）。
 */
const AI_TUNE = {
  THINK: 0.3,          // 决策间隔（Dota2 的 GetDesire 约 300ms 一评）
  SIGHT: 26,           // 英雄索敌半径（草丛里看不到，走 #hiddenFrom）
  ENGAGE_RANGE: 22,    // 主动开团的最远距离
  ENGAGE_HP: 0.45,     // 低于这个血线不主动开团
  RETREAT_HP: 0.3,     // 硬撤退血线
  RETREAT_HP_DANGER: 0.42, // 附近有敌英雄时的撤退血线
  HEAL_HP: 0.62,       // 低于这个血线优先去血包
  LEASH_DIST: 12,      // 追击 leash：离交战起点超过这个距离就放人
  TOWER_CAUTION: 3.5,  // 敌塔射程外再留这么多才算「安全」
  TOWER_COVER_PAD: 1.5,
  DEFEND_RADIUS: 13,   // 己方塔多少米内有敌兵算被骚扰
  GROUP_RADIUS: 14,    // 抱团判定半径
  GROUP_WEIGHT: 0.22,  // 移动目标向队友重心混合的权重
  MELEE_GAP: 2.4,
  RANGED_GAP: 11,
  RETREAT_SPEED_MUL: 1.04,
  SHOP_INTERVAL: 6,    // AI 自动出装的检查间隔
  RELIC_SEARCH: 60,    // 找己方血包的最大距离
};

/** AI 出装顺序（近战 / 远程两套，按 cost 从低到高，够钱就买下一件）。 */
const AI_BUILD = {
  melee: ['longSword', 'rubyCrystal', 'travelBoots', 'pickaxe', 'giantBelt', 'trinity', 'deathDance', 'infinity'],
  ranged: ['longSword', 'dagger', 'travelBoots', 'bfSword', 'zeal', 'infinity', 'botrk', 'rapidFire'],
};

/** AI 技能收益排序：单体高伤优先，多段/突进略加权（无控制字段时退化到纯伤害）。
 *  治疗/护盾按「有效价值」折算（玲珑）：治疗 0.7、纯护盾 0.6，避免辅助 AI 永远不点技能。 */
function aiSkillWeight(s) {
  const dmg = Number(s?.dmg) || 0;
  const heal = Number(s?.heal) || 0;
  const shield = Number(s?.ability?.shield?.amount) || 0;
  return dmg * (s?.multiHit ? 1.25 : 1) * (s?.dashToBoss ? 1.1 : 1)
    + heal * 0.7 + shield * 0.6;
}

function skipCinemaByUrl() {
  try {
    if (typeof location === 'undefined') return false;
    return new URLSearchParams(location.search).get('arenaCinema') === '0';
  } catch { return false; }
}

export class ArenaPvpMode {
  constructor(opts) {
    this.scene = opts.scene;
    this.fx = opts.fx;
    this.net = opts.net;
    this.myId = opts.myId;
    this.solo = !!opts.solo;
    this.isHost = opts.isHost !== false;
    this.order = opts.order || [];
    this.boats = opts.boats;
    this.localBoat = opts.localBoat;
    this.input = opts.input;
    this.camera = opts.camera;
    // 切俯视角时借 CameraRig 实时算出「追尾机位」，两机位之间平滑插值；
    // 不传时退化为从当前相机位置插值（探针/无头环境也能用）。
    this.cameraRig = opts.cameraRig || null;
    // 画布：左键拖动转镜头 / 右键点地板移动、点敌人选目标都需要屏幕坐标
    this.canvas = opts.canvas || null;
    this.arena = opts.arena || null;
    this.charRigs = opts.characterRigs || new Map();
    this.onToast = opts.onToast || (() => {});
    this.onMatchEnd = opts.onMatchEnd || null;
    this.onRespawn = opts.onRespawn || null;
    this.onCinemaEnd = opts.onCinemaEnd || null;
    // 大招横幅：只在本机显示（远端不播过场）
    this.onHeroUltCutscene = opts.onHeroUltCutscene || null;
    this.format = opts.format === 'team' ? 'team' : 'solo';
    this.teamNames = opts.teamNames || { blue: '蓝队', red: '红队' };
    this.teamOf = new Map((this.order || []).map((e) => [e.id, e.team || null]));
    // 大乱斗单路：必须在 #initPlayers() 之前按 order 对半分队。
    // 否则 #initialSpawn() 读到的 teamOf 全是 null，会退回 arena.spawnTransform(i,max)，
    // 2 人局时把红方也放到 -z 蓝方半场（用户反馈的「敌人出现在我方」根因）。
    for (const e of this.order) this.teamOf.set(e.id, laneTeamOf(this.order, this.teamOf, e.id));

    // 命中顿帧改为「局部」：不再写 this.hitStop（Game 会据此压缩整个世界 dt，
    // 实时 PVP 里会把对手一起卡住）。改为只压攻击者自己的 rig 动画时钟。
    this.hitStop = 0; // 保留字段兼容旧探针，恒为 0，Game 的全局压缩不再触发
    this.freeze = 0;         // 攻击者局部顿帧剩余秒数
    this.freezeRig = null;   // 被冻结的 rig（只本机攻击者）
    // D3 击杀局部慢动作（纯视觉：只压本机击杀者 rig.mixer + SkillFx，世界 dt/判定/输入均不动）
    this.killSlowT = 0;
    this.killSlowRig = null;
    this._dtAvg = 1 / 60;
    this.shake = 0;          // 镜头轻震（本地）
    this.shakeScale = 1;     // 由 Game 按设置注入
    this.dmgFx = null;       // 伤害飘字（懒加载，同 BossMode）
    this.skillFx = new SkillFx(this.scene); // 程序化火星/冲击环（分工层，不碰权威）
    // 竞技场新口径技能（M1 紫瞳）：飞行弹道 / 地面延迟圈 / 前摇-命中帧状态。
    // 全部按需创建，非紫瞳局不产生额外对象。
    this.skillProjectileFx = null;  // 英雄技能弹道（懒建）
    this.arenaZones = [];           // 地面延迟技能：{ t, delay, x, z, radius, from, ab, ring, visualOnly }
    this.arenaBolts = [];           // 飞行弹道：{ item, hitSet, from, ab, visualOnly }
    // 客机远程普攻的延迟出箭队列：{ t, from, tx, tz }，按发送端前摇对齐离弦时机
    this.pendingShots = [];
    this.mouse = null;              // 最近一次鼠标屏幕坐标（T3 指示器取地面点用）
    this.aimFx = null;              // 指向指示器（线 / 圈 / 锁定环），懒建复用
    this.feedbackCfg = PVP_FEEDBACK; // 分级配置（探针可读，运行时只读）
    this.feedbackBudget = PVP_FX_BUDGET;
    this.hitFxTimes = [];    // 命中爆点时间戳（同屏收敛）
    // 取消窗口：命中帧之后到收招结束之间，允许提前接下一招/闪避
    this.cancelUntil = 0;    // 本机可取消的截止时刻（用累计战斗时钟）
    this.clock = 0;          // 本地累计秒（不随顿帧变慢）
    this.phase = 'countdown';
    this.timeLeft = R.TIME;
    this.countdown = R.COUNTDOWN;
    this.intro = R.INTRO_TIME;
    this.cinema = skipCinemaByUrl() ? 0 : R.CINEMA_TIME;
    this.matchWinner = null;
    this.endNotified = false;
    this.deathHit = null;
    // 鼠标操控的镜头朝向（独立于角色面朝方向）
    this.camYaw = 0;
    // 视角：默认 LoL 斜俯视（true=俯视、false=追尾），两者平滑插值，零联机消息。
    // 2026-12-15 A1 起默认斜俯视；V 才切追尾。滚轮缩放纯本地镜头。
    this.topDown = true;
    this.viewZoom = 1;
    this.viewBlend = 0;
    this.tdPos = new THREE.Vector3();
    this.tdLook = new THREE.Vector3();
    this._tdInit = false;
    // 输入状态（2026-12-15 B4）：X 急停、H 原地站定（不追不点地板，射程内照常自动普攻）
    this.holdPos = false;
    this.vignetteEl = null;
    this.lowHpEl = null;
    this.snowballHud = null;
    // 右键点选的攻击目标；Tab 可循环切换
    this.lockId = null;
    this.lockKind = null; // 'player' | 'npc'（小兵/塔/水晶）
    this.lockIdleT = 0;   // 锁定后静止计时，达到阈值自动普攻
    this._tabHeld = false;
    // 2026-12-11 LOL 战斗闭环：右键点目标后自动走到射程边缘；Shift+右键点地板 = attack move。
    // 全部是本地输入状态，位姿仍走既有 boat 快照，零新增联机消息。
    this.attackGoal = null;       // { id, kind } 正在追的锁定目标
    this.attackMoveGoal = null;   // { x, z } attack move 终点
    this.attackMoveTargetId = null;
    this.rangeRing = null;
    this.rangeRingT = 0;
    this._noTargetToastT = 0;
    // 左键拖镜头，右键短按点地板/点敌人；moveGoal 只走本地逻辑坐标，联机复用 boat 快照
    this.pointer = { down: false, button: -1, moved: 0, x: 0, y: 0, shift: false };
    this.moveGoal = null;
    // 2026-12-13：顶部「点击目标血条框」已随用户口径删除，只保留脚下锁定圈 lockRing
    this.lockRing = null;
    this.moveMarker = null; // 右键点地板的绿色三箭头移动指示（LOL 风，复用不重建）
    this.moveMarkerT = 0;   // 指示剩余显示时间
    this.towerWarn = null; // 敌方塔射程红色警示圈（LOL：站进塔圈就亮红）
    this.players = new Map();
    this.hpBars = new Map();
    this.killFeed = [];
    this.pvpFeedback = { t: 0, hits: 0, damage: 0, skillId: '' };
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    // P0 成长：房主权威结算，所有端只按 arenaHp 里的成长字段刷新本地 UI。
    this.growthHud = null;
    this.shopOpen = false;       // 商店是否打开（基地点击 / B 键；不再死亡自动弹）
    this._onShopBtn = null;
    this._passiveXpAcc = 0;
    this._passiveGoldAcc = 0;
    this._onGrowthKey = null;
    // 浏览器后退守卫（右键手势 / 侧键返回 / Alt+← / 横向滚动返回）
    this._onPopState = null;
    this._onBeforeUnload = null;
    this._navGuardAt = 0;

    this.footCameraTarget = {
      pos: new THREE.Vector3(), heading: 0, speed: 0, camFoot: true,
      def: { camera: { dist: -4.5, height: -2.0 } },
      cam: { dist: 6.0, height: 2.6, side: 0 },
    };

    this.#initPlayers();
    this.#buildCinema();
    this.#makeIntroOverlay();
    this.#makeArenaVignette();
    this.#makeLowHpVignette();
    this.#makeSnowballHud();
    this.#placeAll();

    // 镜头默认朝本地角色出生朝向，之后由鼠标右键拖动控制；
    // footCameraTarget.camYaw 让 CameraRig 跳过「朝向死区」按鼠标方向跟。
    const me0 = this.#local();
    if (me0) this.camYaw = me0.footHeading;
    this.footCameraTarget.camYaw = this.camYaw;
    // Effects 默认跳过 char* 素材；竞技场 4 个职业的技能/大招全靠 char*，必须点名预载，
    // 否则就是「放技能只有伤害数字、没有任何特效」。
    this.#preloadCharacterFx();
    this.#bindPointer();
    this.#bindNavGuard();
    this.#makeLockRing();
    this.#makeMoveMarker();
    this.#makeTowerRangeWarning();
    this.#makeAttackRangeRing();
    this.#makeGrowthHud();
    this.#makeDeathShop();
    this.#bindGrowthKeys();
    this.#bindSkillBar();
    this._shopRc = new THREE.Raycaster();

    // 1-6 交给技能，Q/E 不再当道具键
    if (this.input) {
      this.input.skillMode = true;
      this.input.itemMode = false;
      this.input.bossItemMode = false;
    }
    // 队伍已在构造早期定好，#initPlayers() 里的 p.team 与出生点都据此生成。
    this.lane = new PvpLaneSystem({
      scene: this.scene,
      fx: this.fx,
      groundY: R.GROUND_Y,
      isHost: this.isHost || this.solo,
      solo: this.solo,
      myId: this.myId,
      order: this.order,
      teamOf: this.teamOf,
      net: this.net,
      getPlayers: () => this.players,
      onNpcHitPlayer: (npcTeam, victimId, dmg, meta) => {
        const victim = this.players.get(victimId);
        const attacker = { id: meta.kind === 'tower' ? `tower_${npcTeam}` : `minion_${npcTeam}`, team: npcTeam, footPos: victim?.footPos };
        this.#hit(attacker, victim, dmg, { npc: meta.kind, ...meta });
      },
      onLastHit: (playerId, kind, bounty, meta = {}) => {
        const p = this.players.get(playerId);
        if (!p) return;
        p.energy = Math.min(R.ENERGY_MAX, p.energy + L.LASTHIT_ENERGY * (bounty || 1));
        p.hp = Math.min(p.maxHp, p.hp + p.maxHp * L.LASTHIT_HEAL_PCT * (bounty || 1));
        // P0：补刀给经验 + 共享金币（房主权威）。能量/回血保留原口径。
        const xp = ((meta.subKind === 'siege' || meta.subKind === 'super') ? 90 : meta.subKind === 'caster' ? 40 : 60)
          * (1 + G.LASTHIT_XP_BONUS);
        this.#awardAreaExp(p.team, meta.x ?? p.footPos.x, meta.z ?? p.footPos.z, xp, playerId);
        this.#awardAreaGold(p.team, meta.x ?? p.footPos.x, meta.z ?? p.footPos.z,
          G.MINION_GOLD * (bounty || 1), playerId);
      },
      onNearDeath: (meta = {}) => {
        // 附近敌方玩家共享较少经验/金币；整波只结算一次，不按玩家重复放大。
        const xp = ((meta.subKind === 'siege' || meta.subKind === 'super') ? 90 : meta.subKind === 'caster' ? 40 : 60) * 0.5;
        const gold = G.MINION_GOLD * (meta.bounty || 1) * 0.5;
        for (const id of (meta.players || [])) {
          const q = this.players.get(id);
          if (!q) continue;
          this.#gainExp(q, xp, { share: false });
          this.#awardGold(q, gold);
        }
      },
      onNexusDown: (loserTeam, killerId) => {
        const winnerTeam = loserTeam === 'blue' ? 'red' : 'blue';
        const meWon = this.players.get(this.myId)?.team === winnerTeam;
        const winnerId = [...this.players.values()].find((q) => q.team === winnerTeam)?.id || killerId;
        this.#endMatch(winnerId, { reason: 'nexus', winnerTeam, meWon });
      },
      onToast: (msg) => this.onToast?.(msg),
      sendSnapshot: (payload) => { if (!this.solo && this.net) this.net.send(payload); },
    });

    this.hud = {};
    this.#syncHud();
  }

  // ---------------------------------------------------------------- 初始化

  #characterIdOf(entry, index) {
    const rig = this.charRigs.get(entry.id);
    if (rig?.def?.id) return rig.def.id;
    if (entry.characterId) return entry.characterId;
    return ['girl01', 'boy01', 'yaoshi01', 'shushi01'][index % 4];
  }

  #initPlayers() {
    const max = Math.min(R.MAX_PLAYERS, this.order.length);
    let i = 0;
    for (const entry of this.order) {
      if (i >= max) break;
      const boat = this.boats.get(entry.id);
      if (!boat) continue;
      const rig = this.charRigs.get(entry.id) || null;
      const characterId = this.#characterIdOf(entry, i);
      // P0：面板必须逐玩家 clone。原实现直接引用共享配置，成长/装备会污染同角色其他玩家。
      const srcPanel = pvpCharacter(characterId);
      const panel = { ...srcPanel, attack: { ...srcPanel.attack } };
      panel.base = {
        hp: srcPanel.hp,
        dmg: srcPanel.attack.dmg,
        cd: srcPanel.attack.cd,
        range: srcPanel.attack.range,
        speed: srcPanel.speed,
      };
      // 大乱斗：必须按队伍分半场出生（蓝 -z / 红 +z），且与我方轴对称。
      // 不能用 arena.spawnTransform(i,max)——它按全局 index 取 6 个点，2 人局
      // 会把敌方也放到 -z 蓝方半场（用户反馈的「敌人出现在我方」根因）。
      const sp = this.#initialSpawn(entry, i, max);
      boat.setVisible?.(false);
      if (boat.label) boat.label.visible = false;
      boat.resetTo(sp.x, sp.z, sp.heading);
      const p = {
        id: entry.id,
        name: entry.name || entry.id,
        avatar: entry.avatar || '',
        ai: !!entry.ai,
        team: this.teamOf.get(entry.id) || null,
        characterId,
        panel,
        boat,
        rig,
        maxHp: panel.hp,
        hp: panel.hp,
        alive: true,
        respawn: 0,
        invuln: R.SPAWN_INVULN,
        // 出生/复活保护的独立标记：主动出手时只解除这一层，不会误清技能自带的无敌
        spawnProtect: true,
        noTarget: R.SPAWN_NO_TARGET,
        kills: 0,
        deaths: 0,
        damage: 0,
        taken: 0,
        footPos: new THREE.Vector3(sp.x, R.GROUND_Y, sp.z),
        footHeading: sp.heading,
        footY: R.GROUND_Y,
        footVy: 0,
        footVel: { x: 0, z: 0 }, // 着底力：当前水平速度（加速度+摩擦逼近目标速度）
        jumpCd: 0,
        dodgeT: 0,
        dodgeCd: 0,
        dodgeDir: null,
        // E1 雪球（Mark/Dash）：snowballCd 冷却 / snowMark 攻击者侧命中记录 / snowDash 冲脸位移
        snowballCd: 0,
        snowMark: null,
        snowDash: null,
        snowDashT: 0,
        _snowHeld: false,
        castLockT: 0,
        arenaCast: null,       // 竞技场新口径施法状态：{ ab, slot, t, windup, recover, dir, ax, az, target, ... }
        // T3 按住瞄准：{ slotId, slot, t }；arenaKeyHeld 记录上一帧按键状态（做按下/松开边沿）
        arenaAim: null,
        arenaKeyHeld: Object.create(null),
        marks: Object.create(null), // 标记倒计时：marks.soul = 剩余秒数（T2 紫瞳连招）
        atkCd: 0,
        skills: this.#buildSkills(characterId),
        // 竞技场角色可覆盖大招（樱桃：万剑归宗）；没配的角色继续用 PVE 大招
        ult: arenaSetFor(characterId)?.ult || pvpUltimateFor(characterId),
        // 「剑意」层数（樱桃）：命中叠层，满 3 层下一击 ×1.4 + 回血
        swordStacks: 0,
        swordT: 0,
        // 格挡窗口（剑心守御）：guardT > 0 期间减伤，成功挡下回血并叠层
        guardT: 0,
        guardCfg: null,
        // 三段斩连段：slashStage 1~3，slashChainT 连段窗口倒计时
        slashStage: 0,
        slashChainT: 0,
        // 护盾（玲珑「守护之环 / 万华回生」）：先扣盾再扣血，护盾期间身周有可见包围圈
        arenaShield: 0,
        arenaShieldT: 0,
        _shieldFx: null,
        _shieldFxT: 0,
        _item5Held: false,
        _item6Held: false,
        // 装备状态（M6）：重伤剩余时间 / 主动装备（中娅、救赎）冷却
        grievousT: 0,
        stasisCd: 0,
        stasisT: 0,
        redeemCd: 0,
        energy: 0,
        lastHitters: new Map(),
        // P0 成长闭环
        level: 1,
        exp: 0,
        skillPoints: G.SKILL_POINTS_START, // 1 级送 1 点：否则技能 1 亮着也加不了
        gold: G.GOLD_START,
        mana: G.MANA_MAX,
        maxMana: G.MANA_MAX,
        combatT: G.OUT_OF_COMBAT_SEC,
        killStreak: 0,
        deathStreak: 0,
        items: [],
        itemBonus: { hp: 0, ad: 0, as: 0, range: 0, ms: 0, mp: 0 },
        spellbladeT: 0,
        danceDebt: [],
        slowT: 0,
        slowPct: 0,
        // 倒地 / 受身 / 控制递减状态
        knockT: 0,
        knockDur: 0,
        ccChain: 0,
        ccChainT: 0,
        ccImmuneT: 0,
        ultRank: 0,
        _rewardedDeath: 0,
        aiT: 0,
        aiSkillT: 0,
        aiStrafeT: 0,
        aiDir: i % 2 === 0 ? 1 : -1,
        buf: null,
        _jHeld: false,
        _xHeld: false,
        _hHeld: false,
        _ultHeld: false,
        _dodgeHeld: false,
        _hpT: 0,
      };
      this.players.set(p.id, p);
      this.#applySkillRanks(p);
      this.#aiAutoSkill(p); // AI 开局把送的 1 点点掉
      this.#recalcStats(p, false);
      p.rig?.hide?.();
      p.rig?.play?.('standStill', { fade: 0 });
      i += 1;
    }
  }

  #placeAll() {
    const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      map: makeContactShadowTexture(), transparent: true, opacity: 0.38, depthWrite: false,
    });
    this.footShadows = new THREE.InstancedMesh(geometry, material, this.players.size);
    this.footShadows.name = 'arenaFootShadow';
    this.footShadows.count = 0;
    this.footShadows.frustumCulled = false;
    this.footShadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadowMatrix = new THREE.Matrix4();
    this.scene.add(this.footShadows);
    for (const p of this.players.values()) {
      this.#writeBoat(p);
      p.rig?.follow?.(p.footPos.x, p.footY, p.footPos.z, p.footHeading);
      this.#makeHpBar(p);
    }
  }

  #player(id) { return this.players.get(id); }
  #local() { return this.players.get(this.myId); }

  // ---------------------------------------------------------------- P0 成长闭环

  #levelForExp(exp) {
    const t = G.XP_TO_LEVEL;
    let lv = 1;
    for (let i = 1; i < t.length; i++) {
      if (exp >= t[i]) lv = i + 1; else break;
    }
    return Math.min(G.MAX_LEVEL, lv);
  }

  #expForLevel(level) {
    const t = G.XP_TO_LEVEL;
    const a = t[clampN(level - 1, 0, t.length - 1)];
    const b = t[clampN(level, 0, t.length - 1)];
    return Math.max(1, b - a);
  }

  /** 大招等级：6 / 11 / 16 自动解锁，0 级=未解锁（LoL 口径，不耗技能点）。 */
  #ultRankFor(level) {
    let rank = 0;
    for (const need of G.ULT_RANKS) if (level >= need) rank += 1;
    return rank;
  }

  /** 属性重算：基础面板 + 每级固定成长 + 装备属性。升级时按差值补当前血/蓝。 */
  #recalcStats(p, healDelta = true) {
    if (!p?.panel) return;
    const b = p.panel.base || {};
    const lv = Math.max(0, (p.level || 1) - 1);
    const it = p.itemBonus || {};
    const oldHp = p.maxHp || 0;
    const oldMp = p.maxMana || 0;
    p.maxHp = Math.round((b.hp || 1000) + lv * G.STAT_PER_LEVEL.hp + (it.hp || 0));
    p.maxMana = Math.round(G.MANA_MAX + (it.mp || 0));
    p.panel.attack.dmg = +( (b.dmg || 40) + lv * G.STAT_PER_LEVEL.ad + (it.ad || 0) ).toFixed(1);
    p.panel.attack.cd = Math.max(0.18, (b.cd || 0.6) / (1 + lv * G.STAT_PER_LEVEL.as + (it.as || 0)));
    p.panel.attack.range = +((b.range || 3) + lv * G.STAT_PER_LEVEL.range + (it.range || 0)).toFixed(2);
    p.panel.speed = +((b.speed || 5.4) + (it.ms || 0)).toFixed(2);
    // M6 新增属性：法强 / 护甲 / 魔抗 / 技能急速 / 重伤。
    // 基础值保持 0，只有买装备才会获得，避免改动已验收的裸装伤害口径。
    p.ap = Math.round(it.ap || 0);
    p.armor = Math.round(it.armor || 0);
    p.mr = Math.round(it.mr || 0);
    p.haste = Math.round(it.haste || 0);
    p.grievous = !!it.grievous;
    if (healDelta) {
      p.hp = Math.min(p.maxHp, (p.hp || p.maxHp) + Math.max(0, p.maxHp - oldHp));
      p.mana = Math.min(p.maxMana, (p.mana ?? p.maxMana) + Math.max(0, p.maxMana - oldMp));
    } else {
      p.hp = Math.min(p.hp ?? p.maxHp, p.maxHp);
      p.mana = Math.min(p.mana ?? p.maxMana, p.maxMana);
    }
  }

  /** 单个技能当前可达到的上限：LoL = ceil(等级/2)，封顶 5（9 级满）。 */
  #skillCap(level) {
    const lv = Math.max(1, Math.min(G.MAX_LEVEL, level || 1));
    const cap = G.SKILL_CAP_HALF_LEVEL ? Math.ceil(lv / 2) : lv;
    return Math.min(G.SKILL_RANK_CAP, cap);
  }

  /** 该格现在能不能加点：有点数、已解锁（1 级只 1 号）、没到上限。 */
  #canLevelSkill(p, i) {
    if (!p || i < 0 || i > 5) return false;
    if ((p.skillPoints || 0) <= 0) return false;
    // 1 级只亮 1 号技能；2 级起 2~6 号（大招除外）全部开放
    if (i > 0 && (p.level || 1) < G.SKILL_UNLOCK_LEVEL_ALL) return false;
    const s = p.skills?.[i];
    return !!s && (s.rank || 0) < this.#skillCap(p.level || 1);
  }

  /** 技能等级：0 级=未学习（不可释放）；上限 ceil(等级/2)，只改伤害/治疗，不动 CD。 */
  #applySkillRanks(p) {
    if (!p?.skills) return;
    const cap = this.#skillCap(p.level || 1);
    p.skills.forEach((s, i) => {
      s.baseDmg = Number.isFinite(s.baseDmg) ? s.baseDmg : (s.dmg || 0);
      s.baseHeal = Number.isFinite(s.baseHeal) ? s.baseHeal : (s.heal || 0);
      s.rank = clampN(s.rank || 0, 0, cap);
      s.learned = s.rank > 0;
      s.mana = G.SKILL_MANA[i] ?? 75;
      const mul = s.rank > 0 ? 1 + G.SKILL_RANK_DMG * (s.rank - 1) : 0;
      s.dmg = s.baseDmg ? Math.round(s.baseDmg * mul) : 0;
      s.heal = s.baseHeal ? Math.round(s.baseHeal * mul) : 0;
    });
    p.ultRank = this.#ultRankFor(p.level || 1);
  }

  /** 装备重算：可重复购买；只在装备列表真的变化时重算，避免远端每次 arenaHp 都刷面板。 */
  #applyItems(p, ids) {
    const list = Array.isArray(ids) ? ids.filter((id) => !!ARENA_ITEM_MAP[id]) : [];
    // 用「上次已应用」的签名比对，而不是 p.items：买/卖会先改 p.items 再调进来，
    // 拿 p.items 比对永远相等，会导致从第二件装备起属性不再生效。
    const sig = list.join('|');
    if (sig === p.__itemsSig) return false;
    p.items = list;
    const bonus = { hp: 0, ad: 0, as: 0, range: 0, ms: 0, mp: 0, ap: 0, armor: 0, mr: 0, haste: 0, grievous: 0 };
    for (const id of list) {
      const def = ARENA_ITEM_MAP[id];
      for (const [k, v] of Object.entries(def.stats || {})) bonus[k] = (bonus[k] || 0) + v;
      if (def.passive === 'grievous') bonus.grievous = 1;
    }
    p.itemBonus = bonus;
    p.__itemsSig = sig;
    this.#recalcStats(p, true);
    return true;
  }

  #gainExp(p, amount, opts = {}) {
    if (!p || !Number.isFinite(amount) || amount <= 0) return false;
    if (p.level >= G.MAX_LEVEL) { p.exp = G.XP_TO_LEVEL[G.MAX_LEVEL - 1]; return false; }
    p.exp += amount;
    const lv = this.#levelForExp(p.exp);
    let leveled = false;
    while (p.level < lv && p.level < G.MAX_LEVEL) {
      p.level += 1;
      p.skillPoints += 1;
      leveled = true;
      this.#applySkillRanks(p);
      this.#recalcStats(p, true);
      if (p.id === this.myId) this.onToast?.(`升级！Lv ${p.level} · 获得 1 技能点`);
    }
    if (p.level >= G.MAX_LEVEL) p.exp = G.XP_TO_LEVEL[G.MAX_LEVEL - 1];
    this.#aiAutoSkill(p); // AI 不会自己点箭头，升级时按权重自动加点
    if (leveled) this.#syncHp(p, null, true);
    void opts;
    return leveled;
  }

  /** AI 加点：先把 1~6 号各点 1 级（1 级时只能点 1 号），再按收益权重堆。 */
  #aiAutoSkill(p) {
    if (!p?.ai || !p.skills || (p.skillPoints || 0) <= 0) return;
    const weight = (s) => (s.dmg || 0) + (s.heal || 0) * 1.2
      + ((s.arc || 0) >= 140 || s.nova || (s.landRadius || 0) > 0 ? 25 : 0);
    const order = p.skills.map((s, i) => ({ i, w: weight(s) }))
      .sort((a, b) => b.w - a.w).map((e) => e.i);
    let guard = 0;
    // 第一轮：每个已解锁技能至少 1 级
    for (const i of order) {
      if ((p.skillPoints || 0) <= 0) break;
      if (!this.#canLevelSkill(p, i)) continue;
      if ((p.skills[i].rank || 0) > 0) continue;
      p.skills[i].rank = 1;
      p.skillPoints -= 1;
      this.#applySkillRanks(p);
      guard += 1;
    }
    // 第二轮：按权重堆高级
    while ((p.skillPoints || 0) > 0 && guard++ < 60) {
      const i = order.find((k) => this.#canLevelSkill(p, k) && p.skills[k].rank > 0)
        ?? order.find((k) => this.#canLevelSkill(p, k));
      if (i === undefined) break;
      p.skills[i].rank += 1;
      p.skillPoints -= 1;
      this.#applySkillRanks(p);
    }
    this.#recalcStats(p, false);
  }

  #teammatesNear(team, x, z, radius = G.SHARE_RADIUS) {
    const out = [];
    for (const q of this.players.values()) {
      if (!q.alive || q.team !== team) continue;
      if (Math.hypot(q.footPos.x - x, q.footPos.z - z) <= radius) out.push(q);
    }
    return out;
  }

  /** 小兵/炮车经验：原版共享公式 1 + 0.4*(n-1)，人均分配；补刀者额外 25%。 */
  #awardAreaExp(team, x, z, base, lastHitId = null) {
    const list = this.#teammatesNear(team, x, z);
    if (!list.length) return;
    const total = base * (1 + G.SHARE_BONUS * (list.length - 1));
    const per = total / list.length;
    for (const q of list) {
      this.#gainExp(q, Math.round(per * (q.id === lastHitId ? 1 + G.LASTHIT_XP_BONUS : 1)));
    }
  }

  #awardAreaGold(team, x, z, base) {
    const list = this.#teammatesNear(team, x, z);
    if (!list.length) return;
    const total = base * (1 + G.SHARE_BONUS * (list.length - 1));
    const per = total / list.length;
    for (const q of list) this.#awardGold(q, Math.round(per));
  }

  #awardGold(p, amount) {
    if (!p || !Number.isFinite(amount) || amount <= 0) return;
    p.gold += Math.round(amount);
    if (this.solo || this.isHost || p.id === this.myId) this.#syncHp(p);
  }

  /** 击杀英雄经验：0.75 × 下一级所需经验，按等级差修正，再走共享公式（击杀者+助攻）。 */
  #awardPlayerKillExp(killer, victim, assistIds = null) {
    let base = Math.round(this.#expForLevel(killer.level) * G.HERO_KILL_XP_RATIO);
    if (victim.level > killer.level) base *= G.LEVEL_DIFF_ADJ.higher;
    else if (victim.level < killer.level) base *= G.LEVEL_DIFF_ADJ.lower;
    const list = [killer];
    const ids = assistIds || [...(victim.lastHitters?.keys() || [])];
    for (const id of ids) {
      const q = this.players.get(id);
      if (q && q !== killer && q.team === killer.team) list.push(q);
    }
    const total = base * (1 + G.SHARE_BONUS * (list.length - 1));
    const per = total / list.length;
    for (const q of list) this.#gainExp(q, Math.round(per));
  }

  /** 击杀赏金 + 连杀/连死奖励。只在房主或单人权威端结算一次。 */
  #rewardKill(victim, killer, assistIds = null) {
    if (!victim || !killer || victim === killer) return;
    if (victim._rewardedDeath === victim.deaths) return;
    victim._rewardedDeath = victim.deaths;
    const ks = clampN(killer.killStreak || 0, 0, 5);
    const ds = clampN(victim.deathStreak || 0, 0, 4);
    const base = ds >= 2 ? G.DEATH_STREAK_GOLD[ds] : G.HERO_KILL_GOLD;
    const gold = base + G.BOUNTY_STREAK[ks];
    killer.killStreak = ks + 1;
    victim.deathStreak = ds + 1;
    this.#awardGold(killer, gold);
    this.#awardPlayerKillExp(killer, victim, assistIds);
    killer.hp = Math.min(killer.maxHp, killer.hp + killer.maxHp * R.KILL_HEAL_PCT);
    killer.energy = Math.min(R.ENERGY_MAX, killer.energy + R.ENERGY_ON_KILL);
    if (killer.id === this.myId) this.onToast?.(`击杀赏金 +${gold} 金`);
    this.#syncHp(killer, null, true);
    this.#syncHp(victim, null, true);
  }

  #tickPassive(dt) {
    if ((!this.solo && !this.isHost) || this.phase !== 'fight') return;
    this._passiveXpAcc += dt;
    while (this._passiveXpAcc >= 1) {
      this._passiveXpAcc -= 1;
      for (const p of this.players.values()) this.#gainExp(p, G.PASSIVE_XP_PER_SEC);
    }
    this._passiveGoldAcc += dt;
    while (this._passiveGoldAcc >= G.PASSIVE_GOLD_SEC) {
      this._passiveGoldAcc -= G.PASSIVE_GOLD_SEC;
      for (const p of this.players.values()) this.#awardGold(p, G.PASSIVE_GOLD_TICK);
    }
  }

  /** 法力常驻回复 + 脱战回血/回蓝 + 死亡之舞持续回血。权威端才改血量。 */
  #tickMana(p, dt) {
    if (!p?.alive) return;
    p.combatT = (p.combatT || 0) + dt;
    p.slowT = Math.max(0, (p.slowT || 0) - dt);
    if (p.slowT <= 0) p.slowPct = 0;
    p.spellbladeT = Math.max(0, (p.spellbladeT || 0) - dt);
    const ooc = p.combatT >= G.OUT_OF_COMBAT_SEC;
    p.mana = Math.min(p.maxMana, (p.mana || 0)
      + (ooc ? p.maxMana * G.OOC_MP_REGEN : G.MANA_REGEN_PER_SEC) * dt);
    const canHeal = this.solo || this.isHost || p.id === this.myId;
    if (!canHeal) return;
    let healed = false;
    if (ooc && p.hp < p.maxHp) {
      p.hp = Math.min(p.maxHp, p.hp + p.maxHp * G.OOC_HP_REGEN * dt);
      healed = true;
    }
    if (p.danceDebt?.length) {
      for (let i = p.danceDebt.length - 1; i >= 0; i--) {
        const d = p.danceDebt[i];
        d.t -= dt;
        p.hp = Math.min(p.maxHp, p.hp + (d.amt / 3) * dt);
        healed = true;
        if (d.t <= 0) p.danceDebt.splice(i, 1);
      }
    }
    if (healed) this.#syncHp(p);
  }

  #moveSpeedOf(p) {
    let s = p.panel.speed || 5.4;
    if ((p.slowT || 0) > 0) s *= 1 - (p.slowPct || 0);
    if ((p.items || []).includes('ghostblade') && (p.combatT || 0) >= G.OUT_OF_COMBAT_SEC) s *= 1.15;
    return s;
  }

  /**
   * 着底力：把「目标方向/速度」用加速度+摩擦逼近成实际速度，再积分出本帧位移。
   * 只改速度怎么变，不改目标方向、命中、射程、仇恨判定。返回本帧位移量。
   * @param p 玩家
   * @param dir {x,z,mag} 目标方向（#desiredDir / AI 给出）
   * @param maxSpeed 该玩家当前最大移速
   * @param dt 帧时长
   */
  #groundMove(p, dir, maxSpeed, dt) {
    if (!p.footVel) p.footVel = { x: 0, z: 0 };
    const v = p.footVel;
    const tx = dir.x * maxSpeed * (dir.mag ?? 1);
    const tz = dir.z * maxSpeed * (dir.mag ?? 1);
    const moving = Math.hypot(tx, tz) > 0.01;
    // 起步/转向用加速度，松手/停步用摩擦；两者都按 dt 线性逼近目标速度。
    const rate = (moving ? R.MOVE_ACCEL : R.MOVE_FRICTION) * dt;
    const dvx = tx - v.x;
    const dvz = tz - v.z;
    const dv = Math.hypot(dvx, dvz);
    if (dv <= rate || dv < 1e-5) { v.x = tx; v.z = tz; }
    else { v.x += dvx / dv * rate; v.z += dvz / dv * rate; }
    const dx = v.x * dt;
    const dz = v.z * dt;
    p.footPos.x += dx;
    p.footPos.z += dz;
    return { dx, dz };
  }

  #spendSkillPoint(slot) {
    const me = this.#local();
    if (!me || this.phase !== 'fight') return;
    if (slot < 1 || slot > 6) return;
    const s = me.skills[slot - 1];
    if (!s) return;
    if ((me.skillPoints || 0) <= 0) { this.onToast?.('没有可用技能点：升级才会给点'); return; }
    if (slot > 1 && (me.level || 1) < G.SKILL_UNLOCK_LEVEL_ALL) {
      this.onToast?.('2 级起才能点后面的技能');
      return;
    }
    if ((s.rank || 0) >= this.#skillCap(me.level || 1)) {
      this.onToast?.(`${s.name} 已达当前等级上限 ${this.#skillCap(me.level || 1)} 级`);
      return;
    }
    s.rank = (s.rank || 0) + 1;
    me.skillPoints -= 1;
    this.#applySkillRanks(me);
    this.#syncHp(me, null, true);
    this.onToast?.(`${s.name} ${s.rank > 1 ? `升至 ${s.rank} 级` : '已学习'}`);
  }

  #buyItem(itemId, byId = this.myId) {
    const def = ARENA_ITEM_MAP[itemId];
    const p = this.players.get(byId);
    // 仿 LOL：基地商店活着也能买（开局在基地即可买）；6 格上限，满了必须先卖。
    if (!def || !p) return false;
    if ((p.items || []).length >= 6) {
      if (byId === this.myId) this.onToast?.('装备栏已满（6/6），请先出售一件');
      return false;
    }
    if (p.gold < def.cost) {
      if (byId === this.myId) this.onToast?.(`金币不足：${def.name} 需要 ${def.cost}`);
      return false;
    }
    p.gold -= def.cost;
    p.items = [...(p.items || []), itemId];
    this.#applyItems(p, p.items);
    if (byId === this.myId) this.onToast?.(`已购买 ${def.name}`);
    this.#syncHp(p, null, true);
    return true;
  }

  /** 出售第 idx 件装备：返还 70%（向下取整），并重算面板。 */
  #sellItem(idx, byId = this.myId) {
    const p = this.players.get(byId);
    if (!p || !Number.isInteger(idx)) return false;
    const id = (p.items || [])[idx];
    const def = ARENA_ITEM_MAP[id];
    if (!def) return false;
    // 350×0.7 在浮点下是 244.999…，直接 floor 会少 1 金，这里补一个极小值。
    const refund = Math.floor(def.cost * 0.7 + 1e-6);
    p.items = p.items.filter((_, i) => i !== idx);
    p.gold += refund;
    this.#applyItems(p, p.items);
    if (byId === this.myId) this.onToast?.(`已出售 ${def.name} · 返还 ${refund} 金`);
    this.#syncHp(p, null, true);
    return true;
  }

  #requestBuy(itemId) {
    if (!itemId) return;
    if (this.solo || this.isHost) { this.#buyItem(itemId, this.myId); return; }
    // 不新增消息类型：购买请求同样走 arenaHp，房主在 handleNet 里识别 buy 字段。
    this.net?.send({ t: 'arenaHp', id: this.myId, buy: itemId });
  }

  #requestSell(idx) {
    if (!Number.isInteger(idx)) return;
    if (this.solo || this.isHost) { this.#sellItem(idx, this.myId); return; }
    this.net?.send({ t: 'arenaHp', id: this.myId, sell: idx });
  }

  #buyShopSlot(slot) {
    const id = this.shopUi?.listForHotkey(6)?.[slot - 1];
    if (id) this.#requestBuy(id);
  }

  #isTeammate(a, b) {
    return this.format === 'team' && a && b && a !== b
      && !!a.team && a.team === b.team;
  }

  /** 该玩家的血量/死亡由谁结算：自己、房主（AI）、或单人 */
  #isAuth(p) {
    return !!p && (p.id === this.myId || this.solo || (p.ai && this.isHost));
  }

  #writeBoat(p) {
    if (!p?.boat) return;
    p.boat.pos.x = p.footPos.x;
    p.boat.pos.z = p.footPos.z;
    p.boat.heading = p.footHeading;
  }

  // ---------------------------------------------------------------- 开场

  #buildCinema() {
    const me = this.#local();
    const sp = me ? { x: me.footPos.x, z: me.footPos.z } : { x: 0, z: 30 };
    const d = Math.hypot(sp.x, sp.z) || 1;
    const end = new THREE.Vector3(sp.x * (1 + 11 / d), 5.2, sp.z * (1 + 11 / d));
    const a0 = Math.atan2(sp.z, sp.x);
    const sweep = (ang, h) => new THREE.Vector3(Math.cos(ang) * 34, h, Math.sin(ang) * 34);
    this.cinemaCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 40, 70),
      new THREE.Vector3(0, 24, 48),
      sweep(a0 + 2.2, 9),
      sweep(a0 + 1.1, 7.5),
      sweep(a0 + 0.4, 6),
      end,
    ], false, 'catmullrom', 0.35);
  }

  #makeIntroOverlay() {
    try {
      const el = document.createElement('div');
      el.id = 'arena-intro';
      const title = '终极竞技场';
      const chars = [...title].map((ch, i) => (
        `<span style="animation-delay:${Math.round(i * 60)}ms">${ch}</span>`
      )).join('');
      el.innerHTML = [
        '<div class="ai-veil"></div>',
        '<div class="ai-card">',
        `<div class="ai-title">${chars}</div>`,
        '<div class="ai-rule"></div>',
        '<div class="ai-sub">4 角色步战 · 个人混战</div>',
        '</div>',
        '<div class="ai-foot">《激流勇进》· 先到 10 杀</div>',
        '<div class="ai-count"></div>',
      ].join('');
      document.body.appendChild(el);
      document.body.classList.add('intro-on');
      this.introEl = el;
    } catch { this.introEl = null; }
  }

  #tickIntro() {
    const el = this.introEl;
    if (!el) return;
    el.classList.toggle('ai-out', this.intro <= 0.9);
  }

  #tickIntroCount(sec) {
    const el = this.introEl;
    if (!el) return;
    const c = el.querySelector('.ai-count');
    if (!c) return;
    el.classList.add('ai-counting');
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
    document.body?.classList?.remove('intro-on');
    if (!el) return;
    el.classList.add('ai-done');
    setTimeout(() => el.remove(), 600);
  }

  // ---------------------------------------------------------------- Game 接口

  canControl() {
    const me = this.#local();
    return this.phase === 'fight' && !!me?.alive;
  }

  /** 隐藏船不做物理移动：位姿由 update 直接写入脚点 */
  driveBoat(dt, rawInput) {
    return { ...(rawInput || {}), throttle: 0, steer: 0, drift: false, nitro: false };
  }

  driveAi() {
    return { throttle: 0, steer: 0, drift: false, nitro: false };
  }

  constrainBoat(boat) {
    this.arena?.constrain?.(boat);
  }

  getFollowTarget() {
    const me = this.#local();
    return me?.alive ? this.footCameraTarget : null;
  }

  getFootLockTarget() {
    // 竞技场不做自动锁敌镜头：返回 null 后 Game 走 CameraRig.follow，
    // 镜头只跟随角色面朝方向（带 10° 死区），和怪物模式的下车视角一致。
    return null;
  }

  getLockTarget() { return null; }

  updateCamera(camera, dt) {
    if (this.intro > 0 && this.cinema > 0 && this.phase === 'countdown') {
      const q = Math.min(1, Math.max(0, 1 - this.intro / R.INTRO_TIME));
      const b = Math.sin(q * Math.PI);
      this.cinemaCurve.getPointAt(0, this.camPos);
      camera.position.set(
        this.camPos.x * (1 - 0.15 * b),
        this.camPos.y * (1 - 0.12 * b),
        this.camPos.z * (1 - 0.15 * b),
      );
      camera.lookAt(0, 2 + 4 * b, 0);
      return true;
    }
    if (this.cinema > 0 && this.phase === 'countdown') {
      const p = 1 - this.cinema / R.CINEMA_TIME;
      const u = p * p * (3 - 2 * p);
      this.cinemaCurve.getPointAt(Math.min(0.999, u), this.camPos);
      camera.position.copy(this.camPos);
      const me = this.#local();
      const k = Math.max(0, Math.min(1, (p - 0.7) / 0.3));
      const bx = me?.footPos.x ?? 0;
      const bz = me?.footPos.z ?? 0;
      this.camLook.set(bx * k, 1.4 * k, bz * k);
      camera.lookAt(this.camLook);
      return true;
    }
    const me = this.#local();
    if (!me) return false;
    // V 键俯视角接管（含切回追尾的过渡帧）：阵亡时同样保持俯视，不再走下面的抬镜观战。
    // 注意：阈值不能比 #blendTacticalCamera 的归零阈值（0.004）大，
    // 否则 blend 会卡在 0.0049 永远不归零，下一帧又交回普通追尾。
    if (this.topDown || this.viewBlend > 0) return this.#blendTacticalCamera(camera, dt, me);
    if (me.alive) return false;
    // 阵亡观战：抬起来俯看自己倒下的位置
    const ax = me.footPos.x;
    const az = me.footPos.z;
    const k = 1 - Math.exp(-3.2 * dt);
    this.camPos.set(ax, 8.5, az + 11);
    camera.position.lerp(this.camPos, k);
    this.camLook.lerp(_v.set(ax, 0.6, az), k);
    camera.lookAt(this.camLook);
    return true;
  }

  /**
   * V 键视角插值：追尾机位 ←→ LoL 斜俯视机位。
   *
   * 关键点：切换过程中仍然每帧调用 CameraRig.follow（用同一个本地替身），
   * 这样切回追尾时 rig 的内部 pos/look/heading 都是最新的，不会从旧机位甩回来。
   * 俯视机位只跟角色位置 + camYaw（左键拖动仍可转），不跟角色转身，
   * 所以画面不会因为放技能/挨打自动旋转 —— 与 LoL 的镜头口径一致。
   */
  #blendTacticalCamera(camera, dt, me) {
    const followBoat = this.getFollowTarget() || this.localBoat;
    const rig = this.cameraRig;
    let chaseFov = camera.fov;
    if (rig && followBoat) {
      rig.follow(followBoat, dt, this.clock);
      chaseFov = camera.fov;
    }
    const fx = Math.sin(this.camYaw);
    const fz = Math.cos(this.camYaw);
    const px = me.footPos.x;
    const py = Number.isFinite(me.footY) ? me.footY : 0;
    const pz = me.footPos.z;
    // 滚轮缩放（A1）：viewZoom 1.0~1.6，机位距离/高度/前视一起按 1/zoom 收近，俯角基本不变
    const zk = 1 / clampN(Number(this.viewZoom) || 1, TACTICAL_VIEW.zoomMin, TACTICAL_VIEW.zoomMax);
    const dist = TACTICAL_VIEW.dist * zk;
    const height = TACTICAL_VIEW.height * zk;
    const ahead = TACTICAL_VIEW.lookAhead * zk;
    _v.set(px - fx * dist, py + height, pz - fz * dist);
    this.tdLook.set(px + fx * ahead, py + TACTICAL_VIEW.lookY, pz + fz * ahead);
    if (!this._tdInit) { this.tdPos.copy(_v); this._tdInit = true; }
    // 位置用较快的一阶低通跟随：角色起步/闪避不会把镜头硬拽过去
    this.tdPos.lerp(_v, 1 - Math.exp(-7 * Math.max(1e-4, dt)));

    const target = this.topDown ? 1 : 0;
    this.viewBlend += (target - this.viewBlend) * (1 - Math.exp(-TACTICAL_VIEW.blend * Math.max(1e-4, dt)));
    if (Math.abs(target - this.viewBlend) < 0.004) this.viewBlend = target;

    const b = this.viewBlend;
    if (rig && followBoat) {
      camera.position.lerpVectors(rig.pos, this.tdPos, b);
      this.camLook.lerpVectors(rig.look, this.tdLook, b);
    } else {
      camera.position.lerp(this.tdPos, b * 0.25);
      this.camLook.lerp(this.tdLook, b * 0.25);
    }
    camera.lookAt(this.camLook);
    camera.fov = THREE.MathUtils.lerp(chaseFov, TACTICAL_VIEW.fov, b);
    camera.updateProjectionMatrix();
    return true;
  }

  /** V：斜俯视角（默认） ↔ 追尾视角。纯本地表现，不广播、不影响判定。 */
  #toggleTacticalView() {
    this.topDown = !this.topDown;
    this._tdInit = false;
    this.onToast?.(this.topDown
      ? '已切换：斜俯视角（LoL）· 滚轮缩放 · 再按 V 切回追尾'
      : '已切换：追尾视角 · 再按 V 回到斜俯视角');
  }

  /** 暗角叠加层（2026-12-15 A2）：压暗画面四周 + 冷蓝雪雾边，纯 DOM 表现、不吃输入、不碰 3D。 */
  #makeArenaVignette() {
    if (typeof document === 'undefined') return;
    try {
      if (!document.getElementById('arena-vignette-style')) {
        const st = document.createElement('style');
        st.id = 'arena-vignette-style';
        st.textContent = [
          '#arena-vignette{position:fixed;inset:0;pointer-events:none;z-index:2;',
          'background:radial-gradient(ellipse 78% 74% at 50% 48%,rgba(2,8,20,0) 48%,',
          'rgba(4,12,28,.34) 78%,rgba(2,7,18,.68) 100%),',
          'linear-gradient(180deg,rgba(120,160,210,.08),rgba(0,0,0,0) 34%,rgba(0,0,0,0) 72%,rgba(4,14,32,.22));}',
        ].join('');
        document.head.appendChild(st);
      }
      const el = document.createElement('div');
      el.id = 'arena-vignette';
      document.body.appendChild(el);
      this.vignetteEl = el;
    } catch { this.vignetteEl = null; }
  }

  /**
   * D3 低血量红边（仅本机）：hp/maxHp < 25% 时四周泛红并随血量降低加深；
   * 纯 CSS 叠层、pointer-events none，不改 3D/判定/输入。
   */
  #makeLowHpVignette() {
    if (typeof document === 'undefined') return;
    try {
      if (!document.getElementById('arena-lowhp-style')) {
        const st = document.createElement('style');
        st.id = 'arena-lowhp-style';
        st.textContent = [
          '#arena-lowhp-vignette{position:fixed;inset:0;pointer-events:none;z-index:3;',
          'opacity:0;transition:opacity .22s ease;',
          'background:radial-gradient(ellipse 72% 66% at 50% 50%,rgba(255,30,40,0) 48%,',
          'rgba(150,6,18,.36) 80%,rgba(255,26,40,.72) 100%),',
          'linear-gradient(0deg,rgba(140,6,16,.28),rgba(0,0,0,0) 26%,rgba(0,0,0,0) 74%,rgba(140,6,16,.28));',
          'box-shadow:inset 0 0 110px 20px rgba(255,24,38,.38);}',
          // 呼吸层只做合成器 opacity（不用整屏 filter，避免无头/集显掉帧）
          '#arena-lowhp-vignette::after{content:"";position:absolute;inset:0;opacity:0;',
          'background:radial-gradient(ellipse 72% 66% at 50% 50%,rgba(255,30,40,0) 54%,',
          'rgba(255,40,52,.55) 100%);}',
          '@media (prefers-reduced-motion: no-preference){',
          '#arena-lowhp-vignette[data-active="1"]::after{animation:arena-lowhp-pulse 1.05s ease-in-out infinite alternate;}}',
          '@keyframes arena-lowhp-pulse{from{opacity:0}to{opacity:1}}',
        ].join('');
        document.head.appendChild(st);
      }
      const el = document.createElement('div');
      el.id = 'arena-lowhp-vignette';
      el.dataset.active = '0';
      document.body.appendChild(el);
      this.lowHpEl = el;
    } catch { this.lowHpEl = null; }
  }

  #syncLowHpVignette() {
    const el = this.lowHpEl;
    if (!el) return;
    const me = this.#local();
    const ratio = me && me.maxHp > 0 ? me.hp / me.maxHp : 1;
    const active = !!me && me.alive && this.phase === 'fight' && ratio < 0.25;
    const op = active
      ? Math.max(0, Math.min(1, 0.38 + ((0.25 - ratio) / 0.25) * 0.62))
      : 0;
    // 只在值变化时写 DOM，避免每帧无谓样式失效
    const cache = this._lowHpCache || (this._lowHpCache = { op: -1, active: -1, ratio: '' });
    const opS = op.toFixed(3);
    if (cache.op !== opS) { cache.op = opS; el.style.opacity = opS; }
    const act = active ? 1 : 0;
    if (cache.active !== act) { cache.active = act; el.dataset.active = act ? '1' : '0'; }
    const ratioS = ratio.toFixed(3);
    if (cache.ratio !== ratioS) { cache.ratio = ratioS; el.dataset.ratio = ratioS; }
  }

  /** E1 雪球 HUD（独立小格，不混入 #hero-skill-bar 的 4 招+大招槽位，避免破坏技能栏结构测试）。 */
  #makeSnowballHud() {
    if (typeof document === 'undefined') return;
    try {
      if (!document.getElementById('arena-snowball-style')) {
        const st = document.createElement('style');
        st.id = 'arena-snowball-style';
        st.textContent = [
          '#arena-snowball-hud{position:fixed;right:22px;bottom:108px;z-index:8;pointer-events:none;',
          'display:none;min-width:126px;padding:6px 10px 7px;border-radius:10px;text-align:center;',
          'background:rgba(6,22,38,.8);border:1px solid rgba(140,220,255,.42);color:#e4f7ff;',
          'font:600 12px/1.35 var(--serif,sans-serif);box-shadow:0 3px 12px rgba(0,0,0,.45);}',
          '#arena-snowball-hud b{display:inline-block;min-width:20px;margin-right:5px;padding:1px 5px;',
          'border-radius:5px;background:rgba(159,232,255,.18);border:1px solid rgba(159,232,255,.5);',
          'color:#dff8ff;font-weight:800;}',
          '#arena-snowball-hud em{display:block;margin-top:2px;font-style:normal;font-size:11px;color:#9fd8ff;}',
          '#arena-snowball-hud[data-mode="mark"]{border-color:rgba(255,220,130,.75);',
          'box-shadow:0 0 14px rgba(255,205,100,.3);}',
          '#arena-snowball-hud[data-mode="mark"] em{color:#ffe2a0;}',
          '#arena-snowball-hud[data-mode="cd"] em{color:#9aa9ba;}',
        ].join('');
        document.head.appendChild(st);
      }
      const el = document.createElement('div');
      el.id = 'arena-snowball-hud';
      el.dataset.mode = 'ready';
      el.innerHTML = '<div><b>F</b><span>雪球突进</span></div><em data-sb-state>就绪</em>';
      document.body.appendChild(el);
      this.snowballHud = { el, state: el.querySelector('[data-sb-state]'), mode: 'ready' };
    } catch { this.snowballHud = null; }
  }

  #syncSnowballHud() {
    const h = this.snowballHud;
    if (!h) return;
    const me = this.#local();
    const hide = !me || this.phase !== 'fight' || !me.alive;
    if (h.el.style.display !== (hide ? 'none' : 'block')) h.el.style.display = hide ? 'none' : 'block';
    if (hide) return;
    let mode = 'ready';
    let text = `就绪 · 直线 ${ARENA_SNOWBALL.aim.range}m`;
    if (me.snowMark && me.snowMark.t > 0) {
      mode = 'mark';
      text = `再按 F 突进 ${Math.max(0, me.snowMark.t).toFixed(1)}s`;
    } else if ((me.snowballCd || 0) > 0) {
      mode = 'cd';
      text = `冷却 ${Math.ceil(me.snowballCd)}s`;
    }
    if (h.mode !== mode) { h.mode = mode; h.el.dataset.mode = mode; }
    if (h.state.textContent !== text) h.state.textContent = text;
  }

  /** 命中震屏：Game 在追尾相机摆好之后叠加。缩放吃设置里的 shakeScale。 */
  applyCameraShake(camera, dt) {
    if (!this.shake || this.shake <= 0.001) return;
    const s = this.shake * (this.shakeScale ?? 1);
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s * 0.5;
    camera.position.z += (Math.random() - 0.5) * s;
    this.shake = Math.max(0, this.shake - dt * 14);
  }

  getScoreboard() {
    const me = this.#local();
    const foe = this.#topRival(me);
    return {
      myName: me?.name || '你',
      foeName: foe?.name || '对手',
      myScore: me?.kills || 0,
      foeScore: foe?.kills || 0,
      myHp: me ? me.hp / me.maxHp : 1,
      foeHp: foe ? foe.hp / foe.maxHp : 1,
      round: 1,
      phase: this.phase,
    };
  }

  respawnLocal() {
    const me = this.#local();
    if (!me || me.alive || this.phase !== 'fight') return false;
    this.#respawn(me);
    return true;
  }

  // ---------------------------------------------------------------- 每帧

  update(dt) {
    this.__dt = dt;
    this.clock += dt; // 取消窗口/特效收敛用真实时钟，不被局部顿帧影响
    // 帧时间滑动均值：D2 团战预算按帧率自适应（<45fps 回落保守预算）
    this._dtAvg = (this._dtAvg || 1 / 60) * 0.94 + Math.min(0.1, dt || 1 / 60) * 0.06;
    this.#tickFreeze(dt);
    this.#tickKillSlow(dt);
    this.#tickPhase(dt);
    this.#tickMoveMarker(dt);
    this._noTargetToastT = Math.max(0, this._noTargetToastT - dt);

    const keys = this.input?.keys;
    // Tab 循环切换攻击目标
    const tabDown = down(keys, 'tab');
    if (tabDown && !this._tabHeld && this.phase === 'fight') this.#cycleLock();
    this._tabHeld = tabDown;

    for (const p of this.players.values()) {
      if (p._hpT > 0) p._hpT = Math.max(0, p._hpT - dt);
      if (p.hazardCd > 0) p.hazardCd = Math.max(0, p.hazardCd - dt);
      if (!p.alive) {
        if (p.respawn > 0) {
          p.respawn = Math.max(0, p.respawn - dt);
          if (p.respawn <= 0 && this.#isAuth(p)) this.#respawn(p);
        }
        continue;
      }
      p.invuln = Math.max(0, p.invuln - dt);
      // 保护时间走完就清标记，避免之后技能无敌被误判成复活保护
      if (p.invuln <= 0) p.spawnProtect = false;
      // 倒地计时 / 控制免疫 / 递减链（6 秒内不再倒地就重置连段）
      if (p.knockT > 0) {
        p.knockT = Math.max(0, p.knockT - dt);
        if (p.knockT <= 0) p.ccImmuneT = Math.max(p.ccImmuneT || 0, KNOCK_IMMUNE_TIME);
      }
      if (p.ccImmuneT > 0) p.ccImmuneT = Math.max(0, p.ccImmuneT - dt);
      if (p.ccChainT > 0) {
        p.ccChainT -= dt;
        if (p.ccChainT <= 0) p.ccChain = 0;
      }
      p.noTarget = Math.max(0, p.noTarget - dt);
      p.castLockT = Math.max(0, p.castLockT - dt);
      p.dodgeCd = Math.max(0, p.dodgeCd - dt);
      p.jumpCd = Math.max(0, p.jumpCd - dt);
      p.atkCd = Math.max(0, p.atkCd - dt);
      // E1 雪球冷却 / 命中标记倒计时（目标死亡或到期自动清）
      if (p.snowballCd > 0) p.snowballCd = Math.max(0, p.snowballCd - dt);
      if (p.snowMark) {
        p.snowMark.t -= dt;
        const mkTarget = this.players.get(p.snowMark.id);
        if (p.snowMark.t <= 0 || !mkTarget?.alive) p.snowMark = null;
      }
      if (p.buf) { p.buf.t -= dt; if (p.buf.t <= 0) p.buf = null; }
      this.#tickMana(p, dt);
      for (const s of p.skills) s.cdLeft = Math.max(0, s.cdLeft - dt);
      // 标记倒计时（竞技场新口径）：到期自动清，组合技只认还亮着的标记
      if (p.marks) {
        for (const k in p.marks) {
          const left = (p.marks[k] || 0) - dt;
          if (left <= 0) delete p.marks[k]; else p.marks[k] = left;
        }
      }
      for (const [id, t] of p.lastHitters) {
        const left = t - dt;
        if (left <= 0) p.lastHitters.delete(id); else p.lastHitters.set(id, left);
      }
    }

    for (const p of this.players.values()) {
      if (!p.alive) { this.#updateRig(p, 0); continue; }
      if (p.id === this.myId) {
        if (this.phase === 'fight') this.#updateLocal(p, dt);
        const sp = this.#localSpeed();
        this._localSpeed = sp;
        this.#updateRig(p, sp);
      } else if (p.ai) {
        if (this.phase === 'fight' && this.isHost) this.#updateAi(p, dt);
        this.#updateRig(p, this.#speedOf(p));
      } else {
        // 真人远端：位置由 Game 的 snap 插值写进 boat，这里只同步到脚点
        p.footPos.x = p.boat.pos.x;
        p.footPos.z = p.boat.pos.z;
        p.footHeading = p.boat.heading || p.footHeading;
        p.footY = R.GROUND_Y;
        this.#updateRig(p, this.#speedOf(p));
      }
      this.#writeBoat(p);
      this.#tickUltCast(p, dt);
      this.#tickArenaCast(p, dt);
      this.#tickBasicShot(p, dt);
      this.#tickSwordState(p, dt);
      this.#tickArenaShield(p, dt);
      this.#tickUltFx(p, dt);
    }
    this.#updateOcclusion(dt);
    this.#updateBrush(dt);
    this.#updateTowerRangeWarning(dt);

    // 相机跟随点必须每帧同步；Game 在 update 之前读它，所以这里是上一帧的脚点，
    // 差一帧在 60fps 下不可感知，和怪物模式下车的口径一致。
    const meCam = this.#local();
    if (meCam) {
      this.footCameraTarget.pos.set(meCam.footPos.x, meCam.footY, meCam.footPos.z);
      // 镜头朝鼠标方向，而不是角色面朝方向（LOL 式操作）
      this.footCameraTarget.heading = this.camYaw;
      this.footCameraTarget.camYaw = this.camYaw;
      this.footCameraTarget.speed = this._localSpeed || 0;
    }

    // 锁定目标失效（死亡/刚复活无敌）就自动清掉，避免技能一直朝尸体放
    if (this.lockId) {
      if (this.lockKind === 'npc') {
        // 小兵 / 塔 / 兵营 / 水晶统一走 enemiesInRange，避免点到兵营/水晶后被误判失效。
        const meLk = this.#local();
        const u = meLk && this.lane
          ? this.lane.enemiesInRange(meLk.team, meLk.footPos.x, meLk.footPos.z, 1e6)
            .find((n) => n.id === this.lockId)
          : null;
        if (!u || u.alive === false) this.#setLock(null, null);
      } else {
        const lk = this.players.get(this.lockId);
        if (lk && (!lk.alive || lk.noTarget > 0 || this.#hiddenFromLocal(lk))) {
          this.#setLock(null, null);
        }
      }
    }
    this.#updateLockRing();
    this.#updateAttackRangeRing(dt);

    // 本地与 AI 的战斗输入
    if (this.phase === 'fight') {
      const me = this.#local();
      if (me?.alive) this.#localCombat(me);
      if (this.isHost) {
        for (const p of this.players.values()) {
          if (p.ai && p.alive) this.#aiCombat(p, dt);
        }
      }
    }

    // 双火箭炮灼烧区：站进粒子柱每 0.6s 掉一次血
    if (this.phase === 'fight') this.#updateHazards();
    // 竞技场新口径技能：地面延迟圈与飞行弹道（表现 + 本地权威结算）
    this.#tickArenaZones(dt);
    this.#tickArenaAim(dt);
    this.skillProjectileFx?.update(dt);
    this.#tickArenaBolts();
    this.#tickPendingShots(dt);

    // 大乱斗兵线：房主推进小兵/塔/水晶，客机只应用快照
    this.lane?.update(dt, this.phase);

    // 程序化火星/冲击环跟随相机（雪片类按距离收尺寸，传 camera）；D3 击杀慢动作只压特效层 dt
    const fxSlowK = this.killSlowT > 0 ? 0.35 : 1;
    this.skillFx?.update?.(dt * fxSlowK, this.camera);
    this.#updateHpBars(dt);
    this.#updateFootShadows();
    this.pvpFeedback.t = Math.max(0, this.pvpFeedback.t - dt);
    if (this.pvpFeedback.t <= 0) {
      this.pvpFeedback.hits = 0;
      this.pvpFeedback.damage = 0;
    }
    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      this.killFeed[i].t -= dt;
      if (this.killFeed[i].t <= 0) this.killFeed.splice(i, 1);
    }

    if (this.isHost && this.phase === 'fight') this.#checkMatchEnd();
    this.#tickPassive(dt);
    this.#syncHud();
    this.#syncGrowthHud();
    this.#syncDeathShop();
    this.#syncLowHpVignette();
    this.#syncSnowballHud();
  }

  #tickPhase(dt) {
    if (this.phase === 'countdown') {
      if (this.intro > 0) {
        this.intro = Math.max(0, this.intro - dt);
        this.#tickIntro();
        if (this.intro <= 0 && this.cinema <= 0) this.#endIntro();
      } else if (this.cinema > 0) {
        this.cinema = Math.max(0, this.cinema - dt);
        if (this.cinema <= R.COUNTDOWN) {
          this.countdown = Math.min(this.countdown, this.cinema);
          this.#tickIntroCount(this.cinema);
        }
        if (this.cinema <= 0) {
          this.countdown = 0;
          this.onCinemaEnd?.();
          this.#endIntro();
        }
      } else {
        this.countdown -= dt;
        if (this.countdown <= 0) {
          this.countdown = 0;
          this.phase = 'fight';
          this.onToast?.('开战！');
        }
      }
    } else if (this.phase === 'fight') {
      // 大乱斗：不设时间上限，唯一胜负是推掉对方水晶。
      // timeLeft 保留字段但不再倒数（HUD 改显示兵线/水晶进度）。
    }
  }

  // ---------------------------------------------------------------- 移动

  /**
   * 本地移动方向：WASD/方向键优先；没有键盘输入时跟随右键点地板的 moveGoal。
   * 世界坐标直接朝目标走，与镜头 yaw 无关（LOL 点地板口径）。
   */
  /**
   * 点地板路径绕建筑（2026-12-15 B5）：直线被活着的塔 / 兵营 / 水晶圆挡住时，
   * 用稳定的一侧绕行点通过，而不是逐帧重选切线方向。
   * 目标本身就在圆里（点塔脚/水晶）不绕，保留「想贴近建筑」的原意。返回单位方向。
   */
  #steerAroundBuildings(p, ux, uz, gx, gz) {
    const lane = this.lane;
    if (!lane) return [ux, uz];
    const px = p.footPos.x;
    const pz = p.footPos.z;
    const obstacles = [];
    for (const t of lane.towers || []) if (t.alive) obstacles.push([t.x, t.z, ARENA_COLLIDERS.tower]);
    for (const key of ['blue', 'red']) {
      const inh = lane.inhib?.[key];
      if (inh?.alive) obstacles.push([inh.x, inh.z, ARENA_COLLIDERS.inhib]);
      const nx = lane.nexus?.[key];
      if (nx?.alive) obstacles.push([nx.x, nx.z, ARENA_COLLIDERS.nexus]);
    }
    let detour = null;
    let detourDistance = Infinity;
    for (const [ox, oz, rad] of obstacles) {
      const r = rad + ARENA_COLLIDERS.player + 0.35;
      const goalD = Math.hypot(gx - ox, gz - oz);
      if (goalD < r + 0.4) {
        // 点击建筑底座时，原逻辑把“建筑圆内”当成可到达目标，
        // 但 #collideUnits 会持续把角色推出，导致右键方向左右抖动。
        // 把目标钳到建筑外沿最近点，让角色稳定停在可攻击距离。
        const fromX = px - ox;
        const fromZ = pz - oz;
        const fromD = Math.hypot(fromX, fromZ) || 1;
        const stopR = rad + ARENA_COLLIDERS.player + 0.65;
        const wx = ox + fromX / fromD * stopR;
        const wz = oz + fromZ / fromD * stopR;
        const dx = wx - px;
        const dz = wz - pz;
        const dl = Math.hypot(dx, dz) || 1;
        return [dx / dl, dz / dl];
      }
      const vx = gx - px;
      const vz = gz - pz;
      const len = Math.hypot(vx, vz);
      if (len < 1e-4) continue;
      const rx = vx / len;
      const rz = vz / len;
      const along = (ox - px) * rx + (oz - pz) * rz;
      if (along <= 0 || along >= len) continue;
      const cx = px + rx * along;
      const cz = pz + rz * along;
      const miss = Math.hypot(ox - cx, oz - cz);
      if (miss >= r || along >= detourDistance) continue;
      // 同一障碍始终从同一侧绕，避免正对建筑时微小位置误差令左右选择反复翻转。
      const side = Math.sin(ox * 12.9898 + oz * 78.233) < 0 ? -1 : 1;
      const sign = Math.sign((ox - px) * rz - (oz - pz) * rx) || side;
      const nx = -rz * sign;
      const nz = rx * sign;
      const wx = cx + nx * (r + 0.75);
      const wz = cz + nz * (r + 0.75);
      const dx = wx - px;
      const dz = wz - pz;
      const dl = Math.hypot(dx, dz) || 1;
      detour = [dx / dl, dz / dl];
      detourDistance = along;
    }
    return detour || [ux, uz];
  }

  #desiredDir(p, rawThrottle, rawSteer) {
    if (Math.abs(rawThrottle) + Math.abs(rawSteer) > 0.01) {
      const [mx, mz] = this.#screenDir(rawThrottle, rawSteer);
      const len = Math.hypot(mx, mz);
      if (len > 1e-4) return { x: mx / len, z: mz / len, mag: Math.min(1, len) };
    }
    if (p.id !== this.myId) return { x: 0, z: 0, mag: 0 };
    // H 原地站定（B4）：不追锁定、不点地板、不走 attack move，射程内仍会自动普攻
    if (this.holdPos) return { x: 0, z: 0, mag: 0 };
    // LOL 口径：锁定目标后自动跑到「最大攻击距离」再停，而不是傻站在原地等目标进来。
    if (this.attackGoal && this.lockId) {
      const lk = this.#lockedFor(p);
      if (lk) {
        const dx = lk.footPos.x - p.footPos.x;
        const dz = lk.footPos.z - p.footPos.z;
        const d = Math.hypot(dx, dz) || 1;
        if (d > this.#attackRangeOf(p, lk)) {
          const st = this.#steerAroundBuildings(p, dx / d, dz / d, lk.footPos.x, lk.footPos.z);
          return { x: st[0], z: st[1], mag: 1 };
        }
        return { x: 0, z: 0, mag: 0 };
      }
    }
    // attack move：朝落点走，但沿途有敌人进攻击范围就停下来自动打（不重新锁定）。
    if (this.attackMoveGoal) {
      const at = this.#attackMoveTarget(p);
      // 射程内有目标就站定开打（不看 atkCd / 前摇锁：否则出手后一帧就又被目标速度带走）
      if (at) return { x: 0, z: 0, mag: 0 };
      const dx = this.attackMoveGoal.x - p.footPos.x;
      const dz = this.attackMoveGoal.z - p.footPos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) {
        this.attackMoveGoal = null;
        this.attackMoveTargetId = null;
        return { x: 0, z: 0, mag: 0 };
      }
      const st = this.#steerAroundBuildings(p, dx / d, dz / d, this.attackMoveGoal.x, this.attackMoveGoal.z);
      return { x: st[0], z: st[1], mag: 1 };
    }
    if (this.moveGoal) {
      const dx = this.moveGoal.x - p.footPos.x;
      const dz = this.moveGoal.z - p.footPos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) { this.moveGoal = null; return { x: 0, z: 0, mag: 0 }; }
      const st = this.#steerAroundBuildings(p, dx / d, dz / d, this.moveGoal.x, this.moveGoal.z);
      return { x: st[0], z: st[1], mag: 1 };
    }
    return { x: 0, z: 0, mag: 0 };
  }

  #updateLocal(p, dt) {
    const keys = this.input?.keys;
    // 倒地硬直：只接受 Shift 受身，其余移动/攻击输入全部无效
    if ((p.knockT || 0) > 0) {
      const shiftDown = down(keys, 'shift');
      const elapsed = (p.knockDur || 0) - p.knockT;
      if (shiftDown && !p._dodgeHeld && elapsed <= KNOCK_RECOVER_WINDOW) {
        p.knockT = 0;
        p.castLockT = 0;
        p.ccImmuneT = Math.max(p.ccImmuneT || 0, KNOCK_IMMUNE_TIME);
        p.invuln = Math.max(p.invuln || 0, 0.3);
        p.rig?.play?.('dodge', { once: true, fade: 0.05 });
        this.onToast?.('受身成功 · 短暂无敌');
        audio.play('perfect_start', { vol: 0.55 });
      }
      p._dodgeHeld = shiftDown;
      if (p.footVel) { p.footVel.x = 0; p.footVel.z = 0; }
      return;
    }
    // E1 雪球冲脸（Mark/Dash 第二段）：沿直线高速位移到目标身前 1.2m，期间不可移动/出手
    if (p.snowDashT > 0 && p.snowDash) {
      const d = p.snowDash;
      d.t += dt;
      const k = Math.min(1, d.t / Math.max(0.05, d.dur));
      p.footPos.x = d.fromX + (d.toX - d.fromX) * k;
      p.footPos.z = d.fromZ + (d.toZ - d.fromZ) * k;
      if (p.footVel) { p.footVel.x = 0; p.footVel.z = 0; }
      p.footHeading = Math.atan2(d.toX - d.fromX || Math.sin(p.footHeading),
        d.toZ - d.fromZ || Math.cos(p.footHeading));
      p.snowDashT = Math.max(0, d.dur - d.t);
      p._snowTrailAcc = (p._snowTrailAcc || 0) + dt;
      if (p._snowTrailAcc >= 0.035) {
        p._snowTrailAcc = 0;
        this.skillFx?.trail?.(ARENA_SNOWBALL.fx.trail, {
          x: p.footPos.x, y: 1.15, z: p.footPos.z,
        });
      }
      if (k >= 1) {
        p.snowDash = null;
        p.snowDashT = 0;
        p.castLockT = Math.max(p.castLockT || 0, 0.06);
        this.skillFx?.hitShape?.('shatter', {
          x: p.footPos.x, y: 1.15, z: p.footPos.z, color: 0xbfeaff, scale: 0.7,
        });
      }
      // 镜头跟随点同步、着地/边界约束照常；input 缓冲在下次正常帧处理
      this.#stepVertical(p, dt);
      this.#clampArena(p);
      this.#writeBoat(p);
      return;
    }
    const rawThrottle = this.input?.throttle || 0;
    const rawSteer = this.input?.steer || 0;
    // 一旦玩家碰 WASD，点地板/自动追击/attack move 全部让位给键盘（保留 lockId，回到射程仍会自动打）
    const keyMovingNow = Math.abs(rawThrottle) + Math.abs(rawSteer) > 0.01
      || ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']
        .some((k) => down(keys, k));
    if (p.id === this.myId && keyMovingNow) {
      this.moveGoal = null;
      this.attackGoal = null;
      this.attackMoveGoal = null;
      this.attackMoveTargetId = null;
      this.holdPos = false; // 一碰 WASD 自动解除原地站定
    }
    // 显式移动指令打断「普攻前摇/后摇」；正在施放的技能前摇不可被移动取消（LoL 口径，见 #interruptLocalAction）。
    // 例外：attack move 自己因射程内出现敌人而停步开打时，不能把刚起的普攻前摇当成「移动取消」掐掉。
    const amAutoFight = !!this.attackMoveGoal && !!this.#attackMoveTarget(p);
    if (p.id === this.myId && (keyMovingNow || this.moveGoal || (this.attackMoveGoal && !amAutoFight))) {
      this.#interruptLocalAction(p);
    }

    // 闪避（边沿触发）；施法/攻击动作未播完时不能闪避。
    // 命中帧后的取消窗口里提前放行：打中人可以立刻闪避、跳过后摇。
    const dodgeDown = down(keys, 'shift');
    const dodgeCancel = p.id === this.myId && (this.clock || 0) < (this.cancelUntil || 0);
    if (dodgeDown && !p._dodgeHeld && p.dodgeCd <= 0
      && (p.id === this.myId || !this.#moveLocked(p) || dodgeCancel)) {
      // 闪避＝闪现口径：可以插入施法前摇（force 强打断），这是技能读条期间唯一放行的动作
      this.#interruptLocalAction(p, true);
      const fx = Math.sin(p.footHeading);
      const fz = Math.cos(p.footHeading);
      let dx = fx;
      let dz = fz;
      const aim = this.#desiredDir(p, rawThrottle, rawSteer);
      if (aim.mag > 0.001) { dx = aim.x; dz = aim.z; }
      p.dodgeDir = { x: dx, z: dz };
      p.dodgeT = R.DODGE_TIME;
      p.dodgeCd = R.DODGE_CD;
      p.invuln = Math.max(p.invuln, R.DODGE_TIME);
      p.castLockT = Math.max(p.castLockT, R.DODGE_TIME);
      p.footHeading = Math.atan2(dx, dz);
      p.rig?.play?.('dodge', { once: true, fade: 0.05 });
      p.lockAction = p.rig?.current || null;
      this.fx?.play?.('fxSonicBoom', p.footPos.x, 1.2, p.footPos.z, 0.55);
      this.#sendSkill({ from: p.id, kind: 'pvp', skillId: 'dodge', clip: 'dodge' });
    }
    p._dodgeHeld = dodgeDown;

    if (p.dodgeT > 0) {
      // 闪避是独立于着底力的位移（瞬间冲刺），期间水平速度按冲刺速度计，
      // 结束交由 #groundMove 从该速度摩擦衰减，不会「闪完还在滑」。
      const dir = p.dodgeDir || { x: Math.sin(p.footHeading), z: Math.cos(p.footHeading) };
      const dodgeSpd = R.DODGE_DIST / R.DODGE_TIME;
      if (p.footVel) { p.footVel.x = dir.x * dodgeSpd; p.footVel.z = dir.z * dodgeSpd; }
      p.footPos.x += dir.x * dodgeSpd * dt;
      p.footPos.z += dir.z * dodgeSpd * dt;
      p.dodgeT = Math.max(0, p.dodgeT - dt);
    } else {
      // 命中取消窗口里允许走A：跳过收招硬直，但速度略降，避免"滑步"。
      const cancelWalk = p.id === this.myId && (this.clock || 0) < (this.cancelUntil || 0);
      if (cancelWalk || !this.#moveLocked(p)) {
        const dir = this.#desiredDir(p, rawThrottle, rawSteer);
        // 着底力：目标速度经加速度/摩擦逼近后积分位移；到位（mag≈0）时靠摩擦刹停。
        const spdMul = cancelWalk ? 0.82 : 1;
        this.#groundMove(p, dir, this.#moveSpeedOf(p) * spdMul, dt);
        if (dir.mag > 0.001) {
          const want = Math.atan2(dir.x, dir.z);
          let dh = want - p.footHeading;
          while (dh > Math.PI) dh -= Math.PI * 2;
          while (dh < -Math.PI) dh += Math.PI * 2;
          p.footHeading += THREE.MathUtils.clamp(dh, -14 * dt, 14 * dt);
        }
      } else {
        // 施法/受击锁动作期间原地站定：着底力速度也立刻归零，避免松手还在滑。
        if (p.footVel) { p.footVel.x = 0; p.footVel.z = 0; }
      }
    }

    // 跳跃（跳跃本身不锁移动；但攻击/技能/受击动作没播完不能起跳）
    if ((p.id === this.myId || !this.#moveLocked(p)) && down(keys, ' ')
      && p.jumpCd <= 0 && p.footY <= R.GROUND_Y + 0.02) {
      this.#interruptLocalAction(p);
      p.footVy = R.JUMP_VY;
      p.jumpCd = 0.7;
      p.rig?.play?.('jump', { once: true });
    }
    this.#stepVertical(p, dt);
    this.#clampArena(p);
    this.#writeBoat(p);
  }

  // ---------------------------------------------------------------- AI 大脑（状态机 + 效用打分）
  /**
   * 每个 AI 每 0.3s 重新评一次「当前该干什么」，只允许一个活跃模式（同 Dota2 Bot 的 desire 口径）：
   *   retreat 撤退 / heal 回血包 / engage 开团 / push 推塔推线 / defend 守塔 / lane 跟线
   * 移动与出手由 #updateAi / #aiCombat 按模式执行，决策全程本地（房主权威），不新增网络消息。
   */
  #aiThink(p, dt) {
    p.aiThinkT = (p.aiThinkT || 0) - dt;
    p.aiShopT = (p.aiShopT || 0) - dt;
    if (p.aiShopT <= 0) {
      p.aiShopT = AI_TUNE.SHOP_INTERVAL;
      this.#aiBuyGear(p);
    }
    if (p.aiThinkT > 0) return;
    p.aiThinkT = AI_TUNE.THINK * (0.85 + Math.random() * 0.3);

    const hp = p.maxHp > 0 ? p.hp / p.maxHp : 1;
    const relic = this.#aiNearestRelic(p);
    // 集火残血（B2）：同视野内优先血量百分比最低的敌人（hp<40% 权重 ×1.6），不再只打最近的人
    const foe = this.#aiFocusTarget(p, AI_TUNE.SIGHT);
    const foeDist = foe
      ? Math.hypot(foe.footPos.x - p.footPos.x, foe.footPos.z - p.footPos.z) : Infinity;
    const tower = this.#aiFoeTowerNear(p, AI_TUNE.TOWER_CAUTION);
    const covered = tower ? this.#aiTowerCovered(p, tower) : false;
    const towerOnMe = !!(tower && tower.targetId === p.id);
    const allies = this.#aiHeroesNear(p, AI_TUNE.GROUP_RADIUS, true);
    const foes = this.#aiHeroesNear(p, AI_TUNE.GROUP_RADIUS, false);

    // --- 效用打分（0~1），最高分即活跃模式
    const score = { retreat: 0, heal: 0, engage: 0, push: 0, defend: 0, lane: 0.3 };
    if (hp < AI_TUNE.RETREAT_HP) score.retreat = 1;
    else if (hp < AI_TUNE.RETREAT_HP_DANGER && foe) score.retreat = 0.88;
    // 被敌塔点着打：血过半就直接脱塔（用户反馈的「越塔追人被打死」）
    if (towerOnMe && hp < 0.6) score.retreat = Math.max(score.retreat, 0.92);
    // 人数明显吃亏：先撤，不硬换
    if (foes >= allies + 2 && hp < 0.72) score.retreat = Math.max(score.retreat, 0.62);
    if (relic && hp < AI_TUNE.HEAL_HP && score.retreat < 0.95) {
      score.heal = Math.min(0.95, 0.45 + (AI_TUNE.HEAL_HP - hp) * 1.5);
    }
    if (foe && hp > AI_TUNE.ENGAGE_HP) {
      const foeUnderTower = tower && this.#aiNearTower(tower, foe.footPos.x, foe.footPos.z);
      const selfUnderTower = tower && this.#aiNearTower(tower, p.footPos.x, p.footPos.z);
      const okTower = (!foeUnderTower && !selfUnderTower) || covered;
      const okNum = foes <= allies + 1;
      if (okTower && okNum) score.engage = 0.72 + (foeDist < 8 ? 0.1 : 0);
      else if (okNum && foeDist < 5 && hp > 0.72 && !foeUnderTower) {
        score.engage = 0.5; // 敌人贴脸才被迫换血（对方站在塔里就绝不追进塔）
      }
    }
    if (!foe) {
      const twin = this.#aiPushTower(p);
      if (twin && this.#aiTowerCovered(p, twin)) score.push = 0.6;
      else if (this.#aiFrontMinion(p)) score.push = 0.46;
      const defTower = this.#aiDefendTower(p);
      if (defTower && this.#aiEnemyMinionsNear(defTower, AI_TUNE.DEFEND_RADIUS) > 0) {
        score.defend = 0.66;
      }
    }

    let mode = 'lane';
    let best = score.lane;
    for (const k of ['retreat', 'heal', 'engage', 'push', 'defend']) {
      if (score[k] > best) { best = score[k]; mode = k; }
    }

    // --- 追击 leash（LOL 口径：追人不能追到天涯，进塔就放）
    if (mode === 'engage' && foe) {
      if (!p.aiLeashAt) p.aiLeashAt = { x: p.footPos.x, z: p.footPos.z };
      const leashD = Math.hypot(p.footPos.x - p.aiLeashAt.x, p.footPos.z - p.aiLeashAt.z);
      const foeUnderTower = tower
        && this.#aiNearTower(tower, foe.footPos.x, foe.footPos.z) && !covered;
      if (leashD > AI_TUNE.LEASH_DIST || foeUnderTower) {
        mode = 'lane';
        p.aiLeashAt = null;
      }
    } else {
      p.aiLeashAt = null;
    }

    // --- 各模式给出移动目标
    let goal = null;
    let targetHero = null;
    let targetTower = null;
    if (mode === 'engage') {
      targetHero = foe;
      goal = { x: foe.footPos.x, z: foe.footPos.z };
    } else if (mode === 'retreat' || mode === 'heal') {
      goal = relic ? { x: relic.x, z: relic.z } : this.#aiBasePoint(p);
    } else if (mode === 'defend') {
      const dt2 = this.#aiDefendTower(p);
      const m = this.#aiNearestEnemyMinion(p, dt2 ? { x: dt2.x, z: dt2.z } : null, 16);
      goal = m ? { x: m.x, z: m.z } : (dt2 ? { x: dt2.x, z: dt2.z } : this.#aiLanePoint(p));
    } else if (mode === 'push') {
      const tw = this.#aiPushTower(p);
      if (tw) {
        targetTower = tw;
        // 没兵扛塔就在塔射程外等兵，不裸站在塔下
        const inside = this.#aiNearTower(tw, p.footPos.x, p.footPos.z);
        goal = (!inside || this.#aiTowerCovered(p, tw))
          ? { x: tw.x, z: tw.z }
          : this.#aiTowerEdge(tw, p);
      } else {
        const u = this.lane?.nearestUnit?.(p.team, p.footPos.x, p.footPos.z, 30);
        goal = u ? { x: u.x, z: u.z } : this.#aiLanePoint(p);
      }
    } else {
      goal = this.#aiLanePoint(p);
    }

    // 抱团跟线：非撤退状态时把目标往同队 AI 重心拉一点，避免一个个送
    if (mode !== 'retreat' && mode !== 'heal') {
      const mate = this.#aiMateCenter(p);
      if (mate) {
        const w = AI_TUNE.GROUP_WEIGHT;
        goal = { x: goal.x * (1 - w) + mate.x * w, z: goal.z * (1 - w) + mate.z * w };
      }
    }

    // 硬约束（塔危害场）：只要站在「没兵扛」的敌塔射程里，不管什么模式都先退到塔外。
    // 打分只是倾向，这一条是兜底——用户反馈的「越塔追着我打」就靠它堵死。
    const threatTower = this.#aiFoeTowerNear(p, 0.2);
    let towerEscape = false;
    if (mode !== 'retreat' && mode !== 'heal'
      && threatTower && !this.#aiTowerCovered(p, threatTower)
      && this.#aiNearTower(threatTower, p.footPos.x, p.footPos.z)) {
      goal = this.#aiTowerEdge(threatTower, p);
      towerEscape = true;
      if (mode === 'engage') mode = 'push';
    }

    if (!goal) goal = this.#aiLanePoint(p);
    p.aiMode = mode;
    p.aiGoal = goal;
    p.aiBrain = { mode, score: best, targetHero, targetTower, towerEscape };
  }

  /** AI 自动出装：按近战/远程两套顺序买，够钱才买下一件（就走现有 #buyItem，无新消息）。 */
  #aiBuyGear(p) {
    if (!p?.ai || !this.#isAuth(p)) return;
    if ((p.items || []).length >= 6) return;
    const plan = p.panel.attack.type === 'melee' ? AI_BUILD.melee : AI_BUILD.ranged;
    for (const id of plan) {
      if ((p.items || []).includes(id)) continue;
      const def = ARENA_ITEM_MAP[id];
      if (!def) continue;
      if (p.gold < def.cost) return; // 等钱，下一轮再看
      this.#buyItem(id, p.id);
      return;
    }
  }

  /** 最近的己方可用血包（lane 系统刷新，拾取半径 2.2）。 */
  #aiNearestRelic(p) {
    const list = this.lane?.relics;
    if (!list?.length) return null;
    let best = null;
    let bd = AI_TUNE.RELIC_SEARCH;
    for (const r of list) {
      if (!r.active || r.team !== p.team) continue;
      const d = Math.hypot(r.x - p.footPos.x, r.z - p.footPos.z);
      if (d < bd) { bd = d; best = r; }
    }
    return best ? { x: best.x, z: best.z, d: bd } : null;
  }

  /** 附近英雄数量（不含自己；allies=true 数队友，false 数敌人）。草丛里的敌人不算。 */
  #aiHeroesNear(p, radius, allies) {
    let n = 0;
    for (const q of this.players.values()) {
      if (q === p || !q.alive) continue;
      const mate = this.#isTeammate(p, q) || (!!q.team && q.team === p.team);
      if (allies ? !mate : mate) continue;
      if (!allies && this.#hiddenFrom(p, q)) continue;
      if (Math.hypot(q.footPos.x - p.footPos.x, q.footPos.z - p.footPos.z) <= radius) n++;
    }
    return n;
  }

  /** 最近的一座存活敌塔（含射程外的安全余量）。 */
  #aiFoeTowerNear(p, pad = 0) {
    let best = null;
    let bd = Infinity;
    for (const t of this.lane?.towers || []) {
      if (!t.alive || t.team === p.team) continue;
      const d = Math.hypot(t.x - p.footPos.x, t.z - p.footPos.z);
      if (d <= L.TOWER_RANGE + pad && d < bd) { bd = d; best = t; }
    }
    return best;
  }

  #aiNearTower(tower, x, z) {
    return !!tower && Math.hypot(tower.x - x, tower.z - z) <= L.TOWER_RANGE + AI_TUNE.TOWER_COVER_PAD;
  }

  /** 有没有己方小兵在塔的射程里替英雄扛塔（LOL 口径：没兵扛不进塔）。 */
  #aiTowerCovered(p, tower) {
    if (!tower || !this.lane?.minions) return false;
    for (const m of this.lane.minions.values()) {
      if (m.team !== p.team || !m.alive) continue;
      if (Math.hypot(m.x - tower.x, m.z - tower.z) <= L.TOWER_RANGE - 1) return true;
    }
    return false;
  }

  /** 最近的存活敌塔（推塔目标，不限距离）。 */
  #aiPushTower(p) {
    let best = null;
    let bd = Infinity;
    for (const t of this.lane?.towers || []) {
      if (!t.alive || t.team === p.team) continue;
      const d = Math.hypot(t.x - p.footPos.x, t.z - p.footPos.z);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  /** 己方最靠前、且被骚扰的塔（守塔模式用）。 */
  #aiDefendTower(p) {
    let best = null;
    let bd = Infinity;
    for (const t of this.lane?.towers || []) {
      if (!t.alive || t.team !== p.team) continue;
      const d = Math.hypot(t.x - p.footPos.x, t.z - p.footPos.z);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  #aiEnemyMinionsNear(tower, radius) {
    let n = 0;
    for (const m of this.lane?.minions?.values?.() || []) {
      if (!m.alive || m.team !== (tower.team === 'blue' ? 'red' : 'blue')) continue;
      if (Math.hypot(m.x - tower.x, m.z - tower.z) <= radius) n++;
    }
    return n;
  }

  #aiNearestEnemyMinion(p, at, radius) {
    const list = this.lane?.minions?.values?.() || [];
    let best = null;
    let bd = radius;
    for (const m of list) {
      if (!m.alive || m.team === p.team) continue;
      const d = Math.hypot(m.x - (at?.x ?? p.footPos.x), m.z - (at?.z ?? p.footPos.z));
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  }

  /** 己方推进方向最靠前的小兵（跟线锚点）。 */
  #aiFrontMinion(p) {
    const dir = p.team === 'blue' ? 1 : -1;
    let best = null;
    let bz = -Infinity;
    for (const m of this.lane?.minions?.values?.() || []) {
      if (!m.alive || m.team !== p.team) continue;
      const v = m.z * dir;
      if (v > bz) { bz = v; best = m; }
    }
    return best;
  }

  /** 跟线点：己方最前兵再往前 2.5m；没兵就压在敌塔射程外等兵，不裸进塔。 */
  #aiLanePoint(p) {
    const dir = p.team === 'blue' ? 1 : -1;
    const front = this.#aiFrontMinion(p);
    if (front) return { x: front.x * 0.7, z: front.z + dir * 2.5 };
    const tw = this.#aiFoeTowerNear(p, 26);
    if (tw) return this.#aiTowerEdge(tw, p);
    return { x: p.footPos.x * 0.4, z: dir * (L.TOWER_Z[0] - 6) };
  }

  #aiBasePoint(p) {
    const dir = p.team === 'blue' ? 1 : -1;
    return { x: 0, z: -dir * (L.NEXUS_Z - 10) };
  }

  /** 同队 AI 队友重心（不跟真人，避免 AI 黏着玩家转）。 */
  #aiMateCenter(p) {
    let sx = 0;
    let sz = 0;
    let n = 0;
    for (const q of this.players.values()) {
      if (q === p || !q.ai || !q.alive) continue;
      if (!(this.#isTeammate(p, q) || q.team === p.team)) continue;
      if (Math.hypot(q.footPos.x - p.footPos.x, q.footPos.z - p.footPos.z) > AI_TUNE.GROUP_RADIUS) continue;
      sx += q.footPos.x; sz += q.footPos.z; n++;
    }
    return n ? { x: sx / n, z: sz / n } : null;
  }

  /** 塔射程外的等待点（在塔与自己连线上退到安全距离）。 */
  #aiTowerEdge(tower, p) {
    const dx = p.footPos.x - tower.x;
    const dz = p.footPos.z - tower.z;
    const d = Math.hypot(dx, dz) || 1;
    const r = L.TOWER_RANGE + AI_TUNE.TOWER_COVER_PAD + 1.5;
    return { x: tower.x + (dx / d) * r, z: tower.z + (dz / d) * r };
  }

  /**
   * AI 英雄索敌（B2 集火残血）：视野内可见敌方英雄按「距离 − 残血收益」打分，
   * 血量 <40% 的敌人收益 ×1.6（LOL 口径越残血越优先集火），不再机械地只打最近目标。
   */
  #aiFocusTarget(p, radius) {
    let best = null;
    let bestScore = -Infinity;
    for (const q of this.players.values()) {
      if (q === p || !q.alive) continue;
      if (this.#isTeammate(p, q) || (!!q.team && q.team === p.team)) continue;
      if (this.#hiddenFrom(p, q) || q.noTarget > 0) continue;
      const d = Math.hypot(q.footPos.x - p.footPos.x, q.footPos.z - p.footPos.z);
      if (d > radius) continue;
      const hpR = q.maxHp > 0 ? q.hp / q.maxHp : 1;
      const low = hpR < 0.4 ? 1.6 : 1;
      const score = -d + (1 - hpR) * 14 * low;
      if (score > bestScore) { bestScore = score; best = q; }
    }
    return best;
  }

  /**
   * AI 躲技能（B2）：敌方已铺下的地面延迟圈 + 正在读条的直线/落点/近身 AoE 前摇
   * → 返回一个「离开危险区」的单位方向（垂直侧移 / 往外走）；安全时返回 null。
   */
  #aiDodgeVec(p) {
    let dx = 0;
    let dz = 0;
    let urgent = 0;
    const px = p.footPos.x;
    const pz = p.footPos.z;
    const hostile = (q) => q && this.#isTeammate(p, q) === false
      && !(!!q.team && q.team === p.team);
    for (const z of this.arenaZones || []) {
      if (!z || z.heal > 0) continue;
      const from = this.players.get(z.from);
      if (!from || !hostile(from)) continue;
      const left = (z.delay || 0) - (z.t || 0);
      if (left <= 0 || left > 0.55) continue;
      const ox = px - z.x;
      const oz = pz - z.z;
      const d = Math.hypot(ox, oz);
      if (d > (z.radius || 4) + 1.3) continue;
      const nx = d > 0.05 ? ox / d : Math.sin(p.footHeading + 1.2);
      const nz = d > 0.05 ? oz / d : Math.cos(p.footHeading + 1.2);
      dx += nx; dz += nz; urgent = Math.max(urgent, 1);
    }
    for (const q of this.players.values()) {
      if (q === p || !q.alive || !hostile(q)) continue;
      const c = q.arenaCast;
      if (!c || c.released) continue;
      const left = (c.windup || 0) - (c.t || 0);
      if (left <= 0 || left > 0.42) continue;
      const ab = c.ab || {};
      const hit = ab.hit || {};
      if (hit.resolve === 'guard' || hit.resolve === 'heal') continue;
      const mode = ab.aim?.mode;
      if (mode === 'target') continue; // 指向技躲不了（锁定弹道），不浪费走位
      if (mode === 'ground') {
        const r = Number(ab.aim?.radius) || 3;
        const ox = px - c.ax;
        const oz = pz - c.az;
        const d = Math.hypot(ox, oz);
        if (d > r + 1.2) continue;
        dx += (d > 0.05 ? ox / d : 1) * 1.1;
        dz += (d > 0.05 ? oz / d : 0) * 1.1;
        urgent = Math.max(urgent, 1);
        continue;
      }
      if (mode === 'self') {
        const r = Math.max(1.5, Number(ab.aim?.radius) || Number(ab.range) || 3);
        const ox = px - q.footPos.x;
        const oz = pz - q.footPos.z;
        const d = Math.hypot(ox, oz);
        if (d > r + 0.8) continue;
        dx += (d > 0.05 ? ox / d : 1) * 1.3;
        dz += (d > 0.05 ? oz / d : 0) * 1.3;
        urgent = Math.max(urgent, 1.2);
        continue;
      }
      // 直线 / 扇形（蓄力箭 / 散射 / 长条形）：垂直往技能轴外平移
      const reach = Math.max(2, Number(c.len) || Number(ab.aim?.range) || 8) + 1;
      const dirX = c.dir?.x || 0;
      const dirZ = c.dir?.z || 1;
      const rx = px - q.footPos.x;
      const rz = pz - q.footPos.z;
      const along = rx * dirX + rz * dirZ;
      if (along < -0.5 || along > reach) continue;
      const perp = rx * dirZ - rz * dirX;
      const halfW = Math.max(0.9, (Number(ab.aim?.width) || 1.6) / 2 + 0.9);
      if (Math.abs(perp) > halfW) continue;
      const side = perp >= 0 ? 1 : -1;
      dx += dirZ * side; dz += -dirX * side; urgent = Math.max(urgent, 1.1);
    }
    if (urgent <= 0) return null;
    const l = Math.hypot(dx, dz) || 1;
    return { x: dx / l, z: dz / l, urgent };
  }

  #updateAi(p, dt) {
    if ((p.knockT || 0) > 0) return;
    // 探针/调试冻结开关：aiT > 0 时原地不动（2026-12-15 B1 起正常 AI 流程再也不写 aiT，
    // 旧探针用 p.aiT=999 钉住 AI 的写法继续有效）。
    if (p.aiT > 0) {
      p.aiT = Math.max(0, p.aiT - dt);
      if (p.footVel) { p.footVel.x = 0; p.footVel.z = 0; }
      this.#stepVertical(p, dt);
      this.#clampArena(p);
      this.#writeBoat(p);
      return;
    }
    // 施法/攻击前摇没播完就站定：和玩家同一条规则，避免 AI 一边放动作一边平移
    if (this.#moveLocked(p)) {
      if (p.footVel) { p.footVel.x = 0; p.footVel.z = 0; }
      this.#stepVertical(p, dt);
      this.#clampArena(p);
      this.#writeBoat(p);
      return;
    }
    this.#aiThink(p, dt);

    const mode = p.aiMode || 'lane';
    const goal = p.aiGoal || this.#aiLanePoint(p);
    const dx = goal.x - p.footPos.x;
    const dz = goal.z - p.footPos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const nx = dx / dist;
    const nz = dz / dist;
    const melee = p.panel.attack.type === 'melee';
    const opt = melee ? AI_TUNE.MELEE_GAP : AI_TUNE.RANGED_GAP;
    let mx = 0;
    let mz = 0;
    // 开团保持射击距离并绕侧；撤退/回血/跟线则直接走向目标点
    const keepRange = mode === 'engage' || (mode === 'push' && p.aiBrain?.targetTower);
    if (keepRange && dist > opt + 2) { mx = nx; mz = nz; }
    else if (keepRange && dist < opt - 1.6) { mx = -nx; mz = -nz; }
    else if (keepRange) { mx = -nz * (p.aiDir || 1); mz = nx * (p.aiDir || 1); }
    else if (mode === 'heal' && dist < 1.4) { mx = 0; mz = 0; } // 站到血包上等拾取
    else if (dist > 0.7) { mx = nx; mz = nz; }
    // 侧移抖动（B2）：绕侧时每 0.6~1.4s 换一次方向，不再长时间死贴同一侧绕圈
    p.aiStrafeT = (p.aiStrafeT || 0) - dt;
    if (keepRange && p.aiStrafeT <= 0) {
      p.aiStrafeT = 0.6 + Math.random() * 0.8;
      if (Math.random() < 0.7) p.aiDir = -(p.aiDir || 1);
    }
    // 躲技能（B2）：敌方地面圈 / 直线技前摇 → 规避走位优先级高于当前目标点
    const dodge = p.dodgeT > 0 ? null : this.#aiDodgeVec(p);
    if (dodge) { mx = dodge.x; mz = dodge.z; }

    const len = Math.hypot(mx, mz);
    // 着底力：AI 也走同一套加速度/摩擦，停步/转向有重量感；撤退略快一点
    const spd = this.#moveSpeedOf(p) * 0.92
      * (mode === 'retreat' ? AI_TUNE.RETREAT_SPEED_MUL : 1);
    this.#groundMove(p, len > 0.001 ? { x: mx / len, z: mz / len, mag: 1 } : { x: 0, z: 0, mag: 0 }, spd, dt);
    // 面向移动/攻击方向（攻击正面判定用 rawHeading）；躲技能时仍朝目标方向面向，方便反打
    if (len > 0.001 && !dodge) p.footHeading = Math.atan2(mx, mz);
    else if (mode === 'engage' || mode === 'push') p.footHeading = Math.atan2(nx, nz);
    this.#stepVertical(p, dt);
    this.#clampArena(p);
    this.#writeBoat(p);
  }

  #stepVertical(p, dt) {
    if (p.footY > R.GROUND_Y || p.footVy > 0) {
      p.footVy -= R.GRAVITY * dt;
      p.footY = Math.max(R.GROUND_Y, p.footY + p.footVy * dt);
      if (p.footY <= R.GROUND_Y + 0.01) { p.footY = R.GROUND_Y; p.footVy = 0; }
    }
  }

  #clampArena(p) {
    const R0 = (this.arena?.radius || 44) - 1.4;
    const d = Math.hypot(p.footPos.x, p.footPos.z);
    if (d > R0 && d > 1e-4) {
      p.footPos.x *= R0 / d;
      p.footPos.z *= R0 / d;
    }
    const rocks = this.arena?.rocks || [];
    for (const r of rocks) {
      const ox = p.footPos.x - r.x;
      const oz = p.footPos.z - r.z;
      const od = Math.hypot(ox, oz);
      const min = (r.r || 2) + 0.9;
      if (od < min && od > 1e-4) {
        p.footPos.x = r.x + (ox / od) * min;
        p.footPos.z = r.z + (oz / od) * min;
      }
    }
    this.#collideUnits(p);
  }

  // ---------------------------------------------------------------- 草丛 / 碰撞

  /** 脚点是否落在任一草丛区（区域两端共享，位置来自已同步的 boat/footPos）。 */
  #inBrush(p) {
    if (!p?.footPos) return false;
    const zones = this.arena?.brushZones || ARENA_BRUSH_ZONES;
    for (const z of zones) {
      if ((p.footPos.x - z.x) ** 2 + (p.footPos.z - z.z) ** 2 <= z.r * z.r) return true;
    }
    return false;
  }

  /** 从 observer 视角看 target 是否因草丛失去视野（两人不同队）。 */
  #hiddenFrom(observer, target) {
    if (!observer || !target || target === observer || !target.inBrush) return false;
    return !this.#isTeammate(observer, target);
  }

  /** 本机是否应该完全看不到该玩家（LOL：敌方进草即失去视野）。 */
  #hiddenFromLocal(p) {
    return this.#hiddenFrom(this.#local(), p);
  }

  /**
   * 镜头遮挡淡化（2026-12-13 用户口径）：
   *   ① 浮岩挡在本机角色前面 → 角色淡到 42%（复用草丛的 setStealth）；
   *   ② 防御塔 / 兵营 / 水晶挡路 → **建筑**淡到 35%，角色保持完整可见。
   * ② 是用户第二次提的「建筑物遮挡后应半透明，让我能看见自己」：以前的实现只淡角色，
   * 效果正好相反（越挡越看不见自己）。判定只用「镜头→角色」这条水平线段到建筑圆心的
   * 距离，不射线打网格，低配也能每帧跑；已淡时门槛收紧 0.6m，避免贴边反复闪。
   */
  #updateOcclusion(dt) {
    const me = this.#local();
    const cam = this.camera;
    if (!me || !cam) return;
    // 过场 / 阵亡观战时不做遮挡淡化，避免与演出镜头抢表现
    if (!me.alive || this.phase !== 'fight') {
      me.occlMix = 0;
      this.#updateBuildingFade(dt, true);
      return;
    }
    const rocks = this.arena?.rocks || [];
    const ax = cam.position.x;
    const az = cam.position.z;
    const sx = me.footPos.x - ax;
    const sz = me.footPos.z - az;
    const len2 = sx * sx + sz * sz;
    let blocked = false;
    if (len2 > 0.25) {
      const wasBlocked = (me.occlMix || 0) > 0.5;
      for (const r of rocks) {
        const rad = (r.r || 2) * 0.9;
        // 相机→角色线段上取最近点；两端各内缩 8%，贴脸/贴岩不算遮挡
        let t = ((r.x - ax) * sx + (r.z - az) * sz) / len2;
        t = Math.max(0.08, Math.min(0.92, t));
        const qx = ax + sx * t - r.x;
        const qz = az + sz * t - r.z;
        const cover = wasBlocked ? Math.max(0.5, rad - 2) : rad;
        if (qx * qx + qz * qz <= cover * cover) { blocked = true; break; }
      }
    }
    const want = blocked ? 1 : 0;
    const step = Math.min(1, (dt || 0.016) * 8);
    me.occlMix = (me.occlMix || 0) + (want - (me.occlMix || 0)) * step;
    if (me.occlMix < 0.01) me.occlMix = 0;
    this.#updateBuildingFade(dt);
  }

  /**
   * 挡路建筑半透明渐隐。逐建筑克隆一次材质（GLB 里同 kind 的建筑共享材质，
   * 直接改 opacity 会把所有塔一起变透明），之后只改克隆体的 opacity。
   */
  #updateBuildingFade(dt, restoreAll = false) {
    const lane = this.lane;
    if (!lane?.visuals) return;
    const me = this.#local();
    const cam = this.camera;
    const ax = cam?.position.x ?? 0;
    const az = cam?.position.z ?? 0;
    const sx = me ? me.footPos.x - ax : 0;
    const sz = me ? me.footPos.z - az : 0;
    const len2 = sx * sx + sz * sz;
    const canFade = !restoreAll && !!me && !!cam && len2 > 0.25;
    for (const vis of lane.visuals.values()) {
      const rad = BUILDING_FADE_R[vis.kind];
      if (!rad || !vis.root) continue;
      let want = 1;
      if (canFade) {
        const px = vis.root.position.x;
        const pz = vis.root.position.z;
        let t = ((px - ax) * sx + (pz - az) * sz) / len2;
        // t 太靠两端（镜头贴塔 / 角色贴塔）不算遮挡
        if (t > 0.05 && t < 0.96) {
          const qx = ax + sx * t - px;
          const qz = az + sz * t - pz;
          const fading = vis.__fade && vis.__fade.k < 0.9;
          const cover = fading ? rad - 0.6 : rad;
          if (qx * qx + qz * qz <= cover * cover) want = BUILDING_FADE_OP;
        }
      }
      this.#fadeBuilding(vis, want, dt);
    }
  }

  #fadeBuilding(vis, want, dt) {
    // GLB 晚到会重建视觉（root.clear + 挂新模型），此时旧材质表作废，必须重建
    if (!vis.__fade || vis.__fade.glb !== vis.glb) {
      const k = vis.__fade?.k ?? 1;
      const mats = [];
      vis.root.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        const arr = Array.isArray(o.material) ? o.material : [o.material];
        const cloned = arr.map((m) => {
          const c = m.clone();
          c.userData.__baseOp = c.opacity ?? 1;
          c.userData.__baseTr = !!c.transparent;
          return c;
        });
        o.material = Array.isArray(o.material) ? cloned : cloned[0];
        for (const c of cloned) mats.push(c);
      });
      if (!mats.length) return;
      vis.__fade = { mats, k, glb: vis.glb };
    }
    const f = vis.__fade;
    f.k += (want - f.k) * Math.min(1, (dt || 0.016) * 8);
    if (Math.abs(f.k - want) < 0.006) f.k = want;
    for (const m of f.mats) {
      const base = m.userData.__baseOp || 1;
      const transparent = f.k < 0.995;
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true; // transparent 影响队列与排序，切换时必须重编译
      }
      m.opacity = transparent ? base * f.k : base;
      m.depthWrite = !transparent || f.k > 0.85;
    }
  }

  /**
   * 草丛状态每帧本地推导：
   * - 自己 / 队友进草 → 半透明淡出（brushMix 平滑）
   * - 敌人进草 → 本机完全隐藏，且不会被锁定/自动攻击/小地图显示
   * 不新增联机字段：两端都用共享草丛区 + 快照里的脚点各自算，结果一致。
   */
  #updateBrush(dt) {
    const step = Math.min(1, (dt || 0.016) * 8);
    for (const p of this.players.values()) {
      p.inBrush = p.alive ? this.#inBrush(p) : false;
      p.hiddenFromMe = this.#hiddenFromLocal(p);
      // 草丛半透明与镜头遮挡淡化取较强的一档，两者都用同一套 setStealth
      const want = Math.max(p.inBrush && !p.hiddenFromMe ? 1 : 0, p.occlMix || 0);
      p.brushMix = (p.brushMix || 0) + (want - (p.brushMix || 0)) * step;
      p.rig?.setStealth?.(p.brushMix > 0.01 ? p.brushMix : 0);
    }
  }

  /** 圆形推出：只推自己/己方 AI，远端真人当静态障碍避免被 snap 拉扯。 */
  #pushOut(p, x, z, radius) {
    const dx = p.footPos.x - x;
    const dz = p.footPos.z - z;
    const d = Math.hypot(dx, dz);
    const min = radius + ARENA_COLLIDERS.player;
    if (d >= min) return;
    if (d < 1e-4) {
      p.footPos.x = x + min;
      return;
    }
    p.footPos.x = x + (dx / d) * min;
    p.footPos.z = z + (dz / d) * min;
  }

  /** 塔/兵营/水晶/小兵/其他英雄的水平碰撞，防止穿模。 */
  #collideUnits(p) {
    const lane = this.lane;
    if (lane) {
      for (const t of lane.towers) {
        if (t.alive) this.#pushOut(p, t.x, t.z, ARENA_COLLIDERS.tower);
      }
      for (const key of ['blue', 'red']) {
        const inh = lane.inhib?.[key];
        if (inh) this.#pushOut(p, inh.x, inh.z, ARENA_COLLIDERS.inhib);
        const nx = lane.nexus?.[key];
        if (nx) this.#pushOut(p, nx.x, nx.z, ARENA_COLLIDERS.nexus);
      }
      for (const m of lane.minions.values()) {
        if (!m.alive) continue;
        this.#pushOut(p, m.x, m.z, m.subKind === 'siege' ? ARENA_COLLIDERS.siege : ARENA_COLLIDERS.minion);
      }
    }
    for (const q of this.players.values()) {
      if (q === p || !q.alive) continue;
      this.#pushOut(p, q.footPos.x, q.footPos.z, ARENA_COLLIDERS.player);
    }
  }

  /** 屏幕方向 → 世界方向（与 BossMode 下车口径一致） */
  #screenDir(throttle, steer) {
    let fx = 0;
    let fz = 1;
    if (this.camera) {
      this.camera.getWorldDirection(_v);
      const l = Math.hypot(_v.x, _v.z);
      if (l > 1e-4) { fx = _v.x / l; fz = _v.z / l; }
    }
    return [fx * throttle + fz * steer, fz * throttle - fx * steer];
  }

  #speedOf(p) {
    const a = p.__lastX ?? p.footPos.x;
    const b = p.__lastZ ?? p.footPos.z;
    const sp = Math.hypot(p.footPos.x - a, p.footPos.z - b) / Math.max(1e-3, this.__dt || 0.016);
    p.__lastX = p.footPos.x;
    p.__lastZ = p.footPos.z;
    return Math.min(9, sp);
  }

  #localSpeed() { return this.#speedOf(this.#local() || { footPos: { x: 0, z: 0 } }); }

  #updateRig(p, speed) {
    const rig = p.rig;
    if (!rig) return;
    // LOL 草丛：敌方进草后本机完全看不到；自己/队友只淡出（#updateBrush 里处理透明度）
    const me = this.#local();
    const hidden = !!(p.id !== this.myId && p.footPos && this.#inBrush(p)
      && me && !this.#isTeammate(me, p));
    if (hidden) rig.hide?.(); else rig.show?.();
    this.#applyHeroScale(p, rig);
    p.footPos && rig.follow?.(p.footPos.x, p.footY + (rig.__arenaLift || 0),
      p.footPos.z, p.footHeading);
    if (!rig.loaded) return;
    this.#ensureWeapon(p, rig);
    const moving = speed > 0.25;
    const want = !moving ? 'standStill' : (speed > 3.4 ? 'run' : 'walk');
    rig.basePose = want;
    rig.setSpeed?.(moving ? THREE.MathUtils.clamp(speed / (want === 'run' ? 3.63 : 1.70), 0.45, 2.0) : 1);
    if (!rig.onceAction && !rig.onceHold && rig.currentKey !== want) rig.play?.(want, { fade: 0.12 });
  }

  /**
   * 英雄 rig 整体放大（只做一次，幂等）。
   * 放大是以根节点为原点缩放的，模型脚底在原生单位里是 -0.45，
   * 直接乘 1.5 会让脚陷进地面 0.22m —— 量一次包围盒底，把 root 抬回来。
   */
  #applyHeroScale(p, rig) {
    const root = rig?.root;
    if (!root) return;
    if (root.__arenaScale === HERO_SCALE) return;
    root.__arenaScale = HERO_SCALE;
    // 先量「根节点原点 → 模型最低点」的距离（=脚底到脚下的偏移），再缩放。
    // 以根节点为原点缩放会让脚底按同倍率往下沉，所以抬升量 = 偏移 ×(倍率-1)：
    // 这样放大后脚底仍然踩在原地面上，不是浮空也不是埋进地板。
    let off = 0;
    try {
      root.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(root);
      off = root.position.y - box.min.y;
    } catch { off = 0; }
    root.scale.setScalar(HERO_SCALE);
    rig.__arenaLift = Number.isFinite(off) && off > 0 ? off * (HERO_SCALE - 1) : 0;
  }

  /**
   * 按角色挂可见武器。attach* 内部幂等，但这里再加一层按玩家 id 的守卫，
   * 避免模型异步加载完成前每帧重复触发。
   *   girl01 樱桃 → 黑曜石剑；boy01 银凛 → 弓；
   *   yaoshi01 玲珑 → 法杖；shushi01 紫瞳 → 术士法杖（带挂姿参数）；
   *   tank01 磐盾 → 左手盾（tank_shield.glb）+ 右手剑（2026-12-14 补：此前落到 else 只挂剑，盾牌一直没挂）
   */
  #ensureWeapon(p, rig) {
    if (!rig?.loaded || rig.__weaponFor === p.id) return;
    rig.__weaponFor = p.id;
    const id = rig.def?.id || p.characterId;
    if (id === 'boy01') {
      rig.attachBow?.();
    } else if (id === 'yaoshi01') {
      rig.attachStaff?.();
    } else if (id === 'shushi01') {
      rig.attachStaff?.('/models/hero_warlock_staff.glb', {
        span: 0.98,
        gripRatio: 0.3,
        quaternion: [0.531, 0.09, -0.09, 0.838],
        offsetLocal: [0.002, 0.004, -0.024],
      });
    } else if (id === 'tank01') {
      rig.attachShield?.('/models/tank_shield.glb', {
        span: 0.75, side: 0.24, forward: 0.1, lift: 0.03,
      });
      rig.attachSword?.();
    } else {
      rig.attachSword?.();
    }
  }

  /**
   * 竞技场 4 个职业的技能 / 大招特效全部是 char* 素材，
   * Effects 初始化时默认跳过 char*（船战不需要），所以这里点名预载一次。
   */
  #preloadCharacterFx() {
    const names = [
      // 战士（girl01）
      'charBlow6', 'charSlash7', 'charSlash12', 'charSlash3', 'charSlash2', 'charS1Sword',
      'charUltBlow1', 'charUltBlow5', 'charUltBlow7', 'charUltBlow9', 'charUltBlow11',
      'charUltBlow13', 'charUltThunder2', 'charGohlem5', 'charHalo', 'charHalo2',
      'charRadial', 'charHozyo', 'charS1MagmaAura',
      // 弓手（boy01）
      'charArrow1', 'charSpear2', 'charLance3', 'charFlame', 'charUltBlow3B', 'charSylph15',
      // 弓手 M2（银凛）：命中箭系爆点 / 落地冰雾 / 冰晶四溅 / 后跃声爆
      'fxPartsHit1', 'fxIceMist', 'fxIceShards', 'fxSonicBoom',
      // 药师（yaoshi01）
      'charMagicLight', 'charCure1', 'charCure3', 'charCure5', 'charCure7', 'charCureAura4',
      'charFire1', 'charMagicFire', 'charUltThunder1', 'charUltBlow5B', 'charUltBlow3',
      'charHozyo3', 'charHozyo5',
      // 术士（shushi01）
      'charFire5', 'charDark1', 'charMagic2Fire', 'charMagicOrbit2', 'charDarkAura',
      // 通用
      'charBlow15', 'charUndine5', 'charLight4', 'charPhantasmMeteorSingle',
      // 竞技场新口径技能（M1 紫瞳）：起手 / 锁定光柱 / 命中爆发 / 地面法阵
      // 用户口径：竞技场禁用 fxMagicCircle（五芒星阵），不要再加回预载表
      'fxDark2', 'fxCosmicMist', 'fxMagicDark', 'fxTrackBeam', 'fxMagicArea',
      // 磐盾（tank01）：护盾半球 / 金色守护符文阵 / 白色彗尾 / 金色剑轨，
      // 全部与 BOSS 素材零重合
      'charShieldDome', 'charGuardRune', 'charMagicHeal', 'slashRibbon',
    ];
    this.fx?.preload?.([...new Set(names)]);
  }

  // ---------------------------------------------------------------- 战斗

  /** 主动装备（M6）：5 键中娅沙漏凝滞 / 6 键救赎群疗；需要装备栏里有对应装备。 */
  #tickItemActives(p) {
    if (!p || p.id !== this.myId || !p.alive || this.shopOpen) return;
    const keys = this.input?.keys;
    if (!keys) return;
    const k5 = down(keys, '5');
    if (k5 && !p._item5Held) {
      p._item5Held = true;
      if ((p.items || []).includes('zhonya')) {
        if ((p.stasisCd || 0) > 0) {
          this.onToast?.(`中娅沙漏冷却中（${Math.ceil(p.stasisCd)}s）`);
        } else {
          p.stasisT = 2;
          p.invuln = Math.max(p.invuln || 0, 2);
          p.castLockT = Math.max(p.castLockT || 0, 2);
          p.stasisCd = 75;
          this.fx?.play?.('charHalo2', p.footPos.x, 1.1, p.footPos.z, 1.8, 0xffe2a6);
          this.onToast?.('中娅沙漏：凝滞 2 秒');
        }
      }
    } else if (!k5) p._item5Held = false;
    const k6 = down(keys, '6');
    if (k6 && !p._item6Held) {
      p._item6Held = true;
      if ((p.items || []).includes('redemption')) {
        if ((p.redeemCd || 0) > 0) {
          this.onToast?.(`救赎冷却中（${Math.ceil(p.redeemCd)}s）`);
        } else {
          p.redeemCd = 90;
          const amount = Math.round(160 + (p.ap || 0) * 0.15);
          this.#arenaHealArea(p, p.footPos.x, p.footPos.z, 8, amount);
          this.fx?.play?.('charCure5', p.footPos.x, 1.2, p.footPos.z, 2.0, 0xffe2a6);
          this.onToast?.(`救赎：8m 内队友回复 ${amount}`);
        }
      }
    } else if (!k6) p._item6Held = false;
  }

  #localCombat(p) {
    this.#tickItemActives(p);
    const keys = this.input?.keys;
    const ultDown = down(keys, '0') || down(keys, 'r');
    const jDown = down(keys, 'j');
    // 2026-12-15（LoL 口径 B3）：技能前摇/大招施放期间不能走、不能普攻或放别的技能；
    // 新按下的普攻进 0.15s 输入缓冲、不打断施法；闪避（Shift）是唯一可插入施法前摇的动作。
    if (this.#hardLocked(p)) {
      if (jDown && !p._jHeld) {
        p.buf = { kind: 'j', t: R.INPUT_BUFFER };
        p._jHeld = true;
      } else if (!jDown) p._jHeld = false;
      // 技能键按住状态清零：跨过施法结束仍按着 → 下一帧重新 beginAim；期间已松开则无事发生
      for (const s of p.skills) p.arenaKeyHeld[s.id] = false;
      p._ultHeld = ultDown;
      p._snowHeld = down(keys, ARENA_SNOWBALL.key);
      return;
    }
    // E1 雪球（F 键，边沿触发，不占 1~4/大招槽）：命中标记期间再按 F → 冲脸目标
    const snowDown = down(keys, ARENA_SNOWBALL.key);
    if (snowDown && !p._snowHeld) this.#pressSnowball(p);
    p._snowHeld = snowDown;
    p._jHeld = jDown;
    // 输入缓冲结算：锁一解开立刻执行排队的普攻，不再多吃一帧延迟
    if (p.buf && p.buf.t > 0 && p.buf.kind === 'j' && p.atkCd <= 0) {
      p.buf = null;
      this.#basicAttack(p);
    }
    if (p.atkCd <= 0 && jDown) this.#basicAttack(p);
    // 站定即打（2026-12-15 A3）：锁定目标在射程内、CD 好了立刻出刀，不再等 AUTO_ATK_IDLE 0.35s。
    const keyMoving = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']
      .some((k) => down(keys, k));
    const chasing = !!this.attackGoal && !this.holdPos && this.#desiredDir(p, 0, 0).mag > 0.001;
    const moving = !!this.moveGoal || !!this.attackMoveGoal || keyMoving || chasing;
    if (moving && !this.attackGoal) this.lockIdleT = 0;
    else this.lockIdleT += 1 / 60;
    if (this.lockId && !moving && p.atkCd <= 0) {
      const lk = this.#lockedFor(p);
      if (lk && this.#inAttackRange(p, lk)) this.#basicAttack(p, lk);
    }
    if (this.attackMoveGoal && !this.lockId && p.atkCd <= 0 && !this.#moveLocked(p)) {
      const at = this.#attackMoveTarget(p);
      if (at) {
        this.attackMoveTargetId = at.id;
        this.#basicAttack(p, at);
      }
    }
    // 竞技场新口径技能：按住显示指示器，松开才释放（T3）；旧表技能保持按住即放
    for (const s of p.skills) {
      const held = down(keys, s.key);
      if (!s.ability) {
        if (s.cdLeft <= 0 && held) this.#castSkill(p, s);
        continue;
      }
      const was = !!p.arenaKeyHeld[s.id];
      p.arenaKeyHeld[s.id] = held;
      if (held && !was) this.#beginAim(p, s);
      else if (!held && was && p.arenaAim?.slotId === s.id) this.#releaseAim(p);
    }
    const ultPressed = ultDown && !p._ultHeld;
    p._ultHeld = ultDown;
    if (ultPressed && (p.ultRank || 0) > 0 && p.energy >= R.ENERGY_MAX && p.mana >= G.ULT_MANA) this.#castUlt(p);
  }

  #aiCombat(p, dt) {
    // 探针/调试冻结开关：aiT>0 暂停出手与指挥（2026-12-15 B1 起正常流程不再写 aiT，
    // 删掉了原来的 0.5~1.0s 出手门控，AI 普攻只看 atkCd、技能只吃 0.22~0.42s 短间隔）。
    if (p.aiT > 0) { p.aiT = Math.max(0, p.aiT - dt); return; }
    if ((p.aiSkillT || 0) > 0) p.aiSkillT = Math.max(0, p.aiSkillT - dt);
    if ((p.dodgeT || 0) > 0) return;
    if (this.#moveLocked(p)) return;
    const mode = p.aiMode || 'lane';
    // 撤退 / 回血途中绝不还手：这是「血都掉没了还追着人打」的核心修正
    if (mode === 'retreat' || mode === 'heal') return;
    // 站在「没兵扛」的敌塔射程里先跑路：普攻会把 #castLockT 顶起来，人就被钉在塔下
    if (p.aiBrain?.towerEscape) return;
    const threat = this.#aiFoeTowerNear(p, 0.2);
    if (threat && !this.#aiTowerCovered(p, threat)
      && this.#aiNearTower(threat, p.footPos.x, p.footPos.z)) return;

    const brain = p.aiBrain || {};
    let tgt = brain.targetHero || null;
    if (tgt && (!tgt.alive || this.#hiddenFrom(p, tgt) || !!(tgt.team && tgt.team === p.team)
      || this.#isTeammate(p, tgt))) tgt = null;
    if (!tgt && mode !== 'defend' && mode !== 'push') tgt = this.#aiFocusTarget(p, AI_TUNE.SIGHT);

    const attackRange = p.panel.attack.range + 0.6;
    const distOf = (q) => (q?.footPos
      ? Math.hypot(q.footPos.x - p.footPos.x, q.footPos.z - p.footPos.z)
      : (Number.isFinite(q?.x) ? Math.hypot(q.x - p.footPos.x, q.z - p.footPos.z) : Infinity));
    let tgtDist = distOf(tgt);

    // 英雄够不着时顺手清兵/拆塔（LOL bot 的补刀顺手打）
    let npc = null;
    let npcDist = Infinity;
    if (!tgt || tgtDist > attackRange) {
      npc = mode === 'push' && brain.targetTower?.alive && this.#inAttackRange(p, brain.targetTower)
        ? brain.targetTower
        : this.lane?.nearestUnit?.(p.team, p.footPos.x, p.footPos.z, attackRange) || null;
      npcDist = distOf(npc);
    }
    if (!tgt && !npc) return;

    const dist = tgt && tgtDist <= (npcDist + 1) ? tgtDist : npcDist;
    const foeTower = this.#aiFoeTowerNear(p, 0.5);
    const towerSafe = !foeTower || this.#aiTowerCovered(p, foeTower);

    // 大招：能量满、目标在 14m 内、血量过半、不在「没兵扛的塔下」才交
    if (tgt && (p.ultRank || 0) > 0 && tgtDist < 14
      && p.energy >= R.ENERGY_MAX && p.mana >= G.ULT_MANA
      && p.hp > p.maxHp * 0.5 && towerSafe && Math.random() < 0.6) {
      this.#castUlt(p);
      return;
    }

    // 技能：按伤害收益排序，够得着就交（不再随机抽一个）
    const usable = p.skills.filter((s) => (s.rank || 0) > 0 && s.cdLeft <= 0
      && s.type !== 'heal' && (s.range || 3) + 1.2 >= dist);
    if (usable.length && (p.aiSkillT || 0) <= 0) {
      usable.sort((a, b) => aiSkillWeight(b) - aiSkillWeight(a));
      const s = usable[0];
      if (Math.random() < 0.86 && (towerSafe || !tgt)) {
        if (this.#castSkill(p, s) !== false) {
          p.aiSkillT = 0.22 + Math.random() * 0.2;
          return;
        }
      }
    }

    if (tgt && tgtDist <= attackRange && p.atkCd <= 0) {
      this.#face(p, tgt);
      this.#basicAttack(p);
      return;
    }
    if (npc && npcDist <= attackRange + (npc.kind === 'tower' || npc.kind === 'nexus' ? 2.4 : 0)
      && p.atkCd <= 0) {
      this.#basicAttack(p);
    }
  }

  #face(p, target) {
    if (!target) return;
    const dx = target.footPos.x - p.footPos.x;
    const dz = target.footPos.z - p.footPos.z;
    if (Math.hypot(dx, dz) > 0.1) p.footHeading = Math.atan2(dx, dz);
  }

  /** 当前锁定目标是否仍可用（存活、无出生保护、不是队友）；玩家/NPC 统一结构。 */
  #lockedFor(p) {
    if (!this.lockId) return null;
    if (this.lockKind === 'npc') {
      const u = this.lane?.enemiesInRange(p.team, p.footPos.x, p.footPos.z, 1e6)
        .find((n) => n.id === this.lockId);
      return u || null;
    }
    const q = this.players.get(this.lockId);
    if (!q || q === p || !q.alive || q.noTarget > 0) return null;
    if (this.#hiddenFromLocal(q)) return null;
    if (this.#isTeammate(p, q)) return null;
    return q;
  }

  /** 射程 + 目标半径（NPC 轮廓更大），与 #hit 的命中容忍保持一致。 */
  #attackRangeOf(p, target) {
    const pad = target?.npc || target?.isNpc ? 1.4 : 0.6;
    return p.panel.attack.range + pad - R.ATTACK_GOAL_GAP;
  }

  #attackDistance(p, target) {
    const t = target?.footPos || target;
    if (!t) return Infinity;
    return Math.hypot(t.x - p.footPos.x, t.z - p.footPos.z);
  }

  #inAttackRange(p, target) {
    return !!target && this.#attackDistance(p, target) <= this.#attackRangeOf(p, target);
  }

  /** 玩家 + NPC 统一目标池：技能自动瞄准 / attack move / AI 都走这里。 */
  #nearestAttackTarget(p, maxDist = Infinity) {
    let best = this.#nearestEnemy(p, maxDist);
    let bd = best ? this.#attackDistance(p, best) : maxDist;
    if (this.lane) {
      for (const n of this.lane.enemiesInRange(p.team, p.footPos.x, p.footPos.z, maxDist)) {
        const d = this.#attackDistance(p, n);
        if (d < bd) { bd = d; best = n; }
      }
    }
    return best;
  }

  /** attack move 只捡已经进入普攻射程的目标，不主动拉额外距离。 */
  #attackMoveTarget(p) {
    let best = null;
    let bd = Infinity;
    const consider = (u) => {
      if (!u) return;
      const d = this.#attackDistance(p, u);
      if (d <= this.#attackRangeOf(p, u) && d < bd) { bd = d; best = u; }
    };
    consider(this.#nearestEnemy(p, R.ATTACK_MOVE_ACQUIRE));
    if (this.lane) {
      for (const n of this.lane.enemiesInRange(p.team, p.footPos.x, p.footPos.z, R.ATTACK_MOVE_ACQUIRE)) consider(n);
    }
    return best;
  }

  /**
   * 近战/指向技能不可空放：范围内没有可打的单位就不进 CD、不播动作。
   * 自 centered AoE（nova / 落雷半径 / 360°）允许空放，和 LOL 一致。
   */
  #canCastSkill(p, skill, target) {
    if (!skill || skill.heal || skill.type === 'heal') return true;
    if (skill.nova || skill.landRadius > 0 || (skill.arc || 0) >= 300) return true;
    const reach = (skill.range || 6) + (skill.dashToBoss ? skill.dashToBoss + 2 : 1.4);
    const lk = p.id === this.myId ? this.#lockedFor(p) : null;
    if (lk && this.#attackDistance(p, lk) <= reach) return true;
    return !!target && this.#attackDistance(p, target) <= reach;
  }

  #noTargetNotice(skill) {
    if (this._noTargetToastT > 0) return;
    this._noTargetToastT = 0.6;
    this.onToast?.(`${skill?.name || '技能'}：距离不够 / 没有目标`);
  }

  /**
   * 右键锁定 / Tab 切换统一入口：同时启停自动追击与射程圈，避免遗漏状态。
   */
  #setLock(id, kind) {
    this.lockId = id || null;
    this.lockKind = id ? (kind || 'player') : null;
    this.lockIdleT = 0;
    this.attackGoal = id ? { id, kind: kind || 'player' } : null;
    if (id) {
      this.attackMoveGoal = null;
      this.attackMoveTargetId = null;
      this.rangeRingT = R.RANGE_RING_SHOW;
    }
  }

  /**
   * 出手前的瞄准：
   * - 本地玩家：有锁定目标就转身对准它；没有锁定就朝镜头前方（鼠标方向）。
   * - AI / 远端：沿用自动面向自己的最近目标。
   */
  #aim(p, fallback = null) {
    if (p.id === this.myId) {
      const lk = this.#lockedFor(p);
      if (lk) { this.#face(p, lk); return lk; }
      // 没有锁定但有自动目标（技能/普攻）时也转正，技能才不会朝镜头空放。
      if (fallback) { this.#face(p, fallback); return fallback; }
      p.footHeading = this.camYaw;
      return null;
    }
    if (fallback) { this.#face(p, fallback); return fallback; }
    return null;
  }

  /**
   * 建筑物（防御塔 / 兵营 / 水晶）：用户口径 2026-12-13 ——
   * 技能不能对建筑物释放、AoE 也不结算建筑伤害；只有右键普攻可以拆塔。
   */
  #isStructure(u) {
    const k = u?.kind ?? u?.npc?.kind;
    return k === 'tower' || k === 'inhib' || k === 'nexus';
  }

  /** 技能命中列表：锁定目标优先且排第一；其余按正面扇形/距离筛选 */
  #skillTargets(p, range, arcDeg) {
    const list = this.#enemiesInRange(p, range, arcDeg);
    // 大乱斗：小兵可被技能命中（按正面扇形），建筑不吃技能
    if (this.lane) {
      const npcs = this.lane.enemiesInRange(p.team, p.footPos.x, p.footPos.z, range, arcDeg, p.footHeading)
        .filter((n) => !this.#isStructure(n));
      for (const n of npcs) list.push(n);
      list.sort((a, b) => Math.hypot(a.footPos.x - p.footPos.x, a.footPos.z - p.footPos.z)
        - Math.hypot(b.footPos.x - p.footPos.x, b.footPos.z - p.footPos.z));
    }
    const lk = p.id === this.myId ? this.#lockedFor(p) : null;
    if (!lk || this.#isStructure(lk)) return list;
    const d = Math.hypot(lk.footPos.x - p.footPos.x, lk.footPos.z - p.footPos.z);
    if (d > range) return list;
    // 锁定目标已在 list 里（NPC 或玩家），把它提到最前，保证技能优先打锁定目标。
    const i = list.findIndex((q) => q.id === lk.id);
    if (i <= 0) return [lk, ...list.filter((q) => q.id !== lk.id)];
    const copy = list.slice();
    const [t] = copy.splice(i, 1);
    return [t, ...copy];
  }

  /**
   * 施法锁时长：优先用实际播放的动作时长（rig.current 的 clip duration），
   * 动作没播完人就被放行会表现为「一边漂移一边放技能」。
   * 用 floor/cap 收敛，避免个别超长动作把角色钉在原地太久。
   */
  #castLock(p, floor, cap) {
    const d = Number(p.rig?.current?.getClip?.()?.duration) || 0;
    return Math.max(floor, Math.min(cap, d));
  }

  /**
   * 本机玩家的输入打断（2026-12-11 用户口径）：动作没播完时，移动/普攻/技能都能立刻打断。
   * 只清本地输入锁、表现层 once 动作与尚未结算的大招时间轴；
   * 普攻/技能伤害仍在起手帧按原权威结算，不回滚，不改联机消息。
   * AI / 远端仍走 #moveLocked 的严格锁，避免别人一边放动作一边平移。
   */
  /**
   * 复活 / 出生保护：主动出手（普攻 / 技能 / 大招）立即解除保护（2026-12-13 用户口径）。
   * 只清 spawnProtect 这一层，不会误清技能自带的无敌帧。
   */
  #breakProtection(p) {
    if (!p || !p.spawnProtect) return;
    p.spawnProtect = false;
    p.invuln = 0;
  }

  /**
   * LoL 口径的「不可打断施法中」（2026-12-15 B3）：技能前摇未到命中帧 / 大招时间轴未完 / 凝滞。
   * 期间不能走、不能普攻、点地板与新按键都不能取消它；只有闪避（闪现）可以强制插入。
   */
  #hardLocked(p) {
    if (!p) return false;
    if (p.ultCast && !p.ultCast.done) return true;
    if (p.arenaCast && !p.arenaCast.released) return true;
    if ((p.snowDashT || 0) > 0 || p.snowDash) return true; // E1 雪球冲脸期间不可叠招/取消
    if ((p.stasisT || 0) > 0) return true;
    return false;
  }

  #interruptLocalAction(p, force = false) {
    if (!p || p.id !== this.myId || !p.alive || p.dodgeT > 0) return false;
    // 技能前摇/大招施放中不可被打断（闪避走 force=true 例外）
    if (!force && this.#hardLocked(p)) return false;
    const locked = p.castLockT > 0 || !!p.ultCast || !!p.arenaCast || !!p.basicShot
      || !!p.basicFreeMove
      || !!(p.lockAction && p.rig?.onceAction === p.lockAction);
    if (!locked) return false;
    p.castLockT = 0;
    p.lockAction = null;
    // 远程普攻被移动/新动作打断：取消这次离弦（LOL 的「取消前摇」），后摇锁一起清
    p.basicShot = null;
    p.basicFreeMove = false;
    // 新口径施法被打断：前摇还没到命中帧就直接取消，不留下“幽灵技能”
    p.arenaCast = null;
    if (p.ultCast) {
      p.ultCast = null;
      p.ultFxQueue = null;
      try { this.fx?.stopAttached?.(`arenaUltLoop_${p.id}`); } catch { /* 无光效时忽略 */ }
    }
    p.rig?.releaseCast?.(p.rig.basePose || 'standStill', 0.08);
    return true;
  }

  /**
   * 严格移动锁：施法计时未到，或当前发起的一次性骨骼动作（攻击/技能/受击/闪避）
   * 还没播完（rig.onceAction 仍指向它）。后者以 AnimationMixer 的 finished 事件为准，
   * 因此不会出现「动作收尾时角色已经跟着方向键滑走」。
   */
  #moveLocked(p) {
    if ((p.knockT || 0) > 0) return true;
    if (p.castLockT > 0) return true;
    // 普攻前摇/后摇走 A：basicFreeMove 期间不被动作锁挡住（前摇移动＝取消这次普攻，见 #interruptLocalAction）
    if (p.basicFreeMove) return false;
    const a = p.lockAction;
    return !!(a && p.rig?.onceAction === a);
  }

  /**
   * 普攻：
   * - 近战（樱桃）：即时扇形结算，动作播完才放行移动（原口径）。
   * - 远程（银凛 / 紫瞳 / 玲珑）：前摇 0.25s → 箭矢 / 弹道飞行 → 命中帧才结算；
   *   前摇期间移动会取消这次普攻（走 A 的「取消前摇」），后摇不锁移动。
   */
  #basicAttack(p, forcedTarget = null) {
    // 技能前摇/大招施放中不能普攻（LoL 口径）；闪避中也不能起手
    if (!p || !p.alive || this.#hardLocked(p) || (p.dodgeT || 0) > 0) return;
    this.#breakProtection(p);
    this.#interruptLocalAction(p);
    const a = p.panel.attack;
    p.atkCd = a.cd;
    p.combatT = 0;
    if (forcedTarget && p.id === this.myId) this.#face(p, forcedTarget);
    this.#aim(p, forcedTarget || this.#nearestAttackTarget(p, a.range + 2));
    p.rig?.play?.(a.clip || 'attack2', { once: true, fade: 0.1 });
    const items = p.items || [];
    // 三相/巫妖：咒刃只吃第一下，近战/远程都在起手时结算掉
    let spellRatio = 0;
    if ((p.spellbladeT || 0) > 0) {
      if (items.includes('trinity')) spellRatio = Math.max(spellRatio, 1.0);
      if (items.includes('lichBane')) spellRatio = Math.max(spellRatio, 0.8);
      p.spellbladeT = 0;
    }
    const list = this.#skillTargets(p, a.range, a.arc);
    const first = forcedTarget || list[0] || null;
    this.#sendSkill({
      from: p.id, kind: 'pvp', skillId: 'basic', clip: a.clip || 'attack2',
      x: p.footPos.x, z: p.footPos.z, tx: first?.footPos.x, tz: first?.footPos.z,
      // 远程：把前摇一起发过去，客机按同一时刻离弦，箭才不会早到 0.25s
      wd: a.type === 'melee' ? undefined : R.ATK_WINDUP,
    });

    // 远程普攻：弹道化。前摇只锁 ATK_WINDUP；不设移动锁（basicFreeMove），后摇可被走位取消。
    if (a.type !== 'melee') {
      p.lockAction = p.rig?.current || null;
      p.basicFreeMove = p.id === this.myId;
      p.castLockT = Math.max(p.castLockT, R.ATK_WINDUP);
      p.basicShot = {
        t: 0, windup: R.ATK_WINDUP, target: first, dmg: a.dmg, spellRatio, melee: false,
      };
      return;
    }

    // 2026-12-15 A4（LoL 口径）近战普攻同样先走 basicShot 前摇（MELEE_WINDUP 0.2s），
    // 到点才在正面扇形结算刀光与伤害；前摇期间移动＝取消这次普攻（假 A），离手后后摇可走（走 A）。
    // 本机 basicFreeMove=true 让移动能先取消前摇；AI 保持锁到前摇结束（不假 A，不赖皮）。
    p.lockAction = p.rig?.current || null;
    p.basicFreeMove = p.id === this.myId;
    p.castLockT = Math.max(p.castLockT, R.MELEE_WINDUP);
    p.basicShot = {
      t: 0, windup: R.MELEE_WINDUP, target: first, dmg: a.dmg, spellRatio, melee: true,
    };
  }

  /** 近战普攻命中帧（A4）：正面扇形结算刀光、咒刃、九头蛇顺劈与命中反馈。 */
  #settleMeleeBasic(p, s) {
    const a = p.panel.attack;
    const items = p.items || [];
    // 命中帧按当前朝向重新取扇形目标（与 LoL 一致：挥砍落在命中瞬间，不是起手锁定）
    let list = this.#skillTargets(p, a.range, a.arc);
    // 2026-12-15：锁定/强制建筑（右键塔、attack-move 塔）的普攻必须能拆塔。
    // #skillTargets 默认过滤建筑（技能不吃建筑），这里只把显式选中的建筑补回普攻列表。
    const want = s.target;
    if (want && this.#isStructure(want) && want.alive !== false && want.npc?.alive !== false) {
      const w = want.footPos || want;
      if (Math.hypot(w.x - p.footPos.x, w.z - p.footPos.z) <= a.range + 2.4) list = [want, ...list];
    }
    if (!list.length) return;
    let firstHit = null;
    let dealt = 0;
    let spellRatio = s.spellRatio || 0;
    for (const q of list) {
      if (!firstHit) firstHit = q;
      // 近战刀光（远程的视觉已经是真箭矢，不再叠符阵）
      this.fx?.play?.('fxSwordMoonlight', q.footPos.x, 1.4, q.footPos.z, 0.65);
      const real = this.#basicHitOne(p, q, s.dmg, spellRatio);
      if (p.id === this.myId) dealt += real || 0;
      spellRatio = 0; // 咒刃只吃第一下
    }
    // 九头蛇顺劈：以主目标为中心，4m 内其他敌人吃 40% 攻击力。
    if (firstHit && items.includes('hydra')) {
      for (const q of list) {
        if (q === firstHit) continue;
        const d = Math.hypot(q.footPos.x - firstHit.footPos.x, q.footPos.z - firstHit.footPos.z);
        if (d > 4) continue;
        this.#hit(p, q, a.dmg * 0.4, { skill: 'hydra' });
      }
      for (const q of this.#arenaUnitsNear(p, firstHit.footPos.x, firstHit.footPos.z, 4)) {
        if (q === firstHit || list.includes(q)) continue;
        this.#hit(p, q, a.dmg * 0.4, { skill: 'hydra' });
      }
    }
    if (firstHit && dealt > 0) {
      this.#feedback(p, firstHit, dealt, 'basic',
        { x: firstHit.footPos.x, y: 1.4, z: firstHit.footPos.z },
        { characterId: p.characterId, dmgType: 'physical', element: this.#characterElement(p) });
    }
  }

  /** 普攻单体结算：破败汲取 / 咒刃加成都在这，近战即时与远程命中帧共用。 */
  #basicHitOne(p, q, baseDmg, spellRatio = 0) {
    const items = p.items || [];
    const drainBonus = items.includes('botrk') && q.hp > 0 ? q.hp * 0.04 : 0;
    const dmg = (baseDmg + baseDmg * spellRatio + drainBonus) * this.#swordMultiplier(p);
    const real = this.#hit(p, q, dmg, { skill: 'basic' });
    if (real > 0) this.#swordGain(p, real);
    if (drainBonus > 0 && real > 0) p.hp = Math.min(p.maxHp, p.hp + drainBonus * 0.5);
    return real || 0;
  }

  /** 普攻前摇计时：到点才结算 / 离弦（前摇期间移动 / 放技能 / 急停会清掉 basicShot = 取消这次普攻）。 */
  #tickBasicShot(p, dt) {
    const s = p.basicShot;
    if (!s) return;
    if (!p.alive) { p.basicShot = null; p.basicFreeMove = false; return; }
    s.t += dt;
    if (s.t < s.windup) return;
    p.basicShot = null;
    // 离手后进入后摇：移动不再被动作锁挡住（走 A），AI 也按同一口径
    p.basicFreeMove = true;
    this.#fireBasicShot(p, s);
  }

  /**
   * 剑意状态机（樱桃）：剑意掉落 / 格挡窗口 / 三段斩连段窗口的计时，
   * 以及「满 3 层」脚下亮环。只做计时与表现，数值结算在 #swordGain。
   */
  #tickSwordState(p, dt) {
    if (p.swordT > 0) {
      p.swordT = Math.max(0, p.swordT - dt);
      if (p.swordT <= 0) p.swordStacks = 0;
    }
    if (p.guardT > 0) {
      p.guardT = Math.max(0, p.guardT - dt);
      if (p.guardT <= 0) p.guardCfg = null;
    }
    if (p.slashChainT > 0) {
      p.slashChainT = Math.max(0, p.slashChainT - dt);
      if (p.slashChainT <= 0) p.slashStage = 0;
    }
    // 满层提示：只在本机脚下画一圈金色细环（复用选中圈贴图，禁纯色大圆盘）
    // 环是单实例共享网格，非本机玩家直接跳过，否则会被后遍历的 AI 关掉
    if (p.id !== this.myId) return;
    const on = p.alive && (p.swordStacks || 0) >= 3;
    if (!on) {
      if (this.swordRing) this.swordRing.visible = false;
      return;
    }
    if (!this.swordRing) {
      const ring = buildSelectRing(0xffe08a);
      if (!ring) return;
      ring.scale.setScalar(1.5);
      this.scene.add(ring);
      this.swordRing = ring;
    }
    this.swordRing.visible = true;
    this.swordRing.position.set(p.footPos.x, R.GROUND_Y + 0.05, p.footPos.z);
    this.swordRing.rotation.y += 0.03;
  }

  /** 满 3 层剑意时的伤害倍率（未满 = 1；非樱桃 = 1）。 */
  #swordMultiplier(p) {
    return p?.characterId === 'girl01' && (p.swordStacks || 0) >= 3 ? 1.4 : 1;
  }

  /** 命中后维护剑意：未满叠 1 层；满层这一击已经吃过 ×1.4，这里消耗并回血。 */
  #swordGain(p, real) {
    if (!p || p.characterId !== 'girl01' || !(real > 0)) return;
    if ((p.swordStacks || 0) >= 3) {
      p.swordStacks = 0;
      p.swordT = 0;
      p.hp = Math.min(p.maxHp, p.hp + 30);
      this.#syncHp(p);
      if (p.id === this.myId) {
        this.fx?.play?.('charSlash3', p.footPos.x, 1.2, p.footPos.z, 1.0, 0x9fe8ff);
        this.onToast?.('剑意爆发 ×1.4');
      }
      return;
    }
    p.swordStacks = Math.min(3, (p.swordStacks || 0) + 1);
    p.swordT = 4;
  }

  /**
   * 护盾计时与表现（玲珑）：盾值先于血量吸收伤害，期间身周套一层 HeroShield 球形膜。
   * 用户口径 2026-12-13：无敌/护盾必须有可见的「包围圈」，沿用 PVE 过量治疗护盾的绿色护罩。
   */
  #tickArenaShield(p, dt) {
    if ((p.arenaShieldT || 0) > 0) {
      p.arenaShieldT = Math.max(0, p.arenaShieldT - dt);
      if (p.arenaShieldT <= 0) p.arenaShield = 0;
    }
    if ((p._shieldFxT || 0) > 0) {
      p._shieldFxT = Math.max(0, p._shieldFxT - dt);
      if (p._shieldFxT <= 0) this.#clearArenaShield(p);
    }
    p._shieldFx?.update(dt);
    // 装备状态：重伤计时、主动装备冷却
    if ((p.grievousT || 0) > 0) p.grievousT = Math.max(0, p.grievousT - dt);
    if ((p.stasisCd || 0) > 0) p.stasisCd = Math.max(0, p.stasisCd - dt);
    if ((p.redeemCd || 0) > 0) p.redeemCd = Math.max(0, p.redeemCd - dt);
    if ((p.stasisT || 0) > 0) p.stasisT = Math.max(0, p.stasisT - dt);
  }

  /** 建/复用球罩；radius 决定包裹范围（大盾 2.0 能把角色和法杖一起罩住）。
   *  color：可选主题色（磐盾大招用金色紧凑护罩，默认仍走玲珑的绿色）。 */
  #ensureShieldFx(target, radius = 1.55, color = 0) {
    if (!target) return null;
    if (!target._shieldFx) {
      const tint = Number(color) || 0;
      const fx = new HeroShield(this.scene, {
        radius: Math.max(1.05, Number(radius) || 1.55),
        color: tint || (radius >= 1.9 ? 0x4dffc0 : 0x2fcf85),
        accent: tint ? 0xfff3c4 : 0xecfff8,
      });
      fx.setFollow(() => ({
        x: target.footPos.x, y: target.footY, z: target.footPos.z,
      }));
      target._shieldFx = fx;
      // 起盾瞬间一层治疗光柱，让「盾从哪来」可读
      this.fx?.play?.('charCureAura4', target.footPos.x, 1.0, target.footPos.z, 1.5, 0x9dffd0);
    }
    return target._shieldFx;
  }

  /** 权威端上盾：同值取高、时长取长；重复上盾只刷新，不叠加。 */
  #applyArenaShield(target, amount, time, radius = 1.55, color = 0) {
    if (!target || target.alive === false) return;
    const amt = Math.max(0, Number(amount) || 0);
    if (amt <= 0) return;
    const dur = Number(time) || 3;
    target.arenaShield = Math.max(Number(target.arenaShield) || 0, amt);
    target.arenaShieldT = Math.max(Number(target.arenaShieldT) || 0, dur);
    const fx = this.#ensureShieldFx(target, radius, color);
    target._shieldFxT = Math.max(Number(target._shieldFxT) || 0, dur);
    fx?.pulse(1.25);
  }

  /** 只显示包围圈（其他端看到的队友护盾）：不参与本地伤害吸收。 */
  #showShieldFxOnly(target, time, radius = 1.55, color = 0) {
    if (!target || target.alive === false) return;
    this.#ensureShieldFx(target, radius, color);
    target._shieldFxT = Math.max(Number(target._shieldFxT) || 0, Number(time) || 3);
  }

  #clearArenaShield(target) {
    if (!target) return;
    target.arenaShield = 0;
    target.arenaShieldT = 0;
    target._shieldFxT = 0;
    if (target._shieldFx) {
      target._shieldFx.dispose();
      target._shieldFx = null;
    }
  }

  /** 把「谁有盾」广播给所有端（视觉层）；数值仍由受击方权威端结算。 */
  #sendShieldFx(target, time, radius, color = 0) {
    if (!this.net || !target?.id) return;
    this.net.send({
      t: 'arenaShieldFx', id: target.id,
      tT: Number(time) || 3, r: Number(radius) || 1.55, c: Number(color) || 0,
    });
  }

  /** 真正加血（受击方权威端调用）：返回实际回复量。 */
  #healUnit(target, amount, from = null) {
    if (!target || target.alive === false || !(amount > 0)) return 0;
    let amt = amount;
    // 重伤：目标 3 秒内受到的治疗 -40%；振奋盔甲让自身受到的治疗 +15%
    if ((target.grievousT || 0) > 0) amt *= 0.6;
    if ((target.items || []).includes('spiritVisage')) amt *= 1.15;
    const before = target.hp;
    target.hp = Math.min(target.maxHp, target.hp + amt);
    const real = Math.round(target.hp - before);
    if (real <= 0) return 0;
    this.fx?.play?.('charCure1', target.footPos.x, 1.05, target.footPos.z, 0.8, 0x9dffd0);
    this.#syncHp(target);
    void from;
    return real;
  }

  /** 圆内友方（含自己）：治疗 / 护盾只对活着的同队英雄生效，不含小兵。 */
  #arenaAlliesNear(from, x, z, range) {
    const out = [];
    for (const q of this.players.values()) {
      if (!q.alive) continue;
      if (q !== from && !this.#isTeammate(from, q)) continue;
      if (Math.hypot(q.footPos.x - x, q.footPos.z - z) > range) continue;
      out.push(q);
    }
    return out;
  }

  /**
   * 悬停选择友方（3 键守护之环）：鼠标落点 3.2m 内吸附最近友方；
   * 没指到人时：玩家给自己，AI 给 10m 内血线最低的队友。
   */
  #pickAllyNear(from, point, radius, maxRange) {
    const allies = this.#arenaAlliesNear(from, from.footPos.x, from.footPos.z, maxRange);
    if (!allies.length) return null;
    if (point) {
      let best = null;
      let bestD = Math.max(0.8, Number(radius) || 3.2);
      for (const q of allies) {
        const d = Math.hypot(q.footPos.x - point.x, q.footPos.z - point.z);
        if (d <= bestD) { bestD = d; best = q; }
      }
      if (best) return best;
    }
    if (from.ai) {
      const mates = allies.filter((q) => q !== from);
      if (mates.length) {
        mates.sort((a, b) => (a.hp / Math.max(1, a.maxHp)) - (b.hp / Math.max(1, b.maxHp)));
        return mates[0];
      }
    }
    return from;
  }

  /**
   * 治疗/护盾统一下发：受击方权威端本地结算，远端队友发 arenaHeal 由对方自己加血，
   * 避免「施法端算了、受击端又被同步覆盖」。
   */
  #grantHeal(from, target, amount) {
    if (!target || target.alive === false || !(amount > 0)) return 0;
    if (this.#isAuth(target)) return this.#healUnit(target, amount, from);
    if (this.net && from?.id && target.id) {
      this.net.send({ t: 'arenaHeal', to: target.id, from: from.id, amt: Math.round(amount) });
    }
    return 0;
  }

  #grantArenaShield(from, target, amount, time, radius = 1.55, color = 0) {
    if (!target || target.alive === false || !(amount > 0)) return;
    if (this.#isAuth(target)) {
      this.#applyArenaShield(target, amount, time, radius, color);
    } else if (this.net && from?.id && target.id) {
      this.net.send({
        t: 'arenaHeal', to: target.id, from: from.id,
        sh: Math.round(amount), st: Number(time) || 3, r: Number(radius) || 1.55,
        c: Number(color) || 0,
      });
    }
    // 视觉广播：让队友/敌人也看到谁被套了盾（数值不复制）
    this.#sendShieldFx(target, time, radius, color);
  }

  /** 圆形范围治疗（翠光环 / 万华回生）：对圈内每个友方各结算一次。 */
  #arenaHealArea(from, x, z, radius, amount) {
    if (!from || !(amount > 0)) return;
    for (const q of this.#arenaAlliesNear(from, x, z, radius)) {
      this.#grantHeal(from, q, amount);
    }
  }

  /**
   * 远程普攻的弹体样式（2026-12-13 用户口径：术士 / 药师不能共用同一条金色箭）。
   * 银凛 = 真箭矢；紫瞳 = 虚空能量弹；玲珑 = 圣光能量弹。
   */
  #basicShotStyle(p) {
    const id = p?.characterId;
    if (id === 'yaoshi01') return { kind: 'holyBolt', color: 0xffe2a6, size: 0.52 };
    if (id === 'shushi01') return { kind: 'voidBolt', color: 0x9b5cff, size: 0.54 };
    return { kind: 'arrow', color: 0xffd166, size: 0.55 };
  }

  /** 远程普攻出手点：弓手取弓弦，法系取法杖杖头。 */
  #basicShotOrigin(p, kind, out) {
    const from = out || new THREE.Vector3();
    try {
      if (kind === 'arrow') p.rig?.getBowString?.(from);
      else p.rig?.getStaffTip?.(from);
    } catch { /* 武器未就绪时退到手边 */ }
    if (!Number.isFinite(from.x) || !Number.isFinite(from.y)) {
      from.set(p.footPos.x + Math.sin(p.footHeading) * 0.4,
        p.footY + 1.0 * HERO_SCALE, p.footPos.z + Math.cos(p.footHeading) * 0.4);
    }
    return from;
  }

  /**
   * 离弦：从弓弦真箭矢飞向目标（追踪），抵达时结算伤害。
   * 目标中途死亡 / 丢失 → 箭照常飞出去（打空）；LOL 普攻弹道不因目标走出射程而豁免。
   */
  #fireBasicShot(p, s) {
    // 2026-12-15 A4：近战普攻命中帧走扇形即时结算（刀光 + 伤害），不生成箭矢
    if (s.melee) { this.#settleMeleeBasic(p, s); return; }
    const a = p.panel.attack;
    let target = s.target;
    if (target && (target.alive === false || target.npc?.alive === false)) target = null;
    const style = this.#basicShotStyle(p);
    const from = this.#basicShotOrigin(p, style.kind);
    const y = R.GROUND_Y + 0.9 * HERO_SCALE;
    const tx = target ? target.footPos.x : p.footPos.x + Math.sin(p.footHeading) * a.range;
    const tz = target ? target.footPos.z : p.footPos.z + Math.cos(p.footHeading) * a.range;
    return this.#projectileFx().fire({
      from: { x: from.x, y: from.y, z: from.z },
      to: { x: tx, y, z: tz },
      color: style.color, size: style.size, arc: 0, speed: 44, kind: style.kind,
      getTarget: target ? () => ({
        x: target.footPos.x, y: R.GROUND_Y + 0.9 * HERO_SCALE, z: target.footPos.z,
      }) : null,
      onArrive: () => {
        if (!target || target.alive === false) return;
        const real = this.#basicHitOne(p, target, s.dmg, s.spellRatio);
        if (real <= 0) return;
        this.#feedback(p, target, real, 'basic',
          { x: target.footPos.x, y: 1.4, z: target.footPos.z },
          { characterId: p.characterId, dmgType: 'physical', element: this.#characterElement(p) });
        // 九头蛇顺劈：命中点 4m 内其他敌人吃 40%
        if (!(p.items || []).includes('hydra')) return;
        for (const q of this.#arenaUnitsNear(p, target.footPos.x, target.footPos.z, 4)) {
          if (q === target) continue;
          this.#hit(p, q, s.dmg * 0.4, { skill: 'hydra' });
        }
      },
    });
  }

  #castSkill(p, skill) {
    // 竞技场新口径技能（M1 紫瞳）：走前摇-命中帧状态机，旧表技能原样走下面逻辑。
    if (skill?.ability) return this.#castArena(p, skill);
    // 未学习（rank 0）不能释放：先点技能栏上方的向上箭头加点
    if (!skill || (skill.rank || 0) <= 0) {
      if (p?.id === this.myId) this.onToast?.(`${skill?.name || '技能'} 还没学习：点技能栏 ↑ 加点`);
      return false;
    }
    this.#breakProtection(p);
    this.#interruptLocalAction(p);
    // 用户口径 2026-12-13：技能不能对建筑物释放，拆塔只能右键普攻。
    // AoE / 自身范围技不受锁定建筑影响（它们不点目标）。
    const selfAoe = skill.nova || skill.landRadius > 0 || (skill.arc || 0) >= 300;
    const structLocked = !selfAoe && this.#isStructure(this.#lockedFor(p));
    if (structLocked) {
      if (p.id === this.myId) this.onToast?.(`${skill.name || '技能'}：不能对建筑物释放技能，拆塔请用右键普攻`);
      return false;
    }
    const reach = (skill.range || 6) + (skill.dashToBoss ? skill.dashToBoss + 2 : 1.4);
    const candidate = this.#nearestSkillTarget(p, reach);
    // LOL 口径：指向/近战技能没有够得着的目标就不放，也不吃 CD（AoE 例外）。
    if (!this.#canCastSkill(p, skill, candidate)) {
      if (p.id === this.myId) this.#noTargetNotice(skill);
      return false;
    }
    const cost = Number.isFinite(skill.mana) ? skill.mana : 75;
    if (p.mana < cost) {
      if (p.id === this.myId) this.onToast?.(`法力不足：${skill.name || '技能'} 需要 ${cost}`);
      return false;
    }
    p.mana -= cost;
    p.combatT = 0;
    // 三相/巫妖：技能命中后 5s 内下次普攻附带咒刃伤害。
    if ((p.items || []).some((id) => id === 'trinity' || id === 'lichBane')) p.spellbladeT = 5;
    skill.cdLeft = skill.cd || 4;
    if (skill.invuln) p.invuln = Math.max(p.invuln, skill.invuln);

    // 治疗类：只作用于自己（团队模式再带上队友）
    if (skill.heal || skill.type === 'heal') {
      const heal = skill.heal || 0;
      const healOne = (q) => {
        if (!q.alive) return;
        q.hp = Math.min(q.maxHp, q.hp + heal);
      };
      healOne(p);
      if (this.format === 'team' && (skill.party || skill.type === 'heal')) {
        for (const q of this.players.values()) {
          if (q !== p && this.#isTeammate(q, p)) healOne(q);
        }
      }
      p.rig?.play?.(skill.clip || 'attack2', { once: true, fade: 0.1 });
      p.lockAction = p.rig?.current || null;
      p.castLockT = Math.max(p.castLockT, this.#castLock(p, 0.45, 1.2));
      this.fx?.play?.(skill.fx || 'fxMagic2Holy', p.footPos.x, 1.4, p.footPos.z, 1.0);
      this.#sendSkill({
        from: p.id, kind: 'pvp', skillId: skill.id, clip: skill.clip,
        x: p.footPos.x, z: p.footPos.z,
      });
      return;
    }

    const tgt = this.#aim(p, candidate || this.#nearestAttackTarget(p, (skill.range || 6) + 1));
    p.rig?.play?.(skill.clip || 'attack2', { once: true, fade: 0.1 });
    p.lockAction = p.rig?.current || null;
    p.castLockT = Math.max(p.castLockT, this.#castLock(p, 0.45, 1.2));
    if (skill.fx) this.fx?.play?.(skill.fx, p.footPos.x, 1.3, p.footPos.z, 0.7);

    // 突进类：朝目标冲一段（不超过施法距离）
    if (skill.dashToBoss && tgt) {
      const dx = tgt.footPos.x - p.footPos.x;
      const dz = tgt.footPos.z - p.footPos.z;
      const d = Math.hypot(dx, dz) || 1;
      const step = Math.min(Math.max(2, d - 1.6), skill.dashToBoss + 4);
      p.footPos.x += (dx / d) * step;
      p.footPos.z += (dz / d) * step;
      this.#clampArena(p);
    }

    const list = this.#skillTargets(p, skill.range || 6, skill.arc || 20);
    let first = null;
    let dealt = 0;
    for (const q of list) {
      if (!first) first = q;
      const real = this.#hit(p, q, skill.dmg || 0, { skill: skill.id });
      if (p.id === this.myId) dealt += real || 0;
      if (!skill.multiHit && skill.type === 'ranged') break;
    }
    const fxName = skill.hitFx || skill.fx || 'fxMagic2Holy';
    const at = first || tgt || p;
    this.fx?.play?.(fxName, at.footPos.x, 1.5, at.footPos.z, skill.hitFxScale || 0.9);
    if (first && dealt > 0) {
      this.#feedback(p, first, dealt, 'skill',
        { x: at.footPos.x, y: 1.5, z: at.footPos.z },
        { characterId: p.characterId, dmgType: skill.dmgType || 'physical', element: this.#characterElement(p) });
    }
    this.#sendSkill({
      from: p.id, kind: 'pvp', skillId: skill.id, clip: skill.clip,
      x: p.footPos.x, z: p.footPos.z, tx: at.footPos.x, tz: at.footPos.z,
    });
  }

  // ---------------------------------------------------------------- 竞技场新口径技能（M1 紫瞳）

  /**
   * 技能槽装配：竞技场表（arenaAbilities.js）优先，未迁移角色原样回退旧表。
   *
   * 只替换表里声明的前几格（紫瞳 1~4），剩余格（5/6）继续用 pvpSkillsFor，
   * 技能点、快捷键、技能栏 UI 的索引口径完全不变。
   * slot.ability 是运行时标记：有它就走新的前摇-命中帧口径，没有就走旧的即时结算。
   */
  #buildSkills(characterId) {
    const legacy = pvpSkillsFor(characterId);
    const list = arenaSkillsFor(characterId);
    if (!list || !list.length) return legacy;
    const slots = list.map((ab, i) => {
      const aim = ab.aim || {};
      const hit = ab.hit || {};
      return {
        id: ab.id,
        key: ab.key,
        name: ab.name,
        type: aim.mode,
        clip: ab.clip?.release || ab.clip?.windup || 'attack1',
        dmg: hit.dmg || 0,
        baseDmg: hit.dmg || 0,
        heal: Number(hit.heal) || 0,
        cd: Math.max(0.5, Number(ab.cd) || 8),
        cdLeft: 0,
        range: Number(aim.range) || 8,
        arc: 0,
        mana: G.SKILL_MANA[i] ?? 75,
        rank: 0,
        color: ab.color,
        glyph: ab.glyph,
        tip: ab.tip,
        ability: ab,
      };
    });
    // 紫瞳：竞技场只保留 4 格（5/6 删除）；其他角色仍补齐旧表的剩余格
    const set = arenaSetFor(characterId);
    if (set?.replaceAll) return slots;
    return [...slots, ...legacy.slice(slots.length)];
  }
  /** 标记：同名标记只刷新时长，不叠加层数。 */
  #applyMark(p, name, dur) {
    if (!p || !name) return;
    if (!p.marks) p.marks = Object.create(null);
    p.marks[name] = Math.max(Number(p.marks[name]) || 0, Number(dur) || 4);
  }

  #clearMark(p, name) {
    if (!p?.marks || !name) return;
    delete p.marks[name];
  }

  #hasMark(p, name) {
    return !!(p?.marks && name && (p.marks[name] || 0) > 0);
  }

  /**
   * 控制：定身复用减速字段（slowPct = 1 → 移速 0，但仍能普攻/施法，与 LoL 定身一致）。
   * 减速同理，取更强的一条覆盖。
   */
  #applyArenaCc(p, cc) {
    if (!p || !cc || !p.alive) return;
    const dur = Math.max(0, Number(cc.duration) || 0);
    if (dur <= 0) return;
    const amount = cc.type === 'root'
      ? 1
      : Math.max(0, Math.min(1, Number(cc.amount) || 0));
    if (amount <= 0) return;
    p.slowPct = Math.max(p.slowPct || 0, amount);
    p.slowT = Math.max(p.slowT || 0, dur);
  }

  /** 施法方向：有目标朝目标；本地没目标朝镜头（鼠标）方向；AI 朝自身朝向。 */
  #castDir(p, tgt) {
    if (tgt?.footPos) {
      const dx = tgt.footPos.x - p.footPos.x;
      const dz = tgt.footPos.z - p.footPos.z;
      const d = Math.hypot(dx, dz) || 1;
      return { x: dx / d, z: dz / d };
    }
    if (p.id === this.myId) {
      return { x: Math.sin(this.camYaw), z: Math.cos(this.camYaw) };
    }
    return { x: Math.sin(p.footHeading), z: Math.cos(p.footHeading) };
  }

  /**
   * 新口径技能的瞄准目标：本地优先右键锁定（建筑无效），AI/远端取最近可打单位。
   */
  #arenaAimTarget(p, range) {
    if (p.id === this.myId) {
      const lk = this.#lockedFor(p);
      return lk && !this.#isStructure(lk) ? lk : null;
    }
    return this.#nearestSkillTarget(p, range);
  }

  /** 技能专用最近目标：跳过建筑（技能不能打建筑），普攻仍可拆塔。 */
  #nearestSkillTarget(p, range) {
    let best = null;
    let bd = range;
    const consider = (u) => {
      if (!u || u === p || !u.alive || u.noTarget > 0 || this.#isStructure(u)) return;
      const d = this.#attackDistance(p, u);
      if (d <= bd) { bd = d; best = u; }
    };
    for (const q of this.players.values()) {
      if (this.#isTeammate(p, q) || this.#hiddenFrom(p, q)) continue;
      consider(q);
    }
    if (this.lane) {
      for (const n of this.lane.enemiesInRange(p.team, p.footPos.x, p.footPos.z, range)) consider(n);
    }
    return best;
  }

  /**
   * 新口径施法入口：校验 → 扣蓝进 CD → 记录状态 → 播前摇。
   * 伤害不在这里结算，统一等 #tickArenaCast 到命中帧再 #releaseArena。
   */
  /** 屏幕鼠标 → 地面点；没有鼠标数据时返回 null（AI / 探针回退到镜头或目标朝向）。 */
  #mouseGround() {
    if (!this.mouse || !this.canvas) return null;
    return this.#floorPointAt(this.mouse.x, this.mouse.y);
  }

  /** 瞄准方向：鼠标点优先；离人太近或没有鼠标时回退到目标 / 镜头朝向。 */
  #aimDirFromPoint(p, point, fallbackTarget = null) {
    if (point) {
      const dx = point.x - p.footPos.x;
      const dz = point.z - p.footPos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.6) return { x: dx / d, z: dz / d };
    }
    return this.#castDir(p, fallbackTarget);
  }

  /**
   * 指向指示器三件套（光带 / 符文圈 / 锁定双环）：懒建一次，之后只改 visible 与变换。
   * 视觉规范见 GroundIndicators.js：禁止扁平纯色矩形/圆环，指向与非指向必须可区分。
   */
  #ensureAimFx() {
    if (this.aimFx) return this.aimFx;
    const built = buildAimIndicators(0x4ef2ff);
    if (!built) return null;
    built.line.visible = false;
    built.circle.visible = false;
    built.lock.visible = false;
    // 射程边界圈（参考图那圈「能打多远」）：落点圈在圈内跟随鼠标，出圈变暗
    built.range = buildRangeRing(0x4ef2ff, 0.5);
    if (built.range) {
      built.range.visible = false;
      built.group.add(built.range);
    }
    // 蓄力进度圈（LOL 韦鲁斯 Q 口径）：脚下小符文盘，uProgress 随蓄力读满
    const charge = buildZoneIndicator(0x4ef2ff);
    if (charge) {
      charge.group.visible = false;
      charge.group.scale.setScalar(1.5);
      built.group.add(charge.group);
      built.charge = charge;
    }
    // 扇形散射：额外两条光带，与主线共用几何/材质（只改变换与 visible）
    built.fan = [];
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(built.line.geometry, built.line.material);
      m.renderOrder = 8;
      m.frustumCulled = false;
      m.visible = false;
      built.group.add(m);
      built.fan.push(m);
    }
    built.spinT = 0;
    this.scene.add(built.group);
    this.aimFx = built;
    return built;
  }

  #hideAimFx() {
    const fx = this.aimFx;
    if (!fx) return;
    fx.line.visible = false;
    fx.circle.visible = false;
    fx.lock.visible = false;
    if (fx.range) fx.range.visible = false;
    if (fx.charge) fx.charge.group.visible = false;
    for (const m of fx.fan || []) m.visible = false;
  }

  /** 扇形散射的附加光带统一隐藏（非 fan 技能 / 换分支时调用）。 */
  #hideFan(fx) {
    for (const m of fx?.fan || []) m.visible = false;
  }

  /** 按住技能键：只记录瞄准态并校验能否施放，不锁移动（用户口径：瞄准可走位）。 */
  #beginAim(p, slot) {
    const ab = slot?.ability;
    if (!ab || !p?.alive) return;
    if ((slot.rank || 0) <= 0) {
      if (p.id === this.myId) this.onToast?.(`${slot.name} 还没学习：点技能栏 ↑ 加点`);
      return;
    }
    // 三段斩连段：窗口内允许跳过 CD 继续出下一段，且连段不重复扣蓝
    const chainOk = !!(ab.combo && (p.slashChainT || 0) > 0);
    if ((slot.cdLeft || 0) > 0 && !chainOk) return;
    const cost = chainOk ? 0 : (Number.isFinite(slot.mana) ? slot.mana : 75);
    if ((p.mana || 0) < cost) {
      if (p.id === this.myId) this.onToast?.(`法力不足：${slot.name} 需要 ${cost}`);
      return;
    }
    p.arenaAim = { slotId: slot.id, slot, t: 0 };
  }

  /** 松开技能键：目标无效直接取消（不进 CD 不扣蓝），有效才进前摇。 */
  #releaseAim(p) {
    const aim = p?.arenaAim;
    if (!aim) return;
    p.arenaAim = null;
    this.#hideAimFx();
    if (!p.alive) return;
    // 蓄力技：松开时把蓄力比例交给 #castArena（伤害与弹道长度按它插值）
    const chargeMax = Math.max(0, Number(aim.slot?.ability?.cast?.chargeMax) || 0);
    const chargeK = chargeMax > 0 ? Math.min(1, (aim.t || 0) / chargeMax) : 0;
    this.#castArena(p, aim.slot, this.#mouseGround(), chargeK);
  }

  /** 指示器逐帧刷新：线跟鼠标方向、圈跟落点、指向技高亮锁定目标。 */
  #tickArenaAim(dt) {
    const me = this.#local();
    const aim = me?.arenaAim;
    if (!me || !aim || !me.alive || this.phase !== 'fight') { this.#hideAimFx(); return; }
    aim.t = (aim.t || 0) + dt;
    const ab = aim.slot.ability;
    const mode = ab?.aim?.mode;
    const fx = this.#ensureAimFx();
    if (!fx) return;
    // 符文盘缓慢自转、锁定环反向转，静止时也能看出「在读瞄准」
    fx.spinT = (fx.spinT || 0) + dt;
    fx.disc.rotation.y = fx.spinT * 0.45;
    fx.lock.rotation.y = -fx.spinT * 0.8;
    if (mode === 'target') {
      const raw = this.#lockedFor(me);
      const lk = raw && !this.#isStructure(raw) ? raw : null;
      fx.line.visible = false;
      fx.circle.visible = false;
      if (fx.range) fx.range.visible = false;
      if (fx.charge) fx.charge.group.visible = false;
      this.#hideFan(fx);
      fx.lock.visible = !!lk;
      if (lk) {
        fx.lock.position.set(lk.footPos.x, R.GROUND_Y + 0.05, lk.footPos.z);
        fx.lock.scale.setScalar(1.15 * (1 + Math.sin(fx.spinT * 4) * 0.04));
      }
      return;
    }
    fx.lock.visible = false;
    const reach = Number(ab.aim?.range) || 8;
    const reachMax = Math.max(reach, Number(ab.aim?.rangeMax) || reach);
    // 蓄力：进度圈读满 + 光带随之变长（0~1 对应 range→rangeMax）
    const chargeMax = Math.max(0, Number(ab.cast?.chargeMax) || 0);
    const chargeK = chargeMax > 0 ? Math.min(1, (aim.t || 0) / chargeMax) : 0;
    const g = this.#mouseGround();
    const dir = this.#aimDirFromPoint(me, g);
    // 射程边界：始终以角色为圆心，让「能打多远」和「现在指哪」两件事分开读。
    // 蓄力技显示满蓄力射程（rangeMax），玩家能提前判断「蓄满能不能够到」。
    if (fx.range) {
      fx.range.visible = true;
      fx.range.position.set(me.footPos.x, R.GROUND_Y + 0.04, me.footPos.z);
      fx.range.scale.setScalar(chargeMax > 0 ? reachMax : reach);
    }
    if (fx.charge) {
      const on = chargeMax > 0;
      fx.charge.group.visible = on;
      if (on) {
        fx.charge.group.position.set(me.footPos.x, R.GROUND_Y + 0.07, me.footPos.z);
        fx.charge.setProgress(chargeK);
        fx.charge.setOpacity(0.4 + chargeK * 0.6);
        fx.charge.disc.rotation.y += dt * 1.4;
        fx.charge.rim.material.uniforms.uOpacity.value = 0.5 + chargeK * 0.5;
      }
    }
    if (mode === 'self') {
      // 悬停单体大盾（守护之环）：显示 10m 射程圈 + 友方脚下锁定环，
      // 鼠标指到谁就把选择环移到谁脚下；没指到人锁定环隐藏（松手给自己）。
      if (ab.aim?.pickAlly) {
        const cy = Number.isFinite(Number(this.camYaw)) ? this.camYaw : me.footHeading;
        const pickPoint = g || {
          x: me.footPos.x + Math.sin(cy) * reach,
          z: me.footPos.z + Math.cos(cy) * reach,
        };
        const pick = this.#pickAllyNear(me, pickPoint, ab.aim.allyRadius, reach);
        fx.line.visible = false;
        this.#hideFan(fx);
        fx.circle.visible = false;
        if (fx.charge) fx.charge.group.visible = false;
        if (fx.range) {
          fx.range.visible = true;
          fx.range.position.set(me.footPos.x, R.GROUND_Y + 0.04, me.footPos.z);
          fx.range.scale.setScalar(reach);
        }
        fx.lock.visible = !!pick;
        if (pick) {
          fx.lock.position.set(pick.footPos.x, R.GROUND_Y + 0.05, pick.footPos.z);
          fx.lock.scale.setScalar(1.5 * (1 + Math.sin(fx.spinT * 5) * 0.05));
        }
        return;
      }
      // 自身类技能分两种：
      // - dash > 0：位移技（后跃 / 突进），在落点画小符文盘，不显示射程圈；
      // - dash = 0：自身 AoE / 格挡（三段斩 / 剑意风暴 / 剑心守御），圆形指示器贴合判定半径。
      const dist = Number.isFinite(Number(ab.aim?.dash)) ? Number(ab.aim.dash) : 5.5;
      const ang = me.footHeading + (ab.aim?.forward ? 0 : Math.PI);
      const selfR = Math.max(1.1, Number(ab.aim?.radius) || Number(ab.aim?.range) || 2.7);
      fx.line.visible = false;
      this.#hideFan(fx);
      if (fx.range) fx.range.visible = dist <= 0;
      fx.circle.visible = true;
      fx.circle.position.set(
        me.footPos.x + Math.sin(ang) * dist, R.GROUND_Y + 0.05,
        me.footPos.z + Math.cos(ang) * dist,
      );
      fx.circle.scale.setScalar(dist > 0 ? 1.5 : selfR);
      if (fx.disc) fx.disc.material.opacity = 0.8;
      if (fx.rim) fx.rim.material.uniforms.uOpacity.value = 0.7;
      return;
    }
    if (mode === 'ground') {
      // 落点圈严格跟随鼠标地面点（不再沿射程方向回夹），出圈只把圈变暗提示
      const px = g ? g.x : me.footPos.x + dir.x * reach;
      const pz = g ? g.z : me.footPos.z + dir.z * reach;
      const out = g ? Math.hypot(g.x - me.footPos.x, g.z - me.footPos.z) > reach + 0.05 : false;
      const r = Math.max(1, Number(ab.aim?.radius) || 4);
      fx.line.visible = false;
      this.#hideFan(fx);
      fx.circle.visible = true;
      fx.circle.position.set(px, R.GROUND_Y + 0.05, pz);
      fx.circle.scale.setScalar(r);
      if (fx.disc) fx.disc.material.opacity = out ? 0.35 : 0.95;
      if (fx.rim) fx.rim.material.uniforms.uOpacity.value = out ? 0.3 : 0.9;
      return;
    }
    // 直线：矩形从脚下沿鼠标方向铺满射程；视觉宽度对齐真实判定（半宽 + 0.6 容忍）
    // 蓄力技长度按 chargeK 从 range 插值到 rangeMax；散射技同时铺 3 条光带。
    const w = Math.max(0.6, Number(ab.aim?.width) || 1.6);
    const len = chargeMax > 0 ? reach + (reachMax - reach) * chargeK : reach;
    fx.circle.visible = false;
    const fan = ab.aim?.fan;
    const n = fan && fan.count > 1 ? Math.max(1, Math.min(5, Math.round(fan.count))) : 1;
    const spread = Number(fan?.spread) || 0;
    const baseA = Math.atan2(dir.x, dir.z);
    const meshes = [fx.line, ...(fx.fan || [])];
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      const active = i < n;
      m.visible = active;
      if (!active) continue;
      const off = n > 1 ? ((i - (n - 1) / 2) * spread * Math.PI) / 180 : 0;
      const a = baseA + off;
      m.position.set(
        me.footPos.x + Math.sin(a) * len * 0.5,
        R.GROUND_Y + 0.06,
        me.footPos.z + Math.cos(a) * len * 0.5,
      );
      m.rotation.set(0, a, 0);
      m.scale.set(w + 1.2, 1, len);
    }
  }

  // ---------------------------------------------------------------- E1 雪球（Mark/Dash）

  /**
   * F 键：有命中标记且目标存活 → 冲脸；否则 CD 好了 → 丢雪球。
   * 只给本机玩家使用（AI 不占用额外行为；联机别的玩家客户端各自本地执行）。
   */
  #pressSnowball(p) {
    if (!p?.alive || p.id !== this.myId || this.phase !== 'fight') return false;
    if ((p.snowDashT || 0) > 0 || p.snowDash || (p.dodgeT || 0) > 0) return false;
    if (this.#hardLocked(p)) return false; // 技能前摇/大招期间不可插队（与其它技能同口径）
    const mark = p.snowMark;
    if (mark && mark.t > 0) {
      const target = this.players.get(mark.id);
      if (target && target.alive) return this.#snowballDash(p, target);
      p.snowMark = null;
    }
    if ((p.snowballCd || 0) > 0) {
      this.onToast?.(`雪球冷却中（${Math.ceil(p.snowballCd)}s）`);
      return false;
    }
    return this.#castSnowball(p);
  }

  /** 第一段：朝鼠标（无鼠标时镜头朝向）丢直线雪球；穿兵只打英雄，命中挂 3s 标记。 */
  #castSnowball(p) {
    const ab = ARENA_SNOWBALL;
    this.#breakProtection(p);
    this.#interruptLocalAction(p);
    const g = this.#mouseGround();
    const point = g || {
      x: p.footPos.x + Math.sin(this.camYaw) * 8,
      z: p.footPos.z + Math.cos(this.camYaw) * 8,
    };
    const dir = this.#aimDirFromPoint(p, point);
    p.footHeading = Math.atan2(dir.x, dir.z);
    p.snowballCd = ab.cd;
    p.combatT = 0;
    // 小前摇锁，不锁移动（召唤师技能可边走边丢）；动作只做表现，不设 lockAction 防拖成慢动作
    p.castLockT = Math.max(p.castLockT || 0, 0.12);
    p.rig?.play?.('attack2', { once: true, fade: 0.06 });
    this.fx?.play?.(ab.fx.cast, p.footPos.x, 1.0, p.footPos.z, 1.4, ab.fx.tint ?? ab.color);
    this.skillFx?.hitShape?.('shatter', {
      x: p.footPos.x, y: 1.15, z: p.footPos.z, color: ab.fx.tint ?? ab.color, scale: 0.65,
    });
    const len = ab.aim.range;
    const ax = p.footPos.x + dir.x * len;
    const az = p.footPos.z + dir.z * len;
    this.#spawnArenaBolt(p, ab, { dir, dmg: ab.hit.dmg, len });
    this.#sendSkill({
      from: p.id, kind: 'pvp', skillId: ab.id, clip: 'attack2',
      x: p.footPos.x, z: p.footPos.z,
      dirX: +dir.x.toFixed(3), dirZ: +dir.z.toFixed(3),
      ax: +ax.toFixed(2), az: +az.toFixed(2), len,
    });
    return true;
  }

  /** 第二段：冲脸到标记目标身前 1.2m（纯本机位姿位移，走既有 boat 快照同步）。 */
  #snowballDash(p, target) {
    const ab = ARENA_SNOWBALL;
    if (!p?.alive || !target?.alive) { p.snowMark = null; return false; }
    if ((p.snowDashT || 0) > 0 || p.snowDash) return false;
    const dx = target.footPos.x - p.footPos.x;
    const dz = target.footPos.z - p.footPos.z;
    const d = Math.hypot(dx, dz) || 1;
    const gap = ab.dashGap;
    // 已经贴在目标 1.2m 内就原地落位，不往后退；否则停在目标靠己方一侧 1.2m
    const toX = d <= gap ? p.footPos.x : target.footPos.x - (dx / d) * gap;
    const toZ = d <= gap ? p.footPos.z : target.footPos.z - (dz / d) * gap;
    p.snowMark = null;
    if (this.#isAuth(target)) this.#clearMark(target, 'snowball');
    this.moveGoal = null;
    this.attackGoal = null;
    this.attackMoveGoal = null;
    this.attackMoveTargetId = null;
    this.holdPos = false;
    this.#interruptLocalAction(p, true);
    p.snowDash = {
      t: 0, dur: ab.dashDur, fromX: p.footPos.x, fromZ: p.footPos.z,
      toX, toZ, targetId: target.id,
    };
    p.snowDashT = ab.dashDur;
    p._snowTrailAcc = 0;
    p.footHeading = Math.atan2(dx, dz);
    p.footVy = 0;
    p.castLockT = Math.max(p.castLockT || 0, ab.dashDur + 0.06);
    p.lockAction = null;
    p.basicShot = null;
    p.basicFreeMove = false;
    p.rig?.play?.('dodge', { once: true, fade: 0.05 });
    this.fx?.play?.('fxSonicBoom', p.footPos.x, 1.2, p.footPos.z, 0.9, ab.fx.tint ?? ab.color);
    this.skillFx?.hitShape?.('shatter', {
      x: p.footPos.x, y: 1.15, z: p.footPos.z, color: ab.fx.tint ?? ab.color, scale: 0.8,
    });
    // 鼠标/相机目标不强制转动；仅清理移动指令避免冲刺结束继续滑走
    return true;
  }

  #castArena(p, slot, aimPoint = null, chargeK = null) {
    const ab = slot?.ability;
    if (!p || !p.alive || !ab) return false;
    if (p.arenaCast) return false; // 前摇/收招未结束，不叠招
    if (this.#hardLocked(p) || (p.dodgeT || 0) > 0) return false; // 技能/大招施放中、闪避中不可叠招
    if ((slot.rank || 0) <= 0) {
      if (p.id === this.myId) this.onToast?.(`${slot.name} 还没学习：点技能栏 ↑ 加点`);
      return false;
    }
    // 三段斩连段：窗口内允许跳过 CD、不重复扣蓝，打出第 2/3 段
    const comboEarly = ab.combo || null;
    const comboCfgEarly = comboEarly?.stages || null;
    const chainOk = !!(comboEarly && (p.slashChainT || 0) > 0);
    if ((slot.cdLeft || 0) > 0 && !chainOk) return false;
    const cost = chainOk ? 0 : (Number.isFinite(slot.mana) ? slot.mana : 75);
    if ((p.mana || 0) < cost) {
      if (p.id === this.myId) this.onToast?.(`法力不足：${slot.name} 需要 ${cost}`);
      return false;
    }
    const aim = ab.aim || {};
    const target = this.#arenaAimTarget(p, aim.range || 8);
    // 指向技：本地必须先右键锁定；直线/地面允许空放（可被走位躲）
    if (aim.mode === 'target') {
      if (!target) {
        if (p.id === this.myId) {
          if (aim.requiresLock) this.onToast?.(`${slot.name}：先右键锁定目标（建筑只能用普攻）`);
          else this.#noTargetNotice(slot);
        }
        return false;
      }
      if (this.#isStructure(target)) {
        if (p.id === this.myId) this.onToast?.(`${slot.name}：不能对建筑物释放技能，拆塔请用右键普攻`);
        return false;
      }
      if (this.#attackDistance(p, target) > (aim.range || 8)) {
        if (p.id === this.myId) this.#noTargetNotice(slot);
        return false;
      }
    }
    this.#breakProtection(p);
    this.#interruptLocalAction(p);
    p.mana -= cost;
    // 技能急速：cd / (1 + haste/100)，只影响之后重新进入 CD，不追溯当前 CD
    slot.cdLeft = slot.cd / (1 + Math.max(0, Number(p.haste) || 0) / 100);
    p.combatT = 0;
    // 2026-12-14 白噪返工版：20 招竞技场专属释放音（key = pvp_<角色id>_<技能id>）。
    // 这里本机与 AI 都走；远端玩家走 arenaSkill 事件各自补播（见 handleNet），不加消息字段。
    const arenaSfx = `pvp_${p.characterId}_${ab.id}`;
    if (audio.isSfxReady(arenaSfx)) audio.play(arenaSfx, { gap: 60, vol: 0.5 });
    if ((p.items || []).some((id) => id === 'trinity' || id === 'lichBane')) p.spellbladeT = 5;

    const reach = Number(aim.range) || 8;
    // 蓄力技（银凛 1 键）：按蓄力比例插值伤害与弹道长度（45→110 / 8→14m）。
    // AI 与探针没有「按住」过程，按 0.6 蓄力释放，避免电脑每次都满蓄力秒人。
    const chargeMax = Math.max(0, Number(ab.cast?.chargeMax) || 0);
    const charge = chargeMax > 0
      ? clampN(Number.isFinite(chargeK) ? chargeK : 0.6, 0, 1)
      : 0;
    // 三段斩：同一键连按出下一段（连段倍率叠在等级加成后的槽位伤害上）
    const combo = comboEarly;
    const comboCfg = comboCfgEarly;
    const stage = comboCfg
      ? ((p.slashChainT || 0) > 0
        ? Math.min(comboCfg.length, (p.slashStage || 0) + 1)
        : 1)
      : 0;
    const stageCfg = stage > 0 ? comboCfg[stage - 1] : null;
    const slotDmg = Number(slot.dmg) || 0;
    const dmgCap = Number(ab.hit?.dmgMax) || 0;
    const hitBase = Number(ab.hit?.dmg) || slotDmg || 1;
    let dmg = chargeMax > 0 && dmgCap > 0 && slotDmg > 0
      ? Math.round(slotDmg * (1 + (dmgCap / Math.max(1, hitBase) - 1) * charge))
      : slotDmg;
    if (stageCfg) dmg = Math.round(dmg * (Number(stageCfg.mul) || 1));
    // 法强：只加成魔法伤害技能（普攻不受影响），0.35 为统一法术系数
    if (dmg > 0 && ab.hit?.dmgType === 'magic' && (p.ap || 0) > 0) {
      dmg += Math.round(p.ap * (Number(ab.hit?.apRatio) || 0.35));
    }
    const len = chargeMax > 0
      ? reach + (Math.max(reach, Number(aim.rangeMax) || reach) - reach) * charge
      : reach;
    // 瞄准来源：指向技用锁定目标；直线/地面优先用鼠标落点（T3），AI 与探针自动回退
    let dir;
    let ax;
    let az;
    let shieldTarget = null;
    if (aim.mode === 'self') {
      // 自身类：forward=true 朝面朝方向（近战挥砍），否则朝背向（后跃）；
      // dash 缺省才是后跃的 5.5m，显式 dash:0 表示原地技能。
      const dist = Number.isFinite(Number(aim.dash)) ? Number(aim.dash) : 5.5;
      const ang = p.footHeading + (aim.forward ? 0 : Math.PI);
      dir = { x: Math.sin(ang), z: Math.cos(ang) };
      ax = p.footPos.x + dir.x * dist;
      az = p.footPos.z + dir.z * dist;
      // 原地近战：命中点前移一点，客机复现的爆点才不会压在角色脚下
      if (dist <= 0 && aim.forward) {
        const fwd = Math.min(1.4, (Number(aim.range) || 2.7) * 0.6);
        ax = p.footPos.x + dir.x * fwd;
        az = p.footPos.z + dir.z * fwd;
      }
      // 悬停单体大盾（守护之环）：目标 = 鼠标落点吸附的友方，没指到人给自己
      if (aim.pickAlly) {
        const cy = Number.isFinite(Number(this.camYaw)) ? this.camYaw : p.footHeading;
        const pickPoint = aimPoint || {
          x: p.footPos.x + Math.sin(cy) * reach,
          z: p.footPos.z + Math.cos(cy) * reach,
        };
        const picked = this.#pickAllyNear(p, pickPoint, aim.allyRadius, reach) || p;
        shieldTarget = picked.id;
        ax = picked.footPos.x;
        az = picked.footPos.z;
        dir = { x: ax - p.footPos.x, z: az - p.footPos.z };
        p.footHeading = Math.atan2(dir.x, dir.z);
      }
    } else if (aim.mode === 'target') {
      dir = this.#castDir(p, target);
      this.#face(p, target);
      ax = target.footPos.x;
      az = target.footPos.z;
    } else if (aim.mode === 'ground') {
      dir = this.#aimDirFromPoint(p, aimPoint);
      const dx = (aimPoint?.x ?? (p.footPos.x + dir.x * reach)) - p.footPos.x;
      const dz = (aimPoint?.z ?? (p.footPos.z + dir.z * reach)) - p.footPos.z;
      const d = Math.hypot(dx, dz) || 1;
      const k = Math.min(d, reach); // 超出射程夹到边缘，和 LoL 一致
      ax = p.footPos.x + (dx / d) * k;
      az = p.footPos.z + (dz / d) * k;
      p.footHeading = Math.atan2(dir.x, dir.z);
    } else {
      dir = this.#aimDirFromPoint(p, aimPoint, target);
      p.footHeading = Math.atan2(dir.x, dir.z);
      // 蓄力箭按蓄满/当前蓄力长度取终点（不再是固定 range）
      ax = p.footPos.x + dir.x * len;
      az = p.footPos.z + dir.z * len;
    }
    const windup = Math.max(0.05, Number(ab.cast?.windup) || 0.2);
    const recover = Math.max(0, Number(ab.cast?.recover) || 0);
    // 治疗 / 护盾随技能等级成长（与伤害同一套 SKILL_RANK_DMG 系数）
    const rankMul = (slot.rank || 0) > 0 ? 1 + G.SKILL_RANK_DMG * ((slot.rank || 1) - 1) : 1;
    p.arenaCast = {
      ab, slot, t: 0, windup, recover, dir, ax, az, len, charge,
      // 治疗量 / 护盾量：在施法瞬间定死，命中帧直接结算（避免中途等级变化）
      heal: Math.round((Number(ab.hit?.heal) || 0) * rankMul
        + (ab.hit?.heal ? (Number(p.ap) || 0) * 0.2 : 0)),
      shield: Math.round((Number(ab.shield?.amount) || 0) * rankMul),
      shieldTime: Number(ab.shield?.time) || 0,
      shieldTarget,
      // 三段斩：当前段数 / 该段范围与扇形角 / 该段动作名
      stage,
      range: Number(stageCfg?.range) || reach,
      arc: Number(stageCfg?.arc) || 0,
      clip: stageCfg?.clip || null,
      // dmg 用槽位上的值：已经过 #applySkillRanks 的等级加成，命中帧结算时直接用
      dmg,
      target: aim.mode === 'target' ? target : null,
      released: false,
    };
    // 前摇锁移动：只锁 windup 段；不设 lockAction，后摇才能被移动/下一招取消
    p.castLockT = Math.max(p.castLockT, windup);
    // 三段斩连段状态：命中前一按就进入下一段窗口（第 3 段打完清空）
    if (stageCfg) {
      p.slashStage = stage;
      p.slashChainT = stage >= comboCfg.length ? 0 : (Number(combo.window) || 1.2);
      if (stage >= comboCfg.length) p.slashStage = 0;
    }
    const clipName = stageCfg?.clip || ab.clip?.windup || 'attack1';
    // M5 动作重定向：原始动作普遍 1.4~2.3s，按技能表 speed 压缩到 0.4~0.8s，
    // 与 0.12~0.35s 前摇 + 0.16~0.3s 后摇对齐，避免「命中早就结算了、角色还在挥」。
    const clipSpeed = Number(stageCfg?.speed) || Number(ab.clip?.speed) || 1;
    p.rig?.play?.(clipName, { once: true, fade: 0.08, speed: clipSpeed });
    // 起手聚气：前摇 0.3s 期间脚下就亮，别等命中帧才第一次看到特效
    // 蓄力技按蓄力比例放大起手（满蓄力最亮），让「这一箭有多重」提前可读
    if (ab.fx?.cast) {
      this.fx?.play?.(ab.fx.cast, p.footPos.x, 1.0, p.footPos.z,
        chargeMax > 0 ? 1.2 + charge * 0.8 : 1.6, ab.fx?.tint ?? null);
    }
    this.#sendSkill({
      from: p.id, kind: 'pvp', skillId: ab.id, clip: clipName,
      x: p.footPos.x, z: p.footPos.z,
      dirX: +dir.x.toFixed(3), dirZ: +dir.z.toFixed(3),
      ax: +ax.toFixed(2), az: +az.toFixed(2),
      stage: stage || undefined,
    });
    return true;
  }

  /** 施法状态机：前摇 → 命中帧 → 后摇（后摇只计时，不锁移动）。 */
  #tickArenaCast(p, dt) {
    const c = p.arenaCast;
    if (!c) return;
    if (!p.alive) { p.arenaCast = null; return; }
    c.t += dt;
    if (!c.released && c.t >= c.windup) {
      c.released = true;
      this.#releaseArena(p, c);
    }
    if (c.t >= c.windup + c.recover) p.arenaCast = null;
  }

  /** 命中帧：播收招动作、发一次 rel=1 给客机复现，然后按技能类型真正结算。 */
  #releaseArena(p, c) {
    const ab = c.ab || {};
    const hit = ab.hit || {};
    const clip = ab.clip?.release;
    if (clip && clip !== ab.clip?.windup) {
      p.rig?.play?.(clip, {
        once: true, fade: 0.08,
        speed: Number(ab.clip?.releaseSpeed) || Number(ab.clip?.speed) || 1,
      });
    }
    // 自身位移（后跃 / 突进）：先真正位移，再用实际落点发包 / 生成落地圈，避免两端落点不一致
    const selfMode = ab.aim?.mode === 'self';
    const selfDash = Number.isFinite(Number(ab.aim?.dash)) ? Number(ab.aim.dash) : 5.5;
    if (selfMode && selfDash > 0) {
      p.footPos.x += c.dir.x * selfDash;
      p.footPos.z += c.dir.z * selfDash;
      this.#clampArena(p);
      c.ax = p.footPos.x;
      c.az = p.footPos.z;
      // 起跳：给一个短浮空，读感是「向后跃开」而不是瞬移
      p.footVy = Math.max(p.footVy || 0, 4.4);
    }
    this.#sendSkill({
      from: p.id, kind: 'pvp', skillId: ab.id, clip: clip || c.clip || ab.clip?.windup || 'attack1',
      x: p.footPos.x, z: p.footPos.z, rel: 1,
      dirX: +c.dir.x.toFixed(3), dirZ: +c.dir.z.toFixed(3),
      ax: +c.ax.toFixed(2), az: +c.az.toFixed(2),
      len: Number.isFinite(c.len) ? +c.len.toFixed(2) : undefined,
      charge: Number.isFinite(c.charge) ? +c.charge.toFixed(2) : undefined,
      stage: c.stage || undefined,
    });
    // 剑心守御：只挂格挡窗口，伤害由 #applyDamage 在受击时按 guard 配置结算
    if (hit.resolve === 'guard') {
      const g = ab.guard || {};
      p.guardT = Math.max(0, Number(g.time) || 0.6);
      p.guardCfg = {
        reduction: Number(g.reduction) || 0.6,
        heal: Number(g.heal) || 0,
        stacks: Number(g.stacks) || 0,
      };
      this.#arenaImpact(ab, p.footPos.x, p.footPos.z, 1.3);
      return;
    }
    // 近战扇形（三段斩）：对前方 arc 度、range 米内全部敌方单位结算
    if (hit.resolve === 'melee') {
      const range = Number(c.range) || Number(ab.aim?.range) || 2.7;
      const arc = Number(c.arc) || 150;
      const cosHalf = Math.cos((arc * Math.PI) / 360);
      let hits = 0;
      for (const q of this.#arenaUnitsNear(p, p.footPos.x, p.footPos.z, range + 1.2)) {
        const qx = q.footPos.x - p.footPos.x;
        const qz = q.footPos.z - p.footPos.z;
        const d = Math.hypot(qx, qz);
        if (d > range) continue;
        if (d > 0.05) {
          const dot = (qx * c.dir.x + qz * c.dir.z) / d;
          if (dot < cosHalf) continue;
        }
        this.#arenaStrike(p, q, ab, { dmg: c.dmg });
        // 第三段范围击倒：英雄才会倒地（小兵只吃伤害），和倒地系统口径一致
        if (c.stage >= 3 && !q.isNpc && q.alive !== false) this.#applyKnockdown(q);
        hits += 1;
      }
      const fxX = p.footPos.x + c.dir.x * (range * 0.55);
      const fxZ = p.footPos.z + c.dir.z * (range * 0.55);
      this.#arenaImpact(ab, fxX, fxZ, c.stage >= 3 ? 2.0 : 1.3);
      // 手里没剑气的近战也要有「挥空」反馈：前端特效先亮，再看伤害数字
      if (hits === 0) this.fx?.play?.('charSlash3', fxX, 1.1, fxZ, 0.9, ab.fx?.tint ?? null);
      return;
    }
    // 踏风突刺：沿瞄准方向位移 6m，路径上的全部敌方单位结算（AoE 线段判定）
    if (ab.aim?.mode === 'direction' && Number(ab.aim?.dash) > 0) {
      const dist = Number(ab.aim.dash) || 6;
      const sx = p.footPos.x;
      const sz = p.footPos.z;
      const ex = sx + c.dir.x * dist;
      const ez = sz + c.dir.z * dist;
      const halfW = Math.max(0.6, Number(ab.aim?.width) || 2.4) * 0.5;
      for (const q of this.#arenaUnitsNear(p, (sx + ex) / 2, (sz + ez) / 2, dist * 0.5 + halfW + 2)) {
        if (!this.#segCircle(sx, sz, ex, ez, q.footPos.x, q.footPos.z, halfW + 0.7)) continue;
        this.#arenaStrike(p, q, ab, { dmg: c.dmg });
      }
      p.footPos.x = ex;
      p.footPos.z = ez;
      this.#clampArena(p);
      this.#arenaImpact(ab, ex, ez, 1.8);
      return;
    }
    if (selfMode) {
      this.#arenaImpact(ab, c.ax, c.az, 1.8);
      // 纯护盾技（守护之环）：pickAlly = 悬停单体大盾；否则自身周围全体友方上盾
      if (hit.resolve === 'shield') {
        if (ab.aim?.pickAlly) {
          const q = this.players.get(c.shieldTarget) || p;
          // 大盾：320 / 4s，球罩半径 2.0 把角色和法杖一起包住
          this.#grantArenaShield(p, q, c.shield, c.shieldTime, 2.0);
          this.fx?.play?.('charHalo2', q.footPos.x, 1.1, q.footPos.z, 2.0, 0x9dffd0);
          this.fx?.play?.('charCure5', q.footPos.x, 1.2, q.footPos.z, 2.2, 0x6ff0b8);
        } else {
          const radius = Number(ab.aim?.radius) || 6;
          for (const q of this.#arenaAlliesNear(p, p.footPos.x, p.footPos.z, radius)) {
            this.#grantArenaShield(p, q, c.shield, c.shieldTime, 1.7);
          }
          this.fx?.play?.('charCure5', p.footPos.x, 1.1, p.footPos.z, 1.8, 0x6ff0b8);
        }
        return;
      }
      // 自身圆形 AoE（剑意风暴 / 翠光环）：0.18s 读条的符文盘，圈内全部敌人结算
      if (hit.resolve === 'delay') {
        this.#spawnArenaZone(p, ab, { dir: c.dir, ax: c.ax, az: c.az, dmg: c.dmg, heal: c.heal });
      }
      return;
    }
    if (ab.aim?.mode === 'target') {
      const q = c.target;
      if (q && q.alive !== false && !this.#isStructure(q)) {
        // 指向性：目标脚下天光锁定柱 + 命中点爆发；不发射飞行物（可躲/不可躲一目了然）
        if (ab.fx?.lock) {
          this.fx?.play?.(ab.fx.lock, q.footPos.x, 1.0, q.footPos.z, 1.6, ab.fx?.tint ?? null);
        }
        this.#arenaImpact(ab, q.footPos.x, q.footPos.z, 1.9);
        this.#arenaStrike(p, q, ab, { dmg: c.dmg });
      }
      return;
    }
    if (hit.resolve === 'travel') {
      // 扇形散射：按相邻夹角各发一支（每支独立飞行、各自判定，可被小兵挡）
      const fan = ab.aim?.fan;
      const n = fan && fan.count > 1 ? Math.max(1, Math.min(5, Math.round(fan.count))) : 1;
      if (n > 1) {
        const baseA = Math.atan2(c.dir.x, c.dir.z);
        const spread = Number(fan.spread) || 0;
        for (let i = 0; i < n; i++) {
          const off = ((i - (n - 1) / 2) * spread * Math.PI) / 180;
          const a = baseA + off;
          this.#spawnArenaBolt(p, ab, { ...c, dir: { x: Math.sin(a), z: Math.cos(a) } });
        }
        return;
      }
      this.#spawnArenaBolt(p, ab, c);
      return;
    }
    if (hit.resolve === 'delay') { this.#spawnArenaZone(p, ab, c); return; }
    this.#arenaLine(p, ab, c);
  }

  /**
   * 元素主色/特效档位判定（D1）：优先读技能表 fx.element；缺省按角色职业归档：
   * 紫瞳=shadow 暗紫 / 银凛=frost 冰蓝 / 樱桃=blade 赤金 / 玲珑=holy 圣绿 / 磐盾=gold 金。
   */
  #characterElement(fromOrChar) {
    const id = typeof fromOrChar === 'string' ? fromOrChar : fromOrChar?.characterId;
    if (id === 'shushi01') return 'shadow';
    if (id === 'boy01') return 'frost';
    if (id === 'girl01') return 'blade';
    if (id === 'yaoshi01') return 'holy';
    if (id === 'tank01') return 'gold';
    return null;
  }

  /** 技能/攻击者 → 统一 FX 档案（兼容竞技场新表对象 fx / 旧表字符串 fx / 大招顶层字段）。 */
  #fxProfile(ab, from = null) {
    const fx = ab?.fx && typeof ab.fx === 'object' ? ab.fx : null;
    const element = fx?.element || ab?.element || this.#characterElement(from) || this.#characterElement(ab) || 'blade';
    const token = {
      shadow: { trail: 'shadowTail', residue: 'shadowMist', impact: 'fxDark2', shape: 'star', tint: 0xc9a2ff },
      frost: { trail: 'frostTrail', residue: 'frostMist', impact: 'fxIceShards', shape: 'shatter', tint: 0x9fe8ff },
      blade: { trail: 'bladeTail', residue: 'bladeEmbers', impact: 'charSlash12', shape: 'slash', tint: 0xffcf6b },
      holy: { trail: 'holyTrail', residue: 'holyBloom', impact: 'charCure3', shape: 'star', tint: 0x9dffd0 },
      gold: { trail: 'goldTail', residue: 'goldDust', impact: 'charMagicHeal', shape: 'slash', tint: 0xffd166 },
    }[element] || {};
    const tint = fx?.tint ?? ab?.tint ?? ab?.color ?? token.tint ?? 0xffd28a;
    return {
      element,
      tint,
      impact: (fx?.impact && typeof fx.impact === 'string' ? fx.impact : null)
        || (typeof ab?.fx === 'string' ? ab.fx : null) || token.impact,
      trail: fx?.trail || ab?.trail || token.trail,
      residue: fx?.residue || ab?.residue || token.residue,
      shape: token.shape || 'star',
    };
  }

  /** D2 命中形状：物理/剑系=斩击弧，冰系=冰碎，魔法/暗影/圣光=魔法星。 */
  #hitShapeFor(element, dmgType) {
    if (element === 'frost') return 'shatter';
    if (element === 'shadow' || element === 'holy') return 'star';
    if (element === 'blade' || element === 'gold') return 'slash';
    return dmgType === 'magic' ? 'star' : 'slash';
  }

  /** 命中点元素层 + 少量元素火星（D1/D2 共用；不参与判定）。 */
  #hitElementBurst(from, target, ab, dmgType = 'physical', scale = 1) {
    const prof = this.#fxProfile(ab, from);
    const x = target?.footPos?.x ?? target?.x;
    const z = target?.footPos?.z ?? target?.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const shape = this.#hitShapeFor(prof.element, dmgType);
    this.skillFx?.hitShape?.(shape, { x, y: 1.25, z, color: prof.tint, scale: 0.95 * scale });
    this.skillFx?.sparks?.({
      x, y: 1.25, z, color: prof.tint, count: shape === 'shatter' ? 6 : 4, up: 4.5, spread: 3.4,
    });
  }

  /** 帧率自适应预算（D2）：正常 8/0.1s + 140 火星；<45fps 自动回落到旧保守值 5/96。 */
  #fxBudget() {
    const low = (this._dtAvg || 1 / 60) > 1 / 45;
    return low
      ? { hitFxMax: 5, sparkTotalMax: 96, scale: 0.7 }
      : {
        hitFxMax: PVP_FX_BUDGET.hitFxMax,
        sparkTotalMax: PVP_FX_BUDGET.sparkTotalMax,
        scale: 1,
      };
  }

  /** 命中点爆发特效（D1）：每技能走自己的 fx.impact + 元素残留，不再统一通用爆点。 */
  #arenaImpact(ab, x, z, scale = 1.6) {
    const prof = this.#fxProfile(ab);
    if (prof.impact) this.fx?.play?.(prof.impact, x, 1.15, z, scale, prof.tint);
    this.skillFx?.residue?.(prof.residue, { x, z, scale, color: prof.tint });
  }

  /**
   * 竞技场伤害入口：组合加成 / 标记 / 控制统一在这里套用。
   * 远端真人只把「最终伤害 + 标记/控制指令」发给受击方权威端，避免两端各算一遍。
   */
  #arenaStrike(from, target, ab, opts = {}) {
    if (!target || target === from) return 0;
    const hit = ab.hit || {};
    const base = Math.max(0, Number(opts.dmg ?? hit.dmg) || 0);
    if (base <= 0) return 0;
    const npc = target.npc || (target.isNpc ? target : null);
    const combo = hit.combo || {};
    const mark = opts.noMark ? null : (hit.mark?.name || null);
    const markDur = Number(hit.mark?.duration) || 4;
    const cc = opts.noMark ? null : this.#comboCc(target, ab);
    const marked = !!combo.consumeMark && this.#hasMark(target, combo.consumeMark);
    let dmg = base;
    if (marked) dmg = base * (1 + (Number(combo.bonusVsMarked) || 0));
    // 樱桃的剑意：满 3 层这一击 ×1.4（消耗在 #swordGain 里）
    dmg *= this.#swordMultiplier(from);
    const real = this.#hit(from, target, dmg, {
      skill: ab.id,
      dmgType: hit.dmgType || 'physical',
      mark: npc ? null : mark,
      markDur,
      markSpread: npc ? 0 : Number(hit.markSpread?.radius) || 0,
      clearMark: npc ? null : (marked ? combo.consumeMark : null),
      cc: npc ? null : cc,
    });
    if (real > 0) this.#swordGain(from, real);
    // D1/D2：技能命中点的元素层（星/冰碎/斩击弧）+ 元素色飘字（不触发顿帧/音效，避免 AoE 重复抢拍）
    if (real > 0) {
      this.#hitElementBurst(from, target, ab, hit.dmgType || 'physical');
      const tx = target.footPos?.x ?? target.x;
      const tz = target.footPos?.z ?? target.z;
      if (Number.isFinite(tx) && Number.isFinite(tz)) {
        this.#spawnFeedbackText(real, PVP_FEEDBACK.skill.text, tx, 1.75, tz);
      }
    }
    if (real > 0 && !npc && this.#isAuth(target)) {
      // 吃了加成才消耗标记：目标无敌/未命中时标记保留
      if (marked) this.#clearMark(target, combo.consumeMark);
      if (mark) this.#applyMark(target, mark, markDur);
      if (cc) this.#applyArenaCc(target, cc);
      // 灵魂烙印：命中后向周围扩散标记（瑞兹 E）
      const spread = Number(hit.markSpread?.radius) || 0;
      if (mark && spread > 0) {
        for (const q of this.#arenaUnitsNear(from, target.footPos.x, target.footPos.z, spread)) {
          if (q !== target) this.#applyMark(q, mark, Number(hit.markSpread?.duration) || markDur);
        }
      }
    }
    // 命中带标记者：向周围炸开一段伤害（瑞兹 EQ），扩散伤害不再连锁
    if (marked && !opts.splashDone && combo.spreadRadius > 0 && combo.spreadDmgRatio > 0) {
      const r = Number(combo.spreadRadius) || 0;
      for (const q of this.#arenaUnitsNear(from, target.footPos.x, target.footPos.z, r)) {
        if (q === target) continue;
        this.#arenaStrike(from, q, ab, {
          dmg: base * Number(combo.spreadDmgRatio), splashDone: true, noMark: true,
        });
      }
    }
    return real;
  }

  /**
   * 组合控制：符文禁锢有标记定身、无标记只减速。
   * 标记不被消耗，所以 1→3→2 的连招依然成立。
   */
  #comboCc(target, ab) {
    const hit = ab.hit || {};
    if (hit.cc && (!hit.cc.requiresMark || this.#hasMark(target, hit.cc.requiresMark))) {
      return hit.cc;
    }
    return hit.fallbackCc || null;
  }

  /** 以 (x,z) 为圆心收集敌方玩家 + 小兵（技能 AoE 用；建筑不吃技能，不判正面扇形）。 */
  #arenaUnitsNear(from, x, z, range) {
    const out = [];
    for (const q of this.players.values()) {
      if (q === from || !q.alive || this.#isTeammate(from, q)) continue;
      if (Math.hypot(q.footPos.x - x, q.footPos.z - z) > range) continue;
      out.push(q);
    }
    if (this.lane && from?.team) {
      for (const n of this.lane.enemiesInRange(from.team, x, z, range, 360)) {
        if (!this.#isStructure(n)) out.push(n);
      }
    }
    return out;
  }

  /** 线段-圆命中：把技能宽度当胶囊半径（LOL 直线技能的常见判定）。 */
  #segCircle(ax, az, bx, bz, px, pz, r) {
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = 0;
    if (len2 > 1e-6) t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
    return Math.hypot(px - (ax + dx * t), pz - (az + dz * t)) <= r;
  }

  /** instant 直线：胶囊内单位依次结算，pierce=false 时只打第一个。 */
  #arenaLine(p, ab, c) {
    const aim = ab.aim || {};
    const len = Math.max(1, Number(aim.range) || 9);
    const halfW = Math.max(0.3, (Number(aim.width) || 1.6) * 0.5);
    const x0 = p.footPos.x;
    const z0 = p.footPos.z;
    const x1 = x0 + c.dir.x * len;
    const z1 = z0 + c.dir.z * len;
    for (const q of this.#arenaUnitsNear(p, x0, z0, len + 2)) {
      if (!this.#segCircle(x0, z0, x1, z1, q.footPos.x, q.footPos.z, halfW + 0.6)) continue;
      this.#arenaStrike(p, q, ab);
      if (!ab.hit?.pierce) break;
    }
    const fxName = ab.fx?.impact || ab.fx?.cast;
    if (fxName) this.fx?.play?.(fxName, x1, 1.2, z1, 1.8, ab.fx?.tint ?? null);
  }

  #projectileFx() {
    if (!this.skillProjectileFx) this.skillProjectileFx = new PvpProjectileFx(this.scene, this.fx);
    return this.skillProjectileFx;
  }

  /**
   * 飞行弹道（暗影过载 / 银凛箭矢）：视觉与判定同源 —— 逐帧拿弹体位置做圆判定，
   * 命中即结算；目标侧移躲开就是打空，不再自动追踪。
   * visualOnly = 客机复现，只飞不结算。
   */
  #spawnArenaBolt(p, ab, c, visualOnly = false) {
    const hit = ab.hit || {};
    const aim = ab.aim || {};
    const speed = Math.max(8, Number(hit.speed) || 24);
    // 蓄力箭的飞行长度由 c.len 决定（8→14m），其余技能退回 aim.range
    const len = Math.max(2, Number(c.len) || Number(aim.range) || 10);
    const r = Math.max(0.4, Number(hit.radius) || 0.9);
    const arrow = hit.visual === 'arrow';
    const snowball = hit.championOnly === true && ab.id === ARENA_SNOWBALL.id;
    const prof = this.#fxProfile(ab, p);
    const y = p.footY + 0.55 * HERO_SCALE;
    const from = { x: p.footPos.x, y, z: p.footPos.z };
    const to = { x: from.x + c.dir.x * len, y, z: from.z + c.dir.z * len };
    const bolt = {
      item: null, hitSet: new Set(), ab, visualOnly, radius: r, dmg: c.dmg,
      heal: Number(c.heal) || 0, fxHits: 0, done: false,
    };
    const keyOf = (q) => q.npc?.id || q.id || `${q.footPos.x.toFixed(1)}:${q.footPos.z.toFixed(1)}`;
    const isChampion = (q) => !!(q && (q.kind === 'champion' || q.isChampion
      || (!q.npc && !q.isNpc && this.players.get(q.id) === q)));
    let trailAcc = 0;
    bolt.item = this.#projectileFx().fire({
      from, to, color: snowball ? 0xbfeaff : (ab.color || 0x9b6bff),
      size: arrow ? 0.6 : snowball ? 0.62 : 0.7, arc: 0, speed,
      kind: arrow ? 'arrow' : snowball ? 'snowball' : '',
      onStep: (pos) => {
        if (!pos || bolt.done) return;
        // D1 弹道拖尾：沿飞行轨迹补元素粒子（本机与客机都播，纯视觉）
        trailAcc += this.__dt || 1 / 60;
        if (prof.trail && trailAcc >= 0.045) {
          trailAcc = 0;
          this.skillFx?.trail?.(prof.trail, { x: pos.x, y: pos.y, z: pos.z });
        }
        if (bolt.visualOnly) return;
        // 双向弹道（灵光弹）：同一帧内取最近的可命中单位，队友回血 / 敌人掉血
        let best = null;
        let bestD = Infinity;
        let bestAlly = false;
        const take = (q, ally) => {
          if (hit.championOnly && !ally && !isChampion(q)) return;
          const key = keyOf(q);
          if (bolt.hitSet.has(key)) return;
          const d = Math.hypot(q.footPos.x - pos.x, q.footPos.z - pos.z);
          if (d > r + 0.9) return;
          if (d < bestD) { best = q; bestD = d; bestAlly = ally; }
        };
        if (hit.healAllies && bolt.heal > 0) {
          for (const q of this.#arenaAlliesNear(p, pos.x, pos.z, r + 1.4)) {
            if (q !== p) take(q, true);
          }
        }
        for (const q of this.#arenaUnitsNear(p, pos.x, pos.z, r + 1.4)) take(q, false);
        if (!best) return;
        bolt.hitSet.add(keyOf(best));
        if (bestAlly) {
          this.#grantHeal(p, best, bolt.heal);
          if (bolt.fxHits < 3) {
            bolt.fxHits += 1;
            this.fx?.play?.('charCure1', pos.x, 1.1, pos.z, 1.0, 0x9dffd0);
          }
        } else {
          // 命中点爆发：贯穿多目标时最多连播 3 次，避免叠屏
          if (bolt.fxHits < 3) { bolt.fxHits += 1; this.#arenaImpact(ab, pos.x, pos.z, arrow ? 1.3 : 1.4); }
          const real = this.#arenaStrike(p, best, ab, { dmg: bolt.dmg });
          // E1 雪球：只记录攻击者侧命中（后续再按 F 冲脸）；目标端的标记由 arenaDmg mk 在其权威端挂上
          if (snowball && real > 0 && best?.id) {
            p.snowMark = {
              id: best.id, t: Number(hit.mark?.duration) || ARENA_SNOWBALL.markTime,
            };
          }
        }
        // 不贯穿（箭矢 / 散射 / 灵光弹 / 雪球）：命中即收束到命中点，不会穿人打后排
        if (!hit.pierce) {
          bolt.done = true;
          if (bolt.item) {
            bolt.item.to.x = pos.x;
            bolt.item.to.y = pos.y;
            bolt.item.to.z = pos.z;
            bolt.item.life = bolt.item.t + 0.06;
          }
        }
      },
    });
    if (bolt.item) this.arenaBolts.push(bolt);
  }

  /** 远程普攻视觉（客机复现）：从弓弦/杖头到目标点，纯表现不结算。 */
  #fireArrowVisual(p, to) {
    const style = this.#basicShotStyle(p);
    const from = this.#basicShotOrigin(p, style.kind);
    this.#projectileFx().fire({
      from: { x: from.x, y: from.y, z: from.z }, to,
      color: style.color, size: style.size, arc: 0, speed: 44, kind: style.kind,
    });
  }

  /** 客机远程普攻：按发送端前摇对齐离弦时刻（纯表现）。 */
  #tickPendingShots(dt) {
    if (!this.pendingShots.length) return;
    for (let i = this.pendingShots.length - 1; i >= 0; i--) {
      const s = this.pendingShots[i];
      s.t -= dt;
      if (s.t > 0) continue;
      this.pendingShots.splice(i, 1);
      if (!s.from?.alive) continue;
      this.#fireArrowVisual(s.from, { x: s.tx, y: R.GROUND_Y + 0.9 * HERO_SCALE, z: s.tz });
    }
  }

  /** 没跟上弹体生命周期就清掉，避免 arenaBolts 越积越多。 */
  #tickArenaBolts() {
    if (!this.arenaBolts.length) return;
    const live = this.skillProjectileFx?.items || [];
    for (let i = this.arenaBolts.length - 1; i >= 0; i--) {
      const b = this.arenaBolts[i];
      if (b.item && live.includes(b.item)) continue;
      this.arenaBolts.splice(i, 1);
    }
  }

  #makeZoneRing(x, z, r, color) {
    // 地面预警统一走 GroundIndicators 的符文盘 + 顺时针进度弧（禁用扁平圆环）
    const built = buildZoneIndicator(color);
    if (!built) return null;
    built.group.position.set(x, R.GROUND_Y + 0.05, z);
    built.group.scale.setScalar(r);
    built.group.visible = true;
    built.setProgress(0);
    this.scene.add(built.group);
    return built;
  }

  /** 地面延迟（厄运领域）：落点圈亮 0.6s，站圈里的才吃伤害，走出去就躲开。 */
  #spawnArenaZone(p, ab, c, visualOnly = false) {
    const hit = ab.hit || {};
    const radius = Math.max(1, Number(hit.radius) || Number(ab.aim?.radius) || 4);
    const delay = Math.max(0.1, Number(hit.delay) || 0.6);
    const ring = this.#makeZoneRing(c.ax, c.az, radius, ab.color || 0x9b6bff);
    this.arenaZones.push({
      t: 0, delay, x: c.ax, z: c.az, radius, from: visualOnly ? null : p, ab, ring,
      dmg: c.dmg, heal: Number(c.heal) || 0,
    });
  }

  #tickArenaZones(dt) {
    for (let i = this.arenaZones.length - 1; i >= 0; i--) {
      const z = this.arenaZones[i];
      z.t += dt;
      const k = Math.min(1, z.t / z.delay);
      if (z.ring) {
        // 进度弧走到满才结算：让「现在走还来得及 / 已经迟了」一眼可读
        z.ring.setProgress(k);
        z.ring.setOpacity(k);
        z.ring.disc.rotation.y += dt * 0.7;
        z.ring.rim.material.uniforms.uOpacity.value = 0.45 + k * 0.55;
        z.ring.group.scale.setScalar(z.radius * (1 + (1 - k) * 0.04));
      }
      if (z.t < z.delay) continue;
      this.arenaZones.splice(i, 1);
      if (z.ring) z.ring.dispose();
      const fxName = z.ab.fx?.impact || z.ab.fx?.cast;
      if (fxName) this.fx?.play?.(fxName, z.x, 1.2, z.z, 2.0, z.ab.fx?.tint ?? null);
      if (!z.from) continue;
      for (const q of this.#arenaUnitsNear(z.from, z.x, z.z, z.radius)) {
        this.#arenaStrike(z.from, q, z.ab, { dmg: z.dmg });
      }
      // 团队治疗型地面技（翠光环）：同一个圈内友方回血；远端队友由 arenaHeal 让本人结算
      if (z.heal > 0 && z.ab.hit?.healAllies) {
        this.#arenaHealArea(z.from, z.x, z.z, z.radius, z.heal);
      }
    }
  }

  #castUlt(p) {
    // 大招 6 级才解锁（不耗技能点，等级自动给）：未解锁不能放
    if ((p.ultRank || 0) < 1) {
      if (p.id === this.myId) this.onToast?.(`大招 ${G.ULT_RANKS[0]} 级解锁`);
      return;
    }
    if (this.#hardLocked(p) || (p.dodgeT || 0) > 0) return;
    this.#breakProtection(p);
    this.#interruptLocalAction(p);
    if (p.mana < G.ULT_MANA) {
      if (p.id === this.myId) this.onToast?.(`法力不足：大招需要 ${G.ULT_MANA}`);
      return;
    }
    p.mana -= G.ULT_MANA;
    p.combatT = 0;
    p.energy = 0;
    const ult = p.ult;
    this.#aim(p, this.#nearestAttackTarget(p, Math.max(20, Number(ult.range) || 10)));
    const castAt = Number(ult.castAt) || 0.9;
    const hitDelay = Number(ult.hitDelay) || castAt + 1.2;
    const duration = Number(ult.duration) || 4.2;
    // 落点型大招（万剑归宗）：以鼠标地面点为圆心，超射程夹边；普通大招以自身为圆心
    let ax = p.footPos.x;
    let az = p.footPos.z;
    if (ult.ground) {
      const g = this.#mouseGround();
      const dir = this.#aimDirFromPoint(p, g);
      p.footHeading = Math.atan2(dir.x, dir.z);
      const reach = Number(ult.range) || 12;
      if (g) {
        const dx = g.x - p.footPos.x;
        const dz = g.z - p.footPos.z;
        const d = Math.hypot(dx, dz) || 1;
        const k = Math.min(d, reach);
        ax = p.footPos.x + (dx / d) * k;
        az = p.footPos.z + (dz / d) * k;
      } else {
        ax = p.footPos.x + dir.x * reach * 0.6;
        az = p.footPos.z + dir.z * reach * 0.6;
      }
    }
    // 无敌时长可配（万剑归宗 0.8s；普通大招沿用 1.0s）。
    // 玲珑的万华回生把无敌绑在命中帧的护盾包围圈上，这里不能提前给无敌（否则读完条就没了）。
    const hasShieldBubble = Number(ult.selfShield) > 0;
    if (!hasShieldBubble) p.invuln = Math.max(p.invuln, Number(ult.invuln) || 1.0);
    const radius = Number(ult.radius) || Math.max(8, ult.range || 10);
    // 地面剑阵预警圈：和地面延迟技能同一套符文盘 + 进度弧，读满才落剑
    const ring = ult.ground ? this.#makeZoneRing(ax, az, radius, ult.color || 0x9fe8ff) : null;
    // 横幅 0s 就出（只在本机），动作/伤害按 BossMode 的节拍在 castAt / hitDelay 触发
    if (p.id === this.myId) {
      try {
        this.onHeroUltCutscene?.({
          characterId: p.characterId,
          name: ult.name || '终极技能',
          dur: 1.3,
          castAt,
          skillDur: castAt + duration,
        });
      } catch { /* UI 未接时静默 */ }
      // 大招技能音：和横幅同一帧（0s），本地自己听；远端各自按 arenaCast 事件补播。
      const ultSfx = ARENA_ULT_SFX[ult.id];
      if (ultSfx) audio.play(ultSfx, { gap: 0, vol: 0.62 });
      // A 版大招语音（2026-12-14 交付包 2/2）：和 PVE 同一句台词，只有自己听得到。
      // 错开 0.12s 起手，技能音的瞬态先落地。
      if (VOICE_CHARS.has(p.characterId)) {
        audio.play(`voice_${p.characterId}_ult`, { gap: 0, vol: 0.92, at: 0.12 });
      }
    }
    p.ultCast = {
      t: 0,
      castAt,
      hitAt: castAt + hitDelay,
      radius,
      ax,
      az,
      ring,
      // dmg 允许为 0（纯治疗型大招）：0 时命中帧只做治疗/护盾，不结算伤害
      dmg: Math.round((Number(ult.dmg) || 0) * R.ULT_SCALE * (1 + 0.25 * ((p.ultRank || 1) - 1))),
      heal: Math.round((Number(ult.heal) || 0) * (1 + 0.25 * ((p.ultRank || 1) - 1))
        + (ult.heal ? (Number(p.ap) || 0) * 0.15 : 0)),
      selfShield: Math.round((Number(ult.selfShield) || 0) * (1 + 0.25 * ((p.ultRank || 1) - 1))),
      shieldTime: Number(ult.shieldTime) || 0,
      ult,
      started: false,
      done: false,
    };
    // 整段大招锁移动（横幅 + 起手 + 终结），否则长动作会拖着角色滑步
    p.castLockT = Math.max(p.castLockT, castAt + duration);
    this.onToast?.(`${ult.name}！`);
    this.#sendSkill({
      from: p.id, kind: 'pvp', skillId: ult.id, clip: ult.clip,
      x: p.footPos.x, z: p.footPos.z, ult: true,
      ax: +ax.toFixed(2), az: +az.toFixed(2),
    });
  }

  /** 大招时间轴：castAt 起手播动作+持续光效，hitAt 结算爆发 */
  #tickUltCast(p, dt) {
    const u = p.ultCast;
    if (!u) return;
    if (!p.alive) {
      if (u.ring) { u.ring.dispose(); u.ring = null; }
      p.ultCast = null;
      return;
    }
    u.t += dt;
    // 落点剑阵：进度弧走到满才落剑（和地面延迟技能同一套读条口径）
    if (u.ring) {
      const k = Math.min(1, u.t / Math.max(0.2, u.hitAt));
      u.ring.setProgress(k);
      u.ring.setOpacity(0.4 + k * 0.6);
      u.ring.disc.rotation.y += dt * 1.2;
      u.ring.rim.material.uniforms.uOpacity.value = 0.45 + k * 0.55;
    }
    if (!u.started && u.t >= u.castAt) {
      u.started = true;
      p.rig?.play?.(u.ult.clip || 'attack3', {
        once: true,
        speed: Number(u.ult.clipSpeed) || 1,
      });
      p.lockAction = p.rig?.current || null;
      this.#startUltFx(p, u.ult);
    }
    if (!u.done && u.t >= u.hitAt) {
      u.done = true;
      p.ultCast = null;
      this.#hitUlt(p, u);
    }
  }

  #startUltFx(p, ult) {
    const loopKey = `arenaUltLoop_${p.id}`;
    if (ult.fxLoop) {
      try {
        this.fx?.playAttached?.(loopKey, ult.fxLoop,
          () => ({ x: p.footPos.x, y: p.footY + 0.18 * HERO_SCALE, z: p.footPos.z }),
          {
            life: Number(ult.loopLife) || 3.0, loop: true, loopEvery: 0.45, pool: 2,
            scale: Number(ult.loopScale) || 0.5, color: ult.loopColor || ult.color,
          });
      } catch { /* 素材缺失跳过 */ }
    }
    const beats = Array.isArray(ult.slashBeats) ? ult.slashBeats : [];
    const fx = Math.sin(p.footHeading);
    const fz = Math.cos(p.footHeading);
    // 落点型大招：剑全部落在剑阵中心附近；普通大招落在身前
    const baseX = Number.isFinite(p.ultCast?.ax) ? p.ultCast.ax : p.footPos.x + fx * 0.6 * HERO_SCALE;
    const baseZ = Number.isFinite(p.ultCast?.az) ? p.ultCast.az : p.footPos.z + fz * 0.6 * HERO_SCALE;
    p.ultFxQueue = beats.map((b, i) => ({
      t: Math.max(0, Number(b.at) || 0),
      fx: b.fx,
      color: b.color || ult.color,
      scale: b.scale,
      // 三剑按三角分布，让「万剑归宗」读起来是覆盖一片而不是同一点叠三次
      x: baseX + Math.sin((i / Math.max(1, beats.length)) * Math.PI * 2) * 1.1,
      y: p.footY + 0.7 * HERO_SCALE,
      z: baseZ + Math.cos((i / Math.max(1, beats.length)) * Math.PI * 2) * 1.1,
    }));
  }

  /** 大招中段的挥砍/流星等演出节拍（只在本机播，伤害已由 hitUlt 一次结算） */
  #tickUltFx(p, dt) {
    const q = p.ultFxQueue;
    if (!q?.length) return;
    for (let i = q.length - 1; i >= 0; i--) {
      const b = q[i];
      b.t -= dt;
      if (b.t > 0) continue;
      q.splice(i, 1);
      this.fx?.play?.(b.fx, b.x, b.y, b.z, b.scale || 0.9, b.color);
    }
  }

  #hitUlt(p, u) {
    if (!p.alive) return;
    let firstHit = null;
    let dealt = 0;
    const targets = [];
    // 落点型大招（万剑归宗）：以 u.ax/az 为圆心；普通大招仍以自身为圆心
    const cx = Number.isFinite(u.ax) ? u.ax : p.footPos.x;
    const cz = Number.isFinite(u.az) ? u.az : p.footPos.z;
    // 纯治疗型大招（万华回生）dmg = 0：不收集伤害目标，只走治疗/护盾分支
    if (u.dmg > 0) {
      for (const q of this.players.values()) {
        if (q === p || !q.alive || this.#isTeammate(p, q)) continue;
        if (Math.hypot(q.footPos.x - cx, q.footPos.z - cz) <= u.radius) targets.push(q);
      }
      // 大乱斗：大招同样能清兵/拆塔（兵营未破的水晶由 damageNpc 自己挡）。
      if (this.lane) {
        for (const n of this.lane.enemiesInRange(p.team, cx, cz, u.radius)) targets.push(n);
      }
      for (const q of targets) {
        const real = this.#hit(p, q, u.dmg, { skill: 'ult' });
        // 大招 AoE 的控制（万剑归宗：减速 40% 2s），对英雄生效
        if (!q.isNpc && q.alive !== false && u.ult?.cc && this.#isAuth(q)) {
          this.#applyArenaCc(q, u.ult.cc);
        }
        if (!firstHit) firstHit = q;
        if (p.id === this.myId) dealt += real || 0;
      }
    }
    // 全队治疗（万华回生）：命中帧圈内友方回血；远端队友由 arenaHeal 让本人结算
    if (u.heal > 0) {
      this.#arenaHealArea(p, cx, cz, u.radius, u.heal);
      this.fx?.play?.('charCure5', cx, 1.4, cz, 1.8, 0x6ff0b8);
    }
    // 自身护盾（无敌圈）：盾 + 无敌同帧生效，包围圈就是无敌的可视化。
    // 磐盾大招走金色紧凑护罩（shieldRadius / shieldColor），不再套满屏绿球。
    if (u.selfShield > 0) {
      this.#grantArenaShield(p, p, u.selfShield, u.shieldTime,
        Number(u.ult.shieldRadius) || 1.95, Number(u.ult.shieldColor) || 0);
      if (Number(u.ult.invuln) > 0) {
        p.invuln = Math.max(p.invuln, Number(u.ult.invuln));
      }
    }
    // 大招即便没打到人也要有终结演出：按配置给一个 finisher 级反馈（顿帧由 myAttack 决定）。
    // fxY：磐盾的守护符文阵贴地展开（0.25），不像默认 1.6 那样在角色胸口糊一团白光。
    this.fx?.play?.(u.ult.fx || 'charBlow15', cx,
      Number(u.ult.fxY) || 1.6, cz, u.ult.fxScale || 1.4, u.ult.color);
    // 守护领域（磐盾大招）：脚下铺一圈金色地面圈，把「7m 领域」的范围讲清楚。
    if (u.ult.field) {
      this.skillFx.field('holy', {
        x: cx, z: cz,
        radius: Number(u.ult.fieldRadius) || u.radius,
        duration: Number(u.ult.fieldTime) || 2,
        color: u.ult.color,
      });
    }
    this.#feedback(p, firstHit, dealt > 0 ? dealt : 0, 'ult',
      { x: cx, y: 1.6, z: cz },
      {
        characterId: p.characterId, dmgType: u.ult?.dmgType || 'magic',
        element: u.ult?.element || this.#characterElement(p), ult: true,
      });
    // 落点圈在命中帧收掉（和地面延迟技能同口径）
    if (u.ring) { u.ring.dispose(); u.ring = null; }
  }

  /** 环境伤害：双火箭炮中间的粒子灼烧区，每 interval 秒结算一次（受击方权威） */
  #updateHazards() {
    const hz = this.arena?.hazards;
    if (!hz?.length) return;
    for (const p of this.players.values()) {
      if (!p.alive || p.hazardCd > 0) continue;
      for (const h of hz) {
        const dx = p.footPos.x - h.x;
        const dz = p.footPos.z - h.z;
        if (Math.hypot(dx, dz) > (h.r || 2.4)) continue;
        p.hazardCd = h.interval || 0.6;
        const dmg = h.dmg || 50;
        if (this.#isAuth(p)) this.#applyDamage(p, dmg, null, { hazard: true });
        this.fx?.play?.('fxFireBurst', p.footPos.x, 1.0, p.footPos.z, 0.55);
        if (p.id === this.myId) this.onToast?.(`⚠ 双火箭炮灼烧 -${Math.round(dmg)}`);
        break;
      }
    }
  }

  #enemiesInRange(p, range, arcDeg) {
    const out = [];
    const fx = Math.sin(p.footHeading);
    const fz = Math.cos(p.footHeading);
    const half = Math.max(0.12, (arcDeg || 30) * Math.PI / 360);
    const full = (arcDeg || 0) >= 359;
    for (const q of this.players.values()) {
      if (q === p || !q.alive || this.#isTeammate(p, q)) continue;
      const dx = q.footPos.x - p.footPos.x;
      const dz = q.footPos.z - p.footPos.z;
      const d = Math.hypot(dx, dz);
      if (d > range || d < 1e-4) continue;
      if (!full) {
        const cos = (dx * fx + dz * fz) / d;
        if (Math.acos(THREE.MathUtils.clamp(cos, -1, 1)) > half) continue;
      }
      out.push(q);
    }
    out.sort((a, b) => Math.hypot(a.footPos.x - p.footPos.x, a.footPos.z - p.footPos.z)
      - Math.hypot(b.footPos.x - p.footPos.x, b.footPos.z - p.footPos.z));
    return out;
  }

  #nearestEnemy(p, maxDist = Infinity) {
    let best = null;
    let bd = maxDist;
    for (const q of this.players.values()) {
      if (q === p || !q.alive || q.noTarget > 0 || this.#isTeammate(p, q)) continue;
      // 草丛里的敌人不会被自动瞄准/AI 追踪；但 AoE 仍可凭预判命中（见 #enemiesInRange）
      if (this.#hiddenFrom(p, q)) continue;
      const d = Math.hypot(q.footPos.x - p.footPos.x, q.footPos.z - p.footPos.z);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  #topRival(me) {
    let best = null;
    for (const q of this.players.values()) {
      if (q === me) continue;
      if (!best || q.kills > best.kills) best = q;
    }
    return best;
  }

  // ---------------------------------------------------------------- 命中反馈（视觉层，不碰伤害权威）

  /**
   * 局部顿帧：只压攻击者自己的骨骼动画时钟，世界 dt 不动，对手/小兵照常。
   * 用 rig.mixer.timeScale 而不是 Game 的全局 hitStop —— 实时对战里把对手
   * 一起卡住既不公平也会拖慢计时。timeScale 只在 load 时置 1，这里临时压低，
   * #tickFreeze 到点恢复；一旦被新动作重置也能在 tick 里兜底还原。
   */
  #localFreeze(p, seconds) {
    const rig = p?.rig;
    if (!rig?.mixer || p.id !== this.myId) return; // 只冻结本机攻击者，远端由各自端表现
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    rig.mixer.timeScale = 0.08;
    this.freeze = Math.max(this.freeze || 0, seconds);
    this.freezeRig = rig;
  }

  /** 每帧递减局部顿帧，到点把攻击者的动画时钟恢复到常态（若击杀慢动作仍在，则回 0.35×）。 */
  #tickFreeze(dt) {
    if (!this.freeze || this.freeze <= 0) return;
    this.freeze = Math.max(0, this.freeze - dt);
    if (this.freeze <= 0 && this.freezeRig?.mixer) {
      const rig = this.freezeRig;
      rig.mixer.timeScale = (this.killSlowT > 0 && this.killSlowRig === rig) ? 0.35 : 1;
      this.freezeRig = null;
    }
  }

  /**
   * D3 击杀慢动作（纯视觉）：只压本机击杀者的 rig.mixer 0.35× 0.18s +
   * SkillFx 的更新 dt；不改世界 dt、不写 hitStop、不锁输入、镜头不跳。
   */
  #startKillSlow() {
    this.killSlowT = Math.max(this.killSlowT || 0, 0.18);
    const rig = this.#local()?.rig;
    if (rig?.mixer) {
      const cur = rig.mixer.timeScale > 0 ? rig.mixer.timeScale : 1;
      rig.mixer.timeScale = Math.min(cur, 0.35);
      this.killSlowRig = rig;
    }
  }

  #tickKillSlow(dt) {
    if (!this.killSlowT || this.killSlowT <= 0) return;
    this.killSlowT = Math.max(0, this.killSlowT - dt);
    if (this.killSlowT <= 0 && this.killSlowRig?.mixer) {
      const rig = this.killSlowRig;
      rig.mixer.timeScale = (this.freeze > 0 && this.freezeRig === rig) ? 0.08 : 1;
      this.killSlowRig = null;
    }
  }

  /**
   * 统一的三级命中反馈。只作用于「打中人的一方」：本机攻击者的局部顿帧 +
   * 全场可见的震屏/飘字；受击方不锁动作、不顿帧（用户 2026-12-10 口径）。
   * @param {object} from 攻击者
   * @param {number} dmg 实际伤害
   * @param {string} kind basic / skill / ult / kill
   * @param {object} hitAt 命中世界坐标 {x,y,z}
   */
  #feedback(from, target, dmg, kind, hitAt, ctx = {}) {
    const tierName = pvpFeedbackTier(kind);
    const cfg = PVP_FEEDBACK[tierName];
    if (!cfg) return;
    const myAttack = from && from.id === this.myId;
    // 顿帧/音效只给本机攻击者：远端出手由它对端自己表现，避免全场重复顿/响。
    if (myAttack) {
      this.#localFreeze(from, cfg.freeze);
      if (cfg.sfx) audio.play(cfg.sfx, { gap: cfg.sfxGap || 100, vol: 0.42 });
      // 命中帧后开取消窗口：命中那一下起就能接下一招/闪避，跳过剩余收招。
      this.#openCancelWindow(cfg.freeze);
    }
    // 震屏：只有本机参与（自己打到人 / 自己被打）才抖自己的镜头
    if (myAttack || (target && target.id === this.myId)) {
      // 缩放只在 applyCameraShake 消费点做一次，这里存原始幅度
      this.shake = Math.max(this.shake || 0, cfg.shake);
    }
    const at = hitAt || (target?.footPos
      ? { x: target.footPos.x, y: 1.5, z: target.footPos.z }
      : { x: from?.footPos?.x || 0, y: 1.5, z: from?.footPos?.z || 0 });
    this.#spawnFeedbackText(dmg, cfg.text, at.x, at.y + 0.5, at.z);
    const element = ctx.element || this.#characterElement(ctx.characterId || from) || 'blade';
    this.#spawnFeedbackFx(cfg, at.x, at.y, at.z, myAttack, {
      ...ctx, element, characterId: ctx.characterId || from?.characterId,
    });
  }

  /** 伤害飘字：投影命中点到屏幕，交给唯一的 DamageNumbers 实现。 */
  #spawnFeedbackText(amount, textCfg, x, y, z) {
    if (!this.camera || typeof document === 'undefined' || !Number.isFinite(amount)) return;
    if (Math.round(amount) < 1) return;
    _fbV.set(x, y, z).project(this.camera);
    if (_fbV.z > 1) return;
    const px = (_fbV.x * 0.5 + 0.5) * window.innerWidth;
    const py = (-_fbV.y * 0.5 + 0.5) * window.innerHeight;
    if (!this.dmgFx) this.dmgFx = new DamageNumbers();
    this.dmgFx.spawn({
      value: amount, crit: !!textCfg.crit, x: px, y: py, scale: textCfg.scale || 1,
    });
  }

  /**
   * 命中特效分工（D1/D2）：不再统一播 fxPartsHit1/fxMagic2Holy —— 按攻击者元素取
   * 签名爆点（暗影/冰碎/赤金/圣绿/金），并叠受击点形状 + 元素色火星和残留。
   * 预算按帧率自适应；帧率正常时 8/0.1s、140 火星。
   */
  #spawnFeedbackFx(cfg, x, y, z, myAttack, ctx = {}) {
    const budget = this.#fxBudget();
    const element = ctx.element || this.#characterElement(ctx.characterId) || 'blade';
    const prof = this.#fxProfile(null, { characterId: ctx.characterId });
    const tint = ctx.tint ?? prof.tint;
    const dmgType = ctx.dmgType || 'physical';
    const tierName = cfg === PVP_FEEDBACK.finisher ? 'finisher'
      : cfg === PVP_FEEDBACK.skill ? 'skill' : 'basic';
    const impactByElement = {
      shadow: 'fxDark2', frost: 'fxIceShards', blade: 'charSlash12',
      holy: 'charCure3', gold: 'charMagicHeal',
    };
    const fxName = ctx.ult && ctx.characterId === 'tank01' ? 'charGuardRune' : impactByElement[element];
    // effekseer 爆点：滑动窗口计数，超预算就不叠新的（群战避免糊成一片）
    const t = this.clock || 0;
    this.hitFxTimes = this.hitFxTimes || [];
    while (this.hitFxTimes.length && this.hitFxTimes[0] < t - PVP_FX_BUDGET.hitFxWindow) {
      this.hitFxTimes.shift();
    }
    // 只有本机攻击者放主体命中爆点；远端的由 arenaSkill 消息里那一下，避免双份
    if (myAttack && this.hitFxTimes.length < budget.hitFxMax) {
      this.hitFxTimes.push(t);
      this.fx?.play?.(fxName, x, y, z,
        tierName === 'finisher' ? 0.9 : tierName === 'skill' ? 0.65 : 0.55, tint);
    }
    // three.js 火星 + 元素形状层：每个攻击者有最小间隔，且全场总量封顶
    this._sparkTimes = this._sparkTimes || new Map();
    const last = this._sparkTimes.get(this.myId) || -1;
    if (!myAttack || t - last < PVP_FX_BUDGET.sparkMinGap) return;
    this._sparkTimes.set(this.myId, t);
    const live = this.skillFx?.particles?.length || 0;
    if (live > budget.sparkTotalMax) return;
    const shapeScale = (tierName === 'finisher' ? 1.2 : tierName === 'skill' ? 1 : 0.82) * budget.scale;
    this.skillFx?.hitShape?.(this.#hitShapeFor(element, dmgType), {
      x, y, z, color: tint, scale: shapeScale,
    });
    this.skillFx?.residue?.(prof.residue, { x, z, scale: 0.75, color: tint });
    if (cfg.sparks) {
      this.skillFx?.sparks?.({
        x, y, z, color: tint ?? cfg.sparkColor,
        count: Math.max(3, Math.round(cfg.sparks * budget.scale)),
        up: cfg.sparkUp || 6, spread: 4,
      });
    }
    if (cfg.ring) {
      this.skillFx?.ringBurst?.('ice', {
        x, z, radius: cfg.ringRadius || 2.4, count: 14, up: 5, ring: true, color: cfg.ringColor ?? tint,
      });
    }
  }

  /** 命中后可取消：收招段提前放行，允许立刻接下一招/闪避。 */
  #openCancelWindow(freezeSec) {
    // 窗口 = 命中顿帧结束后的短暂时间；#canCancel 用它跳过 castLock 与 onceAction 锁。
    this.cancelUntil = Math.max(this.cancelUntil || 0, this.clock + (freezeSec || 0.06) + 0.22);
  }

  // ---------------------------------------------------------------- 伤害 / 死亡

  #hit(from, target, dmg, meta) {
    if (!target || dmg <= 0) return 0;
    if (from?.id) from.combatT = 0;
    // NPC 目标可能是 lane.enemiesInRange() 的包装对象；以实体存活为准，
    // 不能只看 wrapper.alive —— 旧包装缺字段时会把整条玩家→NPC 伤害链静默吞掉。
    const npcTarget = target.npc || (target.isNpc ? target : null);
    if (npcTarget ? !npcTarget.alive : !target.alive) return 0;
    if (this.#isTeammate(from, target)) return 0;
    // 大乱斗：小兵/塔/水晶由兵线系统结算
    if (npcTarget) {
      this.lane?.damageNpc(npcTarget, dmg, from);
      return Math.max(1, Math.round(dmg)); // 攻击方本地按请求值给反馈
    }
    if (this.#isAuth(target)) {
      const real = this.#applyDamage(target, dmg, from, meta);
      // LOL Call for Help：普攻/技能命中敌方英雄 → 附近敌方小兵 + 塔转火攻击者
      if (real > 0 && !meta?.npc && !meta?.hazard && from?.id && target.team) {
        this.lane?.onChampionHit(from.id, from.team, target);
      }
      return real;
    }
    if (this.net) {
      this.net.send({
        t: 'arenaDmg', to: target.id, dmg: Math.round(dmg), from: from.id,
        x: from.footPos.x, z: from.footPos.z,
        sk: meta?.skill || meta?.skillId || undefined,
        dt: meta?.dmgType || undefined,
        // 竞技场新口径：标记 / 清标记 / 控制由受击方权威端应用（攻击方只发指令）
        mk: meta?.mark || undefined,
        md: meta?.markDur || undefined,
        msr: meta?.markSpread || undefined,
        cm: meta?.clearMark || undefined,
        cc: meta?.cc?.type || undefined,
        cd: meta?.cc?.duration || undefined,
        ca: meta?.cc?.amount || undefined,
      });
      // 受击方权威：本地拿不到最终结算值，按请求值给攻击方一个反馈估算。
      return Math.max(1, Math.round(dmg));
    }
    return 0;
  }

  /**
   * 倒地与受身：重击让目标倒地，倒地期间不能移动/出手；
   * 倒地后 0.35s 内按 Shift 由 #updateLocal 受身。
   * 控制递减：6 秒内连续倒地时长依次 ×1 / ×0.5 / ×0.25。
   */
  #applyKnockdown(p) {
    if (!p || p.isNpc || !p.alive) return;
    if ((p.ccImmuneT || 0) > 0 || (p.knockT || 0) > 0) return;
    const chain = Math.min(2, p.ccChain || 0);
    const dur = KNOCK_TIME * KNOCK_CC_SCALE[chain];
    p.knockT = dur;
    p.knockDur = dur;
    p.ccChain = Math.min(2, chain + 1);
    p.ccChainT = KNOCK_CC_DECAY;
    p.castLockT = Math.max(p.castLockT || 0, dur);
    if (p.footVel) { p.footVel.x = 0; p.footVel.z = 0; }
    p.rig?.play?.('hit', { once: true, fade: 0.06 });
  }

  #applyDamage(target, dmg, from, meta) {
    if (!target.alive || target.invuln > 0) return 0;
    if (from && (from === target || this.#isTeammate(from, target))) return 0;
    // 无尽：对生命低于 30% 的英雄增伤（NPC 不吃斩杀）。
    let raw = dmg;
    const items = from?.items || [];
    if (items.includes('infinity') && !target.isNpc
      && target.hp / Math.max(1, target.maxHp) < 0.3) raw *= 1.2;
    // 护甲 / 魔抗（2026-12-13 M6）：只对英雄生效，采用 100/(100+防御) 的减伤曲线。
    // 基础值 0，只有买防装才有收益，不改动已验收的裸装口径。
    if (!target.isNpc && raw > 0 && !meta?.trueDmg) {
      const type = meta?.dmgType || 'physical';
      if (type === 'magic') raw *= 100 / (100 + Math.max(0, Number(target.mr) || 0));
      else raw *= 100 / (100 + Math.max(0, Number(target.armor) || 0));
    }
    // 重伤（荆棘之甲 / 莫雷洛秘典）：攻击者带重伤时，目标 3 秒内受到的治疗 -40%
    if (from?.grievous && !target.isNpc) target.grievousT = Math.max(target.grievousT || 0, 3);
    // 剑心守御（樱桃）：格挡窗口内减伤 60%，并把「挡下」的收益（回血 + 2 层剑意）立即结算
    if (!target.isNpc && from && (target.guardT || 0) > 0) {
      const g = target.guardCfg || {};
      raw *= Math.max(0, 1 - (Number(g.reduction) || 0.6));
      target.guardT = 0;
      target.guardCfg = null;
      target.hp = Math.min(target.maxHp, target.hp + (Number(g.heal) || 0));
      if (target.characterId === 'girl01') {
        target.swordStacks = Math.min(3, (target.swordStacks || 0) + (Number(g.stacks) || 2));
        target.swordT = 4;
      }
      // 挡下反馈：目标脚下亮一圈白青护罩（复用女猎手的圣光素材，不引入五芒星）
      this.fx?.play?.('fxMagic2Holy', target.footPos.x, 1.1, target.footPos.z, 1.0, 0x9fe8ff);
      if (target.id === this.myId) this.onToast?.('格挡成功 · 剑意 +2');
    }
    // 护盾（玲珑）：先扣盾、盾破后剩余伤害才进血量；全吸收时这一击不触发倒地/反馈
    if (!target.isNpc && (target.arenaShield || 0) > 0 && raw > 0) {
      const absorb = Math.min(target.arenaShield, raw);
      target.arenaShield -= absorb;
      raw -= absorb;
      target._shieldFx?.pulse(Math.min(1.4, absorb / 80));
      if (target.arenaShield <= 0) this.#clearArenaShield(target);
      if (raw <= 0) {
        target.combatT = 0;
        return 0;
      }
    }
    const real = Math.max(1, Math.round(raw));
    target.hp = Math.max(0, target.hp - real);
    target.taken += real;
    target.combatT = 0;
    // 2026-12-15 A5 受击反馈（纯表现层，不锁输入/不播 hit 动作/不改脚点）：
    // 材质闪白 0.09s + 上半身后仰抖动 + 0.1m 视觉小退步（CharacterRig#flinch）。
    if (real > 0 && target.hp > 0) {
      target.rig?.flinch?.(Math.min(1.4, 0.45 + real / Math.max(80, target.maxHp * 0.06)));
    }
    // 单次重击（≥18% 最大生命）触发倒地；由受击方本端判定，其他端靠 arenaHp 的 kn 同步
    if (!target.isNpc && real >= target.maxHp * KNOCK_DMG_RATIO) this.#applyKnockdown(target);
    if (from) {
      from.combatT = 0;
      from.damage += real;
      from.energy = Math.min(R.ENERGY_MAX, from.energy + real * R.ENERGY_PER_DMG);
      target.lastHitters.set(from.id, 6);
      // 冰锤：命中英雄挂 25% 减速 2s。
      if (items.includes('iceHammer') && !target.isNpc) {
        target.slowT = 2;
        target.slowPct = 0.25;
      }
      // 死舞：对英雄造成伤害的 15% 在 3s 内回血。
      if (items.includes('deathDance') && !target.isNpc) {
        from.danceDebt = from.danceDebt || [];
        from.danceDebt.push({ amt: real * 0.15, t: 3 });
      }
    }
    // 2026-12-10 取消受击状态：受击不再播 hit 动作、不锁移动/攻击、不加 hitStop。
    // 角色受击时保持当前走/跑/攻击骨骼动作，操作手感不被打断（用户明确要求）。
    if (target.hp <= 0) {
      this.#kill(target, from, real, meta);
    } else {
      this.#syncHp(target, null, false, from ? { id: from.id, damage: real, skillId: meta?.skillId || meta?.skill || '' } : null);
    }
    if (real > 0 && from?.id === this.myId) this.#recordPvpHit(real, meta?.skillId || meta?.skill);
    return real;
  }

  #kill(victim, killer, finalDamage = 0, hitMeta = null) {
    victim.alive = false;
    if (victim.id === this.myId) this.moveGoal = null;
    victim.hp = 0;
    victim.deaths += 1;
    // 大乱斗复活时间递增：首次 6s，每死一次 +2s，上限 22s
    victim.respawn = Math.min(22, 6 + (victim.deaths - 1) * 2);
    victim.footVy = 0;
    if (victim.footVel) { victim.footVel.x = 0; victim.footVel.z = 0; }
    victim.castLockT = 0;
    victim.arenaCast = null;
    victim.arenaAim = null;
    victim.basicShot = null;
    victim.basicFreeMove = false;
    // E1：死亡清雪球标记/冲脸位移，避免复活后还残留冲刺状态
    victim.snowMark = null;
    victim.snowDash = null;
    victim.snowDashT = 0;
    victim._snowHeld = false;
    victim.marks = Object.create(null);
    this.#clearArenaShield(victim);
    victim.knockT = 0;
    victim.ccChain = 0;
    victim.ccChainT = 0;
    victim.ccImmuneT = 0;
    victim.energy = Math.round(victim.energy * R.ENERGY_KEEP_ON_DEATH);
    victim.rig?.play?.('death', { once: true, hold: true });
    if (killer && killer !== victim) {
      killer.kills += 1;
      // 成长/赏金只在房主或单人权威端结算；联机客机的远端击杀由 arenaHp 在房主补算。
      if (this.solo || this.isHost) this.#rewardKill(victim, killer);
      // 击杀瞬间：finisher 级反馈。只本机参与（自己击杀 / 自己被杀）才抖镜头。
      const cfg = PVP_FEEDBACK.finisher;
      if (killer.id === this.myId || victim.id === this.myId) {
        this.shake = Math.max(this.shake || 0, cfg.shake * 1.1);
        audio.play('synergy', { gap: 200, vol: 0.5 });
      }
      if (killer.id === this.myId) this.#startKillSlow();
      this.#spawnFeedbackFx(cfg, victim.footPos.x, 1.4, victim.footPos.z, killer.id === this.myId, {
        characterId: killer?.characterId, dmgType: 'physical',
        element: this.#characterElement(killer), finisher: true,
      });
    }
    this.killFeed.unshift({ killer: killer?.name, victim: victim.name, t: 4 });
    if (this.killFeed.length > 6) this.killFeed.length = 6;
    if (victim.id === this.myId) {
      this.deathHit = { source: killer?.name || '对手', dmg: 0 };
      this.onToast?.(`💀 你被 ${killer?.name || '对手'} 击败`);
    } else if (killer?.id === this.myId) {
      this.onToast?.(`⚔ 你击败了 ${victim.name}`);
    }
    this.#syncHp(victim, killer?.id || null, true,
      killer ? { id: killer.id, damage: finalDamage, skillId: hitMeta?.skillId || hitMeta?.skill || '' } : null);
  }

  #recordPvpHit(damage, skillId = '') {
    const feedback = this.pvpFeedback;
    feedback.hits = feedback.t > 0 ? feedback.hits + 1 : 1;
    feedback.damage = feedback.t > 0 ? feedback.damage + damage : damage;
    feedback.skillId = skillId || '';
    feedback.t = 1.12;
  }

  #syncHp(p, killedBy = null, force = false, hit = null) {
    if (!this.net || this.solo) return;
    if (!force && p._hpT > 0) return;
    p._hpT = force ? 0.15 : 0.12;
    this.net.send({
      t: 'arenaHp', id: p.id, hp: Math.round(p.hp), alive: p.alive,
      hb: hit?.id, hd: hit ? Math.round(hit.damage) : undefined, hs: hit?.skillId || undefined,
      d: p.deaths, k: killedBy ? (this.#player(killedBy)?.kills || 0) : undefined,
      rp: Math.round(p.respawn * 10) / 10,
      killedBy: killedBy || undefined,
      x: +p.footPos.x.toFixed(2), z: +p.footPos.z.toFixed(2), h: +p.footHeading.toFixed(3),
      // P0 成长：全部塞进现有 arenaHp，双白名单零改动。
      lv: p.level, xp: Math.round(p.exp), mhp: p.maxHp,
      gp: p.gold, mp: Math.round(p.mana), mmp: p.maxMana, sp: p.skillPoints,
      sk: p.skills.map((s) => s.rank), it: (p.items || []).slice(),
      ks: p.killStreak || 0, ds: p.deathStreak || 0,
      // 倒地剩余时间：其他端据此播放受击硬直（受身由各自端本地处理）
      kn: +(+p.knockT || 0).toFixed(2),
      // 标记剩余秒数：攻击方据此判断连招（远端受击方权威端维护）
      mk: +(+(p.marks?.soul || 0)).toFixed(2),
      as: [...(p.lastHitters?.keys() || [])].slice(0, 8),
    });
  }

  #respawn(p) {
    p.alive = true;
    p.hp = p.maxHp;
    p.respawn = 0;
    p.invuln = R.SPAWN_INVULN;
    p.spawnProtect = true;
    p.noTarget = R.SPAWN_NO_TARGET;
    p.footVy = 0;
    p.footY = R.GROUND_Y;
    if (p.footVel) { p.footVel.x = 0; p.footVel.z = 0; }
    p.energy = Math.round(p.energy * R.ENERGY_KEEP_ON_DEATH);
    // 复活满状态（泉水不回血，但死亡复活本身恢复）；装备/等级/金币保留。
    p.mana = p.maxMana;
    p.combatT = G.OUT_OF_COMBAT_SEC;
    p.slowT = 0;
    p.slowPct = 0;
    p.spellbladeT = 0;
    p.danceDebt = [];
    // 死亡时未走完的大招时间轴 / 持续光效一并清掉
    p.ultCast = null;
    p.ultFxQueue = null;
    p.castLockT = 0;
    p.arenaCast = null;
    p.arenaAim = null;
    p.marks = Object.create(null);
    p.snowMark = null;
    p.snowDash = null;
    p.snowDashT = 0;
    p._snowHeld = false;
    p._snowTrailAcc = 0;
    p.lockAction = null;
    p.hazardCd = 0;
    p.knockT = 0;
    p.knockDur = 0;
    p.ccChain = 0;
    p.ccChainT = 0;
    p.ccImmuneT = 0;
    try { this.fx?.stopAttached?.(`arenaUltLoop_${p.id}`); } catch { /* 无光效时忽略 */ }
    const sp = this.#pickSpawn(p);
    p.footPos.set(sp.x, R.GROUND_Y, sp.z);
    p.footHeading = sp.heading;
    if (p.boat) p.boat.resetTo(sp.x, sp.z, sp.heading);
    p.rig?.show?.();
    p.rig?.follow?.(sp.x, R.GROUND_Y, sp.z, sp.heading);
    p.rig?.play?.('standStill', { fade: 0.1 });
    if (p.id === this.myId) {
      this.deathHit = null;
      this.lockId = null;
      // 复活时镜头跟着出生朝向重置，和 cameraRig.snapTo 的口径一致
      this.camYaw = sp.heading;
      this.onRespawn?.();
      this.onToast?.('重返战场 · 1.5s 无敌');
    }
    this.#syncHp(p, null, true);
  }

  /**
   * 初始出生点：大乱斗按队伍分半场，蓝方取 -z 三个点、红方取 +z 三个点，
   * 同队内按 index 排开，两队严格轴对称（x 相反、z 相反、朝向相反）。
   */
  #initialSpawn(entry, index, max) {
    const all = this.arena?.def?.spawns || this.arena?.spawns || [];
    // 注意：本方法在构造期、lane 创建之前调用，不能依赖 this.lane。
    if (!all.length) {
      return this.arena?.spawnTransform?.(index, max) || { x: 0, z: 0, heading: 0 };
    }
    const team = this.teamOf.get(entry.id) === 'red' ? 'red' : 'blue';
    const half = Math.ceil(all.length / 2);
    const side = all.filter((sp) => (team === 'blue' ? sp.z < 0 : sp.z > 0));
    const pool = side.length ? side : (team === 'blue' ? all.slice(0, half) : all.slice(half));
    // 同队内按出现顺序取点，超过点数就循环（最多 3v3）
    let slot = 0;
    for (let i = 0; i <= index; i++) {
      if (this.teamOf.get(this.order[i]?.id) === team) slot++;
    }
    const sp = pool[(slot - 1 + pool.length) % pool.length];
    // 红方同槽位取 x 镜像，与蓝方形成中心对称（-5,-33 ↔ +5,+33）。
    return team === 'red' ? { ...sp, x: -sp.x } : { ...sp };
  }

  #pickSpawn(p) {
    const all = this.arena?.def?.spawns || this.arena?.spawns || [{ x: 0, z: 30, heading: 0 }];
    // 大乱斗：只在己方半场出生（蓝 z<0 / 红 z>0），再挑离活人最远的点
    const list = this.lane
      ? all.filter((sp) => (p.team === 'blue' ? sp.z < 0 : sp.z > 0))
      : all;
    const pool = list.length ? list : all;
    let best = pool[0];
    let bestD = -1;
    for (const sp of pool) {
      let nearest = Infinity;
      for (const q of this.players.values()) {
        if (q === p || !q.alive) continue;
        nearest = Math.min(nearest, Math.hypot(q.footPos.x - sp.x, q.footPos.z - sp.z));
      }
      if (nearest > bestD) { bestD = nearest; best = sp; }
    }
    return best;
  }

  #checkMatchEnd() {
    // 大乱斗：胜负完全由兵线系统的水晶被摧毁回调触发（#onNexusDown），
    // 击杀数/时间都不再作为结束条件。保留空方法兼容调用点。
    void this.timeLeft;
  }

  #endMatch(winnerId, extra = {}) {
    if (this.endNotified) return;
    this.endNotified = true;
    this.matchWinner = winnerId;
    this.endReason = extra.reason || 'kills';
    this.endWinnerTeam = extra.winnerTeam || null;
    this.phase = 'matchEnd';
    // 结算后不再拦浏览器后退：玩家想离开/返回大厅就放行，避免守卫一直粘着。
    this._navGuardOn = false;
    const scores = [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, kills: p.kills, deaths: p.deaths, damage: Math.round(p.damage),
    }));
    this.#notifyEnd(winnerId, scores);
    this.net?.send({ t: 'arenaEnd', winnerId, scores, reason: this.endReason, winnerTeam: this.endWinnerTeam });
  }

  #notifyEnd(winnerId, scores) {
    const me = this.#local();
    const topRival = this.#topRival(me);
    const teamWin = this.endWinnerTeam ? (me?.team === this.endWinnerTeam) : (winnerId === this.myId);
    this.onMatchEnd?.({
      won: teamWin,
      myScore: me?.kills || 0,
      foeScore: topRival?.kills || 0,
      foeName: topRival?.name || '对手',
      rounds: R.KILLS_TO_WIN,
      kills: me?.kills || 0,
      deaths: me?.deaths || 0,
      damage: Math.round(me?.damage || 0),
      ranking: scores,
    });
  }

  // ---------------------------------------------------------------- 鼠标 / 锁定

  #wrapAngle(a) {
    let v = a;
    while (v > Math.PI) v -= Math.PI * 2;
    while (v < -Math.PI) v += Math.PI * 2;
    return v;
  }

  /**
   * 左键按住拖镜头；右键短按：点敌人锁定，点空地走过去。
   * 与 LOL 一致：镜头跟随鼠标转向，但只有拖左键才会转；右键不再误转镜头。
   */
  #bindPointer() {
    if (typeof document === 'undefined') return;
    // HUD 层有些子元素是 pointer-events:auto 的，鼠标要绑在 document 上，
    // 只跳过真正可交互的 UI（按钮/输入框/面板/技能格），其余区域都算战场。
    const isUi = (t) => !!(t && t.closest
      && t.closest('button, a, input, textarea, select, .panel, #lobby, #quality-btn, '
        + '#settings-panel, #minimap-wrap, #arena-shop, #arena-skills, #chat-root, '
        + '.as-skill, .sk-slot, .item-slot'));
    this._onCtx = (e) => {
      // 2026-12-11：竞技场内一律禁用浏览器原生右键菜单。旧逻辑只在非 UI 区域阻止，
      // 点在 HUD 覆盖层（技能栏/小地图/panel）时菜单会弹出，连点地板反复弹菜单，
      // 误点菜单里的「返回/关闭」就把页面退出去了。聊天输入框仍保留右键复制粘贴。
      const t = e.target;
      const editable = t && t.closest
        && t.closest('input, textarea, [contenteditable="true"], .chat-input');
      if (!editable) e.preventDefault();
    };
    this._onDown = (e) => {
      if ((e.button !== 0 && e.button !== 2) || isUi(e.target)) return;
      e.preventDefault();
      this.mouse = { x: e.clientX, y: e.clientY };
      this.pointer.down = true;
      this.pointer.button = e.button;
      this.pointer.moved = 0;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.shift = !!e.shiftKey || down(this.input?.keys, 'shift');
    };
    this._onMove = (e) => {
      // T3：无论是否按住鼠标都记录位置，技能指示器据此换算地面落点
      this.mouse = { x: e.clientX, y: e.clientY };
      if (!this.pointer.down) {
        if (e.target === this.canvas) this.#updateShopHover(e.clientX, e.clientY);
        else {
          if (this._shopHoverEl) this._shopHoverEl.style.display = 'none';
          if (this.canvas) this.canvas.style.cursor = '';
          this.arena?.setShopHover?.(null, false);
        }
        return;
      }
      const dx = e.clientX - this.pointer.x;
      const dy = e.clientY - this.pointer.y;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.moved += Math.abs(dx) + Math.abs(dy);
      // 只有左键拖动才转镜头；右键按下只记录位移，用于区分「点选」和「拖动」
      if (this.pointer.button === 0) this.camYaw = this.#wrapAngle(this.camYaw - dx * 0.0026);
    };
    this._onUp = (e) => {
      if (!this.pointer.down || e.button !== this.pointer.button) return;
      const button = this.pointer.button;
      this.pointer.down = false;
      this.pointer.button = -1;
      // 左键短按：点泉水商店 = 开商店（拖动超过 6px 仍是转镜头，不误触）
      if (button === 0) {
        if (this.pointer.moved < 6) {
          const team = this.#shopRaycast(e.clientX, e.clientY);
          if (team && team === this.#local()?.team) this.#tryOpenShop();
        }
        return;
      }
      if (button !== 2 || this.pointer.moved >= 6) return;
      // 右键短按：优先点敌人锁定；点空地则走过去。
      // Shift+右键固定为 attack move：即使落点投影靠近塔/小兵也不抢锁定（LOL 口径）。
      if (!this.pointer.shift && this.#pickTargetAt(e.clientX, e.clientY)) {
        this.#interruptLocalAction(this.#local()); // 点新目标 = 走A式打断旧动作
        this.moveGoal = null; // 点敌人锁定后由 #desiredDir 自动追到射程边缘
      } else {
        const p = this.#floorPointAt(e.clientX, e.clientY);
        this.#interruptLocalAction(this.#local()); // 点地板走 = 只取消普攻前摇，不打断正在施放的技能（LoL 口径）
        this.holdPos = false;
        this.#setLock(null, null);
        this.attackMoveTargetId = null;
        this.attackMoveGoal = this.pointer.shift && p ? { x: p.x, z: p.z } : null;
        this.moveGoal = this.attackMoveGoal ? null : (p ? { x: p.x, z: p.z } : null);
        if (this.attackMoveGoal) this.rangeRingT = R.RANGE_RING_SHOW;
        if (p) this.#showMoveMarker(p.x, p.z); // 绿色三箭头，指向落点
      }
    };
    this._onBlur = () => { this.pointer.down = false; this.pointer.button = -1; };
    // 滚轮缩放斜俯视镜头（A1，纯本地）：只在斜俯视下生效、不拦 UI 滚动
    this._onWheel = (e) => {
      if (!this.topDown) return;
      if (isUi(e.target)) return;
      e.preventDefault();
      const step = (e.deltaY > 0 ? -1 : 1) * TACTICAL_VIEW.zoomStep;
      this.viewZoom = clampN((this.viewZoom || 1) + step, TACTICAL_VIEW.zoomMin, TACTICAL_VIEW.zoomMax);
    };
    // 右键 auxclick / 画布拖拽：能挡的都挡掉（浏览器级鼠标手势只能靠 popstate 守卫兜底）
    this._onAux = (e) => { if (e.button === 2) e.preventDefault(); };
    this._onDragStart = (e) => { if (e.target === this.canvas) e.preventDefault(); };
    document.addEventListener('contextmenu', this._onCtx);
    document.addEventListener('mousedown', this._onDown);
    document.addEventListener('mousemove', this._onMove);
    document.addEventListener('mouseup', this._onUp);
    document.addEventListener('wheel', this._onWheel, { passive: false });
    document.addEventListener('auxclick', this._onAux);
    document.addEventListener('dragstart', this._onDragStart);
    window.addEventListener('blur', this._onBlur);
    this._pointerTarget = document;
  }

  // ---------------------------------------------------------------- 泉水商店

  /** 屏幕坐标 → 商店建筑的射线命中，返回 'blue' / 'red' / null。 */
  #shopRaycast(cx, cy) {
    const hits = this.arena?.shopHits;
    if (!hits?.length || !this.camera || !this.canvas) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const nx = ((cx - rect.left) / rect.width) * 2 - 1;
    const ny = -((cy - rect.top) / rect.height) * 2 + 1;
    const rc = this._shopRc || (this._shopRc = new THREE.Raycaster());
    rc.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const list = rc.intersectObjects(hits, true);
    for (const h of list) {
      let o = h.object;
      while (o && !o.userData?.arenaShop) o = o.parent;
      if (o?.userData?.arenaShop) return o.userData.arenaShop;
    }
    return null;
  }

  #makeShopHoverEl() {
    if (typeof document === 'undefined') return null;
    if (!document.getElementById('arena-shop-hover-style')) {
      const st = document.createElement('style');
      st.id = 'arena-shop-hover-style';
      st.textContent = `
#arena-shop-hover{position:fixed;z-index:37;display:none;pointer-events:none;
  padding:6px 12px;border-radius:3px;font-family:var(--serif,"Microsoft YaHei",serif);
  font-size:12px;letter-spacing:1px;color:#ffe6a8;background:rgba(5,18,22,.95);
  border:1px solid #d9b96a;box-shadow:0 6px 18px rgba(0,0,0,.6),0 0 12px rgba(217,185,106,.25);}
#arena-shop-hover.far{color:#9fb3ae;border-color:#3f5c5c;box-shadow:0 6px 18px rgba(0,0,0,.5);}`;
      document.head.appendChild(st);
    }
    const el = document.createElement('div');
    el.id = 'arena-shop-hover';
    document.body.appendChild(el);
    this._shopHoverEl = el;
    return el;
  }

  /** 鼠标扫过泉水商店：手型 + 建筑高亮 + 跟随提示（太远则灰字提示靠近）。 */
  #updateShopHover(cx, cy) {
    if (this.phase !== 'fight') {
      if (this._shopHoverEl) this._shopHoverEl.style.display = 'none';
      return;
    }
    const team = this.#shopRaycast(cx, cy);
    const me = this.#local();
    const mine = !!(team && me && team === me.team);
    const near = mine && this.#shopDist() <= G.SHOP_RANGE;
    this.arena?.setShopHover?.(mine ? team : null, near);
    if (this.canvas) this.canvas.style.cursor = mine ? 'pointer' : '';
    const el = this._shopHoverEl || this.#makeShopHoverEl();
    if (!el) return;
    if (!mine || this.shopOpen) { el.style.display = 'none'; return; }
    el.textContent = near
      ? '🛒 装备商店 · 左键点击打开'
      : `装备商店 · 靠近己方泉水（${Math.round(G.SHOP_RANGE)}m 内）`;
    el.classList.toggle('far', !near);
    el.style.display = 'block';
    el.style.left = `${Math.min(window.innerWidth - 260, cx + 18)}px`;
    el.style.top = `${cy + 16}px`;
  }

  /** 左键点泉水商店：范围内才开，太远只提示。 */
  #tryOpenShop() {
    const me = this.#local();
    if (!me || this.phase !== 'fight') return;
    if (this.#shopDist() > G.SHOP_RANGE) {
      this.onToast?.(`需要靠近己方泉水才能开店（${Math.round(G.SHOP_RANGE)}m 内）`);
      return;
    }
    this.shopOpen = true;
    this.#syncDeathShop();
  }

  // ---------------------------------------------------------------- 技能加点

  /** 技能栏「↑」箭头的点击委托：ui.js 每次重绘技能栏，委托挂在栏容器上不会丢。 */
  #bindSkillBar() {
    if (typeof document === 'undefined') return;
    const bar = document.getElementById('hero-skill-bar');
    if (!bar) return;
    this._skillBarEl = bar;
    this._onSkillBarClick = (e) => {
      const plus = e.target?.closest?.('[data-skill-slot]');
      if (!plus) return;
      e.preventDefault();
      e.stopPropagation();
      this.#spendSkillPoint(Number(plus.dataset.skillSlot));
    };
    bar.addEventListener('click', this._onSkillBarClick);
  }

  #unbindSkillBar() {
    if (this._skillBarEl && this._onSkillBarClick) {
      this._skillBarEl.removeEventListener('click', this._onSkillBarClick);
    }
    this._skillBarEl = null;
    this._onSkillBarClick = null;
  }

  /**
   * 浏览器后退守卫：竞技场里右键连点/右键拖拽在部分浏览器会触发
   * 「鼠标手势 → 后退」（QQ/360/搜狗/Edge 手势插件很常见），页面本身无法
   * 取消浏览器级手势，只能在历史记录上垫一层 sentinel：
   *   popstate 一触发就立刻 push 回来 → 手势后退回到同一局，不会跳走。
   * 同时挂 beforeunload：真要离开（关闭标签/跨站后退）时浏览器会先确认，
   * 避免一局打到一半直接被带回上一个网站。
   * 只在本模式存活期间挂，dispose 立刻摘掉，不影响大厅/其他模式。
   */
  #bindNavGuard() {
    if (typeof window === 'undefined' || !window.history?.pushState) return;
    this._navGuardOn = true;
    try { history.pushState({ arenaGuard: Date.now() }, '', location.href); } catch { /* file:// 等 */ }
    this._onPopState = () => {
      if (!this._navGuardOn) return;
      try { history.pushState({ arenaGuard: Date.now() }, '', location.href); } catch { /* 忽略 */ }
      const now = Date.now();
      if (now - this._navGuardAt < 900) return;
      this._navGuardAt = now;
      this.onToast?.('已拦截浏览器后退：若右键拖拽会返回，请关闭浏览器的「鼠标手势 / 侧键返回」');
    };
    this._onBeforeUnload = (e) => {
      if (!this._navGuardOn || this.phase === 'matchEnd') return undefined;
      e.preventDefault();
      e.returnValue = '';
      return '';
    };
    window.addEventListener('popstate', this._onPopState);
    window.addEventListener('beforeunload', this._onBeforeUnload);
  }

  #unbindNavGuard() {
    this._navGuardOn = false;
    if (typeof window === 'undefined') return;
    if (this._onPopState) window.removeEventListener('popstate', this._onPopState);
    if (this._onBeforeUnload) window.removeEventListener('beforeunload', this._onBeforeUnload);
    this._onPopState = null;
    this._onBeforeUnload = null;
  }

  #unbindPointer() {
    if (typeof document === 'undefined') return;
    const el = this._pointerTarget || this.canvas || document;
    el.removeEventListener?.('contextmenu', this._onCtx);
    el.removeEventListener?.('mousedown', this._onDown);
    document.removeEventListener?.('mousemove', this._onMove);
    document.removeEventListener?.('mouseup', this._onUp);
    document.removeEventListener?.('auxclick', this._onAux);
    document.removeEventListener?.('dragstart', this._onDragStart);
    window.removeEventListener?.('blur', this._onBlur);
    document.removeEventListener?.('wheel', this._onWheel);
    this._onCtx = this._onDown = this._onMove = this._onUp = this._onBlur = this._onWheel = null;
    this._onAux = this._onDragStart = null;
  }

  /** 把敌人头顶投影到屏幕，取光标附近最近的一个；返回是否点到了目标 */
  #pickTargetAt(cx, cy) {
    if (!this.camera || !this.canvas) return false;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const nx = ((cx - rect.left) / rect.width) * 2 - 1;
    const ny = -((cy - rect.top) / rect.height) * 2 + 1;
    // 先求这条点击射线与地面的交点深度：建筑若在「点击地板点」之后，
    // 只是透视投影碰巧压在地板上，不能抢走点地板指令。
    let groundDepth = Infinity;
    let camDir = null;
    let camPos = null;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const groundHit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -R.GROUND_Y), groundHit)) {
      camPos = this.camera.position;
      camDir = this.camera.getWorldDirection(new THREE.Vector3());
      groundDepth = groundHit.sub(camPos).dot(camDir);
    }
    const me = this.#local();
    let best = null;
    let bestKind = 'player';
    let bestY = 0;
    let bestScore = Infinity;
    const consider = (u, y, kind, tol = 0.16, isBuilding = false) => {
      if (!me) return;
      if (isBuilding && camDir && Number.isFinite(groundDepth)) {
        const depth = (u.footPos.x - camPos.x) * camDir.x
          + (y - camPos.y) * camDir.y
          + (u.footPos.z - camPos.z) * camDir.z;
        if (depth > groundDepth + 0.3) return;
      }
      _v.set(u.footPos.x, y, u.footPos.z).project(this.camera);
      if (_v.z > 1) return; // 在相机背后
      const d = Math.hypot(_v.x - nx, _v.y - ny);
      if (d > tol) return;
      const score = d;
      if (score < bestScore) { bestScore = score; best = u; bestKind = kind; bestY = y; }
    };
    // 敌方英雄
    for (const q of this.players.values()) {
      if (q === me || !q.alive || q.noTarget > 0 || this.#isTeammate(me, q)) continue;
      if (this.#hiddenFrom(me, q)) continue; // 草丛里的敌人点不到
      // 放大后的角色躯干中心（原来 1.0m 是按未放大的小个子定的）
      consider(q, q.footY + HERO_H * HERO_SCALE * 0.55, 'player');
    }
    // 敌方小兵 / 防御塔 / 兵营 / 水晶（LOL：点建筑也能锁定攻击）。
    // 建筑体积大：底座 + 中部双采样、容差略宽；同时用地面深度过滤掉
    // 「透视上压在地板上、实际在地板点后方」的塔，避免点地板被抢。
    if (me && this.lane) {
      const npcs = this.lane.enemiesInRange(me.team, me.footPos.x, me.footPos.z, 1e6);
      for (const n of npcs) {
        const baseY = n.footPos?.y ?? R.GROUND_Y;
        if (n.kind === 'minion') {
          // 小兵放宽容差 + 两个高度采样，兼容不同相机俯仰下的点击。
          consider(n, baseY + 1.0, 'npc', 0.28);
          consider(n, baseY + 1.9, 'npc', 0.28);
        } else {
          // 建筑高度按同一倍率抬采样点（原来 6.5 / 4.5 是按未放大的塔定的）。
          const top = (n.kind === 'tower' ? 6.5 : 4.5) * BUILDING_SCALE;
          consider(n, baseY + 0.6, 'npc', 0.26, true);
          consider(n, baseY + top * 0.5, 'npc', 0.26, true);
        }
      }
    }
    this.#setLock(best?.id || null, best ? bestKind : null);
    // 镜头只在「按住左键拖动」时转；点选目标不再强制转向，避免视角自己动。
    // 锁人后角色出手/#faceTarget 仍会自动朝向目标，不影响命中与锁定手感。
    void bestY;
    return !!best;
  }

  /** 右键点空地：屏幕射线打到冰面，得到世界坐标的寻路终点（不出场地边界） */
  #floorPointAt(cx, cy) {
    if (!this.camera || !this.canvas) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(
      ((cx - rect.left) / rect.width) * 2 - 1,
      -((cy - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -R.GROUND_Y);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    const maxR = (this.arena?.radius || 52) - 2;
    const r = Math.hypot(hit.x, hit.z);
    if (r > maxR) { hit.x *= maxR / r; hit.z *= maxR / r; }
    return { x: hit.x, z: hit.z };
  }

  #cycleLock() {
    const me = this.#local();
    if (!me) return;
    const list = [...this.players.values()].filter((q) => q !== me && q.alive
      && q.noTarget <= 0 && !this.#isTeammate(me, q) && !this.#hiddenFrom(me, q))
      .map((q) => ({ id: q.id, kind: 'player', footPos: q.footPos }));
    if (this.lane) {
      for (const n of this.lane.enemiesInRange(me.team, me.footPos.x, me.footPos.z, 1e6)) {
        list.push({ id: n.id, kind: 'npc', footPos: n.footPos });
      }
    }
    if (!list.length) { this.#setLock(null, null); return; }
    list.sort((a, b) => Math.hypot(a.footPos.x - me.footPos.x, a.footPos.z - me.footPos.z)
      - Math.hypot(b.footPos.x - me.footPos.x, b.footPos.z - me.footPos.z));
    const idx = list.findIndex((q) => q.id === this.lockId);
    const nx = list[(idx + 1) % list.length];
    this.#setLock(nx.id, nx.kind);
    this.#interruptLocalAction(me);
  }

  /**
   * 敌方防御塔射程警示圈（LOL 大乱斗：走进塔圈地面亮红 Arc + 符文）。
   * 一个可复用的 group，半径按 L.TOWER_RANGE 缩放；只在本地玩家进入
   * 任一敌方存活塔射程时淡入，离场淡出。多塔重叠取最近的一座。
   * 纯本地视觉，不新增联机字段也不改伤害权威。
   */
  #makeTowerRangeWarning() {
    if (typeof document === 'undefined') return;
    // 危险区也用同一套符文阵（暖红语义），不再用扁平红圆盘 + 三角拼贴
    const built = buildDangerArea(0xff5a3c);
    if (!built) { this.towerWarn = null; return; }
    built.group.visible = false;
    this.scene.add(built.group);
    this.towerWarn = { ...built, mix: 0 };
  }

  /** 每帧更新塔射程警示：只跟着最近的敌方塔，进出用 mix 平滑。 */
  #updateTowerRangeWarning(dt) {
    const w = this.towerWarn;
    if (!w) return;
    const me = this.#local();
    let tower = null;
    if (me?.alive && this.phase === 'fight' && this.lane?.towers) {
      let best = Infinity;
      for (const t of this.lane.towers) {
        if (!t.alive || t.team === me.team) continue;
        const d = Math.hypot(me.footPos.x - t.x, me.footPos.z - t.z);
        if (d <= L.TOWER_RANGE + 0.4 && d < best) { best = d; tower = t; }
      }
    }
    const step = Math.min(1, (dt || 0.016) * (tower ? 6 : 9));
    w.mix += ((tower ? 1 : 0) - w.mix) * step;
    if (w.mix < 0.02) { w.group.visible = false; return; }
    w.group.visible = true;
    if (tower) {
      w.group.position.set(tower.x, R.GROUND_Y + 0.06, tower.z);
      w.group.scale.setScalar(L.TOWER_RANGE);
    }
    // 轻微呼吸：让「我在塔射程里」更醒目，但不闪烁到刺眼。
    const breathe = 0.86 + Math.sin(performance.now() * 0.004) * 0.14;
    for (const e of w.mats) {
      const v = Math.min(1, e.base * w.mix * breathe);
      // 进度弧是 ShaderMaterial，透明度走 uniform
      if (e.m.uniforms?.uOpacity) e.m.uniforms.uOpacity.value = v;
      else e.m.opacity = v;
    }
    if (w.disc) w.disc.rotation.y += (dt || 0.016) * 0.25;
  }

  #makeLockRing() {
    if (typeof document === 'undefined') return;
    try {
      // 右键选中圈：青蓝细双环 + 四段弧（参考图口径），不再是粗红圆环
      const ring = buildSelectRing(0x5df2ff);
      if (!ring) { this.lockRing = null; this.lockBar = null; return; }
      ring.visible = false;
      this.scene.add(ring);
      this.lockRing = ring;
      // 2026-12-13 用户口径：点击目标不再额外生成一条头顶血条。
      // 角色/小兵本来就自带「头像 + 等级 + 血量」的常驻血条，点选只保留脚下锁定圈。
      this.lockBar = null;
    } catch { this.lockRing = null; this.lockBar = null; }
  }

  /**
   * 右键点地板的绿色三箭头移动指示（LOL 风）。
   * 单个 group 复用：三个箭头几何 + 一份材质，点击只改位置/朝向/透明度，
   * 不在点击时 new 任何几何体，避免连点累积显存（用户反馈连点会崩）。
   */
  #makeMoveMarker() {
    if (!this.scene) return;
    try {
      const group = new THREE.Group();
      group.visible = false;
      group.renderOrder = 9;
      // 单个箭头：一个尖角三角形（Shape → ShapeGeometry），尖朝 -z 方向。
      const shape = new THREE.Shape();
      shape.moveTo(0, -0.62);
      shape.lineTo(0.34, 0.22);
      shape.lineTo(0, 0.02);
      shape.lineTo(-0.34, 0.22);
      shape.closePath();
      const arrowGeo = new THREE.ShapeGeometry(shape);
      arrowGeo.rotateX(-Math.PI / 2); // 平铺到地面，尖朝世界 +z
      const mat = new THREE.MeshBasicMaterial({
        color: 0x62ffa8, transparent: true, opacity: 0.95,
        side: THREE.DoubleSide, depthWrite: false, depthTest: false,
      });
      // 三个箭头沿 -z（玩家→目标方向）排开，越靠目标越前
      const arrows = [];
      for (let i = 0; i < 3; i++) {
        const a = new THREE.Mesh(arrowGeo, mat);
        a.position.z = -(i * 0.72);
        group.add(a);
        arrows.push(a);
      }
      this.scene.add(group);
      this.moveMarker = { group, arrows, arrowGeo, mat };
    } catch { this.moveMarker = null; }
  }

  /** 点地板成功时触发指示：定位到落点、朝向玩家→落点、重置淡出计时 */
  #showMoveMarker(x, z) {
    const m = this.moveMarker;
    if (!m) return;
    const me = this.#local();
    let heading = 0;
    if (me) {
      const dx = x - me.footPos.x;
      const dz = z - me.footPos.z;
      if (Math.hypot(dx, dz) > 0.01) heading = Math.atan2(dx, dz);
    }
    m.group.position.set(x, R.GROUND_Y + 0.08, z);
    m.group.rotation.y = heading;
    m.group.visible = true;
    m.mat.opacity = 0.95;
    this.moveMarkerT = 0.85; // 0.85s 淡出
  }

  /** 每帧淡出移动指示，到点隐藏（复用同一对象，不释放） */
  #tickMoveMarker(dt) {
    const m = this.moveMarker;
    if (!m || !m.group.visible) return;
    this.moveMarkerT = Math.max(0, this.moveMarkerT - dt);
    const k = this.moveMarkerT / 0.85;
    m.mat.opacity = 0.95 * k * k;
    // 三个箭头轻微向前收拢，强化"往这里走"的方向感
    for (let i = 0; i < m.arrows.length; i++) {
      m.arrows[i].position.z = -(i * 0.72) + (1 - k) * 0.5;
    }
    if (this.moveMarkerT <= 0) m.group.visible = false;
  }

  #updateLockRing() {
    const ring = this.lockRing;
    const hide = () => { if (ring) ring.visible = false; };
    if (!this.lockId) { hide(); return; }
    if (this.lockKind === 'npc') {
      const u = this.lane?.minions?.get(this.lockId)
        || this.lane?.towers?.find((t) => t.id === this.lockId);
      if (!u || !u.alive) { hide(); return; }
      if (ring) {
        ring.visible = true;
        // 环半径跟着单位体量走：塔 2.4 / 水晶 3.2 / 兵营 2.1 / 小兵 0.8
        const k = u.kind === 'tower' ? 2.8 : u.kind === 'nexus' ? 3.6
          : u.kind === 'inhib' ? 2.4 : 1.0;
        ring.scale.setScalar(k);
        ring.position.set(u.x, R.GROUND_Y + 0.07, u.z);
      }
    } else {
      const q = this.players.get(this.lockId);
      if (!q || !q.alive) { hide(); return; }
      if (ring) {
        ring.visible = true;
        ring.scale.setScalar(1.15);
        ring.position.set(q.footPos.x, q.footY + 0.07, q.footPos.z);
      }
    }
  }

  // ---------------------------------------------------------------- 攻击范围圈

  /** 单个可复用的攻击范围指示圈：右键点目标 / attack move 时亮一下，纯本地视觉。 */
  #makeAttackRangeRing() {
    if (!this.scene) return;
    try {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.975, 1, 64),
        new THREE.MeshBasicMaterial({
          color: 0x8fe8ff, transparent: true, opacity: 0.35,
          side: THREE.DoubleSide, depthWrite: false, depthTest: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      ring.renderOrder = 7;
      this.scene.add(ring);
      this.rangeRing = ring;
    } catch { this.rangeRing = null; }
  }

  #updateAttackRangeRing(dt) {
    const ring = this.rangeRing;
    if (!ring) return;
    this.rangeRingT = Math.max(0, this.rangeRingT - dt);
    const show = !!(this.attackGoal || this.attackMoveGoal) || this.rangeRingT > 0;
    const me = this.#local();
    if (!show || !me?.alive || this.phase !== 'fight') {
      ring.visible = false;
      return;
    }
    ring.visible = true;
    ring.position.set(me.footPos.x, R.GROUND_Y + 0.05, me.footPos.z);
    ring.scale.setScalar(Math.max(2, me.panel.attack.range));
    ring.material.opacity = 0.14 + 0.24 * Math.min(1, this.rangeRingT / R.RANGE_RING_SHOW);
  }

  // ---------------------------------------------------------------- 血条

  // 2026-12-13 用户口径：点击小兵/英雄不再额外弹「顶部目标血条框」，
  // 单位头顶的常驻血条（头像 + 等级 + 血量）已经足够；锁定只保留脚下圈。

  #makeHpBar(p) {
    if (typeof document === 'undefined' || this.hpBars.has(p.id)) return;
    try {
      const c = document.createElement('canvas');
      c.width = 288;
      c.height = 44;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: tex, transparent: true, depthTest: false, depthWrite: false,
      }));
      spr.scale.set(3.6, 0.55, 1);
      spr.userData.__arenaPvp = true;
      this.scene.add(spr);
      this.hpBars.set(p.id, { spr, c, tex, sig: '' });
    } catch { /* 无 DOM 环境（无头测试）跳过 */ }
  }

  #drawHpBar(p, bar, dt = 0) {
    const ratio = Math.max(0, Math.min(1, p.hp / p.maxHp));
    const team = this.format === 'team' ? (p.team === 'red' ? 'red' : 'blue')
      : (p.id === this.myId ? 'blue' : 'red');
    const label = `${p.name || p.id}  ${Math.max(0, Math.round(p.hp))}`;
    const av = getAvatar(p.characterId);
    const avReady = av && av.complete && av.naturalWidth ? 1 : 0;

    // 黄色延迟掉血条：掉血瞬间先把旧血量那一段染黄保持约 1 秒，再平滑收缩到新血量。
    if (bar.lastRatio === undefined) { bar.lastRatio = ratio; bar.delay = ratio; bar.delayT = 0; }
    if (ratio < bar.lastRatio - 0.001) {
      // 掉血：黄色条外沿停在掉血前的血量
      bar.delay = bar.lastRatio;
      bar.delayT = 1.0;
    } else if (ratio > bar.lastRatio + 0.001) {
      // 回血：不显示黄条
      bar.delay = ratio; bar.delayT = 0;
    }
    bar.lastRatio = ratio;
    if (bar.delayT > 0) {
      bar.delayT = Math.max(0, bar.delayT - dt);
      if (bar.delayT <= 0) {
        // 一秒后黄色条以约 1.8/s 的速度收缩回当前血量
        bar.delay = Math.max(ratio, bar.delay - 1.8 * dt);
      }
    } else if (bar.delay > ratio + 0.001) {
      bar.delay = Math.max(ratio, bar.delay - 1.8 * dt);
    }
    const delayRatio = Math.max(ratio, bar.delay || ratio);
    const level = Math.max(1, Math.min(18, Math.round(p.level || 1)));

    const sig = `${Math.round(ratio * 100)}:${Math.round(delayRatio * 100)}:${level}:${p.alive ? 1 : 0}:${team}:${label}:${avReady}`;
    if (bar.sig === sig) return;
    bar.sig = sig;
    const ctx = bar.c.getContext('2d');
    if (!ctx) return;
    // LOL 风格血条：左侧角色头像 + 阵营色条 + 名字与血量数字 + 黄色延迟条
    drawLolBar(ctx, {
      w: 288, h: 44, ratio, delayRatio, team, label, fontPx: 18,
      glow: p.id === this.myId, padLeft: 46,
    });
    drawAvatar(ctx, p.characterId, 24, 22, 17, team);
    drawLevelBadge(ctx, level, 40, 9); // 等级显示在头顶血条左边（头像右上角）
    bar.tex.needsUpdate = true;
  }

  #updateFootShadows() {
    const shadows = this.footShadows;
    const floor = (this.arena?.floorY ?? R.GROUND_Y) + 0.027;
    shadows.count = 0;
    for (const p of this.players.values()) {
      if (!p.alive || !p.rig?.root?.visible || this.#hiddenFromLocal(p)) continue;
      const jump = THREE.MathUtils.smoothstep(p.footY - R.GROUND_Y, 0, 2.5);
      const size = (1 - 0.58 * jump) * (1 - 0.35 * (p.brushMix || 0));
      this.shadowMatrix.makeScale(1.65 * 1.22 * size, 1, 1.35 * 1.22 * size);
      this.shadowMatrix.setPosition(p.footPos.x, floor, p.footPos.z);
      shadows.setMatrixAt(shadows.count++, this.shadowMatrix);
    }
    shadows.instanceMatrix.needsUpdate = true;
  }

  #updateHpBars(dt) {
    for (const p of this.players.values()) {
      const bar = this.hpBars.get(p.id);
      if (!bar) continue;
      // 敌方进草后连头顶血条一起失去视野；队友仍可见（淡显）
      bar.spr.visible = p.alive && p.id !== this.myId && !this.#hiddenFromLocal(p);
      if (!bar.spr.visible) continue;
      bar.spr.position.set(p.footPos.x,
        p.footY + (p.rig?.__arenaLift || 0) + HERO_H * HERO_SCALE + 0.45, p.footPos.z);
      this.#drawHpBar(p, bar, dt);
    }
  }

  // ---------------------------------------------------------------- HUD

  #syncHud() {
    const me = this.#local();
    const foe = this.#topRival(me);
    const meAlive = !!me?.alive;
    this.hud = {
      mode: 'arena',
      arenaPvp: true,
      arenaPhase: this.phase,
      arenaElapsed: Math.max(0, this.clock || 0),
      arenaCountdown: this.phase === 'countdown' ? Math.max(0, Math.ceil(this.countdown)) : 0,
      arenaTimeLeft: 0, // 大乱斗不设时间上限
      arenaRound: 1,
      arenaKillsToWin: R.KILLS_TO_WIN,
      arenaScoreMe: me?.kills || 0,
      arenaScoreFoe: foe?.kills || 0,
      arenaDeaths: me?.deaths || 0,
      arenaWinner: this.matchWinner,
      arenaKind: 'pvp',
      arenaNameMe: me?.name || '你',
      arenaNameFoe: foe?.name || '对手',
      arenaHpMe: me ? Math.max(0, me.hp / me.maxHp) : 0,
      arenaHpFoe: foe ? Math.max(0, foe.hp / foe.maxHp) : 0,
      arenaDeath: me && !meAlive && this.phase !== 'matchEnd'
        ? {
          respawnLeft: Math.max(0, me.respawn),
          lives: 0, maxLives: 0, livesEnabled: false, ringOut: false, out: false,
          matchOver: false,
          source: this.deathHit?.source || '对手',
          dmg: this.deathHit?.dmg || 0,
        }
        : null,
      phase: this.phase === 'countdown' ? 'countdown' : 'racing',
      countdown: Math.max(0, Math.ceil(this.countdown)),
      // ---- 步战 HUD（复用怪物模式的下车技能栏）----
      onFoot: true,
      // 技能图标：竞技场用 /icons/skills/pvp/<char>_<skillId>.png；没素材的继续程序化图标。
      char: me?.characterId || '',
      skillArt: 'pvp',
      playerHp: me ? Math.max(0, me.hp) : 0,
      playerMaxHp: me?.maxHp || 1200,
      playerAlive: meAlive,
      respawnLeft: me && !meAlive && me.respawn > 0 ? me.respawn : 0,
      footDodge: {
        cd: me ? Math.max(0, me.dodgeCd) : 0,
        max: R.DODGE_CD,
        active: !!(me && me.dodgeT > 0),
      },
      snowball: me ? {
        cd: Math.max(0, me.snowballCd || 0), maxCd: ARENA_SNOWBALL.cd,
        markId: me.snowMark?.id || null,
        markLeft: me.snowMark ? Math.max(0, me.snowMark.t) : 0,
      } : null,
      heroSkills: me ? me.skills.map((s, i) => ({
        id: s.id, key: s.key, name: s.name, cd: s.cdLeft, maxCd: s.cd,
        color: s.color, glyph: s.glyph, tip: s.tip,
        rank: s.rank, mana: s.mana,
        learned: (s.rank || 0) > 0,
        maxRank: this.#skillCap(me.level),
        canLevel: this.#canLevelSkill(me, i),
      })) : [],
      heroSilenced: false,
      heroSilencedLeft: 0,
      heroUlt: me ? {
        id: me.ult.id, key: 'R', name: me.ult.name, glyph: me.ult.glyph,
        color: me.ult.color, tip: me.ult.tip,
        cond: [`等级 ${me.ultRank}/3（6/11/16 解锁）`, '能量攒满 100', `法力 ≥${G.ULT_MANA}`],
        locked: (me.ultRank || 0) < 1,
        ready: (me.ultRank || 0) > 0 && me.energy >= R.ENERGY_MAX && me.mana >= G.ULT_MANA,
        used: false,
        progress: Math.max(0, Math.min(1, me.energy / R.ENERGY_MAX)),
        missing: [
          ...((me.ultRank || 0) > 0 ? [] : [`${G.ULT_RANKS[0]} 级解锁`]),
          ...(me.energy >= R.ENERGY_MAX ? [] : [`${Math.floor(me.energy)}/100 能量`]),
          ...(me.mana >= G.ULT_MANA ? [] : [`${Math.floor(me.mana)}/${G.ULT_MANA} 法力`]),
        ],
      } : null,
      killFeed: this.killFeed.map((k) => ({ killer: k.killer, victim: k.victim })),
      arenaPvpFeedback: { ...this.pvpFeedback },
      arenaLevel: me?.level || 1,
      arenaMana: me?.mana || 0,
      arenaMaxMana: me?.maxMana || 600,
      // ---- 大乱斗单路 ----
      lane: this.lane?.laneData?.() || null,
      // 小地图数据：单路俯视，蓝方下半(-z)/红方上半(+z)。
      arenaMinimap: this.#minimapData(),
      arenaTimeLeft: 0, // 不设时间上限
      arenaObjective: '摧毁敌方水晶',
    };
  }

  #ensureGrowthStyle() {
    if (typeof document === 'undefined' || document.getElementById('arena-growth-style')) return;
    const st = document.createElement('style');
    st.id = 'arena-growth-style';
    st.textContent = [
      '#arena-growth-hud{position:absolute;left:18px;bottom:96px;z-index:9;pointer-events:none;',
      'min-width:210px;padding:7px 9px;border-radius:9px;background:rgba(6,18,30,.82);',
      'border:1px solid rgba(120,190,255,.38);box-shadow:0 3px 12px rgba(0,0,0,.5);',
      'font-family:var(--serif,sans-serif);color:#e6f3ff;}',
      '#arena-growth-hud .ag-row{display:flex;align-items:center;gap:9px;font-size:12px;line-height:16px;}',
      '#arena-growth-hud .ag-lv{font-size:15px;font-weight:800;color:#cfe8ff;min-width:44px;}',
      '#arena-growth-hud .ag-sp{flex:1;color:#ffd166;font-size:11px;}',
      '#arena-growth-hud .ag-gold{color:#ffd98a;font-variant-numeric:tabular-nums;}',
      '#arena-growth-hud .ag-bar{position:relative;height:7px;margin-top:5px;overflow:hidden;',
      'border-radius:4px;background:#0a1a28;border:1px solid rgba(90,170,220,.3);}',
      '#arena-growth-hud .ag-bar i{display:block;height:100%;width:0;transition:width .18s linear;}',
      '#arena-growth-hud .ag-exp i{background:linear-gradient(90deg,#2b8fd0,#6de8ff);}',
      '#arena-growth-hud .ag-mp i{background:linear-gradient(90deg,#3a63c8,#8fb4ff);}',
      '.hs-slot{position:relative;}',
      '.hs-slot .hs-rank{position:absolute;right:4px;top:2px;font-size:10px;',
      'font-weight:800;color:#ffd166;text-shadow:0 1px 2px #000;}',
      '.hs-slot .hs-mana{position:absolute;left:4px;bottom:2px;font-size:9px;',
      'color:#9fc0ff;text-shadow:0 1px 2px #000;}',
      '.hs-slot.can-level{border-color:rgba(255,209,102,.85)!important;',
      'box-shadow:0 0 10px rgba(255,190,70,.35),inset 0 0 8px rgba(255,190,70,.14);}',
    ].join('');
    document.head.appendChild(st);
  }

  #makeGrowthHud() {
    if (typeof document === 'undefined') return;
    this.#ensureGrowthStyle();
    try {
      const el = document.createElement('div');
      el.id = 'arena-growth-hud';
      el.innerHTML = [
        '<div class="ag-row"><span class="ag-lv" data-ag-lv>Lv 1</span>',
        '<span class="ag-sp" data-ag-sp></span><span class="ag-gold" data-ag-gold>¥1400</span></div>',
        '<div class="ag-bar ag-exp"><i data-ag-exp></i></div>',
        '<div class="ag-bar ag-mp"><i data-ag-mp></i></div>',
      ].join('');
      (document.getElementById('hud') || document.body).appendChild(el);
      this.growthHud = {
        el,
        lv: el.querySelector('[data-ag-lv]'),
        sp: el.querySelector('[data-ag-sp]'),
        gold: el.querySelector('[data-ag-gold]'),
        exp: el.querySelector('[data-ag-exp]'),
        mp: el.querySelector('[data-ag-mp]'),
      };
    } catch { this.growthHud = null; }
  }

  #syncGrowthHud() {
    const h = this.growthHud;
    const me = this.#local();
    if (!h || !me) return;
    h.el.style.display = this.phase === 'matchEnd' ? 'none' : 'block';
    h.lv.textContent = `Lv ${me.level}`;
    h.sp.textContent = me.skillPoints > 0 ? `● ${me.skillPoints} 点可加` : '';
    h.gold.textContent = `¥${me.gold}`;
    if (me.level >= G.MAX_LEVEL) h.exp.style.width = '100%';
    else {
      const a = G.XP_TO_LEVEL[me.level - 1] || 0;
      const b = G.XP_TO_LEVEL[me.level] || (a + 1);
      h.exp.style.width = `${clampN((me.exp - a) / Math.max(1, b - a), 0, 1) * 100}%`;
    }
    h.mp.style.width = `${clampN(me.mana / Math.max(1, me.maxMana), 0, 1) * 100}%`;
  }

  #makeDeathShop() {
    if (typeof document === 'undefined') return;
    try {
      // 2026-12-13 重做：仿 LoL 商店（页签/搜索/筛选/左栏/分组/右侧详情）。
      // 只负责 UI，金币与购买权威仍在 #buyItem / #requestBuy。
      this.shopUi = new ArenaShopUi({
        onBuy: (id) => this.#requestBuy(id),
        onSell: (idx) => this.#requestSell(idx),
        onClose: () => { this.shopOpen = false; },
      });
      this.shopUi.mount();
    } catch { this.shopUi = null; }
  }

  /** 本地玩家离己方泉水商店的距离（米）。 */
  #shopDist() {
    const me = this.#local();
    const spot = this.arena?.shopPoint?.(me?.team);
    if (!me || !spot) return Infinity;
    return Math.hypot(me.footPos.x - spot.x, me.footPos.z - spot.z);
  }

  #atOwnBase() {
    return this.#shopDist() <= G.SHOP_RANGE;
  }

  #syncDeathShop() {
    const ui = this.shopUi;
    const me = this.#local();
    if (!ui || !me) return;
    // 只由 shopOpen 控制：点泉水商店 / 死亡时 B 都能开；靠近基地不再浮提示。
    const show = !!this.shopOpen && this.phase === 'fight';
    if (ui.open !== show) ui.setOpen(show);
    ui.sync({ gold: me.gold, items: me.items || [] });
  }

  #bindGrowthKeys() {
    if (typeof window === 'undefined') return;
    const slots = {
      Digit1: 1, Digit2: 2, Digit3: 3, Digit4: 4, Digit5: 5, Digit6: 6,
      Numpad1: 1, Numpad2: 2, Numpad3: 3, Numpad4: 4, Numpad5: 5, Numpad6: 6,
    };
    this._onGrowthKey = (e) => {
      // V：LoL 斜俯视角 ↔ 默认追尾视角。视角是纯表现层，任何阶段都能切
      // （开场/结算/死亡观战也一样），所以放在 phase 门之前。
      if (e.code === 'KeyV' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        this.#toggleTacticalView();
        return;
      }
      if (this.phase !== 'fight') return;
      const me = this.#local();
      // B：基地旁 / 死亡时开或关商店（替代死亡自动弹窗）。
      if (e.code === 'KeyB' && !e.ctrlKey && me) {
        // B 只是快捷方式：和点击泉水商店同口径（范围内 / 死亡时才行）
        if (this.#atOwnBase() || !me.alive) {
          e.preventDefault();
          this.shopOpen = !this.shopOpen;
        } else {
          this.onToast?.(`需要靠近己方泉水才能开店（${Math.round(G.SHOP_RANGE)}m 内）`);
        }
        return;
      }
      const slot = slots[e.code];
      if (!slot) return;
      if (e.ctrlKey && me?.alive) {
        e.preventDefault();
        e.stopPropagation();
        this.#spendSkillPoint(slot);
      } else if (!e.ctrlKey && me && (this.shopOpen || !me.alive)) {
        // 商店打开时数字键买当前分类前六件；死亡时保留数字键直买（兼容旧习惯）。
        e.preventDefault();
        this.#buyShopSlot(slot);
      }
    };
    window.addEventListener('keydown', this._onGrowthKey, true);
  }

  #unbindGrowthKeys() {
    if (this._onGrowthKey && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onGrowthKey, true);
      this._onGrowthKey = null;
    }
  }

  /** 小地图数据（单路俯视）：半场染色由 ui.js 按 team 画；这里给单位点。 */
  #minimapData() {
    const lane = this.lane;
    // 草丛里的敌人不上小地图（LOL 口径）：自己/队友仍显示
    const players = [...this.players.values()].filter((p) => !this.#hiddenFromLocal(p)).map((p) => ({
      id: p.id, x: p.footPos.x, z: p.footPos.z,
      team: p.team === 'red' ? 1 : 0, alive: !!p.alive, me: p.id === this.myId,
    }));
    const towers = lane ? lane.towers.map((t) => ({
      x: t.x, z: t.z, team: t.team === 'red' ? 1 : 0, alive: !!t.alive,
    })) : [];
    const minions = lane ? [...lane.minions.values()].map((m) => ({
      x: m.x, z: m.z, team: m.team === 'red' ? 1 : 0,
    })) : [];
    const nexus = lane ? ['blue', 'red'].map((team) => ({
      x: lane.nexus[team]?.x ?? 0, z: lane.nexus[team]?.z ?? 0,
      team: team === 'red' ? 1 : 0, alive: !!lane.nexus[team]?.alive,
    })) : [];
    return {
      half: this.def?.radius || 44,
      brush: (this.arena?.brushZones || ARENA_BRUSH_ZONES).map((z) => ({ x: z.x, z: z.z, r: z.r })),
      players, towers, minions, nexus,
      myTeam: this.players.get(this.myId)?.team === 'red' ? 1 : 0,
    };
  }

  hudData() {
    return { ...this.hud };
  }

  // ---------------------------------------------------------------- 网络

  #sendSkill(payload) {
    if (!this.net || this.solo) return;
    this.net.send({ t: 'arenaSkill', kind: 'pvp', ...payload });
  }

  /** 远端竞技场技能音：按距离衰减 + 远处低通，口径与 BossMode#remoteCastSfx 一致。 */
  #remoteArenaSfx(name, p, vol = 1) {
    if (!name || !p?.footPos) return;
    const me = this.players.get(this.myId);
    const d = me?.footPos ? Math.hypot(p.footPos.x - me.footPos.x, p.footPos.z - me.footPos.z) : 0;
    const k = Math.max(0.28, 1 - d / 45);
    audio.play(name, { vol: vol * k, gap: 70, lowpass: d > 16 ? 2200 : 0 });
  }

  handleNet(e) {
    if (!e?.t) return;
    if (e.t === 'arenaWave') {
      this.lane?.applySnapshot(e);
      return;
    }
    if (e.t === 'arenaLaneHit') {
      this.lane?.handleLaneHit(e);
      return;
    }
    if (e.t === 'arenaDmg') {
      const target = this.players.get(e.to);
      if (!target) return;
      if (target.id === this.myId || (target.ai && this.isHost)) {
        const from = this.players.get(e.from);
        // D1/D2：受击端按攻击者元素播签名爆点 + 命中形状，不再统一 fxPartsHit1
        const prof = this.#fxProfile(null, from);
        const hitFx = {
          shadow: 'fxDark2', frost: 'fxIceShards', blade: 'charSlash12',
          holy: 'charCure3', gold: 'charMagicHeal',
        }[prof.element] || 'charSlash12';
        this.fx?.play?.(hitFx, target.footPos.x, 1.4, target.footPos.z, 0.55, prof.tint);
        const real = this.#applyDamage(target, e.dmg, from, { net: true, skillId: e.sk || '', dmgType: e.dt || 'physical' });
        if (real > 0) this.#hitElementBurst(from, target, null, e.dt || 'physical', 0.85);
        // 竞技场新口径：标记 / 清标记 / 控制由受击方权威端应用（攻击方只发指令）
        if (real > 0) {
          if (e.cm) this.#clearMark(target, e.cm);
          if (e.mk) {
            this.#applyMark(target, e.mk, Number(e.md) || 4);
            if (Number(e.msr) > 0) {
              for (const q of this.#arenaUnitsNear(target, target.footPos.x, target.footPos.z, Number(e.msr))) {
                if (q !== target) this.#applyMark(q, e.mk, Number(e.md) || 4);
              }
            }
          }
          if (e.cc) {
            this.#applyArenaCc(target, {
              type: e.cc, duration: Number(e.cd) || 0, amount: Number(e.ca) || 0,
            });
          }
        }
      }
      return;
    }
    if (e.t === 'arenaHeal') {
      const target = this.players.get(e.to);
      if (!target || !this.#isAuth(target)) return;
      const from = this.players.get(e.from) || null;
      if (Number(e.amt) > 0) this.#healUnit(target, Number(e.amt), from);
      if (Number(e.sh) > 0) {
        this.#applyArenaShield(target, Number(e.sh), Number(e.st) || 3,
          Number(e.r) || 1.55, Number(e.c) || 0);
      }
      return;
    }
    if (e.t === 'arenaShieldFx') {
      // 护盾包围圈的视觉广播：收到就显示，数值仍由本人权威端结算
      const target = this.players.get(e.id);
      if (target) {
        this.#showShieldFxOnly(target, Number(e.tT) || 3, Number(e.r) || 1.55,
          Number(e.c) || 0);
      }
      return;
    }
    if (e.t === 'arenaHp') {
      const p = this.players.get(e.id);
      if (!p) return;
      // 死亡商店购买请求也复用 arenaHp：房主结算后再广播结果，客机不先改本地金币。
      if (e.buy) {
        if (this.isHost && !this.solo) this.#buyItem(e.buy, e.id);
        return;
      }
      if (Number.isInteger(e.sell)) {
        if (this.isHost && !this.solo) this.#sellItem(e.sell, e.id);
        return;
      }
      const wasAlive = p.alive;
      if (e.hb === this.myId && Number(e.hd) > 0) this.#recordPvpHit(Number(e.hd), e.hs);
      // P0 成长字段：房主权威，远端只应用快照。
      if (Number.isFinite(e.lv)) p.level = clampN(Math.round(e.lv), 1, G.MAX_LEVEL);
      if (Number.isFinite(e.xp)) p.exp = e.xp;
      if (Number.isFinite(e.sp)) p.skillPoints = e.sp;
      if (Number.isFinite(e.gp)) p.gold = e.gp;
      if (Number.isFinite(e.ks)) p.killStreak = e.ks;
      if (Number.isFinite(e.ds)) p.deathStreak = e.ds;
      // 标记剩余秒数：受击方权威端维护，其他端只做表现与连招判断
      if (Number.isFinite(e.mk)) {
        if (!p.marks) p.marks = Object.create(null);
        if (e.mk > 0) p.marks.soul = e.mk; else delete p.marks.soul;
      }
      if (Array.isArray(e.sk)) {
        p.skills.forEach((s, i) => { if (Number.isFinite(e.sk[i])) s.rank = e.sk[i]; });
      }
      this.#applySkillRanks(p);
      this.#applyItems(p, Array.isArray(e.it) ? e.it : []);
      if (Number.isFinite(e.mhp)) p.maxHp = e.mhp;
      if (Number.isFinite(e.mmp)) p.maxMana = e.mmp;
      p.hp = Math.max(0, Math.min(p.maxHp, Number(e.hp) || 0));
      p.mana = Math.max(0, Math.min(p.maxMana, Number(e.mp) || 0));
      p.alive = !!e.alive;
      if (!p.alive) {
        p.respawn = Number.isFinite(e.rp) ? e.rp : R.RESPAWN;
        p.footVy = 0;
        if (Number.isFinite(e.d)) p.deaths = e.d;
        const killer = this.players.get(e.killedBy);
        if (killer && Number.isFinite(e.k)) killer.kills = e.k;
        // 远端真人被击杀：本端不是伤害权威，房主在收到这条 arenaHp 时补算赏金/经验。
        if (this.isHost && !this.solo && killer && killer !== p) {
          this.#rewardKill(p, killer, Array.isArray(e.as) ? e.as : null);
        }
        if (wasAlive) {
          p.rig?.play?.('death', { once: true, hold: true });
          if (p.id === this.myId) {
            this.deathHit = { source: killer?.name || '对手', dmg: 0 };
            this.onToast?.(`💀 你被 ${killer?.name || '对手'} 击败`);
          } else if (killer?.id === this.myId) {
            this.onToast?.(`⚔ 你击败了 ${p.name}`);
          }
        }
      } else {
        p.respawn = 0;
        p.invuln = Math.max(p.invuln, R.SPAWN_INVULN);
        // 只在「刚复活」这一条同步上打保护标记，普通掉血同步不会误加
        if (wasAlive === false) p.spawnProtect = true;
        // 倒地同步：远端起手播受击硬直，避免「他站着不动但我这边毫无反应」
        if (Number.isFinite(e.kn)) {
          const prevKnock = p.knockT || 0;
          p.knockT = Math.max(0, Number(e.kn) || 0);
          if (p.knockT > prevKnock && prevKnock <= 0) {
            p.knockDur = Math.max(p.knockDur || 0, p.knockT);
            p.rig?.play?.('hit', { once: true, fade: 0.06 });
          }
        }
        if (Number.isFinite(e.x)) {
          p.footPos.set(e.x, R.GROUND_Y, e.z);
          if (p.boat) { p.boat.pos.x = e.x; p.boat.pos.z = e.z; }
        }
        if (Number.isFinite(e.h)) {
          p.footHeading = e.h;
          if (p.boat) p.boat.heading = e.h;
        }
        if (wasAlive === false) p.rig?.show?.();
        // 受击动作已取消：远端玩家掉血不再补 hit，保持当前骨骼动作。
      }
      return;
    }
    if (e.t === 'arenaSkill') {
      if (e.from === this.myId) return;
      const p = this.players.get(e.from);
      if (!p) return;
      // 远端玩家主动出手：本端也立刻解除其复活保护，和出手者本端口径一致
      if (p.spawnProtect) { p.spawnProtect = false; p.invuln = 0; }
      p.rig?.play?.(e.clip || 'attack2', { once: true, fade: 0.1 });
      // 远端专属技能音（2026-12-14 返工版）：只读 arenaSkill 事件，不加消息字段。
      // 大招沿用 ARENA_ULT_SFX 那条演出音，避免两条大招音叠在一起。
      if (e.skillId && !e.ult) {
        const remoteSfx = `pvp_${p.characterId}_${e.skillId}`;
        if (audio.isSfxReady(remoteSfx)) this.#remoteArenaSfx(remoteSfx, p, 0.5);
      }
      // 远端技能也补一个起手特效（char* 已预载，不会静默失败）
      const skill = e.ult ? p.ult : p.skills?.find((s) => s.id === e.skillId);
      // 旧表技能 fx 是字符串；竞技场新表是对象，别把对象丢给 Effects.play
      const fxName = typeof skill?.fx === 'string' ? skill.fx : (e.ult ? 'charBlow15' : null);
      if (fxName) {
        this.fx?.play?.(fxName, p.footPos.x, 1.5, p.footPos.z,
          skill?.fxScale || 1.0, skill?.color);
      }
      // 新口径技能：命中帧的第二条消息（rel=1）负责收招动作 + 弹道/落点视觉。
      // 这里只复现表现，伤害由 arenaDmg 到受击方权威端结算，客机绝不二次扣血。
      // E1：雪球不在角色技能表里，按 id 特判回退到通用 ARENA_SNOWBALL。
      const ab = e.skillId === ARENA_SNOWBALL.id
        ? ARENA_SNOWBALL
        : (e.skillId ? (arenaSkillsFor(p.characterId) || []).find((a) => a.id === e.skillId) : null);
      if (ab && !e.rel && ab.fx?.cast) {
        this.fx?.play?.(ab.fx.cast, p.footPos.x, 1.0, p.footPos.z, 1.6, ab.fx?.tint ?? null);
      }
      if (ab?.id === ARENA_SNOWBALL.id && !e.rel) {
        const dir = { x: Number(e.dirX) || 0, z: Number(e.dirZ) || 1 };
        this.#spawnArenaBolt(p, ab, {
          dir, len: Number(e.len) || ARENA_SNOWBALL.aim.range, dmg: 0,
        }, true);
      }
      if (ab && e.rel) {
        const dir = { x: Number(e.dirX) || 0, z: Number(e.dirZ) || 1 };
        if (ab.hit?.resolve === 'travel') {
          // 扇形散射 / 蓄力长度都按发送端字段复现，客机看到的箭与本体一致
          const fan = ab.aim?.fan;
          const n = fan && fan.count > 1 ? Math.max(1, Math.min(5, Math.round(fan.count))) : 1;
          const baseA = Math.atan2(dir.x, dir.z);
          const spread = Number(fan?.spread) || 0;
          for (let i = 0; i < n; i++) {
            const off = n > 1 ? ((i - (n - 1) / 2) * spread * Math.PI) / 180 : 0;
            const a = baseA + off;
            this.#spawnArenaBolt(p, ab, {
              dir: { x: Math.sin(a), z: Math.cos(a) },
              len: Number(e.len) || undefined,
              dmg: 0,
            }, true);
          }
        } else if (ab.hit?.resolve === 'delay') {
          this.#spawnArenaZone(p, ab, {
            dir, ax: Number(e.ax) || p.footPos.x, az: Number(e.az) || p.footPos.z,
          }, true);
        } else if (Number.isFinite(e.ax)) {
          if (ab.aim?.mode === 'target' && ab.fx?.lock) {
            this.fx?.play?.(ab.fx.lock, e.ax, 1.0, e.az, 1.6, ab.fx?.tint ?? null);
          }
          this.#arenaImpact(ab, e.ax, e.az, 1.9);
        }
      }
      // 远程普攻：按发送端前摇延迟出箭（客机不结算伤害，只看到箭飞过去）
      if (e.skillId === 'basic' && Number.isFinite(e.tx)
        && p.panel?.attack?.type !== 'melee') {
        this.pendingShots.push({
          t: Number(e.wd) || 0, from: p, tx: e.tx, tz: e.tz,
        });
      }
      if (Number.isFinite(e.tx)) {
        const profTx = this.#fxProfile(null, p);
        const txFx = {
          shadow: 'fxDark2', frost: 'fxIceShards', blade: 'charSlash12',
          holy: 'charCure3', gold: 'charMagicHeal',
        }[profTx.element] || 'charSlash12';
        this.fx?.play?.(txFx, e.tx, 1.4, e.tz, 0.55, profTx.tint);
        this.skillFx?.hitShape?.(this.#hitShapeFor(profTx.element, 'physical'), {
          x: e.tx, y: 1.3, z: e.tz, color: profTx.tint, scale: 0.7,
        });
      }
      return;
    }
    if (e.t === 'arenaEnd') {
      if (this.endNotified) return;
      this.endNotified = true;
      this.matchWinner = e.winnerId || null;
      this.endReason = e.reason || 'kills';
      this.endWinnerTeam = e.winnerTeam || null;
      this.phase = 'matchEnd';
      this.#notifyEnd(e.winnerId || null, e.scores || []);
    }
  }

  // ---------------------------------------------------------------- 清理

  dispose() {
    this.#unbindPointer();
    this.#unbindNavGuard();
    this.#unbindGrowthKeys();
    this.#unbindSkillBar();
    this.shopUi?.destroy?.();
    this.shopUi = null;
    this._shopHoverEl?.remove();
    this._shopHoverEl = null;
    try { document.getElementById('arena-shop-hover-style')?.remove(); } catch { /* 无 DOM */ }
    try { document.getElementById('arena-shop-hint')?.remove(); } catch { /* 无 DOM */ }
    this.shopOpen = false;
    if (this.growthHud) { this.growthHud.el.remove(); this.growthHud = null; }
    try { document.getElementById('arena-growth-style')?.remove(); } catch { /* 无 DOM */ }
    this.moveGoal = null;
    if (this.rangeRing) {
      this.rangeRing.geometry?.dispose?.();
      this.rangeRing.material?.dispose?.();
      this.scene?.remove?.(this.rangeRing);
      this.rangeRing = null;
    }
    // 局部顿帧：离场必须把攻击者动画时钟还原，否则换模式后该角色永久慢动作
    if (this.freezeRig?.mixer) this.freezeRig.mixer.timeScale = 1;
    this.freezeRig = null;
    if (this.killSlowRig?.mixer) this.killSlowRig.mixer.timeScale = 1;
    this.killSlowRig = null;
    this.killSlowT = 0;
    this.freeze = 0;
    this.skillFx?.clear?.();
    // 竞技场新口径技能：清地面延迟圈 / 飞行弹道，避免换模式后残留
    for (const z of this.arenaZones) {
      if (z.ring) {
        this.scene?.remove?.(z.ring);
        z.ring.geometry?.dispose?.();
        z.ring.material?.dispose?.();
      }
    }
    this.arenaZones.length = 0;
    this.arenaBolts.length = 0;
    this.skillProjectileFx?.dispose?.();
    this.skillProjectileFx = null;
    // 护盾包围圈（玲珑）：换模式必须逐玩家销毁，避免残留绿色球壳
    for (const p of this.players.values()) {
      if (p._shieldFx) { p._shieldFx.dispose(); p._shieldFx = null; }
    }
    // 指向指示器：换模式时一并清掉，避免残留半透明面片
    if (this.aimFx) {
      this.scene?.remove?.(this.aimFx.group);
      this.aimFx.group?.traverse?.((o) => {
        o.geometry?.dispose?.();
        // 贴图走 GroundIndicators 的共享缓存，这里只释放材质
        o.material?.dispose?.();
      });
      this.aimFx = null;
    }
    this.dmgFx?.destroy?.();
    this.dmgFx = null;
    this.hitFxTimes.length = 0;
    this.lane?.dispose();
    this.lane = null;
    if (this.lockRing) {
      this.scene.remove(this.lockRing);
      this.lockRing.geometry?.dispose?.();
      this.lockRing.material?.dispose?.();
      this.lockRing = null;
    }
    if (this.moveMarker) {
      this.scene.remove(this.moveMarker.group);
      this.moveMarker.arrowGeo?.dispose?.();
      this.moveMarker.mat?.dispose?.();
      this.moveMarker = null;
    }
    this.moveMarkerT = 0;
    if (this.towerWarn) {
      this.scene.remove(this.towerWarn.group);
      this.towerWarn.group.traverse((o) => {
        if (o.geometry && o.geometry !== this.towerWarn.triGeo) o.geometry.dispose?.();
        if (o.material) o.material.dispose?.();
      });
      this.towerWarn.triGeo?.dispose?.();
      this.towerWarn = null;
    }
    if (this.introEl) {
      this.introEl.remove();
      this.introEl = null;
    }
    if (this.vignetteEl) {
      this.vignetteEl.remove();
      this.vignetteEl = null;
    }
    try { document.getElementById('arena-vignette-style')?.remove(); } catch { /* 无 DOM */ }
    if (this.lowHpEl) {
      this.lowHpEl.remove();
      this.lowHpEl = null;
    }
    try { document.getElementById('arena-lowhp-style')?.remove(); } catch { /* 无 DOM */ }
    if (this.snowballHud?.el) {
      this.snowballHud.el.remove();
      this.snowballHud = null;
    }
    try { document.getElementById('arena-snowball-style')?.remove(); } catch { /* 无 DOM */ }
    document.body?.classList?.remove('intro-on');
    for (const bar of this.hpBars.values()) {
      this.scene.remove(bar.spr);
      bar.spr.material?.dispose?.();
      bar.tex?.dispose?.();
    }
    this.hpBars.clear();
    this.footShadows.removeFromParent();
    this.footShadows.geometry.dispose();
    this.footShadows.material.map.dispose();
    this.footShadows.material.dispose();
    this.footShadows.dispose();
    // 草丛淡出/隐藏是临时表现，离场必须还原，否则换模式后角色仍透明/不可见
    for (const p of this.players.values()) {
      p.rig?.setStealth?.(0);
      p.rig?.show?.();
    }
    this.players.clear();
    for (const boat of this.boats?.values?.() || []) {
      boat.setVisible?.(true);
      if (boat.label) boat.label.visible = true;
    }
    if (this.input) {
      this.input.skillMode = false;
      this.input.itemMode = false;
      this.input.bossItemMode = false;
    }
  }
}
