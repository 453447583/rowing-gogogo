import { astralMap, crystal, decal, bandGeometry, runeBand } from './AstralArt.js';
import * as THREE from 'three';
import { BOSS_ITEM_DEFS, ItemBoxField } from './Items.js';
import { Boss, bossTelegraphSeconds, loadMonsterModel, instantiateMonsterModel } from './Boss.js';
import { SkillFx } from './SkillFx.js';
import { InfernoTrial } from './InfernoTrial.js';
import { StormTrial, RODS } from './StormTrial.js';
import { StormHarbor } from './StormHarbor.js';
import { realms, RealmTrial } from './RealmTrial.js';
import { RealmScenery } from './RealmScenery.js';
import { PartyCharge } from './PartyCharge.js';
import { InfernoShrine } from './InfernoShrine.js';
import { BoatWeapons } from './BoatWeapons.js';
import { makeSlashArcTexture } from './Textures.js';
import { waveHeight } from '../utils/waves.js';
import { DamageNumbers } from '../ui/damageNumbers.js';
import { audio, bossSkillSfx, itemSfxName } from '../audio/AudioEngine.js';
import { skillHitSfx } from '../audio/hitSfxManifest.js';
import {
  BOSSES, BOSS_LEVELS, BOSS_MINIONS, BOSS_ITEM_BEHAVIOR,
  ARENA_ITEM_SPOTS, BOSS_REVIVES, PLAYER_MAX_HP, PLAYER_RESCUE_WINDOW,
  PLAYER_INVULN_TIME, BOSS_HIT_KNOCKBACK, BOSS_HIT_STUN, BOSS_RAM_BASE,
  BOSS_RAM_NITRO_MULT, MAX_ACTIVE_MINIONS, MINION_WAVE_INTERVAL,
  MINION_DROP_BOX_MIN, getBossDifficulty, gradeStage,
  BOSS_LANE, BOSS_PHASE2_RATIO, BOSS_TRAP_ITEMS, BOSS_THUNDER, BOSS_HEAL_PACK,
  BOSS_VORTEX_CHASE, BOSS_FIRE_CORE, BOSS_FIRE_CORE_SPIKES, BOSS_PACE, BOSS_SKILLS,
  BOSS_SAFE_RING, BOSS_CORE_WAVE, BOSS_PORTAL, BOSS_STAGGER,
  BOSS_CHARGE, BOSS_BLOOD_ALTAR, BOSS_PRESSURE, BOSS_CLOSE_PUNISH } from '../data/bosses.js';
import { getBossTheme } from '../data/bossThemes.js';
import { getBossAura } from '../data/bossAuras.js';
import { getGlowTexture } from './BossAura.js';
import { BOAT_DRIVER_SEATS, DEFAULT_CHARACTER_ID } from '../data/characters.js';
import { HERO_SKILLS, HERO_BOW_SKILLS, HERO_STAFF_SKILLS, HERO_WARLOCK_SKILLS, HERO_TANK_SKILLS, heroUltFor } from './HeroSkills.js';
import { ArrowFx } from './ArrowFx.js';
import { HeroShield } from './HeroShield.js';
import { createDitherFade, segPointDistSq } from './OcclusionFade.js';
import { buildCastTimeline, actionTime } from './HeroCast.js';
import { cloneProp } from './propLoader.js';

// 船体耐久：只在本机演出 / 切换判据里用，不动服务端权威的 hp 协议。
// 船体先掉完 → 角色下车用骨骼动作近战；再掉血才走原来的沉船/复活。
const VEHICLE_HP = Math.round(PLAYER_MAX_HP * 0.55);
const FOOT_ATTACK_DAMAGE = 18;
const FOOT_ATTACK_CD = 1.0;
const FOOT_SKILL_DAMAGE = 48;
const FOOT_SKILL_CD = 6;
// 2026-12-08 用户口径：弓手 / 药师 / 术士是远程职业，J/K 不该和女剑士一样贴脸。
// 只改判定距离与演出 dist，伤害 / CD / 动作都不动。
const FOOT_RANGE_BY_HERO = {
  girl01:   { attack: 14, skill: 18 },
  boy01:    { attack: 24, skill: 28 },
  yaoshi01: { attack: 22, skill: 26 },
  shushi01: { attack: 22, skill: 24 },
  // 磐盾是剑盾近战：普攻/技能判定都收短，靠格挡与冲锋贴脸打。
  tank01:   { attack: 4.5, skill: 12 },
};
function footRanges(heroId) {
  return FOOT_RANGE_BY_HERO[heroId] || FOOT_RANGE_BY_HERO.girl01;
}
// 女剑士命中冲击（2026-12-11 夸张档）：强度传给 PostFx.pulseImpact，顿帧直接写 hitStop。
// 集中在常量里，手感要再调只改这 6 个数，不用翻命中函数。
const IMPACT_GIRL_SKILL = 0.85;     // 1~6 技能普通刀
const IMPACT_GIRL_FINISHER = 1.0;   // 1~6 技能末刀
const IMPACT_GIRL_ULT = 1.25;       // 大招终结一击（pulseImpact 上限）
const STOP_GIRL_SKILL = 0.14;       // 普通刀顿帧（原默认 0.04）
const STOP_GIRL_FINISHER = 0.22;    // 末刀顿帧
const STOP_GIRL_ULT = 0.35;         // 大招顿帧（原 0.18）
// 2026-12-11 扩展：其他职业只给「单次爆发」招式，连射/短 CD/治疗一律不加。
// 强度 0.9=中档、1.2=强档；女剑士走上面的专用常量（末刀另算）。
const IMPACT_BY_SKILL = {
  // 男弓：贯穿蓄力、跃起星陨、影袭爆发；连珠箭/元素箭不加
  pierceShot: 0.9, starfall: 1.2, shadowArrow: 0.9,
  // 药师：炽焰球爆裂、翠光环大范围、圣光裁决终结；治疗/灵光弹不加
  fireball: 0.9, holyNova: 0.9, judgmentBeam: 1.2,
  // 术士：杖刃横扫、业火挥击、暗影新星（格挡反击）、厄运诅咒；飞行体小招不加
  curseField: 0.9, staffCleave: 0.9, emberSweep: 0.9, shadowNova: 1.2,
  // 磐盾：震地盾砸、破阵冲锋、裂甲横扫三个重伤招式；盾击(短CD)/铁壁/守护号令不加
  tankQuake: 0.95, tankCharge: 0.9, tankCleave: 0.85,
};
const IMPACT_STOP_MID = 0.13;
const IMPACT_STOP_STRONG = 0.28;
// 五角色 0 键大招：命中帧全部有冲击，女剑士最重
const ULT_IMPACT = {
  girl: { strength: IMPACT_GIRL_ULT, stop: STOP_GIRL_ULT },
  boy: { strength: 1.2, stop: 0.3 },
  healer: { strength: 1.2, stop: 0.3 },
  warlock: { strength: 1.2, stop: 0.3 },
  tank: { strength: 1.2, stop: 0.3 },
};
// 下车角色与 BOSS 模型的贴身间隙（角色水平轮廓 ~0.9m）。
// 阻挡圈 = BOSS radius + 这个间隙；只管「人不能进」，不影响剑的命中距离。
const FOOT_BOSS_GAP = 0.9;
// 下车角色的水平轮廓半径（人物模型最宽处约 0.9m）：
// 外圈栅栏的碰撞必须再往里让出这一段，否则人物半个身子会插进栅栏里。
const FOOT_BODY_RADIUS = 0.9;

export function bossHitRadius(player, padding = 0) {
  if (player.onFoot) return FOOT_BODY_RADIUS;
  return Math.max(2.5, player.boat.def?.hull?.length || 4.5) * 0.46 + padding;
}
const FOOT_SCALE = 2.1;
// 下车基础循环姿态：10Hz party 快照里的 fp 落到这些值时循环播放；
// 其余（slash_*/attack*/hit/jump…）是一次性动作，只在 fp 切换那一下播一遍。
const FOOT_BASE_POSES = new Set(['walk', 'run', 'idle', 'sit', 'standStill', 'strafeLeft', 'strafeRight', 'fly']);
// 角色移动 / 跳跃手感（2026-12-05 用户反馈：静止踏步不对 + 移动想再快一点点）
// 动画循环仍是 walk/run 原骨骼，不改片段；只把位移 6.0→6.8（+13%），
// 步频上限仍 2.0，避免回到「快进」观感。静止用 Blender 重建的 standStill。
// FOOT_JUMP_VY 保持 7.9（跳跃高度 1.73m，用户认可）。
const FOOT_SPEED = 6.8;
const FOOT_TURN = 3.1;
const FOOT_JUMP_VY = 7.9;
const FOOT_GRAVITY = 18;
const FOOT_GROUND_Y = 0.28;
// 临时验收开关（2026-12-08）：取消四角色究极大招的解锁条件，方便直接按 0 试横幅动画。
// 用户说「开启」时把 true 改回 false 即可恢复正式条件（每关一次的限制保持不变）。
const HERO_ULT_FREE_TEST = true;
// F 协同大招全程无敌（2026-12-11 用户口径：演出结束前谁都不能动）：
// 1.0s 预备窗口 + 0.15s 统一延迟 + 3.0s 过场 + 1.0s 起手 + 1.6s 光束 + 爆点收尾，
// 再叠加命中慢镜（0.35x）会把实际墙钟时间拉到 7s+，所以无敌给到 7.6s。
const TEAM_ULT_INVULN = 7.6;

/**
 * 交付包 1/2 已落库的大招音效（2026-12-14），按**大招技能 id** 登记。
 * 不按角色 id 登记：竞技场樱桃大招是 `ultWanJian`（另一条素材，还没到），
 * 按角色查会把 PVE 的「雷狱一闪」错配过去，听感会串味 —— 查不到就静默。
 */
const HERO_ULT_SFX_BY_ID = {
  ultThunderPrison: 'hero_ult_girl01',
  ultMeteorArrow: 'hero_ult_boy01',
  ultThousandBloom: 'hero_ult_yaoshi01',
  ultBloodMoon: 'hero_ult_shushi01',
  ultAegisBastion: 'hero_ult_tank01',
};
// F 协同演出统一延迟：房主广播后各端都等这一小段再开场，
// 让所有客户端（含房主）的过场/起手/收势落在同一时间点附近。
const TEAM_ULT_START_LEAD = 0.15;
// 2026-12-14 交付包 2/2：25 条角色语音（A 大招 / B 协同 / C 受击三档），台词表见
// docs/新角色技能图标-音效-语音缺口清单-2026-12-14.md §4。只有这 5 位有录音，
// 别的 id（含 AI 陪练的临时 id）一律静默，不猜 key。
const VOICE_CHARS = new Set(['girl01', 'boy01', 'yaoshi01', 'shushi01', 'tank01']);
// B 协同全端齐播的错峰步长：5 句同时说话会糊成一团，按 80ms 依次进入
// （台词素材本身 0.9~1.8s，80ms 步长既听得出「几个人一起喊」又不会拖成长龙）。
const TEAM_ULT_VOICE_STEP = 0.08;
// 演出锁定总时长（从开场算起）：3.0 过场 + 1.0 抬手 + 1.6 光束 + 余量；
// 实际收势时由 #endTeamUltCast 再补 0.55s 让最后一层爆点淡出。
const TEAM_ULT_SHOW_LOCK = 5.95;
// Shift 闪避：0.4s 无敌 + 原地前滚骨骼动作；位移 4.2m 由代码按方向驱动。
// CD 1.1s 防止连续 Shift 变成另一种脸滚键盘；无方向输入时默认远离 BOSS 后撤。
const FOOT_DODGE_TIME = 0.4;
const FOOT_DODGE_CD = 1.1;
const FOOT_DODGE_DIST = 4.2;
// 完美闪避（2026-12-13 用户口径，只加在怪物 / 海克斯两个 PVE 模式）：
// BOSS 技能命中前 0.2s 内按下闪避且人还在危险范围里 → 判定成功，
// 0.6 秒内暴击率 +25%（命中伤害 ×1.5）、移速 +15%，并给残影 / 专属音效 / HUD 提示。
const PERFECT_DODGE_WINDOW = 0.2;
const PERFECT_DODGE_TIME = 0.6;
const PERFECT_DODGE_CRIT = 0.25;
const PERFECT_DODGE_CRIT_MUL = 1.5;
const PERFECT_DODGE_SPEED = 0.15;
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { DeathBurst } from './DeathBurst.js';
import { awardHexPoints } from './HexPoints.js';
import { getWeather } from '../data/maps.js';
import {
  buildRunPlan, mergeMods, combineMods, makeRng, pickWeightedCard, sanitizeHexEntry,
  HEX_CORES, HEX_RULES, HEX_HAZARDS, HEX_EVENTS, HEX_CARDS, HEX_PREFIXES,
  HEX_CARD_MAX_STACKS, HEX_VARIANTS, HEX_ARENAS, HEX_RELICS,
  HEX_SYNERGIES, matchHexSynergies, HEX_HARD_MECH_MIN_STAGE,
  getHexWeatherEffect, getHexVariant, HEX_AIM_SPREAD_DIFF, HEX_ENDLESS_SCALE_FROM,
  HEX_ENDLESS_EXP_STEPS, HEX_ENDLESS_HP_LINEAR, HEX_ENDLESS_DMG_LINEAR,
  HEX_BOSS_PORTRAIT, HEX_FORMATIONS,
  HEX_MUTATIONS, HEX_MUTATION_MAX_STACKS, HEX_MUTATION_CATEGORIES, hexMutationTier, getHexMutation,
} from '../data/hexRun.js';

// BOSS 开场运镜整体放慢 1.45 倍：原版 5.6s 里有一段 70m 的俯冲，
// 对晕 3D 的玩家太冲。每段再套 smoothstep，起停不顿挫。
const BOSS_INTRO_TIME_SCALE = 1.45;
// 死亡结算时间轴（2026-11-24 用户口径）：
// BOSS 倒下 → 死亡演出播满 5s → 弹评分 → 评分展示 5s → 收起后空 1.5s
// → 海克斯三选一（选完才升传送门）/ 普通模式直接升传送门。
const DEATH_FX_TIME = 5;
const RESULT_PANEL_TIME = 5;
const RESULT_GAP_TIME = 1.5;
const RESULT_CARD_DELAY = DEATH_FX_TIME + RESULT_PANEL_TIME + RESULT_GAP_TIME;
// 阵型 GLB 按海域调色：1 火山（暖）/ 2 珊瑚（原色）/ 3 港口（锈）/ 4 冰海（冷）
const FORMATION_TINTS = { 1: 0xffb08a, 2: 0xffffff, 3: 0xc9b49a, 4: 0xbfe0ff, 6: 0xffd77a };
// 腾空时能免疫的技能类型（只限"贴地"的震击/水墙/棋盘/裂谷，激光与追踪弹照常命中）
const AIR_DODGE_KINDS = new Set(['slam', 'ground', 'geyser', 'wave', 'grid', 'rift']);

const minionModelCache = new Map();
function loadMinionModel(url) {
  if (!minionModelCache.has(url)) {
    const p = loadMonsterModel(url);
    // 与 loadMonsterModel 同理：失败不缓存，下一次召唤还能重新加载
    p.catch(() => {
      if (minionModelCache.get(url) === p) minionModelCache.delete(url);
    });
    minionModelCache.set(url, p);
  }
  return minionModelCache.get(url);
}
// 调试句柄：动画合并是静默的，缺一集只表现为"怪不播攻击/施法"。
// 无头验收里直接拿它把某个 GLB 的 clip 列出来，不用进关等召唤。
if (typeof window !== 'undefined') window.__loadMonsterModel = loadMonsterModel;

const ITEM_IDS = Object.keys(BOSS_ITEM_DEFS);
// 怪物模式的船速倍率：赛道极速（28~36 m/s）在 92m 竞技场里几乎一眨眼就穿过，
// 整体降速才能看清弹道、靠走位躲技能（艇型数值不动，竞速模式不受影响）。
const BOSS_SPEED_SCALE = 0.6;
// 相机水平朝向缓存（每帧算世界方向，避免反复 new）
const CAM_FWD = new THREE.Vector3();
// 召唤小怪头顶血条的画布尺寸；Vec3 用于每帧算相机距离，复用避免 GC
const MINION_BAR_W = 256;
const MINION_BAR_H = 48;
const MINION_BAR_V = new THREE.Vector3();
// 伤害飘字投影用的临时向量（每帧都不新建对象）
const _dmgV = new THREE.Vector3();
const _warnV = new THREE.Vector3();

/** 圆角矩形路径：用 arcTo 手搓，不用较新的 ctx.roundRect，老浏览器也能画出来 */
function roundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 玩家道具的弹道外观：所有攻击/控制类道具都从船头射出，命中 BOSS 才结算，
// 不再“隔着半个场地凭空贴在 BOSS 身上炸”。
// 道具弹道外观：**全部走 effekseer**（飞行体本身就是一段特效，跟着坐标走）。
// 以前每个弹道都是"小球 + 2.1 倍白色光晕球壳 + 手搓拖尾线"，
// 那一层白圈就是玩家说"丑"的东西，已经整段删掉。
const ITEM_SHOTS = {
  bomb: { fx: 'toonWater', speed: 46 },
  mine: { fx: 'mine', speed: 40 },
  missile: { fx: 'missile', speed: 62 },
  fish: { fx: 'ribbonTail', speed: 48 },
  vortex: { fx: 'bubble', speed: 38 },
  ink: { fx: 'ink', speed: 40 },
  decoy: { fx: 'decoy', speed: 42 },
  bubble: { fx: 'pudding', speed: 42 },
  weakspot: { fx: 'itemBeam', speed: 58 },
  // 2026-11-13 新增（rvortex / octopus / magnet 已从 BOSS 池摘除，对应条目一并删掉）
  harpoon: { fx: 'fxHarpoonFly', speed: 72 },
  barrage: { fx: 'toonWater', speed: 44 },
  thunderrod: { fx: 'fxThunderFly', speed: 66 },
  // 2026-11-22：寒冰牢笼 = 冰晶拖尾飞行体（ef_ice03，官方素材里最小的那套冰）
  // 2026-11-22：方向转换器（tide）已从怪物/海克斯池删除，条目一并删掉
  icecage: { fx: 'itemBeam', speed: 52 },
};
const DEFAULT_SHOT = { fx: 'itemBeam', speed: 46 };
// 持续判定的节奏：喷火/横扫/冲锋不再是"判定帧那一下"，而是在 0.95 秒的喷射窗口里
// 每 0.15 秒横扫一次，同一个玩家 0.45 秒内最多吃一次（每跳 = 原伤害 × 60%）。
// 这样"火焰明明扫到身上却没掉血"就不会再出现。
const SKILL_DPS_WINDOW = 0.95;
const SKILL_DPS_INTERVAL = 0.15;
const SKILL_DPS_TICK = 0.6;
const SKILL_HIT_CD = 0.45;
// 赛艇不准穿过 BOSS：以 BOSS 为圆心至少留 6m（约等于船头到 BOSS 身前 5~6m）
const BOSS_BODY_KEEP = 6;
// 技能命中船身时的爆点颜色（按元素区分，喷火是橙、冰是浅蓝、雷是冷白、水是青）
const SKILL_HIT_COLOR = {
  fire: 0xff8a3a, ice: 0x9fe8ff, thunder: 0xbfd4ff, water: 0x74d7ff, blood: 0xff3a5c,
  holy: 0xffe08a,
};
// 伤害来源标签：阵亡界面 / 结算的承伤排名靠它回答“我到底是被什么打死的”
// icon 是可选覆盖：第 5 关 7 招的 visual 仍是 blood（红圈预警要看得出危险），
// 但语义是圣光，所以数据里给 skill.icon='holy'，这里优先用它。
const SKILL_SRC_ICON = {
  fire: '🔥', ice: '❄', thunder: '⚡', water: '🌊', blood: '🩸',
  // 圣光没有对应 emoji，用 ✦（TOAST_ICON 里映射到 105_sk_holy.png）
  holy: '✦',
  // 第六关 7 招各有专用图标：单字符 token 交给 TOAST_ICON 换 PNG
  skSeraphAmbush: '①', skSeraphGrab: '②', skSeraphSeal: '③',
  skSeraphOrbs: '④', skSeraphClones: '⑤', skSeraphRings: '⑥', skSeraphBrand: '⑦',
  skSeraphSunfall: '⑧',
};
// 第六关专属事件音分流；未配置的 BOSS / 事件继续走原通用音
const BOSS_EVENT_SFX = {
  abyss_herald: { roar: 'boss_herald_roar', death: 'boss_herald_death' },
  seraph_ascendant: {
    roar: 'boss_seraph_roar', death: 'boss_seraph_death',
    warn: 'boss_seraph_warn', phase: 'boss_seraph_phase', half: 'boss_seraph_halfphase',
  },
};
function bossEventSfx(bossId, event, fallback) {
  return BOSS_EVENT_SFX[bossId]?.[event] || fallback;
}
function skillSource(skill) {
  if (!skill) return '未知来源';
  const key = SKILL_SRC_ICON[skill.icon] ? skill.icon : skill.visual;
  return `${SKILL_SRC_ICON[key] || '👹'} ${skill.name || skill.id || 'BOSS 技能'}`;
}
// 受击姿态兜底：少数老调用点没有 skill 对象可传，只能从伤害来源文案反推。
// 技能主链路（#resolveSkill / 落雷 / 漩涡 / 海克斯落区）都显式传 hitKind，这里只补漏。
function hitKindFromSource(src) {
  if (!src) return null;
  if (/落雷|静电|雷霆|闪电/.test(src)) return 'shock';
  if (/喷火|熔岩|焚风|陨石|火圈/.test(src)) return 'burn';
  if (/霜雪|冰封|寒霜/.test(src)) return 'frost';
  if (/漩涡|吸取/.test(src)) return 'vortex';
  if (/泉涌|水柱|泡泡/.test(src)) return 'bubble';
  if (/跳劈|雷锤|裂地/.test(src)) return 'launched';
  if (/暗影|缠触/.test(src)) return 'grab';
  if (/铁钉/.test(src)) return 'zoneFire';
  if (/毒雾/.test(src)) return 'zonePoison';
  if (/尖刺/.test(src)) return 'zoneSpike';
  return null;
}

// 海克斯前 4 层难度缓冲：BOSS 血量 / 伤害按层数递减，第 5 层回到 1.0 正式起难
function hexEarlyScale(stage) {
  if (stage >= 5 || stage < 1) return 1;
  return [0.85, 0.9, 0.95, 1][stage - 1] || 1;
}

// 受击抖动的时长（秒）：和 Boat 里的衰减共用同一个基准
const HIT_SHAKE_TIME = 0.34;
// 场地落区参数（熔岩柱 + 海克斯新增的落石/毒雾/尖刺共用一套更新循环）。
// dot = 秒/跳，有 dot 的落区在存续期间反复伤害；否则只在生效瞬间结算一次。
// 只有熔岩柱保留手搓柱体（原本就有）；新增危险物的预警之外全部走 Effekseer。
const HAZARD_ZONE = {
  lava: { r: 4.4, warn: 1.15, life: 1.05, dmg: 26, source: '🌋 熔岩柱', ring: 0xff5a1e },
  // 落石要等石头砸到水面（0.35s）才算命中，尖刺同理等它出水
  rockfall: { r: 4.2, warn: 1.05, life: 1.1, hitDelay: 0.35, dmg: 24, source: '🪨 落石', ring: 0xff3b2a },
  poison: { r: 6.2, warn: 0.9, life: 5.4, dmg: 9, dot: 0.9, source: '☠ 毒雾', ring: 0xff3b2a },
  spike: { r: 3.4, warn: 0.85, life: 1.5, hitDelay: 0.25, dmg: 30, source: '🔺 尖刺', ring: 0xff3b2a },
  // 第四批：陨石雨 —— 落点更少、圈更大、伤害更高，表现仍用 Effekseer 陨石
  meteor: { r: 5.0, warn: 1.3, life: 1.1, hitDelay: 0.45, dmg: 34, source: '☄ 陨石', ring: 0xff3b2a },
};

/**
 * 赛艇的椭圆支撑半径（与 Game.js 的 boatCollisionRadius 同一套算法）。
 * 技能判定必须算上船体本身，否则"火焰烧到船头、船心还在圈外"就会漏判。
 */
function boatHullRadius(def, heading = 0, nx = 1, nz = 0) {
  const length = Math.max(2.5, def?.hull?.length || 4.5) * 0.46;
  const width = Math.max(1.2, def?.hull?.width || 1.8) * 0.55;
  const forward = nx * Math.sin(heading) + nz * Math.cos(heading);
  const lateral = nx * Math.cos(heading) - nz * Math.sin(heading);
  return Math.hypot(length * forward, width * lateral) + 0.12;
}

/** 船与船之间“物理接触”的判定距离：两艘船支撑半径之和 */
function boatContactDistance(a, b) {
  const dx = a.pos.x - b.pos.x;
  const dz = a.pos.z - b.pos.z;
  const d = Math.hypot(dx, dz);
  const nx = d > 0.001 ? dx / d : 1;
  const nz = d > 0.001 ? dz / d : 0;
  return boatHullRadius(a.def, a.heading, nx, nz) + boatHullRadius(b.def, b.heading, -nx, -nz);
}

// 符文六角阵贴图（取自 M_Magic2Holy）：第二关安全圈和过关传送门共用一份，
// 只解码一次。共享纹理不跟着单个 mesh 销毁。
let runeTexShared = null;
function runeTexture() {
  if (!runeTexShared) {
    runeTexShared = new THREE.TextureLoader().load('/effects/M_Magic2Holy/circle4.png.png');
    runeTexShared.colorSpace = THREE.SRGBColorSpace;
    runeTexShared.anisotropy = 4;
  }
  return runeTexShared;
}

/**
 * 打 BOSS 的方向映射：把键盘输入换算成“屏幕方向”。
 * 屏幕上 = 冲向怪物，下 = 后退，左/右 = 绕怪物横移。
 * (fx, fz) 是 BOSS → 船的 XZ 单位方向（也就是“画面下”的方向）。
 * 屏幕上 = -f，屏幕右 = (fz, -fx)，屏幕左 = (-fz, fx)。
 * 返回世界方向单位向量与推进强度。
 */
export function bossDriveVector(throttle, steer, fx, fz) {
  // throttle>0 冲向 BOSS（-f）；steer>0 是 A 键 = 屏幕左
  const mx = -fx * throttle - fz * steer;
  const mz = -fz * throttle + fx * steer;
  const len = Math.hypot(mx, mz);
  if (len < 1e-4) return { x: 0, z: 0, mag: 0 };
  return { x: mx / len, z: mz / len, mag: Math.min(1, len) };
}

// 怪物模式总控：关卡流程、玩家血量、道具、小怪、结算。
export class BossMode {
  /**
   * @param {object} opts
   * @param {THREE.Scene} opts.scene
   * @param {object} opts.fx Effects
   * @param {object} opts.net NetClient
   * @param {Function} opts.onToast
   * @param {Function} opts.onWeather (weatherId) => void
   * @param {Function} opts.onCutscene ({ stage, level, boss }) => void
   * @param {Function} opts.onCutsceneEnd
   * @param {Function} opts.onStageResult (data) => void
   * @param {Function} opts.onVictory (data) => void
   * @param {Function} opts.onDefeat (data) => void
   */
  constructor(opts) {
    this.scene = opts.scene;
    this.fx = opts.fx;
    // 00GameDevs 的 Three.js 特效宿主（只做视觉层，不参与任何判定）
    this.webVfx = opts.webVfx || null;
    this.net = opts.net;
    this.myId = opts.myId;
    this.isHost = opts.isHost || opts.solo;
    this.solo = opts.solo;
    this.order = opts.order;
    this.boats = opts.boats;
    this.localBoat = opts.localBoat;
    this.input = opts.input;
    this.arena = opts.arena;
    // 水面引用：漩涡阵要把 6~7 个漩涡中心写进水面着色器
    this.water = opts.water || null;
    this.difficulty = getBossDifficulty(opts.difficulty);
    // 怪物模式的两个分支：classic = 现有闯关；hex = 海克斯（随机招式 + 随机计划）。
    this.variant = opts.variant === 'hex' ? 'hex' : 'classic';
    this.opts = opts;

    // ---------- 海克斯：本局随机计划 ----------
    // 房主生成 seed 与计划；客机只等 seed，再用同一个纯函数复现，
    // 两台机器永远得到同一套 BOSS 顺序/规则/危险物。
    this.hexPlan = null;
    // 深渊积分：整局只结算一次（通关/失败/领奖），避免重复加分
    this.hexPointsAwarded = false;
    this.hexPointsResult = null;
    // 本层天气的玩法效果（顺风 / 逆光 / 逆浪 / 白茫 / 月光）；展示用天气走 hexWeather getter
    this.hexWeatherFx = null;
    // P3 精英前缀（狂暴 / 冰封 / 贪婪 / 腐朽）；decay 的无敌用两个计时器
    this.hexPrefix = null;
    this.prefixInvulnT = 0;
    this.prefixInvulnCd = 0;
    this.hexWaiting = this.variant === 'hex' && !this.isHost;
    this.hexWaitT = 0;
    this.hexSyncT = 0;
    this.hexNeedSync = 0;
    this.hexEntry = null;
    // P4：深渊变体 / 场地修饰 / 深渊遗物 / 时间锚（全队共享，跨层保留）
    this.hexVariant = null;
    this.hexArena = null;
    this.hexRelics = [];
    this.timeAnchors = this.variant === 'hex' ? 1 : 0; // 海克斯开局送 1 枚（前 4 层缓冲）
    this.timeAnchorTier = 0;
    // 时间·回溯：每 10 秒记一次 BOSS 血量快照，时间锚触发时回退到这里
    this.rewindSnap = null;
    this.rewindSnapT = 10;
    this.hexMods = mergeMods([], []);
    this.hexCoreId = null;
    this.hexCore = null;
    this.hexCorePicked = false;
    this.hexCoreTimer = 0;
    this.hexCoreOptions = null;
    this.hexCardOffer = null;
    this.hexCardTimer = 0;
    this.hexCardRev = 0;       // 组队：卡组版本（重掷 +1），客机据此覆盖只读面板
    this.hexPendingPick = null; // 组队客机：结果比卡组先到时的暂存，收到卡组后立即落子
    this.hexCardsPicked = [];
    // P2 技能变异卡：本局累计层数（全队共享，只剩 id→层数）
    this.hexMutations = new Map();
    // 双发计数：每位玩家独立，每第 3 次施放触发一次
    this.mutCastCount = new Map();
    // 变异卡的延迟伤害 / 特效（回响、裂变、追踪、灼烧）由这里逐帧推进
    this.hexMutTimers = [];
    this.hexBuffs = new Map();
    this.hexEvents = [];
    this.hexEventT = 0;
    this.hexBerserkT = 0;
    this.hexBerserkBase = null;
    this.hexOfferStage = 0;
    // HUD 构筑快照缓存（stage/核心/卡牌/词缀变化时才重建）
    this.hexBuildCache = null;
    // 无尽层数成长倍率（第 5 层起 >1）
    this.endlessHpMul = 1;
    this.endlessDmgMul = 1;
    // 无尽面板正在等通关卡牌选完（避免替玩家选卡）
    this.endlessPending = false;
    // 玩家已选「继续挑战」，正在等这一层的三选一选完，选完就升去下一层的门
    this.endlessPendingPortal = false;

    this.players = new Map();
    this.myItems = [null, null, null];
    this.minions = [];
    // 小怪联机：房主给小怪发网络 id；客机的伤害先攒 0.1s 再批量上报房主结算
    this.minionNetId = 0;
    this.pendingMinionHits = new Map();
    this.minionHitTimer = 0;
    this.itemBoxes = [];
    this.boxField = null;
    this.damageByPlayer = new Map();
    // 结算统计（2026-12-13）：治疗量 / 救援次数与伤害分开记账，供结算 MVP 使用
    this.healByPlayer = new Map();
    this.rescueByPlayer = new Map();
    // 风险奖励：选了「强敌变体」的层号（0 = 本层没有变体）
    this.riskNextStage = false;
    this.hexRiskStage = 0;
    // 强敌变体的金卡保底：一次性标记，发完卡就清
    this.hexRiskCardPending = false;
    // 协同破盾：每枚核心最近一次伤害来源（2 秒内换人打同一枚 → 伤害 ×1.5）
    this.coopCores = new Map();
    this.totalDamage = 0;
    // 每关结算累计（终局面板要用）：被我上一次改统计时误删过一次，别动这行
    this.stageResults = [];
    this.phase = 'intro';
    this.stage = 1;
    this.introT = 0;
    this.introLen = 5.6 * BOSS_INTRO_TIME_SCALE;
    this.countdown = 3.999;
    this.clearT = 0;
    this.syncTimer = 0;
    this.lastSummonAt = -999;
    this.stageClearGrade = null;
    this.stageElapsed = 0;
    this.bossStatus = {
      slow: 0, blind: 0, root: 0, confuse: 0,
      silence: 0, reverse: 0, vulnerable: 0, confuseCast: 0, dive: 0,
      // 漩涡水泡：BOSS 专属浮空（只挡技能不挡伤害，见 Boss.js 的 liftY）
      bubble: 0,
      // 下车技能控制：冰封（Boss.freeze 的冰壳另算表现）/ 中毒（DoT 另算结算）
      frozen: 0, poison: 0,
      // 下车女近战：重伤（塌翼新形态）/ 挑飞（真离地）
      heavyWound: 0, launch: 0,
    };
    this.projectiles = [];
    this.bursts = [];
    // 小怪挥砍光弧（加色贴片，命中的那一瞬在身前立一片新月形爪痕）
    this.arcs = [];
    this.slashTex = null;
    // Effekseer 弹道用的自增键（playAttached 靠 key 停旧的）
    this.projSeq = 0;
    // 本机受击时叠在屏幕边缘的短促红闪（低血常驻由 HUD 自己算）
    this.hurtFlash = 0;
    this.shake = 0;
    // 机制伤害的专属弱反馈：屏幕边缘脉冲 + 轻抖 + 低频闷响（和普通受击区分）
    this.mechPulse = 0;
    // 震屏强度倍率（设置里的「镜头震动」由 Game 写进来）
    this.shakeScale = 1;
    this.hitStop = 0;
    // 近战命中的纯视觉击退：只偏移 boss.group，不改 boss.pos / 碰撞 / 联机权威。
    this.bossRecoil = null;
    this.lastImpact = null;
    this.camera = null;
    // 伤害飘字：逐字 PNG 拼字（霓虹电竞 C 方案），第一次命中时才建 DOM 层
    this.dmgFx = null;
    this.skillFx = new SkillFx(opts.scene);
    // 男角色箭矢飞行体：弓弦→BOSS 的物理弹道，命中回调里结算伤害。
    this.arrowFx = new ArrowFx(opts.scene, opts.fx);
    // 过量治疗护盾：纯 Three.js 绿色护罩（取代道具赛那颗 Barrior03 球）。
    // key = 玩家 id，value = HeroShield；盾值归零时由 #updatePlayers 统一销毁。
    this.heroShields = new Map();
    // DoT 毒池：uid -> { dps, left, tick }，毒箭命中后持续跳伤。
    this.dots = [];
    this.lane = null;
    this.freeMove = true;
    this.phase2Done = false;
    // 每关个性化玩法（第三十八轮）：棋盘雷 / 旋转激光 / 召唤门 / 裂隙喷发
    this.gridThunder = null;
    this.laserSweep = null;
    this.gateQueue = [];
    this.gateVisuals = [];
    // 难度递增：每 60 秒一层，pressureSteps 记录已叠层数
    this.pressureSteps = 0;
    this.summonIntervalScale = 1;
    // 近身反制：每艘船的独立冷却
    this.closeCd = new Map();
    this.halfDone = false;
    this.traps = [];
    // 第四关专属技能状态
    this.pull = null;          // 吸取：{skill,info,t,duration,hitCd}
    this.geyserWave = null;    // 水柱扩散浪：{skill,x,z,t,radius,hit:Set}
    this.lavaWaves = [];       // 熔岩海啸（可同时存在多道）：[{skill,x,z,heading,traveled,nextRow,hit}]
    this.flameSweep = null;    // 龙息扫射：{skill,t,duration,from,to,angle,hitCd,mesh}
    this.shadowZone = null;    // 暗影缠触：{skill,x,z,t,duration,nextTick,nextVisual}
    this.geyserFx = null;      // 扩散浪的视觉对象（和判定半径同源）
    this.geyserWarnRings = []; // 裂海泉涌：一圈圈向外亮起的红色地面预警
    // 第六关「圣翼裁决者」的机制实体（全部挂在世界坐标，换关注销）
    this.seraphOrbs = [];      // 裁决光球：{skill,x,z,y,targetId,t,life,mesh,...}
    this.seraphClones = null;  // 天使分身：{echoes:[{root,x,z,life,maxLife}],t,attacked,skill,authoritative}
    this.seraphRings = [];     // 圣光回廊：{skill,r,band,gap,spin,rot,mesh,t,duration,hitCd}
    this.seraphBrands = [];    // 圣痕：{id,t,delay,skill,detonated,mesh}
    this.seraphSealT = 0;      // 圣印读条剩余（只用于表现计时）
    this.seraphFxT = 0;        // 金色光球/光羽的补粒子节奏
    this.seraphRingHitCd = new Map(); // 回廊每次命中的共享冷却
    this.seraphFlight = null;  // 升天圣裁：Boss 抓着船一起升空的飞行曲线
    this.safePillar = null;    // 全屏大招的「安全柱」
    // 持续伤害窗口（喷吐/横扫/冲锋）
    this.hazards = [];
    // 延迟结算：跳劈落地后的余波（0.5 秒后才扫第二圈），
    // 和 hazards 分开是因为它必须“一次性”触发，不参与逐帧命中冷却
    this.delayedHits = [];
    // 龙鳞骤雨的多落点共享一份「同一招内冷却」：避免一轮骤雨在一个点上瞬间叠满伤害
    this.rainHitCd = new Map();
    // 周期性落雷（第 2 关起）：独立计时器 + 当前预警
    this.thunderT = 0;
    this.thunderWarn = null;
    // 追踪漩涡（第 1 关专属）：host 计时器 + 当前龙卷实体
    this.vortexT = 0;
    this.vortex = null;
    // 随机血包
    this.healPacks = [];
    this.healSpawnT = BOSS_HEAL_PACK.first;   // 距离下一次刷新还有多久（只有主机会走）
    // 火力核心（J 键强化道具）：场上最多一枚，计时刷新；overloadT 是本机的强化剩余时间
    this.fireCores = [];
    this.fireCoreT = 0;
    this.overloadT = 0;
    // 第二关专属：符文安全圈（半径随时间收缩）＋四枚能量核心波次
    this.safeRing = null;      // 有值时表示本关启用收缩火圈
    this.safeRingTick = 0;     // 圈外伤害结算计时
    this.safeRingMesh = null;  // 平铺水面的符文六角阵（贴 M_Magic2Holy 的贴图）
    // 第三关专属：电荷互斥（两船靠太近互相放电）
    this.chargePairs = new Map(); // "a|b" -> { hold: 蓄电秒数, cd: 冷却剩余 }
    this.chargeLine = null;       // 水面上那条折线电弧（纯表现，惰性创建）
    this.chargeToastT = 0;        // 放电提示的限流计时
    // 第四关专属：血祭祭坛
    this.bloodAltar = null;       // { x, z, t, life, prog, done, group, ... }
    this.bloodAltarT = 0;         // 下一座祭坛的刷新倒计时
    this.bloodAltarFxT = 0;       // 引导期间血雾的喷洒间隔
    // 过关传送门（第一~三关）：BOSS 死亡演出后升起，全员进入才切下一关
    this.portal = null;        // { x, z, r, t, doneT, ready:Set, ... }
    // 传送门用途：'stage' 普通下一关 / 'next' 海克斯选择继续后去下一层 / 'lobby' 选择领奖后回大厅
    // 同一个门，只是因为进门后要做的事不同，靠这个标记分流（不要再造第二套门）
    this.portalMode = 'stage';
    this.portalMesh = null;    // 地面符文阵 + 门楣浮字
    this.portalSyncT = 0;      // 主机定期重发门坐标，兜住客机漏消息/切后台
    this.coreWave = null;      // { cores:[{i,x,z,hp,max}], left }
    this.coreWaveT = 0;        // 下一轮核心升起的倒计时
    this.weakT = 0;            // 弱点窗口剩余秒数（>0 时 BOSS 受伤 ×weaknessMul）
    // 第一关的熔岩喷发柱：警告圈 → 喷发伤害
    this.lavaZones = [];
    this.lavaTimer = 0;
    this.lavaHazard = false;
    // 海克斯新增危险物的落区种类（rockfall/poison/spike），与熔岩共用 #updateLavaZones
    this.hexHazardKinds = [];
    // 「熔岩地形」事件期间强制只落熔岩柱，避免和落石/毒雾混着出
    this.hexForceLava = 0;
    // 2026-12-08 BOSS 核心机制（前三关各一个）：状态由房主起手并广播，
    // 各端只在自己身上结算伤害/状态，和熔岩柱落区同一套口径。
    this.mech = null;
    this.mechTimer = 0;
    // 机制触发的全屏白光（第六关圣阳灼世致盲），HUD 的 flash 直接读它
    this.mechFlash = 0;
    this.ramCooldown = new Map();
    // 冲角护符（ramcrest）的限时撞船增益；null = 没生效
    this.ramBuff = null;
    // 第六关四件金色道具：日冕护符免抓计时 / 曜金方碑与陨金掩体 / 星辉罗盘标记
    this.coronaT = 0;
    this.arenaItemProps = [];
    this.compassT = 0;
    this.compassMarker = null;
    this.goldMeteors = [];
    // 主炮 / 仇恨 / 双人协同 / 救援
    this.weapons = this.#makeWeapons(this.myId);
    // 驾驶人角色：船体耐久耗尽后下车近战，复活时回驾驶座。
    // Game 已经按玩家建好 CharacterRig，这里只借用，不重复加载。
    this.charRigs = opts.characterRigs || new Map();
    this.footCd = 0;
    this.footFx = [];
    // 下车角色六招：1-6 键，每招独立冷却。女角色近战剑六招 / 男角色远程箭六招，
    // 按本机账号角色选表；lastHeroFx 只给探针核对特效物理位置。
    const myRig = this.charRigs.get(this.myId);
    const heroId = myRig?.def?.id;
    this.heroId = heroId;
    this.footRange = footRanges(heroId);
    const skillTable = heroId === 'boy01' ? HERO_BOW_SKILLS
      : heroId === 'yaoshi01' ? HERO_STAFF_SKILLS
        : heroId === 'shushi01' ? HERO_WARLOCK_SKILLS
          : heroId === 'tank01' ? HERO_TANK_SKILLS : HERO_SKILLS;
    this.heroSkills = skillTable.map((s) => ({ ...s, cdLeft: 0 }));
    // 第七格究极大招：每关一次，unlock 条件由 #heroUltState 逐帧算。
    const ultDef = heroUltFor(heroId);
    this.heroUlt = ultDef ? { ...ultDef, used: false } : null;
    this.lastHeroFx = null;
    // 只有玲珑（法杖）才用 00GameDevs 的外部特效层；其他角色走原 Effekseer 不变。
    this.webStaff = (id) => !!this.webVfx
      && (this.charRigs?.get(id)?.def?.id === 'yaoshi01' || !!this.charRigs?.get(id)?.staff);
    // 下车后追尾相机改跟这个「人物替身」，否则镜头会留在已经消失的船上。
    // cam：贴脸近战时由 #updateOnFoot 写入的机位档位（收近 / 抬高 / 侧偏），
    // CameraRig.followLookAt 读到就用它，没有就走赛艇默认值。
    this.footCameraTarget = {
      pos: new THREE.Vector3(), heading: 0, speed: 0,
      def: { camera: { dist: -4.5, height: -2.0 } },
      cam: { dist: 6.0, height: 2.6, side: 0 },
    };
    // A 方案：BOSS 遮挡抖动消隐控制器（第一次进角色战且模型就绪时创建）
    this.bossFade = null;
    // AI 陪练各自的主炮（只在本机权威模拟时更新）
    this.aiWeapons = new Map();
    this.aggro = new Map();
    this.comboCharge = 0;
    this.comboReady = false;
    this.comboCd = 0;
    this.comboHeld = false;
    // 真·双人合击：双方要在 1.2s 内都按下 F，联机时用 arm 消息握手
    this.comboArmed = false;   // 自己已经预备（按下 F 等队友）
    this.comboArmT = 0;        // 预备窗口剩余时间
    this.comboPeers = new Map(); // 队友 id -> { charge, t }（联机同步过来的协同进度）
    this.comboMateId = null;   // 当前最近的队友，HUD 用
    this.comboSyncT = 0;       // 自己进度上报的节流计时
    // 「协同伙伴」道具：>0 时协同值锁在 100 不衰减（否则队伍一分头躲技能就掉回 0）
    this.comboPinT = 0;
    this.comboAiArmT = 0;      // 单人陪练：AI 假装“跟着按”的延迟
    this.comboAiMate = null;
    // 全员团队大招（角色挑战 BOSS · F）：协同满后 1 秒窗口内收集所有按 F 的参赛者（含 AI），
    // 房主结算一次伤害并广播，其他端只照着播演出。与上面的双人合击共用 comboCharge 槽位。
    this.teamUltArmed = false;    // 自己已进入发动窗口
    this.teamUltArmT = 0;         // 发动窗口剩余（1 秒）
    this.teamUltPeers = new Set();// 窗口内已按 F 的 id（含自己）
    this.teamUltFired = false;    // 本次窗口是否已结算（防止重复）
    this.teamUltFiredAt = 0;      // 真正 fire 的浏览器时间戳（演出计时/探针用，不影响玩法）
    this.teamUltCd = 0;           // 大招冷却秒数
    this.teamUltCutsceneT = 0;    // 过场动画剩余（演出锁输入，但jobs照跑）
    this.teamUltCast = null;      // F 协同统一时间轴（动作/特效/回收同源）
    this.teamUltPending = null;   // 统一延迟开场排程（对齐各客户端演出起点）
    // 客机→房主下车状态上报节流（10Hz）。房主原本只下发 party 快照，看不到客机角色。
    this.footSyncT = 0;
    this.rescues = [];
    // 玲珑治疗法阵实例序号：每个被治疗者一套跟随脚底/身上的绿色 Effekseer
    this.healFxSeq = 0;
    this.whirlAcc = 0;
    // 阵型：漩涡对 BOSS 的掉血累加、场地减速倍率（1 = 不减速）
    this.whirlBossAcc = 0;
    this.bossVortexMul = 1;
    this.bossTerrainSlow = 1;
    this.#buildItemBoxes();
    this.#buildHealPacks();
    this.#bindInput();
    // 角色特效按参战职业预载：船战阶段就开始加载，等艇毁下车时通常已就绪。
    this.#preloadCharacterFx();
    // 单人练习可以直接选关进场；联机模式 startMsg 没有 stage，仍从第一关开始
    if (this.variant === 'hex' && this.isHost) {
      // 房主掷 seed：整局只掷这一次，之后所有端按 seed 复现同一套计划
      this.hexPlan = buildRunPlan((Math.random() * 0xffffffff) >>> 0);
      this.hexNeedSync = 6;
    }
    // 客机在拿到房主 seed 之前不起关，否则会先用错误的 BOSS 演一遍过场再被纠正
    if (!this.hexWaiting) this.startStage(opts.stage || 1);
  }

  /**
   * 造一套主炮。玩家和 AI 陪练共用同一套回调，只有“伤害记在谁头上”不同，
   * 否则 AI 打出来的伤害会全算到玩家身上，测试时看不出配合效果。
   */
  #makeWeapons(ownerId) {
    return new BoatWeapons(this.scene, {
      fx: this.fx,
      getBoss: () => this.boss,
      getObstacles: () => this.arena?.obstacles || this.arena?.rocks || [],
      // 炮弹/激光也能打小怪：弹道和射线都会参与判定
      getMinions: () => this.minions,
      onMinionHit: (m, dmg) => this.#damageMinion(m, dmg),
      onHit: (dmg, x, z, def, extra) => this.#applyWeaponHit(dmg, x, z, def, { ...extra, owner: ownerId }),
      onImpact: (x, y, z) => {
        this.#spawnBurst(x, y, z, 0xffd28a, 0.55);
      },
      onOverheat: ownerId === this.myId
        ? () => this.opts.onToast?.('🔥 炮管过热，冷却中…')
        : null,
      // 炮塔自动修正收窄到 ~35°：以前 ±100° 等于“船往哪开都不影响命中”，
      // 现在是“先摆正船头再开火”，走位和瞄准才有取舍。
      turretYaw: 0.6,
      // BOSS 场地几十米宽，主炮弹丸按原体积在追尾视角里几乎看不见：
      // 放大 + 拖出飞行轨迹（竞技场是人对人、距离近，保持原样）。
      bigShotFx: true,
    });
  }

  // ---------- 关卡流程 ----------
  startStage(stage, { broadcast = false } = {}) {
    // 上一关延迟弹出的结算板/选卡如果还没弹，进新关就别弹了
    clearTimeout(this._stageResultTimer);
    clearTimeout(this._stageResultHideTimer);
    clearTimeout(this._hexOfferTimer);
    audio.play('transition', { gap: 400 });
    // 海克斯无尽：层数超过当前计划长度时，按同一 seed 把计划延长（两端结果一致）
    if (this.variant === 'hex' && this.hexPlan && stage > this.hexPlan.stages.length) {
      this.hexPlan = buildRunPlan(this.hexPlan.seed, stage);
    }
    const maxStage = this.variant === 'hex' && this.hexPlan
      ? this.hexPlan.stages.length
      : BOSS_LEVELS.length;
    this.stage = Math.max(1, Math.min(maxStage, stage));
    // 无尽层数超过关卡表长度后没有对应的关卡配置，按关卡表循环取（只用于名字/兜底 BOSS）
    this.level = BOSS_LEVELS[(this.stage - 1) % BOSS_LEVELS.length];
    // 每进一层换一首 BOSS BGM（7 首随机，含老的 boss_battle_long）。
    // 海克斯用 seed+层数复现，房主和客机听到同一首；经典模式各端本地随机。
    audio.startBossBgm(this.variant === 'hex' && this.hexPlan
      ? { seed: this.hexPlan.seed, stage: this.stage }
      : { stage: this.stage });
    // 无尽成长：第 5 层起血量 ×1.35/层、伤害 ×1.18/层（PRD P4）。
    // 起点用独立的 HEX_ENDLESS_SCALE_FROM —— 不能用「BOSS 池长度」或「关卡表长度」，
    // 池子从 4 头扩到 5 头那天，成长会整体后移一层（第 5 层本该 ×1.35 变成 ×1.0）。
    const endlessStep = this.variant === 'hex'
      ? Math.max(0, this.stage - (HEX_ENDLESS_SCALE_FROM - 1))
      : 0;
    // 2026-12-13 高层收敛：前 HEX_ENDLESS_EXP_STEPS 层指数，之后线性。
    const endlessExp = Math.min(endlessStep, HEX_ENDLESS_EXP_STEPS);
    const endlessLinear = Math.max(0, endlessStep - endlessExp);
    this.endlessHpMul = Math.pow(1.35, endlessExp) * (1 + HEX_ENDLESS_HP_LINEAR * endlessLinear);
    this.endlessDmgMul = Math.pow(1.18, endlessExp) * (1 + HEX_ENDLESS_DMG_LINEAR * endlessLinear);
    this.opts.onHexEndless?.(null);
    // 海克斯：BOSS 由本局计划决定，关卡槽位只负责推进顺序与场景天气
    this.hexEntry = (this.variant === 'hex' && this.hexPlan)
      ? sanitizeHexEntry(this.hexPlan.stages[this.stage - 1])
      : null;
    this.bossDef = BOSSES[this.hexEntry?.bossId] || BOSSES[this.level.boss];
    // P4 深渊变体：只换显示名 / 头衔，模型与骨骼仍用原 BOSS 的 GLB
    this.hexVariant = this.variant === 'hex'
      ? getHexVariant(this.hexEntry?.bossId, this.hexEntry?.variant)
      : null;
    if (this.hexVariant) {
      this.bossDef = { ...this.bossDef, name: this.hexVariant.name, title: this.hexVariant.title };
      // 变体"借来的招"必须在技能表里。计划生成时已经拼过一次，但这两条路会漏：
      //   · 改码前就已经算好的旧计划（页面没刷新）；
      //   · 无尽续层时按同一 seed 重算、却带着更早的变体表。
      // 漏了不会报错，只是变体白算一遍数值、少了那记借招。这里按同一份纯数据补一遍，
      // 两端结果一致，不改变随机序列。
      const borrow = this.hexVariant.borrowedSkill;
      if (borrow && this.hexEntry && !(this.hexEntry.skills || []).includes(borrow)) {
        // 再过一次互斥：借招若恰好是召唤门，就把本层漩涡同样裁掉（两端同算，不会不同步）
        this.hexEntry = sanitizeHexEntry({
          ...this.hexEntry,
          skills: [...(this.hexEntry.skills || []), borrow],
        });
      }
    }
    this.#prepareHexStage();
    // 换层后清掉上层的"等选卡再升门"标记，避免下一层通关时莫名冒出一扇门
    this.endlessPendingPortal = false;
    // 究极大招每关一次：换关重置；治疗累计/无受击计时也按关清零。
    if (this.heroUlt) this.heroUlt.used = false;
    for (const p of this.players.values()) {
      p.ultHealTotal = 0;
      p.ultHealWindow = 0;
      p.ultNoHitT = 0;
      p._ultKeyHeld = false;
      p.footDodgeT = 0;
      p.footDodgeCd = 0;
      p._dodgeKeyHeld = false;
    }
    // 天气偏航写进主炮（逆浪/白茫/月光；classic 为 0，竞速不受影响）
    this.weapons?.setAimJitter?.((this.hexWeatherFx?.aimSpreadDeg || 0) * Math.PI / 180);
    // 海克斯：场景主题与天气各自随机（天气独立于主题，允许违和组合）；
    // classic 仍按 BOSS 原本关卡的主题天气。
    this.opts.onWeather?.(this.hexWeather.id, this.hexThemeStage);
    // 海克斯：掩体/浮岩布局按 seed 随机旋转 + 镜像（房主客机同一 seed，无需同步）
    if (this.hexEntry && this.hexPlan) {
      this.arena?.setRockVariant?.(this.hexPlan.seed ^ Math.imul(this.stage, 0x27d4eb2d));
      // 每关先铺阵型（礁石/海草镇/弹射器/漩涡/沉船/冰山/火山柱），再补 2~3 件小道具。
      // 位置都由 seed 推导，两端一致，不新增联机消息。
      const formationId = this.hexEntry.formation || 'reef';
      const formationDef = HEX_FORMATIONS.find((f) => f.id === formationId) || null;
      const formationSeed = this.hexPlan.seed ^ Math.imul(this.stage, 0x3c6ef372);
      this.arena?.setWhirlpoolStyle?.(true);
      this.arena?.setFormation?.(formationDef, formationSeed, {
        tint: FORMATION_TINTS[this.hexThemeStage] || 0xffffff,
      });
      // 漩涡阵只走水面着色器；其他阵型保持 0 个，避免再出现"浮在水面的独立漩涡"
      this.water?.setWhirlpools?.(
        formationId === 'whirlpool' ? (this.arena?.whirlpools || []) : [],
      );
      this.arena?.setHexProps?.(
        this.hexEntry.props || [],
        this.hexPlan.seed ^ Math.imul(this.stage, 0x51ed270b),
      );
    } else {
      this.arena?.setFormation?.(null, 0);
      this.water?.setWhirlpools?.([]);
      this.arena?.setWhirlpoolStyle?.(false);
      this.arena?.setHexProps?.([], 0);
    }
    // 第一关是单挑关：靠熔岩柱制造走位压力，不召唤小怪
    // 海克斯抽到「熔岩雨」时，任何 BOSS 都会追加熔岩柱
    this.lavaHazard = !!this.bossDef.lavaHazard || this.#hexHas('lava');
    // 第三批新增危险物（落石/毒雾/尖刺）复用同一套落区系统，kind 决定外观与节奏
    this.hexHazardKinds = HEX_HAZARDS
      .filter((h) => h.kind && this.#hexHas(h.id))
      .map((h) => h.kind);
    this.lavaTimer = (this.lavaHazard || this.hexHazardKinds.length) ? 3.5 : 0;
    this.#clearLavaZones();
    // 核心机制：换关照常清场，计时按数据表 first 重开
    this.#clearMechanic();
    this.mechTimer = this.bossDef?.mechanic?.first ?? 10;
    this.#clearBoss();
    this.#clearMinions();
    this.#resetPlayers();
    this.#resetItemBoxes();
    this.myItems = [null, null, null];
    // 海克斯：核心/规则带来的开局增益（回血、额外复活、开局道具）要在重置之后写
    this.#applyHexStagePlayers();
    this.phase = 'intro';
    this.introT = 0;
    this.countdown = 3.999;
    this.clearT = 0;
    this.stageElapsed = 0;
    this.stageClearGrade = null;
    this.damageByPlayer = new Map();
    this.healByPlayer = new Map();
    this.rescueByPlayer = new Map();
    this.totalDamage = 0;
    this.#clearProjectiles();
    this.#clearBursts();
    this.#clearArcs();
    this.#clearTraps();
    this.hazards.length = 0;
    this.delayedHits.length = 0;
    this.pull = null;
    this.geyserWave = null;
    this.geyserFx = null;
    this.#clearGeyserWarn();
    this.lavaWaves.length = 0;
    this.#clearFlameSweep();
    this.#endShadowZone();
    this.#clearSafePillar();
    this.#clearThunder();
    this.#clearVortex();
    this.#resetHealPacks();
    this.#resetFireCores();
    this.#resetCoreWave();
    this.#resetChargeLink();
    this.#resetBloodAltar();
    this.#closePortal();
    // 每关个性化玩法 / 难度递增的状态
    this.#clearGridThunder();
    this.#clearLaserSweep();
    this.#clearGateVisuals();
    this.gateQueue.length = 0;
    this.pressureSteps = 0;
    this.summonIntervalScale = 1;
    this.closeCd.clear();
    this.halfDone = false;
    this.ramBuff = null;
    this.#clearArenaItems();
    this.coronaT = 0;
    this.thunderT = this.#thunderInterval();
    this.vortexT = BOSS_VORTEX_CHASE.firstDelay;
    // 联动计时器（每关重置）
    this.staggerWindowT = 20;
    this.conductZones = [];
    this.staggerCount = 0;
    // 每关一个随机悬赏：速攻 / 无伤 / 两次破韧
    this.hexBounty = this.variant === 'hex'
      ? ['speed', 'noHit', 'stagger'][Math.floor(Math.random() * 3)] : null;
    this.skillFx.clear();
    this.arrowFx?.clear();
    this.dots = [];
    this.weapons.clear();
    this.aggro.clear();
    this.partyCharge = new PartyCharge();
    this.nextImpact = 0;
    this.nextShake = 0;
    this.comboCharge = 0;
    this.comboReady = false;
    this.comboCd = 0;
    this.comboHeld = false;
    this.comboArmed = false;
    this.comboArmT = 0;
    this.comboPeers.clear();
    this.comboMateId = null;
    this.comboSyncT = 0;
    this.comboAiArmT = 0;
    this.comboAiMate = null;
    this.comboPinT = 0;
    this.teamUltArmed = false;
    this.teamUltArmT = 0;
    this.teamUltPeers.clear();
    this.teamUltFired = false;
    this.teamUltFiredAt = 0;
    this.teamUltCd = 0;
    this.teamUltCutsceneT = 0;
    this.teamUltCast = null;
    this.teamUltPending = null;
    for (const p of this.players.values()) p.teamUltLockT = 0;
    this.rescues.length = 0;
    this.lane = null;
    // 开打即全屏自由走位：不再把玩家锁在离 BOSS 14~52m 的环里，
    // 贴脸、撞击、绕背打弱点从第一阶段就可用；血量 1/3 仍触发狂怒与阶段大招。
    this.freeMove = true;
    this.phase2Done = false;
    this.shake = 0;
    this.hitStop = 0;
    this.bossRecoil = null;
    this.lastImpact = null;
    // 连招播报：每组连招每关只提示一次，避免同一套重复刷屏
    const comboSeen = new Set();
    // 风险奖励（2026-12-13）：上一层的「强敌变体」选择在这里消耗，只作用于本层。
    this.hexRiskStage = this.riskNextStage && this.variant === 'hex' ? this.stage : 0;
    this.riskNextStage = false;
    this.hexRiskCardPending = false;
    this.coopCores.clear();
    this.rescueHold = null;
    if (this.bossDef.id === 'dragon_inferno') {
      this.trial = new InfernoTrial(this.hexThemeStage);
      this.shrine = new InfernoShrine(this.scene, this.trial);
      this.bossDef = {
        ...this.bossDef, title: this.hexVariant?.title || '珊瑚神殿 · 焚海日轮',
        intro: '踏入金环解除四核封印，热浪来临时退入蓝色冷却柱。',
        mechanic: { ...this.bossDef.mechanic, first: 6, warn: 4, duration: 5 },
        summon: this.bossDef.summon.slice(1, 3).map((wave, index) => ({ ...wave, at: index ? 0.32 : 0.5 })),
      };
      this.mechTimer = 6;
      this.coreWaveT = 0;
    }
    if (this.bossDef.id === 'knight_thunder') {
      this.storm = new StormTrial();
      this.harbor = new StormHarbor(this.scene);
      this.harbor.sky.visible = !this.hexEntry || this.hexWeather.id === 'storm';
      this.bossDef = {
        ...this.bossDef, title: this.hexVariant?.title || '雷暴港湾 · 钢铁王座',
        intro: '被点名时把落雷引到蓝圈，点亮两座不同的塔。终局冲锋可格挡反击。',
        mechanic: { ...this.bossDef.mechanic, warn: 3, duration: 5 },
      };
    }
    const realm = realms[this.bossDef.id];
    if (realm) {
      this.realm = new RealmTrial(this.bossDef.id);
      this.scenery = new RealmScenery(this.scene, realm.kind, this.variant === 'hex');
      this.bossDef = { ...this.bossDef, title: this.hexVariant?.title || realm.title, intro: realm.intro,
        staggerMax: this.bossDef.staggerMax || 450 };
    }
    this.boss = new Boss(this.scene, this.bossDef, {
      phaseThreshold: this.trial || this.storm || this.realm ? 0.3 : undefined,
      hp: this.bossDef.hp * this.difficulty.hpScale * this.hexMods.bossHpMul * this.endlessHpMul
        * (this.variant === 'hex' ? hexEarlyScale(this.stage) : 1)
        * (this.hexRiskStage ? 1.3 : 1),
      variant: this.variant,
      // 海克斯：本关技能子集（计划里抽好的 5 个，房主客机一致）
      skills: this.hexEntry?.skills,
      // 海克斯：本关 1~2 组连招（同 seed 两端一致）
      combos: this.hexEntry?.combos,
      onCombo: (_combo, a, b) => {
        const key = `${a.id}>${b.id}`;
        if (comboSeen.has(key)) return;
        comboSeen.add(key);
        this.opts.onToast?.(`⚔ BOSS 连招：${a.name} → ${b.name}`);
      },
      fx: this.fx,
      // 变身/半血演出的三渲二元素环：交给 Boss 自己按主题色播，避免统一白色光柱
      skillFx: this.skillFx,
      net: this.net,
      isHost: this.isHost,
      arenaRadius: this.arena.radius,
      // BOSS 追击避障：和赛艇/角色共用同一份 arena 障碍列表（浮岩 + 海克斯道具）。
      getObstacles: () => this.arena?.obstacles || this.arena?.rocks || [],
      // 藏进海草的玩家不给 BOSS 当可选目标：BOSS 会丢锁定，
      // 优先盯草外的人；全员躲草时才退回全体（见 #stealthTargets）。
      getPlayers: () => this.#stealthTargets().map((p) => ({
        id: p.id, boat: p.boat, alive: p.alive, hp: p.hp,
      })),
      onReady: () => {},
      onDeath: () => this.#onBossDeath(),
      onSkillResolve: (skill, info) => this.#resolveSkill(skill, info),
      onPhaseChange: (skill, cfg) => this.#onPhaseChange(skill, cfg),
      onSkillVisual: (skill, info, when) => this.#playSkillVisual(skill, info, when),
      getAggroId: () => this.#topAggro(),
      // 背后竖立法阵要面向相机；相机由 Game 在 updateCamera 里注入
      getCamera: () => this.camera,
      // 海克斯深渊变体：光环额外叠一层暗紫
      hexVariant: !!this.hexVariant,
    });
    // 血月：纯数值危险物，直接放大 BOSS 伤害（不产生落区）；无尽层数再乘一层成长
    this.boss.damageScale = this.difficulty.dmgScale * this.hexMods.bossDmgMul
      * (this.#hexHas('bloodmoon') ? 1.2 : 1) * this.endlessDmgMul
      * (this.variant === 'hex' ? hexEarlyScale(this.stage) : 1);
    this.bossBaseDamage = this.boss.damageScale;
    // 关卡节奏：第三关整体放慢，第四关红圈预警大幅压缩（Boss 的 telegraph/冷却都按此缩放）
    // 海克斯里 BOSS 可能不在自己原本的槽位，节奏/机制统一按它原本的关卡取
    const pace = BOSS_PACE[this.ruleStage] || {};
    this.boss.pace = pace;
    this.boss.telegraphScale = (pace.telegraphScale || 1) * (this.hexWeatherFx?.telegraphScale || 1);
    this.boss.cooldownScale = this.difficulty.cdScale * (pace.cooldownScale || 1) * this.hexMods.bossCdMul;
    // 关卡基础移速单独存一份：减速道具每帧会把 speedScale 改成 0.4/1，
    // 直接用 speedScale 当基准会被每帧覆盖掉（第三关 0.85 会失效）。
    this.bossBaseSpeed = (pace.speedScale || 1) * this.hexMods.bossSpeedMul;
    this.boss.speedScale = this.bossBaseSpeed;
    // 精英前缀入场特效：复用已有 Effekseer（火 / 冰雾 / 冲击环 / 墨雾），零新资产
    if (this.hexPrefix?.fx && this.boss) {
      this.fx.play(this.hexPrefix.fx, this.boss.pos.x, 2.2, this.boss.pos.z, 3.2);
    }
    // P4 场地修饰 / 深渊变体：同样只播已有 Effekseer，不新建任何几何体
    if (this.hexArena?.fx) {
      this.fx.play(this.hexArena.fx, 0, 1.6, 0, 5.0);
      this.opts.onToast?.(`${this.hexArena.icon} 场地：${this.hexArena.name} · ${this.hexArena.desc}`);
    }
    if (this.hexVariant?.fx && this.boss) {
      this.fx.play(this.hexVariant.fx, this.boss.pos.x, 2.4, this.boss.pos.z, 3.4);
      this.opts.onToast?.(`${this.hexVariant.icon} 深渊变体：${this.hexVariant.name} · ${this.hexVariant.desc}`);
    }
    // BOSS 血量阈值召唤（被动小怪潮）：海克斯前 4 层整段关掉，第 5 层起恢复。
    // 用户口径 2026-11-22：前 4 层本来就在压难度，火龙 85/62/40/20% 四波小怪叠着
    // 场地危险物太挤；而且出怪时每只都会播一根小龙卷（fx 'tornado'），很容易被
    // 读成"第 2 层就有召唤门 + 龙卷风"。classic 关卡流程不受影响。
    // 海克斯：彻底解绑 BOSS 自带的召唤潮。它属于经典关卡机制，出怪时每只都会播一根
    // 小龙卷，玩家会读成「召唤门 + 漩涡同层」。海克斯的小怪只由计划里的召唤门技能产出；
    // 经典模式完全保留原来的召唤潮。
    this.summonWaves = this.variant === 'hex'
      ? []
      : (this.bossDef.summon || []).map((wave, i) => ({
        ...wave, index: i, fired: false,
      }));
    const theme = getBossTheme(this.hexThemeStage);
    const themeWeather = this.hexWeather;
    // icon 有两种形态：主题/天气自带的 emoji，或 `hex/xxx.png` / `/icons/xxx.png` 路径。
    // 路径绝不能再拼进纯文本（会被当字打出来），所以两种模式统一下发结构化 chips，
    // 由 UI 层决定出图还是回落文本（见 ui.js 的 chipIco）。
    //
    // 主题本身没有顶层 icon（图标挂在 theme.weather 上），这里取它；
    // 经典模式主题与它自带的天气同名（熔岩火山 · 熔岩火山），同名只留一片，别让过场卡重复。
    const themeIco = theme.weather?.icon || theme.icon || '';
    const sameName = !themeWeather.name || themeWeather.name === theme.name;
    const weatherChips = sameName
      ? { theme: { icon: themeIco, name: theme.name } }
      : {
        theme: { icon: themeIco, name: theme.name },
        weather: { icon: themeWeather.icon, name: themeWeather.name },
      };
    const weatherLabel = `${theme.name || ''}${sameName ? '' : ` · ${themeWeather.name || ''}`}`.trim();
    const hexWeatherChips = this.hexEntry ? weatherChips : null;
    // 第五头 BOSS 不在经典 BOSS_ICON 表里，海克斯过场改用 HEX_BOSS_PORTRAIT 的立绘
    // （不写回 this.bossDef，免得把展示用图标带进战斗数据）。
    const cutsceneBoss = this.variant === 'hex'
      ? { ...this.bossDef, icon: HEX_BOSS_PORTRAIT[this.bossDef.id] || this.bossDef.icon }
      : this.bossDef;
    this.opts.onCutscene?.({
      stage: this.stage,
      total: this.variant === 'hex' ? this.runStageCount : BOSS_LEVELS.length,
      // 海克斯按「层」计数：无尽续层后“第 5 关 / 4”会很难看
      layer: this.variant === 'hex',
      level: this.level,
      boss: cutsceneBoss,
      weatherLabel,
      hexWeather: hexWeatherChips,
      // 经典模式的「主题 · 天气」也带图标（emoji 或 PNG 路径），UI 层统一出图
      themeWeather: this.hexEntry ? null : weatherChips,
      // 海克斯附加信息：过场卡上展示核心、规则、危险物与 seed
      hex: this.variant === 'hex' && this.hexPlan ? {
        seed: this.hexPlan.seed,
        coreId: this.hexCoreId,
        corePicked: this.hexCorePicked,
        entry: this.hexEntry,
        // 精英前缀（狂暴 / 冰封 / 贪婪 / 腐朽），过场卡与构筑面板都会展示
        prefix: this.hexPrefix,
        // P4：深渊变体 / 场地修饰 / 已累积遗物 / 剩余时间锚
        variant: this.hexVariant,
        arena: this.hexArena,
        // 当前阵型：过场卡左侧展示「阵型名 + 一句玩法」
        formation: (() => {
          const id = this.hexEntry?.formation || 'reef';
          const f = HEX_FORMATIONS.find((x) => x.id === id);
          return f ? { id: f.id, name: f.name, desc: f.desc } : null;
        })(),
        relics: this.hexRelics,
        anchors: this.timeAnchors,
        // 本局随机赛艇：过场卡直接展示，省得玩家进关后忘了自己开的什么船
        boats: (this.order || []).filter((e) => !e.ai).map((e) => ({
          name: e.name, boatId: e.boatId, me: e.id === this.myId,
        })),
      } : null,
    });
    this.opts.onStageResult?.(null);
    // 第一关开场同时弹出「本局核心」三选一（房主选，客机只展示）
    if (this.stage === 1) this.#offerHexCore();
    if (broadcast && this.isHost) {
      this.net?.send({
        t: 'bossStage',
        stage: this.stage,
        // 海克斯：把当前计划层数一起下发，客机续层时按同一长度复现
        ...(this.variant === 'hex' ? { hexSeed: this.hexPlan?.seed, hexStages: this.runStageCount } : {}),
        // 强敌变体：客机也要吃到 +30% 血量与金卡保底
        ...(this.hexRiskStage ? { risk: true } : {}),
      });
    }
  }

  /** 本局计划的总层数：海克斯会被无尽续层延长；classic 固定 4 关 */
  get runStageCount() {
    return this.variant === 'hex' && this.hexPlan ? this.hexPlan.stages.length : BOSS_LEVELS.length;
  }

  get locked() {
    return this.phase === 'intro' || this.phase === 'countdown' || this.phase === 'clear'
      || this.phase === 'endless' || this.phase === 'victory' || this.phase === 'defeat';
  }

  /** 海克斯里 BOSS 可能换槽位：节奏与专属机制按它原本的关卡算，不计当前槽位 */
  get ruleStage() {
    return this.hexEntry?.originStage || this.stage;
  }

  /** 海克斯随机化的场景主题（1~4 关的美术布景）；classic 用自己的槽位 */
  get hexThemeStage() {
    return this.hexEntry?.themeStage || this.stage;
  }

  /** 本关实际天气：海克斯按计划独立抽取，classic 用主题自带天气 */
  get hexWeather() {
    return this.hexEntry?.weather
      ? getWeather(this.hexEntry.weather)
      : getBossTheme(this.hexThemeStage).weather;
  }

  /** 正式开打：以「BOSS → 玩家」为轴向建立固定通道，第一阶段 BOSS 站在原地 */
  #beginFight() {
    const boat = this.localBoat;
    if (!boat || !this.boss) return;
    const dx = boat.pos.x - this.boss.pos.x;
    const dz = boat.pos.z - this.boss.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    this.lane = { fx: dx / len, fz: dz / len, side: 0, fwd: len };
    this.freeMove = true;
    // 第一、二关第一阶段站桩；第三、四关（pace.move）从开打就整体追击赛艇
    if (this.boss) this.boss.anchor = !this.boss.pace?.move;
    this.weapons.setBoat(boat.def);
    this.constrainBoat(boat);
    // 登场咆哮：第 5/6 关有专属圣咏吼，其余关沿用通用 boss_roar
    audio.play(bossEventSfx(this.bossDef?.id, 'roar', 'boss_roar'));
    this.opts.onToast?.('💥 J 开火 · F 协同合击（队友靠近攒协同）· 绕背打弱点');
  }

  /** 血量掉到最后 1/3：BOSS 进入狂怒（全程自由走位，这里只做加压） */
  #checkPhase() {
    if (!this.boss || this.boss.dead) return;
    // 半血节点：只做演出升级（金色圣光柱 + 法阵 + 震屏），数值不变，
    // 让每一关都有一次“BOSS 变招了”的重音，而不是只有最后 1/3 才突然变脸
    if (!this.halfDone && !this.trial?.sealed && !this.storm?.sealed && this.boss.hpRatio <= 0.5) {
      this.halfDone = true;
      this.#playPhaseShowcase();
    }
    if (this.phase2Done) return;
    if (this.boss.hpRatio > (this.trial || this.storm || this.realm ? 0.3 : BOSS_PHASE2_RATIO)) return;
    this.phase2Done = true;
    this.boss.anchor = false;
    // 配了 phaseShift 的 BOSS：变身动作 / 分步特效 / 移速 / 冷却 / 伤害
    // 全部由 Boss.#beginPhaseShift 读数据表执行，这里不能再叠一套通用狂怒，
    // 否则同一帧会播两套变身、数值也会翻倍。
    if (this.bossDef?.phaseShift) {
      const phaseSfx = bossEventSfx(this.bossDef?.id, 'phase', null);
      if (phaseSfx) audio.play(phaseSfx, { gap: 200 });
      else {
        audio.play('transition');
        audio.play('boss_rage', { gap: 200 });
      }
      this.#shakeCamera(0.6);
      this.hitStop = Math.max(this.hitStop, 0.05);
      // 阶段转换慢镜：变身动作与全屏光效一起放慢
      this.opts.onSlowMo?.(0.35, 0.8);
      return;
    }
    // 第四关按用户指定的终盘强度：移动速度 ×2、攻击伤害 ×1.5；
    // 前三关沿用原来的 1.35 倍移速。
    const enraged = this.ruleStage === 4;
    this.boss.rageMult = enraged ? 2 : 1.35;
    if (enraged) this.boss.damageScale = (this.bossBaseDamage || 1) * 1.5;
    // 第四关终盘也要留出技能间隙：此前统一压到 0.78 再乘 0.9，
    // 第四关几乎变成无缝连招，这里单独放宽上限。
    const cdCap = enraged ? 0.95 : 0.78;
    this.boss.cooldownScale = Math.min(this.boss.cooldownScale, cdCap) * 0.9;
    // 切换演出：BOSS 咆哮 + 一圈冲击波 + 震屏
    audio.play('transition');
    audio.play('boss_rage', { gap: 200 });
    // 骨骼演出：抬身展翼/举斧咆哮，动作锁 1.4 秒，别被下一轮技能立刻盖掉
    this.boss.playOnce?.('enrage', 1.4);
    // 海克斯里狂怒不播龙卷视觉，免得和「追踪漩涡」混淆；经典模式保持原演出
    this.fx.play(this.variant === 'hex' ? 'fxMagicCircle' : 'tornado',
      this.boss.pos.x, 2.2, this.boss.pos.z, 1.8);
    this.skillFx.ringBurst(enraged ? 'blood' : 'fire', {
      x: this.boss.pos.x, z: this.boss.pos.z, radius: 24, count: 72,
    });
    this.#shakeCamera(1.0);
    this.hitStop = Math.max(this.hitStop, 0.07);
    this.opts.onToast?.(enraged
      ? '🩸 最后 1/3 血！血魔移速 ×2、伤害 ×1.5，技能全面加压'
      : '🔥 最后 1/3 血！BOSS 狂怒，技能全面加压');
  }

  /** 半血演出：预演这头 BOSS 自己的变身元素 + 一圈主题色冲击环，纯表现、不改数值 */
  #playPhaseShowcase() {
    const b = this.boss;
    if (!b) return;
    const cfg = b.phaseShiftCfg || null;
    const theme = cfg?.theme || (b.fxTheme === 'ice' ? 'ice' : (this.ruleStage === 4 ? 'blood' : 'fire'));
    audio.play(bossEventSfx(b?.id, 'half', 'transition'), { gap: 260 });
    // 半血变招的骨骼重音：三套骨架各自的 enrage（fd/dk/bd_skills.glb）
    b.playOnce?.('enrage', 1.3);
    // 配了 phaseShift 的 BOSS：直接预演它变身配置里的前两步特效，
    // 半血和最后 1/3 两次变招的元素完全一致，不再共用白色光柱。
    const previewed = b.previewPhaseFx?.(2);
    if (!previewed) {
      // 没有配置的老 BOSS 才走通用兜底
      const h = Math.max(2.5, (b.def?.height || 7) * 0.55);
      const burst = { fire: 'fxEmberSlash', ice: 'fxMagic1Water', blood: 'fxMagicDark' }[theme] || 'fxEmberSlash';
      this.fx.play(burst, b.pos.x, h, b.pos.z, 2.0);
      this.skillFx.pillar(theme, {
        x: b.pos.x, z: b.pos.z, radius: 8, height: 26, duration: 1.4,
      });
    }
    this.skillFx.ringBurst(theme, {
      x: b.pos.x, z: b.pos.z, radius: 20, count: 60, up: 9,
    });
    this.#shakeCamera(0.5);
    this.opts.onToast?.(`⚡ 半血！${b.def?.name || 'BOSS'} 开始变招`);
  }

  canControl() {
    const me = this.players.get(this.myId);
    // 传送门阶段也要能开船：玩家要自己把船开进门里，不能像结算阶段那样锁舵。
    // 海克斯「继续挑战 / 结束领奖」面板期间同样要能开：面板只是问一句，
    // 玩家还能在场上机动、捡箱子，选完再自己开进传送门（2026-11-22 用户口径）。
    const driveOk = this.phase === 'fight' || this.phase === 'portal' || this.phase === 'endless';
    return driveOk && !!me?.alive;
  }

  /**
   * 打 BOSS 的操控是“屏幕方向驱动”：按哪个方向，船就往画面上那个方向走。
   * 基准必须用**当前相机的水平朝向**，不能用开战时冻结的战场轴向：
   * 镜头会跟着船绕 BOSS 转，冻结轴一旦错位，按左就会往地图左下走。
   */
  driveBoat(dt, rawInput) {
    const boat = this.localBoat;
    const boss = this.boss;
    if (!boat || !rawInput) return rawInput;
    const idle = { ...rawInput, throttle: 0, steer: 0 };
    // 过场演出和结算阶段交回普通操控；
    // 传送门阶段继续沿用打 BOSS 的屏幕方向驱动，否则会退回“先掉头再加速”的
    // 普通船操控，方向键手感和战斗中完全不一样，很难把船开进门里。
    if (this.phase !== 'fight' && this.phase !== 'portal') return rawInput;
    // 被打晕/沉船/漩涡/泡泡上浮时交给 Boat 自己的失控逻辑
    if (boat.stunTimer > 0 || boat.sinkTimer > 0 || boat.spinTimer > 0 || boat.bubbleLiftTimer > 0) {
      return idle;
    }
    const throttle = rawInput.throttle || 0;
    const steer = rawInput.steer || 0;
    if (Math.abs(throttle) < 0.01 && Math.abs(steer) < 0.01) return idle;

    // 屏幕上方 = 相机水平前方 f；屏幕左 = (fz, -fx)，屏幕右 = (-fz, fx)。
    // Input 的 steer：A/← 为 +1（左），D/→ 为 -1（右），所以横向项要用“左向量”。
    let fx = 0;
    let fz = 1;
    if (this.camera) {
      this.camera.getWorldDirection(CAM_FWD);
      CAM_FWD.y = 0;
      const l = Math.hypot(CAM_FWD.x, CAM_FWD.z);
      if (l > 1e-4) { fx = CAM_FWD.x / l; fz = CAM_FWD.z / l; }
    } else {
      // 相机还没初始化时退化：战斗中朝 BOSS，传送门阶段朝门，避免背对目标开车
      const tgt = this.phase === 'portal' && this.portal ? this.portal : boss;
      if (tgt) {
        const ux = boat.pos.x - tgt.x;
        const uz = boat.pos.z - tgt.z;
        const l = Math.hypot(ux, uz) || 1;
        fx = -ux / l;
        fz = -uz / l;
      }
    }
    const mx = fx * throttle + fz * steer;
    const mz = fz * throttle - fx * steer;
    const mag = Math.min(1, Math.hypot(mx, mz));
    if (mag < 0.001) return idle;
    const nx = mx / Math.hypot(mx, mz);
    const nz = mz / Math.hypot(mx, mz);
    // 直接把“屏幕方向”交给 Boat 当世界速度用，不再让船头慢慢掉头
    // （旧做法先转 heading 再沿 heading 加速，转向期间船会朝旧方向漂，手感像被拖走）
    return {
      ...rawInput,
      throttle: mag,
      steer: 0,
      worldX: nx,
      worldZ: nz,
      worldMag: mag * BOSS_SPEED_SCALE * (this.hexMods.playerSpeedMul || 1) * this.#realmMobility(),
      drift: false,
    };
  }

  /**
   * 第一阶段：BOSS 站桩，玩家在它以近 14 米、远 44 米的环形战场里走位。
   * 只钳制“到 BOSS 的距离”，不做左右横向墙——镜头追着船走，
   * 横向再设一道看不见的墙就会变成“还没到画面边缘就被卡住”。
   */
  constrainBoat(boat) {
    if (!boat || !this.boss || this.phase !== 'fight') return;
    const dx = boat.pos.x - this.boss.pos.x;
    const dz = boat.pos.z - this.boss.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) return;
    let want = d;
    // 老关卡沿 BOSS 前方走廊跑图时远端仍按 BOSS_LANE 钳制；
    // freeMove（现在的常规情况）只保留“身体那一圈”，不做远近墙。
    if (!this.freeMove && this.lane) {
      want = Math.min(BOSS_LANE.far, Math.max(BOSS_LANE.near, d));
    }
    want = Math.max(want, BOSS_BODY_KEEP);
    if (Math.abs(want - d) < 1e-3) return;
    const nx = dx / d;
    const nz = dz / d;
    boat.pos.x = this.boss.pos.x + nx * want;
    boat.pos.z = this.boss.pos.z + nz * want;
    // 只清掉撞到边界那一个方向的径向速度，切向速度保留（仍可沿边滑行）
    const radial = boat.vel.x * nx + boat.vel.y * nz;
    if ((want > d && radial < 0) || (want < d && radial > 0)) {
      boat.vel.x -= nx * radial;
      boat.vel.y -= nz * radial;
      boat.speed = boat.vel.length();
    }
  }

  #resetPlayers() {
    this.#clearFootFx();
    // 换关 / 复活：上一关艇毁下车的角色必须先回驾驶座，再清空 players 重建。
    // #resetPlayers 只把新玩家对象设成 onFoot:false，但不会动角色 rig —— 之前
    // rig 一直留在下车时的世界坐标，表现为「下一关角色静止在初始位置、只有
    // 赛艇在打」。复用 #exitFootMode 完成 rig 挂回 + skillMode 退出（幂等）。
    for (const p of this.players.values()) {
      if (p.onFoot) this.#exitFootMode(p);
    }
    for (const boat of this.boats.values()) boat.setVisible?.(true);
    this.players.clear();
    // 换关：上一关残留的护盾罩/跟随光效统一销毁，不能留在旧地图坐标上
    for (const sh of this.heroShields.values()) sh.dispose();
    this.heroShields.clear();
    this.footCd = 0;
    this.rams = 0;
    this.#clearAiWeapons();
    for (const entry of this.order) {
      const boat = this.boats.get(entry.id);
      if (!boat) continue;
      this.players.set(entry.id, {
        id: entry.id, boat, hp: PLAYER_MAX_HP, revives: BOSS_REVIVES,
        alive: true, invuln: 1.5, respawn: 0, ai: !!entry.ai, rescueT: null,
        vehicleHp: VEHICLE_HP, onFoot: false,
        // 2026-12-10 药师过量治疗护盾 / 术士格挡窗口
        shield: 0, shieldT: 0, shieldAura: false, guardT: 0, guardSuccess: false,
        ultHealTotal: 0, ultHealWindow: 0, ultNoHitT: 0, _ultKeyHeld: false,
        freeReviveUsed: false, // 前 4 层每人一次免费复活
        // 漩涡向心拖拽（受击时由 #damagePlayer 写入，逐帧衰减）
        pullT: 0, pullFrom: null,
        // 头像：内置 id 或玩家上传压缩后的 dataURL（AI 用机器人头像）
        avatar: entry.avatar || '',
        // 承伤统计：本关被谁打了多少 / 最后一次挨的打，阵亡界面直接读这几项
        taken: 0, takenBy: new Map(), lastHit: null, deathHit: null,
        // 焚风灼膛：> 0 时按 J 打不出炮弹（护盾/无敌不会挂锁）
        weaponLock: 0,
        // 2026-12-08 雷狱磁场「感电」/ 熔岩潮汐「灼热」：玩家状态计时与英雄移速倍率
        shockT: 0, mechBurnT: 0, footSpeedMul: 1,
        // 第五关「堕翼禁言」：> 0 时英雄 1-6 招 / K / 0 大招全部无法施放
        silenceT: 0,
        // 完美闪避奖励窗口（> 0 时暴击率 +25%、移速 +15%）
        perfectDodgeT: 0,
      });
      // 怪物模式先试"船上漂浮感"的手感改造（竞速/道具维持原样）
      boat.floatMode = 1;
      // AI 陪练：每关重建主炮，弹道/特效沿用同一套回调（伤害归属到 AI 自己）
      if (entry.ai) {
        const w = this.#makeWeapons(entry.id);
        w.setBoat(boat.def);
        this.aiWeapons.set(entry.id, w);
      }
    }
  }

  #clearAiWeapons() {
    for (const w of this.aiWeapons.values()) w.clear();
    this.aiWeapons.clear();
  }

  /**
   * 怪物模式 AI 陪练：绕着 BOSS 走位 + 自动开炮，用来配合玩家测试。
   * 每只 AI 按进场顺序分配不同的绕行半径与方向，避免几只船挤在同一条弧线上；
   * 和玩家一样用世界方向输入（worldX/worldZ），不做“先掉头再加速”。
   */
  driveAi(dt, boat, id) {
    const idle = { throttle: 0, steer: 0, drift: false, nitro: false };
    const p = this.players.get(id);
    // AI 陪练也走传送门：朝着门心开，进到内圈就松油门等其他人
    if (this.phase === 'portal' && this.portal && p?.alive && boat) {
      const dx = this.portal.x - boat.pos.x;
      const dz = this.portal.z - boat.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d <= this.portal.r * 0.55) return idle;
      return {
        ...idle,
        throttle: 1,
        worldX: dx / d,
        worldZ: dz / d,
        worldMag: BOSS_SPEED_SCALE * 0.9 * (this.hexMods.playerSpeedMul || 1),
      };
    }
    const boss = this.boss;
    if (!p || !p.alive || !boat || !boss || boss.dead || this.phase !== 'fight') return idle;
    if (!p.aiOrbit) {
      const idx = Math.max(0, this.order.findIndex((e) => e.id === id));
      p.aiOrbit = {
        radius: 18 + (idx % 3) * 5,
        dir: idx % 2 === 0 ? 1 : -1,
        phase: idx * 0.8,
      };
    }
    p.aiOrbit.phase += dt;
    const dx = boat.pos.x - boss.pos.x;
    const dz = boat.pos.z - boss.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const nx = dx / d;
    const nz = dz / d;
    // 径向：离得太远压上去（-1 指向 BOSS），太近拉开（+1 远离 BOSS）
    const radial = d > p.aiOrbit.radius + 3 ? -1 : (d < p.aiOrbit.radius - 3 ? 1 : 0);
    // 切向：绕 BOSS 转圈，速度随相位起伏，走位看起来像真人而不是匀速绕圈
    const swing = 1 + Math.sin(p.aiOrbit.phase * 1.1) * 0.25;
    const mx = nx * radial - nz * p.aiOrbit.dir * swing;
    const mz = nz * radial + nx * p.aiOrbit.dir * swing;
    const len = Math.hypot(mx, mz);
    if (len < 1e-3) return idle;
    return {
      ...idle,
      throttle: 1,
      worldX: mx / len,
      worldZ: mz / len,
      worldMag: BOSS_SPEED_SCALE * 0.9 * (this.hexMods.playerSpeedMul || 1),
    };
  }

  #clearBoss() {
    this.scenery?.dispose();
    this.scenery = null;
    this.realm = null;
    this.harbor?.dispose();
    this.harbor = null;
    this.storm = null;
    this.shrine?.dispose();
    this.shrine = null;
    this.trial = null;
    // 第六关的机制实体挂在世界坐标里，换关 / 重开前必须一起清
    this.#clearSeraphSkills();
    this.#clearMechanic();
    this.boss?.dispose();
    this.boss = null;
  }

  // ---------- 逐帧 ----------
  update(dt, t) {
    // 海克斯客机：还没收到房主 seed，先不开关（避免用错误 BOSS 演一遍过场）
    if (this.hexWaiting) {
      this.hexWaitT += dt;
      if (this.hexWaitT > 5) {
        this.hexWaiting = false;
        this.startStage(this.opts.stage || 1);
      }
      return;
    }
    // 海克斯房主：开局 6 秒内重发 seed，兜住晚到/重连的客机
    if (this.variant === 'hex' && this.isHost && this.hexNeedSync > 0) {
      this.hexNeedSync -= dt;
      this.hexSyncT -= dt;
      if (this.hexSyncT <= 0) {
        this.hexSyncT = 0.5;
        this.net?.send({
          t: 'bossStage', stage: this.stage,
          hexSeed: this.hexPlan?.seed, hexStages: this.runStageCount,
        });
      }
    }
    if (!this.boss) return;
    // 非战斗阶段（结算/过场）不再保留机制光环
    if (this.phase !== 'fight' && this.mech) this.#clearMechanic(false);
    this.#updateRemoteFoot(dt);
    if (this.trial) this.shrine.update(dt, this.trial, this.mech, this.boss, this.weakT, this.phase);
    if (this.realm) this.scenery.update(dt, this.realm, this.players, this.boss, this.phase === 'fight' && !this.boss.dead);
    if (this.storm) {
      if (this.storm.flash > 0 && this.harbor.lastRound !== this.storm.round) {
        this.harbor.lastRound = this.storm.round;
        audio.play('storm_thunder', {gap: 450});
        const strike = this.storm.strike;
        this.fx?.play('fxLightningStrike', strike.x, .3, strike.z, 1.9);
      }
      this.harbor.update(dt, this.storm, this.players, this.phase === 'fight' && !this.boss.dead, this.myId);
    }
    // 受击红闪衰减（过场/结算阶段也衰减，否则进关时残留一层红屏）
    if (this.hurtFlash > 0) this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.9);
    if (this.mechPulse > 0) this.mechPulse = Math.max(0, this.mechPulse - dt * 1.6);
    // 死亡全屏光圈：结算/过场阶段也要继续播完
    this.deathBurst?.update(dt);
    this.#updateArcs(dt);
    // 海克斯：核心/卡牌倒计时与事件（过场、战斗、结算阶段都要跑）
    this.#updateHex(dt);
    if (this.phase === 'intro') {
      this.boss.updateIdle(dt);
      // 海克斯：核心/卡牌没选完时冻结过场，别让卡还在选就已经进倒计时。
      if (!this.#hexPicking()) {
        this.introT += dt;
        if (this.introT >= this.introLen) {
          this.phase = 'countdown';
          this.countdown = 3.999;
          // BOSS 入场慢镜：过场结束、倒计时接管的这一拍
          this.opts.onSlowMo?.(0.35, 0.8);
          this.opts.onCutsceneEnd?.();
        }
      }
      // 过场也定期发 bossState：房主一选完核心，客机立即拿到 hexCore 并同步解冻。
      if (this.isHost) this.#sendSync(dt);
      return;
    }
    if (this.phase === 'countdown') {
      this.boss.updateIdle(dt);
      if (!this.#hexPicking()) {
        this.countdown -= dt;
        if (this.countdown <= 0) {
          this.phase = 'fight';
          this.stageElapsed = 0;
          this.#beginFight();
        }
      }
      if (this.isHost) this.#sendSync(dt);
      return;
    }
    if (this.phase === 'fight') {
      this.stageElapsed += dt;
      if (this.trial && !this.boss.dead) this.#updateInferno(dt);
      if (this.storm && !this.boss.dead) this.#updateStorm(dt);
      if (this.realm && !this.boss.dead) this.#updateRealm(dt);
      this.#checkPhase();
      // 状态计时必须先减：以前放在 boss.update 之后，一旦 Boss 内部某帧抛异常
      // （2026-11-22 泡泡网格 m.uniforms 就是这么炸的），这一行永远跑不到，
      // 控制状态的剩余时间冻住 → 异常每帧重抛 → 整局“完全动弹不得”，只能重开。
      // 状态计时属于 BossMode 自己的数据，先推进才能保证单帧异常不会变成死锁。
      this.#updateStatusTimers(dt);
      this.#updateHeroHits(dt);
      this.boss.update(dt, t);
      this.#updateBossRecoil(dt);
      this.#updatePlayers(dt);
      this.#updateWeapons(dt);
      this.#updateAiWeapons(dt);
      this.#decayAggro(dt);
      this.#updateCombo(dt, this.players.get(this.myId));
      // 全员团队大招：AI 自动加 F + 蓄力/光束/爆点时间轴 + 过场倒计时
      this.#updateTeamUltDelayed(dt);
      this.#updateTeamUltPending(dt);
      this.#updateTeamUltTimeline(dt);
      if (this.teamUltCutsceneT > 0) this.teamUltCutsceneT = Math.max(0, this.teamUltCutsceneT - dt);
      this.#updateRescues(dt);
      this.#updateWhirlpools(dt);
      this.#updateFormationZones(dt);
      this.#updateProjectiles(dt);
      this.#updateBursts(dt);
      this.#updateTraps(dt);
      this.#updateArenaItems(dt);
      this.#updateHazards(dt);
      this.#updateDelayedHits(dt);
      // 第六关：金色光球 / 分身 / 双环 / 圣痕的推进
      this.#updateSeraphSkills(dt);
      this.#updateThunder(dt);
      this.#updateVortexChase(dt);
      this.#updateHealPacks(dt);
      this.#updateFootFx(dt);
      this.skillFx.update(dt, this.camera);
      // 第四关：吸取要跟着船的运动逐帧推，水柱浪的半径由 SkillFx 推进，
      // 这里只负责“波前扫到船”的判定；安全柱纯表现
      this.#updatePull(dt);
      this.#updateGeyserWave(dt);
      this.#updateLavaWave(dt);
      this.#updateFlameSweep(dt);
      this.#updateShadowZone(dt);
      this.#updateSafePillar(dt);
      this.#updateLavaZones(dt);
      this.#updateMechanic(dt);
      this.#updateMinions(dt);
      this.#updateItemBoxes(dt);
      this.#updateFireCores(dt);
      this.#updateSafeRing(dt);
      this.#updateCoreWave(dt);
      // 第三关：两船贴身互斥放电；第四关：血祭祭坛引导
      this.#updateChargeLink(dt);
      this.#updateBloodAltar(dt);
      // 第三十八轮个性化玩法：棋盘雷 / 旋转激光 / 召唤门队列 / 难度递增 / 近身反制
      this.#updateGridThunder(dt);
      this.#updateLaserSweep(dt);
      this.#updateGateQueue(dt);
      this.#updatePressure();
      if (!this.realm?.active) this.#updateCloseCounter(dt);
      this.#checkStageEvents();
      if (this.isHost) this.#sendSync(dt);
      return;
    }
    if (this.phase === 'clear') {
      this.#updateHeroHits(dt);
      this.boss.update(dt, t);
      this.#updateProjectiles(dt);
      this.#updateBursts(dt);
      this.skillFx.update(dt, this.camera);
      this.#updateItemBoxes(dt);
      // 客机/房主放的 1~6 与究极大招也可能正好击杀 BOSS：远端施法时间轴
      // 原来只在 fight 阶段（#updateFootFx）推进，BOSS 一死就冻住，
      // p.remoteCast 永远清不掉 → 之后 10Hz 的 fp 全被挡住，远端角色卡在施法姿态。
      // 结算阶段继续推进，让动作自然播完并清掉 remoteCast。
      this.#updateRemoteCasts(dt);
      // 协同大招可能在击杀 BOSS 的那一刻还没演完：结算阶段继续推进时间轴，
      // 到 recoverAt 自然 releaseCast 并把骨骼放回基础姿态。
      // 旧逻辑只在 fight 阶段推进，BOSS 一死时间轴冻住 → 全员定格施法动作，
      // 联机时房主还会按 10Hz 的 fp 快照反复重播客机的 F 大招（用户反馈的“一直重复”）。
      this.#updateTeamUltDelayed(dt);
      this.#updateTeamUltTimeline(dt);
      // 选卡面板开着时冻结清关倒计时：玩家挑完卡后才继续走向传送门/下一关。
      // 以前 clearT 在选卡时照走，玩家读完三张卡说明时门已经开好了。
      const picking = this.#hexPicking();
      if (!picking) {
        this.clearT -= dt;
        // BOSS 倒下后角色仍需能走动：#updateWeapons 只在 fight 阶段跑，
        // 这里补一次下车移动，口径与传送门阶段的赛艇一致。
        const meClear = this.players.get(this.myId);
        if (meClear?.onFoot) this.#updateOnFoot(dt, meClear);
      }
      // 清关阶段：护盾罩继续跟随角色走向传送门，不要留在 BOSS 倒下的位置
      this.#updateHeroShieldFollow(dt);
      // clear / portal 阶段也要继续发 bossState：这两个阶段最长能停十几秒，
      // 期间如果客机切到后台再切回来，没有状态流就永远追不上（也拿不到门的坐标）
      if (this.isHost) this.#sendSync(dt);
      if (this.clearT <= 0) {
        // 海克斯：打完本局计划的最后一层，先弹「继续挑战 / 结束领奖」，
        // 玩家选完才升起对应用途的传送门。以前这里先升一扇普通门，玩家开进门里
        // 才被切进 endless 且锁舵，又没有面板可点 —— 就是"啥也没有、动不了"。
        if (this.variant === 'hex' && this.stage >= this.runStageCount) this.#openEndless();
        // 最后一关直接终局；其余关不再自动跳关，而是升起传送门等全员进入
        else if (this.stage >= BOSS_LEVELS.length) this.#advanceStage();
        else this.#openPortal();
      }
      return;
    }
    if (this.phase === 'portal') {
      this.#updateHeroHits(dt);
      this.boss?.update(dt, t);
      this.#updateProjectiles(dt);
      this.#updateBursts(dt);
      this.skillFx.update(dt, this.camera);
      this.#updateItemBoxes(dt);
      // 传送门阶段也要推进远端施法时间轴：大招收尾跨过阶段时不能卡住。
      this.#updateRemoteCasts(dt);
      // 传送门阶段赛艇还能开，艇毁下车的角色也必须同口径可移动。
      const mePortal = this.players.get(this.myId);
      if (mePortal?.onFoot) this.#updateOnFoot(dt, mePortal);
      // 传送门阶段同样让护盾罩跟随，直到真正换关才清
      this.#updateHeroShieldFollow(dt);
      if (this.isHost) this.#sendSync(dt);
      this.#updatePortal(dt);
      return;
    }
    if (this.phase === 'endless') {
      this.#updateHeroHits(dt);
      // 无尽选择阶段：BOSS 已倒下，但玩家还能开船（面板只是问一句，不接管操控）。
      // 以前这里只推进残骸与特效，玩家一进这个阶段就“油门没反应”，
      // 加上面板回调没接上，看起来就是“啥也没有、动不了”。
      this.boss?.update(dt, t);
      this.#updatePlayers(dt);
      this.#updateProjectiles(dt);
      this.#updateBursts(dt);
      this.skillFx.update(dt, this.camera);
      this.#updateItemBoxes(dt);
      // 无尽选择阶段同样推进远端施法时间轴，避免卡在施法姿态。
      this.#updateRemoteCasts(dt);
      // 无尽选择阶段同理：面板不接管角色脚下移动。
      const meEndless = this.players.get(this.myId);
      if (meEndless?.onFoot) this.#updateOnFoot(dt, meEndless);
      if (this.isHost) this.#sendSync(dt);
      return;
    }
    if (this.phase === 'victory' || this.phase === 'defeat') {
      this.boss?.update(dt, t);
      this.#updateMinions(dt);
      return;
    }
  }

  /**
   * 屏幕外方向预警：BOSS 正在起手、但不在画面内时，返回屏幕边缘的箭头位置。
   * 屏幕内攻击不返回（玩家自己看得到红圈，不再叠一层 HUD）。
   */
  #bossOffscreenWarn() {
    if (!this.boss || this.boss.dead || this.phase !== 'fight') return null;
    if (this.boss.state !== 'telegraph' && !(this.boss.telegraph?.timer > 0)) return null;
    const cam = this.camera;
    const me = this.players.get(this.myId);
    if (!cam || !me) return null;
    const p = me.onFoot ? me.footPos : me.boat?.pos;
    if (!p) return null;
    const b = this.boss.pos;
    const dist = Math.hypot(b.x - p.x, b.z - p.z);
    const h = Math.max(2.5, (this.boss.def?.height || 7) * 0.5);
    const v = _warnV.set(b.x, h, b.z).project(cam);
    let nx = v.x;
    let ny = v.y;
    // 点在相机背后时 project 的 x/y 会翻转，这里纠正方向
    if (v.z > 1) { nx = -nx; ny = -ny; }
    // 已经在画面内（留 4% 边距）就不显示
    if (v.z <= 1 && Math.abs(nx) <= 0.96 && Math.abs(ny) <= 0.96) return null;
    const len = Math.hypot(nx, ny) || 1;
    nx /= len; ny /= len;
    const tx = Math.abs(nx) > 1e-4 ? 0.46 / Math.abs(nx) : Infinity;
    const ty = Math.abs(ny) > 1e-4 ? 0.44 / Math.abs(ny) : Infinity;
    const k = Math.min(tx, ty);
    return {
      x: 0.5 + nx * k,
      y: 0.5 - ny * k,
      angle: THREE.MathUtils.radToDeg(Math.atan2(-ny, nx)),
      dist: Math.round(dist),
    };
  }

  hudData() {
    const me = this.players.get(this.myId);
    return {
      mode: 'boss',
      bossPhase: this.phase,
      bossCountdown: this.phase === 'countdown' ? Math.ceil(this.countdown) : 0,
      boss: this.boss ? {
        // ⚠ 必须带 id：UI 靠它查 BOSS_ICON 换图标，缺了就一直回退成 emoji（2026-11-19 修）
        id: this.bossDef.id,
        name: this.bossDef.name,
        icon: this.bossDef.icon,
        title: this.bossDef.title,
        trial: this.phase !== 'fight' ? null : this.realm
          ? this.realm.hud(me, this.players, this.boss, this.mech)
          : this.storm
          ? this.storm.hud(me, this.boss, this.mech, this.players, this.variant === 'hex')
          : this.trial?.hud(this.weakT, this.mech, me, this.variant === 'hex'),
        hp: this.boss.hpRatio,
        stage: this.stage,
        stages: this.runStageCount,
        // 海克斯按「层」显示，无尽续层后不会出现“5/4”
        layer: this.variant === 'hex',
        // 破韧槽：配置了 staggerMax 的 BOSS 才显示（第 4 关没有，UI 自动收起）
        staggerEnabled: this.boss.staggerMax > 0,
        stagger: this.boss.staggerMax > 0 ? this.boss.stagger / this.boss.staggerMax : 0,
        // 破韧窗口以 BOSS 的墙钟剩余为准，避免顿帧/低帧率把倒计时拖住
        staggered: this.boss.staggerLeft > 0,
        staggerLeft: this.boss.staggerLeft,
        // BOSS 身上的控制/虚弱状态：状态条只显示当前生效的，图标 + 简短中文 + 倒计时
        debuffs: this.#bossDebuffChips(),
        // BOSS 自身的增益（二阶段变身 / 本关核心机制）：显示在血条下方第二排
        buffs: this.#bossBuffChips(),
      } : null,
      // 玩家身上的负面状态（感电/灼热）：与竞速模式共用 #hud-debuffs 那排胶囊
      debuffs: this.#playerDebuffChips(me),
      playerHp: me ? Math.max(0, me.hp) : 0,
      playerMaxHp: PLAYER_MAX_HP,
      // 船体耐久 / 下车近战状态（HUD 以后可直接画第二条耐久条）
      vehicleHp: me ? Math.max(0, me.vehicleHp ?? VEHICLE_HP) : VEHICLE_HP,
      vehicleMaxHp: VEHICLE_HP,
      onFoot: !!me?.onFoot,
      // 技能图标走真图：/icons/skills/pve/<char>_<skillId>.png（清单 src/ui/skillIconManifest.js）。
      // 没有素材的招仍回落到 HeroSkills#skillIconDataUrl 的程序化 canvas。
      // char 兜底再查一次 charRigs：构造 BossMode 时角色模型可能还没加载完（heroId 为空）。
      char: this.heroId || this.charRigs.get(this.myId)?.def?.id || '',
      skillArt: 'pve',
      footSkillCd: Math.max(0, me?.footSkillCd || 0),
      // J/K 距离按角色分档，UI tooltip 与探针都读这里。
      footRange: { attack: this.footRange.attack, skill: this.footRange.skill },
      // Shift 闪避：0.4s 无敌窗口 + 冷却；HUD 单独画一格，探针也读这里。
      footDodge: me?.onFoot ? {
        cd: Math.max(0, me.footDodgeCd || 0),
        max: FOOT_DODGE_CD,
        active: (me.footDodgeT || 0) > 0,
      } : null,
      // 下车六招技能栏：1-6 键 + 独立冷却，图标由 ui.js 程序化生成。
      heroSkills: me?.onFoot ? this.heroSkills.map((s) => ({
        id: s.id, key: s.key, name: s.name, cd: s.cdLeft, maxCd: s.cd,
        color: s.color, glyph: s.glyph, tip: s.tip,
      })) : [],
      // 「堕翼禁言」：封印期间整条技能栏变灰，并把剩余秒数顶在栏上方
      heroSilenced: !!(me?.onFoot && (me.silenceT || 0) > 0),
      heroSilencedLeft: me?.onFoot ? Math.max(0, me.silenceT || 0) : 0,
      // 第七格究极大招：条件、缺项和每关一次状态都在 HUD 上可见。
      heroUlt: me?.onFoot && this.heroUlt ? (() => {
        const u = this.heroUlt;
        const s = this.#heroUltState(me);
        return {
          id: u.id, key: u.key, name: u.name, glyph: u.glyph, color: u.color,
          tip: u.tip, cond: u.cond, ready: s.ready, used: s.used,
          progress: s.progress, missing: s.missing,
        };
      })() : null,
      playerAlive: me?.alive ?? false,
      revives: me?.revives ?? 0,
      respawnLeft: me && !me.alive && me.respawn > 0 ? me.respawn : 0,
      // 左上玩家列表：自己排第一，其余按进场顺序；AI 也列出来并打标
      party: [...this.players.values()]
        .map((p) => ({
          id: p.id,
          name: this.order.find((e) => e.id === p.id)?.name || p.id,
          avatar: p.avatar || '',
          hp: Math.max(0, p.hp),
          maxHp: PLAYER_MAX_HP,
          // 左下双血条：赛艇耐久单独一路（归零＝下车），角色血量仍走 hp/maxHp。
          // 联机时 vh 由房主快照下发，客机照抄，不能本地重算。
          vehicleHp: Math.max(0, p.vehicleHp ?? VEHICLE_HP),
          vehicleMaxHp: VEHICLE_HP,
          shield: Math.max(0, p.shield || 0),
          shieldMax: PLAYER_MAX_HP * 0.3,
          alive: p.alive,
          revives: p.revives,
          ai: !!p.ai,
          me: p.id === this.myId,
          taken: Math.round(p.taken || 0),
          // 传送门阶段：已在门内的玩家在列表里打勾
          ready: !!this.portal && this.portal.ready.has(p.id),
        }))
        .sort((a, c) => (c.me ? 1 : 0) - (a.me ? 1 : 0)),
      bossStageName: this.level?.name || '',
      // 每关都用实际天气（classic = 主题自带；海克斯 = 计划随机抽取）
      weather: this.hexWeather,
      // 海克斯天气的玩法增益（悬停说明用，classic 为 null）
      weatherFx: this.hexWeatherFx
        ? { icon: this.hexWeatherFx.icon, name: this.hexWeatherFx.name, desc: this.hexWeatherFx.desc }
        : null,
      items: this.myItems.map((it) => (it ? BOSS_ITEM_DEFS[it] : null)),
      shield: this.localBoat ? Math.max(0, this.localBoat.shieldTimer || 0) : 0,
      weapon: this.weapons.def,
      weaponHeat: this.weapons.heatRatio,
      weaponOverheat: this.weapons.overheat > 0,
      weaponCharge: this.weapons.chargeRatio,
      // 底部技能轨道用：氮气瓶数 / 加速剩余 / 集气进度
      nitroBottles: this.localBoat?.nitroBottles || 0,
      nitroBoost: this.localBoat?.boostTimer || 0,
      nitroCharge: this.localBoat?.nitroCharge || 0,
      nitroAllowed: this.localBoat ? this.localBoat.nitroAllowed !== false : true,
      // 焚风灼膛剩余秒数 / 火力核心超载剩余秒数（左上舰炮面板显示倒计时）
      weaponLock: me ? Math.max(0, me.weaponLock || 0) : 0,
      overload: Math.max(0, this.overloadT || 0),
      // 火力核心位置：小地图画金色菱形（场上没有时为 null）
      fireCore: this.fireCores.length
        ? { x: this.fireCores[0].x, z: this.fireCores[0].z }
        : null,
      // 过关传送门位置：小地图画紫色光环 + 引导虚线（门在场地圈内随机，没标记很难找）
      portal: this.portal ? { x: this.portal.x, z: this.portal.z } : null,
      comboCharge: this.comboCharge / 100,
      comboBonus: this.partyCharge?.until > this.stageElapsed ? this.partyCharge.hint : '',
      comboReady: this.comboReady,
      // 真·双人合击：自己是否已预备 / 最近队友是谁、攒到多少（HUD 提示用）
      comboArmed: this.comboArmed,
      comboMateName: this.order?.find((e) => e.id === this.comboMateId)?.name || null,
      comboMateCharge: this.comboPeers.get(this.comboMateId)?.charge ?? null,
      aggroMine: (this.aggro.get(this.myId) || 0) > 6,
      damageDealt: this.totalDamage,
      damageMine: this.damageByPlayer.get(this.myId) || 0,
      bossInvuln: me ? Math.max(0, me.invuln) : 0,
      // ---- 受击反馈 / 承伤统计（HUD 边缘红闪 + 阵亡面板） ----
      hurtFlash: this.hurtFlash,
      // 第六关「圣阳灼世」的刺目白光：走 UI 已有的 #flash-overlay
      flash: this.mechFlash || 0,
      // 当前核心机制的进度（左下细读条 + 屏幕边缘染色）
      mech: this.mech ? {
        id: this.mech.id, name: this.mech.name, icon: this.mech.icon,
        active: !!this.mech.active,
        t: this.mech.t, warn: this.mech.warn, dur: this.mech.dur,
        left: Math.max(0, this.mech.warn + this.mech.dur - this.mech.t),
      } : null,
      // 机制伤害脉冲：被机制咬到时给一次额外的边缘闪光
      mechPulse: this.mechPulse || 0,
      // BOSS 在屏幕外起手：屏幕边缘箭头 + 距离（屏幕内攻击为 null）
      bossWarn: this.#bossOffscreenWarn(),
      lastHit: me?.lastHit || null,
      deathHit: me?.deathHit || null,
      takenMine: me?.taken || 0,
      takenBy: me
        ? [...me.takenBy.entries()]
          .map(([source, dmg]) => ({ source, dmg: Math.round(dmg) }))
          .sort((a, b) => b.dmg - a.dmg)
        : [],
      // 承伤排名：本关挨伤害最多的排第一（和队员 + AI 一起比）
      takenRank: me ? this.#takenRank(this.myId) : 0,
      takenRankTotal: this.players.size,
      // 海克斯常驻词缀条 / 构筑面板（classic 为 null）
      hex: this.hexBuildInfo(),
    };
  }

  /** BOSS 状态条数据：只返回当前生效的状态，避免空槽占画面 */
  #bossDebuffChips() {
    const s = this.bossStatus;
    const defs = [
      ['vulnerable', '💫', '虚弱'],
      ['silence', '🔇', '沉默'],
      ['reverse', '😵', '失控'],
      ['blind', '🌑', '致盲'],
      ['confuse', '🌀', '混乱'],
      ['slow', '🐢', '减速'],
      ['dive', '🌊', '沉水'],
      // 漩涡水泡：浮空期间不能起技能，玩家要靠这个状态条判断输出窗口
      ['bubble', '🫧', '浮空'],
      // 下车技能挂的控制：冰封/中毒走独立计时，但 chip 统一从 bossStatus 读，
      // 这样房主与客机共用同一条状态快照，不需要各端自己算 DoT。
      ['frozen', '❄', '冰封'],
      ['poison', '☠', '中毒'],
      ['heavyWound', '🩸', '重伤'],
      ['launch', '⬆', '挑飞'],
    ];
    return defs
      .filter(([key]) => (s[key] || 0) > 0.05)
      .map(([key, icon, label]) => ({ key, icon, label, left: Number(s[key].toFixed(1)) }));
  }

  /**
   * BOSS 增益条：显示在血条下方第二排。
   * 内容 = 二阶段变身的属性加成（变身完成后常驻）+ 本关核心机制的当前阶段。
   * left 为 null 表示常驻（不画倒计时），只有机制是限时的。
   */
  #bossBuffChips() {
    const out = [];
    const cfg = this.bossDef?.phaseShift;
    if (cfg?.buff && (this.boss?.phaseIndex || 0) > 0) {
      const parts = [];
      const pct = (v) => Math.round(Math.abs(v - 1) * 100);
      if (cfg.buff.speed && cfg.buff.speed !== 1) {
        parts.push(`移速${cfg.buff.speed > 1 ? '+' : '-'}${pct(cfg.buff.speed)}%`);
      }
      if (cfg.buff.cooldown && cfg.buff.cooldown !== 1) {
        parts.push(`出招${cfg.buff.cooldown < 1 ? '-' : '+'}${pct(cfg.buff.cooldown)}%`);
      }
      if (cfg.buff.damage && cfg.buff.damage !== 1) {
        parts.push(`伤害${cfg.buff.damage > 1 ? '+' : '-'}${pct(cfg.buff.damage)}%`);
      }
      out.push({
        key: 'enrage', buff: true,
        icon: cfg.theme === 'thunder' ? '⚡' : '🔥',
        label: `${cfg.name || '狂热'}${parts.length ? ' · ' + parts.join(' ') : ''}`,
        left: null,
      });
    }
    const m = this.mech;
    if (m && !this.trial && !this.storm && !this.realm) {
      const warning = m.t < m.warn;
      out.push({
        key: m.id, buff: true,
        icon: m.icon,
        label: `${m.name}${warning ? ' · 预警' : ''}`,
        left: Math.max(0, m.warn + m.dur - m.t),
      });
    }
    return out;
  }

  /** 玩家自身负面状态（感电/灼热）：竞速模式那排胶囊直接复用 */
  #playerDebuffChips(me) {
    if (!me?.alive) return [];
    const out = [];
    if ((me.shockT || 0) > 0.05) {
      out.push({ key: 'shock', icon: '⚡', label: '感电 · 雷伤+30% / 技能CD+30%', t: me.shockT });
    }
    if ((me.mechBurnT || 0) > 0.05) {
      out.push({ key: 'burn', icon: '🔥', label: '灼热 · 持续灼烧', t: me.mechBurnT });
    }
    if ((me.silenceT || 0) > 0.05) {
      out.push({ key: 'silence', icon: '🔇', label: '堕翼禁言 · 无法使用技能', t: me.silenceT });
    }
    if (this.mech?.active && this.mech.id === 'solarScorch') {
      out.push({ key: 'blind', icon: '☀', label: '圣光刺目 · 视野模糊', t: Math.max(0, this.mech.warn + this.mech.dur - this.mech.t) });
    }
    // 机制压制：英雄阶段只看 footSpeedMul（血月低语 / 焚海热浪 / 圣阳灼世都会写它）
    if (me.onFoot && (me.footSpeedMul || 1) < 0.95) {
      const left = this.mech ? Math.max(0, this.mech.warn + this.mech.dur - this.mech.t) : 0.5;
      out.push({
        key: 'slow', icon: '🐢',
        label: `机制压制 · 移速 ${Math.round(((me.footSpeedMul || 1) - 1) * 100)}%`,
        t: left,
      });
    }
    return out;
  }

  /** 承伤排名（按本关累计承伤，含 AI 陪练）：1 = 挨打最多 */
  #takenRank(id) {
    const sorted = [...this.players.values()]
      .sort((a, b) => (b.taken || 0) - (a.taken || 0));
    return sorted.findIndex((p) => p.id === id) + 1;
  }

  // ---------- 玩家状态 ----------
  /** 下车时相机改跟角色替身；上车返回 null。 */
  getFollowTarget() {
    const me = this.players.get(this.myId);
    return me?.onFoot ? this.footCameraTarget : null;
  }

  /**
   * 下车角色战的锁头点：始终看向 BOSS，而不是角色前方。
   * BOSS 倒下 / 传送门阶段返回 null，让 Game 走回普通追尾，
   * 这样玩家能看清门和移动方向，也不会对着尸体开车。
   */
  getFootLockTarget() {
    const me = this.players.get(this.myId);
    const boss = this.boss;
    if (!me?.onFoot || !boss || boss.dead || this.phase === 'portal') return null;
    return {
      x: boss.pos.x,
      y: Math.max(2.6, (boss.def?.height || 7) * 0.38),
      z: boss.pos.z,
    };
  }

  /** 下车站位：船的右前方，避免被追尾机位的船体 / HUD 挡住。 */
  #footAnchor(boat) {
    const h = boat.heading || 0;
    const fx = Math.sin(h), fz = Math.cos(h);
    const rx = Math.cos(h), rz = -Math.sin(h);
    return { x: boat.pos.x + rx * 3.4 + fx * 1.2, z: boat.pos.z + rz * 3.4 + fz * 1.2 };
  }

  /**
   * 远端下车锚点（2026-12-05 双开位置不同步修复）。
   *
   * 旧口径：所有端进 #enterFootMode 都用「本地看到的 boat.pos」算锚点。
   * 但每台客机看到的对方船位来自各自的 boatState 快照，本身就不同步；
   * 结果同一个人在 A 屏幕从 (x1,z1) 起步、在 B 屏幕从 (x2,z2) 起步，
   * 之后 WASD 位移方向一致、起点却错开，两边永远对不上。
   *
   * 新口径：远端玩家下车时，锚点必须由「下车那台机上报的权威位置」给出
   * （房主走 bossFootState，客机走 party 快照的 fx/fz）。只有本机 / AI
   * 才用本地船位算——它们本来就是这份状态的拥有者。
   */
  #footAnchorFromNet(p, net) {
    if (!net || !Number.isFinite(net.x) || !Number.isFinite(net.z)) return this.#footAnchor(p.boat);
    const h = Number.isFinite(net.h) ? net.h : (p.boat.heading || 0);
    return { x: net.x, z: net.z, h };
  }

  /** 艇毁光效：一颗爆闪核心 + 两圈扩散光环，0.9 秒后自清。 */
  #spawnBoatDestroyFx(p) {
    const x = p.boat.pos.x, z = p.boat.pos.z;
    this.fx.play('fxSonicBoom', x, 1.4, z, 2.2);
    this.fx.play('fxMagic2Holy', x, 2.2, z, 1.6);
    audio.play('boss_damage_ranged', { gap: 0 });
    const group = new THREE.Group();
    group.position.set(x, 1.2, z);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(1.05, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe1a0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    group.add(core);
    const rings = [0, 1].map((i) => {
      const ring = runeBand(
        bandGeometry(1.22 + i * 0.55, 1.6 + i * 0.55, 64),
        new THREE.MeshBasicMaterial({ color: i ? 0x8fe8d0 : 0xffc46b, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = i * 0.35;
      group.add(ring);
      return ring;
    });
    this.scene.add(group);
    this.footFx.push({ group, core, rings, t: 0, dur: 0.9 });
  }

  #clearFootFx() {
    for (const fx of this.footFx) {
      fx.group.removeFromParent();
      fx.core.geometry.dispose(); fx.core.material.dispose();
      for (const r of fx.rings) { r.geometry.dispose(); r.material.dispose(); }
    }
    this.footFx.length = 0;
  }

  /**
   * 清关 / 传送门阶段：战斗循环里不再跑 #updatePlayers，护盾罩的 follow 回调
   * 因此不会被推进，绿罩会停在 BOSS 倒下的坐标上。这里单独推一次跟随，
   * 让全员的护盾/光效一路贴到传送门，等换关时再统一清掉。
   */
  #updateHeroShieldFollow(dt) {
    if (!this.heroShields.size) return;
    for (const sh of this.heroShields.values()) sh.update(dt);
  }

  /**
   * 远端玩家下车态：把房主 10Hz party 快照里的脚位插值到角色 rig 上。
   * 本机不走这条（本地 WASD 连续移动，照抄 10Hz 快照会卡成跳帧）。
   */
  /**
   * 房主收客机的下车状态（2026-12-05 双开互见修复）。
   * 房主原本只在本地 #enterFootMode（自己/AI）时才让角色独立，客机下车后
   * 房主既不知道 onFoot，也拿不到角色位置 → 客机在房主屏幕上凭空消失。
   * 这里按上报把远端角色挂到世界并更新位置/朝向/基础动作，boat 由 enterFootMode 自行隐藏。
   */
  #handleFootState(msg) {
    if (!this.isHost || msg.by === this.myId) return;
    const p = this.players.get(msg.by);
    if (!p) return;
    if (msg.off) {
      // 客机回到赛艇：房主端也把角色收回去、船恢复可见
      if (p.onFoot) this.#exitFootMode(p);
      return;
    }
    if (!Number.isFinite(msg.x) || !Number.isFinite(msg.z)) return;
    if (!p.onFoot) {
      // 下车锚点用上报的即时位置：船位在各端快照里本就不同，用本地船位会让
      // 同一个人在房主/客机屏幕上从不同点起步（见 #footAnchorFromNet 注释）。
      this.#enterFootMode(p, { x: msg.x, z: msg.z, h: msg.h });
      p.footPos.set(msg.x, FOOT_GROUND_Y, msg.z);
    }
    if (!p.footNetTarget) p.footNetTarget = { x: msg.x, z: msg.z, y: msg.y || FOOT_GROUND_Y, h: msg.h || 0 };
    else {
      p.footNetTarget.x = msg.x;
      p.footNetTarget.z = msg.z;
      p.footNetTarget.y = Number.isFinite(msg.y) ? msg.y : p.footNetTarget.y;
      p.footNetTarget.h = Number.isFinite(msg.h) ? msg.h : p.footNetTarget.h;
    }
    if (Number.isFinite(msg.vh)) p.vehicleHp = Math.max(0, msg.vh);
    // 基础站姿/跑步姿态与一次性动作都照抄：房主端也要看到客机的受击/挥砍，
    // 不能只同步 walk/run。只在语义变化时播，避免 10Hz 反复 reset 起手帧。
    // 施法期间别让 10Hz 快照的 fp 把角色拽回站姿：
    // 这是客机看不到究极大招演出的根因 —— 横幅 0.9s 里施法者 fp 还是 standStill，
    // 快照一到就把远端 pending 的 cast 顶掉，#updateRemoteCasts 再判「动作被打断」丢弃全部特效。
    // F 协同演出期间（含收势前的 hold）由 teamUlt 时间轴独占远端骨骼动作：
    // 否则 10Hz 的 fp 快照会把已经播完、停在末帧的施法动作反复重播。
    const teamUltOwnsRig = !!this.teamUltCast?.participants?.some((e) => e && e.id === p.id);
    if (msg.fp && !p.remoteCast && !p.pendingHeroCast && !teamUltOwnsRig) {
      const rig = this.charRigs.get(p.id);
      if (rig?.loaded && rig.currentKey !== msg.fp) {
        const once = !FOOT_BASE_POSES.has(msg.fp);
        rig.play(msg.fp, { fade: once ? 0.08 : 0.16, once });
      }
    }
  }

  #updateRemoteFoot(dt) {
    // rig 异步加载兜底：下车瞬间模型可能还没就绪，#enterFootMode 那次会跳过；
    // 这里每帧对全体下车玩家（含本机与单人）补做一次，幂等标记保证只执行一次。
    for (const p of this.players.values()) {
      if (!p.onFoot) continue;
      const rig = this.charRigs.get(p.id);
      this.#ensureFootRig(p, rig);
      // 下车状态 / rig 晚到的施法事件：就绪后补播，只补 3s 内的，避免放过期老特效。
      if (p.pendingHeroCast) {
        if (rig?.loaded && performance.now() - (p.pendingHeroCastAt || 0) < 3000) {
          const msg = p.pendingHeroCast;
          p.pendingHeroCast = null;
          this.#handleHeroCast(msg, true);
        } else if (performance.now() - (p.pendingHeroCastAt || 0) >= 3000) {
          p.pendingHeroCast = null;
        }
      }
    }
    // F 协同：客机收到 fire 时若某位参与者 rig 还没加载完，蓄力姿态当时被跳过；
    // 模型就绪后在这里补播一次，保证所有端都看到同一套起手骨骼。
    const tc = this.teamUltCast;
    if (tc?.rigPlayedIds && tc.t >= (tc.windupAt || 0)) {
      const late = (tc.participants || []).filter(
        (e) => !tc.rigPlayedIds.has(e.id) && this.charRigs.get(e.id)?.loaded,
      );
      if (late.length) this.#playTeamUltCast(late, tc);
    }
    if (this.solo) return;
    const a = 1 - Math.exp(-12 * dt);
    for (const p of this.players.values()) {
      if (p.id === this.myId || !p.onFoot || !p.footNetTarget) continue;
      const t = p.footNetTarget;
      p.footPos.x += (t.x - p.footPos.x) * a;
      p.footPos.z += (t.z - p.footPos.z) * a;
      p.footY += (t.y - p.footY) * a;
      let dh = t.h - p.footHeading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      p.footHeading += dh * a;
      // boat.pos 保持逻辑位同步：远端 BOSS 瞄准/小怪追击都读它
      p.boat.pos.x = p.footPos.x;
      p.boat.pos.z = p.footPos.z;
      p.boat.heading = p.footHeading;
      this.charRigs.get(p.id)?.follow(p.footPos.x, p.footY, p.footPos.z, p.footHeading);
    }
  }

  #updateFootFx(dt) {
    // 远端玩家的施法事件帧：房主也要看客机，所以这里不判断 isHost。
    this.#updateRemoteCasts(dt);
    for (let i = this.footFx.length - 1; i >= 0; i--) {
      const fx = this.footFx[i];
      fx.t += dt;
      const k = Math.min(1, fx.t / fx.dur);
      fx.core.scale.setScalar(1 + k * 3.4);
      fx.core.material.opacity = 0.9 * (1 - k);
      fx.rings.forEach((r, j) => {
        r.scale.setScalar(1 + k * (2.4 + j * 0.5));
        r.material.opacity = 0.85 * (1 - k);
      });
      if (k >= 1) {
        fx.group.removeFromParent();
        fx.core.geometry.dispose(); fx.core.material.dispose();
        for (const r of fx.rings) { r.geometry.dispose(); r.material.dispose(); }
        this.footFx.splice(i, 1);
      }
    }
    // 箭矢飞行 / 光束 / 毒池：命中回调在这里触发伤害结算，视觉判定同源。
    this.arrowFx?.update(dt);
    // 毒箭 DoT：每 0.5s 跳一次伤，走既有权威伤害链路。
    for (let i = this.dots.length - 1; i >= 0; i--) {
      const d = this.dots[i];
      d.left -= dt;
      d.tick -= dt;
      if (d.tick <= 0 && this.boss && !this.boss.dead) {
        d.tick = 0.5;
        this.#dealBossDamage(d.dps * 0.5, {
          pos: { x: d.x, z: d.z }, owner: this.myId,
          // 必须是对象：这里原来传字符串 'poison'，房主 Object.keys 会拆成
          // '0'/'1'/... 逐字符写进 bossStatus，污染整张状态表（2026-12-06 顺手修）。
          status: { poison: 0.6 },
        });
      }
      if (d.left <= 0) this.dots.splice(i, 1);
    }
  }

  /**
   * 下车角色 rig 的幂等初始化：卸到世界 + 挂武器。
   *
   * 以前整段写在 #enterFootMode 的 `if (rig?.loaded)` 里，远端收到下车快照时
   * rig 往往还在异步加载 → 这次调用直接跳过，之后再也没有补做时机：
   * 表现就是「远端角色留在船上 / 女近战看不到男弓箭的弓」。
   * 现在拆出来，#updateRemoteFoot 每帧对已下车玩家补调用，加载完立刻补齐。
   */
  #ensureFootRig(p, rig) {
    if (!p?.onFoot || !rig?.loaded || p.__footRigReady) return;
    p.__footRigReady = true;
    // 下车后角色放大到原型的 1.55 倍，追尾镜头里才看得清动作。
    rig.detachToWorld(p.footPos.x, p.footY, p.footPos.z, p.footHeading, FOOT_SCALE);
    rig.basePose = 'standStill';
    rig.setSpeed(1);
    rig.play('standStill', { fade: 0.1 });
    rig.play('hit', { once: true });
    // 构造时 charRigs 可能还没建全；下车这一刻再补一次按职业预载（幂等）。
    this.#preloadCharacterFx();
    this.#attachHeroWeapon(p, rig);
  }

  /** 按角色语义挂武器并接上 aura；attach* 自身幂等，可安全重复调用。 */
  #attachHeroWeapon(p, rig) {
    if (!rig?.loaded || !p) return;
    // aura 回调按角色绑定：切人/复活后旧回调不能继续给新武器染色。
    if (rig.__weaponFor === p.id) return;
    rig.__weaponFor = p.id;
    if (rig.def?.id === 'boy01') {
      // 图4 常驻弓身火焰：弓异步加载完成后由 callback 挂 aura。
      rig.onBowReady = (bow) => {
        if (rig.__weaponFor === p.id) this.arrowFx?.attachBowAura(bow);
      };
      Promise.resolve(rig.attachBow?.()).then((bow) => {
        // attachBow 的返回值是布尔（已挂/成功），弓本体要看 rig.bow
        if (bow && rig.__weaponFor === p.id) this.arrowFx?.attachBowAura(rig.bow || bow);
      });
    } else if (rig.def?.id === 'yaoshi01') {
      // 法杖异步加载完成后挂翠绿雾光：P2_CosmicMist 染薄荷绿 + three.js 轻粒子。
      Promise.resolve(rig.attachStaff?.()).then(() => {
        if (rig.staff && rig.__weaponFor === p.id) this.arrowFx?.attachStaffAura(rig.staff);
      });
    } else if (rig.def?.id === 'tank01') {
      // 磐盾：左手盾牌（盾面朝前、长轴竖直，盾背中心压在掌心），右手先用默认程序化剑占位。
      // 剑模型用户稍后发，届时在这里换成专属 URL 与挂姿即可。
      // 2026-12-14 修：旧版只传 span 1.1，盾牌继承了手骨 rest 旋转 → 整块躺平漂在胸前。
      Promise.resolve(rig.attachShield?.('/models/tank_shield.glb', {
        span: 0.75, side: 0.24, forward: 0.1, lift: 0.03,
      })).then(() => {
        if (rig.shield && rig.__weaponFor === p.id) {
          rig.shield.traverse(node => {
            if (!node.isMesh) return;
            const gild = material => {
              const copy = material.clone();
              copy.emissive?.setHex(0x4f2905);
              return copy;
            };
            node.material = Array.isArray(node.material) ? node.material.map(gild) : gild(node.material);
          });
        }
      });
      Promise.resolve(rig.attachSword?.()).then(() => {
        // 2026-12-15：磐盾换用户上传的新剑，外焰改成专属的金色圣焰（只包刃口 + 剑尖），
        // 不再复用樱桃那套橙红火舌。
        if (rig.sword && rig.__weaponFor === p.id) {
          this.arrowFx?.attachSwordAura(rig.sword, { style: 'holyGold' });
        }
      });
    } else if (rig.def?.id === 'shushi01') {
      // 术士：用户给的 fazhang.glb 减面版（1.8MB）+ Effects.js 预留的
      // 血红五芒星 / 紫暗光球双层 aura，特效池不另找素材。
      // 挂姿按 standStill 姿态在独立预览页量出来（tools/anim-viewer/warlock-page）：
      // 手骨局部四元数让杖身竖直、略前倾；offsetLocal 只做纯平移，把杖身握点
      // 放回掌心（手骨子骨节 R_*1 指向 -Z，掌心约在 z=-0.022），不再偏到手外侧。
      Promise.resolve(rig.attachStaff?.('/models/hero_warlock_staff.glb', {
        span: 0.98,
        gripRatio: 0.3,
        quaternion: [0.531, 0.09, -0.09, 0.838],
        offsetLocal: [0.002, 0.004, -0.024],
      })).then(() => {
        if (rig.staff && rig.__weaponFor === p.id) this.arrowFx?.attachWarlockAura(rig.staff);
      });
    } else {
      Promise.resolve(rig.attachSword?.()).then(() => {
        // 剑异步加载完成后挂橙金火焰外圈（怪物模式 / 海克斯模式共用）。
        if (rig.sword && rig.__weaponFor === p.id) this.arrowFx?.attachSwordAura(rig.sword);
      });
    }
  }

  /**
   * 角色战斗特效按职业预载。Effects 已改成 char* 懒加载：
   * 不在这里点名，船战/大厅就不会为角色特效付内存和加载时间。
   */
  #preloadCharacterFx() {
    const common = [
      'charUndine5', 'charBlow15', 'charSylph15', 'charLight4', 'charPhantasmMeteorSingle',
    ];
    const byHero = {
      girl01: [
        'charBlow6', 'charSlash7', 'charSlash12',
        'charUltBlow1', 'charUltBlow5', 'charUltBlow7', 'charUltBlow9',
        'charUltBlow11', 'charUltBlow13', 'charUltThunder2', 'charGohlem5',
        'charHalo', 'charHalo2', 'charRadial', 'charHozyo', 'charS1MagmaAura',
      ],
      boy01: [
        'charArrow1', 'charSpear2', 'charLance3', 'charFlame',
        'charUltBlow3B', 'charUltBlow7', 'charUltBlow13', 'charSylph15',
      ],
      yaoshi01: [
        'charMagicLight', 'charCure3', 'charCure5', 'charFlame',
        'charFire1', 'charMagicFire', 'charUltThunder1', 'charUltBlow5B',
        'charUltBlow3', 'charHozyo3', 'charCureAura4', 'charHozyo5',
        'charCure7',
      ],
      // 术士：只用 Effects.js 2026-12-06 预留的 5 个攻击魔法 + 2 个武器光效。
      shushi01: [
        'charFire1', 'charFire5', 'charDark1', 'charMagicFire', 'charMagic2Fire',
        'charMagicOrbit2', 'charDarkAura',
      ],
      // 磐盾：护盾半球 / 金色守护符文阵 / 白色彗尾 / 剑轨，全部与 BOSS 素材零重合。
      tank01: [
        'charShieldDome', 'charGuardRune', 'charMagicHeal', 'slashRibbon',
      ],
    };
    const names = new Set(common);
    for (const rig of this.charRigs.values()) {
      const list = byHero[rig?.def?.id];
      if (list) for (const n of list) names.add(n);
    }
    this.fx?.preload?.([...names]);
  }

  /**
   * 船体耐久掉完：绚光后赛艇消失，角色独立留在战场。
   * netAnchor：远端上报的权威下车位置 {x,z,h}；本机/AI 不传，用本地船位算。
   */
  #enterFootMode(p, netAnchor = null) {
    if (p.onFoot) return;
    p.onFoot = true;
    // footCd / heroSkills 是本机的输入冷却：远端下车（联机快照驱动）不能重置，
    // 否则别人一艇毁，本机 1-6 技能就全体无冷却。
    if (p.id === this.myId) {
      this.footCd = 0;
      for (const s of this.heroSkills) s.cdLeft = 0;
    }
    // 下车后 1-6 让位给角色技能槽：Q/E/1 道具槽暂停，上车自动恢复。
    if (p.id === this.myId && this.input) this.input.skillMode = true;
    // 艇毁换人的瞬间给 3 秒无敌，避免刚落地就被 BOSS 的 AoE 直接带走。
    p.invuln = Math.max(p.invuln || 0, 3);
    const anchor = this.#footAnchorFromNet(p, netAnchor);
    p.footPos = new THREE.Vector3(anchor.x, FOOT_GROUND_Y, anchor.z);
    p.footHeading = anchor.h ?? (p.boat.heading || 0);
    p.footY = FOOT_GROUND_Y;
    p.footVy = 0;
    p.footJumpCd = 0;
    p.footSkillCd = 0;
    p.footDodgeT = 0;
    p.footDodgeCd = 0;
    p._dodgeKeyHeld = false;
    p.attackHitT = 0;
    p.pendingAttack = null;
    p.boatHideT = 0.35;
    // rig 可能还没加载完（远端刚收到下车快照时尤其常见）。
    // #ensureFootRig 带幂等标记，加载完成后由 #updateRemoteFoot 每帧补做，
    // 不再出现「远端角色留在船上 / 看不到弓和剑」（2026-12-06 反馈）。
    this.#ensureFootRig(p, this.charRigs.get(p.id));
    // 客机下车瞬间立刻上报一次，房主才能马上把角色挂到世界（不等 10Hz 首个 tick）。
    if (p.id === this.myId && !this.isHost && !this.solo) {
      this.net?.send({
        t: 'bossFootState', stage:this.stage, by: this.myId,
        x: +p.footPos.x.toFixed(2), z: +p.footPos.z.toFixed(2),
        y: +p.footY.toFixed(2), h: +p.footHeading.toFixed(3),
        fp: 'standStill', vh: Math.round(Math.max(0, p.vehicleHp || 0)),
      });
    }
    this.#spawnBoatDestroyFx(p);
    if (p.id === this.myId) {
      this.weapons?.cancelCharge?.();
      this.opts.onToast?.('✨ 赛艇被击毁！3 秒无敌 · WASD 移动 / Shift 闪避(0.4s 无敌) / 空格跳跃 / J 攻击 / K 技能');
    }
  }

  /** 复活 / 下一关：赛艇复原，角色回驾驶座。 */
  #exitFootMode(p) {
    if (!p.onFoot) return;
    p.onFoot = false;
    // 下一关重新下车要重新 detach + 挂武器，不能沿用上一具 already-ready 的 rig。
    p.__footRigReady = false;
    // 离场后不再补播上一局晚到的施法事件
    p.pendingHeroCast = null;
    p.remoteCast = null;
    const prevRig = this.charRigs.get(p.id);
    if (prevRig) prevRig.__weaponFor = null;
    if (p.id === this.myId && this.input) this.input.skillMode = false;
    p.vehicleHp = VEHICLE_HP;
    p.boatHideT = 0;
    p.pendingAttack = null;
    p.boat.setVisible?.(true);
    const rig = this.charRigs.get(p.id);
    if (rig?.loaded) {
      const seat = BOAT_DRIVER_SEATS[p.boat.def?.id];
      p.boat.onModelReady?.((root) => rig.attachTo(root, seat));
      rig.basePose = 'sit';
      rig.setSpeed(1);
      rig.play('sit', { fade: 0.25 });
    }
    // 回驾驶座：BOSS 立刻恢复不透明，镜头档位也回到默认（下一关不会带着贴脸机位）
    // 客机回驾驶座也要立刻告诉房主，否则房主端还站着一台"幽灵角色"。
    if (p.id === this.myId && !this.isHost && !this.solo) {
      this.net?.send({ t: 'bossFootState', stage:this.stage, by: this.myId, off: 1 });
    }
    this.bossFade?.set(1);
    if (p.id === this.myId && this.footCameraTarget?.cam) {
      this.footCameraTarget.cam.dist = 6.0;
      this.footCameraTarget.cam.height = 2.6;
      this.footCameraTarget.cam.side = 0;
    }
  }

  /**
   * A 方案：BOSS 遮挡抖动消隐。
   *
   * 判定只看「包围球 + 线段」，不做逐帧 raycast：BOSS 是几万面的骨骼模型，
   * 每帧打射线成本太高，而球体判定对「镜头钻进 BOSS」和「BOSS 横在镜头与角色之间」
   * 这两种情况都够准（球半径取战斗半径与身高的一半，取大值）。
   *
   * 覆盖率先降到 42%（再低像直接隐身），0.12s 指数过渡，避免镜头一晃就闪。
   */
  #updateBossFade(dt, me) {
    const boss = this.boss;
    const cam = this.camera;
    const fade = this.bossFade;
    // 只有「本机角色下车近战」这一段需要：赛艇阶段镜头高、不贴脸，开了反而影响读招。
    if (!boss || boss.dead || !me?.onFoot || !boss.model || !cam) {
      if (fade && fade.value < 0.999) fade.set(1);
      return;
    }
    if (!fade || fade.root !== boss.model) {
      fade?.dispose?.();
      this.bossFade = createDitherFade(boss.model);
    }
    const h = boss.def?.height || 6;
    const R = Math.max((boss.def?.radius || 5) * 0.95, h * 0.5);
    const cx = boss.pos.x;
    const cy = h * 0.42;
    const cz = boss.pos.z;
    const p = cam.position;
    // ① 机位本身已经进到 BOSS 体内 / 贴脸
    const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
    let blocked = dx * dx + dy * dy + dz * dz < R * R;
    // ② BOSS 挡在相机与角色胸口之间
    if (!blocked) {
      const chestY = me.footY + 1.3;
      blocked = segPointDistSq(
        p.x, p.y, p.z,
        me.footPos.x, chestY, me.footPos.z,
        cx, cy, cz,
      ) < R * R * 0.85;
    }
    const target = blocked ? 0.42 : 1;
    const k = 1 - Math.exp(-dt / 0.12);
    const next = this.bossFade.value + (target - this.bossFade.value) * k;
    this.bossFade.set(next > 0.985 ? 1 : next);
  }

  /** 下车后的独立战斗：移动 / 跳跃 / 普攻 / 技能 / 受击 / 相机目标。 */
  #updateOnFoot(dt, me) {
    const keys = this.input?.keys;
    const rig = this.charRigs.get(this.myId);
    const down = (k) => !!(keys?.has(k) || keys?.has(k.toLowerCase()));
    const footSpeed = FOOT_SPEED * this.#hexHeroMul(this.myId).speed * this.#realmMobility();
    // 3A 口径：技能起手 → 主动作结束这段站定施法。方向键在这段时间内完全不生效，
    // 也不会把身体从「面向 BOSS」拨回移动方向（那是角色漂移的根因）。
    // 只锁主动作窗口，不锁动画尾部的慢收尾，否则操作会发黏。
    // F 协同：从按下 F 起，整段演出（预备窗口→过场→起手→光束→爆点收尾）锁死操作。
    // 除了计时器，还直接看演出状态：只要本局协同排程/时间轴还在，地上的玩家一律锁死，
    // 不依赖 teamUltLockT 是否被网络/重置提前清零，也不依赖参与者 id 是否对得上
    // （LAN 实测曾出现「动作后还能位移」，根因就是只锁了名单里的人 + 计时被提前清）。
    const teamUltShowActive = !!this.teamUltPending || !!this.teamUltCast;
    let teamUltHeld = (me.teamUltLockT || 0) > 0 || (teamUltShowActive && me.onFoot);
    if (teamUltHeld) me.teamUltLockT = Math.max(0, (me.teamUltLockT || 0) - dt);
    const casting = (me.castLockT || 0) > 0 || teamUltHeld;
    me.castLockT = Math.max(0, (me.castLockT || 0) - dt);
    // 闪避冷却独立走：不复用 footSkillCd，让 K/1-6 和闪避可以各自判断。
    me.footDodgeCd = Math.max(0, (me.footDodgeCd || 0) - dt);
    // 动画事件帧先推进：本帧到点的刀光/命中要取「当前骨骼姿态」的剑尖，
    // 顺序反了就会拿到上一帧的位置，看起来像特效先于挥手。
    this.#updateHeroCast(dt, me);
    // 和赛艇完全同一套：用 Input.throttle / steer（跟随可改键），
    // 再把「屏幕上/左/右」经当前相机朝向换成世界方向，而不是人物自己的朝向。
    // 闪避读的是**原始方向输入**：即使正在施法，Shift 也能按当前按键方向躲开。
    const rawThrottle = this.input?.throttle || 0;
    const rawSteer = this.input?.steer || 0;
    const throttle = casting ? 0 : rawThrottle;
    const steer = casting ? 0 : rawSteer;
    let fx = 0, fz = 1;
    if (this.camera) {
      this.camera.getWorldDirection(CAM_FWD);
      CAM_FWD.y = 0;
      const l = Math.hypot(CAM_FWD.x, CAM_FWD.z);
      if (l > 1e-4) { fx = CAM_FWD.x / l; fz = CAM_FWD.z / l; }
    }
    const mx = fx * throttle + fz * steer;
    const mz = fz * throttle - fx * steer;
    const mag = Math.min(1, Math.hypot(mx, mz));

    // Shift 闪避（边沿触发）：任意方向；没按方向键就默认远离 BOSS 后撤。
    // 翻滚 clip 是原地动作，位移完全由这里按帧推进，和 CharacterRig 剥 root motion 的口径一致。
    const rawX = fx * rawThrottle + fz * rawSteer;
    const rawZ = fz * rawThrottle - fx * rawSteer;
    const rawMag = Math.hypot(rawX, rawZ);
    const dodgeDown = down('shift');
    const dodgePressed = dodgeDown && !me._dodgeKeyHeld;
    me._dodgeKeyHeld = dodgeDown;
    if (dodgePressed && me.alive && me.footDodgeCd <= 0 && !rig?.onceHold && !teamUltHeld) {
      let dx, dz;
      if (rawMag > 0.01) {
        dx = rawX / rawMag; dz = rawZ / rawMag;
      } else if (this.boss && !this.boss.dead) {
        dx = me.footPos.x - this.boss.pos.x;
        dz = me.footPos.z - this.boss.pos.z;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l; dz /= l;
      } else {
        dx = -Math.sin(me.footHeading); dz = -Math.cos(me.footHeading);
      }
      me.footDodgeDir = { x: dx, z: dz };
      // 铁壁：闪避窗口同样 +0.2s/层
      const dodgeTime = FOOT_DODGE_TIME + this.#mutTier('mutBulwark');
      me.footDodgeT = dodgeTime;
      me.footDodgeCd = FOOT_DODGE_CD;
      // 0.4s 无敌走现有 invuln：下车本来不掉血，这里挡的是受击动作/击退/施法打断。
      me.invuln = Math.max(me.invuln || 0, dodgeTime);
      // 翻滚期间锁住 WASD 与技能起手，避免"滚一半又挥刀"的发黏感。
      me.castLockT = Math.max(me.castLockT || 0, dodgeTime);
      me.footHeading = Math.atan2(dx, dz);
      rig?.play('dodge', { once: true, fade: 0.05 });
      // 闪避音：布料 + 空气"嗖"，0.29s；和其它脚步音同族但更急促。
      audio.play('hero_common_dodge', { gap: 60, vol: 0.5 });
      // 完美闪避：按下的这一帧 BOSS 预警只剩 ≤0.2s 且人还在危险范围 → 给奖励 + 三段反馈
      if (this.#tryPerfectDodge(me)) {
        me.perfectDodgeT = PERFECT_DODGE_TIME;
        // 残影用 SkillFx 现成的雾团（不 clone 骨骼模型，低配也不掉帧）
        this.skillFx?.residue('ice', {
          x: me.footPos.x, z: me.footPos.z, height: 2.2, count: 22,
        });
        audio.play('perfect_start', { vol: 0.7, gap: 120 });
        // 操作收益：完美闪避返还 K（下车技能）0.3 秒冷却
        me.footSkillCd = Math.max(0, (me.footSkillCd || 0) - 0.3);
        this.opts.onToast?.('✨ 完美闪避！0.6 秒内 暴击 +25% · 移速 +15% · K 冷却 -0.3s');
      }
      this.skillFx?.sparks?.({
        x: me.footPos.x, y: me.footY + 0.2, z: me.footPos.z,
        color: 0x9fe8ff, count: 14, up: 2.6, spread: 1.6,
      });
    }

    // 翻滚位移按帧推进，场地/障碍/BOSS 阻挡仍在下面统一钳制。
    let dodgeMoving = false;
    if ((me.footDodgeT || 0) > 0) {
      dodgeMoving = true;
      const dir = me.footDodgeDir || { x: -Math.sin(me.footHeading), z: -Math.cos(me.footHeading) };
      const dist = FOOT_DODGE_DIST * this.#hexHeroMul(this.myId).speed;
      const step = (dist / FOOT_DODGE_TIME) * dt;
      me.footPos.x += dir.x * step;
      me.footPos.z += dir.z * step;
      me.footDodgeT = Math.max(0, me.footDodgeT - dt);
    }
    if (!dodgeMoving && mag > 0.001) {
      const nx = mx / Math.hypot(mx, mz), nz = mz / Math.hypot(mx, mz);
      me.footPos.x += nx * footSpeed * mag * dt;
      me.footPos.z += nz * footSpeed * mag * dt;
      // 船头同款：快速对齐移动方向（纯视觉），横移时不会出现「人斜着漂」。
      const want = Math.atan2(nx, nz);
      let dh = want - me.footHeading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      me.footHeading += THREE.MathUtils.clamp(dh, -14 * dt, 14 * dt);
    }
    // 场地边界 = 栅栏内缘 − 角色轮廓半径（栅栏外缘 radius 92 → 柱心 87 → 柱内缘 86.56）。
    // 旧口径 radius − 4 = 88m 比栅栏柱心还大 1m，人物能站到栅栏外面去；
    // 现在严格停在栅栏内侧，四个角色模型都不会穿出栅栏。
    const r = (this.arena?.fenceInnerRadius ?? ((this.arena?.radius || 90) - 5.44)) - FOOT_BODY_RADIUS;
    const d = Math.hypot(me.footPos.x, me.footPos.z);
    if (d > r) { me.footPos.x *= r / d; me.footPos.z *= r / d; }

    // 下车角色避障：和赛艇/BOSS 同一份 arena 障碍列表（浮岩 + 海克斯实体道具）。
    // 之前下车只钳场地外圈，直接穿过礁石；这里做圆形推出，半径取角色水平轮廓 ~0.9m。
    // 推出后不反弹：角色是 WASD 连续位移，反弹会让贴边走位抖动，只贴着障碍滑行。
    const footObstacles = this.arena?.obstacles || this.arena?.rocks || [];
    for (const o of footObstacles) {
      const ox = me.footPos.x - o.x, oz = me.footPos.z - o.z;
      const od = Math.hypot(ox, oz);
      const minD = (o.r || 2) + 0.9;
      if (od < minD && od > 1e-4) {
        me.footPos.x = o.x + (ox / od) * minD;
        me.footPos.z = o.z + (oz / od) * minD;
      }
    }

    // 下车角色贴身阻挡：人不能走进 BOSS 模型里（2026-12-05 定稿）。
    // 这是「阻挡圈」不是「命中圈」：只把身体压到模型外沿，不改剑/技能的距离判定，
    // 所以人在 radius+0.9 处时 14m 普攻 / 18m 技能照样砍得到。
    // 只推不弹：反弹会让贴身走位抖，还会和 hitStop 的「一顿」打架。
    // BOSS 冲过来时同样压回圈外，顺着接触点向外滑，不写速度、不改朝向。
    // 浮空 / 泡体（airborne / status.bubble）时模型不在地面，跳过，避免人在地上被空气推开。
    const footBoss = this.boss;
    if (footBoss && !footBoss.dead && !footBoss.airborne && !(footBoss.status?.bubble > 0)) {
      const bx = footBoss.pos.x - me.footPos.x;
      const bz = footBoss.pos.z - me.footPos.z;
      const bd = Math.hypot(bx, bz);
      const minD = (footBoss.def?.radius || 5) + FOOT_BOSS_GAP;
      if (bd < minD) {
        if (bd > 1e-4) {
          me.footPos.x = footBoss.pos.x - (bx / bd) * minD;
          me.footPos.z = footBoss.pos.z - (bz / bd) * minD;
        } else {
          // 恰好重合：沿角色当前朝向的反方向让开，避免除零把人锁在圆心
          me.footPos.x = footBoss.pos.x - Math.sin(me.footHeading) * minD;
          me.footPos.z = footBoss.pos.z - Math.cos(me.footHeading) * minD;
        }
      }
    }

    // 船已经隐藏，boat.pos 只当「玩家逻辑位置」用：BOSS 瞄准、技能命中、
    // 小怪追击、光球追踪全都读 target.boat.pos，同步后自然改打角色，
    // 不必把几十处判定逐个改写（也避免漏掉某一招仍在打消失的船）。
    me.boat.pos.x = me.footPos.x;
    me.boat.pos.z = me.footPos.z;
    me.boat.heading = me.footHeading;

    // 步频匹配：root motion 被剥掉后动画只负责姿态，倍率按「实际速度 / 动画步幅」算。
    // 2026-12-05 修正：原来 stride 0.79/2.4 + 上限 4.5 会让倍率常年顶格，
    // 步频密到像快进；现在上限 2.0、步幅按网游口径放宽，正常速度约 2~3 步/秒。
    // 静止（无 WASD）切 standStill：Blender 生成的 100 骨零位移动作，完全站定不踏步。
    if (rig?.loaded) {
      const actual = mag * footSpeed;
      const moving = mag > 0.001;
      const want = !moving ? 'standStill' : (actual > 3.4 ? 'run' : 'walk');
      // 位移提高但骨骼动作倍率保持不变：步幅按同比例放宽（6.8/6.0）
      const stride = want === 'run' ? 3.63 : 1.70;
      const pace = moving ? THREE.MathUtils.clamp(actual / stride, 0.45, 2.0) : 1;
      // 受击/攻击这类一次性动作不打断：先更新 basePose 与步频，
      // 等它播完 CharacterRig 会自动回到新姿态（否则挨打时永远切不到跑步）。
      rig.basePose = want;
      rig.setSpeed(pace);
      // onceHold 的团队大招动作虽然播完，但要 Hold 到过场结束；此时不能回基础姿态。
      if (!rig.onceAction && !rig.onceHold && rig.currentKey !== want) rig.play(want, { fade: 0.12 });
    }

    me.footJumpCd = Math.max(0, (me.footJumpCd || 0) - dt);
    me.footSkillCd = Math.max(0, (me.footSkillCd || 0) - dt);
    me.ultHealWindow = Math.max(0, (me.ultHealWindow || 0) - dt);
    me.ultNoHitT = (me.ultNoHitT || 0) + dt;
    this.footCd = Math.max(0, this.footCd - dt);
    for (const s of this.heroSkills) s.cdLeft = Math.max(0, s.cdLeft - dt);
    if (!casting && down(' ') && me.footY <= FOOT_GROUND_Y + 0.02 && me.footJumpCd <= 0) {
      me.footVy = FOOT_JUMP_VY * this.#hexHeroMul(this.myId).jump;
      me.footJumpCd = 0.7;
      rig?.play('jump', { once: true });
      audio.play('foot_jump', { gap: 80, vol: 0.4 });
    }
    // V = 纯展示用的"起飞"姿势：不进技能栏、无冷却、不影响伤害/判定。
    // 边沿触发（松开可再按），只真人自己触发；AI 不会飞。
    const flyNow = down('v') && !me._flyKeyHeld;
    me._flyKeyHeld = down('v');
    if (flyNow && !casting && this.net) {
      me.footFlyT = Math.max(me.footFlyT || 0, 1.0);
      me.footVy = Math.max(me.footVy, FOOT_JUMP_VY * 1.25);
      rig?.play('fly', { once: true });
      audio.play('foot_jump', { gap: 80, vol: 0.4 });
      this.net.send({
        t: 'heroFly', by: this.myId,
        hx: +me.footPos.x.toFixed(2), hy: +me.footY.toFixed(2), hz: +me.footPos.z.toFixed(2),
        hh: +me.footHeading.toFixed(3),
      });
    }
    // 飞行姿态期间重力减半：看起来是"飘一下"而不是普通跳跃的抛物线
    if (me.footFlyT > 0) {
      me.footFlyT = Math.max(0, me.footFlyT - dt);
      if (me.footVy < 0) me.footVy += FOOT_GRAVITY * dt * 0.5;
    }
    // 究极大招飞行段：用户要求「必须跳到空中」。普通跳跃 vy=7.9/g=18
    // 只滞空 0.88s、最高 1.7m，撑不住乱挥 1.2s。这里由大招时间轴直接
    // 锁定 footY 高度曲线（重力之后覆盖），落地后再交还物理。
    if (me.ultFlightY != null) {
      me.footY = Math.max(FOOT_GROUND_Y, me.ultFlightY);
      me.footVy = 0;
      me.ultFlightY = null; // 由 #updateHeroCast 每帧重新写入；本赛季结束即自动落地
    } else {
      me.footVy -= FOOT_GRAVITY * dt;
      me.footY = Math.max(FOOT_GROUND_Y, me.footY + me.footVy * dt);
      if (me.footY <= FOOT_GROUND_Y + 0.01) me.footVy = 0;
    }
    // 落地边沿（2026-12-14）：只认本机角色。按「这一跳的最高点」分轻/重两档 ——
    // 普通空格跳 1.7m 用轻落，跃斩/大招腾空 3m+ 用重落带碎石。
    // 之前六招全静音，动作看着"飘"，就是缺这一声。
    {
      const airborneNow = me.footY > FOOT_GROUND_Y + 0.06;
      if (airborneNow) me._airPeak = Math.max(me._airPeak || 0, me.footY);
      else if (me._airPrev === true) {
        const drop = (me._airPeak || 0) - FOOT_GROUND_Y;
        audio.play(drop > 2.2 ? 'foot_land_heavy' : 'foot_land_light', { gap: 90, vol: 0.42 });
        me._airPeak = 0;
      }
      me._airPrev = airborneNow;
    }
    rig?.follow(me.footPos.x, me.footY, me.footPos.z, me.footHeading);
    // 客机→房主反向上报下车状态：房主原本收不到，车毁后就再也看不到这台角色。
    // 10Hz 足够（和 party 快照同频），带位置/朝向/当前动作，房主照此重建远端角色。
    if (!this.isHost && !this.solo && this.net) {
      this.footSyncT -= dt;
      if (this.footSyncT <= 0) {
        this.footSyncT = 0.1;
        this.net.send({
          t: 'bossFootState', stage:this.stage, by: this.myId,
          x: +me.footPos.x.toFixed(2), z: +me.footPos.z.toFixed(2),
          y: +me.footY.toFixed(2), h: +me.footHeading.toFixed(3),
          fp: rig?.currentKey || 'standStill',
          vh: Math.round(Math.max(0, me.vehicleHp || 0)),
        });
      }
    }
    this.footCameraTarget.pos.set(me.footPos.x, me.footY, me.footPos.z);
    this.footCameraTarget.heading = me.footHeading;
    this.footCameraTarget.speed = mag * FOOT_SPEED;
    // B 方案：贴脸近战的镜头档位。离 BOSS 越近，机位越往「斜后近身」收 ——
    // 6m/2.6m → 3.2m/1.9m，并绕角色向右偏 30°，巨物才不会糊满整屏。
    // 只改机位不改注视点：镜头依旧锁 BOSS（Game.followLookAt），
    // 所以 W 键「朝屏幕上方＝朝 BOSS」的映射不变，侧偏只是把角色挪到画面偏左。
    {
      const camT = this.footCameraTarget.cam;
      const bd = this.boss && !this.boss.dead
        ? Math.hypot(me.footPos.x - this.boss.pos.x, me.footPos.z - this.boss.pos.z) : 99;
      // 8m 外 0、3m 内 1：走位时镜头是连续变化的，不会在某个距离突然切档
      const near = THREE.MathUtils.clamp((8 - bd) / 5, 0, 1);
      const ck = 1 - Math.exp(-4 * dt);
      // 大招机位：按下 0 后镜头后拉 + 抬高一点，让角色和脚下的守护领域同时进画面，
      // 不再被底部 HUD 切掉脚（用户口径 2026-12-14）。进出都走同一条指数曲线，不会跳帧。
      const liftTarget = (me.ultCamT || 0) > 0 ? 1 : 0;
      if ((me.ultCamT || 0) > 0) me.ultCamT = Math.max(0, me.ultCamT - dt);
      me.ultCamK = (me.ultCamK || 0) + (liftTarget - (me.ultCamK || 0)) * (1 - Math.exp(-6 * dt));
      const lift = me.ultCamK;
      camT.dist += (6.0 - 2.8 * near + 2.4 * lift - camT.dist) * ck;
      camT.height += (2.6 - 0.7 * near + 1.1 * lift - camT.height) * ck;
      camT.side += (0.52 * near * (1 - 0.7 * lift) - camT.side) * ck;
    }
    // A 方案：BOSS 挡镜头时抖动消隐（每帧一次包围球判定，成本可忽略）
    this.#updateBossFade(dt, me);

    // 动作播到中段才结算伤害，飘字和特效跟挥手对得上。
    if (me.attackHitT > 0) {
      me.attackHitT -= dt;
      if (me.attackHitT <= 0 && me.pendingAttack) {
        const a = me.pendingAttack;
        const boss = this.boss;
        if (boss && !boss.dead && Math.hypot(me.footPos.x - boss.pos.x, me.footPos.z - boss.pos.z) < a.range) {
          this.fx.play(a.fx, boss.pos.x, 1.8, boss.pos.z, a.scale);
          // J/K 普攻不吃技能变异卡（变异只作用于 1~6 技能）
          this.#dealHeroDamage(a.dmg, {
            pos: { x: boss.pos.x, z: boss.pos.z }, owner: this.myId, stagger: a.stagger, noMut: true,
          });
        }
        // K 重击：顺带清扫身边小怪（60% 伤害）；J 普攻不参与（用户口径）
        if (a.minionSplash) {
          this.#damageMinionsAt(me.footPos.x, me.footPos.z, a.range, a.dmg * 0.6);
        }
        me.pendingAttack = null;
      }
    }
    const boss = this.boss;
    if (!me.alive || !boss || boss.dead) return;
    const dist = Math.hypot(me.footPos.x - boss.pos.x, me.footPos.z - boss.pos.z);
    const attackRange = this.footRange.attack;
    const skillRange = this.footRange.skill;
    if (!teamUltHeld && down('j') && this.footCd <= 0 && dist < attackRange) {
      this.footCd = FOOT_ATTACK_CD * this.#hexHeroMul(this.myId).footCd;
      // 普攻永远面朝 BOSS：四角色同一条口径，不再由最后按下的方向键决定动作朝向
      this.#faceBossForAttack(me, rig, boss);
      rig?.play('attack2', { once: true });
      // 移动锁跟整段骨骼动作走，不再用写死的 0.45s（动作尾部还能滑步）。
      me.castLockT = Math.max(me.castLockT || 0, Number(rig?.current?.getClip?.()?.duration) || 0.45);
      me.pendingAttack = { dmg: FOOT_ATTACK_DAMAGE, range: attackRange, stagger: 4, fx: 'fxMagic1Water', scale: 0.8 };
      me.attackHitT = 0.45;
      this.#sendHeroCast(
        { id: 'footJ', clip: 'attack2', fx: '', hitFx: 'fxMagic1Water', color: 0x9fe8ff, multiHit: 1, plain: true, beatAt: 0.45 },
        me, rig, { kind: 'sword', style: 'melee', dx: Math.sin(me.footHeading), dz: Math.cos(me.footHeading), dist: attackRange },
      );
    }
    if (!teamUltHeld && down('k') && me.footSkillCd <= 0
      && (dist < skillRange || this.#nearestMinionDist(me.footPos.x, me.footPos.z) < skillRange)
      && (me.silenceT || 0) <= 0) {
      me.footSkillCd = FOOT_SKILL_CD * this.#hexHeroMul(this.myId).footCd;
      // BOSS 不在范围、只是来清小怪时，朝最近的小怪砸
      if (dist < skillRange) this.#faceBossForAttack(me, rig, boss);
      else this.#faceNearestMinion(me);
      rig?.play('attack3', { once: true });
      me.castLockT = Math.max(me.castLockT || 0, Number(rig?.current?.getClip?.()?.duration) || 0.8);
      me.pendingAttack = {
        dmg: FOOT_SKILL_DAMAGE, range: skillRange, stagger: 14,
        fx: 'fxMagic2Holy', scale: 1.8, minionSplash: true,
      };
      me.attackHitT = 0.8;
      this.#sendHeroCast(
        { id: 'footK', clip: 'attack3', fx: '', hitFx: 'fxMagic2Holy', color: 0xffd166, multiHit: 1, plain: true, beatAt: 0.8 },
        me, rig, { kind: 'sword', style: 'melee', dx: Math.sin(me.footHeading), dz: Math.cos(me.footHeading), dist: skillRange },
      );
    }
    // 1-6 六招：上车阶段是道具槽，下车后由 Input.skillMode 让位给技能。
    for (const s of this.heroSkills) {
      if (!teamUltHeld && down(s.key) && s.cdLeft <= 0) this.#castHeroSkill(s, me, rig);
    }
    // 第七格究极大招：0 键边沿触发，条件全满足才放；按住不会连发。
    const ultDown = down('0');
    const ultPressed = ultDown && !me._ultKeyHeld;
    me._ultKeyHeld = ultDown;
    if (!teamUltHeld && ultPressed && this.#heroUltReady(me) && (me.silenceT || 0) <= 0) this.#castHeroUlt(me, rig);
  }

  /**
   * 队友施法的音效（2026-12-14）：按施法者与自己的距离衰减 + 远处低通，
   * 跟项目里「远端技能 FX 各端本地播」同一条口径 —— 不新增任何网络消息，
   * 只读已经收到的 heroCast 事件。
   */
  #remoteCastSfx(name, p, vol = 1) {
    if (!name || !p?.footPos) return;
    const me = this.players.get(this.myId);
    const d = me?.footPos ? Math.hypot(p.footPos.x - me.footPos.x, p.footPos.z - me.footPos.z) : 0;
    const k = Math.max(0.28, 1 - d / 45);
    audio.play(name, { vol: vol * k, gap: 70, lowpass: d > 16 ? 2200 : 0 });
  }

  /**
   * 下车施法联机广播（双向）：只发「谁、哪一招、从哪、朝哪」的演出参数，
   * 伤害仍由本机走 bossHit → 房主权威结算，绝不让客机各自扣 BOSS 血。
   *
   * 2026-12-05 用户反馈「双开局域网只看得到对方在走动，看不到打斗和特效」根因：
   * 下车技能的 rig.play / fx.play / skillFx 全是本地调用，没有一条联机通道；
   * party 快照虽有 fp 字段，但只有房主→客机单向且只到得了基础姿态。
   * 这条消息补上后，房主和客机都会收到对方的施法，按同一份动画时间轴重建演出。
   */
  #sendHeroCast(skill, me, rig, opts = {}) {
    if (this.solo || !this.net || !skill?.clip) return;
    const origin = new THREE.Vector3();
    const kind = opts.kind || 'body';
    if (kind === 'bow') rig?.getBowString?.(origin);
    else if (kind === 'staff') rig?.getStaffTip?.(origin);
    else if (kind === 'shield') rig?.getShieldCenter?.(origin);
    else if (kind === 'sword') rig?.getSwordTip?.(origin);
    else origin.set(me.footPos.x, me.footY + 1.2, me.footPos.z);
    const b = this.boss?.pos || { x: origin.x, z: origin.z };
    const n = (v, d = 2) => +Number(v || 0).toFixed(d);
    // BOSS 附着特效（冰柱 / 毒池 / 毒雾）以前只在施法者本机生成，
    // 远端只重建箭矢飞行和命中火星 → 其他客户端看不到 BOSS 被冻住 / 中毒。
    // 状态值本身仍走 bossHit→房主权威，这里只带「命中那一刻该播什么演出」。
    const bossFx = {};
    if (skill.freeze) bossFx.freeze = +Number(skill.freeze).toFixed(2);
    if (skill.dotDps) {
      bossFx.dotTime = +Number(skill.dotTime || 0).toFixed(2);
      bossFx.color = skill.color || 0xffffff;
      if (skill.poisonPool) bossFx.pool = 1;
    }
    this.net.send({
      t: 'heroCast', by: this.myId,
      id: skill.id, clip: skill.clip, style: opts.style || 'melee', kind,
      ult: skill.ult ? 1 : 0,
      fx: skill.fx || '', fx2: skill.fx2 || '', hitFx: skill.hitFx || '',
      // 大素材（T1_Blow11 等）需要逐个技能放大，远端必须跟本机同倍率。
      fxScale: skill.fxScale || 0, hitFxScale: skill.hitFxScale || 0,
      comboFx: skill.comboFx || null, comboColors: skill.comboColors || null,
      multi: Math.max(1, skill.multiHit || 1),
      color: skill.color || 0xffffff, fxColor: skill.fxColor || 0,
      beam: skill.beam || null, arrow: skill.arrow || null,
      groundWave: skill.groundWave ? 1 : 0, plain: skill.plain ? 1 : 0,
      waveVisual: skill.waveVisual || '', waveFx: skill.waveFx || '',
      coneVisual: skill.coneVisual || '',
      dx: n(opts.dx, 3), dz: n(opts.dz, 3), dist: n(opts.dist),
      bx: n(b.x), bz: n(b.z),
      hx: n(me.footPos.x), hy: n(me.footY), hz: n(me.footPos.z), hh: n(me.footHeading, 3),
      dash: skill.dashToBoss || 0, leap: skill.leap ? 1 : 0,
      bossFx: Object.keys(bossFx).length ? bossFx : null,
      fxExtras: opts.fxExtras || null,
      // 大招时间轴：远端必须和本机一样先等横幅，再在同一帧起手 / 命中。
      castAt: Number(skill.castAt) || 0,
      hitDelay: Number(skill.hitDelay) || 0,
      fxLoop: skill.fxLoop || '',
      loopLife: Number(skill.loopLife) || 0,
      loopScale: Number(skill.loopScale) || 0,
      loopColor: Number(skill.loopColor) || 0,
      // 中段挥砍节拍：远端也按动画时间轴在剑尖放刀光，不结算伤害。
      slashes: Array.isArray(skill.slashBeats) ? skill.slashBeats : null,
      // 2026-12-10：命中帧/收势也一起下发，远端不再用默认 0.12s 重建，
      // 术士长吟唱/药师治疗/格挡反击在队友端才能和施法者同帧出特效。
      beatAt: Number(skill.beatAt) || 0,
      beatPct: Number(skill.beatPct) || 0,
      recoverPct: Number(skill.recoverPct) || 0,
      skillType: skill.type || '',
      projectile: skill.projectile || null,
      guard: Number(skill.guard) || 0,
      healLink: (skill.party || skill.partyHeal) ? 1 : 0,
      trigger: skill.trigger || '',
      arrowRain: skill.arrowRain || null,
      inferno: skill.inferno || null,
      bloom: skill.bloom || null,
      // 究极大招横幅也要全端可见：事件里带名字/角色/时长，各端本地出同一条横幅。
      // 伤害/状态仍走 bossHit→房主权威，这里只是表现层数据。
      ultName: skill.ult ? (skill.name || '') : '',
      ultCharacterId: skill.ult ? (this.charRigs.get(this.myId)?.def?.id || '') : '',
      ultBannerDur: skill.ult ? Number(skill.bannerDur) || 1.3 : 0,
      ultSkillDur: skill.ult ? Number(skill.skillDur) || 0 : 0,
    });
  }

  /** 收到远端施法：播骨骼动作 + 按动画时间轴挂演出；不结算任何伤害。 */
  #handleHeroCast(msg, replay = false) {
    if (!msg || msg.by === this.myId || !msg.clip) return;
    const p = this.players.get(msg.by);
    const rig = this.charRigs.get(msg.by);
    // 究极大招全程无敌：施法者广播「大招总时长」，房主收到后也不再对这名玩家结算伤害，
    // 远端客户端同样按这个时长挂无敌（受击骨骼因此不会在任何人身上出现）。
    if (!replay && p && msg.ult) {
      const dur = Math.max(Number(msg.ultSkillDur) || 0, (Number(msg.castAt) || 0) + 1.8);
      p.invuln = Math.max(p.invuln || 0, dur + 0.3);
    }
    // 格挡窗口：远端施法同样开启，房主在 #damagePlayer 里判定格挡成功并回发 bossGuard。
    if (!replay && p && msg.guard) {
      p.guardT = (Number(msg.guard) || 0) + (msg.guard ? this.#mutTier('mutBulwark') : 0);
      p.invuln = Math.max(p.invuln || 0, p.guardT);
      p.guardSuccess = false;
    }
    // 下车状态 / 角色模型都是异步到位的：以前这里直接 return，整段施法（尤其大招）
    // 在客机就永久丢了。先排队，#updateRemoteFoot 就绪后补播（3s 内有效）。
    if (!p?.onFoot || !rig?.loaded) {
      if (p) {
        p.pendingHeroCast = msg;
        p.pendingHeroCastAt = performance.now();
      }
      return;
    }
    // 朝向跟本机对齐：房主/客机收到的 hh 已是「起手瞬间正对 BOSS」的角度，
    // 立刻套用并同步插值目标，避免远端还朝最后一次移动方向挥刀/搭箭。
    if (Number.isFinite(msg.hh)) {
      p.footHeading = msg.hh;
      if (p.footNetTarget) p.footNetTarget.h = msg.hh;
      rig.follow(p.footPos.x, p.footY, p.footPos.z, p.footHeading);
    }
    const castAt = Number(msg.castAt) || 0;
    const waitingUlt = !!msg.ult && castAt > 0;
    // 究极大招横幅：施法者 0s 就出，其他端收到事件后也出同一条（UI 纯表现）。
    if (waitingUlt && msg.ultName) {
      try {
        this.opts.onHeroUltCutscene?.({
          characterId: msg.ultCharacterId || '', name: msg.ultName,
          dur: Number(msg.ultBannerDur) || 1.3, castAt,
          skillDur: Number(msg.ultSkillDur) || castAt + 1.8,
        });
      } catch { /* UI 未接时静默 */ }
      // 队友的大招音：远端也响，按距离衰减（自己那台由 #castHeroUlt 本机播）。
      const ruSfx = HERO_ULT_SFX_BY_ID[msg.id];
      if (ruSfx) this.#remoteCastSfx(ruSfx, p, 0.62);
    }
    // 大招横幅期间远端角色也不动，到 castAt 才播动作，避免「人先打完横幅才出」。
    const melee = msg.style === 'melee' && HERO_SKILLS.find((skill) => skill.id === msg.id);
    const hold = msg.style === 'beam' || !!melee?.comboClips || msg.skillType === 'guard';
    if (!waitingUlt) rig.play(msg.clip, { once: true, hold, fade: 0.06 });

    // 瞬移/起跳类招式：远端也要跟着位移，否则剑光在 BOSS 面前、人在远处。
    if (msg.dash && Number.isFinite(msg.bx) && Number.isFinite(msg.bz)) {
      const ox = p.footPos.x - msg.bx, oz = p.footPos.z - msg.bz;
      const d = Math.hypot(ox, oz) || 1;
      p.footPos.x = msg.bx + (ox / d) * msg.dash;
      p.footPos.z = msg.bz + (oz / d) * msg.dash;
    }
    if (msg.leap && p.footY <= FOOT_GROUND_Y + 0.02) {
      p.footVy = FOOT_JUMP_VY * 1.25 * this.#hexHeroMul(msg.by).jump;
      this.#remoteCastSfx('foot_jump', p, 0.42);
    }
    // 队友专属技能音（2026-12-14 返工版）：按招式 id + 施法者角色查；同样按距离衰减，
    // 远端各端本地播，只读既有 heroCast 事件 —— 联机协议一条没动。
    const remoteChar = rig?.def?.id || p?.def?.id || '';
    const remoteSkillSfx = `hero_${remoteChar}_${msg.id}`;
    if (!msg.ult && audio.isSfxReady(remoteSkillSfx)) this.#remoteCastSfx(remoteSkillSfx, p, 0.5);
    // 队友起手音（2026-12-14）：按招式类别给一声，别让远处的人「无声放技能」。
    if (!msg.ult) {
      if (msg.dash) this.#remoteCastSfx('foot_dash', p, 0.46);
      if (msg.kind === 'bow') this.#remoteCastSfx('bow_draw', p, 0.42);
      else if (msg.kind === 'staff') this.#remoteCastSfx('staff_sweep', p, 0.42);
      else if (msg.kind === 'shield') this.#remoteCastSfx('shield_brace', p, 0.46);
    }
    const duration = rig.current?.getClip?.()?.duration || 1.8;
    let beats;
    let timeline;
    if (waitingUlt) {
      beats = [{ at: castAt, kind: 'ultStart', index: 0 }];
      for (const [i, s] of (Array.isArray(msg.slashes) ? msg.slashes : []).entries()) {
        beats.push({ at: castAt + Number(s.at), kind: 'ultSlash', index: i, slash: s });
      }
      beats.push({ at: castAt + (Number(msg.hitDelay) || 0), kind: 'ultHit', index: 0 });
    } else {
      timeline = buildCastTimeline(melee || {
        multiHit: Math.max(1, msg.multi | 0),
        beatAt: Number(msg.beatAt) || 0,
        beatPct: Number(msg.beatPct) || 0,
        recoverPct: Number(msg.recoverPct) || 0,
        castAt: castAt || undefined,
        beam: msg.beam,
        guard: msg.guard,
        type: msg.skillType || '',
      }, duration, msg.style || 'melee');
      beats = timeline.beats;
      if (msg.skillType === 'guard') this.#playShieldGuard(p, rig, msg);
      if (msg.style === 'beam') {
        const tip = new THREE.Vector3();
        if (msg.kind === 'bow') rig.getBowString?.(tip);
        else rig.getStaffTip?.(tip);
        this.skillFx.charge('holy', { ...tip, duration: beats[0].at, radius: 2.2 });
      }
    }
    p.remoteCast = {
      rig, beats, next: 0, t: 0, id: msg.id, clip: msg.clip, msg,
      waitStart: waitingUlt ? castAt : 0, started: !waitingUlt, useAccum: waitingUlt || hold,
      recoverAt: timeline?.recoverAt, hold,
    };
    // 术士暗影飞行体：队友端也按同一个命中节拍生成飞行光球。
    if (msg.projectile && !waitingUlt) {
      this.#spawnHeroProjectile(msg.by, msg.projectile, beats[0]?.at || 0.3, {
        x: Number(msg.hx) || 0,
        y: (Number(msg.hy) || 0) + 1.15,
        z: Number(msg.hz) || 0,
      });
    }
  }

  /**
   * 术士暗影/灵魂飞行体（纯视觉，伤害仍在命中帧结算）。
   * 用 Effekseer 光球本身作为飞行体，从施法瞬间的杖尖插值到 BOSS 胸口；
   * 飞行时间严格等于命中帧，这样本地和队友端都在同一刻看到爆点。
   */
  #spawnHeroProjectile(byId, cfg, travel, originOverride) {
    if (!cfg || !this.fx) return;
    const p = this.players.get(byId);
    if (!p || !this.boss || this.boss.dead) return;
    const dur = Math.max(0.12, Number(travel) || 0.3);
    let from = originOverride;
    if (!from) {
      const rig = this.charRigs.get(byId);
      const v = new THREE.Vector3();
      if (rig?.getStaffTip) {
        rig.getStaffTip(v);
        from = { x: v.x, y: v.y, z: v.z };
      } else {
        from = { x: p.footPos.x, y: p.footY + 1.15, z: p.footPos.z };
      }
    }
    const t0 = performance.now();
    const boss = this.boss;
    const follow = () => {
      const k = Math.min(1, (performance.now() - t0) / (dur * 1000));
      const bx = boss?.pos?.x ?? from.x;
      const bz = boss?.pos?.z ?? from.z;
      const by = (boss?.pos?.y ?? 1.2) + 0.8;
      return {
        x: from.x + (bx - from.x) * k,
        y: from.y + (by - from.y) * k,
        z: from.z + (bz - from.z) * k,
      };
    };
    const key = `heroProj_${byId}_${(this._heroProjSeq = (this._heroProjSeq || 0) + 1)}`;
    this.fx.playAttached(key, cfg.body || 'fxCosmicMist', follow, {
      life: dur + 0.2,
      loop: true,
      scale: Number(cfg.scale) || 0.2,
      color: Number(cfg.color) || 0x9b6bff,
    });
  }

  /**
   * 药师治疗连线：杖尖 → 每个队友拉几段绿色光柱（T2_Light3）。
   * 只做表现，治疗数值仍走 bossHeal→房主权威。
   */
  #spawnHealLinks(byId, life = 0.45) {
    if (!this.fx) return;
    const casterRig = this.charRigs.get(byId);
    if (!casterRig?.getStaffTip) return;
    const caster = this.players.get(byId);
    if (!caster) return;
    const targets = [];
    for (const q of this.players.values()) {
      if (!q || !q.alive || q === caster) continue;
      if (!q.onFoot && !q.boat) continue;
      targets.push(q);
    }
    if (!targets.length) return;
    const segs = 3;
    for (const q of targets) {
      const posOf = () => (q.onFoot
        ? { x: q.footPos.x, y: q.footY + 1.15, z: q.footPos.z }
        : { x: q.boat.pos.x, y: 1.15, z: q.boat.pos.z });
      for (let i = 0; i < segs; i++) {
        const f = (i + 1) / (segs + 1);
        const follow = () => {
          const v = new THREE.Vector3();
          casterRig.getStaffTip(v);
          const t = posOf();
          return {
            x: v.x + (t.x - v.x) * f,
            y: v.y + (t.y - v.y) * f,
            z: v.z + (t.z - v.z) * f,
          };
        };
        const rot = () => {
          const v = new THREE.Vector3();
          casterRig.getStaffTip(v);
          const t = posOf();
          const dx = t.x - v.x, dy = t.y - v.y, dz = t.z - v.z;
          const h = Math.hypot(dx, dz) || 0.001;
          return { x: Math.atan2(h, dy), y: Math.atan2(dx, dz), z: 0 };
        };
        const key = `healLink_${byId}_${q.id}_${i}_${(this._healLinkSeq = (this._healLinkSeq || 0) + 1)}`;
        this.fx.playAttached(key, 'fxTrackBeam', follow, {
          life: Math.max(0.15, life),
          loop: false,
          scale: 0.22,
          color: 0x6ff0b8,
          rot,
        });
      }
    }
  }

  /**
   * 药师过量治疗护盾：满血后溢出的治疗转成护盾值（上限 30% 最大生命，8 秒后衰减）。
   * 只吸收受击演出/伤害，不改变下车角色“血条不扣”的现有生死规则。
   */
  #grantShield(p, amount) {
    if (!p || !p.alive || !(amount > 0)) return;
    const maxShield = PLAYER_MAX_HP * 0.3;
    p.shield = Math.min(maxShield, Math.max(0, p.shield || 0) + amount);
    p.shieldT = 8;
    if (p.shield > 0.5 && !p.shieldAura) {
      p.shieldAura = true;
      this.#playShieldAura(p);
    }
  }

  /** 绿色 Three.js 护盾罩：跟随角色，盾值归零时由 #updatePlayers / #stopShieldAura 销毁。 */
  #playShieldAura(p) {
    if (!this.scene || this.heroShields.has(p.id)) return;
    const sh = new HeroShield(this.scene, { color: 0x2fcf85 });
    sh.setFollow(() => (p.onFoot
      ? { x: p.footPos.x, y: p.footY, z: p.footPos.z }
      : { x: p.boat?.pos?.x ?? p.footPos.x, y: 0.05, z: p.boat?.pos?.z ?? p.footPos.z }));
    this.heroShields.set(p.id, sh);
  }

  /** 停掉并销毁某位玩家的护盾罩。 */
  #stopShieldAura(p) {
    const sh = this.heroShields.get(p.id);
    if (!sh) return;
    sh.dispose();
    this.heroShields.delete(p.id);
  }

  /** 护盾吸收：返回剩余还需要结算的伤害；盾破时销毁护盾罩。 */
  #absorbShield(p, amount) {
    if (!p || !(amount > 0) || !(p.shield > 0)) return amount;
    const absorb = Math.min(p.shield, amount);
    p.shield = Math.max(0, p.shield - absorb);
    if (p.shield <= 0) {
      p.shieldAura = false;
      p.shieldT = 0;
      this.#stopShieldAura(p);
    }
    // 吸收演出：护罩整体闪白 + 一圈扩张波纹（120ms 节流，连击不糊屏）。
    const now = performance.now();
    if (!p.shieldFxAt || now - p.shieldFxAt > 120) {
      p.shieldFxAt = now;
      this.heroShields.get(p.id)?.pulse(0.5 + Math.min(1, absorb / (PLAYER_MAX_HP * 0.3)));
    }
    return Math.max(0, amount - absorb);
  }

  /** 术士格挡成功：紫色护盾火花 + 提示；房主把结果回发给施法者（远端由房主判定）。 */
  #onHeroGuardSuccess(p) {
    // 磐盾大招条件：记录格挡成功时刻，3 秒内可开「铁壁擎天」。
    p.lastGuardAt = Date.now() / 1000;
    const pos = p.onFoot
      ? { x: p.footPos.x, y: p.footY + 1.1, z: p.footPos.z }
      : { x: p.boat.pos.x, y: 1.1, z: p.boat.pos.z };
    const isTank = this.charRigs.get(p.id)?.def?.id === 'tank01';
    if (isTank) {
      this.#rewardParty('guard', p.id);
      // 磐盾：金色护盾半球闪一下，和术士的紫色格挡层彻底区分。
      this.fx?.play('charShieldDome', pos.x, pos.y, pos.z, 0.32);
      this.skillFx?.sparks({
        x: pos.x, y: pos.y, z: pos.z, color: 0xffd166, count: 20, up: 4, spread: 1.8,
      });
    } else {
      this.fx?.play('antimagn', pos.x, pos.y, pos.z, 0.55, 0x9b6bff);
      this.skillFx?.sparks({
        x: pos.x, y: pos.y, z: pos.z, color: 0x9b6bff, count: 20, up: 4, spread: 1.8,
      });
    }
    if (p.id === this.myId) {
      this.opts.onToast?.(isTank ? '🛡 格挡成功 · 铁壁擎天的格挡条件已满足' : '格挡成功 · 暗影新星强化');
      this.hitStop = Math.max(this.hitStop || 0, 0.05);
      this.#shakeCamera(0.2);
      audio.play('boss_control_hit', { gap: 200, vol: 0.5 });
    }
    if (this.isHost && !this.solo && p.id !== this.myId) {
      this.net?.send({ t: 'bossGuard', id: p.id, ok: 1 });
    }
  }

  /**
   * 远端重建 BOSS 身上的附着特效（冰柱 / 毒池 / 毒雾）。
   * 只演出、不结算：状态时长与伤害仍由 bossHit→房主→bossState 权威链下发，
   * 这里补的是「其他客户端看不到冰壳/紫雾」那一层纯视觉表现。
   */
  #replayBossStatusFx(fx) {
    if (!fx || !this.boss || this.boss.dead) return;
    const b = this.boss;
    if (fx.freeze > 0) {
      this.skillFx.pillar('ice', {
        x: b.pos.x, z: b.pos.z, radius: 3.2,
        height: (b.def?.height || 7) * 1.15, duration: fx.freeze,
      });
    }
    if (fx.dotTime > 0) {
      if (fx.pool) this.arrowFx.poisonPool({
        x: b.pos.x, z: b.pos.z, radius: 2.6, duration: fx.dotTime,
      });
      // playAttached 的 follow 每帧跟 BOSS 走，避免毒雾留在原地。
      this.fx.playAttached('bossPoison', 'fxMagicDark',
        () => ({ x: this.boss.pos.x, y: 1.6, z: this.boss.pos.z }),
        { life: fx.dotTime, loop: true, scale: 0.42, color: fx.color || 0xffffff });
    }
  }

  /** 远端事件帧：刀光/箭矢/光束/治疗特效，全部只演出、不结算。 */
  #fireRemoteBeat(ev, msg, p, rig) {
    if (!p?.alive || !rig) return;
    const hits = Math.max(1, msg.multi | 0);
    const kind = msg.kind || 'body';
    const origin = new THREE.Vector3();
    if (kind === 'bow') rig.getBowString?.(origin);
    else if (kind === 'staff') rig.getStaffTip?.(origin);
    else if (kind === 'shield') rig.getShieldCenter?.(origin);
    else if (kind === 'sword') rig.getSwordTip?.(origin);
    else origin.set(p.footPos.x, p.footY + 1.2, p.footPos.z);
    if (!Number.isFinite(origin.x) || origin.lengthSq() < 1e-8) {
      origin.set(p.footPos.x, p.footY + 1.2, p.footPos.z);
    }
    const hitAt = { x: msg.bx, y: 1.8, z: msg.bz };
    const colors = Array.isArray(msg.comboColors) && msg.comboColors.length
      ? msg.comboColors : [msg.color || 0xffffff];
    const color = colors[ev.index % colors.length];
    // 究极大招：远端只重建演出，伤害/状态仍走 bossHit 权威链。
    if (msg.ult) {
      // 起手帧：角色这一刻才动，持续层同时挂上（横幅先淡出，光环继续）。
      if (ev.kind === 'ultStart') {
        const webUlt = this.webVfx && msg.ultCharacterId === 'yaoshi01' && this.webStaff?.(msg.by);
        if (webUlt) {
          this.webVfx.spawn('aegis', {
            x: p.footPos.x, y: (p.footY || 0) + 0.9, z: p.footPos.z, ttl: 1.2,
            follow: () => ({ x: p.footPos.x, y: (p.footY || 0) + 0.9, z: p.footPos.z }),
            options: { size: 0.85, speed: 1 },
          });
        } else if (msg.fxLoop) {
          this.fx.playAttached(`heroUltLoop_${msg.by}`, msg.fxLoop,
            () => ({ x: p.footPos.x, y: p.footY + 0.35, z: p.footPos.z }),
            {
              life: Number(msg.loopLife) || 1.8, loop: true, loopEvery: 0.45, pool: 2,
              scale: Number(msg.loopScale) || 0.5, color: Number(msg.loopColor) || color,
            });
        }
        return;
      }
      if (ev.kind === 'ultSlash' && ev.slash) {
        if (this.webVfx && msg.trigger === 'healer' && ev.index === 0 && this.webStaff?.(msg.by)) {
          this.webVfx.spawn('relic', {
            x: p.footPos.x, y: (p.footY || 0) + 0.05, z: p.footPos.z,
            ttl: 2.2, relic: true,
            options: { color: '#a8f0d0', size: 1.1, speed: 1 },
          });
        } else if (ev.slash.fx) {
          this.fx.play(ev.slash.fx, origin.x, origin.y, origin.z,
            Number(ev.slash.scale) || 0.85, ev.slash.color || color);
        }
        // 男弓手大招第一拍：远端同样重建箭雨演出（不结算伤害）。
        if (msg.kind === 'bow' && msg.ult && ev.index === 0 && this.boss && !this.boss.dead) {
          this.#playUltArrowRain(p, rig, this.boss, msg.arrowRain, color);
        }
        return;
      }
      if (ev.kind && ev.kind !== 'ultHit') return;
      const fxAt = kind === 'heal'
        ? { x: p.footPos.x, y: p.footY + 0.6, z: p.footPos.z } : hitAt;
      if (msg.fx) this.fx.play(msg.fx, fxAt.x, fxAt.y, fxAt.z, msg.fxScale || 1.4, msg.fxColor || color);
      // 磐盾大招的守护领域在远端同样落在施法者脚下，而不是只在 BOSS 身上爆。
      if (msg.trigger === 'tank') {
        const sx = p.footPos.x, sz = p.footPos.z;
        // 与本地 onHit 同口径：符文压到 0.35、半球 0.2，别在镜头前糊一层金光。
        this.fx.play('charGuardRune', sx, (p.footY || 0) + 0.05, sz, 0.35, msg.fxColor || color);
        this.fx.play('charShieldDome', sx, (p.footY || 0) + 0.35, sz, 0.2, msg.fxColor || color);
        this.skillFx.shockwave('holy', {
          x: sx, z: sz, speed: 16, maxRadius: 12, band: true,
        });
      }
      if (msg.kind === 'sword' && msg.ult) {
        this.fx.play('fxSwordMoonlight', fxAt.x, fxAt.y + 1.2, fxAt.z, 2.1, color);
        this.fx.play('charUltBlow11', fxAt.x, fxAt.y + 0.6, fxAt.z, 1.8, 0xffd166);
        this.fx.play('charUltBlow13', fxAt.x, fxAt.y + 2.2, fxAt.z, 1.5, 0xffffff);
      }
      if (msg.bloom && msg.ult) {
        if (this.webVfx && msg.ultCharacterId === 'yaoshi01' && this.webStaff?.(msg.by)) {
          this.webVfx.spawn('bloom', {
            x: fxAt.x, y: 1.0, z: fxAt.z, ttl: 1.6,
            options: { color: '#6ff0b8', size: 1.4, quantity: 14, density: 0.6 },
          });
        } else {
          const n = Math.max(4, Math.floor((Number(msg.bloom.clusters) || 10) / 2));
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            this.fx.play('charCure5', fxAt.x + Math.cos(a) * 2.8, 1.4, fxAt.z + Math.sin(a) * 2.8, 0.9, 0x6ff0b8);
          }
          this.fx.play('charCureAura4', fxAt.x, fxAt.y + 1.0, fxAt.z, 1.4, 0x6ff0b8);
        }
      }
      if (msg.inferno && msg.ult) {
        const n = Math.max(4, Math.floor((Number(msg.inferno.pillars) || 8) / 2));
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          this.fx.play('charFire5', fxAt.x + Math.cos(a) * 3.2, 1.2, fxAt.z + Math.sin(a) * 3.2, 1.1, 0xff5a3d);
        }
        this.fx.play('charUltBlow11', fxAt.x, fxAt.y + 1.0, fxAt.z, 1.8, 0xff5a3d);
      }
      // 远端男弓终极命中：同样的 Effekseer 多层大爆，不生成 three.js 白光圈。
      if (msg.kind === 'bow' && msg.ult) {
        const by = (this.boss?.def?.height || 7) * 0.5;
        this.#bowUltBigBurst(hitAt.x, by, hitAt.z);
      }
      if (!(msg.kind === 'bow' && msg.ult)) this.skillFx.ringBurst('ice', {
        x: fxAt.x, z: fxAt.z, radius: 10, count: 36, up: 7, color,
      });
      // 药师大招：队友端也看到杖尖向每个队友拉出的治疗连线。
      if (msg.healLink) this.#spawnHealLinks(msg.by, 0.55);
      return;
    }
    const style = msg.style || 'melee';
    const dx = msg.dx || 0, dz = msg.dz || 1;
    if (msg.skillType === 'guard') return;

    if (style === 'bow') {
      if (!msg.arrow) return;
      const target = this.boss;
      if (msg.fx) this.fx.play(msg.fx, origin.x, origin.y, origin.z, msg.fxScale || 0.35);
      this.arrowFx.shoot({
        from: { x: origin.x, y: origin.y, z: origin.z }, to: hitAt,
        color: msg.arrow.color, variant: msg.arrow.variant,
        onHit: () => {
          if (target !== this.boss || target?.dead || target?.airborne || this.prefixInvulnT > 0) return;
          if (msg.hitFx) this.fx.play(msg.hitFx, hitAt.x, hitAt.y, hitAt.z, msg.hitFxScale || 0.45);
          this.skillFx.sparks({ x: hitAt.x, y: hitAt.y, z: hitAt.z, color, count: 18 });
          // 冰箭冰柱 / 毒箭毒池紫雾：本地在 applyHit 里播，远端必须在此重建。
          this.#replayBossStatusFx(msg.bossFx);
          this.#kickBossVisual(msg.dx, msg.dz, 0.32, { id: msg.id, index: ev.index, remote: true });
        },
      });
      return;
    }
    if (style === 'beam') {
      if (ev.index !== 0) return;
      const webBeam = this.webVfx && msg.id === 'judgmentBeam' && this.webStaff?.(msg.by);
      if (webBeam) {
        this.webVfx.spawn('halo', {
          x: origin.x, y: origin.y, z: origin.z, ttl: 1.1,
          endpoints: () => ({
            from: { x: origin.x, y: origin.y, z: origin.z },
            to: { x: msg.bx ?? hitAt.x, y: 1.8, z: msg.bz ?? hitAt.z },
          }),
          options: { color: '#6ff0b8', size: 1.0, density: 0.5 },
        });
      } else if (msg.fx) {
        this.fx.play(msg.fx, origin.x, origin.y, origin.z, msg.fxScale || 0.5);
      }
      this.skillFx.sparks({ x: origin.x, y: origin.y, z: origin.z, color: 0xff5a4d, count: 20, up: 5 });
      if (msg.beam) this.arrowFx.beam({
        from: { x: origin.x, y: origin.y, z: origin.z }, to: hitAt,
        color: msg.beam.color, duration: msg.beam.duration, width: msg.beam.width,
      });
      // 药师圣光裁决的三层附层：杖尖祝福 / 命中圣光 / 地面法阵，和本机同源。
      if (kind === 'bow' && msg.hitFx) this.fx.play(msg.hitFx, hitAt.x, hitAt.y, hitAt.z, msg.hitFxScale || 0.45);
      if (Array.isArray(msg.fxExtras)) {
        if (msg.fxExtras[0]) this.fx.play(msg.fxExtras[0], origin.x, origin.y, origin.z, 0.7);
        if (msg.fxExtras[1]) this.fx.play(msg.fxExtras[1], hitAt.x, hitAt.y, hitAt.z, 0.9);
        if (msg.fxExtras[2]) this.fx.play(msg.fxExtras[2], hitAt.x, 0.1, hitAt.z, 1.1);
        if (msg.fxExtras[3]) this.fx.play(msg.fxExtras[3], hitAt.x, hitAt.y, hitAt.z, msg.hitFxScale || 1.2);
      }
      this.skillFx.sparks({ x: hitAt.x, y: hitAt.y, z: hitAt.z, color, count: 18 });
      // 星陨箭是瞬发命中：远端也要在同一帧长出冰柱/毒雾（若有）。
      this.#replayBossStatusFx(msg.bossFx);
      this.#kickBossVisual(msg.dx, msg.dz, 0.32, { id: msg.id, index: ev.index, remote: true });
      return;
    }
    if (style === 'heal') {
      const y = p.footY + 1.35;
      const hc = msg.fxColor || color;
      const webHeal = this.webVfx && this.webStaff?.(msg.by);
      if (webHeal && msg.id === 'selfHeal') {
        this.webVfx.spawn('healing', {
          x: p.footPos.x, y: (p.footY || 0) + 0.05, z: p.footPos.z, ttl: 1.0,
          options: { color: '#6ff0b8', size: 0.8, density: 0.5 },
        });
      } else if (webHeal && msg.id === 'partyHeal') {
        this.webVfx.spawn('verdant', {
          x: p.footPos.x, y: (p.footY || 0) + 1.05, z: p.footPos.z, ttl: 1.1,
          options: { size: 0.9, speed: 1 },
        });
      } else if (msg.fx) {
        this.fx.play(msg.fx, p.footPos.x, y, p.footPos.z, 0.6);
      }
      this.skillFx.sparks({ x: p.footPos.x, y, z: p.footPos.z, color: hc, count: 18, up: 5, spread: 2.4 });
      this.skillFx.ringBurst('ice', {
        x: p.footPos.x, z: p.footPos.z, radius: 3.5, count: 20, up: 4, ring: true, color: hc,
      });
      // 群疗：从药师杖尖向每个队友拉一条绿色光柱。
      if (msg.healLink) this.#spawnHealLinks(msg.by, 0.5);
      return;
    }

    // melee：刀光从「这一帧的剑尖」发出，和本机 #fireMeleeBeat 同源。
    const fxList = Array.isArray(msg.comboFx) && msg.comboFx.length
      ? msg.comboFx : [msg.fx, msg.fx2 || msg.fx].filter(Boolean);
    const spread = (ev.index - (hits - 1) / 2) * 0.35;
    if (this.webVfx && msg.id === 'holyNova' && ev.index === 0 && this.webStaff?.(msg.by)) {
      this.webVfx.spawn('thorn', {
        x: p.footPos.x, y: (p.footY || 0) + 0.12, z: p.footPos.z, ttl: 1.2,
        options: { color: '#6ff0b8', size: 1.1, quantity: 4, density: 0.6 },
      });
    } else if (fxList.length && !msg.projectile) {
      this.fx.play(
        fxList[ev.index % fxList.length],
        origin.x + dz * spread, origin.y, origin.z - dx * spread,
        msg.fxScale || (hits > 1 ? 0.32 : 0.42),
        msg.fxColor || null,
      );
    }
    if (ev.index !== hits - 1) return;
    if (msg.hitFx) this.fx.play(msg.hitFx, hitAt.x, hitAt.y, hitAt.z, msg.hitFxScale || 0.45, msg.fxColor || null);
    if (msg.plain) return;
    this.skillFx.sparks({ x: hitAt.x, y: hitAt.y, z: hitAt.z, color, count: 18 });
    if (msg.groundWave) {
      this.skillFx.shockwave(msg.waveVisual || 'ice', { x: origin.x, z: origin.z, speed: 26, maxRadius: 14, band: true });
      if (msg.waveFx) this.fx.play(msg.waveFx, origin.x, 0.8, origin.z, 1.0, msg.fxColor || null);
    } else {
      this.skillFx.cone(msg.coneVisual || 'ice', {
        x: origin.x, y: origin.y, z: origin.z, dx, dz,
        range: Math.min(msg.dist || 12, 4.5), duration: 0.22,
      });
    }
  }

  /** 每帧推进所有远端玩家的施法事件账（房主也要看客机，不能只在客机跑）。 */
  #updateRemoteCasts(dt) {
    for (const p of this.players.values()) {
      const c = p.remoteCast;
      if (!c) continue;
      if (!p.alive || !p.onFoot || !c.rig) { p.remoteCast = null; continue; }
      // 大招横幅等待期用累加时钟；此时角色还是基础姿态，不能按 currentKey 判失败。
      if (c.useAccum) c.t += dt;
      else {
        const at = actionTime(c.rig);
        if (at === null) c.t += dt;
        else if (at + 0.02 < c.t) { p.remoteCast = null; continue; }
        else c.t = at;
      }
      if (!c.started && c.waitStart > 0) {
        if (c.t < c.waitStart) continue;
        c.started = true;
        c.rig.play(c.clip, { once: true, fade: 0.06 });
      }
      if ((!c.rig.onceAction && !c.rig.onceHold) || c.rig.currentKey !== c.clip) { p.remoteCast = null; continue; }
      while (c.next < c.beats.length && c.t >= c.beats[c.next].at) {
        const ev = c.beats[c.next++];
        if (ev.clip && ev.index > 0) {
          c.clip = ev.clip;
          c.rig.play(ev.clip, { once: true, hold: true, fade: 0.04 });
        }
        try { this.#fireRemoteBeat(ev, c.msg, p, c.rig); }
        catch (err) { console.warn('[heroCast] 远端事件执行失败', c.msg.id, ev, err); }
      }
      if (c.next >= c.beats.length && c.t >= (c.recoverAt ?? (c.beats.at(-1)?.at || 0) + 0.4)) {
        if (c.recoverAt != null) c.rig.releaseCast(c.rig.basePose || 'standStill');
        p.remoteCast = null;
      }
    }
  }

  /**
   * 第七格大招条件表：按键判定和 HUD 共用同一份结果，避免「亮了却放不出」。
   * progress 只用于显示 3 项条件的完成度；missing 是给 tooltip 的缺项文案。
   */
  #heroUltState(me = this.players.get(this.myId)) {
    const u = this.heroUlt;
    if (!u || !me?.onFoot || !me.alive || u.used || !this.boss || this.boss.dead) {
      return { ready: false, used: !!u?.used, missing: [], progress: 0, cond: u?.cond || [] };
    }
    // 验收模式：跳过全部三项条件，只保留上面的「下车/存活/BOSS在场/本关未用过」门槛。
    if (HERO_ULT_FREE_TEST) {
      return { ready: true, used: false, missing: [], progress: 1, cond: u.cond };
    }
    const st = this.bossStatus || {};
    const b = this.boss;
    const dist = Math.hypot(me.footPos.x - b.pos.x, me.footPos.z - b.pos.z);
    const missing = [];
    let done = 0;
    const check = (ok, label) => {
      if (ok) done += 1; else missing.push(label);
    };
    if (u.trigger === 'girl') {
      check((b.staggerLeft || 0) > 0 || (st.heavyWound || 0) > 0, u.cond[0]);
      check(me.footY > FOOT_GROUND_Y + 0.8, u.cond[1]);
      check(dist <= u.range, u.cond[2]);
    } else if (u.trigger === 'boy') {
      check((st.frozen || 0) > 0, u.cond[0]);
      check(dist >= (u.minRange || 18) && dist <= u.range, u.cond[1]);
      check((me.ultNoHitT || 0) >= 4, u.cond[2]);
    } else if (u.trigger === 'healer') {
      check((me.ultHealWindow || 0) > 0, u.cond[0]);
      check((st.vulnerable || 0) > 0, u.cond[1]);
      check((me.ultHealTotal || 0) >= (u.needHeal || 120), u.cond[2]);
    } else if (u.trigger === 'warlock') {
      check((st.poison || 0) > 0 && (st.vulnerable || 0) > 0 && (st.silence || 0) > 0, u.cond[0]);
      check(!!b.maxHp && b.hp / b.maxHp <= 0.3, u.cond[1]);
      check(dist <= u.range, u.cond[2]);
    } else if (u.trigger === 'tank') {
      // 磐盾：BOSS 破韧/重伤 + 3 秒内成功格挡过 + 10m 内。
      check((b.staggerLeft || 0) > 0 || (st.heavyWound || 0) > 0, u.cond[0]);
      check(Date.now() / 1000 - (me.lastGuardAt || 0) <= 3, u.cond[1]);
      check(dist <= u.range, u.cond[2]);
    }
    return { ready: !missing.length, used: false, missing, progress: done / 3, cond: u.cond };
  }

  #heroUltReady(me) {
    return this.#heroUltState(me).ready;
  }

  /** 男弓大招：每支箭落地的 Effekseer 小爆（只视觉，不伤害）。 */
  #bowUltSmallBurst(x, y, z) {
    this.fx?.play('fxFireBurst', x, Math.max(0.8, y), z, 0.55, 0xffb347);
  }

  /** 男弓大招：ultHit 在 BOSS 处叠多层 Effekseer 大爆（只视觉，不伤害）。 */
  #bowUltBigBurst(x, y, z) {
    this.fx?.play('charUltBlow11', x, y + 0.4, z, 2.2, 0xffd166);
    this.fx?.play('charBlow15', x, y + 0.9, z, 1.8, 0xff5a3d);
    this.fx?.play('charUltBlow13', x, y + 1.8, z, 1.5, 0xffd166);
    this.fx?.play('fxFireBurst', x, y + 0.2, z, 1.2, 0xff8a33);
  }

  /**
   * 男弓手大招「陨星贯日」：朝天射出一箭 → 飞到 BOSS 正上方顶点 →
   * 分裂成 N 支彩色下坠箭雨。全部是 three.js 真箭矢飞行体（不用陨石雨素材），
   * 伤害在 ultHit 帧由 onHit 一次性结算走 bossHit 权威链（用户定：一次总伤）。
   */
  #playUltArrowRain(me, rig, boss, cfg, color) {
    const from = new THREE.Vector3();
    rig?.getBowString?.(from);
    if (!Number.isFinite(from.x) || from.lengthSq() < 1e-6) {
      from.set(me.footPos.x, (me.footY || 0) + 1.4, me.footPos.z);
    }
    const apexY = Math.max(14, (boss.def?.height || 7) * 2.2);
    const apex = { x: boss.pos.x, y: apexY, z: boss.pos.z };
    // 箭雨配色：白/金/青/紫/橙/彩虹轮换，让满屏箭五颜六色。
    const RAIN_COLORS = ['gold', 'cyan', 'purple', 'orange', 'rainbow', 'white'];
    const bigScale = Math.max(1, Number(cfg?.scale) || 2.2);
    // 第一箭：从弓弦朝天飞到顶点，本身也放大。
    this.arrowFx?.shoot({
      from: { x: from.x, y: from.y, z: from.z }, to: apex,
      color: 'gold', variant: 'single', speed: 34, scale: bigScale * 1.25,
      trailMode: 'color', // 大招箭雨：按箭色染火球+拖尾调淡，不再一色橙火球盖住彩色
      noImpactBurst: true, // 顶点分裂不要 three.js 白球
      onHit: () => {
        const n = Math.max(8, Number(cfg?.count) || 28);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.3;
          const r = Math.random() * 4.6;
          const to = {
            x: boss.pos.x + Math.cos(a) * r,
            y: Math.max(0.4, (boss.def?.height || 7) * 0.12),
            z: boss.pos.z + Math.sin(a) * r,
          };
          // 每支箭：放大规格 + 随机配色 + 错开下落速度，形成彩色箭幕。
          this.arrowFx?.shoot({
            from: { x: apex.x + Math.cos(a) * 0.6, y: apex.y, z: apex.z + Math.sin(a) * 0.6 },
            to, color: RAIN_COLORS[i % RAIN_COLORS.length], variant: 'single',
            speed: 28 + Math.random() * 10,
            scale: bigScale * (0.85 + Math.random() * 0.5),
            trailMode: 'color', // 每支箭火球/拖尾按自身颜色染色并调淡，六色齐显
            noImpactBurst: true, // 不要 three.js 白球，改 Effekseer 小爆
            onHit: () => this.#bowUltSmallBurst(to.x, to.y, to.z),
          });
        }
      },
    });
  }

  /**
   * 释放究极大招：0s 横幅 → castAt 角色起手 → castAt+hitDelay 命中。
   * 演出走 heroCast / 持续特效走 fx.playAttached；伤害与状态仍走 bossHit 房主权威链。
   * 用户口径：不能横幅、动作、特效一起淡出——横幅 1.3s 先走，动作和持续层继续到 3.3s。
   */
  #castHeroUlt(me, rig) {
    const u = this.heroUlt;
    if (!u || u.used || !me?.alive) return;
    const boss = this.boss;
    if (!boss || boss.dead) return;
    u.used = true;
    const castAt = Math.max(0.1, Number(u.castAt) || 0.9);
    const hitDelay = Math.max(0, Number(u.hitDelay) || 0.5);
    const actionDur = Math.max(0.6, Number(u.duration) || 1.8);
    const bannerDur = 1.3;
    const totalDur = castAt + actionDur;
    const hitAt = { x: boss.pos.x, y: 1.8, z: boss.pos.z };
    const fxAt = u.trigger === 'healer'
      ? { x: me.footPos.x, y: me.footY + 0.6, z: me.footPos.z }
      : hitAt;
    const loopKey = `heroUltLoop_${this.myId}_${u.id}`;

    // 0s：只出横幅，角色还不动、BOSS 还不掉血。
    try {
      this.opts.onHeroUltCutscene?.({
        characterId: this.charRigs.get(this.myId)?.def?.id,
        name: u.name, dur: bannerDur, castAt, skillDur: totalDur,
      });
    } catch { /* UI 未接时静默 */ }
    // 大招技能音：和横幅同一帧（0s）响，此时角色还没起手，听感是「喊招」。
    // 只在本机播；远端由 heroCast 事件各自补播（见 #handleHeroCast）。
    const ultSfx = HERO_ULT_SFX_BY_ID[u.id];
    if (ultSfx) audio.play(ultSfx, { gap: 0, vol: 0.62 });
    // A 版大招语音（只有自己听得到，不广播）：错开 0.12s 起，让技能音的起手瞬态
    // 先落地，不然两个 attack 叠在同一帧会听成"噗"。
    const myChar = this.charRigs.get(this.myId)?.def?.id || '';
    if (VOICE_CHARS.has(myChar)) {
      audio.play(`voice_${myChar}_ult`, { gap: 0, vol: 0.92, at: 0.12 });
    }

    // 用户口径：究极大招从按下大招键到特效结束全程无敌（totalDur 已含 0.9s 起手 + 4.2s 连招）。
    me.invuln = Math.max(me.invuln || 0, totalDur + 0.3);
    // 大招期间的镜头抬升计时：整段演出都保持拉远，结束后由 #updateOnFoot 平滑落回。
    if (me.id === this.myId) me.ultCamT = totalDur + 0.15;

    const bdx = boss.pos.x - me.footPos.x, bdz = boss.pos.z - me.footPos.z;
    const bl = Math.hypot(bdx, bdz) || 1;
    const kind = u.trigger === 'boy' ? 'bow' : u.trigger === 'healer' ? 'staff' : 'sword';
    const style = u.trigger === 'healer' ? 'heal' : u.trigger === 'boy' ? 'bow' : 'melee';
    this.#sendHeroCast(
      { ...u, ult: true, fxColor: u.color, cd: 0, bannerDur, skillDur: totalDur }, me, rig,
      { kind, style, dx: bdx / bl, dz: bdz / bl, dist: bl },
    );

    // castAt：角色真正起手，持续层从这一帧开始挂（生命独立，横幅淡出后还在）。
    const onStart = () => {
      // 大招也统一面向 BOSS；放在 castAt 而不是 0s，不动「0s 只出横幅+锁输入」的时序。
      this.#faceBossForAttack(me, rig, boss);
      const webUlt = this.webVfx && u.trigger === 'healer' && this.webStaff?.(this.myId);
      if (webUlt) {
        // 织光护盾：只在无敌窗口内护体，替换原 charCureAura4 持续层。
        this.webVfx.spawn('aegis', {
          x: me.footPos.x, y: me.footY + 0.9, z: me.footPos.z, ttl: 1.2,
          follow: () => ({ x: me.footPos.x, y: me.footY + 0.9, z: me.footPos.z }),
          options: { size: 0.85, speed: 1 },
        });
      } else if (u.fxLoop) {
        this.fx.playAttached(loopKey, u.fxLoop,
          () => ({ x: me.footPos.x, y: me.footY + 0.35, z: me.footPos.z }),
          {
            life: Number(u.loopLife) || actionDur, loop: true, loopEvery: 0.45, pool: 2,
            scale: Number(u.loopScale) || 0.5, color: u.loopColor || u.color,
          });
      }
      if (u.trigger === 'girl' && rig?.sword) {
        this.arrowFx?.playSwordQi(rig, u.color, actionDur);
        this.arrowFx?.playWeaponTrail(rig, 'sword', u.color, actionDur);
      }
      // 磐盾起手：金色粒子从四周向盾汇聚，读起来是「在攒守护领域」。
      if (u.trigger === 'tank') {
        this.skillFx.charge('holy', {
          x: me.footPos.x, y: me.footY + 1.0, z: me.footPos.z,
          duration: 0.8, radius: 3.4,
        });
      }
    };
    // castAt+hitDelay：爆发与结算。动作已经开始，伤害不再抢在横幅那一帧。
    const onHit = () => {
      if (!me.alive || !this.boss || this.boss.dead) return;
      this.fx.play(u.fx, fxAt.x, fxAt.y, fxAt.z, u.fxScale || 1.4, u.color);
      // 磐盾「铁壁擎天」：命中帧在施法者脚下展开金色守护符文 + 半球护盾冲击波，
      // BOSS 身上仍保留 u.fx 的终结爆点（fxAt）。
      if (u.trigger === 'tank') {
        const sx = me.footPos.x, sz = me.footPos.z;
        // 2026-12-14 用户口径「别把角色糊住」：符文阵只留脚下薄薄一层（0.35），
        // 光柱不再铺到半屏；领域范围交给 three.js 冲击波/粒子读。
        this.fx.play('charGuardRune', sx, me.footY + 0.05, sz, 0.35, u.color);
        this.fx.play('charShieldDome', sx, me.footY + 0.35, sz, 0.2, u.color);
        this.skillFx.shockwave('holy', {
          x: sx, z: sz, speed: 16, maxRadius: u.range, band: true,
        });
        // 守护领域本体：贴地金色圆盘撑满整个 10m，2.2 秒后淡出（只标范围，不挡人）。
        this.skillFx.field('holy', {
          x: sx, z: sz, radius: u.range, duration: 2.2, color: u.color,
        });
        this.skillFx.ringBurst('holy', {
          x: sx, z: sz, radius: u.range, count: 26, up: 8, color: u.color,
        });
        // 领域展开的金色火星：从脚边向上迸发，补「砸地」的重量感。
        this.skillFx.sparks({
          x: sx, y: me.footY + 0.6, z: sz, color: u.color, count: 16, up: 9, spread: 7,
        });
      }
      // 终极一击：在原来单发爆点上叠月牙刀光 + 粉红大爆 + 雷幕，
      // 三层错位高度覆盖 BOSS 全身，做出「一剑劈断」的最炫一击。
      if (u.trigger === 'girl') {
        this.fx.play('fxSwordMoonlight', fxAt.x, fxAt.y + 1.2, fxAt.z, 2.1, u.color);
        this.fx.play('charUltBlow11', fxAt.x, fxAt.y + 0.6, fxAt.z, 1.8, 0xffd166);
        this.fx.play('charUltBlow13', fxAt.x, fxAt.y + 2.2, fxAt.z, 1.5, 0xffffff);
        this.fx.play('fxThunderRing', fxAt.x, fxAt.y + 0.2, fxAt.z, 1.3, 0x9fe8ff);
        this.skillFx.bolt({ x: fxAt.x, z: fxAt.z, height: 22, color: u.color });
        this.skillFx.ringBurst('ice', {
          x: fxAt.x, z: fxAt.z, radius: 14, count: 48, up: 10, color: u.color,
        });
      }
      // 术士地狱火：BOSS 周围多根火柱同时喷发 + 中心大爆。
      if (u.trigger === 'warlock') {
        const n = Math.max(4, Number(u.inferno?.pillars) || 8);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          const r = 2.2 + Math.random() * 3.0;
          const px = fxAt.x + Math.cos(a) * r, pz = fxAt.z + Math.sin(a) * r;
          this.fx.play('charFire5', px, 1.2, pz, 1.3, 0xff5a3d);
          this.fx.play('fxMeteor', px, (this.boss.def?.height || 7) * 0.6, pz, 1.0, 0xff8a33);
          this.skillFx.sparks({ x: px, y: 1.0, z: pz, color: 0xff5a3d, count: 12, up: 6 });
        }
        this.fx.play('charUltBlow11', fxAt.x, fxAt.y + 1.0, fxAt.z, 2.0, 0xff5a3d);
        this.#shakeCamera(1.2);
      }
      // 男弓终极命中：多层 Effekseer 爆炸，替代原来的 three.js 白光圈。
      if (u.trigger === 'boy') {
        const by = (this.boss.def?.height || 7) * 0.5;
        this.#bowUltBigBurst(fxAt.x, by, fxAt.z);
      }
      if (u.trigger !== 'boy') this.skillFx.ringBurst('ice', {
        x: fxAt.x, z: fxAt.z, radius: 10, count: 36, up: 7, color: u.color,
      });
      this.#shakeCamera(u.trigger === 'girl' ? 1.4 : u.trigger === 'boy' ? 1.2 : 0.9);
      // 五角色大招命中都给冲击（女剑士最重）；中心落在 BOSS 胸口。
      const ultImpact = ULT_IMPACT[u.trigger];
      if (ultImpact) {
        this.hitStop = Math.max(this.hitStop, ultImpact.stop);
        this.#fireImpact(ultImpact.strength, {
          x: this.boss.pos.x, y: (this.boss.def?.height || 7) * 0.5, z: this.boss.pos.z,
        });
      } else {
        this.hitStop = Math.max(this.hitStop, 0.1);
      }
      // 角色究极命中瞬间慢镜
      this.opts.onSlowMo?.(0.35, 0.8);

      if (u.partyHeal) {
        // 2026-12-08 v2：万华回生。用户定「有阵亡队友先全体复活（无视次数，50% 血）」。
        const ratio = Number(u.reviveAll?.hpRatio) || 0.5;
        const revived = [];
        for (const p of this.players.values()) {
          if (!p?.boat) continue;
          if (!this.isHost && p.id !== this.myId) continue;
          if (!p.alive) revived.push(p.id);
          this.#applyBeacon(p, { src: 'heroUltRevive', by: this.myId }, 0, ratio);
          this.#playHealAura(p, { color: 0x2bd47a, party: true, style: 'party' });
        }
        if (!this.solo) {
          // 队伍所有人（含阵亡者）都发；收到的人按自己生死决定复活或回血。
          const ids = [...this.players.keys()].filter((id) => id !== this.myId);
          this.net?.send({
            t: 'bossBeacon', by: this.myId, heal: 0, revive: ratio,
            ids, src: 'heroUltRevive',
          });
        }
        if (revived.length) {
          this.opts.onToast?.(`✚ 万华回生：复活 ${revived.length} 名队友（50% 血）`);
        }
        // 药师长大招：杖尖向每个队友拉出治疗连线（与群疗同一套表现）。
        this.#spawnHealLinks(this.myId, 0.55);
      }
      // 法师花草绽放：BOSS 身上多簇绿花 + 圣光，配合四 debuff。
      if (u.trigger === 'healer' && u.bloom) {
        if (this.webVfx) {
          // 生机光绽：十簇小绿花收成一朵中心绽放，染成主题翠绿。
          this.webVfx.spawn('bloom', {
            x: fxAt.x, y: 1.0, z: fxAt.z, ttl: 1.6,
            options: { color: '#6ff0b8', size: 1.4, quantity: 14, density: 0.6 },
          });
        } else {
          const n = Math.max(4, Number(u.bloom.clusters) || 10);
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            const r = 1.0 + Math.random() * 3.5;
            const bx = fxAt.x + Math.cos(a) * r, bz = fxAt.z + Math.sin(a) * r;
            this.fx.play('charCure5', bx, 1.0 + Math.random() * 2.0, bz, 1.0, 0x6ff0b8);
            this.fx.play('charHozyo5', bx, 1.4, bz, 0.8, 0x8fffc8);
          }
          this.fx.play('charCureAura4', fxAt.x, fxAt.y + 1.0, fxAt.z, 1.6, 0x6ff0b8);
        }
        this.skillFx.ringBurst('ice', {
          x: fxAt.x, z: fxAt.z, radius: 12, count: 40, up: 8, color: 0x6ff0b8,
        });
      }

      // 房主本机也要先写本地状态，再让 #dealHeroDamage 把同一份状态随 bossHit 送上去。
      if (u.status) {
        for (const [key, value] of Object.entries(u.status)) {
          this.bossStatus[key] = Math.max(this.bossStatus[key] || 0, value || 0);
        }
      }
      let dmg = u.dmg;
      if (u.execute && this.boss.maxHp && this.boss.hp / this.boss.maxHp <= u.execute) {
        dmg = Math.max(dmg, this.boss.hp + 10);
      }
      this.#dealHeroDamage(dmg, {
        crit: true, pos: { x: hitAt.x, z: hitAt.z }, owner: this.myId,
        status: u.status || null, stagger: u.stagger || 0,
      });
      this.opts.onToast?.(`✦ ${u.name} · 究极释放`);
    };

    const beats = [
      { at: castAt, kind: 'ultStart', index: 0, clip: u.clip },
    ];
    // 中段每一挥砍：剑尖现取骨骼姿态放 Effekseer 刀光（只演出，不结算伤害）。
    // 末次 ultHit 仍在 hitDelay = 终极一击的帧，伤害权威不变。
    for (const [i, s] of (u.slashBeats || []).entries()) {
      beats.push({ at: castAt + Number(s.at), kind: 'ultSlash', index: i, slash: s });
    }
    beats.push({ at: castAt + hitDelay, kind: 'ultHit', index: 0 });
    const timeline = buildCastTimeline({ ...u, endPolicy: 'auto' }, totalDur, 'melee', beats);
    me.castLockT = Math.max(me.castLockT || 0, timeline.moveLock);
    const cast = this.#newHeroCast(u, rig, timeline, {
      awaitStart: true, started: false, useAccum: true, startClip: u.clip,
      // 真腾空：c.t 相对整段时间轴（含 castAt）。
      // girl 4.2m 乱挥段；boy 6.5m 拉弓射箭 + 箭雨下落段，落地对齐 hitDelay。
      flight: u.trigger === 'girl'
        ? { rise: castAt + 1.9, hold: castAt + 2.4, apex: castAt + 3.0, land: castAt + 3.45, height: 4.2 }
        : u.trigger === 'boy'
          ? { rise: castAt + 0.15, hold: castAt + 1.0, apex: castAt + 2.4, land: castAt + 3.5, height: Number(u.flightHeight) || 6.5 }
          : u.trigger === 'warlock'
            ? { rise: castAt + 0.6, hold: castAt + 1.3, apex: castAt + 2.2, land: castAt + 3.4, height: 3.0 }
            : null,
      onStart,
      onEvent: (ev) => {
        if (ev.kind === 'ultHit') { onHit(); return; }
        if (ev.kind === 'ultSlash' && ev.slash) {
          // 男弓手第一拍：朝天射一箭 → 顶点分裂箭雨（纯演出）。
          if (u.trigger === 'boy' && ev.index === 0 && this.boss && !this.boss.dead) {
            this.#playUltArrowRain(me, rig, this.boss, u.arrowRain, u.color);
          }
          // 剑尖取当帧真实骨骼位置，每一刀都从「挥到的地方」发光。
          const tip = new THREE.Vector3();
          rig?.getSwordTip?.(tip);
          const p = Math.hypot(tip.x, tip.z) > 0.01
            ? { x: tip.x, y: tip.y, z: tip.z }
            : { x: me.footPos.x, y: me.footY + 1.1, z: me.footPos.z };
          if (u.trigger === 'healer' && ev.index === 0 && this.webVfx) {
            // 圣遗物降临：替换第一拍 charCure1，金字塔占位体换成绿色法晶。
            this.webVfx.spawn('relic', {
              x: me.footPos.x, y: (me.footY || 0) + 0.05, z: me.footPos.z,
              ttl: 2.2, relic: true,
              options: { color: '#a8f0d0', size: 1.1, speed: 1 },
            });
          } else {
            this.fx.play(ev.slash.fx, p.x, p.y, p.z,
              Number(ev.slash.scale) || 0.85, ev.slash.color || u.color);
          }
          this.arrowFx?.playSwordQi(rig, ev.slash.color || u.color, 0.35);
        }
      },
    });
    cast.fxKeys.push(loopKey);
    me.cast = cast;
    this.lastHeroFx = {
      id: u.id, ult: true, clip: u.clip, castAt, hitDelay, totalDur,
      me: { x: me.footPos.x, y: me.footY, z: me.footPos.z, heading: me.footHeading },
      boss: { x: boss.pos.x, z: boss.pos.z },
    };
  }

  /**
   * 下车攻击统一朝向：按攻击键的瞬间把身体正对 BOSS。
   * 2026-12-08 用户口径：男弓箭手 J 只跟着方向键转，BOSS 不在那一侧时
   * 拉弓/挥刀动作很怪；四个角色统一按「攻击目标」而不是「最后移动方向」来站。
   *
   * 只改视觉朝向（footHeading + rig），不改伤害/命中判定，也不改相机方向映射：
   * 移动仍由相机方向算，W 还是「往屏幕上方走」。
   * 裂地剑气的 frontOnly 放空判定必须在调用本函数**之前**用原始朝向算，
   * 否则会自动转正导致永远不落空。
   */
  #faceBossForAttack(me, rig, boss) {
    if (!boss || boss.dead || !me) return;
    const dx = boss.pos.x - me.footPos.x;
    const dz = boss.pos.z - me.footPos.z;
    if (Math.hypot(dx, dz) < 1e-4) return;
    me.footHeading = Math.atan2(dx, dz);
    // boat.heading 是逻辑朝向（BOSS 瞄准/小怪读它），同步跟上避免演出与判定错位
    if (me.boat) me.boat.heading = me.footHeading;
    rig?.follow(me.footPos.x, me.footY, me.footPos.z, me.footHeading);
  }

  /**
   * 释放一招下车技能。
   * 近战起点取剑尖（CharacterRig#getSwordTip），远程起点取角色身前 footHeading 方向；
   * 命中演出固定在 BOSS 身上，保证「从角色打到怪物」的读法。
   */
  #castHeroSkill(skill, me, rig) {
    if (!me.alive) return;
    // 第五关「堕翼禁言」：封印期间英雄 1-6 招全部不可用（普通攻击 J 不受影响）
    if ((me.silenceT || 0) > 0) {
      this.opts.onToast?.('🔇 堕翼禁言：英雄技能被封印');
      return;
    }
    const boss = this.boss;
    const support = skill.type === 'heal' || skill.type === 'guard';
    if (!support && (!boss || boss.dead)) return;
    const dist = support ? 0 : Math.hypot(me.footPos.x - boss.pos.x, me.footPos.z - boss.pos.z);
    if (!support && !skill.dashToBoss && dist > skill.range * this.#hexHeroMul(this.myId).range) return;
    // 2026-12-14 白噪返工版：每招一条专属释放音（key = hero_<角色id>_<技能id>）。
    // 放在射程判定之后 —— 放空不响。只在本机播；远端由 heroCast 事件各自补播，
    // 不新增任何网络消息或字段（见 #handleHeroCast）。
    const myChar = this.charRigs.get(this.myId)?.def?.id || this.heroId || '';
    const skillSfx = `hero_${myChar}_${skill.id}`;
    // 2026-12-15：表内 SAMPLE_VOL 0.8 × 这里 0.8 = 有效 0.64（原来 0.5×0.5=0.25 太轻）
    if (audio.isSfxReady(skillSfx)) audio.play(skillSfx, { gap: 60, vol: 0.8 });
    // 双发：每第 3 次施放给本次施法追加伤害（治疗也计数，但只有伤害招吃得到）
    const castN = (this.mutCastCount.get(this.myId) || 0) + 1;
    this.mutCastCount.set(this.myId, castN % 3 === 0 ? 0 : castN);
    me.mutTwinBonus = castN % 3 === 0 ? this.#mutTier('mutTwin') : 0;
    // 玲珑治疗不依赖 BOSS：单人自疗，联机给队友回血。
    if (skill.type === 'heal') { this.#castHealSkill(skill, me, rig); return; }
    // 磐盾铁壁：纯格挡，不需要 BOSS 在射程内，也不结算 0 伤害。
    if (skill.type === 'guard') { this.#castGuardSkill(skill, me, rig); return; }
    skill.cdLeft = skill.cd * this.#hexHeroMul(this.myId).cd;

    // ===== 男角色弓箭分支：箭矢/光束飞行体，命中时结算（视觉判定同源）=====
    const bowRig = this.charRigs.get(this.myId);
    if (bowRig?.bow && (skill.arrow || skill.beam)) {
      this.#castBowSkill(skill, me, bowRig, boss);
      return;
    }
    // 玲珑大招：杖尖射出圣光光束直击 BOSS，命中后结算（与弓光束分开）。
    if (rig?.staff && skill.type === 'beam') {
      this.#castStaffBeamSkill(skill, me, rig, boss);
      return;
    }

    // 裂地剑气 / 四连斩的严格前方判定：必须在拨向 BOSS **之前**记录原始朝向。
    // 用户口径：BOSS 不在剑的正前方（±25°）就放空，不能靠施法自动转身"贴"上去。
    const rawHeading = me.footHeading;
    const aim = Math.atan2(boss.pos.x - me.footPos.x, boss.pos.z - me.footPos.z);
    let dhAim = aim - rawHeading;
    while (dhAim > Math.PI) dhAim -= Math.PI * 2;
    while (dhAim < -Math.PI) dhAim += Math.PI * 2;
    const aimOff = Math.abs(dhAim);
    // frontOnly：BOSS 不在正前方就放空（只进冷却，不位移、不出伤）
    if (skill.frontOnly && aimOff > (skill.frontArc || 50) * Math.PI / 360) {
      skill.cdLeft = skill.cd * this.#hexHeroMul(this.myId).cd;
      this.lastHeroFx = {
        id: skill.id, clip: skill.clip, whiffed: true, reason: 'front',
        aimOff: THREE.MathUtils.radToDeg(aimOff),
        me: { x: me.footPos.x, y: me.footY, z: me.footPos.z, heading: me.footHeading },
        boss: { x: boss.pos.x, z: boss.pos.z },
      };
      this.opts.onToast?.('⚔ 剑气放空 · BOSS 不在正前方');
      return;
    }

    // 只有「星陨跳斩」这类明确带 leap 的招才起跳。
    // 之前每招都强制跃起，用户按 1~6 全都在跳、还把挥剑动作盖成 jump，是明显 bug。
    if (skill.leap && me.footY <= FOOT_GROUND_Y + 0.02 && me.footJumpCd <= 0) {
      me.footVy = FOOT_JUMP_VY * 1.25 * this.#hexHeroMul(this.myId).jump;
      me.footJumpCd = 0.7;
      audio.play('foot_jump', { gap: 120, vol: 0.4 });
    }
    if (skill.invuln) me.invuln = Math.max(me.invuln || 0, skill.invuln);

    // 瞬移类（雷光突进 / 四象剑舞）：把角色挪到 BOSS 面前再出招。
    // 保留 0.5s 无敌防止贴脸瞬间被 BOSS 贴地技能反打。
    if (skill.dashToBoss) {
      const d = Math.hypot(boss.pos.x - me.footPos.x, boss.pos.z - me.footPos.z) || 1;
      const ux = (boss.pos.x - me.footPos.x) / d, uz = (boss.pos.z - me.footPos.z) / d;
      // 突进落点也要尊重阻挡圈：dashToBoss 3/3.4m 小于模型半径，
      // 直接落会在模型内部。取 max 贴到外沿，既保留贴脸出招也不穿模。
      const dashStand = boss.dead || boss.airborne || (boss.status?.bubble > 0)
        ? skill.dashToBoss
        : Math.max(skill.dashToBoss, (boss.def?.radius || 5) + FOOT_BOSS_GAP);
      me.footPos.x = boss.pos.x - ux * dashStand;
      me.footPos.z = boss.pos.z - uz * dashStand;
      me.invuln = Math.max(me.invuln || 0, 0.5);
      this.skillFx.sparks({ x: me.footPos.x, y: me.footY + 1.2, z: me.footPos.z, color: skill.color, count: 16 });
      audio.play('foot_dash', { gap: 120, vol: 0.46 });
    }

    // 移动中也能施法：位移由相机方向独立累加，不依赖 footHeading。
    // 2026-12-08：不再只拨 1.1rad，起手就完整正对 BOSS（四角色统一），
    // 否则 BOSS 在身后时剑/杖动作会朝反方向挥。WASD 映射仍走相机，不受影响。
    // frontOnly 的放空判定在上面用 rawHeading 算过，这里转正不改判定结果。
    this.#faceBossForAttack(me, rig, boss);
    rig?.play(skill.clip, { once: true, hold: !!skill.comboClips });

    const origin = new THREE.Vector3();
    const swordDir = new THREE.Vector3();
    const hasBow = !!rig?.bow;
    const hasStaff = !!rig?.staff;
    // 磐盾的盾系招式：特效起点取左手盾牌中心，而不是右手剑尖。
    const useShield = skill.origin === 'shield' && !!rig?.getShieldCenter;
    if (hasBow) {
      // 男角色：远程箭矢从弓弦搭箭位发出（CharacterRig#getBowString），
      // 而不是身前 0.9m —— 视觉上必须是「箭离弦」，不是凭空冒出的火球。
      rig.getBowString(origin);
    } else if (hasStaff) {
      // 玲珑：法术从杖尖发出，方向直瞄 BOSS。
      rig.getStaffTip(origin);
    } else if (useShield) {
      rig.getShieldCenter(origin);
    } else if (rig?.loaded) {
      // 女角色六招（含远程）一律从剑尖起手：竖握后剑尖在身侧上方，
      // 特效沿「握柄 → 剑尖」的水平投影飞出，不再从身体胸口凭空冒出。
      rig.getSwordTip(origin);
      rig.getSwordDirection(swordDir);
    } else {
      // 模型没加载时才退回身前，保证特效永远有起点。
      origin.set(
        me.footPos.x + Math.sin(me.footHeading) * 0.9,
        me.footY + 1.2,
        me.footPos.z + Math.cos(me.footHeading) * 0.9,
      );
    }
    // 发射方向：剑方向优先（水平投影太短说明剑接近垂直，退到角色朝向）；
    // 男角色弓箭 / 法杖 / 盾系都直接瞄 BOSS，避免特效穿过目标。
    let dx = swordDir.x, dz = swordDir.z;
    if (hasBow || hasStaff || useShield || !rig?.loaded) {
      dx = boss.pos.x - origin.x; dz = boss.pos.z - origin.z;
    } else {
      const hl = Math.hypot(dx, dz);
      if (hl < 0.06) { dx = Math.sin(me.footHeading); dz = Math.cos(me.footHeading); }
      else { dx /= hl; dz /= hl; }
    }
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;

    const hitAt = { x: boss.pos.x, y: 1.8, z: boss.pos.z };
    // 3A 口径：特效 / 伤害不在这里一次性放完，而是挂到动画时间轴上。
    // 释放瞬间只锁定「方向 / 落点 / 刀数」；剑尖在每一刀事件触发时现取当前骨骼姿态，
    // 这样刀光永远从「这一刀真正挥到的位置」发出，而不是起手前那一帧的位置。
    const hits = skill.multiHit || 1;
    const fxList = skill.comboFx || [skill.fx, skill.fx2 || skill.fx];
    const colors = skill.comboColors || [skill.color];
    const baseDuration = rig?.current?.getClip?.()?.duration || 1.8;
    const timeline = buildCastTimeline(skill, baseDuration, 'melee');
    const { beats, duration: clipDuration } = timeline;
    const useAccum = !!skill.comboClips;
    me.castLockT = Math.max(me.castLockT || 0, timeline.moveLock);
    // 格挡窗口：0.4s 内被 BOSS 命中会在 #damagePlayer 里记格挡成功，强化新星。
    if (skill.guard) {
      // 铁壁：只延长已有格挡窗口，不给无格挡的技能凭空加窗口
      me.guardT = (Number(skill.guard) || 0) + this.#mutTier('mutBulwark');
      me.guardSuccess = false;
    }
    // 术士暗影飞行体：从起手瞬间的杖尖飞向 BOSS，飞行时间 = 命中帧。
    if (skill.projectile) {
      this.#spawnHeroProjectile(this.myId, skill.projectile, beats[0]?.at || 0.3, {
        x: origin.x, y: origin.y, z: origin.z,
      });
    }
    // 近战专属：挥砍全程挂一条跟随剑尖的剑气带；冰粒包围是剑身常驻层（挂剑时已加）。
    // 磐盾的盾系招式只用盾面特效，不叠剑尖剑气/剑轨，避免「盾击出剑气」的错位。
    if (!hasBow && !hasStaff && rig?.sword && skill.origin !== 'shield') {
      this.arrowFx?.playSwordQi(rig, skill.color, clipDuration + 0.2);
      this.arrowFx?.playWeaponTrail(rig, 'sword', skill.color, clipDuration + 0.2);
    } else if (hasStaff && rig?.staff) {
      // 法杖同样沿杖尖撒短命粒子，攻击轨迹可见，而不是只有起手一发光束。
      this.arrowFx?.playWeaponTrail(rig, 'staff', skill.color, clipDuration + 0.2);
      // 杖系技能起手：木杖划空气的一声（0.31s），和治疗系的水晶音区分开。
      audio.play('staff_sweep', { gap: 120, vol: 0.42 });
    }

    // 扇形判定沿用原口径：起手瞬间算一次，不因施法期间 BOSS 移动而翻脸。
    let hit = skill.type !== 'melee';
    if (!hit) {
      const bdx = boss.pos.x - me.footPos.x, bdz = boss.pos.z - me.footPos.z;
      let dh = Math.atan2(bdx, bdz) - me.footHeading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      hit = Math.abs(dh) <= (skill.arc || 90) * Math.PI / 360;
    }
    const shot = {
      dx, dz, hitAt, fxList, colors, hits, hit, dist,
      per: skill.dmg / hits, hasStaff, hasBow,
      originKind: hasBow ? 'bow' : hasStaff ? 'staff' : (useShield ? 'shield' : (rig?.loaded ? 'sword' : 'body')),
    };
    me.cast = this.#newHeroCast(skill, rig, timeline, {
      useAccum, playedClips: [],
      getOrigin: () => {
        const p = new THREE.Vector3();
        if (shot.originKind === 'bow') rig?.getBowString(p);
        else if (shot.originKind === 'staff') rig?.getStaffTip(p);
        else if (shot.originKind === 'shield') rig?.getShieldCenter?.(p);
        else if (shot.originKind === 'sword') rig?.getSwordTip(p);
        else p.set(me.footPos.x, me.footY + 1.2, me.footPos.z);
        return p;
      },
      onEvent: (ev) => this.#fireMeleeBeat(ev, skill, me, boss, rig, shot),
    });

    // 记录给探针核对：特效起点必须落在剑尖 / 弓弦，不能是船位或 BOSS 位。
    // tipAtCast / handAtCast 是「释放瞬间」的剑尖与右手世界坐标，
    // 避免拿 200ms 后的剑尖（角色已跃起挥剑）去比而误判。
    const handAt = new THREE.Vector3();
    rig?.root?.getObjectByName('R_Hand')?.getWorldPosition(handAt);
    const gripAt = new THREE.Vector3();
    if (!hasBow && rig?.loaded) rig.getSwordGrip(gripAt);
    const bowAt = new THREE.Vector3();
    if (hasBow) rig?.getBowString(bowAt);
    const staffAt = new THREE.Vector3();
    if (hasStaff) rig?.getStaffTip(staffAt);
    this.lastHeroFx = {
      id: skill.id, clip: skill.clip, comboClips: skill.comboClips || null,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      dir: { x: dx, z: dz },
      tipAtCast: !hasBow && !hasStaff && rig?.loaded ? { x: origin.x, y: origin.y, z: origin.z } : null,
      gripAtCast: !hasBow && !hasStaff && rig?.loaded ? { x: gripAt.x, y: gripAt.y, z: gripAt.z } : null,
      bowAtCast: hasBow ? { x: bowAt.x, y: bowAt.y, z: bowAt.z } : null,
      staffAtCast: hasStaff ? { x: staffAt.x, y: staffAt.y, z: staffAt.z } : null,
      handAtCast: { x: handAt.x, y: handAt.y, z: handAt.z },
      hit: hitAt, type: skill.type, invuln: skill.invuln || 0, jump: me.footVy > 0,
      boss: { x: boss.pos.x, z: boss.pos.z },
      me: { x: me.footPos.x, y: me.footY, z: me.footPos.z, heading: me.footHeading },
    };

    // 联机：把这一招广播出去，双方都能看到对方的骨骼动作与刀光。
    this.#sendHeroCast(skill, me, rig, {
      kind: hasBow ? 'bow' : hasStaff ? 'staff' : (skill.origin === 'shield' ? 'shield' : 'sword'),
      style: hasBow ? (skill.beam ? 'beam' : 'bow') : 'melee',
      dx, dz, dist,
    });
    // 伤害改由动画事件帧（#fireMeleeBeat）逐刀结算，仍走既有权威链路。
  }

  /**
   * 动画事件帧到点：刀光 / 命中特效 / 伤害在这一刻一起发生。
   * 对应 UE 的 AnimNotify —— GLB 没有 Notify 轨道，用 AnimationAction.time 当帧号。
   */
  #fireMeleeBeat(ev, skill, me, boss, rig, shot) {
    if (!me.alive || boss !== this.boss || boss.dead) return;
    // 格挡反击：0.4s 内被 BOSS 命中（#damagePlayer 记录 guardSuccess）→
    // 暗影新星伤害 ×1.5、半径 ×1.4，让“挡一下再反打”真的有收益。
    const guardBoost = skill.nova && me.guardSuccess ? 1.4 : 1;
    const heroRange = (skill.range || 9) * this.#hexHeroMul(this.myId).range * guardBoost;
    // 药师法术的控制在第 0 段事件写入权威 bossStatus：虚弱＝承伤 ×1.25（见 #dealBossDamage），
    // 沉默＝BOSS 起不了技能（Boss.status.silence → Boss#pickSkill）。两者都随 10Hz 快照下发。
    // 专属受击状态随这一刀上报房主（2026-12-06 联机一致性）：
    // 客机自己先播一次保手感，但房主必须拿到同一份状态，再经 bossState 同步给全场。
    const beatStatus = {};
    const canHitBoss = !boss.airborne && !(this.prefixInvulnT > 0);
    if (ev.index === 0 && canHitBoss) {
      if (skill.weaken) {
        this.bossStatus.vulnerable = Math.max(this.bossStatus.vulnerable || 0, skill.weaken);
        beatStatus.vulnerable = skill.weaken;
      }
      if (skill.silenceBoss) {
        this.bossStatus.silence = Math.max(this.bossStatus.silence || 0, skill.silenceBoss);
        beatStatus.silence = skill.silenceBoss;
      }
      // 女近战：重伤 = 塌翼低头新形态 + 承伤窗口；挑飞 = group 真离地。
      // 两者都写 bossStatus.root，BOSS 在读条时被打断后不会立刻起下一招。
      if (skill.heavyWound) {
        this.bossStatus.heavyWound = Math.max(this.bossStatus.heavyWound || 0, skill.heavyWound);
        this.bossStatus.root = Math.max(this.bossStatus.root || 0, skill.heavyWound);
        beatStatus.heavyWound = skill.heavyWound;
        beatStatus.root = Math.max(beatStatus.root || 0, skill.heavyWound);
        boss.heavyWound?.(skill.heavyWound);
        this.fx.playAttached('bossHeavyWound', 'fxMagicDark',
          () => ({ x: boss.pos.x, y: (boss.def?.height || 7) * 0.42, z: boss.pos.z }),
          { life: skill.heavyWound, loop: true, scale: 0.5, color: 0xb3203a });
      }
      if (skill.launch) {
        const liftTime = skill.launch;
        const liftHeight = skill.launchHeight || 5;
        this.bossStatus.launch = Math.max(this.bossStatus.launch || 0, liftTime);
        this.bossStatus.root = Math.max(this.bossStatus.root || 0, liftTime);
        beatStatus.launch = liftTime;
        beatStatus.root = Math.max(beatStatus.root || 0, liftTime);
        boss.launch?.(liftTime, liftHeight);
        this.fx.playAttached('bossLaunch', 'fxUpdraft',
          () => ({ x: boss.pos.x, y: 0.6, z: boss.pos.z }),
          { life: liftTime + 0.2, scale: 1.2, color: skill.color });
      }
    }
    const { dx, dz, hitAt, fxList, colors, hits, hit, dist, per, hasStaff, originKind } = shot;
    // 每刀现取剑尖 / 弓弦 / 杖尖：跟当前骨骼姿态同源。
    const origin = new THREE.Vector3();
    if (originKind === 'bow') rig?.getBowString(origin);
    else if (originKind === 'staff') rig?.getStaffTip(origin);
    else if (originKind === 'shield') rig?.getShieldCenter?.(origin);
    else if (originKind === 'sword') rig?.getSwordTip(origin);
    else origin.set(
      me.footPos.x + Math.sin(me.footHeading) * 0.9, me.footY + 1.2,
      me.footPos.z + Math.cos(me.footHeading) * 0.9,
    );

    if (ev.index === 0 && hasStaff) {
      this.skillFx.sparks({
        x: origin.x, y: origin.y, z: origin.z,
        color: skill.sparkColor ?? 0xff5a4d, count: 14, up: 4, spread: 2.5,
      });
    }
    const spread = (ev.index - (hits - 1) / 2) * 0.35;
    // 5 键翠光环：棘蔓绽放替换金色雷环，落在施法者脚下；其余招式原样。
    if (this.webVfx && skill.id === 'holyNova' && ev.index === 0) {
      this.webVfx.spawn('thorn', {
        x: me.footPos.x, y: (me.footY || 0) + 0.12, z: me.footPos.z, ttl: 1.2,
        options: { color: '#6ff0b8', size: 1.1, quantity: 4, density: 0.6 },
      });
    } else {
      // 术士飞行体技能：起手时飞行光球已经发出，这里不再在杖尖补一层爆点，
      // 只保留 3773 行的小火花当枪口焰；命中帧的 hitFx 仍然照常爆。
      if (!skill.projectile) {
        this.#trackCastFx(me.cast, this.fx.play(
          fxList[ev.index % fxList.length],
          origin.x + dz * spread, origin.y, origin.z - dx * spread,
          skill.fxScale ?? (hits > 1 ? 0.32 : 0.42),
          // 磐盾的盾系特效按主题色染金；其它角色不传 fxColor，保持素材原色。
          skill.fxColor ?? null,
        ));
      }
    }
    const last = ev.index === hits - 1;
    if (last) {
      this.#trackCastFx(me.cast, this.fx.play(skill.hitFx, hitAt.x, hitAt.y, hitAt.z, skill.hitFxScale ?? 0.45, skill.fxColor ?? null));
      this.skillFx.sparks({
        x: hitAt.x, y: hitAt.y, z: hitAt.z,
        color: hasStaff ? (skill.sparkColor ?? 0xff3b30) : colors[ev.index % colors.length],
        count: hasStaff ? 28 : 18,
      });
      if (skill.nova) {
        // 格挡反击·暗影新星：脚下向外的血色暗影环，不再朝 BOSS 喷扇形。
        this.skillFx.shockwave(skill.novaWave || 'blood', {
          x: origin.x, z: origin.z, speed: 30, maxRadius: heroRange, band: true,
        });
        this.fx.play('fxCosmicMist', origin.x, 0.8, origin.z, 1.2 * guardBoost);
      } else if (skill.groundWave) {
        // 盾砸地面：three.js 地面冲击波按技能主题色（holy 金）扩散，
        // 爆点用未被 BOSS 使用过的 charGuardRune，不借 fxCosmicMist。
        this.skillFx.shockwave(skill.waveVisual || 'ice', {
          x: origin.x, z: origin.z, speed: 26, maxRadius: heroRange, band: true,
        });
        this.fx.play(skill.waveFx || 'fxCosmicMist', origin.x, 0.8, origin.z, 1.0, skill.fxColor ?? null);
      } else if (!skill.projectile) {
        const coneVisual = skill.coneVisual
          || (skill.id === 'thunderRush' ? 'thunder' : skill.id === 'sweepStorm' ? 'thunder' : 'ice');
        this.skillFx.cone(coneVisual, {
          x: origin.x, y: origin.y, z: origin.z, dx, dz,
          range: skill.type === 'melee' ? Math.min(heroRange, 4.5) : dist,
          duration: skill.type === 'melee' ? 0.22 : 0.36,
        });
      }
    }
    // 新星是「脚下爆发」：BOSS 不在半径内只放特效、不结算，避免远程白嫖。
    const novaInRange = !skill.nova || Math.hypot(
      boss.pos.x - me.footPos.x, boss.pos.z - me.footPos.z,
    ) <= heroRange;
    if (hit && novaInRange && canHitBoss) {
      const pick = (v) => Array.isArray(v) ? (v[ev.index] ?? v[v.length - 1]) : v;
      const stop = pick(skill.hitStops) ?? skill.hitStop ?? 0.04;
      const shake = pick(skill.shakes) ?? skill.shake ?? 0.35;
      const recoil = pick(skill.recoils) ?? skill.recoil ?? 0.12;
      // 先顿一下再退半步：Game.#frame 读 hitStop 把世界 dt 压到 8%，但输入缓冲不冻结。
      this.hitStop = Math.max(this.hitStop, stop);
      const impact = this.#heroImpact(skill, me, { last });
      if (impact) {
        // 夸张档：在原有 stop 之上再加顿帧；落空不触发，只糊本端屏幕。
        this.hitStop = Math.max(this.hitStop, impact.stop);
        this.#fireImpact(impact.strength, {
          x: boss.pos.x, y: (boss.def?.height || 7) * 0.5, z: boss.pos.z,
        });
      }
      this.#shakeCamera(shake);
      this.#kickBossVisual(dx, dz, recoil, { id: skill.id, index: ev.index, clip: ev.clip || skill.clip });
      this.#dealHeroDamage(per * (skill.nova && me.guardSuccess ? 1.5 : 1), {
        pos: { x: boss.pos.x, z: boss.pos.z }, owner: this.myId,
        stagger: last ? (skill.finisherStagger || 14) : 6,
        // 客机靠这条把专属受击状态送到房主；房主本机不需要重复写。
        status: Object.keys(beatStatus).length ? beatStatus : null,
      });
      // 1~6 技能顺带清扫命中点周围的小怪（60% 伤害）；新星是脚下爆发，圆心跟着角色
      this.#damageMinionsAt(
        skill.nova ? me.footPos.x : boss.pos.x,
        skill.nova ? me.footPos.z : boss.pos.z,
        skill.nova ? 5 : 4,
        per * 0.6,
      );
      // 近战比远程更"吃肉"：延长闪白和受击姿态保持，但不打断读条/破韧。
      if (boss.state !== 'telegraph' && !(boss.staggerTimer > 0)) {
        boss.animHold = Math.max(boss.animHold || 0, last ? 0.7 : 0.5);
      }
    }
    if (last && skill.nova) me.guardSuccess = false;
    // 探针核对：特效起点与动画时间同源。
    this.lastHeroBeat = {
      id: skill.id, index: ev.index, at: ev.at, t: me.cast?.t ?? 0,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      hp: boss.hp,
    };
  }

  /** 把一次性特效 handle 挂到本次 cast：技能被取消/死亡时能统一停掉。 */
  #trackCastFx(cast, handle) {
    if (handle && cast?.fxHandles) cast.fxHandles.push(handle);
    return handle;
  }

  /** 统一的施法结束：清句柄 + 语义化释放骨骼姿态。 */
  #endHeroCast(cast, rig, { fade = 0.12, releasePose = true, clearFx = true } = {}) {
    if (!cast || cast.ended) return;
    cast.ended = true;
    if (clearFx) {
      for (const h of cast.fxHandles || []) { try { h.stop?.(); } catch { /* 已结束 */ } }
      if (cast.fxHandles) cast.fxHandles.length = 0;
      for (const key of cast.fxKeys || []) this.fx?.stopAttached?.(key);
      if (cast.fxKeys) cast.fxKeys.length = 0;
    }
    if (releasePose && rig?.loaded) rig.releaseCast(rig.basePose || 'standStill', fade);
  }

  /** 创建 1~6 技能共用的 cast 记录。 */
  #newHeroCast(skill, rig, timeline, extra = {}) {
    return {
      rig, id: skill.id, clip: rig?.currentKey,
      beats: timeline.beats, timeline,
      next: 0, t: 0, ended: false,
      fxHandles: [], fxKeys: [],
      ...extra,
    };
  }

  /** 每帧推进当前技能的动画事件帧。动画被打断 / 换招时直接丢弃旧事件。 */
  #updateHeroCast(dt, me) {
    const c = me.cast;
    if (!c) return;
    if (!me.alive || !c.rig) {
      this.#endHeroCast(c, c.rig, { releasePose: false, clearFx: true });
      me.cast = null;
      return;
    }
    // 究极大招：横幅先出，castAt 之前角色保持原姿态、事件不结算；
    // 到 ultStart 这一帧才真正 play 动作并挂持续层，命中帧在更后面。
    if (c.awaitStart && !c.started) {
      c.t += dt;
      while (c.next < c.beats.length && c.t >= c.beats[c.next].at) {
        const ev = c.beats[c.next++];
        if (ev.kind === 'ultStart') {
          c.rig.play(c.startClip || ev.clip || c.clip, { once: true, fade: 0.08 });
          c.clip = c.rig.currentKey || c.startClip || ev.clip;
          c.started = true;
          try { c.onStart?.(ev); }
          catch (err) { console.warn('[heroCast] 起手演出失败', c.id, err); }
        } else {
          try { c.onEvent(ev); }
          catch (err) { console.warn('[heroCast] 事件执行失败', c.id, ev, err); }
        }
      }
      return;
    }
    // 大招真腾空：按动作时间轴写高度曲线，由 updateOnFoot 的重力段之后覆盖。
    // 不用一次性 footVy：普通跳跃撑不住 1.2s 乱挥，会中途落地。
    if (c.flight && c.started) {
      const f = c.flight;
      const t = c.t;
      if (t >= f.rise && t < f.hold) {
        const k = (t - f.rise) / Math.max(0.01, f.hold - f.rise);
        me.ultFlightY = FOOT_GROUND_Y + f.height * k * k * (3 - 2 * k); // smoothstep 起跳
      } else if (t >= f.hold && t < f.apex) {
        me.ultFlightY = FOOT_GROUND_Y + f.height;
      } else if (t >= f.apex && t < f.land) {
        const k = (t - f.apex) / Math.max(0.01, f.land - f.apex);
        me.ultFlightY = FOOT_GROUND_Y + f.height * (1 - k); // 直线俯冲，配合终极一击
      }
      // f.land 之后不再写：重力段正常接管，角色自然落地。
    }
    // onceHold 的动作播完时 CharacterRig 的 finished 事件会把 onceAction 清掉，
    // 但 hold=true 又刻意不自动回 basePose。旧判断 `!onceAction` 会在这里
    // 直接销毁 cast 且不 release → 光束类（玲珑6 / 银凛5）永远停在最后一帧。
    // 只要还是同一段 clip 且 hold 标志在，就继续推进时间轴到 recoverAt 统一收势。
    const holding = !!c.rig.onceHold && c.rig.currentKey === c.clip;
    if (!c.rig.onceAction && !holding) {
      this.#endHeroCast(c, c.rig, { releasePose: false, clearFx: true });
      me.cast = null;
      return;
    }
    if (c.useAccum) {
      // 四象剑舞：四刀四段 clip，换段会把 AnimationAction.time 清零；
      // 这里改用累加时钟，事件帧只按 hitGap 走，不会被换段误判成「动作被打断」。
      c.t += dt;
    } else {
      if (c.rig.currentKey !== c.clip) {
        this.#endHeroCast(c, c.rig, { releasePose: false, clearFx: true });
        me.cast = null; return;
      }
      const at = actionTime(c.rig);
      // hold 类动作（圣光裁决 / 星陨箭这类「特效比 clip 长」的招）播到末帧后，
      // AnimationAction.time 会停在 clip 长度不再前进（clampWhenFinished）。
      // 旧逻辑每帧 c.t = at → 时间轴冻在末帧，recoverAt 永远到不了，
      // 观感就是「技能特效早结束了，角色还举着武器」。检测到停在末帧后改用 dt 累加。
      const clipDur = c.rig.current?.getClip?.()?.duration || 0;
      const stalledAtEnd = holding && at !== null && clipDur > 0 && at >= clipDur - 0.02;
      if (at === null || stalledAtEnd) c.t += dt;
      else if (!holding && at + 0.02 < c.t) {
        this.#endHeroCast(c, c.rig, { releasePose: false, clearFx: true });
        me.cast = null; return;
      } // 动作被 reset，旧事件作废；hold 时动画停在末帧，time 不该倒退
      else c.t = at;
    }
    while (c.next < c.beats.length && c.t >= c.beats[c.next].at) {
      const ev = c.beats[c.next++];
      if (ev.clip) {
        // 第 0 刀在 cast() 里已经 play 过了；后面三刀在这里切到各自短动作。
        if (!c.useAccum || ev.index > 0) c.rig.play(ev.clip, { once: true, fade: 0.04, hold: c.useAccum });
        c.clip = ev.clip;
        if (c.playedClips && !c.playedClips.includes(ev.clip)) c.playedClips.push(ev.clip);
      }
      try { c.onEvent(ev); }
      catch (err) { console.warn('[heroCast] 事件执行失败', c.clip, ev, err); }
      // 三套角色（剑/弓/杖）共用同一份事件账，探针与调试都能按动画时间核对。
      const p = c.getOrigin?.();
      this.lastHeroBeat = {
        id: c.id, clip: c.clip, index: ev.index, at: ev.at, t: c.t,
        origin: p ? { x: p.x, y: p.y, z: p.z } : null,
      };
    }
    // 统一收势点：事件全部触发后，到 recoverAt 就释放骨骼姿态。
    // 特效句柄自然到期即可，这里不硬停短爆点；被取消/死亡走上面的 clearFx 分支。
    if (c.timeline && !c.ended && c.next >= c.beats.length && c.t >= c.timeline.recoverAt) {
      this.#endHeroCast(c, c.rig, { fade: 0.12, clearFx: false });
    }
    if (c.next >= c.beats.length && (me.castLockT || 0) <= 0) {
      // castLock 与动画时钟存在半帧误差：收势检查可能差最后一帧没跑到。
      // 这里必须先补一次 releaseCast，绝不能让 hold 动作被直接丢掉——
      // 否则动画停在末帧，观感就是「圣光裁决一直卡在举手释放的姿势」。
      if (!c.ended) this.#endHeroCast(c, c.rig, { fade: 0.12, clearFx: false });
      me.cast = null;
    }
  }

  /**
   * 治疗演出：被治疗者脚底一层传送门式绿色法阵，身上一层绿色圣光光环 + 上升水环。
   * 全部用 Effekseer（playAttached 支持实例级染色 + 跟随移动），不是 three.js 粒子点。
   */
  #playHealAura(p, opts = {}) {
    const color = opts.color ?? 0x2bd47a;
    const life = opts.life ?? 2.6;
    const follow = (lift) => () => {
      const x = p?.footPos?.x ?? p?.boat?.pos?.x ?? 0;
      const z = p?.footPos?.z ?? p?.boat?.pos?.z ?? 0;
      return { x, y: (p?.footY ?? 0) + lift, z };
    };
    const seq = ++this.healFxSeq;
    // 脚底法阵：1 键换成 00GameDevs 疗光法阵（绿符文+十字），其余情况沿用原法阵。
    if (this.webVfx && opts.style === 'self') {
      this.webVfx.spawn('healing', {
        x: follow(0.05)().x, y: follow(0.05)().y, z: follow(0.05)().z,
        follow: follow(0.05), ttl: 1.0,
        options: { color: '#6ff0b8', size: 0.8, density: 0.5, speed: 1.1 },
      });
    } else {
      this.fx?.playAttached(`healCircle_${seq}`, 'fxMagicArea', follow(0.08), {
        life, scale: 0.7, color, loopEvery: 0.7, pool: 2,
      });
    }
    // 身上光环：金色圣光球素材染绿，挂在胸口高度；再叠一层上升的水环。
    // 素材是 BOSS 级体量：0.4/0.45 会叠成一片白圈，压到 0.18/0.22 才是贴身绿光。
    this.fx?.playAttached(`healHalo_${seq}`, 'fxBenediction', follow(1.25), {
      life, scale: 0.18, color, loopEvery: 0.5, pool: 1,
    });
    this.fx?.playAttached(`healRing_${seq}`, 'fxMagic1Water', follow(0.55), {
      life, scale: 0.22, color, loopEvery: 0.6, pool: 1,
    });
    // 2026-12-06：用户选定的药师光圈素材继续用在治疗演出上（保持原色）。
    // 自疗叠护盾六角阵，群疗叠粒子喷泉；它们都是短命跟随实例，life 到期自动回收。
    if (opts.style === 'self') {
      this.fx?.playAttached(`healShield_${seq}`, 'charHozyo3', follow(1.05), {
        life, scale: 0.16, loopEvery: 0.9, pool: 1,
      });
    } else if (opts.style === 'party') {
      // 2 键/大招全队治疗：森光治愈（绿丝带+叶片）替换原 charCureAura4。
      // 不走官方 render hook，只当普通场景物体，避免绕过 PostFx 合成器。
      if (this.webVfx) {
        this.webVfx.spawn('verdant', {
          x: follow(1.05)().x, y: follow(1.05)().y, z: follow(1.05)().z,
          follow: follow(1.05), ttl: Math.min(life, 1.1),
          options: { size: 0.9, speed: 1 },
        });
      } else {
        this.fx?.playAttached(`healCure4_${seq}`, 'charCureAura4', follow(1.05), {
          life, scale: 0.12, loopEvery: 0.7, pool: 1,
        });
      }
    }
    const at = follow(1.35)();
    this.skillFx?.sparks({
      x: at.x, y: at.y, z: at.z, color, count: 18, up: 5, spread: 2.4,
    });
    this.skillFx?.ringBurst('ice', {
      x: at.x, z: at.z, radius: 3.5, count: 20, up: 4, ring: true, color,
    });
    if (opts.party) {
      this.skillFx?.shockwave?.('ice', {
        x: at.x, z: at.z, speed: 16, maxRadius: 4.5, band: true,
      });
    }
  }

  /**
   * 磐盾「守护号令」的单人演出：脚下金色守护符文 + 身上半球护盾 + 金色火星。
   * 只复用磐盾专属的 charGuardRune / charShieldDome，不借用药师的绿色治疗层。
   */
  #playTankGuardAura(p) {
    const follow = (lift) => () => ({
      x: p?.footPos?.x ?? p?.boat?.pos?.x ?? 0,
      y: (p?.footY ?? 0) + lift,
      z: p?.footPos?.z ?? p?.boat?.pos?.z ?? 0,
    });
    const seq = ++this.healFxSeq;
    this.fx?.playAttached(`tankGuardRune_${seq}`, 'charGuardRune', follow(0.08), {
      life: 1.4, scale: 0.3, pool: 1, color: 0xffd166,
    });
    this.fx?.playAttached(`tankGuardDome_${seq}`, 'charShieldDome', follow(0.9), {
      life: 1.4, scale: 0.28, pool: 1, color: 0xffd166,
    });
    const at = follow(1.2)();
    this.skillFx?.sparks({
      x: at.x, y: at.y, z: at.z, color: 0xffd166, count: 16, up: 5, spread: 2.0,
    });
  }

  /**
   * 磐盾「铁壁」：原地举盾格挡。
   * 不依赖 BOSS 距离、不结算伤害；无敌 + guard 窗口与术士格挡反击共用同一套判定，
   * 格挡成功由 #damagePlayer → #onHeroGuardSuccess 记录，并解锁大招条件。
   */
  #castGuardSkill(skill, me, rig) {
    if (!me.alive) return;
    skill.cdLeft = skill.cd * this.#hexHeroMul(this.myId).cd;
    rig?.play(skill.clip, { once: true, hold: true });
    // 与其它技能同一条时间轴：动作播完前锁移动，播完由 #updateHeroCast 收势，
    // 不会出现「盾还举着人已经走」的滑步。
    const duration = rig?.current?.getClip?.()?.duration || 1.2;
    const timeline = buildCastTimeline(skill, duration, 'melee');
    me.castLockT = Math.max(me.castLockT || 0, timeline.moveLock);
    me.cast = this.#newHeroCast(skill, rig, timeline, {
      getOrigin: () => {
        const p = new THREE.Vector3();
        rig?.getShieldCenter?.(p);
        return p;
      },
      onEvent: () => {},
    });
    me.invuln = Math.max(me.invuln || 0, Number(skill.invuln) || 0);
    me.guardT = Math.max(me.guardT || 0, Number(skill.guard) || 0);
    me.guardSuccess = false;
    // 举盾音：金属咬合"咔"（0.31s），和盾击/盾砸的撞击音分开，听得出是"防"不是"打"。
    audio.play('shield_brace', { gap: 120, vol: 0.5 });
    this.#sendHeroCast(skill, me, rig, { kind: 'shield', style: 'melee' });
    this.#playShieldGuard(me, rig, skill);
    this.opts.onToast?.(`🛡 ${skill.name} · 格挡 ${Number(skill.guard) || 0} 秒`);
  }

  #playShieldGuard(me, rig, skill) {
    const guardLife = Math.max(0.5, Number(skill.guard) || 0.8) + 0.3;
    this.fx?.playAttached(`tankGuard_${me.id}`, 'charShieldDome',
      () => {
        const p = new THREE.Vector3();
        rig?.getShieldCenter?.(p);
        if (!Number.isFinite(p.x) || p.lengthSq() < 1e-8) {
          return { x: me.footPos.x, y: me.footY + 1.1, z: me.footPos.z };
        }
        return { x: p.x, y: p.y, z: p.z };
      },
      { life: guardLife, scale: 0.35, color: skill.fxColor || null });
    this.skillFx?.sparks({
      x: me.footPos.x, y: me.footY + 1.1, z: me.footPos.z,
      color: skill.color, count: 18, up: 4, spread: 1.6,
    });
  }

  /**
   * 玲珑治疗：1 键自疗 / 2 键全队。
   * 2026-12-05 联机口径：血量以房主权威。客机只把「谁要回多少」报给房主，
   * 房主改完 players 后由 10Hz party 快照下发 —— 旧版客机各自改血会被快照抹回去，
   * 表现就是「群疗只有自己回血」。bossBeacon 改为只负责远端演出。
   */
  #castHealSkill(skill, me, rig) {
    if (!me.alive) return;
    const isTank = skill.id === 'tankCommand';
    skill.cdLeft = skill.cd * this.#hexHeroMul(this.myId).cd;
    rig?.play(skill.clip, { once: true });
    // 磐盾的守护号令走剑盾动作，远端按 sword/melee 复现，不播药师法杖。
    this.#sendHeroCast(skill, me, rig, isTank
      ? { kind: 'sword', style: 'melee' }
      : { kind: 'staff', style: 'heal' });
    const duration = rig?.current?.getClip?.()?.duration || 1.8;
    const timeline = buildCastTimeline(skill, duration, 'heal');
    me.castLockT = Math.max(me.castLockT || 0, timeline.moveLock);
    const applyHeal = () => {
      const amount = skill.heal || 40;
      const color = skill.fxColor || 0x6ff0b8;
      const targets = [...this.players.values()]
        .filter((p) => p?.boat && p.alive && (skill.party || p.id === this.myId));
      // 究极大招蓄能：群疗救到残血队友开一个 3s 窗口；累计治疗只算自己实际回的血，
      // 这样单人/联机两端条件一致，不依赖房主快照。
      const healerUlt = this.heroUlt?.trigger === 'healer' ? this.heroUlt : null;
      if (healerUlt && skill.id === 'partyHeal'
        && targets.some((t) => t.hp / (t.maxHp || PLAYER_MAX_HP) <= 0.35)) {
        me.ultHealWindow = healerUlt.healWindow || 3;
      }
      // 自己（任何端）与房主代算的 AI / 真人：本地就是权威，立刻结算 + 出特效
      for (const p of targets) {
        if (!this.isHost && p.id !== this.myId) continue;
        const before = p.hp;
        const maxHp = p.maxHp || PLAYER_MAX_HP;
        p.hp = Math.min(maxHp, p.hp + amount);
        this.#recordHeal(me.id, p.hp - before);
        if (this.isHost && !isTank) this.realm?.heal(p.id,p.hp-before);
        if (!isTank && me.id !== p.id && before <= maxHp * 0.35 && p.hp > before) this.#rewardParty('rescue', me.id);
        // 过量治疗转护盾：满血后溢出的部分挂成绿色护盾（上限 30% 最大生命）。
        const overheal = Math.max(0, amount - (p.hp - before));
        if (overheal > 0) this.#grantShield(p, overheal);
        if (healerUlt && p.id === this.myId && p.hp > before) {
          me.ultHealTotal = (me.ultHealTotal || 0) + (p.hp - before);
        }
        if (p.hp > before) {
          if (isTank) {
            this.#playTankGuardAura(p);
          } else {
            this.#playHealAura(p, {
              color: 0x2bd47a, party: !!skill.party,
              style: skill.party ? 'party' : 'self',
            });
          }
        }
        this.#playBeaconFx(p.boat);
      }
      // 群疗：药师杖尖 → 每个队友的绿色治疗光柱。
      // 磐盾守护号令不拉绿线，改由每人脚下的金色符文阵表现。
      if (skill.party && !isTank) this.#spawnHealLinks(this.myId, 0.5);
      if (!this.isHost && !this.solo) {
        // 客机：请求房主按名单加血（含自己），房主快照回传后全员生效
        this.net?.send({
          t: 'bossHeal', stage:this.stage, id: this.myId, hp: Math.round(me.hp),
          heal: amount, ids: targets.map((p) => p.id), src: 'heroHeal',
        });
      } else if (!this.solo) {
        // 房主：只让其他真人补一份演出（本地已经改完权威血量）
        const ids = targets
          .filter((p) => p && !p.ai && p.id !== this.myId && p.boat)
          .map((p) => p.id);
        if (ids.length) {
          this.net?.send({
            t: 'bossBeacon', by: this.myId, heal: amount, revive: 0,
            ids, src: 'healer', fxOnly: 1, health: this.#healedHealth(ids),
          });
        }
      }
      audio.play('respawn', { gap: 200 });
      this.opts.onToast?.(isTank
        ? `🛡 ${skill.name}：全队 +${amount} HP`
        : (skill.party
          ? `💚 群体治愈：全队 +${amount} HP`
          : `💚 回春术：+${amount} HP`));
      this.lastHeroFx = {
        id: skill.id, clip: skill.clip, type: 'heal', heal: amount,
        me: { x: me.footPos.x, y: me.footY, z: me.footPos.z, heading: me.footHeading },
      };
    };
    me.cast = this.#newHeroCast(skill, rig, timeline, {
      getOrigin: () => {
        const p = new THREE.Vector3();
        if (isTank) rig?.getShieldCenter?.(p);
        else rig?.getStaffTip?.(p);
        return p;
      },
      onEvent: () => applyHeal(),
    });
  }

  /** 玲珑大招：杖尖圣光光束直击 BOSS，命中时结算高伤。 */
  #castStaffBeamSkill(skill, me, rig, boss) {
    skill.cdLeft = skill.cd * this.#hexHeroMul(this.myId).cd;
    if (skill.invuln) me.invuln = Math.max(me.invuln || 0, skill.invuln);
    const aim = Math.atan2(boss.pos.x - me.footPos.x, boss.pos.z - me.footPos.z);
    this.#faceBossForAttack(me, rig, boss);
    // 光束比 clip 长：hold 到 timeline.recoverAt 再统一 releaseCast，
    // 否则动作 1.08s 就回 base，光束还要飞 0.37s，观感就是「杖自己发光」。
    rig.play(skill.clip, { once: true, hold: true });
    rig.root?.updateWorldMatrix(true, true);
    // 杖系光束起手：木杖挥起的一声（0.31s），后面光束自己还有能量音。
    audio.play('staff_sweep', { gap: 120, vol: 0.42 });
    this.#sendHeroCast(skill, me, rig, {
      kind: 'staff', style: 'beam', dx: Math.sin(aim), dz: Math.cos(aim),
      dist: Math.hypot(boss.pos.x - me.footPos.x, boss.pos.z - me.footPos.z),
      // 圣光裁决的三层附层特效（杖尖祝福 / 命中圣光 / 地面法阵）以前只在
      // 施法者本机播，远端只看到一根光柱 —— 一起下发按事件帧重建。
      // 第 4 项是技能自己的命中特效（玲珑大招 = T1_Blow3 金色圣光爆发）。
      fxExtras: ['fxBenediction', 'fxHoly1', 'fxMagicArea', skill.hitFx || ''],
    });

    const duration = rig?.current?.getClip?.()?.duration || 1.8;
    const timeline = buildCastTimeline(skill, duration, 'beam');
    me.castLockT = Math.max(me.castLockT || 0, timeline.moveLock);
    // 起手先蓄力（杖尖亮 0.35s），蓄满的事件帧才射出光束并结算，跟抬手动作对得上。
    const chargeAt = new THREE.Vector3();
    rig.getStaffTip(chargeAt);
    this.skillFx.charge('holy', { x: chargeAt.x, y: chargeAt.y, z: chargeAt.z, duration: 0.35, radius: 2.2 });
    const fireBeam = () => {
      if (!me.alive || boss.dead) return;
      const origin = new THREE.Vector3();
      rig.getStaffTip(origin);
      const hitAt = { x: boss.pos.x, y: 1.8, z: boss.pos.z };
      // 6 键圣光裁决：日轮辉柱作为光束外层，端点每帧跟杖尖 / BOSS 走。
      // 原 charHozyo5 杖尖爆点替换；程序化光束本体保留，保证命中读得清。
      if (this.webVfx) {
        this.webVfx.spawn('halo', {
          x: origin.x, y: origin.y, z: origin.z, ttl: 1.1,
          endpoints: () => {
            const tip = new THREE.Vector3();
            rig?.getStaffTip?.(tip);
            if (tip.lengthSq() < 0.01) tip.copy(origin);
            return {
              from: { x: tip.x, y: tip.y, z: tip.z },
              to: { x: boss.pos.x, y: 1.8, z: boss.pos.z },
            };
          },
          options: { color: '#6ff0b8', size: 1.0, density: 0.5 },
        });
      } else {
        this.#trackCastFx(me.cast, this.fx.play(skill.fx, origin.x, origin.y, origin.z, skill.fxScale ?? 0.5));
      }
      // 玲珑大招：杖尖两层圣光 + 命中点地面法阵，和前两位角色的「多段特效」同口径
      this.#trackCastFx(me.cast, this.fx.play('fxBenediction', origin.x, origin.y, origin.z, 0.7));
      this.#trackCastFx(me.cast, this.fx.play('fxHoly1', hitAt.x, hitAt.y, hitAt.z, 0.9));
      this.#trackCastFx(me.cast, this.fx.play('fxMagicArea', hitAt.x, 0.1, hitAt.z, 1.1));
      if (skill.hitFx) this.#trackCastFx(me.cast, this.fx.play(skill.hitFx, hitAt.x, hitAt.y, hitAt.z, skill.hitFxScale ?? 1.2));
      this.skillFx.sparks({
        x: origin.x, y: origin.y, z: origin.z, color: 0x6ff0b8, count: 24, up: 6, spread: 3,
      });
      this.arrowFx.beam({
        from: { x: origin.x, y: origin.y, z: origin.z },
        to: hitAt,
        color: skill.beam.color, duration: skill.beam.duration, width: skill.beam.width,
      });
      // 圣光裁决：光束命中即挂虚弱（和 3 键同源，时长更长）。
      if (skill.weaken) {
        this.bossStatus.vulnerable = Math.max(this.bossStatus.vulnerable || 0, skill.weaken);
      }
      this.#dealHeroDamage(skill.dmg, {
        pos: { x: boss.pos.x, z: boss.pos.z }, owner: this.myId, stagger: 20,
        // 圣光裁决的虚弱窗口也要走房主权威，否则客机放的裁决只有自己能看到破甲。
        status: skill.weaken ? { vulnerable: skill.weaken } : null,
      });
      // 光束顺带清扫 BOSS 身边的小怪（60% 伤害）
      this.#damageMinionsAt(boss.pos.x, boss.pos.z, 3.5, skill.dmg * 0.6);
      // 法杖光束命中帧（不走 #fireMeleeBeat）：圣光裁决是强档冲击。
      const impact = this.#heroImpact(skill, me);
      if (impact) {
        this.hitStop = Math.max(this.hitStop, impact.stop);
        this.#fireImpact(impact.strength, {
          x: boss.pos.x, y: (boss.def?.height || 7) * 0.5, z: boss.pos.z,
        });
      }
      this.lastHeroFx = {
        id: skill.id, clip: skill.clip, type: 'beam',
        origin: { x: origin.x, y: origin.y, z: origin.z },
        staffAtCast: { x: origin.x, y: origin.y, z: origin.z },
        hit: hitAt, invuln: skill.invuln || 0,
        boss: { x: boss.pos.x, z: boss.pos.z },
        me: { x: me.footPos.x, y: me.footY, z: me.footPos.z, heading: me.footHeading },
      };
    };
    me.cast = this.#newHeroCast(skill, rig, timeline, {
      getOrigin: () => { const p = new THREE.Vector3(); rig?.getStaffTip(p); return p; },
      onEvent: fireBeam,
    });
  }

  /** 多段斩的后续刀：延时兑现伤害，避免一瞬间把所有伤害打完。 */
  #scheduleHeroHit(delay, dmg, boss, me, stagger, staff = false) {
    if (!this._heroHits) this._heroHits = [];
    this._heroHits.push({ t: delay, dmg, boss, me, stagger, staff });
  }

  /** 由 BossMode.update 每帧推进多段命中队列。 */
  #updateHeroHits(dt) {
    if (!this._heroHits?.length) return;
    for (let i = this._heroHits.length - 1; i >= 0; i--) {
      const h = this._heroHits[i];
      h.t -= dt;
      if (h.t > 0) continue;
      this._heroHits.splice(i, 1);
      if (h.boss?.dead || !h.me?.alive) continue;
      this.#dealHeroDamage(h.dmg, { pos: { x: h.boss.pos.x, z: h.boss.pos.z }, owner: this.myId, stagger: h.stagger });
      // 多段命中同样清扫 BOSS 身边的小怪（60% 伤害）
      this.#damageMinionsAt(h.boss.pos.x, h.boss.pos.z, 4, h.dmg * 0.6);
      if (h.staff) {
        // 玲珑命中：翠绿爆裂 + 圣光粒子 + 冰绿冲击环。
        this.fx.play('fxHoly1', h.boss.pos.x, 1.8, h.boss.pos.z, 0.55);
        this.skillFx.sparks({
          x: h.boss.pos.x, y: 1.8, z: h.boss.pos.z, color: 0x6ff0b8, count: 26, up: 7, spread: 3,
        });
        this.skillFx.shockwave('ice', { x: h.boss.pos.x, z: h.boss.pos.z, speed: 24, maxRadius: 6 });
      } else {
        this.fx.play('fxIceShards', h.boss.pos.x, 1.8, h.boss.pos.z, 0.3);
      }
    }
  }

  /**
   * 男角色弓箭技能：先用 Bow Notch 动作把身体拨向 BOSS，再从弓弦取起点，
   * 生成 ArrowFx 飞行体（或大招光束），箭抵达时才结算伤害与命中特效。
   * 物理口径：起点=释放瞬间弓弦世界坐标，终点=BOSS 世界坐标，全程直线插值不偏航。
   */
  #castBowSkill(skill, me, rig, boss) {
    // 只有明确带 leap 的招（星陨箭）才起跳；之前六键全跳，用户明确要求取消。
    if (skill.leap && me.footY <= FOOT_GROUND_Y + 0.02 && me.footJumpCd <= 0) {
      me.footVy = FOOT_JUMP_VY * this.#hexHeroMul(this.myId).jump;
      me.footJumpCd = 0.7;
      audio.play('foot_jump', { gap: 120, vol: 0.4 });
    }
    if (skill.invuln) me.invuln = Math.max(me.invuln || 0, skill.invuln);

    // 起手完整正对 BOSS（和剑系/普攻同一口径），再取弓弦世界坐标 —— 箭从弓上射出。
    const aim = Math.atan2(boss.pos.x - me.footPos.x, boss.pos.z - me.footPos.z);
    this.#faceBossForAttack(me, rig, boss);
    // 星陨箭的光束长于拉弓 clip：hold 到 timeline.recoverAt 再 releaseCast。
    rig.play(skill.clip, { once: true, hold: !!skill.beam });
    // 拉弦：木弓受力 + 弦张力（0.44s）。起手就响，听感是"在攒这一箭"。
    audio.play('bow_draw', { gap: 120, vol: 0.42 });
    rig.root.updateWorldMatrix(true, true);
    this.#sendHeroCast(skill, me, rig, {
      kind: 'bow', style: skill.beam ? 'beam' : 'bow',
      dx: Math.sin(aim), dz: Math.cos(aim),
      dist: Math.hypot(boss.pos.x - me.footPos.x, boss.pos.z - me.footPos.z),
    });

    const duration = rig?.current?.getClip?.()?.duration || 1.8;
    const timeline = buildCastTimeline(skill, duration, skill.beam ? 'beam' : 'bow');
    me.castLockT = Math.max(me.castLockT || 0, timeline.moveLock);
    if (skill.beam || skill.id === 'pierceShot') {
      const tip = new THREE.Vector3();
      rig.getBowString(tip);
      this.skillFx.charge(skill.beam ? 'holy' : 'ice', { ...tip, duration: timeline.beats[0].at, radius: skill.beam ? 2.2 : 1.1 });
    }
    // 拉弓动作到位（事件帧）才离弦，箭/光束从「那一刻的弓弦」发出。
    const shoot = () => {
    if (!me.alive || boss.dead) return;
    // 离弦：一声短促的"嘣"（0.18s），和拉弦是同一次动作的两半。
    audio.play('bow_release', { gap: 90, vol: 0.5 });
    const origin = new THREE.Vector3();
    rig.getBowString(origin);
    const hitAt = { x: boss.pos.x, y: 1.8, z: boss.pos.z };
    const handAt = new THREE.Vector3();
    (rig.root.getObjectByName('L_Hand') || rig.root.getObjectByName('mixamorigLeftHand'))?.getWorldPosition(handAt);

    const sourceCast = me.cast;
    const applyHit = () => {
      if (boss !== this.boss || boss.dead || boss.airborne || this.prefixInvulnT > 0) return;
      this.#trackCastFx(sourceCast, this.fx.play(skill.hitFx, hitAt.x, hitAt.y, hitAt.z, skill.hitFxScale ?? 0.45));
      this.skillFx.sparks({ x: hitAt.x, y: hitAt.y, z: hitAt.z, color: skill.color, count: 18 });
      // 控制状态必须随伤害一起走 bossHit → 房主权威链，否则客机射出的冰箭/毒箭
      // 只在自己机器上改了 bossStatus，房主的 10Hz bossState 根本不知道，
      // 表现就是「射冰箭的人看得到冰封，其他客户端 BOSS 活蹦乱跳」（2026-12-06 反馈）。
      const hero = this.#hexHeroMul(this.myId);
      const freezeDur = skill.freeze ? skill.freeze + hero.statusDur : 0;
      const poisonDur = skill.dotTime ? skill.dotTime + hero.statusDur : 0;
      const dotDps = (skill.dotDps || 0) * hero.dotDps;
      const hitStatus = {};
      if (skill.freeze) {
        hitStatus.freeze = freezeDur;
        hitStatus.frozen = freezeDur;
        hitStatus.root = freezeDur;
        hitStatus.silence = freezeDur;
      }
      if (skill.dotDps) hitStatus.poison = poisonDur;
      this.#dealHeroDamage(skill.dmg, {
        pos: { x: boss.pos.x, z: boss.pos.z }, owner: this.myId, stagger: 10,
        status: Object.keys(hitStatus).length ? hitStatus : null,
      });
      // 箭矢/冰箭落点顺带清扫小怪（60% 伤害）
      this.#damageMinionsAt(boss.pos.x, boss.pos.z, 3, skill.dmg * 0.6);
      // 弓箭命中帧走独立 applyHit（不经过 #fireMeleeBeat），冲击在这里补上。
      const impact = this.#heroImpact(skill, me);
      if (impact) {
        this.hitStop = Math.max(this.hitStop, impact.stop);
        this.#fireImpact(impact.strength, {
          x: boss.pos.x, y: (boss.def?.height || 7) * 0.5, z: boss.pos.z,
        });
      }
      // 冰箭：命中把 BOSS 冻进冰壳。定身/沉默走 bossStatus（每帧下发 Boss.status），
      // 冰壳由 Boss.freeze 自己管，另加一根 three.js 冰柱强化"被冰封"的读感。
      if (skill.freeze) {
        this.boss.freeze(freezeDur);
        this.bossStatus.root = Math.max(this.bossStatus.root || 0, freezeDur);
        this.bossStatus.silence = Math.max(this.bossStatus.silence || 0, freezeDur);
        this.bossStatus.frozen = Math.max(this.bossStatus.frozen || 0, freezeDur);
        this.skillFx.pillar('ice', {
          x: boss.pos.x, z: boss.pos.z, radius: 3.2,
          height: (boss.def?.height || 7) * 1.15, duration: freezeDur,
        });
      }
      // 毒箭：DoT + 毒池 + BOSS 身上附着紫雾（DoT 结算在 #updateFootFx 里逐帧推进）。
      if (skill.dotDps) {
        this.dots.push({
          x: boss.pos.x, z: boss.pos.z,
          dps: dotDps, left: poisonDur, tick: 0.5,
        });
        this.bossStatus.poison = Math.max(this.bossStatus.poison || 0, poisonDur);
        if (skill.poisonPool) {
          this.arrowFx.poisonPool({ x: boss.pos.x, z: boss.pos.z, radius: 2.6, duration: poisonDur });
          // playAttached 的 follow 每帧跟 BOSS 走，避免毒雾留在原地。
          this.fx.playAttached('bossPoison', 'fxMagicDark',
            () => ({ x: boss.pos.x, y: 1.6, z: boss.pos.z }),
            { life: poisonDur, loop: true, scale: 0.42, color: skill.color });
        }
      }
    };

    if (skill.beam) {
      // 大招：光束瞬发，立刻结算（光束是持续命中演出，不做飞行延迟）。
      // 不再在弓弦处播 fxSwordSacred「天罚圣剑」—— 它是覆盖半屏的大字亮特效，
      // 和 ArrowFx 光柱叠加会把整屏刷白、角色和 BOSS 都看不清。
      // 华丽感交给 ArrowFx 光柱+流动光点+命中冲击；起手只用小规模蓄力粒子。
      // 星陨箭的 M_Sylph15 以前被旧注释挡掉，远端却会在弓弦播 → 本机也补上，倍率走技能配置。
      if (skill.fx) this.#trackCastFx(me.cast, this.fx.play(skill.fx, origin.x, origin.y, origin.z, skill.fxScale ?? 0.5));
      this.arrowFx.beam({
        from: { x: origin.x, y: origin.y, z: origin.z },
        to: hitAt,
        color: skill.beam.color, duration: skill.beam.duration, width: skill.beam.width,
      });
      applyHit();
    } else {
      // 箭矢：起手特效在弓弦，命中特效与伤害延迟到箭抵达。
      this.#trackCastFx(me.cast, this.fx.play(skill.fx, origin.x, origin.y, origin.z, skill.fxScale ?? 0.35));
      this.arrowFx.shoot({
        from: { x: origin.x, y: origin.y, z: origin.z },
        to: hitAt,
        color: skill.arrow.color,
        variant: skill.arrow.variant,
        onHit: applyHit,
      });
    }

    // 探针核对：origin=释放瞬间弓弦坐标；hit=BOSS 世界坐标；箭矢飞行参数。
    this.lastHeroFx = {
      id: skill.id, clip: skill.clip, type: skill.type,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      bowAtCast: { x: origin.x, y: origin.y, z: origin.z },
      handAtCast: { x: handAt.x, y: handAt.y, z: handAt.z },
      hit: hitAt, boss: { x: boss.pos.x, z: boss.pos.z },
      invuln: skill.invuln || 0, jump: me.footVy > 0,
      arrow: skill.arrow ? { ...skill.arrow } : null,
      beam: skill.beam ? { ...skill.beam } : null,
      dotDps: skill.dotDps || 0,
      me: { x: me.footPos.x, y: me.footY, z: me.footPos.z, heading: me.footHeading },
      flight: this.arrowFx.arrows.length,
    };
    };
    me.cast = this.#newHeroCast(skill, rig, timeline, {
      getOrigin: () => { const p = new THREE.Vector3(); rig?.getBowString(p); return p; },
      onEvent: shoot,
    });
  }

  #updateWeapons(dt) {
    const boat = this.localBoat;
    const me = this.players.get(this.myId);
    if (!boat) return;
    // 下车近战：船体耐久耗尽后主炮停用，人物独立行动。
    if (me?.onFoot) { this.#updateOnFoot(dt, me); return; }
    // 上船 / 换艇后自动切换专属主炮
    if (this.weapons.def?.id !== boat.def?.id) this.weapons.setBoat(boat.def);
    const alive = !!me?.alive;
    // 焚风灼膛：炮膛被烧红期间 J 键完全打不出炮弹（蓄力激光也要就地取消，
    // 否则松手那一帧还会补一发“提前松手”的光束）
    const locked = (me?.weaponLock || 0) > 0;
    if (locked) this.weapons.cancelCharge();
    this.weapons.update(dt, boat, {
      firing: alive && !!this.input?.fire && !locked,
      active: alive,
      // 火力核心：本机吃到后 12 秒的齐射强化
      overload: this.overloadT > 0,
    });
    this.weapons.updateChargeOrb(boat);
  }

  // AI 陪练的主炮：活着就朝 BOSS 开火，弹道逻辑与玩家同一套。
  // 只由权威端模拟（联机时客机连 AI 船的位置都不同步，重复开火会双倍伤害）
  #updateAiWeapons(dt) {
    if (!this.isHost || !this.aiWeapons.size) return;
    const boss = this.boss;
    const inRange = boss && !boss.dead;
    for (const [id, w] of this.aiWeapons) {
      const p = this.players.get(id);
      if (!p) continue;
      const dist = inRange
        ? Math.hypot(p.boat.pos.x - boss.pos.x, p.boat.pos.z - boss.pos.z)
        : Infinity;
      w.update(dt, p.boat, {
        firing: p.alive && dist < 56 && !(p.weaponLock > 0),
        active: p.alive,
      });
    }
  }

  /** 漩涡：经典模式往中心拽；阵型漩涡改成顺流加速，并把 BOSS 拉进减速+掉血 */
  #updateWhirlpools(dt) {
    const boat = this.localBoat;
    const me = this.players.get(this.myId);
    const list = this.arena?.whirlpools || [];
    if (boat && me?.alive) {
      for (const w of list) {
        const dx = w.x - boat.pos.x;
        const dz = w.z - boat.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > w.r || d < 0.5) continue;
        if (w.formation) {
          // 阵型漩涡：弱吸力 + 强切向流，顺着转能持续加速（船头甩出去更远）
          const pull = (1 - d / w.r) * 11 * dt;
          boat.vel.x += (dx / d) * pull;
          boat.vel.y += (dz / d) * pull;
          const swirl = (w.spin || 1) * (1 - d / w.r) * 22 * dt;
          boat.vel.x += (-dz / d) * swirl;
          boat.vel.y += (dx / d) * swirl;
          boat.boostTimer = Math.max(boat.boostTimer || 0, 0.25);
        } else {
          const pull = (1 - d / w.r) * 26 * dt;
          boat.vel.x += (dx / d) * pull;
          boat.vel.y += (dz / d) * pull;
          // 视觉反馈：被吸住时镜头轻微摇晃
          this.whirlAcc += dt;
          if (this.whirlAcc > 0.7) {
            this.whirlAcc = 0;
            this.#shakeCamera(0.12);
          }
        }
      }
    }
    // 漩涡伤 BOSS：只由房主结算，避免双端重复掉血
    if (!this.isHost || !this.boss || this.boss.dead) return;
    let inVortex = false;
    for (const w of list) {
      if (!w.bossAffect) continue;
      if (Math.hypot(this.boss.pos.x - w.x, this.boss.pos.z - w.z) < w.r * 0.8) {
        inVortex = true;
        break;
      }
    }
    this.bossVortexMul = inVortex ? 0.65 : 1;
    if (!inVortex) return;
    this.whirlBossAcc += dt;
    if (this.whirlBossAcc >= 1) {
      this.whirlBossAcc -= 1;
      // 每秒 0.6% 最大血量，逼玩家把 BOSS 往涡里带，而不是无脑站桩
      this.#dealBossDamage(Math.max(8, (this.boss.maxHp || 0) * 0.006), {});
    }
  }

  /** 阵型场地：海草减速断锁定、尖刺双向掉血、冰面更滑 */
  #updateFormationZones(dt) {
    const arena = this.arena;
    if (!arena) return;
    // 海草半隐身：阵型海草 + 主题布景海草都算；所有客户端共用同一份判定区，
    // 只做表现/减速，不在这里结算伤害。
    const kelpZones = this.#allKelpZones();
    if (kelpZones.length) {
      for (const p of this.players.values()) {
        const want = (p.alive && this.#inKelp(p.boat)) ? 1 : 0;
        p.kelpMix = (p.kelpMix ?? 0) + (want - (p.kelpMix ?? 0)) * Math.min(1, dt * 7);
        p.boat?.setStealth?.(p.kelpMix);
      }
    }
    const boat = this.localBoat;
    const me = this.players.get(this.myId);
    let terrain = 1;
    if (boat && me?.alive) {
      for (const z of kelpZones) {
        if (Math.hypot(boat.pos.x - z.x, boat.pos.z - z.z) > z.r) continue;
        // 海草拖速：直接阻尼速度，比扣血更温和，也给"躲进草里"留出代价
        const damp = Math.max(0, 1 - 1.35 * dt);
        boat.vel.x *= damp;
        boat.vel.y *= damp;
      }
      for (const z of arena.spikeZones || []) {
        if (Math.hypot(boat.pos.x - z.x, boat.pos.z - z.z) > z.r) continue;
        // 尖刺：0.6 秒一跳，玩家和 BOSS 都会被扎
        this.spikeAcc = (this.spikeAcc || 0) + dt;
        if (this.spikeAcc >= 0.6) {
          this.spikeAcc = 0;
          this.#damagePlayer(this.myId, 10, { kind: 'spike', silent: true });
        }
      }
    }
    if (this.boss && !this.boss.dead) {
      for (const z of kelpZones) {
        if (Math.hypot(this.boss.pos.x - z.x, this.boss.pos.z - z.z) > z.r * 1.15) continue;
        terrain = Math.min(terrain, 0.75);
      }
      for (const z of arena.spikeZones || []) {
        if (Math.hypot(this.boss.pos.x - z.x, this.boss.pos.z - z.z) > z.r) continue;
        if (this.isHost) {
          this.bossSpikeAcc = (this.bossSpikeAcc || 0) + dt;
          if (this.bossSpikeAcc >= 0.8) {
            this.bossSpikeAcc = 0;
            this.#dealBossDamage(Math.max(10, (this.boss.maxHp || 0) * 0.004), {});
          }
        }
      }
    }
    this.bossTerrainSlow = terrain;
  }

  #updatePlayers(dt) {
    // T 键主动消耗时间锚（回血 + 撤销伤害），边缘触发避免长按连发
    const anchorDown = !!this.input?.codes?.has('KeyT');
    if (anchorDown && !this._anchorKeyHeld) this.useTimeAnchor();
    this._anchorKeyHeld = anchorDown;
    for (const p of this.players.values()) {
      // 艇毁：爆闪盖住消失那一下，远端船也一起收掉（不只本地玩家）。
      if (p.boatHideT > 0) {
        p.boatHideT -= dt;
        if (p.boatHideT <= 0) p.boat.setVisible?.(false);
      }
      if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
      if (p.teamUltPrepT > 0) p.teamUltPrepT = Math.max(0, p.teamUltPrepT - dt);
      if (p.perfectDodgeT > 0) p.perfectDodgeT = Math.max(0, p.perfectDodgeT - dt);
      if (p.weaponLock > 0) p.weaponLock = Math.max(0, p.weaponLock - dt);
      if (p.spikeCd > 0) p.spikeCd = Math.max(0, p.spikeCd - dt);
      // 格挡窗口 / 药师护盾计时：护盾 8 秒后按 2 秒线性衰减。
      if (p.guardT > 0) p.guardT = Math.max(0, p.guardT - dt);
      if (p.shield > 0) {
        if (p.shieldT > 0) p.shieldT = Math.max(0, p.shieldT - dt);
        else {
          const maxShield = PLAYER_MAX_HP * 0.3;
          p.shield = Math.max(0, p.shield - (maxShield / 2) * dt);
        }
      }
      // 绿色护盾罩：所有端都按护盾值自动出现/消失（不依赖治疗消息到达时机）。
      // 角色阵亡/沉船时也收起，避免护罩挂在尸体上。
      const shieldOn = p.alive && p.shield > 0.5;
      if (shieldOn !== !!p.shieldAura) {
        p.shieldAura = shieldOn;
        if (shieldOn) this.#playShieldAura(p);
        else this.#stopShieldAura(p);
      }
      this.heroShields.get(p.id)?.update(dt);
      // 机制卡 / 流派核心的计时器
      const hb = this.hexBuffs.get(p.id);
      if (hb) {
        if (hb.parryT > 0) hb.parryT = Math.max(0, hb.parryT - dt);
        if (hb.itemEchoT > 0) hb.itemEchoT = Math.max(0, hb.itemEchoT - dt);
        if (hb.overloadT > 0 && (hb.overloadT -= dt) <= 0) hb.overloadStack = 0;
        if (hb.comboT > 0 && (hb.comboT -= dt) <= 0) hb.comboStack = 0;
        // 射速回响：道具后 3 秒主炮射速 ×2
        if (this.weapons && p.id === this.myId) {
          this.weapons.fireRateMul = hb.itemEchoT > 0 ? 2 : 1;
        }
      }
      // 漩涡/吸取的向心拖拽：在 spin 的 1.5 秒里持续往涡流中心推，
      // 玩家仍可踩油门挣脱（不是硬控，只是被拽偏）
      if (p.pullT > 0 && p.alive) {
        p.pullT = Math.max(0, p.pullT - dt);
        const src = p.pullFrom || (this.boss ? this.boss.pos : null);
        if (src) {
          const dx = src.x - p.boat.pos.x, dz = src.z - p.boat.pos.z;
          const d = Math.hypot(dx, dz) || 1;
          const pull = 22 * dt;
          p.boat.vel.x += (dx / d) * pull;
          p.boat.vel.y += (dz / d) * pull;
        }
        if (p.pullT <= 0) p.pullFrom = null;
      }
      if (!p.alive && p.respawn > 0) {
        p.respawn = Math.max(0, p.respawn - dt);
        // 复活只有房主结算（含代管的 AI 和远端真人），客机等 party 快照翻 alive。
        // 以前两端都在倒计时并各自复活：AI 在客机本地满血诈尸、真人被扣两次复活次数。
        if (p.respawn <= 0 && (this.isHost || this.solo)) this.#respawnPlayer(p);
      }
    }
    // 冲角护符的计时：无条件衰减，玩家在无敌帧里也不该被冻住倒计时
    if (this.ramBuff && this.ramBuff.t > 0) this.ramBuff.t = Math.max(0, this.ramBuff.t - dt);
    // BOSS 近身撞击：高速撞上去会削 BOSS 的血，氮气冲刺翻倍
    const me = this.players.get(this.myId);
    if (me?.alive && me.invuln <= 0 && this.boss && !this.boss.dead) {
      const d = Math.hypot(
        this.localBoat.pos.x - this.boss.pos.x,
        this.localBoat.pos.z - this.boss.pos.z,
      );
      const contact = this.boss.def.radius + 3.2;
      const cd = this.ramCooldown.get(this.myId) || 0;
      if (cd > 0) this.ramCooldown.set(this.myId, cd - dt);
      if (!this.boss.airborne && d < contact && cd <= 0 && this.localBoat.speed > 5) {
        const boosting = this.localBoat.boostTimer > 0;
        // 冲角护符：撞船伤害 ×mul、冷却缩短、撞完不弹开（持续顶在 BOSS 身上连撞）
        const crest = (this.ramBuff && this.ramBuff.t > 0) ? this.ramBuff : null;
        const dmg = BOSS_RAM_BASE * (boosting ? BOSS_RAM_NITRO_MULT : 1)
          * (crest ? crest.mul : 1)
          * Math.max(0.6, Math.min(1.8, this.localBoat.speed / 18));
        this.#dealBossDamage(dmg, { stagger: dmg * BOSS_STAGGER.gainOther });
        audio.play(boosting ? 'ram_boss_nitro' : 'ram_boss', { gap: 180 });
        if (boosting) audio.play('boss_nitro', { gap: 300, at: 0.03 });
        // 蓝白 hit 光圈已移除：撞 BOSS 不再在船上套 2~3 秒的白色圆筒。
        // 带冲角护符的撞击额外补一圈声爆环，和普通擦碰区分开
        if (crest) this.fx.play('fxSonicBoom', this.localBoat.pos.x, 1.6, this.localBoat.pos.z, 0.6);
        if (!crest) {
          // 撞完往相反方向弹开。带了冲角护符就刻意不弹，让玩家能贴着 BOSS 连撞
          const nx = this.localBoat.pos.x - this.boss.pos.x;
          const nz = this.localBoat.pos.z - this.boss.pos.z;
          const len = Math.hypot(nx, nz) || 1;
          this.localBoat.vel.x += (nx / len) * 6;
          this.localBoat.vel.y += (nz / len) * 6;
        }
        this.ramCooldown.set(this.myId, crest ? 0.9 * (crest.cdScale || 0.55) : 0.9);
      }
    }
    // 沉船玩家：镜头由 Game 交给队友
  }

  /**
   * 下车角色的受击演出：只做表现，不扣血。
   * - 非施法锁定期间播现有 hit 骨骼动作（联机通过 bossFootState.fp 同步给别人）
   * - 轻微击退 0.35m，不锁移动、不打断技能
   * - 本机额外给屏幕红闪、抖屏、受击音
   */
  #playFootHitReaction(p, { awayFrom = null, knockback = true, amount = 0 } = {}) {
    const rig = this.charRigs.get(p.id);
    const casting = (p.castLockT || 0) > 0 || !!p.remoteCast;
    // 轻伤害（≤12）用 Blender 新做的 hitLight：只后仰偏头，不再每次都全身重击。
    // fp 状态同步会把 rig.currentKey 带给其他玩家，无需新增网络消息。
    const hitKey = amount > 0 && amount <= 12 ? 'hitLight' : 'hit';
    if (rig?.loaded && !casting && rig.currentKey !== hitKey) {
      rig.play(hitKey, { once: true, fade: 0.06 });
    }
    if (knockback && awayFrom && p.footPos) {
      const dx = p.footPos.x - awayFrom.x;
      const dz = p.footPos.z - awayFrom.z;
      const len = Math.hypot(dx, dz) || 1;
      // 只做视觉退让；下一帧 #updateOnFoot 会按场地边界与障碍重新钳制。
      p.footPos.x += (dx / len) * 0.35;
      p.footPos.z += (dz / len) * 0.35;
    }
    if (p.id === this.myId) {
      this.hurtFlash = Math.max(this.hurtFlash, 0.45);
      this.#shakeCamera(0.26);
      audio.play('player_hit', { gap: 180 });
      this.#maybeHurtVoice();
    }
  }

  /**
   * C 版受击语音（只有自己听得到）：12% 概率触发，三档递进。
   *   2 秒内第 2 次 → 档 2；3 秒内第 3 次及以上 → 档 3；否则档 1（单次被击退）。
   * 900ms 的 gap 是防刷屏的下限：连续挨打时宁可少喊，也不能变成喘气人声循环。
   */
  #maybeHurtVoice() {
    const now = performance.now();
    const marks = (this.hurtVoiceMarks || []).filter((t) => now - t < 3000);
    marks.push(now);
    this.hurtVoiceMarks = marks;
    if (now - (this.hurtVoiceAt || 0) < 900) return;
    if (Math.random() >= 0.12) return;
    const char = this.charRigs.get(this.myId)?.def?.id || '';
    if (!VOICE_CHARS.has(char)) return;
    const within2 = marks.filter((t) => now - t < 2000).length;
    const tier = marks.length >= 3 ? 3 : within2 >= 2 ? 2 : 1;
    this.hurtVoiceAt = now;
    audio.play(`voice_${char}_hurt_${tier}`, { gap: 0, vol: 0.6 });
  }

  /**
   * 机制伤害的弱反馈：轻抖 + 低频闷响 + 屏幕边缘脉冲。
   * 和普通受击的“红闪 + 重音 + 失控”区分开，不锁操作、不打断技能。
   */
  #playMechHitFeedback(source = '') {
    this.mechPulse = Math.max(this.mechPulse || 0, 0.6);
    this.#shakeCamera(0.14);
    let sfx = 'boss_control_hit';
    if (/雷|电/.test(source)) sfx = 'boss_thunder';
    else if (/血/.test(source)) sfx = 'boss_blood';
    else if (/火|熔岩|灼|圣阳/.test(source)) sfx = 'boss_fire';
    else if (/禁言|圣光/.test(source)) sfx = 'boss_magic';
    audio.play(sfx, { gap: 340, vol: 0.35 });
  }

  /**
   * 统一扣血入口。
   * @param {object} [opts.source] 伤害来源标签（如「🔥 喷火吐息」「⚡ 落雷」），
   *   用于阵亡界面与结算里的承伤统计；不传就记成“未知来源”。
   * @param {object} [opts.hp] 兼容旧调用：早期第三 / 四关默认只算击退、不真扣血，
   *   现已取消该无敌规则，所有关卡一律按 dmg 真扣血；传 true 仅保留语义，不影响结果。
   */
  #damagePlayer(id, amount, {
    awayFrom = null, knockback = true, source = null, hp = false,
    quiet = false, hitKind = null, exact = false, mech = false,
  } = {}) {
    const p = this.players.get(id);
    if (!p || !p.alive || p.teamUltPrepT > 0) return 0;
    if (p.invuln > 0) {
      // 术士格挡：0.4s 窗口内吃到的真实攻击算格挡成功（DOT/机制 tick 不算）。
      if (p.guardT > 0 && !p.guardSuccess && !quiet && !mech) {
        p.guardSuccess = true;
        this.#onHeroGuardSuccess(p);
      }
      return 0;
    }
    // 受击打断救援读条：读条期间挨打就前功尽弃
    if (!quiet && id === this.myId) this.rescueHold = null;
    // 多人分摊（2026-12-13）：8m 内每多一名存活玩家，这一下每人少挨 18%，
    // 最低 55%。只对船上结算生效（下车本来就不掉血），单人局完全不受影响。
    if (!quiet && !mech && amount > 0 && !p.onFoot && p.boat) {
      let near = 1;
      for (const q of this.players.values()) {
        if (q.id === p.id || !q.alive || q.onFoot || !q.boat) continue;
        const dx = q.boat.pos.x - p.boat.pos.x;
        const dz = q.boat.pos.z - p.boat.pos.z;
        if (dx * dx + dz * dz <= 64) near++;
      }
      if (near > 1) amount *= Math.max(0.55, 1 - 0.18 * (near - 1));
    }
    // 机制伤害的专属反馈：轻抖 + 低频闷响 + 边缘脉冲，不锁操作、不打断技能。
    // quiet 的机制 tick 也能收到这一层，和普通受击的“红闪 + 重音”区分开。
    if (mech && id === this.myId) this.#playMechHitFeedback(source);
    // 分级顿帧：普通命中不停；重击 0.08s；冲锋撞人 / 击倒 0.14s。
    // 只压世界 dt（Game.#frame 读 hitStop），输入与 UI 不受影响。
    if (!quiet && id === this.myId) {
      const heavy = hitKind === 'charge' || hitKind === 'knockdown'
        || /冲锋|撞|击倒|碾压/.test(source || '');
      const stop = heavy ? 0.14 : (amount >= 18 ? 0.08 : 0);
      if (stop > 0) this.hitStop = Math.max(this.hitStop, stop);
    }
    // 艇毁下车后的角色战：血条不扣、不会死亡，但保留完整受击演出
    // （骨骼受击动作 / 轻微击退 / 屏幕红闪 / 抖屏 / 受击音）。
    // 返回 0 是给调用方的伤害口径：BOSS 吸血、承伤统计、减速等仍按「未造成伤害」处理。
    if (p.onFoot) {
      // 药师护盾优先挡受击：盾吸收这一下时不播受击骨骼、不打断大招的 4 秒无伤条件。
      if (!quiet && amount > 0 && p.shield > 0) {
        const rest = this.#absorbShield(p, amount);
        if (rest <= 0) {
          if (id === this.myId) audio.play('shield_break', { gap: 200 });
          return 0;
        }
        amount = rest;
      }
      // 究极大招「4s 未受击」条件：下车不掉血，但受击演出照样算打断。
      p.ultNoHitT = 0;
      if (!quiet) this.#playFootHitReaction(p, { awayFrom, knockback, amount });
      return 0;
    }
    if (p.boat.shieldTimer > 0) {
      if (id === this.myId) audio.play('shield_break');
      return 0;
    }
    // exact：这一下是房主算完的最终伤害（bossHit 下发），减免/反伤都已经结过，
    // 客机再乘一遍 hexTakenMul 就等于"海克斯减伤叠两次"。
    const remoteSide = !this.isHost && !this.solo;
    // 海草半隐身：藏进草丛承伤 -12%（和断锁定一起构成"躲草"的收益）
    const hideMul = this.#inKelp(p.boat) ? 0.88 : 1;
    let dmg = exact ? Math.max(0, amount) : Math.max(0, amount) * this.#hexTakenMul(id) * hideMul;
    // 雷狱磁场的「感电」：雷系伤害 +30%（房主已结算的 exact 值不再二次放大）
    if (!exact && dmg > 0 && (p.shockT || 0) > 0
      && (hitKind === 'shock' || /雷|电/.test(source || ''))) {
      dmg *= 1.3;
    }
    const hb = this.hexBuffs.get(id);
    // 战备口粮（已改）：被核心机制伤害 -30%
    if (mech && dmg > 0 && !exact && hb?.mechTakenMul) dmg *= hb.mechTakenMul;
    // 药师护盾（若在船上）：优先吸收最终伤害，盾没破就不继续扣船体/血量。
    if (!exact && dmg > 0 && p.shield > 0) {
      dmg = this.#absorbShield(p, dmg);
      if (dmg <= 0) return 0;
    }
    // 铁壁·反伤（已改）：每累计受到 5 次伤害，对 BOSS 打一发 150 固定伤害
    if (dmg > 0 && !exact && this.hexMods.reflectEvery > 0 && hb
      && this.boss && !this.boss.dead) {
      hb.reflectHits = (hb.reflectHits || 0) + 1;
      if (hb.reflectHits >= this.hexMods.reflectEvery) {
        hb.reflectHits -= this.hexMods.reflectEvery;
        this.#dealBossDamage(this.hexMods.reflectFlat || 150,
          { pos: { x: p.boat.pos.x, z: p.boat.pos.z } });
        if (id === this.myId) this.fx.play('fxArcBolt', p.boat.pos.x, 1.5, p.boat.pos.z, 0.5);
      }
    }
    // 雷击导引（已改）：被核心机制伤害时，向 BOSS 回放一道电弧
    if (mech && dmg > 0 && !exact && hb?.shockFeedback && this.boss && !this.boss.dead) {
      this.#dealBossDamage(hb.shockFeedback, { pos: { x: p.boat.pos.x, z: p.boat.pos.z } });
      if (id === this.myId) this.fx.play('fxArcBolt', p.boat.pos.x, 1.5, p.boat.pos.z, 0.6);
    }
    // 血怒（已改）：每受到一次伤害，伤害 +8%，最多 5 层。
    // 只给本机叠：远端玩家的受击由房主模拟，本机收不到 #damagePlayer，
    // 改由 #applyPartySnapshot 的血量下降来补（否则客机永远 0 层）。
    if (dmg > 0 && !exact && hb?.rageStackPct && id === this.myId) {
      hb.rageStack = Math.min(hb.rageMax || 5, (hb.rageStack || 0) + 1);
    }
    const src = source || '未知来源';
    // 船体耐久：有角色骨骼时才启用，先掉船体、掉完下车；没有模型时维持原 hp 口径。
    const rig = this.charRigs.get(id);
    if (!p.onFoot && rig?.loaded) {
      p.vehicleHp = Math.max(0, (p.vehicleHp ?? VEHICLE_HP) - dmg);
      if (p.vehicleHp <= 0) this.#enterFootMode(p);
    } else if (p.onFoot && rig?.loaded && !quiet) {
      rig.play('hit', { once: true });
    }
    p.hp -= dmg;
    // 承伤统计：本关累计 + 按来源分类 + 最后一次挨的打（死亡时另存一份）
    p.taken += dmg;
    p.takenBy.set(src, (p.takenBy.get(src) || 0) + dmg);
    p.lastHit = { source: src, dmg, hp: Math.max(0, p.hp) };
    if (p.hp <= 0) {
      p.deathHit = p.lastHit;
      if (p.onFoot) this.charRigs.get(id)?.play('death', { once: true, hold: true });
    }
    // quiet = 缩圈外那种每 tick 持续掉血：只结算数值，**不给任何受击演出**。
    // 旧实现每 tick 都刷 stunTimer 1s + 闪红 + 抖动 + 受击音，玩家等于被锁在圈外开不回来。
    if (!quiet) {
      const kind = hitKind || hitKindFromSource(src);
      const bx = p.boat.pos.x, bz = p.boat.pos.z;
      switch (kind) {
        case 'shock':
          // 落雷/静电场：复用异世界那三颗头顶金星 + 2 秒失控，但船不消失
          p.boat.applyFx('shock', 2);
          if (id === this.myId) this.fx.play('fxArcBolt', bx, 1.5, bz, 0.55);
          // 雷击导引：把这一下反打回去
          if (this.hexBuffs.get(id)?.shockFeedback && this.boss && !this.boss.dead) {
            this.#dealBossDamage(this.hexBuffs.get(id).shockFeedback,
              { pos: { x: bx, z: bz } });
          }
          break;
        case 'spin':
          // 尾扫/翼击：道具赛深海炸弹同款原地打转（1.2 秒后自己恢复）
          p.boat.applyFx('spin', 1.2);
          break;
        case 'burn':
          // 喷火/熔岩/陨石：全身红热 + 贴身小火苗，不锁操作
          p.boat.applyFx('burn', 1.2);
          this.fx.play('fxFireBurst', bx, 1.1, bz, 0.55);
          break;
        case 'frost':
          // 霜雪/冰封：船体结霜发白 + 冰晶下坠（slow 由技能链路自己挂）
          p.boat.applyFx('frost', 2);
          this.fx.play('fxMagic1Water', bx, 1.5, bz, 0.5);
          break;
        // 冲锋/瞬影斩/近身反制：2026-11-22 移除掀翻 360° ——
        // 那个动作是 Boat.applyFx('capsize')，rotation.z 逐帧累加 ±π，看起来像整船翻一圈，
        // 观感怪且失控太久。现在直接落到 default，只做原来的击退 + 顿挫。
        case 'vortex': {
          // 追踪漩涡/深渊吸取：只减速 + 向心拖拽，**不再 spin/眩晕**。
          // 之前 spin 期间 controllable=false，玩家完全逃不出来；现在油门方向键照常可用。
          p.boat.slowTimer = Math.max(p.boat.slowTimer || 0, 2.5);
          if (this.hexMods.vortexSlow > 0) {
            p.boat.slowTimer = Math.max(p.boat.slowTimer, this.hexMods.vortexSlow);
          }
          p.pullT = 1.5;
          p.pullFrom = awayFrom ? { x: awayFrom.x, z: awayFrom.z }
            : { x: this.boss?.pos.x ?? 0, z: this.boss?.pos.z ?? 0 };
          this.fx.play('fxBigVortex', bx, 0.5, bz, 0.6);
          break;
        }
        case 'bubble':
          // 裂海泉涌/巨鲸鲨泡泡：道具赛同款泡泡托起 3 秒，落回后可动
          p.boat.applyFx('bubbleLift', 3);
          this.fx.play('fxWaterImpact', bx, 0.8, bz, 0.9);
          break;
        case 'launched':
          // 跳劈/裂地雷锤：直接砸飞到天上 1.4 秒再落下（复用瀑布升空状态机）
          p.boat.applyFx('geyserLift', 1.4);
          this.fx.play('fxBoltStorm', bx, 1.2, bz, 1.0);
          if (id === this.myId) this.#shakeCamera(0.9);
          break;
        case 'grab':
          // 暗影缠触/小怪近战：章鱼同款缠住，转向锁死
          p.boat.applyFx('octoGrab', 1.5);
          this.fx.play('fxMagicDark', bx, 1.2, bz, 0.6);
          break;
        case 'zoneFire':
        case 'zonePoison':
        case 'zoneSpike': {
          // 铁钉圈/毒雾/尖刺：脚下持续色环只做警示，不控操作
          const fx = hitKind === 'zoneFire' ? 'fxThunderRing'
            : hitKind === 'zonePoison' ? 'fxCosmicMist' : 'fxUpdraft';
          this.fx?.playAttached?.(`zoneRing:${id}`, fx, () => ({
            x: p.boat.pos.x, y: 0.45, z: p.boat.pos.z,
          }), { life: 2.2, loop: true, scale: 0.5 });
          break;
        }
        default:
          // 原来只写 stunTimer：船确实失控，但画面上没有任何"被打晕"的标志，
          // 第五关的冲锋/圣剑全部落到这里，玩家就以为命中没反馈。
          // 复用落雷的金星（shock），但时长仍用 BOSS_HIT_STUN，不拉长失控。
          p.boat.applyFx('shock', BOSS_HIT_STUN);
          break;
      }
    }
    // 冰封的（精英前缀）：每次挨打附带 2 秒减速。
    // 这是"环境惩罚"，不属于受击演出 —— 即使在圈外 quiet 模式下也照常生效，
    // 只是不再叠加闪红/晕眩，玩家仍能靠方向键加速回圈。
    if (this.hexPrefix?.id === 'frost') {
      p.boat.slowTimer = Math.max(p.boat.slowTimer || 0, 2);
    }
    if (knockback && awayFrom) {
      const dx = p.boat.pos.x - awayFrom.x;
      const dz = p.boat.pos.z - awayFrom.z;
      const len = Math.hypot(dx, dz) || 1;
      // 击退加强到 1.5 倍：被命中时船会被明显推出原点，不再是“原地掉个血”
      p.boat.vel.x += (dx / len) * BOSS_HIT_KNOCKBACK * 1.5;
      p.boat.vel.y += (dz / len) * BOSS_HIT_KNOCKBACK * 1.5;
    }
    if (!quiet) {
      // 蓝白 hit 光圈已移除：本机/队友受击只保留抖屏、红闪、音效和飘字，
      // 不再在船身上留一个 2~3 秒的白蓝色圆筒。红火圈属于 BOSS 火系技能，照常保留。
      if (id === this.myId) {
        // 本机受击：更重的命中音效 + 船身抖动 + 屏幕边缘红闪
        p.boat.hitShake = Math.max(p.boat.hitShake || 0, HIT_SHAKE_TIME);
        this.hurtFlash = Math.max(this.hurtFlash, 0.55);
      }
      // 挨打的声音只给本地玩家：队友掉血不该在这里响
      if (id === this.myId) audio.play('player_hit', { gap: 180 });
    }
    // 逆流屏障（已改）：本局第一次生命归零时满血复活 + 2 秒无敌
    if (p.hp <= 0 && this.variant === 'hex' && hb?.lastStand > 0 && !hb.lastStandUsed && !remoteSide) {
      hb.lastStandUsed = true;
      p.hp = Math.max(1, Math.round((p.maxHp || PLAYER_MAX_HP) * (hb.lastStand || 1)));
      p.invuln = Math.max(p.invuln || 0, 2.0);
      p.lastHit = null;
      p.deathHit = null;
      this.fx.play('ring', p.boat.pos.x, 1.6, p.boat.pos.z, 2.4);
      if (id === this.myId) this.opts.onToast?.('🌀 逆流屏障生效：免死并回满生命（2 秒无敌）');
      return dmg;
    }
    // P4 时间锚：本应沉船时自动消耗 1 次，原地免死并回半血（每 10 层 +1）
    if (p.hp <= 0 && this.variant === 'hex' && !p.ai && this.timeAnchors > 0 && !remoteSide) {
      this.timeAnchors -= 1;
      p.hp = Math.max(1, (p.maxHp || PLAYER_MAX_HP) * 0.5);
      p.invuln = Math.max(p.invuln || 0, 2);
      p.lastHit = null;
      p.deathHit = null;
      this.fx.play('ring', p.boat.pos.x, 1.6, p.boat.pos.z, 3.0);
      // 时间·回溯：把 BOSS 血条回退到 10 秒前的快照
      if (this.hexMods.rewind && this.rewindSnap && this.boss && !this.boss.dead) {
        this.boss.hp = Math.max(this.boss.hp, this.rewindSnap.hp);
        this.fx.play('fxMagic2Holy', this.boss.pos.x, 2.4, this.boss.pos.z, 1.2);
      }
      if (id === this.myId) {
        this.opts.onToast?.(`⚓ 时间锚生效：免死并回复 50% 生命（剩 ${this.timeAnchors} 次）`);
      }
      return dmg;
    }
    // 客机：生死与复活次数由房主快照裁决（#applyPartySnapshot）。
    // 本地只把血打到 0、把演出做完；以前这里也走 #killPlayer，
    // 于是「客机自己出局还能开船 / 房主那边 AI 已出局但客机血条满格」。
    if (p.hp <= 0 && !remoteSide) this.#killPlayer(p);
    return dmg;
  }

  #killPlayer(p) {
    p.hp = 0;
    p.alive = false;
    // 爆破·殉爆（已改）：沉船瞬间对 BOSS 造成其最大生命 1.5%
    const detonateDmg = Math.round((this.boss?.maxHp || 0) * (this.hexMods.detonatePct || 0));
    if (detonateDmg > 0 && this.boss && !this.boss.dead) {
      this.#dealBossDamage(detonateDmg, {
        pos: { x: p.boat.pos.x, z: p.boat.pos.z },
      });
      this.fx.play('explosion', p.boat.pos.x, 1.6, p.boat.pos.z, 1.4);
    }
    this.fx.play('explosion', p.boat.pos.x, 1.4, p.boat.pos.z, 2.2);
    p.boat.applyFx('sink', 2.4);
    // 海克斯前 4 层：每人第一次沉船免费原地复活（不扣次数），作为新手缓冲
    if (this.variant === 'hex' && this.stage <= 4 && !p.freeReviveUsed) {
      p.freeReviveUsed = true;
      this.#respawnPlayer(p, { consumeRevive: false, hpRatio: 0.3 });
      if (p.id === this.myId) {
        this.opts.onToast?.('🆓 新手保护：第一次沉船免费复活（回 30% 血）');
      }
      return;
    }
    if (p.revives > 0) {
      // 先给一段“可被队友救起”的窗口；没人来才消耗复活次数自动复活
      p.respawn = PLAYER_RESCUE_WINDOW;
      p.rescueT = PLAYER_RESCUE_WINDOW;
      this.#spawnRescueMarker(p);
      if (p.id === this.myId) {
        this.opts.onToast?.(`💥 船沉了！队友 ${PLAYER_RESCUE_WINDOW} 秒内靠近可救起，否则自动复活（剩 1 次）`);
      }
    } else {
      p.respawn = 0;
      if (p.id === this.myId) this.opts.onToast?.('💀 复活次数用尽，等待队友通关…');
    }
    this.#checkDefeat();
    // 沉船要告诉队友：他们那边才能画出“救生圈”并开过来救援。
    // AI 也要发：客机的 AI 血条/出局标记全靠这条 + party 快照，
    // 以前只发真人，客机就永远看不到 AI 沉船。
    if (this.isHost || this.solo) {
      this.net?.send({
        t: 'bossDown', id: p.id, x: p.boat.pos.x, z: p.boat.pos.z,
        // 阵亡面板的三块内容（最后一击 / 本关承伤 / 承伤来源表）只有房主算得出来，
        // 客机的死亡演出必须带着一起下发，否则客机只看到「未知来源 · 0 伤害」。
        src: p.deathHit?.source || '未知来源',
        dmg: Math.round(p.deathHit?.dmg || 0),
        tk: Math.round(p.taken || 0),
        tb: [...p.takenBy.entries()]
          .sort((a, c) => c[1] - a[1]).slice(0, 4)
          .map(([s, v]) => [s, Math.round(v)]),
      });
    }
  }

  /**
   * 复活一名玩家。
   *
   * @param {object} [opts]
   * @param {boolean} [opts.consumeRevive=true] 是否扣一次复活机会。
   *   救援信标（beacon）传 false —— 它卖的就是"不用花次数也能把人捞回来"。
   * @param {number} [opts.hpRatio=1] 复活后的血量比例（信标 0.45）。
   */
  #respawnPlayer(p, { consumeRevive = true, hpRatio = 1 } = {}) {
    if (consumeRevive) p.revives -= 1;
    p.alive = true;
    p.hp = Math.max(1, Math.round(PLAYER_MAX_HP * (hpRatio || 1)));
    p.invuln = PLAYER_INVULN_TIME;
    p.rescueT = null;
    p.respawn = 0;
    p.pullT = 0;
    p.pullFrom = null;
    // 复活后清掉“最后一击/死亡来源”，否则阵亡面板会一直挂着上一轮的死因
    p.lastHit = null;
    p.deathHit = null;
    this.#clearRescueMarker(p);
    p.boat.applyFx('shield', PLAYER_INVULN_TIME);
    // 复活点只由"拥有这条船的一端"决定：客机替远端玩家 resetTo 会和
    // 房主的快照回放打架，远端船就会在复活瞬间瞬移一下。
    if (this.#ownsBoat(p)) {
      // 场地边缘的安全点：背对 BOSS
      // 第一阶段只能在通道里活动，复活点也必须落在通道后沿——
      // 否则刚复活就会被 constrainBoat 从场边硬拽回来（像瞬移）。
      if (this.boss && this.lane && !this.freeMove) {
        const { fx, fz } = this.lane;
        const r = BOSS_LANE.far - 2;
        p.boat.resetTo(
          this.boss.pos.x + fx * r,
          this.boss.pos.z + fz * r,
          Math.atan2(-fx, -fz),
        );
      } else {
        const angle = this.boss
          ? Math.atan2(p.boat.pos.z - this.boss.pos.z, p.boat.pos.x - this.boss.pos.x)
          : Math.PI / 2;
        const r = this.arena.radius - 18;
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        p.boat.resetTo(x, z, Math.atan2(-x, -z));
        this.fx.play('ring', x, 1.2, z);
      }
    }
    this.#exitFootMode(p);
    if (p.id === this.myId) audio.play('respawn');
  }

  /** 位姿权威归属：房主管自己 + 代管的 AI，客机只管自己的船 */
  #ownsBoat(p) {
    return this.solo || p.id === this.myId || (this.isHost && !!p.ai);
  }

  /** R 键：在复活倒计时里立刻复活（消耗一次复活机会） */
  respawnLocal() {
    const me = this.players.get(this.myId);
    if (!me || me.alive || me.revives <= 0 || this.phase !== 'fight') return false;
    // 客机：复活次数与生死由房主裁决，本地直接复活会被下一次 party 快照打回去
    // （表现就是"按 R 起了半秒又被按回水里"）。这里只发请求。
    if (!this.isHost && !this.solo) {
      this.net?.send({ t: 'bossRespawn', id: this.myId });
      return true;
    }
    me.respawn = 0;
    this.#respawnPlayer(me);
    return true;
  }

  #checkDefeat() {
    if (this.phase !== 'fight') return;
    // 全员阵亡必须看“场上所有人”，AI 陪练也要算：
    // 只要还有任何一艘船活着、或还有复活次数/复活倒计时，就不能判负。
    const members = [...this.players.values()];
    const eliminated = members.length > 0
      && members.every((p) => !p.alive && p.revives <= 0 && p.respawn <= 0);
    if (eliminated) {
      this.phase = 'defeat';
      const data = this.#resultData(false);
      this.opts.onDefeat?.(data);
      if (this.isHost) {
        this.net?.send({
          t: 'bossEnd', victory: false,
          damage: data.damage, taken: data.taken, takenBy: data.takenBy,
          elapsed: data.elapsed,
        });
      }
    }
  }

  // ---------- 技能命中判定 ----------

  /**
   * 网络延迟补偿用的判定点。
   * 主机判定客机玩家时，手里是 30Hz 快照里"过去"的位置，船速 20m/s 时能差 2~4 米，
   * 于是出现"我明明躲开了还是掉血"。这里按航向和速度把客机的位置往前外推半个 RTT，
   * 用外推后的点做判定。本机自己的船和单机模式不外推（本来就是实时的）。
   * 外推上限 0.15 秒：再大就会反过来变成"看着没打中却掉血"。
   */
  #hitProbe(boat, id) {
    const player = this.players.get(id);
    if (player?.onFoot) return player.footPos || boat.pos;
    const lag = (this.solo || !this.net || id === this.myId)
      ? 0
      : Math.min(0.15, (Number(this.net.rtt) || 0) / 2000);
    const speed = Number(boat?.speed) || 0;
    if (lag <= 0.001 || speed < 0.5) return { x: boat.pos.x, z: boat.pos.z };
    const h = Number(boat.heading) || 0;
    return {
      x: boat.pos.x + Math.sin(h) * speed * lag,
      z: boat.pos.z + Math.cos(h) * speed * lag,
    };
  }

  /**
   * 单个玩家是否落在技能的命中几何里（不含掩体遮挡）。
   * 抽出来是因为"持续判定"要在一秒内反复调它。
   */
  #skillHits(skill, info, boat, id) {
    // 判定必须带上船体半径：以前只判船心，火焰扫到船头/船尾时船心还在外面，
    // 就会看到"明明烧到了却不掉血"。这里统一扩到船体支撑半径。
    const hull = bossHitRadius(this.players.get(id), 0.12);
    const probe = this.#hitProbe(boat, id);
    if (skill.kind === 'cone') {
      // 喷吐从嘴部喷出（BossMode 的特效原点也是 radius*0.78），判定原点必须一致，
      // 否则远端会少判一段、近端角度会收窄。
      const mouth = (this.boss?.def?.radius || 5) * 0.78;
      const ox = info.x + Math.sin(info.heading) * mouth;
      const oz = info.z + Math.cos(info.heading) * mouth;
      const dx = probe.x - ox;
      const dz = probe.z - oz;
      const dist = Math.hypot(dx, dz);
      const facing = Math.atan2(dx, dz);
      let diff = facing - info.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const half = THREE.MathUtils.degToRad(skill.angle || 55) / 2;
      // 船体越近，角宽容差越大（船体宽度总是占一定角度）
      const slack = Math.min(0.34, Math.atan2(hull, Math.max(4, dist)));
      return dist <= (skill.range || 24) + hull && Math.abs(diff) <= half + slack;
    }
    const dx = probe.x - info.x;
    const dz = probe.z - info.z;
    const dist = Math.hypot(dx, dz);
    if (skill.kind === 'blink') {
      // 瞬移后的近战横扫：判定原点就是 BOSS 落点（身体中心），
      // 扇形沿落点朝向，半径覆盖到刀锋末端。
      const facing = Math.atan2(dx, dz);
      let diff = facing - info.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const half = THREE.MathUtils.degToRad(skill.angle || 130) / 2;
      const slack = Math.min(0.4, Math.atan2(hull, Math.max(3, dist)));
      return dist <= (skill.radius || 10) + hull && Math.abs(diff) <= half + slack;
    }
    if (skill.kind === 'ring') return Math.abs(dist - skill.radius) <= 3.4 + hull;
    if (skill.kind === 'path') {
      const fx = Math.sin(info.heading);
      const fz = Math.cos(info.heading);
      const along = dx * fx + dz * fz;
      const lateral = Math.abs(dx * fz - dz * fx);
      return along > -4 && along < 42 + hull
        && lateral <= (skill.width || 8) / 2 + hull;
    }
    return dist <= (skill.radius || 10) + hull;
  }

  /** 腾空时免疫贴地技能（弹射器阵专属玩法钩子） */
  #airDodges(player, kind) {
    return !player.onFoot && !!player.boat?.airborne && AIR_DODGE_KINDS.has(kind);
  }

  /** 全部海草判定区：阵型海草堆 + 主题布景海草（sea_kelp.glb 替换后别再丢隐身） */
  #allKelpZones() {
    return [...(this.arena?.kelpZones || []), ...(this.arena?.decorKelpZones || [])];
  }

  /** 船是否躲在海草里（海草镇 / 主题海草都断 BOSS 单体锁定） */
  #inKelp(boat) {
    if (!boat?.pos) return false;
    for (const z of this.#allKelpZones()) {
      if (Math.hypot(boat.pos.x - z.x, boat.pos.z - z.z) <= z.r) return true;
    }
    return false;
  }

  /** 海草半隐身：优先锁定没躲进草丛的船；所有人都躲起来才退回全体 */
  #stealthTargets() {
    const all = [];
    const shown = [];
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      all.push(p);
      if (!this.#inKelp(p.boat)) shown.push(p);
    }
    return shown.length ? shown : all;
  }

  /**
   * 一次命中结算。持续技能每 0.15 秒调一次，hitCd 记每个玩家的内部冷却，
   * 避免一秒内被同一招扣六次血。地面技能（落雷/俯冲/大招）只调一次。
   */
  #applySkillTick(skill, info, dmgScale, hitCd) {
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || (p.invuln > 0 && !(p.guardT > 0 && !p.guardSuccess))) continue;
      // 下车角色跃起：只有裂地雷锤 / 双拳砸海 / 裂隙喷发（skill.jumpSafe）能靠起跳躲，
      // 喷火、剑斩、冲锋、暗影区等一律照常命中（2026-12-12 用户口径）。
      if (p.onFoot && p.footY > FOOT_GROUND_Y + 0.55 && skill.jumpSafe) continue;
      // 弹射器腾空：震地/水墙/棋盘/裂谷打不到空中的船（激光与追踪弹照常命中）
      if (this.#airDodges(p, skill.kind)) continue;
      // 海草镇：躲进海草能断掉吸取 / 瞬影 / 影刺这类单体锁定
      if ((skill.kind === 'pull' || skill.kind === 'blink' || skill.kind === 'zone')
        && this.#inKelp(p.boat)) continue;
      if (hitCd && (hitCd.get(p.id) || 0) > 0) continue;
      if (!this.#skillHits(skill, info, p.boat, p.id)) continue;
      // 浮岩掩体：扇形吐息和直线冲锋会被岩石挡住，绕掩体是正经的走位解法
      const probe = this.#comboPos(p);
      if ((skill.kind === 'cone' || skill.kind === 'path')
        && this.arena?.blocksLine?.(info.x, info.z, probe.x, probe.z, 0.6)) {
        continue;
      }
      // 按招式给受击姿态分类：横扫打转、跳劈抛飞、吸取拖拽、冲锋掀翻、
      // 火焰红热、霜雪结霜。落雷/泉涌走各自独立链路。
      // skill.hitKind 优先：第五关的技能名不含"跳劈/暗影"这些关键词，
      // 靠文案反推会全部落进无反馈的 default，必须按技能数据显式指定。
      const hitKind = skill.hitKind || (skill.kind === 'ring' ? 'spin'
        : skill.kind === 'slam' ? 'launched'
          : skill.kind === 'pull' ? 'vortex'
            : (skill.visual === 'fire' ? 'burn' : (skill.slowSpeed ? 'frost' : null)));
      const counter = this.storm?.final === 'impact' && info.lastCharge
        && p.guardT > 0 && p.invuln > 0 && !p.guardSuccess;
      const dealt = this.#damagePlayer(p.id, skill.damage * this.boss.damageScale * dmgScale, {
        awayFrom: { x: info.x, z: info.z },
        source: skillSource(skill),
        hitKind,
      });
      if (counter && p.guardSuccess) {
        this.storm.final = 'counter';
        this.#rewardParty('objective');
        if (this.boss.beginStagger(5)) this.#onBossStagger();
        break;
      }
      if (hitCd && (dealt > 0 || p.onFoot)) hitCd.set(p.id, SKILL_HIT_CD);
      if (dealt <= 0) continue;
      // 霜雪吐息：命中挂减速 debuff（和喷火的区分点）
      if (skill.slowSpeed) this.#applySlow(p, skill.slowSpeed, skill.slowTime, skill.slowLabel || '❄ 被霜雪冻住');
      // 焚风灼膛：命中即缴械。前面 dealt<=0 已经 continue，
      // 所以护盾 / 复活无敌挡下来的命中不会挂锁。
      if (skill.lockWeapon) this.#lockWeapon(p, skill.lockWeapon);
      hits.push({
        id: p.id, dmg: dealt,
        src: skillSource(skill),
        ...(hitKind ? { kind: hitKind } : {}),
        ...(skill.slowSpeed ? { slow: skill.slowTime, slowSpeed: skill.slowSpeed } : {}),
        ...(skill.lockWeapon ? { lock: skill.lockWeapon } : {}),
      });
      // 命中点爆在"船身上"，玩家才知道这一招真的打到自己了
      this.#spawnBurst(
        p.boat.pos.x, 1.8, p.boat.pos.z,
        SKILL_HIT_COLOR[skill.visual] || 0xff8a5a, 0.95,
      );
    }
    if (hits.length && this.isHost) this.net?.send({ t: 'bossHit', hits });
    return hits;
  }

  /**
   * 技能落地。喷吐/横扫/冲锋改成**持续判定窗口**：
   * 喷射粒子持续 0.95 秒，判定也持续 0.95 秒、每 0.15 秒扫一次。
   * 以前是"预警结束那一瞬间只判一次"，火焰扫到船身上时判定早就结束了，
   * 所以玩家会看到"明明烧到了却不掉血"。
   */
  #resolveSkill(skill, info) {
    // 联动「狂潮」：BOSS 出招后留 2 秒硬直，给绕背窗口
    if (this.hexMods.castRecovery > 0 && this.boss) {
      this.bossStatus.root = Math.max(this.bossStatus.root || 0, this.hexMods.castRecovery);
    }
    // 章鱼生效期间：扇形/冲锋的方向随机偏 ±120°，BOSS 会对着空气喷
    if (this.bossStatus.confuseCast > 0 && (skill.kind === 'cone' || skill.kind === 'path'
      || skill.kind === 'flamesweep')) {
      info = {
        ...info,
        heading: info.heading + (Math.random() - 0.5) * (Math.PI * 4 / 3),
      };
    }
    if (skill.kind === 'buff') {
      this.boss.rageMult = Math.min(1.35, (this.boss.rageMult || 1) * (skill.moveScale || 1.2));
      this.boss.animScale = Math.min(1.5, (this.boss.animScale || 1) * (skill.attackScale || 1.2));
      this.opts.onToast?.('👹 BOSS 进入狂怒！');
      return;
    }
    // 客机同步：吸取漩涡 / 水柱扩散浪 / 瞬移残影 / 全屏血幕 这些演出
    // 没有“预警红圈”以外的表现，必须让客机在本地也放一遍。
    // 圣痕需要带上被点名的玩家 id，否则客机只能随机猜一组人。
    if (skill.kind === 'brand' && this.isHost) {
      info.brandIds = this.#pickBrandTargets(skill);
    }
    if (this.isHost) {
      // 所有技能都广播命中演出：以前只发 pull/screen/blink/geyser，
      // 客机看喷火/冲锋时只有一圈红预警、没有火焰和冲锋粒子，完全不知道技能已经放了
      this.net?.send({
        t: 'bossSkill', skill: skill.id, x: info.x, z: info.z,
        h: info.heading, ox: info.ox, oz: info.oz, ids: info.brandIds,
      });
    }
    if (skill.kind === 'pull') {
      this.#beginPull(skill, info, this.isHost);
    } else if (skill.kind === 'rift') {
      this.#resolveRift(skill, info);
    } else if (skill.kind === 'gate') {
      this.#beginSummonGate(skill, info);
    } else if (skill.kind === 'grid') {
      this.#beginGridThunder(skill, info);
    } else if (skill.kind === 'laser') {
      this.#beginLaserSweep(skill, info);
    } else if (skill.kind === 'screen') {
      this.#resolveScreenSkill(skill, info);
    } else if (skill.kind === 'blink') {
      this.#resolveBlinkSkill(skill, info);
    } else if (skill.kind === 'slam') {
      // 跳劈已经从 BOSS 的跃起位移里落到 info.x/info.z；
      // 三段伤害（中心 / 外圈 / 延迟余波）都在这里结算
      this.#resolveSlamSkill(skill, info, this.isHost);
    } else if (skill.kind === 'rain') {
      // 龙鳞骤雨：整片区域的落点由确定性螺旋生成，逐片延迟落地
      this.#resolveRainSkill(skill, info, this.isHost);
    } else if (skill.kind === 'geyser') {
      this.#resolveGeyserSkill(skill, info);
      if (this.isHost) this.#applySkillTick(skill, info, 1, null);
    } else if (skill.kind === 'wave') {
      // 熔岩海啸：火墙从 BOSS 脚下往正前方推，判定由 #updateLavaWave 逐帧扫
      this.#resolveLavaWave(skill, info);
      this.#playSkillVisual(skill, info, 'hit');
    } else if (skill.kind === 'divecombo') {
      // 双段俯冲：第一段立刻砸，第二段延迟 0.62s 在锁定点扩大一圈
      this.#resolveDiveCombo(skill, info, this.isHost);
    } else if (skill.kind === 'flamesweep') {
      // 龙息扫射：火舌左右横扫，判定/视觉都在 #updateFlameSweep 里逐帧推进
      this.#beginFlameSweep(skill, info, this.isHost);
    } else if (skill.kind === 'zone') {
      // 暗影缠触：落点圈持续 3.4 秒，每 0.6 秒缠一次（掉血 + 减速）
      this.#beginShadowZone(skill, info);
      this.#playSkillVisual(skill, info, 'hit');
    } else if (skill.kind === 'ambush') {
      // 圣步·残影：BOSS 已经在 Boss.js 里瞬移到船头前，这里按当前站位接一刀
      this.#resolveAmbushSkill(skill, info);
    } else if (skill.kind === 'grab') {
      // 升天圣裁：抓船升空 → 2.2 秒后俯冲砸下
      this.#beginGrab(skill, info, this.isHost);
    } else if (skill.kind === 'seal') {
      this.#resolveSeal(skill, info, this.isHost);
    } else if (skill.kind === 'orbs') {
      this.#beginOrbs(skill, info);
    } else if (skill.kind === 'clones') {
      this.#beginClones(skill, info, this.isHost);
    } else if (skill.kind === 'rings') {
      this.#beginSeraphRings(skill, info);
    } else if (skill.kind === 'brand') {
      this.#beginBrands(skill, info, this.isHost);
    } else if (skill.kind === 'cone' || skill.kind === 'path') {
      // 命中后 0.95 秒的持续判定窗口：判定和粒子流同步持续
      if (this.storm?.final === 'casting' && info.lastCharge) this.storm.final = 'impact';
      if (this.isHost) this.hazards.push({ skill, info, t: 0, next: 0, hitCd: new Map() });
      this.#playSkillVisual(skill, info, 'hit');
    } else {
      if (this.isHost) this.#applySkillTick(skill, info, 1, null);
      this.#playSkillVisual(skill, info, 'hit');
    }
    if (skill.id === 'phaseBlast') {
      // 大招落地的"重"：震屏 + 顿帧 + 爆点，和普通技能形成明显区分
      this.#shakeCamera(1.1);
      this.hitStop = Math.max(this.hitStop, 0.09);
      this.#spawnBurst(
        info.x, Math.max(2.5, (this.boss?.def.height || 6) * 0.5), info.z,
        0xff7a4a, 2.0,
      );
      // 崩海咆哮的实体层：ef_fire03 是"向上喷射的火柱"。
      // 尺寸踩过三次坑：1.7 一人高看不见、4.2 黄昏底色糊掉、8.0 才够。
      // 半径也踩过两次：18.6m 时第 2/3 关玩家贴身（BOSS 会追人），整圈火柱跑到视野外，
      // 所以收回到 BOSS 身周 10m —— 从远到近都能看见，代价是远处看只有"一团大火"。
      // 基准点做一次兜底：info 里的 x/z 只要有一个不是有限数，
      // 5 个火柱的坐标全会算成 NaN、被 Effekseer 塞到同一个默认点上
      // （第 2/3 关"只有一小团火"、第 1 关"一整面火墙"都是这个症状）
      const bp = this.boss?.pos;
      const cx = Number.isFinite(info?.x) ? info.x : (Number.isFinite(bp?.x) ? bp.x : 0);
      const cz = Number.isFinite(info?.z) ? info.z : (Number.isFinite(bp?.z) ? bp.z : 0);
      const blastR2 = 11;
      const TOWER = 5;
      for (let i = 0; i < TOWER; i++) {
        const a = (i / TOWER) * Math.PI * 2 + 0.3;
        const bx = cx + Math.cos(a) * blastR2;
        const bz = cz + Math.sin(a) * blastR2;
        // ① Effekseer 的 ef_fire03 火柱（有形态、有粒子翻腾）
        this.fx?.play('fxFireBand', bx, 5.0, bz, 9.5);
        // ② 三渲的实体火柱兜底：同一套 SkillFx.pillar 在泉涌水柱上验证过三关都稳定可见，
        //    不依赖 Effekseer 的实例坐标，第 2/3 关也一定看得见
        this.skillFx?.pillar('fire', { x: bx, z: bz, radius: 5.5, height: 15, duration: 1.6 });
      }
      this.opts.onToast?.('💥 崩海咆哮！');
    }
    // BOSS 的 AOE 会引爆落在范围内的陷阱：把水雷丢到自己脚下，引它放技能
    if (!this.isHost) return;
    const blastR = skill.kind === 'cone'
      ? (skill.range || 24) * 0.55
      : (skill.radius || skill.width || 10) + 4;
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const trap = this.traps[i];
      if (Math.hypot(trap.x - info.x, trap.z - info.z) <= blastR) {
        this.#removeTrap(trap, i);
        this.#triggerTrap(trap);
      }
    }
  }

  // ---------- 每关个性化玩法（第三十八轮） ----------

  /**
   * 第一关 · 裂隙喷发：红圈内钻出三根水柱（左 / 中 / 右）。
   * 落点是**确定性**的（只依赖 info.x/z/heading），客机在同一份 info 上算出的位置完全一致，
   * 不需要额外同步。
   */
  #riftSpots(skill, info) {
    const ox = Number.isFinite(info?.x) ? info.x : 0;
    const oz = Number.isFinite(info?.z) ? info.z : 0;
    const h = Number.isFinite(info?.heading) ? info.heading : 0;
    // heading 方向是 (sin h, cos h)，垂直方向是 (cos h, -sin h)
    const px = Math.cos(h);
    const pz = -Math.sin(h);
    const off = skill.spotOffset ?? 10;
    const lim = Math.max(0, (this.arena?.radius || 90) - 8);
    const clamp = (x, z) => {
      const d = Math.hypot(x, z);
      if (d <= lim || d < 0.001) return { x, z };
      return { x: (x / d) * lim, z: (z / d) * lim };
    };
    return [
      clamp(ox - px * off, oz - pz * off),
      clamp(ox, oz),
      clamp(ox + px * off, oz + pz * off),
    ];
  }

  #resolveRift(skill, info) {
    const spots = this.#riftSpots(skill, info);
    const r = skill.spotRadius || 5.2;
    for (const s of spots) {
      // 水下先炸一圈水环，再立水柱：和第一关的喷火在观感上完全分开
      this.fx?.play('fxMagic1Water', s.x, 0.5, s.z, 1.3);
      this.fx?.play('fxUpdraft', s.x, 0.8, s.z, 0.8);
      this.skillFx.pillar('water', {
        x: s.x, z: s.z, radius: r, height: 16, duration: 1.2,
      });
      // 只保留向外扩散的水花，不要水柱外圈那层光环（用户要求）
      this.skillFx.ringBurst('water', {
        x: s.x, z: s.z, radius: r + 2, count: 22, up: 6, ring: false,
      });
    }
    this.#shakeCamera(0.35);
    if (!this.isHost) return;
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      if (this.#airDodges(p, 'rift')) continue;
      // 下车角色起跳可躲：裂隙喷发是贴地水柱，跳起来就压不到
      if (p.onFoot && p.footY > FOOT_GROUND_Y + 0.55) continue;
      const hull = bossHitRadius(p);
      const near = spots.find((s) => Math.hypot(p.boat.pos.x - s.x, p.boat.pos.z - s.z) <= r + hull);
      if (!near) continue;
      const dealt = this.#damagePlayer(p.id, skill.damage * (this.boss?.damageScale || 1), {
        awayFrom: near, source: skillSource(skill),
      });
      if (dealt <= 0) continue;
      if (skill.slowSpeed) {
        this.#applySlow(p, skill.slowSpeed, skill.slowTime, skill.slowLabel || '🌊 被水柱掀翻');
      }
      this.#spawnBurst(p.boat.pos.x, 1.8, p.boat.pos.z, SKILL_HIT_COLOR.water, 1.0);
      hits.push({
        id: p.id, dmg: dealt, src: skillSource(skill),
        slow: skill.slowTime, slowSpeed: skill.slowSpeed,
      });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  /**
   * 第二关 · 深渊召唤门：BOSS 两侧开火门，延迟 openDelay 秒后从门里钻怪。
   * 门的坐标只依赖 BOSS 位置 + 朝向，客机本地也能算出同一组坐标；
   * 真正刷怪只在主机执行，然后照旧走 bossSummon 广播。
   */
  #beginSummonGate(skill, info) {
    const b = this.boss;
    if (!b) return;
    const count = Math.max(1, skill.gateCount || 2);
    const spread = skill.gateSpread ?? 0.85;
    const R = skill.gateRadius || 32;
    const base = Number.isFinite(info?.heading) ? info.heading : b.heading;
    const lim = Math.max(0, (this.arena?.radius || 90) - 10);
    const entries = [];
    for (let i = 0; i < count; i++) {
      const a = base + (count === 1 ? 0 : ((i / (count - 1)) * 2 - 1) * spread);
      let x = b.pos.x + Math.sin(a) * R;
      let z = b.pos.z + Math.cos(a) * R;
      const d = Math.hypot(x, z);
      if (d > lim && d > 0.001) {
        x = (x / d) * lim;
        z = (z / d) * lim;
      }
      // 门面：程序化暖色旋涡 + 地面火焰法阵 + 一道向上收束的火柱。
      // 原来想用 P2_GateOfCalve，但它在部分显卡上贴图上传会抛 texImage2D 异常，
      // 直接把整帧渲染打断，所以改成自绘门面（观感更可控，也零风险）。
      this.#openGateVisual(x, z, skill);
      this.skillFx.pillar('fire', { x, z, radius: 5.2, height: 15, duration: 1.1 });
      // 只保留门和水花，不要门外那圈地面光环（用户要求）
      this.skillFx.ringBurst('fire', { x, z, radius: 10, count: 40, up: 6, ring: false });
      for (const g of (skill.spawns || [{ type: 'crab', count: 1 }, { type: 'jelly', count: 1 }])) {
        const n = Math.max(1, g.count || 1);
        for (let k = 0; k < n; k++) {
          const aa = a + (k - (n - 1) / 2) * 0.5;
          entries.push({
            type: g.type,
            x: x + Math.sin(aa) * 5,
            z: z + Math.cos(aa) * 5,
          });
        }
      }
    }
    this.#shakeCamera(0.3);
    this.gateQueue.push({ t: skill.openDelay ?? 1.1, entries });
    this.opts.onToast?.('🔥 深渊召唤门！先清门里钻出来的小怪');
  }

  /**
   * 深渊召唤门（2026-12-12 重做）：混元3D 石拱门实体 + 门洞内的 three.js 黑色漩涡。
   * 旧的火环 / 旋涡贴图面片 / 光幕已删除——它们和石拱门重叠、读成两套门。
   * 漩涡用 ShaderMaterial 画旋转红色漩涡：亮红中心核 + 深红旋臂 + 亮红光子环，
   * 无黑色核心/暗角（用户 2026-12-12 定稿）；尺寸照旧、不铺满，圆角矩形 alpha 蒙版
  <arg_value:6124c78e>   * 按实测门洞比例（3.55m × 6.7m）贴合、四周留缝隙，整组始终正对镜头。
   * 海克斯第 5 层起的 gate 技能走同一入口，自动共用本套门。
   */
  #openGateVisual(x, z, skill) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.renderOrder = 4;
    this.scene.add(group);

    // 门洞漩涡：实测门洞世界宽约 3.67 / 高约 6.93（模型 x[-0.17,0.14] z[0,0.60] × 缩放 11.6），
    // 留边取 3.55 × 6.7；蒙版圆角让它落在门框内，不溢到石头上。
    const vortexMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
      vertexShader: `
        varying vec2 vUv;
        void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uOpacity;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i+vec2(1.,0.)), f.x),
                     mix(hash(i+vec2(0.,1.)), hash(i+vec2(1.,1.)), f.x), f.y);
        }
        float fbm(vec2 p){
          float v = 0.0, a = 0.5;
          for(int i=0;i<5;i++){ v += a*noise(p); p *= 2.03; a *= 0.5; }
          return v;
        }
        float sdRoundBox(vec2 p, vec2 b, float r){
          vec2 d = abs(p) - b + r;
          return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
        }
        void main(){
          vec2 uv = vUv * 2.0 - 1.0;                    // [-1,1]²；plane 3.55×6.7 比门洞小一圈，四周天然留缝
          // 2026-12-12 用户定稿：漩涡要完整显示，左右两缘绝不能切。
          // 圆角矩形蒙版只削四个边角（避免红色溢到拱门石头），四边中点 mask=1。
          // 旧 roundedBox 半宽==plane 半宽→左右两缘 mask=0；径向椭圆又会吃掉左右 14%，均弃用。
          float dBox = sdRoundBox(uv, vec2(1.0), 0.32);
          float mask = 1.0 - smoothstep(0.0, 0.07, dBox);
          if(mask <= 0.001) discard;
          vec2 q = uv;                                  // 极坐标域
          float r = length(q);
          float a = atan(q.y, q.x);
          float spin = uTime * 0.42;
          float swirl = a + spin + r * 4.2 - uTime * 0.75 / (r + 0.28);
          float n1 = fbm(vec2(swirl * 0.9, r * 3.0 - uTime * 0.32));
          float n2 = fbm(vec2(swirl * 2.0 + 5.0, r * 6.0 + uTime * 0.22));
          float arms = smoothstep(0.30, 0.76, n1 * 0.72 + n2 * 0.28);
          // 2026-12-12 用户定稿：只去掉黑色（中心事件视界 + 四角暗角），就剩红色漩涡；
          // plane 尺寸照旧、不放大、不铺满门洞；蒙版只削四角，不裁漩涡左右主体。
          vec3 col = mix(vec3(0.24, 0.035, 0.08), vec3(0.80, 0.17, 0.12), arms);
          float hot = exp(-pow(r / 0.30, 2.0));                 // 中心亮红核（不是黑）
          col += vec3(0.45, 0.10, 0.08) * hot;
          float photon = exp(-pow((r - 0.205) / 0.035, 2.0));   // 亮红光子环
          col += vec3(0.95, 0.38, 0.22) * photon * 0.5;
          gl_FragColor = vec4(col, mask * uOpacity);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const vortex = new THREE.Mesh(new THREE.PlaneGeometry(3.55, 6.7), vortexMat);
    vortex.position.set(-0.16, 3.47, 0.3);
    vortex.renderOrder = 5;
    group.add(vortex);

    const visual = {
      group, vortex, vortexMat, arch: null, archMats: [],
      t: 0,
      // 原来只亮 2.3s，玩家回头看一眼门就没了；延长到约 3.5s，看清位置
      life: (skill.openDelay ?? 1.1) + 2.4,
    };
    this.gateVisuals.push(visual);
    // 2026-12-12 深渊召唤门：叠一具混元3D 石拱门实体，替代纯程序化火环的“空气门”。
    // 火焰/旋涡仍由代码叠加（不画进模型），拱门材质逐实例 clone 以便随门淡出。
    cloneProp('/models/props/abyss_arch.glb', 11, { by: 'max' }).then((obj) => {
      if (!group.parent) return; // 门已淡出清理
      obj.traverse((o) => {
        if (!o.isMesh) return;
        o.userData.sharedAsset = true; // 几何共享，清理时只回收 clone 出的材质
        const paint = (m) => {
          const c = m.clone();
          c.transparent = true;
          visual.archMats.push(c);
          return c;
        };
        o.material = Array.isArray(o.material) ? o.material.map(paint) : paint(o.material);
      });
      group.add(obj);
      visual.arch = obj;
    }).catch(() => {});
    // 门面本身是程序化暖色旋涡 + 圆环，这里只补一层上升气流；
    // fxFireBurst / fxFireRune 偶发贴图上传异常，不再使用。
    this.fx?.play('fxUpdraft', x, 0.4, z, 1.4);
  }

  #clearGateVisuals() {
    for (const v of this.gateVisuals) {
      this.scene.remove(v.group);
      v.group.traverse((o) => {
        if (!o.isMesh) return;
        if (!o.userData.sharedAsset) o.geometry.dispose(); // 石拱门几何与缓存共享，禁 dispose
        o.material.dispose();
      });
    }
    this.gateVisuals.length = 0;
  }

  #updateGateQueue(dt) {
    // 门面淡出（主机 / 客机都要跑，纯表现）
    for (let i = this.gateVisuals.length - 1; i >= 0; i--) {
      const v = this.gateVisuals[i];
      v.t += dt;
      const k = Math.min(1, v.t / Math.max(0.001, v.life));
      const fade = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      v.vortexMat.uniforms.uOpacity.value = Math.max(0, fade);
      v.vortexMat.uniforms.uTime.value += dt; // 吸积盘旋转
      for (const m of v.archMats || []) m.opacity = Math.max(0, fade);
      // 只让门自己“转”，整扇门始终正对镜头：以前绕 Y 轴整圈自转，
      // 转到侧面就成了一条线，玩家才会完全找不到门。
      const cam = this.camera;
      if (cam) {
        v.group.rotation.y = Math.atan2(
          cam.position.x - v.group.position.x,
          cam.position.z - v.group.position.z,
        );
      }
      if (k < 1) continue;
      this.scene.remove(v.group);
      v.group.traverse((o) => {
        if (!o.isMesh) return;
        if (!o.userData.sharedAsset) o.geometry.dispose(); // 石拱门几何共享
        o.material.dispose();
      });
      this.gateVisuals.splice(i, 1);
    }
    if (!this.gateQueue.length) return;
    for (let i = this.gateQueue.length - 1; i >= 0; i--) {
      const g = this.gateQueue[i];
      g.t -= dt;
      if (g.t > 0) continue;
      this.gateQueue.splice(i, 1);
      // 客机不自己刷怪：等主机的 bossSummon 广播
      if (!this.isHost) continue;
      for (const e of g.entries) if (e.id == null) e.id = this.#allocMinionNetId();
      this.#spawnMinions(g.entries);
      this.net?.send({ t: 'bossSummon', entries: g.entries });
    }
  }

  // ---------- 第三关 · 雷霆棋盘 ----------

  #gridCycle(skill) {
    return (skill.warnTime ?? 0.9) + (skill.activeTime ?? 0.45);
  }

  #gridDuration(skill) {
    return (skill.waves || 4) * this.#gridCycle(skill);
  }

  /** 棋盘贴图：一块棋盘格一组，两组对角交替点亮 */
  #makeGridBoard(skill, cols, rows, span) {
    const groupCells = skill.groupCells || Math.floor(cols / 2);
    // 熔火棋盘只是把同一套网格换成熔岩配色：亮格偏橙、格线偏暖白
    const fire = skill.theme === 'fire';
    const cellFill = fire ? 'rgba(255,150,70,0.9)' : 'rgba(168,236,255,0.9)';
    const cellLine = fire ? 'rgba(255,238,200,0.95)' : 'rgba(236,252,255,0.95)';
    const makeTex = (second) => {
      const cv = document.createElement('canvas');
      cv.width = 512;
      cv.height = 512;
      const g = cv.getContext('2d');
      const cw = 512 / cols;
      const ch = 512 / rows;
      for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
          const inA = (cx < groupCells && cy < groupCells)
            || (cx >= cols - groupCells && cy >= rows - groupCells);
          if (inA === second) continue;
          g.fillStyle = cellFill;
          g.fillRect(cx * cw + 1.5, cy * ch + 1.5, cw - 3, ch - 3);
        }
      }
      // 格线：两组共用同一张网格，谁亮都能看出“一格一格”
      g.strokeStyle = cellLine;
      g.lineWidth = 4;
      for (let i = 0; i <= cols; i++) {
        g.beginPath();
        g.moveTo(i * cw, 0);
        g.lineTo(i * cw, 512);
        g.stroke();
      }
      for (let i = 0; i <= rows; i++) {
        g.beginPath();
        g.moveTo(0, i * ch);
        g.lineTo(512, i * ch);
        g.stroke();
      }
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };
    const mk = (second) => {
      const geo = new THREE.PlaneGeometry(span, span);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        map: makeTex(second),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      // 棋盘必须浮在浪峰之上：0.18 会被水面波浪盖住大半，预警几乎看不见
      mesh.position.set(0, 0.75, 0);
      mesh.renderOrder = 4;
      this.scene.add(mesh);
      return { mesh, mat };
    };
    return { a: mk(false), b: mk(true) };
  }

  #clearGridThunder() {
    const g = this.gridThunder;
    if (!g) return;
    for (const key of ['a', 'b']) {
      const part = g.board?.[key];
      if (!part) continue;
      this.scene.remove(part.mesh);
      part.mesh.geometry.dispose();
      part.mat.map?.dispose();
      part.mat.dispose();
    }
    this.gridThunder = null;
  }

  #beginGridThunder(skill, info) {
    this.#clearGridThunder();
    const fire = skill.theme === 'fire';
    audio.play(bossSkillSfx(fire ? 'fire' : 'thunder'));
    const cols = skill.cols || 6;
    const rows = skill.rows || 6;
    // 棋盘铺满整个竞技场（直径 + 一点余量），外侧不留“永远安全”的边角
    const span = skill.span || ((this.arena?.radius || 90) * 2 + 4);
    const total = this.#gridDuration(skill);
    this.gridThunder = {
      skill, t: 0, wave: -1, phase: null,
      cols, rows, span,
      cellX: span / cols,
      cellZ: span / rows,
      groupCells: skill.groupCells || Math.floor(cols / 2),
      board: this.#makeGridBoard(skill, cols, rows, span),
      warnTime: skill.warnTime ?? 0.9,
      activeTime: skill.activeTime ?? 0.45,
      waves: skill.waves || 4,
    };
    const bp = this.boss?.pos || { x: 0, z: 0 };
    this.skillFx.ringBurst(fire ? 'fire' : 'thunder', {
      x: bp.x, z: bp.z, radius: 24, count: 60, up: 10,
    });
    this.#shakeCamera(0.7);
    this.hitStop = Math.max(this.hitStop, 0.06);
    // 整段棋盘期间 BOSS 定身，专心“下棋”
    this.bossStatus.root = Math.max(this.bossStatus.root || 0, total + 0.1);
    this.opts.onToast?.(skill.toast || '⚡ 雷霆棋盘！躲到暗色格子，亮格马上落雷');
  }

  #updateGridThunder(dt) {
    const g = this.gridThunder;
    if (!g) return;
    g.t += dt;
    if (g.t >= g.waves * (g.warnTime + g.activeTime)) {
      this.#clearGridThunder();
      return;
    }
    const cycle = g.warnTime + g.activeTime;
    const wave = Math.min(g.waves - 1, Math.floor(g.t / cycle));
    const local = g.t - wave * cycle;
    const phase = local < g.warnTime ? 'warn' : 'active';
    const group = wave % 2; // 0 = 左上 + 右下，1 = 右上 + 左下
    const k = phase === 'warn' ? local / Math.max(0.001, g.warnTime) : 1;
    const on = phase === 'warn' ? 0.35 + 0.6 * k : 1;
    const off = phase === 'warn' ? 0.1 : 0.05;
    g.board.a.mat.opacity = group === 0 ? on : off;
    g.board.b.mat.opacity = group === 1 ? on : off;
    if (g.wave !== wave || g.phase !== phase) {
      g.wave = wave;
      g.phase = phase;
      if (phase === 'active') {
        this.#strikeGridCells(g, group);
        if (this.isHost) this.#damageGridCells(g, group);
      }
    }
  }

  /** 本波亮起的格子逐格落雷：程序化雷柱铺满整片，玩家所在格再补一记 Effekseer 天雷 */
  #strikeGridCells(g, group) {
    const fire = g.skill.theme === 'fire';
    const halfX = g.span / 2;
    const halfZ = g.span / 2;
    const players = [...this.players.values()].filter((p) => p.alive);
    for (let cy = 0; cy < g.rows; cy++) {
      for (let cx = 0; cx < g.cols; cx++) {
        const inA = (cx < g.groupCells && cy < g.groupCells)
          || (cx >= g.cols - g.groupCells && cy >= g.rows - g.groupCells);
        if ((group === 0) !== inA) continue;
        const x = -halfX + (cx + 0.5) * g.cellX;
        const z = -halfZ + (cy + 0.5) * g.cellZ;
        if (fire) {
          // 熔火棋盘：每格喷一簇火柱（ringBurst 数量少但铺满棋盘）
          this.skillFx.ringBurst('fire', {
            x, z, radius: g.cellX * 0.55, count: 7, up: 9,
          });
          this.fx?.play('fxFireBurst', x, 1.4, z, 0.9);
        } else {
          this.skillFx.bolt({ x, z, height: 34 });
        }
      }
    }
    // 每名玩家头上补一记落地演出：一台机器一帧最多 4 个实例，比一格一个光柱稳定
    for (const p of players) {
      if (fire) this.fx?.play('fxFireBurst', p.boat.pos.x, 2.4, p.boat.pos.z, 1.5);
      else this.fx?.play('fxLightningStrike', p.boat.pos.x, 8, p.boat.pos.z, 1.6);
    }
    audio.play(bossSkillSfx(fire ? 'fire' : 'thunder'));
    this.#shakeCamera(0.55);
  }

  #damageGridCells(g, group) {
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      // 雷霆棋盘是贴地雷区：弹射腾空时可以从棋盘上飞过去
      if (this.#airDodges(p, 'grid')) continue;
      const cx = Math.floor((p.boat.pos.x + g.span / 2) / g.cellX);
      const cy = Math.floor((p.boat.pos.z + g.span / 2) / g.cellZ);
      if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) continue;
      const inA = (cx < g.groupCells && cy < g.groupCells)
        || (cx >= g.cols - g.groupCells && cy >= g.rows - g.groupCells);
      if ((group === 0) !== inA) continue;
      const dealt = this.#damagePlayer(p.id, g.skill.damage * (this.boss?.damageScale || 1), {
        awayFrom: { x: 0, z: 0 }, source: skillSource(g.skill),
      });
      if (dealt <= 0) continue;
      this.#spawnBurst(p.boat.pos.x, 1.8, p.boat.pos.z,
        g.skill.theme === 'fire' ? SKILL_HIT_COLOR.fire : SKILL_HIT_COLOR.thunder, 1.2);
      hits.push({ id: p.id, dmg: dealt, src: skillSource(g.skill) });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  // ---------- 第四关 · 血月激光 ----------

  #makeLaserBeam(skill) {
    const reach = skill.reach || 88;
    const w = skill.beamWidth || 5;
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      // 颜色可由技能覆盖：血月=红，焚海龙息=橙金
      color: skill.beamColor ?? 0xff2b4d, transparent: true, opacity: 0.5,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const core = new THREE.MeshBasicMaterial({
      color: skill.coreColor ?? 0xffd0d8, transparent: true, opacity: 0.85,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    // 贴海面的光带：负责让玩家看清“光束现在扫到哪”
    const flat = new THREE.PlaneGeometry(w, reach);
    flat.rotateX(-Math.PI / 2);
    flat.translate(0, 0.3, reach / 2);
    group.add(new THREE.Mesh(flat, mat));
    const flatCore = new THREE.PlaneGeometry(w * 0.32, reach);
    flatCore.rotateX(-Math.PI / 2);
    flatCore.translate(0, 0.34, reach / 2);
    group.add(new THREE.Mesh(flatCore, core));
    // 竖直光墙：远处也能读出光束的角度
    const wall = new THREE.PlaneGeometry(reach, 3.4);
    wall.rotateY(Math.PI / 2);
    wall.translate(0, 1.7, reach / 2);
    group.add(new THREE.Mesh(wall, mat));
    group.renderOrder = 5;
    const b = this.boss;
    group.position.set(b?.pos.x || 0, 0, b?.pos.z || 0);
    this.scene.add(group);
    return { group, mats: [mat, core] };
  }

  #clearLaserSweep() {
    const ls = this.laserSweep;
    if (!ls) return;
    this.fx?.stopAttached('bossLaserSweep');
    const grp = ls.beam?.group;
    if (grp) {
      this.scene.remove(grp);
      for (const m of grp.children) {
        m.geometry.dispose();
      }
      for (const mat of new Set(ls.beam.mats || [])) mat.dispose();
    }
    this.laserSweep = null;
  }

  #beginLaserSweep(skill, info) {
    const b = this.boss;
    if (!b) return;
    this.#clearLaserSweep();
    const elem = skill.visual || 'blood';
    audio.play(bossSkillSfx(elem));
    const dur = skill.duration || 2.6;
    const angle = Number.isFinite(info?.heading) ? info.heading : b.heading;
    // sweepDeg：整段扫过的角度（默认一圈）。焚海龙息是 240°，背后留安全缺口。
    const sweep = THREE.MathUtils.degToRad(skill.sweepDeg ?? 360);
    const ls = {
      skill, t: 0, duration: dur, angle,
      spin: (sweep / dur) * (skill.spinDir || 1),
      beam: this.#makeLaserBeam(skill),
      reach: skill.reach || 88,
      halfW: (skill.beamWidth || 5) * 0.5,
      tick: 0,
    };
    this.laserSweep = ls;
    // 扫射期间 BOSS 定身：光束要贴着它转才读得出“这是它的攻击”
    this.bossStatus.root = Math.max(this.bossStatus.root || 0, dur + 0.2);
    this.#shakeCamera(0.6);
    // Effekseer 亮部挂在 BOSS 身前，跟着光束角度一起转。
    // 不用 P2_BloodLance：那套素材的贴图上传会在部分显卡抛 texImage2D 异常，
    // 一抛就把整帧渲染打断（场上其它技能也跟着停摆）。
    this.fx?.playAttached('bossLaserSweep', skill.attachFx || 'fxEmberSlash', () => {
      const cur = this.laserSweep;
      const a = cur ? cur.angle : angle;
      return {
        x: b.pos.x + Math.sin(a) * 5,
        y: 2.6,
        z: b.pos.z + Math.cos(a) * 5,
      };
    }, {
      life: dur,
      scale: 3.0,
      loop: true,
      rot: () => ({ x: 0, y: this.laserSweep ? this.laserSweep.angle : angle, z: 0 }),
    });
    this.opts.onToast?.(skill.toast || '🩸 血月激光！顺着光束的转向绕圈跑');
  }

  #updateLaserSweep(dt) {
    const ls = this.laserSweep;
    if (!ls) return;
    const b = this.boss;
    if (!b || b.dead) {
      this.#clearLaserSweep();
      return;
    }
    ls.t += dt;
    ls.angle += ls.spin * dt;
    if (ls.beam?.group) {
      ls.beam.group.position.set(b.pos.x, 0, b.pos.z);
      ls.beam.group.rotation.y = ls.angle;
      // 礁石/沉船挡在光束前面：把光带视觉截短到第一个掩体，
      // 否则会出现"人躲在石头背后、光却穿过石头照到脸上"的矛盾。
      const hit = this.arena?.rayHitDistance?.(
        b.pos.x, b.pos.z, Math.sin(ls.angle), Math.cos(ls.angle), ls.reach,
      );
      const k = hit != null && hit < ls.reach ? Math.max(0.06, hit / ls.reach) : 1;
      ls.beam.group.scale.z = k;
    }
    if (ls.t >= ls.duration) {
      this.#clearLaserSweep();
      return;
    }
    if (!this.isHost) return;
    ls.tick -= dt;
    if (ls.tick > 0) return;
    ls.tick = ls.skill.tickInterval || 0.4;
    const hx = Math.sin(ls.angle);
    const hz = Math.cos(ls.angle);
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      const dx = p.boat.pos.x - b.pos.x;
      const dz = p.boat.pos.z - b.pos.z;
      const along = dx * hx + dz * hz;
      const lateral = Math.abs(dx * hz - dz * hx);
      const hull = bossHitRadius(p);
      if (along <= 2 || along >= ls.reach || lateral > ls.halfW + hull) continue;
      // 掩体遮挡：石头/沉船挡在 BOSS 与船之间时光束打不到，绕到掩体背后是正解
      if (this.arena?.blocksLine?.(b.pos.x, b.pos.z, p.boat.pos.x, p.boat.pos.z, 0.35)) continue;
      const dealt = this.#damagePlayer(p.id, ls.skill.damage * (this.boss?.damageScale || 1), {
        awayFrom: { x: b.pos.x, z: b.pos.z },
        source: skillSource(ls.skill),
        knockback: false,
      });
      if (dealt <= 0) continue;
      const elem = ls.skill.visual || 'blood';
      this.#spawnBurst(p.boat.pos.x, 1.6, p.boat.pos.z, SKILL_HIT_COLOR[elem] || SKILL_HIT_COLOR.blood, 1.1);
      this.fx?.play(ls.skill.hitFx || 'fxMagicDark', p.boat.pos.x, 1.4, p.boat.pos.z,
        ls.skill.hitFxScale || 0.45);
      hits.push({ id: p.id, dmg: dealt, src: skillSource(ls.skill) });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  // ---------- 难度递增 / 近身反制 ----------

  /** 每熬过 60 秒，技能冷却与小怪波间隔各 -5%（最多 -25%），后期自然变快 */
  #updatePressure() {
    const steps = Math.min(
      BOSS_PRESSURE.maxSteps,
      Math.floor(this.stageElapsed / BOSS_PRESSURE.stepTime),
    );
    if (steps <= this.pressureSteps) return;
    const add = steps - this.pressureSteps;
    this.pressureSteps = steps;
    const mul = Math.pow(BOSS_PRESSURE.stepScale, add);
    if (this.boss) {
      this.boss.cooldownScale = Math.max(BOSS_PRESSURE.minScale, this.boss.cooldownScale * mul);
    }
    this.summonIntervalScale = Math.max(BOSS_PRESSURE.minScale, this.summonIntervalScale * mul);
    this.opts.onToast?.(`⏳ 战况升温：BOSS 与小怪节奏加快（第 ${steps} 层）`);
  }

  /**
   * 近身反制：贴到 12m 以内会被尾流周期性掀开（推开 + 8 伤害 + 减速）。
   * 不是禁止贴脸，而是让“顶着 BOSS 站着不动”有成本，逼玩家绕背 / 拉一段再进。
   */
  #updateCloseCounter(dt) {
    const b = this.boss;
    if (!b || b.dead) return;
    const C = BOSS_CLOSE_PUNISH;
    for (const p of this.players.values()) {
      const prev = (this.closeCd.get(p.id) || 0) - dt;
      this.closeCd.set(p.id, Math.max(0, prev));
      if (!p.alive || p.invuln > 0) continue;
      const d = Math.hypot(p.boat.pos.x - b.pos.x, p.boat.pos.z - b.pos.z);
      if (d > C.range || prev > 0) continue;
      this.closeCd.set(p.id, C.cooldown);
      this.fx?.play('fxWaterImpact', p.boat.pos.x, 1.2, p.boat.pos.z, 1.1);
      this.skillFx.ringBurst('water', {
        x: p.boat.pos.x, z: p.boat.pos.z, radius: 4.5, count: 18, up: 3,
      });
      this.#shakeCamera(0.3);
      if (!this.isHost) continue;
      const dealt = this.#damagePlayer(p.id, C.damage * (this.boss?.damageScale || 1), {
        awayFrom: { x: b.pos.x, z: b.pos.z },
        source: '👹 近身反制',
      });
      this.#applySlow(p, C.slowSpeed, C.slowTime, '👹 被尾流掀开');
      if (dealt > 0) {
        this.net?.send({ t: 'bossHit', hits: [{ id: p.id, dmg: dealt, src: '👹 近身反制' }] });
      }
    }
  }

  // ---------- 第四关专属技能 ----------

  /**
   * 深渊吸取：持续 duration 秒，把范围内的船往 BOSS 嘴边拖。
   * 判定分两层：距离（半径内才被拉）和“驾驶输入”（油门/转向能顶住，氮气免疫）。
   * 伤害只在真被拖到嘴边时跳，不是一进范围就掉血 —— 这样“能反抗”才成立。
   */
  #beginPull(skill, info, authoritative) {
    const b = this.boss;
    if (!b) return;
    const dur = skill.duration || 2.8;
    this.pull = {
      skill, info, t: 0, duration: dur, tick: 0,
      originX: b.pos.x, originZ: b.pos.z,
      hitCd: new Map(),
    };
    // 漩涡粒子：范围外圈向内收，读起来就是“整片海往它嘴里塌”
    this.skillFx.vortex('blood', {
      x: b.pos.x, z: b.pos.z, radius: skill.radius || 64,
      height: Math.max(10, b.def.height || 7), duration: dur, rate: 210,
    });
    this.skillFx.ringBurst('blood', {
      x: b.pos.x, z: b.pos.z, radius: (skill.radius || 64) * 0.35, count: 54,
    });
    this.#shakeCamera(0.6);
    // 吸取期间 BOSS 定身：站桩吸人才吸得回来（root 由 bossStatus 每帧同步给 Boss）
    this.bossStatus.root = Math.max(this.bossStatus.root || 0, dur);
    if (authoritative) {
      this.opts.onToast?.('🩸 深渊吸取！油门顶住 / 开氮气无敌');
    }
  }

  #updatePull(dt) {
    const pull = this.pull;
    if (!pull) return;
    const b = this.boss;
    if (!b || b.dead) { this.pull = null; return; }
    pull.t += dt;
    const skill = pull.skill;
    const radius = skill.radius || 64;
    const power = skill.power || 13;
    // 谁在本地物理模拟：本机玩家的船永远由本机推；AI 船只有主机推
    const targets = [];
    const me = this.players.get(this.myId);
    if (me?.alive && this.localBoat) targets.push({ boat: this.localBoat, local: true });
    if (this.isHost) {
      for (const p of this.players.values()) {
        if (!p.alive || !p.ai || p.id === this.myId) continue;
        targets.push({ boat: p.boat, local: false });
      }
    }
    for (const t of targets) {
      const boat = t.boat;
      const dx = b.pos.x - boat.pos.x;
      const dz = b.pos.z - boat.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.001 || d > radius) continue;
      // 抵抗：踩油门 / 打方向 → 只吸得动 30%；氮气加速 → 完全免疫
      let resist = 1;
      if (boat.boostTimer > 0) resist = 0;
      else if (t.local) {
        const driving = Math.abs(this.input?.throttle || 0) > 0.15
          || Math.abs(this.input?.steer || 0) > 0.15;
        if (driving) resist = 0.3;
      } else {
        resist = 0.55; // AI 半抵抗，不然会被秒卷进嘴里
      }
      if (resist <= 0) continue;
      // 越靠近吸力越强（远端几乎拉不动，近处会被卷进去）
      const falloff = 0.35 + 0.65 * (1 - d / radius);
      const step = power * resist * falloff * dt;
      const nx = dx / d;
      const nz = dz / d;
      boat.pos.x += nx * step;
      boat.pos.z += nz * step;
      // 给一点切向旋转，读起来是“被卷”，不是“被绳子拽”
      const spin = step * 0.45;
      boat.pos.x += -nz * spin;
      boat.pos.z += nx * spin;
    }
    // 伤害：只对真被拖到嘴边的船结算，每 1.1 秒最多一次（主机权威）
    if (this.isHost) {
      for (const [id, left] of pull.hitCd) {
        if (left > 0) pull.hitCd.set(id, left - dt);
      }
      pull.tick += dt;
      if (pull.tick >= 1.1) {
        pull.tick = 0;
        const hits = [];
        for (const p of this.players.values()) {
          if (!p.alive || p.invuln > 0) continue;
          if ((pull.hitCd.get(p.id) || 0) > 0) continue;
          if (Math.hypot(p.boat.pos.x - b.pos.x, p.boat.pos.z - b.pos.z)
            > (b.def.radius || 5) + 6) continue;
          const dealt = this.#damagePlayer(p.id, skill.damage * this.boss.damageScale, {
            awayFrom: { x: b.pos.x, z: b.pos.z },
            source: skillSource(skill),
          });
          if (dealt <= 0) continue;
          pull.hitCd.set(p.id, 1.1);
          hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
          this.#spawnBurst(p.boat.pos.x, 1.8, p.boat.pos.z, SKILL_HIT_COLOR.blood, 1.0);
        }
        if (hits.length) this.net?.send({ t: 'bossHit', hits });
      }
    }
    if (pull.t >= pull.duration + 0.1) this.pull = null;
  }

  /**
   * 裂海泉涌：先把玩家脚下的水柱炸起来（一次性伤害），
   * 再从 BOSS 脚下推出一圈扩散浪。浪经过船时，只有礁石挡在中间才安全。
   */
  #resolveGeyserSkill(skill, info) {
    const b = this.boss;
    // 第一段：玩家脚下升起的水柱
    this.skillFx.pillar('water', {
      x: info.x, z: info.z, radius: skill.radius || 7, height: 24, duration: 1.15,
    });
    this.skillFx.ringBurst('water', {
      x: info.x, z: info.z, radius: (skill.radius || 7) + 3, count: 46,
    });
    this.#shakeCamera(0.45);
    // 第二段：BOSS 脚下的扩散浪。判定半径直接读视觉对象的 radius，
    // 保证“看到的浪”和“判定的浪”永远是同一圈。
    const ox = Number.isFinite(info.ox) ? info.ox : b.pos.x;
    const oz = Number.isFinite(info.oz) ? info.oz : b.pos.z;
    this.skillFx.pillar('water', { x: ox, z: oz, radius: 5.5, height: 16, duration: 0.9 });
    // 海面浪墙：亮边 + 后面的半透明水带，读起来是有厚度的浪，而不是一根蓝线
    const fx = this.skillFx.shockwave('water', {
      x: ox, z: oz, speed: skill.waveSpeed || 11,
      maxRadius: this.arena.radius + 4, band: true,
    });
    this.geyserFx = fx;
    // 地面红色预警：由内向外一层层亮起，浪头到达前 1.7 秒开始变红
    this.#spawnGeyserWarn(ox, oz);
    this.geyserWave = { skill, x: ox, z: oz, t: 0, radius: 0, hit: new Set() };
    if (this.isHost) this.opts.onToast?.('🌊 裂海泉涌！躲到礁石后面挡水墙');
  }

  /** 裂海泉涌的地面预警：每 13m 一圈红环，逐圈亮起 */
  #spawnGeyserWarn(x, z) {
    this.#clearGeyserWarn();
    const step = 13;
    const maxR = (this.arena?.radius || 92) + 2;
    for (let r = step; r <= maxR; r += step) {
      const mesh = runeBand(
        bandGeometry(r - 1.1, r + 1.1, 96),
        new THREE.MeshBasicMaterial({
          color: 0xff3040, transparent: true, opacity: 0,
          side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.62, z);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.geyserWarnRings.push({ mesh, r, passed: false, fade: 0, gone: false });
    }
  }

  #clearGeyserWarn() {
    for (const w of this.geyserWarnRings) {
      if (w.gone) continue;
      w.gone = true;
      this.scene.remove(w.mesh);
      w.mesh.geometry.dispose();
      w.mesh.material.dispose();
    }
    this.geyserWarnRings.length = 0;
  }

  /** 扩散浪逐帧判定：波前扫到船时查一次掩体，之后不再重复命中 */
  #updateGeyserWave(dt) {
    const gw = this.geyserWave;
    if (!gw) return;
    gw.t += dt;
    gw.radius = this.geyserFx?.radius ?? gw.radius;
    if (this.isHost) {
      const hits = [];
      for (const p of this.players.values()) {
        if (!p.alive || p.invuln > 0) continue;
        // 弹射器腾空：水墙从海面推过来，空中的船直接跨过去
        if (this.#airDodges(p, 'geyser')) continue;
        if (gw.hit.has(p.id)) continue;
        const d = Math.hypot(p.boat.pos.x - gw.x, p.boat.pos.z - gw.z);
        if (d > gw.radius) continue;
        gw.hit.add(p.id);
        // 礁石挡在 BOSS 与船之间 → 水墙被切断，这是“躲石头后面”的唯一解
        if (this.arena?.blocksLine?.(gw.x, gw.z, p.boat.pos.x, p.boat.pos.z, 0.7)) continue;
        const dealt = this.#damagePlayer(p.id, (gw.skill.waveDamage || 24) * this.boss.damageScale, {
          awayFrom: { x: gw.x, z: gw.z },
          source: skillSource(gw.skill),
        });
        if (dealt <= 0) continue;
        hits.push({ id: p.id, dmg: dealt, src: skillSource(gw.skill) });
        this.#spawnBurst(p.boat.pos.x, 1.8, p.boat.pos.z, SKILL_HIT_COLOR.water, 1.1);
      }
      if (hits.length) this.net?.send({ t: 'bossHit', hits });
    }
    // 红色预警逐层亮起：浪头还有 1.7 秒到达的那一层开始变红，浪过去后淡出
    const speed = gw.skill.waveSpeed || 11;
    const lead = speed * 1.7;
    for (const w of this.geyserWarnRings) {
      if (w.gone) continue;
      if (w.passed) {
        w.fade += dt / 0.45;
        w.mesh.material.opacity = Math.max(0, 0.65 * (1 - w.fade));
        if (w.fade >= 1) {
          w.gone = true;
          this.scene.remove(w.mesh);
          w.mesh.geometry.dispose();
          w.mesh.material.dispose();
        }
        continue;
      }
      if (gw.radius > w.r + 2.5) {
        w.passed = true;
        continue;
      }
      if (gw.radius < w.r - lead) continue;
      const k = Math.min(1, (gw.radius - (w.r - lead)) / Math.max(1, lead));
      const pulse = 0.75 + 0.25 * Math.sin(gw.t * 7 + w.r * 0.6);
      w.mesh.material.opacity = (0.18 + 0.5 * k) * pulse;
    }
    if (gw.radius >= this.arena.radius + 2) {
      this.geyserWave = null;
      this.#clearGeyserWarn();
    }
  }

  // ---------- 第二关：熔岩海啸 ----------
  // 一道 30m 宽的火墙贴着海面沿正前方推进。判定是「波前前后 3.5m、左右各半宽」的矩形带，
  // 每人每轮只吃一次；视觉用三渲火柱铺满整面墙、ef_fire03 当浪头、水花当浪脚。
  #resolveLavaWave(skill, info) {
    const b = this.boss;
    const heading = Number.isFinite(info?.heading) ? info.heading : (b?.heading || 0);
    const x = Number.isFinite(info?.x) ? info.x : (b?.pos.x || 0);
    const z = Number.isFinite(info?.z) ? info.z : (b?.pos.z || 0);
    this.#startLavaWave(skill, x, z, heading);
    this.#shakeCamera(0.45);
    // 双浪海啸：后续浪沿横向错开 9m、间隔 0.85s 再推出去，
    // 让"侧向跑出单条通道"失效，必须看准两墙之间的缝隙。
    const count = Math.max(1, skill.count || 1);
    for (let i = 1; i < count; i++) {
      const off = (i % 2 === 1 ? 1 : -1) * (skill.waveOffset || 0) * Math.ceil(i / 2);
      this.delayedHits.push({
        kind: 'lavaWave', skill, t: 0, delay: (skill.waveGap || 0.8) * i,
        x: x + Math.cos(heading) * off,
        z: z - Math.sin(heading) * off,
        heading,
      });
    }
    if (this.isHost) {
      this.opts.onToast?.(skill.toast || (count > 1 ? '🌊 双浪海啸！盯住中间缝隙' : '🔥 熔岩海啸！侧向跑出火墙通道'));
    }
  }

  /** 起一道火墙（多道可并存），并立刻铺第一排火柱 */
  #startLavaWave(skill, x, z, heading) {
    const w = { skill, x, z, heading, traveled: 0, nextRow: 10, hit: new Set() };
    this.lavaWaves.push(w);
    this.#spawnLavaWaveRow(w);
  }

  /** 铺一排火柱（整面墙的视觉单位）：每前进 10m 补一排 */
  #spawnLavaWaveRow(w) {
    const skill = w.skill;
    const dx = Math.sin(w.heading);
    const dz = Math.cos(w.heading);
    // 墙的横向单位向量
    const px = Math.cos(w.heading);
    const pz = -Math.sin(w.heading);
    const cx = w.x + dx * w.traveled;
    const cz = w.z + dz * w.traveled;
    const half = Math.max(4, (skill.width || 30) * 0.5 - 4);
    // 4 根就够铺满 30m：柱子多了加色混合会糊成一片白
    for (let i = 0; i < 4; i++) {
      const k = (i / 3) * 2 - 1;
      const bx = cx + px * half * k;
      const bz = cz + pz * half * k;
      this.skillFx?.pillar('fire', {
        x: bx, z: bz, radius: 3.8, height: 9, duration: 0.9,
      });
      // 两端补水花：火墙是“从海里掀起来的”，浪脚必须有水
      if (i === 0 || i === 3) this.fx?.play('fxWaterImpact', bx, 1.2, bz, 0.9);
    }
    this.fx?.play('fxFireBand', cx, 2.6, cz, skill.fxScale ?? 1.8);
  }

  #updateLavaWave(dt) {
    if (!this.lavaWaves.length) return;
    for (let wi = this.lavaWaves.length - 1; wi >= 0; wi--) {
      const w = this.lavaWaves[wi];
      const skill = w.skill;
      w.traveled += (skill.waveSpeed || 19) * dt;
      if (w.traveled >= w.nextRow) {
        w.nextRow = w.traveled + 10;
        this.#spawnLavaWaveRow(w);
      }
      if (this.isHost && this.boss) {
        const dx = Math.sin(w.heading);
        const dz = Math.cos(w.heading);
        const px = Math.cos(w.heading);
        const pz = -Math.sin(w.heading);
        const fx = w.x + dx * w.traveled;
        const fz = w.z + dz * w.traveled;
        const halfW = (skill.width || 30) * 0.5 + 2;
        const halfT = (skill.bandThickness || 7) * 0.5 + 2;
        const hits = [];
        for (const p of this.players.values()) {
          if (!p.alive || p.invuln > 0 || w.hit.has(p.id)) continue;
          // 弹射器腾空：火墙贴着海面推，腾空即可跨过
          if (this.#airDodges(p, 'wave')) continue;
          const rx = p.boat.pos.x - fx;
          const rz = p.boat.pos.z - fz;
          // 横向（墙宽方向）与纵向（推进方向）分别在带内才算被拍中
          if (Math.abs(rx * px + rz * pz) > halfW) continue;
          if (Math.abs(rx * dx + rz * dz) > halfT) continue;
          w.hit.add(p.id);
          const dealt = this.#damagePlayer(p.id, skill.damage * this.boss.damageScale, {
            awayFrom: { x: fx, z: fz },
            source: skillSource(skill),
          });
          if (dealt <= 0) continue;
          hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
          this.#spawnBurst(p.boat.pos.x, 1.8, p.boat.pos.z, SKILL_HIT_COLOR.fire, 1.2);
          this.fx?.play('fxWaterImpact', p.boat.pos.x, 1.5, p.boat.pos.z, 1.1);
        }
        if (hits.length) this.net?.send({ t: 'bossHit', hits });
      }
      // 推到 reach 末端就散掉
      if (w.traveled >= (skill.reach || 54)) this.lavaWaves.splice(wi, 1);
    }
  }

  // ---------- 第四关：暗影缠触 ----------
  // 血魔点名的触手圈：持续 3.4 秒，每 0.6 秒把圈里的人缠一次（掉血 + 大幅减速）。
  // 视觉是 N_MagicDark 的血色触手，圈里每 0.75 秒另选一处再长一丛。
  #beginShadowZone(skill, info) {
    const x = Number.isFinite(info?.x) ? info.x : 0;
    const z = Number.isFinite(info?.z) ? info.z : 0;
    this.#endShadowZone();
    this.shadowZone = {
      skill, x, z, t: 0,
      duration: skill.duration || 3.4,
      nextTick: skill.tickInterval || 0.6,
      nextVisual: 0,
    };
    // 触手圈边缘留一圈暗红地标：预警结束后判定还在，玩家必须一直看得见范围
    const radius = skill.radius || 13;
    const ring = decal(radius, 'omen', 0xff2a4a, 0.7);
    ring.position.set(x, 0.35, z);
    this.scene.add(ring);
    this.shadowZone.ring = ring;
    this.fx?.play('fxMagicDark', x, 1.4, z, skill.fxScale ?? 0.85);
    this.#shakeCamera(0.35);
    if (this.isHost) this.opts.onToast?.('🩸 暗影缠触！跑出触手圈');
  }

  /** 收掉触手圈（换关/提前结束都要走这里，避免地标环留在场上） */
  #endShadowZone() {
    const zn = this.shadowZone;
    if (zn?.ring) {
      this.scene.remove(zn.ring);
      zn.ring.geometry.dispose();
      zn.ring.material.dispose();
    }
    this.shadowZone = null;
  }

  #updateShadowZone(dt) {
    const zn = this.shadowZone;
    if (!zn) return;
    const skill = zn.skill;
    zn.t += dt;
    if (zn.ring) zn.ring.material.opacity = 0.32 + Math.sin(zn.t * 7) * 0.16;
    if (zn.t >= zn.nextVisual) {
      zn.nextVisual = zn.t + 0.75;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * (skill.radius || 13) * 0.72;
      this.fx?.play(
        skill.fx?.[0] || 'fxMagicDark',
        zn.x + Math.cos(a) * r, 1.1, zn.z + Math.sin(a) * r,
        (skill.fxScale ?? 0.85) * 0.7,
      );
    }
    if (this.isHost && zn.t >= zn.nextTick) {
      zn.nextTick = zn.t + (skill.tickInterval || 0.6);
      this.#applySkillTick(skill, zn, 1, null);
    }
    if (zn.t >= zn.duration) this.#endShadowZone();
  }

  /**
   * 全屏大招「血幕降临」：
   * 多人（≥2 艘活着的赛艇）—— 任意两艘船物理接触，全场安全；
   * 只剩一艘 —— 改躲场地中央/背面的安全柱。
   * 都没做到就全体挨 40 点。
   */
  #resolveScreenSkill(skill, info) {
    const alive = [...this.players.values()].filter((p) => p.alive);
    let safe = false;
    let reason = '';
    if (alive.length >= 2) {
      // 任意两艘活着赛艇物理接触（船体支撑半径之和）→ 全场安全
      for (let i = 0; i < alive.length && !safe; i++) {
        for (let j = i + 1; j < alive.length; j++) {
          const a = alive[i].boat;
          const b = alive[j].boat;
          const need = boatContactDistance(a, b);
          if (Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) <= need) {
            safe = true;
            break;
          }
        }
      }
      reason = safe ? '🛡 赛艇贴靠，血幕被顶开！' : '';
    } else {
      const pillar = this.safePillar;
      if (pillar) {
        safe = alive.every((p) => Math.hypot(p.boat.pos.x - pillar.x, p.boat.pos.z - pillar.z)
          <= pillar.radius + 1.6);
        if (safe) reason = '🛡 安全柱挡住了血幕！';
      } else {
        // 蓄力期间队友阵亡、场上没来得及立柱子：这次算队友替你挡下了
        safe = true;
        reason = '🛡 队友的牺牲替你挡下了血幕';
      }
    }
    // 演出（主机和客机都放）：从 BOSS 向外炸一圈血浪 + 震屏
    const b = this.boss;
    const ox = b?.pos.x ?? 0;
    const oz = b?.pos.z ?? 0;
    this.skillFx.shockwave('blood', {
      x: ox, z: oz, speed: 150, maxRadius: this.arena.radius + 6,
    });
    this.skillFx.ringBurst('blood', {
      x: ox, z: oz, radius: this.arena.radius * 0.8, count: 120, up: 14,
    });
    this.#shakeCamera(1.4);
    this.hitStop = Math.max(this.hitStop, 0.1);
    this.#clearSafePillar();
    if (!this.isHost) return;
    this.opts.onToast?.(safe ? reason : '☠ 血幕吞没了整片海！下次贴住队友 / 站进安全柱');
    if (safe) return;
    const hits = [];
    for (const p of alive) {
      if (p.invuln > 0) continue;
      const dealt = this.#damagePlayer(p.id, skill.damage * this.boss.damageScale, {
        awayFrom: { x: ox, z: oz },
        source: skillSource(skill),
      });
      if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  /** 瞬影突袭：旧位置留残影 → BOSS 瞬移到预警落点 → 面前横扫一刀 */
  #resolveBlinkSkill(skill, info) {
    const b = this.boss;
    if (!b) return;
    const h = Math.max(3, b.def.height || 7);
    // 元素跟着技能走：第四关血魔是血雾，第三关雷霆瞬影斩是雷光
    const v = skill.visual || 'blood';
    const fromX = b.pos.x;
    const fromZ = b.pos.z;
    // 起点残影 + 起跳雾气
    this.skillFx.residue(v, { x: fromX, z: fromZ, height: h * 0.9 });
    this.skillFx.ringBurst(v, { x: fromX, z: fromZ, radius: 7, count: 36 });
    // 瞬移：落到预警圈中心，朝向最近的目标（就是被锁定的那名玩家）
    b.pos.x = info.x;
    b.pos.z = info.z;
    const target = this.players.get(info.targetId);
    if (target?.alive) {
      b.heading = Math.atan2(
        target.boat.pos.x - b.pos.x,
        target.boat.pos.z - b.pos.z,
      );
    }
    this.skillFx.ringBurst(v, {
      x: b.pos.x, z: b.pos.z, radius: 9, count: 52, up: 10,
    });
    this.#shakeCamera(0.55);
    // 近战横扫：判定用 BOSS 落点 + 当前朝向的扇形
    const hitInfo = { x: b.pos.x, z: b.pos.z, heading: b.heading };
    this.#playSkillVisual(skill, { ...info, heading: b.heading }, 'hit');
    if (!this.isHost) return;
    const hits = this.#applySkillTick(skill, hitInfo, 1, null);
    if (hits.length) {
      this.opts.onToast?.(skill.id === 'blinkSlash'
        ? '⚡ 雷霆瞬影斩！被贴脸横扫'
        : '🗡 血魔贴脸横扫！');
    }
  }

  // ==================== 第六关 · 圣翼裁决者的 7 个新机制 ====================

  /** 圣痕点名：主机随机挑 markCount 个存活玩家（不够就全点）；草里的人不点名 */
  #pickBrandTargets(skill) {
    const alive = this.#stealthTargets();
    const pool = alive.slice();
    const ids = [];
    const n = Math.min(skill.markCount || 2, pool.length);
    while (ids.length < n && pool.length) {
      ids.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].id);
    }
    return ids;
  }

  /** 圣步·残影：BOSS 已在 Boss.js 里瞬移到船头前，这里接一记金色横斩 */
  #resolveAmbushSkill(skill, info) {
    const b = this.boss;
    if (!b) return;
    const h = Math.max(3, b.def.height || 8);
    const heading = b.heading ?? info.heading ?? 0;
    const dx = Math.sin(heading);
    const dz = Math.cos(heading);
    const mouth = (b.def.radius || 5) * 0.78;
    const mx = b.pos.x + dx * mouth;
    const mz = b.pos.z + dz * mouth;
    this.skillFx.cone('holy', {
      x: mx, y: h * 0.62, z: mz, dx, dz, angle: 130, range: (skill.radius || 11) * 0.95, duration: 0.55,
    });
    this.skillFx.ringBurst('holy', {
      x: b.pos.x + dx * 4, z: b.pos.z + dz * 4, radius: 5.5, count: 30, up: 9,
    });
    this.fx?.play('fxSwordSacred', b.pos.x, h * 0.55, b.pos.z, 1.5);
    this.#shakeCamera(0.55);
    if (!this.isHost) return;
    const hits = this.#applySkillTick(skill, { x: b.pos.x, z: b.pos.z, heading }, 1, null);
    if (hits.length) this.opts.onToast?.(skill.toast || '✦ 圣步·残影贴上来了！');
  }

  /** 升天圣裁：8m 内抓船升空 20m，2.2 秒后俯冲砸下 */
  #beginGrab(skill, info, authoritative) {
    const b = this.boss;
    if (!b) return;
    const rad = skill.radius || 9;
    const h = Math.max(3, b.def.height || 8);

    this.fx?.play('fxHoly1', b.pos.x, h * 0.6, b.pos.z, 1.8);
    this.skillFx.ringBurst('holy', {
      x: b.pos.x, z: b.pos.z, radius: rad + 2, count: 54, up: 7,
    });
    let grabbed = 0;
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      // 海草断锁定：抓船是点名单体技，草里的人不该被 BOSS 摸到。
      if (this.#inKelp(p.boat)) continue;
      if (Math.hypot(p.boat.pos.x - b.pos.x, p.boat.pos.z - b.pos.z) > rad + bossHitRadius(p)) continue;
      // 护盾 / 氮气 / 日冕护符：直接挣脱，只给一圈金色碎光，不抬船
      const corona = p.id === this.myId && this.coronaT > 0;
      if (corona || (p.boat.shieldTimer || 0) > 0 || (p.boat.boostTimer || 0) > 0) {
        this.fx?.play('fxHoly1', p.boat.pos.x, 1.8, p.boat.pos.z, 0.8);
        this.skillFx.sparks({
          x: p.boat.pos.x, y: 2.2, z: p.boat.pos.z, color: 0xfff0bc, count: 22, up: 9, spread: 7,
        });
        if (this.isHost && p.id === this.myId) {
          this.opts.onToast?.(corona
            ? '☀️ 日冕护符挡下了升天圣裁'
            : '🛡 护盾 / 氮气挣脱了升天圣裁');
        }
        continue;
      }
      p.boat.vel.set(0, 0);
      p.boat.speed = 0;
      p.boat.applyFx('geyserLift', skill.liftTime || 2.2, skill.liftHeight || 20);
      this.skillFx.pillar('holy', {
        x: p.boat.pos.x, z: p.boat.pos.z, radius: 3.2, height: 22, duration: 1.0,
      });
      this.fx?.play('fxHolySandstorm', p.boat.pos.x, 1.2, p.boat.pos.z, 0.9);
      this.delayedHits.push({
        kind: 'grabSlam', skill, playerId: p.id,
        x: p.boat.pos.x, z: p.boat.pos.z, t: 0,
        delay: skill.liftTime || 2.2, authoritative,
      });
      grabbed += 1;
    }
    if (authoritative && grabbed > 0) {
      this.opts.onToast?.(skill.toast || '✦ 升天圣裁！被抓住的船正在被抬上天空');
      this.#shakeCamera(0.45);
    }
    // 真的让 BOSS 飞起来：无论有没有抓到人，先拔高 20m，悬停到砸落前再俯冲回水面。
    // 抓空时也在原地点砸一下，玩家才能看到完整的“升天→俯冲”演出。
    if (grabbed === 0) {
      this.delayedHits.push({
        kind: 'grabSlam', skill, playerId: null,
        x: b.pos.x, z: b.pos.z, t: 0,
        delay: skill.liftTime || 2.2, authoritative,
      });
    }
    this.seraphFlight = {
      t: 0,
      rise: 0.7,
      lift: skill.liftTime || 2.2,
      height: skill.liftHeight || 20,
    };
  }

  /** 升天圣裁落点：金柱砸海 + 范围伤害（被抓的那艘船吃满） */
  #resolveGrabSlam(d) {
    const skill = d.skill;
    const x = Number.isFinite(d.x) ? d.x : 0;
    const z = Number.isFinite(d.z) ? d.z : 0;
    this.fx?.play('fxHolySandstorm', x, 2.6, z, 1.7);
    this.fx?.play('fxWaterImpact', x, 1.8, z, 1.7);
    this.skillFx.pillar('holy', { x, z, radius: 5.5, height: 18, duration: 0.9 });
    this.skillFx.ringBurst('holy', { x, z, radius: 9, count: 64, up: 8 });
    this.#shakeCamera(1.15);
    this.hitStop = Math.max(this.hitStop, 0.06);
    if (!d.authoritative) return;
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      const hull = bossHitRadius(p, 0.12);
      if (Math.hypot(p.boat.pos.x - x, p.boat.pos.z - z) > 9 + hull) continue;
      const full = d.playerId == null || p.id === d.playerId;
      const dealt = this.#damagePlayer(
        p.id,
        (full ? skill.damage : skill.damage * 0.5) * (this.boss?.damageScale || 1),
        { awayFrom: { x, z }, source: skillSource(skill), hitKind: 'launched' },
      );
      if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
    }
    if (hits.length) {
      this.net?.send({ t: 'bossHit', hits });
      this.opts.onToast?.('✦ 升天圣裁砸下！被抓的人吃满伤害');
    }
  }

  /** 圣印·天锁：全场脚下法阵同时引爆，锁操作 1.1 秒，靠近队友额外受伤 */
  #resolveSeal(skill, info, authoritative) {
    const alive = [...this.players.values()].filter((p) => p.alive);
    for (const p of alive) {
      this.fx?.stopAttached?.(`seraphSeal:${p.id}`);
      this.fx?.play('fxMagicArea', p.boat.pos.x, 0.5, p.boat.pos.z, 1.2);
      this.skillFx.ringBurst('holy', {
        x: p.boat.pos.x, z: p.boat.pos.z, radius: 4.2, count: 26, up: 8,
      });
      this.skillFx.pillar('holy', {
        x: p.boat.pos.x, z: p.boat.pos.z, radius: 2.6, height: 12, duration: 0.7,
      });
    }
    this.#shakeCamera(0.6);
    if (!authoritative) return;
    const hits = [];
    for (const p of alive) {
      if (p.invuln > 0) continue;
      const near = alive.some((o) => o !== p
        && Math.hypot(o.boat.pos.x - p.boat.pos.x, o.boat.pos.z - p.boat.pos.z)
          <= (skill.chainRadius || 12));
      const dmg = (skill.damage + (near ? (skill.chainBonus || 0) : 0)) * (this.boss?.damageScale || 1);
      const dealt = this.#damagePlayer(p.id, dmg, {
        awayFrom: { x: p.boat.pos.x, z: p.boat.pos.z },
        source: skillSource(skill), hitKind: 'shock', knockback: false,
      });
      if (dealt <= 0) continue;
      p.boat.applyFx('shock', skill.lockTime || 1.1);
      hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
    }
    if (hits.length) {
      this.net?.send({ t: 'bossHit', hits });
      this.opts.onToast?.(skill.toast || '✦ 圣印·天锁！操作被锁住了');
    }
  }

  /** 裁决光球：12 颗金色光球在场地随机位置出现，缓慢追踪最近的船 */
  #beginOrbs(skill, info) {
    const b = this.boss;
    if (!b) return;
    this.#clearSeraphOrbs();
    const count = skill.orbCount || 12;
    const glow = getGlowTexture();
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = 22 + Math.random() * 38;
      const x = Math.max(-80, Math.min(80, b.pos.x + Math.cos(a) * dist));
      const z = Math.max(-80, Math.min(80, b.pos.z + Math.sin(a) * dist));
      const group = new THREE.Group();
      const haloMat = new THREE.SpriteMaterial({
        map: glow, color: 0xffcf5a, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.setScalar(6.4);
      const coreMat = new THREE.SpriteMaterial({
        map: glow, color: 0xfff6d0, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const core = new THREE.Sprite(coreMat);
      core.scale.setScalar(2.4);
      group.add(halo, core);
      group.position.set(x, 2.8, z);
      this.scene.add(group);
      this.seraphOrbs.push({
        skill, x, z, y: 2.8, t: 0, targetId: null, retarget: 0,
        life: skill.orbLife || 6, speed: skill.orbSpeed || 4.4,
        damage: skill.damage || 9, group, halo, core, mats: [haloMat, coreMat],
        trail: 0, phase: Math.random() * Math.PI * 2,
      });
    }
    this.opts.onToast?.(skill.toast || '✦ 裁决光球！金色光球开始漫游');
  }

  #removeSeraphOrb(i, burst = true) {
    const orb = this.seraphOrbs[i];
    if (!orb) return;
    if (burst) {
      this.skillFx.ringBurst('holy', {
        x: orb.x, z: orb.z, radius: (orb.skill?.explodeRadius || 3.4) + 1, count: 24, up: 6,
      });
    }
    this.scene.remove(orb.group);
    for (const m of orb.mats) m.dispose?.();
    this.seraphOrbs.splice(i, 1);
  }

  #updateSeraphOrbs(dt) {
    const alive = this.#stealthTargets();
    for (let i = this.seraphOrbs.length - 1; i >= 0; i--) {
      const o = this.seraphOrbs[i];
      o.t += dt;
      o.trail -= dt;
      if (o.trail <= 0) {
        o.trail = 0.12;
        this.skillFx.sparks({
          x: o.x, y: o.y, z: o.z, color: 0xffd76a, count: 2, up: 1.2, spread: 2.2,
        });
      }
      // 到寿命：原地自爆（半径内全员掉血）
      if (o.t >= o.life) {
        const r = o.skill?.explodeRadius || 3.4;
        this.fx?.play('fxHoly1', o.x, 1.4, o.z, 0.8);
        if (this.isHost) {
          const hits = [];
          for (const p of alive) {
            if (p.invuln > 0) continue;
            const hull = bossHitRadius(p, 0.12);
            if (Math.hypot(p.boat.pos.x - o.x, p.boat.pos.z - o.z) > r + hull) continue;
            const dealt = this.#damagePlayer(p.id, o.damage * (this.boss?.damageScale || 1), {
              awayFrom: { x: o.x, z: o.z }, source: skillSource(o.skill), hitKind: 'burn',
            });
            if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(o.skill) });
          }
          if (hits.length) this.net?.send({ t: 'bossHit', hits });
        }
        this.#removeSeraphOrb(i, true);
        continue;
      }
      // 每 0.9 秒重新锁定最近的船（避免一直追一个已经跑远的目标）
      o.retarget -= dt;
      if (o.retarget <= 0 || !alive.some((p) => p.id === o.targetId)) {
        o.retarget = 0.9;
        let best = null;
        let bd = Infinity;
        for (const p of alive) {
          const d = Math.hypot(p.boat.pos.x - o.x, p.boat.pos.z - o.z);
          if (d < bd) { bd = d; best = p; }
        }
        o.targetId = best?.id ?? null;
      }
      const target = alive.find((p) => p.id === o.targetId);
      if (target) {
        const dx = target.boat.pos.x - o.x;
        const dz = target.boat.pos.z - o.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.001) {
          const step = Math.min(d, o.speed * dt);
          o.x += (dx / d) * step;
          o.z += (dz / d) * step;
        }
        // 贴到船身：光球自爆（会消失，所以不会无限叠伤害）
        const hull = bossHitRadius(target, 0.12);
        if (d <= (o.skill?.orbRadius || 2.2) + hull) {
          this.fx?.play('fxHoly1', o.x, 1.6, o.z, 0.7);
          if (this.isHost && target.invuln <= 0) {
            const dealt = this.#damagePlayer(target.id, o.damage * (this.boss?.damageScale || 1), {
              awayFrom: { x: o.x, z: o.z }, source: skillSource(o.skill), hitKind: 'burn',
            });
            if (dealt > 0) this.net?.send({
              t: 'bossHit', hits: [{ id: target.id, dmg: dealt, src: skillSource(o.skill) }],
            });
          }
          this.#removeSeraphOrb(i, true);
          continue;
        }
      }
      // 两颗光球相撞就合并：体积更大、伤害更高，但数量减少
      for (let j = this.seraphOrbs.length - 1; j > i; j--) {
        const o2 = this.seraphOrbs[j];
        const md = o.skill?.mergeRadius || 2.8;
        if (Math.hypot(o.x - o2.x, o.z - o2.z) > md) continue;
        o.damage += o2.damage * 0.6;
        o.life = Math.max(o.life, o2.life);
        o.group.scale.multiplyScalar(1.18);
        this.skillFx.ringBurst('holy', { x: o.x, z: o.z, radius: 3, count: 16, up: 6 });
        this.#removeSeraphOrb(j, false);
      }
      o.y = 2.6 + Math.sin(o.t * 2 + o.phase) * 0.45;
      o.group.position.set(o.x, o.y, o.z);
      const pulse = 1 + Math.sin(o.t * 5 + o.phase) * 0.08;
      o.halo.scale.setScalar(6.4 * pulse);
    }
  }

  #clearSeraphOrbs() {
    for (const o of this.seraphOrbs) {
      this.scene.remove(o.group);
      for (const m of o.mats) m.dispose?.();
    }
    this.seraphOrbs.length = 0;
  }

  /** 天使分身：一分为三，只有带金色核心的真身能被武器打中 */
  #beginClones(skill, info, authoritative) {
    const b = this.boss;
    this.#clearSeraphClones();
    if (!b || !b.model) return;
    const n = Math.max(1, skill.cloneCount || 2);
    const radius = 13;
    const baseA = Math.random() * Math.PI * 2;
    const echoes = [];
    for (let i = 0; i < n; i++) {
      const a = baseA + (i / n) * Math.PI * 2;
      const x = b.pos.x + Math.cos(a) * radius;
      const z = b.pos.z + Math.sin(a) * radius;
      const wrap = new THREE.Group();
      const rep = cloneSkinned(b.model);
      const mats = [];
      rep.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.frustumCulled = false;
        const tint = (m) => {
          const c = m.clone();
          c.transparent = true;
          c.opacity = 0.52;
          c.depthWrite = false;
          if (c.emissive) {
            c.emissive.setHex(0xffb020);
            c.emissiveIntensity = 1.1;
          }
          mats.push(c);
          return c;
        };
        o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
      });
      wrap.position.set(x, b.group.position.y, z);
      wrap.rotation.y = b.heading;
      wrap.add(rep);
      this.scene.add(wrap);
      echoes.push({
        wrap, mats, x, z, life: 0,
        maxLife: skill.cloneLife || 4.2,
      });
      this.skillFx.ringBurst('holy', { x, z, radius: 6, count: 26, up: 8 });
      this.fx?.play('fxHerald', x, 2.2, z, 1.1);
    }
    this.seraphClones = {
      echoes, t: 0, maxLife: skill.cloneLife || 4.2,
      attackDelay: skill.attackDelay || 2.2, attacked: false,
      skill, authoritative,
    };
    this.opts.onToast?.(skill.toast || '✦ 天使分身！只有带金色核心的真身能被击中');
  }

  #updateSeraphClones(dt) {
    const c = this.seraphClones;
    if (!c) return;
    c.t += dt;
    const k = Math.min(1, c.t / Math.max(0.001, c.maxLife));
    // 星辉罗盘生效时把金色分身压得更淡，真身头顶有光柱，一眼认出
    const dim = this.compassT > 0 ? 0.32 : 1;
    for (const e of c.echoes) {
      for (const m of e.mats) m.opacity = 0.52 * (1 - k * 0.55) * dim;
      if (e.wrap) e.wrap.position.y = (this.boss?.group.position.y || 0)
        + Math.sin(c.t * 2.2 + e.x) * 0.18;
    }
    // 到点：三个天使同时横扫（真身 + 分身）
    if (!c.attacked && c.t >= c.attackDelay) {
      c.attacked = true;
      const centers = [{ x: this.boss?.pos.x || 0, z: this.boss?.pos.z || 0 }]
        .concat(c.echoes.map((e) => ({ x: e.x, z: e.z })));
      const h = Math.max(3, (this.boss?.def.height || 8) * 0.62);
      for (const p of centers) {
        this.skillFx.cone('holy', {
          x: p.x, y: h, z: p.z, dx: 0, dz: 1, angle: 360, range: 11, duration: 0.5,
        });
        this.skillFx.ringBurst('holy', { x: p.x, z: p.z, radius: 11, count: 34, up: 8 });
        this.fx?.play('fxSwordSacred', p.x, h, p.z, 1.25);
      }
      this.#shakeCamera(0.75);
      if (c.authoritative) {
        const r = c.skill.radius || 10;
        const hits = [];
        for (const p of this.players.values()) {
          if (!p.alive || p.invuln > 0) continue;
          const hull = bossHitRadius(p, 0.12);
          const hit = centers.some((p2) => Math.hypot(p.boat.pos.x - p2.x, p.boat.pos.z - p2.z) <= r + hull);
          if (!hit) continue;
          const dealt = this.#damagePlayer(p.id, (c.skill.damage || 18) * (this.boss?.damageScale || 1), {
            awayFrom: { x: p.boat.pos.x, z: p.boat.pos.z },
            source: skillSource(c.skill), hitKind: 'spin', knockback: false,
          });
          if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(c.skill) });
        }
        if (hits.length) this.net?.send({ t: 'bossHit', hits });
      }
    }
    if (c.t >= c.maxLife) this.#clearSeraphClones();
  }

  #clearSeraphClones() {
    const c = this.seraphClones;
    if (!c) return;
    for (const e of c.echoes) {
      this.scene.remove(e.wrap);
      for (const m of e.mats) m.dispose?.();
    }
    this.seraphClones = null;
  }

  /** 破幻：玩家打中真身时，分身立刻消散并让 BOSS 破韧 1.5 秒 */
  #breakSeraphClones() {
    if (!this.seraphClones) return;
    const b = this.boss;
    this.#clearSeraphClones();
    if (b) {
      b.staggerTimer = Math.max(b.staggerTimer || 0, 1.5);
      b.stagger = b.staggerMax || b.stagger;
    }
    this.skillFx.ringBurst('holy', {
      x: b?.pos.x || 0, z: b?.pos.z || 0, radius: 14, count: 70, up: 12,
    });
    this.fx?.play('fxHoly1', b?.pos.x || 0, 3.2, b?.pos.z || 0, 1.8);
    this.#shakeCamera(0.8);
    this.opts.onToast?.('✦ 破幻！打中真身，分身消散并破韧 1.5 秒');
  }

  /** 圣光回廊：两个反向旋转的金色巨环，各留一个缺口 */
  #beginSeraphRings(skill, info) {
    this.#clearSeraphRings();
    const b = this.boss;
    if (!b) return;
    const radii = skill.ringRadii || [26, 38];
    const band = skill.band || 3.4;
    const gap = THREE.MathUtils.degToRad(skill.gapDeg || 80);
    const duration = skill.duration || 4.2;
    const spins = skill.spins || [0.55, -0.45];
    radii.forEach((r, i) => {
      const geo = bandGeometry(Math.max(0.5, r - band), r + band, 128, 1, 0, Math.PI * 2 - gap);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffd76a : 0xfff0bc,
        transparent: true, opacity: 0.5, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending,
      });
      const mesh = runeBand(geo, mat);
      mesh.position.set(b.pos.x, 1.15, b.pos.z);
      mesh.rotation.y = Math.random() * Math.PI * 2;
      mesh.renderOrder = 3;
      this.scene.add(mesh);
      this.seraphRings.push({
        skill, r, band, gap, duration, t: 0,
        spin: spins[i] ?? 0.5, rot: mesh.rotation.y, mesh, mat,
      });
    });
    this.opts.onToast?.(skill.toast || '✦ 圣光回廊！找缺口穿过双环');
  }

  #updateSeraphRings(dt) {
    if (!this.seraphRings.length) return;
    const b = this.boss;
    const TAU = Math.PI * 2;
    // 每次命中的共享冷却（同一艘船 0.45 秒内只吃一次环）
    if (this.seraphRingHitCd.size) {
      for (const [k, t] of this.seraphRingHitCd) {
        if (t - dt <= 0) this.seraphRingHitCd.delete(k);
        else this.seraphRingHitCd.set(k, t - dt);
      }
    }
    for (let i = this.seraphRings.length - 1; i >= 0; i--) {
      const ring = this.seraphRings[i];
      ring.t += dt;
      if (b) ring.mesh.position.set(b.pos.x, waveHeight(b.pos.x, b.pos.z, b.bobT) + 1.15, b.pos.z);
      ring.rot += ring.spin * dt;
      ring.mesh.rotation.y = ring.rot;
      ring.mat.opacity = 0.4 + Math.sin(ring.t * 4) * 0.08;
      // 沿环撒金色火星
      if (Math.random() < 0.55) {
        const a = Math.random() * TAU;
        this.skillFx.sparks({
          x: ring.mesh.position.x + Math.cos(a) * ring.r,
          y: ring.mesh.position.y + 0.4,
          z: ring.mesh.position.z + Math.sin(a) * ring.r,
          color: 0xffe08a, count: 2, up: 2.5, spread: 2.5,
        });
      }
      if (b && this.isHost) {
        for (const p of this.players.values()) {
          if (!p.alive || p.invuln > 0) continue;
          const key = `${i}:${p.id}`;
          if ((this.seraphRingHitCd.get(key) || 0) > 0) continue;
          const dx = p.boat.pos.x - b.pos.x;
          const dz = p.boat.pos.z - b.pos.z;
          const dist = Math.hypot(dx, dz);
          const hull = bossHitRadius(p);
          if (Math.abs(dist - ring.r) > ring.band + hull * 0.3) continue;
          // RingGeometry 的 theta 从 +X 起、rotateX 后落到 -Z；网格绕 Y 转 rot 后：
          // 世界角 φ = -θ - rot，反解 θ 判断是否落在缺口里。
          const phi = Math.atan2(dz, dx);
          let theta = ((-phi - ring.rot) % TAU + TAU) % TAU;
          if (theta > TAU - ring.gap) continue;   // 在缺口里 = 安全
          const dealt = this.#damagePlayer(p.id, (ring.skill.damage || 7) * (this.boss?.damageScale || 1), {
            awayFrom: { x: b.pos.x, z: b.pos.z },
            source: skillSource(ring.skill), hitKind: 'spin', knockback: false,
          });
          if (dealt <= 0) continue;
          this.seraphRingHitCd.set(key, ring.skill.tickInterval || 0.45);
          this.net?.send({
            t: 'bossHit', hits: [{ id: p.id, dmg: dealt, src: skillSource(ring.skill) }],
          });
        }
      }
      if (ring.t >= ring.duration) {
        this.scene.remove(ring.mesh);
        ring.mesh.geometry.dispose?.();
        ring.mat.dispose?.();
        this.seraphRings.splice(i, 1);
      }
    }
  }

  #clearSeraphRings() {
    for (const ring of this.seraphRings) {
      this.scene.remove(ring.mesh);
      ring.mesh.geometry.dispose?.();
      ring.mat.dispose?.();
    }
    this.seraphRings.length = 0;
    this.seraphRingHitCd.clear();
  }

  /** 圣痕·分摊：点名 2 人，3 秒后 10m 爆炸，靠近队友会提前引爆 */
  #beginBrands(skill, info, authoritative) {
    this.#clearSeraphBrands();
    const ids = (info.brandIds && info.brandIds.length)
      ? info.brandIds
      : (authoritative ? this.#pickBrandTargets(skill) : []);
    if (!ids.length) return;
    for (const id of ids) {
      const p = this.players.get(id);
      if (!p?.alive) continue;
      this.fx?.playAttached(`seraphBrand:${id}`, 'fxMagic2Holy', () => ({
        x: p.boat.pos.x, y: 0.5, z: p.boat.pos.z,
      }), { life: skill.delay || 3, scale: 0.5, loop: true });
      this.seraphBrands.push({
        id, t: 0, delay: skill.delay || 3, skill, detonated: false,
      });
    }
    this.opts.onToast?.(skill.toast || '✦ 圣痕·分摊！被标记者 3 秒后爆炸');
  }

  #detonateBrand(brand, damageScale = 1) {
    if (brand.detonated) return;
    brand.detonated = true;
    const p = this.players.get(brand.id);
    const x = p?.boat.pos.x ?? 0;
    const z = p?.boat.pos.z ?? 0;
    const skill = brand.skill;
    this.fx?.stopAttached?.(`seraphBrand:${brand.id}`);
    this.fx?.play('fxLightningStrike', x, 4, z, 1.5);
    this.fx?.play('fxHolySandstorm', x, 1.6, z, 1.4);
    this.skillFx.pillar('holy', { x, z, radius: 5, height: 16, duration: 0.8 });
    this.skillFx.ringBurst('holy', {
      x, z, radius: skill.radius || 10, count: 56, up: 7,
    });
    this.#shakeCamera(0.85);
    if (!this.isHost) return;
    const hits = [];
    for (const q of this.players.values()) {
      if (!q.alive || q.invuln > 0) continue;
      const hull = bossHitRadius(q, 0.12);
      if (Math.hypot(q.boat.pos.x - x, q.boat.pos.z - z) > (skill.radius || 10) + hull) continue;
      const base = q.id === brand.id ? (skill.damage || 34) : (skill.splitDamage || 16);
      const dealt = this.#damagePlayer(q.id, base * damageScale * (this.boss?.damageScale || 1), {
        awayFrom: { x, z }, source: skillSource(skill), hitKind: 'burn',
      });
      if (dealt > 0) hits.push({ id: q.id, dmg: dealt, src: skillSource(skill) });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  #updateBrands(dt) {
    if (!this.seraphBrands.length) return;
    for (const brand of this.seraphBrands) {
      if (brand.detonated) continue;
      brand.t += dt;
    }
    // 两个人靠太近：提前引爆（分摊伤害），避免站一起硬吃两发满伤
    for (let i = 0; i < this.seraphBrands.length; i++) {
      const a = this.seraphBrands[i];
      const pa = this.players.get(a.id);
      if (!pa?.alive || a.detonated) continue;
      for (let j = i + 1; j < this.seraphBrands.length; j++) {
        const b2 = this.seraphBrands[j];
        const pb = this.players.get(b2.id);
        if (!pb?.alive || b2.detonated) continue;
        const chain = a.skill.chainRadius || 5;
        if (Math.hypot(pa.boat.pos.x - pb.boat.pos.x, pa.boat.pos.z - pb.boat.pos.z) > chain) continue;
        this.#detonateBrand(a, 0.6);
        this.#detonateBrand(b2, 0.6);
        this.opts.onToast?.('✦ 圣痕提前引爆！两个人靠太近了');
      }
    }
    for (const brand of this.seraphBrands) {
      if (!brand.detonated && brand.t >= brand.delay) this.#detonateBrand(brand, 1);
    }
    this.seraphBrands = this.seraphBrands.filter((b) => !b.detonated);
  }

  #clearSeraphBrands() {
    for (const brand of this.seraphBrands) {
      this.fx?.stopAttached?.(`seraphBrand:${brand.id}`);
    }
    this.seraphBrands.length = 0;
  }

  #updateSeraphSkills(dt) {
    this.#updateSeraphOrbs(dt);
    this.#updateSeraphClones(dt);
    this.#updateSeraphRings(dt);
    this.#updateBrands(dt);
    this.#updateSeraphFlight(dt);
    if (this.seraphSealT > 0) this.seraphSealT = Math.max(0, this.seraphSealT - dt);
  }

  /** 升天圣裁的飞行曲线：0→20m 快速拔高 → 悬停 → 砸落归零 */
  #updateSeraphFlight(dt) {
    const f = this.seraphFlight;
    if (!f) return;
    const b = this.boss;
    if (!b) { this.seraphFlight = null; return; }
    f.t += dt;
    const up = Math.max(0.25, f.rise);
    const fallStart = Math.max(up + 0.2, f.lift - 0.32);
    const fallDur = Math.max(0.22, f.lift - fallStart);
    let y;
    if (f.t < up) {
      const u = f.t / up;
      y = f.height * (1 - (1 - u) * (1 - u));          // easeOut
    } else if (f.t < fallStart) {
      y = f.height;
    } else if (f.t < f.lift) {
      const u = (f.t - fallStart) / fallDur;
      y = f.height * (1 - u * u);                       // easeIn 俯冲砸下
    } else {
      b.hopY = 0;
      b.flightY = 0;
      this.seraphFlight = null;
      return;
    }
    b.hopY = y;
    // 客机：Boss.update 每帧会重置 hopY，用 flightY 单独保存一份飞行高度
    b.flightY = y;
  }

  /** 关掉第六关的所有机制实体（BOSS 死亡 / 换关 / 重开都要调用） */
  #clearSeraphSkills() {
    this.#clearSeraphOrbs();
    this.#clearSeraphClones();
    this.#clearSeraphRings();
    this.#clearSeraphBrands();
    this.seraphFlight = null;
    if (this.boss) { this.boss.hopY = 0; this.boss.flightY = 0; }
    for (const p of this.players.values()) this.fx?.stopAttached?.(`seraphSeal:${p.id}`);
    this.seraphSealT = 0;
  }

  /**
   * 裂地雷锤：BOSS 已经跳到 info 落点，落地瞬间结算两段主伤害，
   * 再排一次 0.5 秒后的余波（逼玩家跑出红圈后继续往外冲）。
   * authoritative = false 时（客机）只放演出，绝不碰 #damagePlayer。
   */
  #resolveSlamSkill(skill, info, authoritative) {    const b = this.boss;
    if (!b) return;
    const inner = skill.radius || 9;
    const outer = skill.outerRadius || 22;
    const h = Math.max(3, b.def.height || 7);
    // 落地：雷柱 + 两圈地裂粒子（内圈更密，外圈更散）
    this.fx?.play(skill.hitFx || 'fxBoltStorm', info.x, 3.0, info.z, skill.hitFxScale ?? 1.3);
    this.skillFx.bolt({ x: info.x, z: info.z, height: 30 });
    this.skillFx.ringBurst('thunder', { x: info.x, z: info.z, radius: outer, count: 70, up: 9 });
    this.skillFx.ringBurst('thunder', { x: info.x, z: info.z, radius: inner, count: 34, up: 15 });
    this.skillFx.pillar('thunder', {
      x: info.x, z: info.z, radius: inner * 0.55, height: h * 1.6, duration: 0.9,
    });
    this.#shakeCamera(1.15);
    this.hitStop = Math.max(this.hitStop, 0.07);
    if (authoritative) this.opts.onToast?.('⚡ 裂地雷锤！继续往外跑，余波还在扩散');
    // 余波：0.45 秒后扫第二圈，站在外圈边缘不动也会被补一刀
    this.delayedHits.push({
      kind: 'slamWave', skill, x: info.x, z: info.z, t: 0,
      delay: skill.waveDelay ?? 0.45, authoritative,
    });
    if (!authoritative) return;
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      // 弹射器腾空：跳劈震地打不到空中的船（这是弹射器阵的核心收益）
      if (this.#airDodges(p, 'slam')) continue;
      // 下车角色起跳可躲：裂地雷锤 / 双拳砸海是贴地三段冲击（中心/外圈/余波都按空中跳过）
      if (p.onFoot && p.footY > FOOT_GROUND_Y + 0.55) continue;
      const hull = bossHitRadius(p, 0.12);
      const d = Math.hypot(p.boat.pos.x - info.x, p.boat.pos.z - info.z);
      let dmg = 0;
      // 中心 42 / 外圈 30：同一帧按距离只取一档，不叠加
      if (d <= inner + hull) dmg = skill.damage;
      else if (d <= outer + hull) dmg = skill.outerDamage ?? skill.damage * 0.7;
      if (dmg <= 0) continue;
      const dealt = this.#damagePlayer(p.id, dmg * this.boss.damageScale, {
        awayFrom: { x: info.x, z: info.z },
        source: skillSource(skill),
        hitKind: skill.hitKind || 'launched',
      });
      if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  /**
   * 龙鳞骤雨：BOSS 腾空后把鳞片泼向整片区域。
   * 落点用「黄金角螺旋」确定性生成 —— 主机广播只带区域中心，客机用同一套算式
   * 复算出完全一致的散点，所以这套连打不需要额外同步消息。
   * 每片鳞按 spotDelay 依次落地（一次性事件走 delayedHits），而不是瞬间全屏扣血，
   * 这样玩家能看到“雨一片片砸下来”，也留出了反应/脱离的时间。
   */
  #resolveRainSkill(skill, info, authoritative) {
    const count = Math.max(6, skill.spotCount || 12);
    const area = skill.radius || 24;
    const x0 = Number.isFinite(info?.x) ? info.x : (this.boss?.pos.x ?? 0);
    const z0 = Number.isFinite(info?.z) ? info.z : (this.boss?.pos.z ?? 0);
    if (authoritative) this.rainHitCd.clear();
    // 整片区域的“天降火雨”演出 + 一圈外缘涟漪，让人一眼看出整块区域都在下
    this.fx?.play('fxScaleRain', x0, 7, z0, skill.fxScale ?? 2.0);
    this.skillFx.ringBurst('fire', { x: x0, z: z0, radius: area * 0.9, count: 34, up: 2 });
    this.#shakeCamera(0.35);
    const startDelay = skill.startDelay ?? 0.15;
    const spacing = skill.spotDelay ?? 0.085;
    // 陨火龙鳞连袭：多轮龙鳞，每轮旋转 0.9rad 并向圆心收缩 12%，
    // 读起来像一张越收越紧的火网（三波 = 1.6s 的持续压制）。
    const waves = Math.max(1, skill.waves || 1);
    const waveDelay = skill.waveDelay ?? 0.8;
    for (let wv = 0; wv < waves; wv++) {
      const areaW = area * (1 - wv * 0.12);
      const rot = wv * 0.9;
      for (let i = 0; i < count; i++) {
        const a = i * 2.399963 + rot;                  // 黄金角：散点不重叠也不留大空洞
        const r = areaW * Math.sqrt((i + 0.5) / count); // sqrt 分布 = 圆内均匀铺满
        this.delayedHits.push({
          kind: 'scaleHit',
          skill,
          x: x0 + Math.cos(a) * r,
          z: z0 + Math.sin(a) * r,
          t: 0,
          delay: startDelay + wv * waveDelay + i * spacing,
          radius: skill.spotRadius || 4.2,
          authoritative,
        });
      }
    }
  }

  /** 单片龙鳞落地：落点火阵 + 爆燃，主机再对半径内的船结算一次伤害 */
  #resolveScaleHit(d) {
    const skill = d.skill;
    const radius = d.radius || 4.2;
    this.fx?.play('fxFireRune', d.x, 0.35, d.z, Math.max(1.4, radius * 0.45));
    this.fx?.play('fxFireBurst', d.x, 1.2, d.z, 1.2);
    if (!d.authoritative) return;
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      // 同一轮骤雨里每个玩家 0.4 秒内只吃一次：落点密集，不然一次连中三四片直接沉船
      if ((this.rainHitCd.get(p.id) || 0) > 0) continue;
      const hull = bossHitRadius(p, 0.12);
      if (Math.hypot(p.boat.pos.x - d.x, p.boat.pos.z - d.z) > radius + hull) continue;
      const dealt = this.#damagePlayer(
        p.id,
        skill.damage * this.boss.damageScale,
        { awayFrom: { x: d.x, z: d.z }, source: skillSource(skill), hitKind: skill.hitKind || null },
      );
      if (dealt <= 0) continue;
      this.rainHitCd.set(p.id, SKILL_HIT_CD);
      hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  #updateDelayedHits(dt) {
    // 多落点共享的命中冷却（龙鳞骤雨）
    if (this.rainHitCd.size) {
      for (const [id, t] of this.rainHitCd) {
        if (t - dt <= 0) this.rainHitCd.delete(id);
        else this.rainHitCd.set(id, t - dt);
      }
    }
    for (let i = this.delayedHits.length - 1; i >= 0; i--) {
      const d = this.delayedHits[i];
      d.t += dt;
      if (d.t < d.delay) continue;
      this.delayedHits.splice(i, 1);
      if (d.kind === 'slamWave') this.#resolveSlamWave(d);
      else if (d.kind === 'lavaWave') this.#startLavaWave(d.skill, d.x, d.z, d.heading);
      else if (d.kind === 'scaleHit') this.#resolveScaleHit(d);
      else if (d.kind === 'diveHit') this.#resolveDiveHit(d);
      else if (d.kind === 'grabSlam') this.#resolveGrabSlam(d);
      else if (d.kind === 'whaleBubble' && d.minion?.alive) this.#spawnBubbles(d.minion, d.targetId);
    }
  }

  /** 跳劈余波：从落点向外扩的一圈雷光，圈内再吃一段伤害 */
  #resolveSlamWave(d) {
    const skill = d.skill;
    const radius = skill.waveRadius || 30;
    this.skillFx.shockwave('thunder', {
      x: d.x, z: d.z, speed: Math.max(24, radius / 0.35), maxRadius: radius + 2,
    });
    this.skillFx.ringBurst('thunder', { x: d.x, z: d.z, radius, count: 44, up: 4 });
    this.fx?.play('fxArcBolt', d.x, 2.4, d.z, 2.2);
    if (!d.authoritative) return;
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      // 弹射器腾空：跳劈余波同样贴地扩散，空中不结算
      if (this.#airDodges(p, 'slam')) continue;
      // 下车角色起跳同样能躲过余波
      if (p.onFoot && p.footY > FOOT_GROUND_Y + 0.55) continue;
      const hull = bossHitRadius(p, 0.12);
      if (Math.hypot(p.boat.pos.x - d.x, p.boat.pos.z - d.z) > radius + hull) continue;
      const dealt = this.#damagePlayer(
        p.id,
        (skill.waveDamage ?? 18) * this.boss.damageScale,
        { awayFrom: { x: d.x, z: d.z }, source: skillSource(skill) },
      );
      if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
    }
    if (!hits.length) return;
    this.net?.send({ t: 'bossHit', hits });
    this.opts.onToast?.('⚡ 余波扫到！下一次记得跑出红圈再继续跑');
  }

  // ---------- 第一关追加：熔岩龙息扫射 ----------
  // 龙头把火舌从左侧甩到右侧（约 104°），判定跟着火舌实时转。
  // 视觉 = 每 0.14s 沿火舌铺一串 Effekseer 火焰 + SkillFx 锥形火，
  // 扫完在火舌中心线上留两片熔岩（沿用 HAZARD_ZONE.lava），完成“燃烧带”收尾。
  #beginFlameSweep(skill, info, authoritative) {
    this.#clearFlameSweep();
    const b = this.boss;
    const heading = Number.isFinite(info?.heading) ? info.heading : (b?.heading || 0);
    const sweep = THREE.MathUtils.degToRad(skill.sweepDeg || 100);
    const dur = Math.max(0.6, skill.duration || 1.5);
    this.flameSweep = {
      skill, authoritative, t: 0, duration: dur,
      from: heading - sweep / 2, to: heading + sweep / 2, angle: heading - sweep / 2,
      originX: b?.pos?.x || 0, originZ: b?.pos?.z || 0,
      nextVisual: 0, nextTick: 0, hitCd: new Map(),
    };
    // 扫射期间定身：喷火时龙头不能一边扭一边飘，否则火舌起点会和身体脱节
    this.bossStatus.root = Math.max(this.bossStatus.root || 0, dur + 0.15);
    this.#shakeCamera(0.25);
    this.opts.onToast?.(skill.toast || '🔥 龙息扫射！火舌会左右横扫');
  }

  #clearFlameSweep() {
    this.flameSweep = null;
  }

  #updateFlameSweep(dt) {
    const s = this.flameSweep;
    if (!s) return;
    s.t += dt;
    const k = Math.min(1, s.t / s.duration);
    // 平滑左右甩头（sin 缓动比线性更像“甩”而不是“转”
    const ease = 0.5 - 0.5 * Math.cos(Math.PI * k);
    s.angle = s.from + (s.to - s.from) * ease;

    const b = this.boss;
    const bow = (b?.def?.radius || 5) * 0.8;
    const ox = s.originX + Math.sin(s.angle) * bow;
    const oz = s.originZ + Math.cos(s.angle) * bow;
    const dx = Math.sin(s.angle);
    const dz = Math.cos(s.angle);
    const reach = s.skill.range || 28;

    // 视觉：沿火舌铺三团火（近/中/远），读起来是一条持续喷射的火柱
    if (s.t >= s.nextVisual) {
      s.nextVisual = s.t + 0.14;
      for (const f of [0.4, 0.72, 1]) {
        this.fx?.play('fxFireBand', ox + dx * reach * f, 1.6, oz + dz * reach * f, 1.1 + f * 0.5);
      }
      this.skillFx?.cone('fire', {
        x: ox, y: 2.0, z: oz, dx, dz, angle: s.skill.angle || 72,
        range: reach, duration: 0.2,
      });
    }

    // 判定：每 0.26s 结算一次，同一个玩家 0.55s 内最多吃一次
    if (s.authoritative && s.t >= s.nextTick) {
      s.nextTick = s.t + 0.26;
      const half = THREE.MathUtils.degToRad(s.skill.angle || 72) / 2;
      const hits = [];
      for (const p of this.players.values()) {
        if (!p.alive || p.invuln > 0) continue;
        if (this.#airDodges(p, 'wave')) continue;
        const cd = s.hitCd.get(p.id) || 0;
        if (s.t < cd) continue;
        const rx = p.boat.pos.x - ox;
        const rz = p.boat.pos.z - oz;
        const d = Math.hypot(rx, rz);
        if (d > reach + 2 || d < 0.001) continue;
        const dot = (rx * dx + rz * dz) / d;
        if (Math.acos(THREE.MathUtils.clamp(dot, -1, 1)) > half) continue;
        s.hitCd.set(p.id, s.t + 0.55);
        const dealt = this.#damagePlayer(p.id, (s.skill.damage || 12) * this.boss.damageScale, {
          awayFrom: { x: ox, z: oz }, source: skillSource(s.skill),
        });
        if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(s.skill) });
      }
      if (hits.length) this.net?.send({ t: 'bossHit', hits });
    }

    if (s.t >= s.duration) {
      // 收尾：沿扫射中线留两片熔岩（主机/客户端都铺视觉，伤害由主机结算）
      const n = Math.max(0, s.skill.residue ?? 2);
      for (let i = 1; i <= n; i++) {
        const f = 0.35 + (i - 1) * 0.35;
        this.#addHazardZone(s.originX + dx * reach * f, s.originZ + dz * reach * f, 'lava');
      }
      this.#clearFlameSweep();
    }
  }

  // ---------- 第一关追加：双段俯冲 ----------
  // 红圈在预警后半段锁定（Boss.js 的 track），锁定后在这里连砸两次：
  // 第一段半径 12m，第二段半径 18m 且延迟 0.62s —— 玩家躲开第一下后
  // 如果只是往旁边挪一点，仍会被第二圈的边缘扫到；正确解法是锁定后立刻拉开距离。
  #resolveDiveCombo(skill, info, authoritative) {
    const x = Number.isFinite(info?.x) ? info.x : (this.boss?.pos.x || 0);
    const z = Number.isFinite(info?.z) ? info.z : (this.boss?.pos.z || 0);
    this.#resolveDiveHit({
      skill, x, z, authoritative, first: true,
      radius: skill.radius || 12, damage: skill.damage ?? 24,
    });
    this.delayedHits.push({
      kind: 'diveHit', skill, x, z, t: 0, authoritative, first: false,
      delay: skill.secondDelay ?? 0.62,
      radius: skill.secondRadius || (skill.radius || 12) * 1.45,
      damage: skill.secondDamage ?? (skill.damage ?? 24) * 0.7,
    });
  }

  #resolveDiveHit(d) {
    const skill = d.skill;
    const radius = d.radius;
    const gf = skill.groundFx || {};
    this.fx?.play(gf.fx || 'fxMeteor', d.x, gf.y ?? 1.2, d.z,
      (gf.scale ?? 1.35) * (d.first ? 1 : 1.3));
    this.skillFx.ringBurst('fire', {
      x: d.x, z: d.z, radius, count: d.first ? 46 : 64, up: 5,
    });
    this.skillFx.shockwave('fire', { x: d.x, z: d.z, speed: 30, maxRadius: radius + 4 });
    if (d.first) {
      this.#shakeCamera(0.5);
    } else {
      this.#shakeCamera(0.8);
      this.fx?.play('fxWaterImpact', d.x, 2.2, d.z, 1.6);
    }
    if (!d.authoritative) return;
    const hits = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      // 弹射器腾空可以躲开贴地冲击
      if (this.#airDodges(p, 'slam')) continue;
      const hull = bossHitRadius(p, 0.12);
      if (Math.hypot(p.boat.pos.x - d.x, p.boat.pos.z - d.z) > radius + hull) continue;
      const dealt = this.#damagePlayer(p.id, d.damage * (this.boss?.damageScale || 1), {
        awayFrom: { x: d.x, z: d.z }, source: skillSource(skill),
      });
      if (dealt > 0) hits.push({ id: p.id, dmg: dealt, src: skillSource(skill) });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
    if (!d.first) this.opts.onToast?.('🌋 第二段俯冲落地！锁定点附近还在烧');
  }

  // ---------- 全屏大招的安全柱 ----------

  #spawnSafePillar(x, z, radius) {
    this.#clearSafePillar();
    const h = 46;
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x74e0ff, transparent: true, opacity: 0.4,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const geo = new THREE.CylinderGeometry(radius * 0.42, radius * 0.62, h, 24, 1, true);
    geo.translate(0, h / 2, 0);
    const column = new THREE.Mesh(geo, mat);
    group.add(column);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xbdf6ff, transparent: true, opacity: 0.8,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const ringA = runeBand(bandGeometry(radius - 0.7, radius, 64), ringMat);
    ringA.rotation.x = -Math.PI / 2;
    ringA.position.y = 0.35;
    group.add(ringA);
    const ringB = runeBand(bandGeometry(radius * 0.36, radius * 0.46, 48), ringMat.clone());
    ringB.rotation.x = -Math.PI / 2;
    ringB.position.y = 1.1;
    group.add(ringB);
    this.scene.add(group);
    this.safePillar = { x, z, radius, group, mat, ringA, ringB, t: 0 };
  }

  #updateSafePillar(dt) {
    const p = this.safePillar;
    if (!p) return;
    p.t += dt;
    p.mat.opacity = 0.28 + Math.sin(p.t * 6) * 0.12;
    p.ringA.rotation.z += dt * 0.8;
    p.ringB.rotation.z -= dt * 1.6;
    p.group.position.y = Math.sin(p.t * 2.2) * 0.3;
    // 本地船站在柱内：每隔半秒补一圈护盾光，告诉玩家“这里安全”
    p.shieldT = (p.shieldT || 0) + dt;
    if (p.shieldT >= 0.5) {
      p.shieldT = 0;
      const me = this.players.get(this.myId);
      if (me?.alive
        && Math.hypot(me.boat.pos.x - p.x, me.boat.pos.z - p.z) <= p.radius + 1.6) {
        this.skillFx.ringBurst('ice', {
          x: me.boat.pos.x, z: me.boat.pos.z, radius: 4.2, count: 8, up: 2,
        });
      }
    }
  }

  #clearSafePillar() {
    const p = this.safePillar;
    this.safePillar = null;
    if (!p) return;
    this.scene.remove(p.group);
    p.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      o.material?.dispose?.();
    });
  }


  /** 推进所有持续伤害窗口 */
  #updateHazards(dt) {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const hz = this.hazards[i];
      hz.t += dt;
      for (const [id, left] of hz.hitCd) {
        if (left > 0) hz.hitCd.set(id, left - dt);
      }
      while (hz.next <= hz.t) {
        hz.next += SKILL_DPS_INTERVAL;
        this.#applySkillTick(hz.skill, hz.info, SKILL_DPS_TICK, hz.hitCd);
      }
      if (hz.t >= SKILL_DPS_WINDOW || (this.storm?.final === 'counter' && hz.info.lastCharge)) this.hazards.splice(i, 1);
    }
  }

  // ---------- 周期性落雷（第 2 关起，独立于 BOSS 自己的技能） ----------

  #thunderInterval() {
    // 海克斯抽到「静电场」时，第 1 关也开落雷
    if (this.ruleStage < BOSS_THUNDER.fromStage && !this.#hexHas('thunder')) return Infinity;
    return BOSS_THUNDER.interval[this.ruleStage] ?? 12;
  }

  /** 落点：离 BOSS 最远的活人（逼玩家不能一直挂在外圈）；都躺了就跳过这一发 */
  #farthestPlayer() {
    let best = null;
    let bd = -1;
    for (const p of this.#stealthTargets()) {
      const d = Math.hypot(p.boat.pos.x - this.boss.pos.x, p.boat.pos.z - this.boss.pos.z);
      if (d > bd) { bd = d; best = p; }
    }
    return best;
  }

  #updateThunder(dt) {
    if (this.phase !== 'fight') return;
    if (this.realm?.active && !this.thunderWarn) return;
    if (this.storm && (this.storm.phase === 1 || this.storm.phase === 4 || this.mech) && !this.thunderWarn) return;
    if ((this.ruleStage >= BOSS_THUNDER.fromStage || this.#hexHas('thunder')) && this.isHost) {
      this.thunderT -= dt;
      if (this.thunderT <= 0) {
        this.thunderT = this.#thunderInterval();
        const target = this.#farthestPlayer();
        if (target) {
          this.#showThunderWarn(target.boat.pos.x, target.boat.pos.z);
          this.net?.send({ t: 'bossThunder', x: target.boat.pos.x, z: target.boat.pos.z });
        }
      }
    }
    const warn = this.thunderWarn;
    if (!warn) return;
    warn.t += dt;
    const k = Math.min(1, warn.t / warn.dur);
    warn.ring.material.opacity = 0.58 + k * 0.42;
    warn.ring.rotation.z = k * 0.65;
    if (warn.t >= warn.dur) {
      const { x, z } = warn;
      this.#clearThunder();
      this.#strikeThunder(x, z);
    }
  }

  /** 地面红色预警圈：默认 1.6 秒后落雷（第三关拉长、第四关压缩到不足 1 秒） */
  #showThunderWarn(x, z) {
    this.#clearThunder();
    const r = BOSS_THUNDER.radius;
    const dur = Math.max(0.45, BOSS_THUNDER.telegraph * (this.boss?.telegraphScale || 1));
    const ring = decal(r, 'omen', 0xff2a1a, 0.7);
    ring.position.set(x, 0.1, z);
    ring.frustumCulled = false;
    this.scene.add(ring);
    this.thunderWarn = { x, z, t: 0, dur, ring };
  }

  #clearThunder() {
    if (!this.thunderWarn) return;
    this.scene.remove(this.thunderWarn.ring);
    this.thunderWarn.ring.geometry.dispose();
    this.thunderWarn.ring.material.dispose();
    this.thunderWarn = null;
  }

  /** 落雷命中：范围伤害 + 限速。演出两端各放一遍，伤害/限速只由主机结算 */
  #strikeThunder(x, z) {
    // 从天而降的那一道（ef_lightning02），程序化 bolt 继续负责贴地的强光
    this.fx?.play('fxArcBolt', x, 6, z, 3.2);
    this.skillFx.bolt({ x, z, height: 30 });
    this.skillFx.ringBurst('thunder', { x, z, radius: BOSS_THUNDER.radius + 2, count: 44 });
    this.#shakeCamera(0.5);
    // 客机的预警圈走完倒计时也会到这里：只播落雷演出，
    // 伤害与限速等主机的 bossHit 下发，否则本机玩家会吃两份伤害。
    if (!this.isHost) return;
    const hits = [];
    // 联动「雷云导体」：半径放大 40%，并在落点留导电区
    const radius = BOSS_THUNDER.radius * (1 + (this.hexMods.thunderRadiusAdd || 0));
    if (this.hexMods.conductT > 0) {
      this.conductZones = this.conductZones || [];
      this.conductZones.push({ x, z, r: radius, t: this.hexMods.conductT, hit: new Set() });
      this.fx.play('fxThunderRing', x, 0.5, z, 0.9);
    }
    for (const p of this.players.values()) {
      if (!p.alive || p.invuln > 0) continue;
      if (Math.hypot(p.boat.pos.x - x, p.boat.pos.z - z) > radius) continue;
      const dealt = this.#damagePlayer(p.id, BOSS_THUNDER.damage * this.boss.damageScale, {
        awayFrom: { x, z },
        source: '⚡ 落雷',
        hitKind: 'shock',
      });
      // 护盾/无敌挡下来的命中不挂减速，和喷火/冲锋的判定口径保持一致
      if (dealt <= 0) continue;
      this.#applySlow(p, BOSS_THUNDER.slowSpeed, BOSS_THUNDER.slowTime);
      hits.push({ id: p.id, dmg: dealt, slow: BOSS_THUNDER.slowTime, src: '⚡ 落雷', kind: 'shock' });
    }
    if (hits.length) this.net?.send({ t: 'bossHit', hits });
  }

  /** 限速：本机直接压；别人的船由对方客户端收到广播后自己压 */
  #applySlow(p, speed, time, label = '⚡ 被雷击', opts = undefined) {
    if (!p || !p.boat) return;
    p.boat.speedCap = speed;
    p.boat.speedCapTimer = Math.max(p.boat.speedCapTimer || 0, time);
    if (p.id === this.myId) {
      this.opts.onToast?.(`${label}！最高速度限制为 ${speed} m/s，持续 ${time} 秒`, opts);
    }
  }

  // ---------- 追踪漩涡（第一关专属） ----------
  // 第一关只有喷火 + 尾扫两个技能，中间空窗太长。这里补一个满场追着人跑的龙卷，
  // 目标挑"对 BOSS 伤害最高"的那艘船：打得越猛越容易被咬，逼玩家边跑边打。
  // 判定由 host 统一做，客机只跟视觉（和落雷同一套口径）。

  #vortexEnabled() {
    if (this.variant === 'hex') {
      // 海克斯必须按「本局打到第几层」判，不能按 ruleStage（那只代表 BOSS 原本属于第几关）：
      // 第 1 关的噬海龙被随机排到第 2~4 层时，会把自己第 1 关自带的追人龙卷一起带过来，
      // 玩家第 2 层就被卷（2026-11-22 用户实测）。这里只认第 5 层起的「追踪漩涡」危险物。
      return this.stage >= HEX_HARD_MECH_MIN_STAGE && this.#hexHas('vortex');
    }
    return BOSS_VORTEX_CHASE.stages.includes(this.ruleStage);
  }

  /** 对 BOSS 伤害最高的活人；全员 0 伤害（刚开局）时退化成列表里第一个活人 */
  #topDamagePlayer() {
    let best = null;
    let bestDmg = -1;
    let firstAlive = null;
    for (const p of this.#stealthTargets()) {
      if (!firstAlive) firstAlive = p;
      const d = this.damageByPlayer.get(p.id) || 0;
      if (d > bestDmg) { bestDmg = d; best = p; }
    }
    return best || firstAlive;
  }

  #clearVortex() {
    this.fx?.stopAttached('bossVortex');
    this.fx?.stopAttached('bossVortexGround');
    this.vortex = null;
  }

  /** 起手：在目标船头前方亮一圈预警，随后龙卷从那里长出来 */
  #startVortexWarn() {
    const target = this.#topDamagePlayer();
    if (!target) { this.vortexT = BOSS_VORTEX_CHASE.interval; return; }
    const b = target.boat;
    const x = b.pos.x + Math.sin(b.heading) * BOSS_VORTEX_CHASE.spawnAhead;
    const z = b.pos.z + Math.cos(b.heading) * BOSS_VORTEX_CHASE.spawnAhead;
    const dur = Math.max(0.5, BOSS_VORTEX_CHASE.telegraph * (this.boss?.telegraphScale || 1));
    this.#clearVortex();

    this.vortex = {
      phase: 'warn', t: 0, warnDur: dur, x, z,
      targetId: target.id, dur: BOSS_VORTEX_CHASE.duration, tick: 0,
    };
    audio.play('boss_vortex_warn', { gap: 120 });
    this.net?.send({
      t: 'bossVortex', x, z, targetId: target.id,
      dur: BOSS_VORTEX_CHASE.duration, warnDur: dur,
    });
  }

  #updateVortexChase(dt) {
    if (this.realm?.active) return;
    // 不在战斗阶段（结算/暂停/退出）就别留着龙卷在场上飘
    if (this.phase !== 'fight') {
      if (this.vortex) this.#clearVortex();
      return;
    }
    // host 负责招下一个；客机只跟着画
    if (this.isHost && this.#vortexEnabled() && !this.vortex) {
      this.vortexT -= dt;
      if (this.vortexT <= 0) this.#startVortexWarn();
    }
    const v = this.vortex;
    if (!v) return;
    v.t += dt;

    if (v.phase === 'warn') {
      if (v.t >= v.warnDur) {
        v.phase = 'live';
        v.t = 0;
        v.tick = 0;
        // 只保留龙卷本体：起手不再亮地面光圈，避免水面上多出一圈绿色光带
        const life = v.dur > 0 ? v.dur + 0.5 : 0;
        this.fx?.playAttached('bossVortex', 'fxUpdraft', () => ({
          x: v.x, y: BOSS_VORTEX_CHASE.offsetY ?? -1.5, z: v.z,
        }), {
          life, loop: true, scale: BOSS_VORTEX_CHASE.scale,
        });
        this.fx?.playAttached('bossVortexGround', 'fxBigVortex', () => ({ x: v.x, y: 0.4, z: v.z }), {
          life, loop: true, scale: BOSS_VORTEX_CHASE.groundScale,
        });
      }
      return;
    }

    // live：一路追目标（客机追本地看到的船位置，两边基本同步）
    let tgt = this.players.get(v.targetId);
    if (!tgt || !tgt.alive) {
      // 常驻模式会一直活着，目标阵亡就得转火，否则龙卷会停在原地发呆
      v.retryT = (v.retryT ?? 0) - dt;
      if (v.retryT <= 0) {
        v.retryT = BOSS_VORTEX_CHASE.retarget;
        const next = this.#topDamagePlayer();
        if (next) { v.targetId = next.id; tgt = next; }
      }
    }
    if (tgt && tgt.alive) {
      const dx = tgt.boat.pos.x - v.x;
      const dz = tgt.boat.pos.z - v.z;
      const d = Math.hypot(dx, dz) || 1;
      const step = Math.min(d, BOSS_VORTEX_CHASE.chaseSpeed * dt);
      v.x += (dx / d) * step;
      v.z += (dz / d) * step;
    }

    // 咬人：只由 host 结算，每 tickInterval 一次
    if (this.isHost) {
      v.tick -= dt;
      if (v.tick <= 0) {
        v.tick = BOSS_VORTEX_CHASE.tickInterval;
        const hits = [];
        for (const p of this.players.values()) {
          if (!p.alive || p.invuln > 0) continue;
          if (Math.hypot(p.boat.pos.x - v.x, p.boat.pos.z - v.z) > BOSS_VORTEX_CHASE.radius) continue;
          const dealt = this.#damagePlayer(
            p.id,
            BOSS_VORTEX_CHASE.damage * (this.boss?.damageScale || 1),
            { awayFrom: { x: v.x, z: v.z }, source: '🌀 追踪漩涡' },
          );
          if (dealt <= 0) continue;   // 护盾/无敌挡下时不吃减速，和落雷口径一致
          if (p.id === this.myId) audio.play('boss_vortex_hit', { gap: 80 });
          this.#applySlow(p, BOSS_VORTEX_CHASE.slowSpeed, BOSS_VORTEX_CHASE.slowTime, '🌀 被漩涡卷住', { variant: 'scroll' });
          hits.push({ id: p.id, dmg: dealt, slow: BOSS_VORTEX_CHASE.slowTime, slowSpeed: BOSS_VORTEX_CHASE.slowSpeed, label: '🌀 被漩涡卷住', src: '🌀 追踪漩涡' });
        }
        if (hits.length) this.net?.send({ t: 'bossHit', hits });
      }
    }

    // dur=0 是常驻模式，永远不结束
    if (v.dur > 0 && v.t >= v.dur) {
      this.#clearVortex();
      if (this.isHost) this.vortexT = BOSS_VORTEX_CHASE.interval;
    }
  }

  /**
   * 焚风灼膛：把炮膛烧红，sec 秒内按 J 打不出炮弹。
   * 主机结算技能时同时写本地玩家 + 通过 bossHit 的 lock 字段下发，
   * 客机自己收到后再调用一次，两端倒计时一致。
   */
  #lockWeapon(p, sec) {
    if (!p || sec <= 0) return;
    p.weaponLock = Math.max(p.weaponLock || 0, sec);
    if (p.id !== this.myId) return;
    this.weapons.cancelCharge();
    this.fx.play('explosion', p.boat.pos.x, 1.4, p.boat.pos.z, 0.9);
    this.opts.onToast?.(`🔥 炮膛灼烧！J 键封锁 ${Math.round(sec)} 秒，先走位躲开`);
  }

  // ---------- 随机血包 ----------

  /** 从道具箱散布点里挑，避开 BOSS 正面 20m（不然等于白送） */
  #healSpot() {
    const pool = ARENA_ITEM_SPOTS.filter((s) => Math.hypot(s.x, s.z) > 20);
    return pool[Math.floor(Math.random() * pool.length)] || { x: 30, z: 30 };
  }

  #makeHealPack(x, z) {
    const group = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 1.9, 1.9),
      new THREE.MeshStandardMaterial({
        color: 0x2fa864, roughness: 0.5, metalness: 0.2,
        emissive: 0x1f7a44, emissiveIntensity: 0.7,
      }),
    );
    group.add(box);
    // 白色十字：两片薄板，比贴图省事，任何分辨率都清楚
    const crossMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    const bar1 = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.34), crossMat);
    const bar2 = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 1.15), crossMat);
    bar1.position.z = 0.97;
    bar2.position.z = 0.97;
    group.add(bar1, bar2);
    const halo = runeBand(
      bandGeometry(1.9, 2.7, 40),
      new THREE.MeshBasicMaterial({
        color: 0x6bffae, transparent: true, opacity: 0.5,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = -1.3;
    group.add(halo);
    group.position.set(x, 1.9, z);
    this.scene.add(group);
    return { x, z, group, halo, active: true, timer: 0, spin: Math.random() * 6 };
  }

  #buildHealPacks() {
    // 2026-11-14：开局不再摆满 3 个，改成由 #updateHealPacks 每 30 秒刷一个
    this.#clearHealPacks();
    this.healSpawnT = BOSS_HEAL_PACK.first;
  }

  #resetHealPacks() {
    this.#clearHealPacks();
    this.healSpawnT = BOSS_HEAL_PACK.first;
  }

  #spawnHealPack(x, z) {
    if (this.healPacks.length >= BOSS_HEAL_PACK.max) return null;
    const pk = this.#makeHealPack(x, z);
    this.healPacks.push(pk);
    this.fx.play('ring', x, 1.2, z, 1.6);
    return pk;
  }

  #removeHealPack(index) {
    const pk = this.healPacks[index];
    if (!pk) return;
    this.healPacks.splice(index, 1);
    this.scene.remove(pk.group);
    pk.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      o.material?.dispose?.();
    });
  }

  #clearHealPacks() {
    for (const pk of this.healPacks) {
      this.scene.remove(pk.group);
      pk.group.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry?.dispose();
        o.material?.dispose?.();
      });
    }
    this.healPacks = [];
  }

  #updateHealPacks(dt) {
    const me = this.players.get(this.myId);
    // 刷新：只由主机摇点并广播。以前每台机器各自 Math.random() 选点，
    // 联机时两端看到的绿盒子根本不在同一个地方（走过去吃不到）。
    if (this.isHost) {
      this.healSpawnT -= dt;
      if (this.healSpawnT <= 0) {
        // 海克斯：抽到医疗补给 / 规则里的 healRate 会缩短刷新间隔
        const rate = (this.hexMods.healRate || 1) * (this.#hexHas('heal') ? 0.6 : 1);
        this.healSpawnT = BOSS_HEAL_PACK.interval * rate;
        if (this.healPacks.length < BOSS_HEAL_PACK.max) {
          const spot = this.#healSpot();
          if (this.#spawnHealPack(spot.x, spot.z)) {
            this.net?.send({ t: 'healSpawn', x: spot.x, z: spot.z });
            this.opts.onToast?.('💚 医疗包已在场上刷新');
          }
        }
      }
    }
    // 倒序遍历：吃掉一个就把自己从数组里摘掉，场上数量直接反映"还剩几个"
    for (let i = this.healPacks.length - 1; i >= 0; i--) {
      const pk = this.healPacks[i];
      pk.group.rotation.y += dt * 0.9;
      pk.group.position.y = 1.9 + Math.sin(this.stageElapsed * 1.6 + pk.spin) * 0.22;
      pk.halo.material.opacity = 0.35 + Math.sin(this.stageElapsed * 3 + pk.spin) * 0.15;
      if (!me || !me.alive) continue;
      if (Math.hypot(me.boat.pos.x - pk.x, me.boat.pos.z - pk.z) > BOSS_HEAL_PACK.pickupRadius) continue;
      // 自己吃：本地结算 + 广播让别人的场上也消失
      const hpBefore = me.hp;
      me.hp = Math.min(PLAYER_MAX_HP, me.hp + BOSS_HEAL_PACK.heal);
      this.#recordHeal(me.id, me.hp - hpBefore);
      this.#removeHealPack(i);
      this.fx.play('ring', pk.x, 1.2, pk.z, 2.4);
      this.opts.onToast?.('💚 拾取医疗包 +' + BOSS_HEAL_PACK.heal + ' HP');
      this.net?.send({ t: 'healPack', x: pk.x, z: pk.z, by: this.myId });
      // 队伍血量以房主为准：本地回的血必须报上去，否则下一次 party 快照会把它抹掉
      if (!this.isHost && !this.solo) this.net?.send({ t: 'bossHeal', id: this.myId, hp: Math.round(me.hp) });
    }
  }

  // ---------- 火力核心（J 键强化道具，四关通用） ----------

  /**
   * 火力核心刷新点：必须落在玩家真正能走到的位置。
   * 第一阶段 constrainBoat 把玩家锁在「离 BOSS 14~52m」的环内，
   * 而 ARENA_ITEM_SPOTS 的 r=74 外环点在环外——玩家能看到光柱却永远吃不到。
   * 所以改成以 BOSS 当前位置为圆心的中环：8 个方向随机，半径 40m（在可活动环内），
   * 再夹一次场地边界，避免 BOSS 靠近边缘时把核心丢到墙外。
   */
  #coreSpot() {
    const r = Math.min(BOSS_LANE.far - 12, BOSS_FIRE_CORE.minRadius);
    const base = this.boss?.pos || { x: 0, z: 0 };
    const a = Math.floor(Math.random() * 8) * (Math.PI / 4);
    let x = base.x + Math.cos(a) * r;
    let z = base.z + Math.sin(a) * r;
    const limit = this.arena.radius - 10;
    const len = Math.hypot(x, z);
    if (len > limit) {
      x = x * limit / len;
      z = z * limit / len;
    }
    return { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 };
  }

  #makeFireCore(x, z) {
    const group = new THREE.Group();
    const core = crystal(3.2, 'solar');
    // 水面熔金光环：远处也能看到刷新了什么
    const halo = runeBand(
      bandGeometry(1.9, 2.9, 40),
      new THREE.MeshBasicMaterial({
        color: 0xffc24a, transparent: true, opacity: 0.5,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = -1.9;
    // 金色光柱：从水面直冲半空，隔着一整圈竞技场也能看见核心在哪
    // （之前只在原地转一个八面体，玩家跑到外圈根本找不到）
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 1.5, 34, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffc24a, transparent: true, opacity: 0.2,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    beam.position.y = 34 * 0.5 - 2.1;
    const beamCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.4, 34, 8, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xfff0b8, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    beamCore.position.y = beam.position.y;
    group.add(core, halo, beam, beamCore);
    group.position.set(x, 2.1, z);
    this.scene.add(group);

    // ---- 外圈升降铁钉：想吃核心，必须等铁圈落下去再穿过去 ----
    const S = BOSS_FIRE_CORE_SPIKES;
    const spikes = new THREE.Group();
    // 铁圈底座：一根横着的圆环，把铁钉串成一整圈
    const bar = new THREE.Mesh(
      new THREE.TorusGeometry(S.radius, 0.16, 8, 56),
      new THREE.MeshStandardMaterial({ color: 0x2c333d, roughness: 0.62, metalness: 0.82 }),
    );
    bar.rotation.x = Math.PI / 2;
    bar.position.y = 0.12;
    spikes.add(bar);
    // 钉尖：深铁色 + 一点暗红余温，和金色炉芯区分开
    const spikeMat = new THREE.MeshStandardMaterial({
      color: 0x3d4552, roughness: 0.5, metalness: 0.9,
      emissive: 0x7a2a08, emissiveIntensity: 0.16,
    });
    const coneGeo = new THREE.ConeGeometry(0.27, 1.7, 5);
    for (let i = 0; i < S.count; i++) {
      const a = (i / S.count) * Math.PI * 2;
      const spike = new THREE.Mesh(coneGeo, spikeMat);
      spike.position.set(Math.cos(a) * S.radius, 0.95, Math.sin(a) * S.radius);
      spike.rotation.y = a;
      spikes.add(spike);
    }
    // 危险提示环：升起时亮橙，落下时几乎不可见
    const dangerRim = runeBand(
      bandGeometry(S.radius - S.hitBand, S.radius + S.hitBand, 96),
      new THREE.MeshBasicMaterial({
        color: 0xff5a18, transparent: true, opacity: 0.15,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    dangerRim.rotation.x = -Math.PI / 2;
    dangerRim.position.y = 0.04;
    spikes.add(dangerRim);
    spikes.position.set(x, -S.sink, z);
    this.scene.add(spikes);

    return {
      x, z, group, core, halo, beam, beamCore,
      spikes, spikeMat, dangerRim, age: 0,
      life: BOSS_FIRE_CORE.life, spin: Math.random() * 6,
    };
  }

  #resetFireCores() {
    this.#clearFireCores();
    this.overloadT = 0;
    this.fireCoreT = BOSS_FIRE_CORE.first;
  }

  #clearFireCores() {
    for (const c of this.fireCores) {
      this.scene.remove(c.group);
      c.group.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry?.dispose();
        o.material?.dispose?.();
      });
      if (c.spikes) {
        this.scene.remove(c.spikes);
        c.spikes.traverse((o) => {
          if (!o.isMesh) return;
          o.geometry?.dispose();
          o.material?.dispose?.();
        });
      }
    }
    this.fireCores = [];
  }

  /** 落点由主机决定并广播，避免客机各自刷在不同位置 */
  #spawnFireCore() {
    const spot = this.#coreSpot();
    this.fireCores.push(this.#makeFireCore(spot.x, spot.z));
    this.fireCoreT = 0;
    this.fx.play('ring', spot.x, 1.2, spot.z, 2.2);
    if (this.isHost) {
      this.net?.send({ t: 'fireCoreSpawn', x: spot.x, z: spot.z });
      this.opts.onToast?.('🔥 火力核心出现在中环（离 BOSS 约 40 米）！跟着金色光柱走，谁先吃到谁的 J 键齐射 ×3');
    }
  }

  #updateFireCores(dt) {
    if (this.overloadT > 0) this.overloadT = Math.max(0, this.overloadT - dt);
    // 1) 场上没有核心：倒数到点后由主机生成并广播
    if (!this.fireCores.length) {
      this.fireCoreT = Math.max(0, this.fireCoreT - dt);
      if (this.fireCoreT <= 0 && this.isHost) this.#spawnFireCore();
      return;
    }
    const c = this.fireCores[0];
    c.group.rotation.y += dt * 1.7;
    c.group.position.y = 2.1 + Math.sin(this.stageElapsed * 2.2 + c.spin) * 0.3;
    c.halo.material.opacity = 0.4 + Math.sin(this.stageElapsed * 4 + c.spin) * 0.18;
    // 光柱呼吸：亮度轻微起伏，远看像一根金柱在闪，而不是一根死板的圆柱
    if (c.beam) c.beam.material.opacity = 0.17 + Math.sin(this.stageElapsed * 3.1 + c.spin) * 0.06;
    if (c.beamCore) c.beamCore.material.opacity = 0.42 + Math.sin(this.stageElapsed * 5.2 + c.spin) * 0.16;

    // 外圈铁钉：升 0.4s → 保持 2s → 降 1.5s → 落底空窗 1.2s，每次刷新都从水下开始。
    c.age += dt;
    const S = BOSS_FIRE_CORE_SPIKES;
    const cycle = S.raise + S.hold + S.lower + S.bottom;
    const t = c.age % cycle;
    let k;
    if (t < S.raise) k = t / S.raise;
    else if (t < S.raise + S.hold) k = 1;
    else if (t < S.raise + S.hold + S.lower) k = 1 - (t - S.raise - S.hold) / S.lower;
    else k = 0;
    k = Math.max(0, Math.min(1, k));
    const ease = k * k * (3 - 2 * k);
    if (c.spikes) {
      c.spikes.position.y = -S.sink + ease * S.sink;
      c.spikes.visible = k > 0.01;
      c.spikeMat.emissiveIntensity = 0.16 + k * 0.85;
      c.dangerRim.material.opacity = 0.12 + k * 0.5;
    }
    // 铁钉升到判定高度后，圈上的船会被弹开并掉血（每个玩家 1.5s 冷却）
    if (k >= S.upThreshold) {
      for (const p of this.players.values()) {
        if (!p.alive || (p.spikeCd || 0) > 0) continue;
        const d = Math.hypot(p.boat.pos.x - c.x, p.boat.pos.z - c.z);
        if (Math.abs(d - S.radius) > S.hitBand) continue;
        const dealt = this.#damagePlayer(p.id, S.damage, {
          awayFrom: { x: c.x, z: c.z },
          source: '⛓ 火力核心铁钉圈',
        });
        if (dealt > 0) p.spikeCd = S.cooldown;
      }
    }
    // 2) 没人捡：悬停 20 秒后收回，等下一轮
    c.life -= dt;
    if (c.life <= 0) {
      this.#clearFireCores();
      this.fireCoreT = BOSS_FIRE_CORE.interval;
      return;
    }
    // 3) 本机船吃到：即时生效，不占 Q/E/1 道具槽
    const me = this.players.get(this.myId);
    if (!me?.alive) return;
    if (Math.hypot(me.boat.pos.x - c.x, me.boat.pos.z - c.z) > BOSS_FIRE_CORE.pickupRadius) return;
    this.overloadT = BOSS_FIRE_CORE.duration;
    // 金色圣光球 = “吃到了强化”，比原来的纯光环更像道具
    this.fx.play('ring', c.x, 1.6, c.z, 1.4);
    this.fx.play('ring', c.x, 1.2, c.z, 3.4);
    this.opts.onToast?.(
      `🔥 火力核心！J 键齐射 ×${BOSS_FIRE_CORE.shotMul}，`
      + `齐射总伤 ×${(BOSS_FIRE_CORE.shotMul * BOSS_FIRE_CORE.shotDamage).toFixed(1)}，`
      + `持续 ${BOSS_FIRE_CORE.duration} 秒`,
    );
    this.net?.send({ t: 'fireCore', x: c.x, z: c.z, by: this.myId });
    this.#clearFireCores();
    this.fireCoreT = BOSS_FIRE_CORE.interval;
  }

  // ---------- 第二关：符文安全圈（收缩火圈） ----------

  /**
   * 符文安全圈：只画“边界”，不铺满整块场地。
   *
   * 之前这里还把 M_Magic2Holy 的符文贴图铺成一张直径 ≈2.28r（开局约 190m）的
   * 平面盖住整个水面。那张贴图本身是带大量烟雾/光晕的粒子图，放大 190 倍后
   * 符文完全糊掉，只剩大片忽明忽暗的白色飘带（玩家反馈的“水面乱码”）。
   * 判定信息靠下面这条细边环 + 带符文的矮光墙已经足够，平面整块删掉。
   */
  #createSafeRingMesh() {
    if (this.safeRingMesh) return;
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x8ee6ff, transparent: true, opacity: 0.85,
      blending: THREE.NormalBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: false,
    });
    const ring = runeBand(bandGeometry(0.985, 1.0, 160), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.36, 0);
    ring.frustumCulled = false;
    this.scene.add(ring);
    const wallTex = new THREE.TextureLoader().load('/textures/astral/script.webp');
    wallTex.colorSpace = THREE.SRGBColorSpace;
    wallTex.wrapS = THREE.RepeatWrapping;
    const wallMat = new THREE.MeshBasicMaterial({
      map: wallTex, color: 0x9fe6ff, transparent: true, opacity: 0.9,
      blending: THREE.NormalBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: false,
    });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 96, 1, true), wallMat);
    wall.position.set(0, 1.9, 0);
    wall.frustumCulled = false;
    this.scene.add(wall);
    this.safeRingMesh = { ring, wall, ringMat, wallMat, wallTex, t: 0 };
  }

  #removeSafeRingMesh() {
    const m = this.safeRingMesh;
    if (!m) return;
    this.scene.remove(m.ring, m.wall);
    m.ring.geometry.dispose();
    m.wall.geometry.dispose();
    m.ringMat.dispose();
    m.wallMat.dispose();
    m.wallTex.dispose();
    this.safeRingMesh = null;
  }

  #resetCoreWave() {
    this.#clearCoreWave();
    this.#removeSafeRingMesh();
    this.weakT = 0;
    this.safeRing = null;
    this.coreWaveT = 0;
    if (!BOSS_SAFE_RING.stages.includes(this.ruleStage)) return;
    this.safeRing = { r: BOSS_SAFE_RING.startRadius };
    this.safeRingTick = 0;
    this.coreWaveT = BOSS_CORE_WAVE.firstDelay;
    this.#createSafeRingMesh();
  }

  // ---------- 第三关专属：电荷互斥 ----------

  #resetChargeLink() {
    this.chargePairs.clear();
    this.chargeToastT = 0;
    if (this.chargeLine) {
      this.chargeLine.line.visible = false;
      this.chargeLine.mat.opacity = 0;
    }
  }

  /**
   * 两船靠近会互相放电。
   * 只在第三关生效；单人也跑（陪练 AI 也算一方），所以单人练习同样能感到压力。
   * 代价是弹开 + 短暂失控而不是掉血——第三关玩家本身是临时无敌的，
   * 扣血在这里没有任何手感反馈。
   */
  #updateChargeLink(dt) {
    const C = BOSS_CHARGE;
    if (this.ruleStage !== C.stage) {
      if (this.chargePairs.size) this.chargePairs.clear();
      this.#fadeChargeLine(dt);
      return;
    }
    if (this.chargeToastT > 0) this.chargeToastT = Math.max(0, this.chargeToastT - dt);
    const list = [...this.players.values()].filter((p) => p.alive && p.boat);
    const seen = new Set();
    let link = null;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        const d = Math.hypot(a.boat.pos.x - b.boat.pos.x, a.boat.pos.z - b.boat.pos.z);
        let st = this.chargePairs.get(key);
        if (d > C.minDist) {
          // 已经拉开了：蓄电清零，冷却继续走
          if (st) {
            st.hold = 0;
            st.cd = Math.max(0, st.cd - dt);
          }
          continue;
        }
        seen.add(key);
        if (!st) {
          st = { hold: 0, cd: 0 };
          this.chargePairs.set(key, st);
        }
        if (st.cd > 0) {
          st.cd = Math.max(0, st.cd - dt);
          continue;
        }
        st.hold += dt;
        // 画最近的那一对；蓄电中的每一对都可能在放电
        if (!link || d < link.d) link = { a, b, d, st };
        if (st.hold >= C.breakTime) {
          st.hold = 0;
          st.cd = C.cooldown;
          this.#zapApart(a, b, C);
        }
      }
    }
    for (const [key, st] of this.chargePairs) {
      if (seen.has(key)) continue;
      st.hold = 0;
      st.cd = Math.max(0, st.cd - dt);
      if (st.cd <= 0) this.chargePairs.delete(key);
    }
    if (link) this.#showChargeLine(link.a, link.b);
    else this.#fadeChargeLine(dt);
  }

  /** 放电：两船沿连线方向各被推开，并短暂失控 */
  #zapApart(a, b, C) {
    const dx = a.boat.pos.x - b.boat.pos.x;
    const dz = a.boat.pos.z - b.boat.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    for (const [p, sx, sz] of [[a, nx, nz], [b, -nx, -nz]]) {
      // 只推本地模拟的船：客机上的队友船是网络插值出来的，
      // 在这里加冲量只会和快照打架，下一帧就被覆盖回去。
      const local = p.id === this.myId || (p.ai && (this.isHost || this.solo));
      if (!local) continue;
      p.boat.vel.x += sx * C.push;
      p.boat.vel.y += sz * C.push;
      p.boat.stunTimer = Math.max(p.boat.stunTimer || 0, C.stun);
    }
    const mx = (a.boat.pos.x + b.boat.pos.x) / 2;
    const mz = (a.boat.pos.z + b.boat.pos.z) / 2;
    this.fx.play('fxArcBolt', mx, 2.4, mz, 2.2);
    if (a.id === this.myId || b.id === this.myId) {
      this.shake = Math.max(this.shake, 0.4);
      // 提示限流：贴身缠斗时会反复放电，不能每 1.8 秒糊一次屏
      if (this.chargeToastT <= 0) {
        this.chargeToastT = 12;
        this.opts.onToast?.('⚡ 电荷相斥！两船靠太近会互相放电，拉开距离');
      }
    }
  }

  #ensureChargeLine() {
    if (this.chargeLine) return this.chargeLine;
    const segs = 7;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segs * 6), 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xbfe4ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const line = new THREE.LineSegments(geo, mat);
    line.frustumCulled = false;
    line.visible = false;
    this.scene.add(line);
    this.chargeLine = { line, geo, mat, segs, fade: 0 };
    return this.chargeLine;
  }

  /** 两船之间那条抖动的折线电弧：每帧重随机，才有"噼啪跳电"的感觉 */
  #showChargeLine(a, b) {
    const L = this.#ensureChargeLine();
    const arr = L.geo.attributes.position.array;
    const n = L.segs + 1;
    const px = a.boat.pos.x;
    const pz = a.boat.pos.z;
    const dx = b.boat.pos.x - px;
    const dz = b.boat.pos.z - pz;
    const len = Math.hypot(dx, dz) || 1;
    // 水平法线：抖动只在这个方向上，电弧才会贴在两船之间而不是散开
    const nx = -dz / len;
    const nz = dx / len;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const t = i / L.segs;
      const amp = (Math.random() - 0.5) * 2.2 * Math.sin(Math.PI * t);
      pts.push([
        px + dx * t + nx * amp,
        2.0 + Math.random() * 1.6,
        pz + dz * t + nz * amp,
      ]);
    }
    for (let i = 0; i < L.segs; i++) {
      const o = i * 6;
      arr[o] = pts[i][0];
      arr[o + 1] = pts[i][1];
      arr[o + 2] = pts[i][2];
      arr[o + 3] = pts[i + 1][0];
      arr[o + 4] = pts[i + 1][1];
      arr[o + 5] = pts[i + 1][2];
    }
    L.geo.attributes.position.needsUpdate = true;
    L.line.visible = true;
    L.fade = 1;
    L.mat.opacity = 0.9;
  }

  #fadeChargeLine(dt) {
    const L = this.chargeLine;
    if (!L || !L.line.visible) return;
    L.fade = Math.max(0, L.fade - dt * 4);
    L.mat.opacity = L.fade * 0.9;
    if (L.fade <= 0) L.line.visible = false;
  }

  // ---------- 第四关专属：血祭祭坛 ----------

  #resetBloodAltar() {
    this.#clearBloodAltar();
    this.bloodAltarT = this.ruleStage === BOSS_BLOOD_ALTAR.stage ? BOSS_BLOOD_ALTAR.firstDelay : 0;
    this.bloodAltarFxT = 0;
  }

  #clearBloodAltar() {
    const a = this.bloodAltar;
    if (!a) return;
    this.scene.remove(a.group);
    a.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      o.material?.dispose?.();
    });
    this.bloodAltar = null;
  }

  /**
   * 升起一座血祭祭坛。
   * x/z 传了就按给定坐标摆（客机收到主机的 bossAltarSpawn 时用），
   * 不传就由主机自己挑一个中环随机点。
   */
  #spawnBloodAltar(x = null, z = null, life = BOSS_BLOOD_ALTAR.life) {
    if (this.bloodAltar) return;
    const R = BOSS_BLOOD_ALTAR.radius;
    const spot = (x != null && z != null) ? { x, z } : this.#coreSpot();
    const group = new THREE.Group();
    // 血符文盘：复用安全圈那张符文阵贴图，染成暗红、加色混合
    const mat = new THREE.MeshBasicMaterial({
      map: runeTexture(), color: 0xff3246, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: false,
    });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(R * 2.2, R * 2.2), mat);
    plate.rotation.x = -Math.PI / 2;
    plate.position.y = 0.4;
    group.add(plate);
    // 判定边界：亮红细环，和献祭半径严格同尺寸
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff5a6a, transparent: true, opacity: 0.85,
      side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    const ring = runeBand(bandGeometry(R * 0.985, R, 96), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.44;
    group.add(ring);
    // 引导进度环：scale 由 prog 驱动，涨满即献祭完成
    const progMat = new THREE.MeshBasicMaterial({
      color: 0xffd2d8, transparent: true, opacity: 0.7,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    const prog = runeBand(bandGeometry(R * 0.86, R * 0.97, 96), progMat);
    prog.rotation.x = -Math.PI / 2;
    prog.position.y = 0.46;
    prog.visible = false;
    group.add(prog);
    group.position.set(spot.x, 0, spot.z);
    this.scene.add(group);
    this.bloodAltar = {
      x: spot.x, z: spot.z, t: 0, life, prog: 0, done: false,
      group, plate, ring, progMesh: prog, mat, ringMat, progMat,
    };
    this.fx.play('fxMagicDark', spot.x, 1.4, spot.z, 1.6);
    this.opts.onToast?.(
      `🩸 血祭祭坛浮现：站进去引导 ${BOSS_BLOOD_ALTAR.channel.toFixed(1)} 秒，可重创血魔`,
    );
  }

  #updateBloodAltar(dt) {
    if (this.realm && (this.realm.active || this.realm.pending(this.boss)) && !this.bloodAltar) return;
    const A = BOSS_BLOOD_ALTAR;
    if (this.ruleStage !== A.stage) {
      if (this.bloodAltar) this.#clearBloodAltar();
      return;
    }
    const a = this.bloodAltar;
    // 没有祭坛时，只有主机负责挑点和倒计时；客机等 bossAltarSpawn
    if (!a) {
      if (!this.isHost) return;
      this.bloodAltarT -= dt;
      if (this.bloodAltarT <= 0) {
        this.bloodAltarT = A.interval;
        this.#spawnBloodAltar();
        this.net?.send({ t: 'bossAltarSpawn', x: this.bloodAltar.x, z: this.bloodAltar.z, life: A.life });
      }
      return;
    }
    a.t += dt;
    a.plate.rotation.z += dt * 0.35;
    a.ring.material.opacity = 0.55 + Math.sin(this.stageElapsed * 4) * 0.2;
    a.progMat.opacity = 0.5 + Math.sin(this.stageElapsed * 9) * 0.25;
    // 到点没人献祭：祭坛沉回海面
    if (a.t >= a.life) {
      this.#clearBloodAltar();
      if (this.isHost) this.bloodAltarT = A.interval;
      this.opts.onToast?.('🩸 血祭祭坛沉入海底');
      return;
    }
    const me = this.players.get(this.myId);
    if (!me || !me.alive) {
      a.prog = Math.max(0, a.prog - dt * A.decay);
      a.progMesh.visible = a.prog > 0;
      return;
    }
    const d = Math.hypot(me.boat.pos.x - a.x, me.boat.pos.z - a.z);
    if (d > A.radius) {
      // 开出去了：进度慢慢回落，不是直接清零
      a.prog = Math.max(0, a.prog - dt * A.decay);
      a.progMesh.visible = a.prog > 0.01;
      a.progMesh.scale.setScalar(Math.max(0.001, a.prog));
      return;
    }
    a.prog = Math.min(1, a.prog + dt / A.channel);
    a.progMesh.visible = true;
    a.progMesh.scale.setScalar(Math.max(0.001, a.prog));
    // 引导时祭坛里不断冒血雾
    this.bloodAltarFxT -= dt;
    if (this.bloodAltarFxT <= 0) {
      this.bloodAltarFxT = 0.85;
      const ang = Math.random() * Math.PI * 2;
      const rr = Math.random() * A.radius * 0.8;
      this.fx.play(
        'fxMagicDark',
        a.x + Math.cos(ang) * rr, 0.9, a.z + Math.sin(ang) * rr, 1.0,
      );
    }
    if (a.prog >= 1 && !this.boss?.airborne) this.#completeBloodAltar(me);
  }

  #completeBloodAltar(p) {
    const a = this.bloodAltar;
    if (!a || a.done) return;
    a.done = true;
    const dmg = Math.max(1, Math.round((this.boss?.maxHp || 1) * BOSS_BLOOD_ALTAR.damagePct));
    this.fx.play('fxMagicDark', a.x, 1.8, a.z, 2.4);
    this.fx.play('fxThunderRing', a.x, 0.6, a.z, 2.0);
    this.opts.onToast?.(`🩸 血祭完成！血魔受到 ${dmg} 点真实伤害`);
    this.#clearBloodAltar();
    // 主机结算 BOSS 血量并带上伤害值广播；客机只上报"谁完成的"，由主机补算
    if (this.isHost) {
      this.#dealBossDamage(dmg, { owner: p.id, pos: { x: a.x, z: a.z } });
      this.#rewardParty('objective');
      this.bloodAltarT = BOSS_BLOOD_ALTAR.interval;
      this.net?.send({ t: 'bossAltarDone', by: p.id, dmg });
    } else {
      this.net?.send({ t: 'bossAltarDone', by: p.id });
    }
  }

  #updateSafeRing(dt) {
    const ring = this.safeRing;
    if (!ring) return;
    const S = BOSS_SAFE_RING;
    ring.r = Math.max(S.minRadius, S.startRadius - (this.stageElapsed || 0) * S.shrinkSpeed);
    // 边界环 / 光墙跟着判定半径缩放（贴水符文大平面已删，原因见 #createSafeRingMesh）
    const fm = this.safeRingMesh;
    if (fm) {
      fm.t += dt;
      fm.ring.scale.set(ring.r, ring.r, 1);
      fm.wall.scale.set(ring.r, 3.6, ring.r);
      // 符文沿圆周的密度固定：每个贴图块约 19 米（16 个符文），圈缩小时符文跟着变密
      fm.wallTex.repeat.set(Math.max(1, (Math.PI * 2 * ring.r) / 19), 1);
      fm.ringMat.opacity = 0.75 + 0.2 * Math.sin(fm.t * 3.1);
      fm.wallMat.opacity = 0.8 + 0.18 * Math.sin(fm.t * 2.6);
      // 光墙缓慢绕圈，让符文阵保持“在转”的观感（原来靠大平面自转）
      fm.wall.rotation.y += dt * 0.12;
    }
    this.safeRingTick -= dt;
    if (this.safeRingTick > 0) return;
    this.safeRingTick = S.tick;
    const me = this.players.get(this.myId);
    if (!me?.alive) return;
    if (Math.hypot(me.boat.pos.x, me.boat.pos.z) <= ring.r) return;
    this.#damagePlayer(this.myId, S.outsideDps * S.tick, {
      knockback: false, quiet: true, source: '🔥 收缩火圈',
    });
    this.opts.onToast?.('🔥 已在安全圈外，立刻回到符文圈内！');
  }

  // ---------- 第二关：四枚能量核心（C 方案） ----------

  #clearCoreWave() {
    if (this.coreWave) {
      for (const c of this.coreWave.cores) this.fx?.stopAttached(`core${c.i}`);
    }
    this.coreWave = null;
  }

  #showCore(core) {
    // 特效异步加载，升起瞬间可能还没 load 完；已挂上的不要重复播放
    if (this.fx?.attached?.has(`core${core.i}`)) return;
    this.fx?.playAttached(`core${core.i}`, 'fxSpear1', () => ({ x: core.x, y: 2.6, z: core.z }), {
      loop: true,
      scale: () => 2.0,
    });
  }

  #spawnCoreWave() {
    const b = this.boss;
    if (!b) return;
    const cores = [];
    for (let i = 0; i < BOSS_CORE_WAVE.count; i++) {
      const a = (Math.PI * 2 / BOSS_CORE_WAVE.count) * i + (b.heading || 0);
      const x = b.pos.x + Math.sin(a) * BOSS_CORE_WAVE.ringRadius;
      const z = b.pos.z + Math.cos(a) * BOSS_CORE_WAVE.ringRadius;
      const core = { i, x, z, hp: BOSS_CORE_WAVE.hp, max: BOSS_CORE_WAVE.hp };
      cores.push(core);
      this.#showCore(core);
    }
    this.coreWave = { cores, left: BOSS_CORE_WAVE.window };
    this.net?.send({ t: 'bossCoreWave', cores: cores.map((c) => ({ i: c.i, x: c.x, z: c.z })) });
    this.opts.onToast?.(
      `🔶 能量核心升起！${BOSS_CORE_WAVE.window} 秒内打掉 ${BOSS_CORE_WAVE.count} 枚才出弱点窗口`,
    );
  }

  #coreAt(x, z) {
    const w = this.coreWave;
    if (!w) return null;
    for (const c of w.cores) {
      if (c.hp <= 0) continue;
      if (Math.hypot(x - c.x, z - c.z) <= BOSS_CORE_WAVE.coreRadius + 2.2) return c;
    }
    return null;
  }

  #damageCore(i, dmg, from = this.myId) {
    const w = this.coreWave;
    if (!w) return;
    const core = w.cores.find((c) => c.i === i);
    if (!core || core.hp <= 0) return;
    // 协同破盾（2026-12-13）：2 秒内换另一名玩家打同一枚核心 → 这次伤害 ×1.5，
    // 触发后该核心 2 秒内不再叠加，避免多人围殴时无限翻倍。
    const now = Date.now() / 1000;
    const rec = this.coopCores.get(i);
    if (rec && rec.from !== from && now - rec.t <= 2) {
      dmg = Math.round(dmg * 1.5);
      this.coopCores.set(i, { from, t: now + 2 });
      this.opts.onToast?.('🤝 协同破盾！核心伤害 +50%');
      this.skillFx?.ringBurst?.('water', { x: core.x, z: core.z, radius: 3.2, count: 18 });
    } else {
      this.coopCores.set(i, { from, t: now });
    }
    core.hp = Math.max(0, core.hp - dmg);
    this.#spawnDamageText(dmg, core.x, 2.6, core.z, { crit: dmg >= 40 });
    if (core.hp > 0) return;
    audio.play('weak_crit', { gap: 120 });
    this.fx?.stopAttached(`core${core.i}`);
    this.fx?.play('fxFireBall', core.x, 2.2, core.z, 1.6);
    if (!this.isHost) return;
    const left = w.cores.filter((c) => c.hp > 0).length;
    if (left === 0) this.#openWeakness();
    else this.opts.onToast?.(`🔶 核心击破，还剩 ${left} 枚`);
  }

  #openWeakness() {
    const W = BOSS_CORE_WAVE;
    this.weakT = W.weaknessTime;
    audio.play('cores_break');
    this.#clearCoreWave();
    this.coreWaveT = W.interval;
    this.fx?.play('fxMagic2Holy', this.boss.pos.x, 0.6, this.boss.pos.z, 3.4);
    this.opts.onToast?.(`💥 四核全破！弱点窗口 ${W.weaknessTime} 秒，BOSS 受伤 ×${W.weaknessMul}`);
    this.net?.send({ t: 'bossCoreWin', dur: W.weaknessTime });
  }

  #realmMobility() {
    return this.phase==='fight' && this.realm?.mode==='link' && !this.realm.solo
      && this.realm.target===this.myId ? .38 : 1;
  }

  #updateRealm(dt) {
    const trial = this.realm;
    const boss = this.boss;
    if (!this.isHost) return;
    trial.advance(boss);
    const pending = trial.pending(boss);
    const cinematic = !!(this.teamUltCast || this.teamUltPending);
    boss.trialRest = cinematic || pending || trial.active || !!this.mech || this.mechTimer <= 0;
    if (cinematic) return;
    if (pending && !trial.active && this.bloodAltar) this.#clearBloodAltar();
    if (pending && !trial.active && boss.ready && !boss.airborne && !boss.staggerTimer
      && !this.mech && !this.bloodAltar && boss.state !== 'telegraph' && !this.seraphFlight && !this.seraphBrands.length) {
      trial.start(this.players);
      if (trial.active) {
        this.#clearThunder();
        this.#clearVortex();
        this.#clearSeraphSkills();
        boss.playOnce(trial.spec.cast,2.5);
      }
    }
    const result = trial.tick(dt,this.players);
    if (!result) return;
    this.mechTimer = result === 'won' ? 9 : 1;
    if (result === 'won') {
      this.#rewardParty('objective');
      if (boss.beginStagger(5)) this.#onBossStagger();
      if (trial.spec.kind === 'sun' && trial.round === 3) {
        this.#fillCombo(6);
        this.net?.send({t:'bossComboFill', from:this.myId, dur:6, stage:this.stage});
      }
    } else if (trial.spec.kind === 'blood') {
      boss.hp = Math.min(boss.maxHp,boss.hp+boss.maxHp*.04);
    } else if (trial.spec.kind === 'lava' && trial.lock) {
      for (const p of this.players.values()) {
        const pos=this.#comboPos(p);
        if (pos && p.alive && Math.hypot(pos.x-trial.lock[0],pos.z-trial.lock[1])<=5) {
          this.#damagePlayer(p.id,12,{source:'龙焰坠击',mech:true,hitKind:'burn'});
        }
      }
    }
  }

  #updateStorm(dt) {
    const storm = this.storm;
    const boss = this.boss;
    storm.flash = Math.max(0, storm.flash - dt);
    if (!this.isHost) return;
    const cinematic = this.teamUltCast || this.teamUltPending;
    if (storm.advance(boss)) {
      if (storm.phase === 1 || storm.phase === 4) {
        this.#clearMechanic(true);
        this.#clearThunder();
      }
      if (storm.phase === 3) this.mechTimer = 1;
    }
    boss.trialRest = !!cinematic || !!this.mech || storm.state === 'mark'
      || (storm.phase === 1 && storm.state === 'waiting')
      || (!storm.sealed && storm.phase < 4 && this.mechTimer <= 0);
    if (cinematic) return;
    if (storm.phase === 1 && storm.state === 'waiting' && boss.state !== 'telegraph' && !boss.staggerTimer) {
      storm.start(this.players);
      boss.trialRest = true;
      boss.playOnce('gridCast', 5.6);
    }
    if (storm.state === 'mark') {
      const strike = storm.tick(dt, this.players);
      if (strike && !strike.success) {
        for (const player of this.players.values()) {
          const pos = this.#comboPos(player);
          if (pos && player.alive && Math.hypot(pos.x-strike.x, pos.z-strike.z) <= 5.5) {
            this.#damagePlayer(player.id, 12, { source: '引雷过载', hitKind: 'shock', mech: true });
          }
        }
      }
      if (storm.state === 'won') {
        this.#rewardParty('objective');
        this.mechTimer = 10;
        if (boss.beginStagger(5)) this.#onBossStagger();
      } else if (storm.state === 'failed') {
        this.mechTimer = 1;
        this.opts.onToast?.('引雷过载 · 雷狱磁场提前展开');
      }
    }
    if (storm.phase === 4) {
      if (storm.final === 'waiting' && !boss.staggerTimer && boss.ready) {
        const target = [...this.players.values()].find(player => player.alive && this.#comboPos(player));
        if (target) {
          boss.interruptCast();
          boss.startLastCharge(this.#comboPos(target), target.id);
          storm.final = 'casting';
        }
      } else if ((storm.final === 'casting' && !boss.telegraph?.info?.lastCharge)
        || (storm.final === 'impact' && !this.hazards.some(hazard => hazard.skill.id === 'charge'))) {
        storm.final = 'spent';
      }
      boss.trialRest = storm.final !== 'spent' && storm.final !== 'counter';
    }
  }

  #updateInferno(dt) {
    const trial = this.trial;
    const boss = this.boss;
    if (this.isHost && trial.advance(boss)) {
      if (trial.phase > 0) {
        this.fx?.play('fxFireRune', boss.pos.x, 0.25, boss.pos.z, 1.9);
      }
      if (trial.phase === 4) {
        this.#clearMechanic(true);
        boss.interruptCast();
        if (boss.beginStagger(4)) this.#onBossStagger();
        this.#fillCombo(6);
        this.net?.send({ t: 'bossComboFill', from: this.myId, dur: 6 });
      }
    }
    const cinematic = !!(this.teamUltPending || this.teamUltCast);
    if (!cinematic && !boss.airborne) this.weakT = Math.max(0, this.weakT - dt);
    if (this.isHost && trial.result === 'waiting' && trial.phase >= 1 && !this.mech
      && !boss.airborne && boss.state !== 'telegraph' && !cinematic) {
      trial.start(this.players);
    }
    if (trial.result === 'active' && this.isHost && !cinematic) {
      for (const core of trial.tick(dt, this.players)) {
        this.skillFx.ringBurst('water', { x: core.x, z: core.z, radius: 4, count: 22, up: 4 });
        audio.play('weak_crit', { gap: 120 });
      }
      if (trial.result === 'won') {
        this.#rewardParty('objective');
        this.weakT = BOSS_CORE_WAVE.weaknessTime;
        this.mechTimer = 12;
        boss.interruptCast();
        this.#infernoBreak();
      } else if (trial.result === 'failed') {
        this.mechTimer = 1;
        this.opts.onToast?.('热浪提前 · 未完成侧的冷却区缩小');
      }
    }
    const pendingHeat = this.isHost && trial.phase < 4 && trial.result !== 'active' && this.mechTimer <= 0;
    boss.trialRest = this.weakT > 0 || !!this.mech || cinematic || pendingHeat;
    boss.anchor = trial.sealed || boss.trialRest;
  }

  #infernoBreak() {
    audio.play('cores_break');
    this.boss.playOnce?.('heavyWound', 1.4);
    this.fx?.play('fxMagic2Holy', this.boss.pos.x, 0.4, this.boss.pos.z, 2.2);
  }

  #updateCoreWave(dt) {
    if (this.trial) return;
    if (this.weakT > 0) this.weakT = Math.max(0, this.weakT - dt);
    const w = this.coreWave;
    if (!w) {
      if (this.isHost && this.ruleStage === BOSS_CORE_WAVE.stage && this.coreWaveT > 0) {
        this.coreWaveT = Math.max(0, this.coreWaveT - dt);
        if (this.coreWaveT <= 0) this.#spawnCoreWave();
      }
      return;
    }
    // 万一升起时素材还没加载完，每帧补挂一次（#showCore 内部会跳过已挂上的）
    for (const c of w.cores) if (c.hp > 0) this.#showCore(c);
    w.left -= dt;
    if (this.isHost && w.left <= 0) {
      this.#clearCoreWave();
      this.coreWaveT = BOSS_CORE_WAVE.interval;
      this.opts.onToast?.('⏱ 核心窗口结束但未全破——等下一轮升起');
      this.net?.send({ t: 'bossCoreWaveEnd' });
    }
  }

  #onPhaseChange(skill, cfg) {
    // 每头 BOSS 的变身横幅写在 def.phaseShift.banner 里；没配才用通用文案
    this.opts.onToast?.(cfg?.banner || `⚡ ${this.bossDef.name} 蓄力：${skill.name}！离开红圈`);
    this.#shakeCamera(0.6);
  }

  /**
   * 破韧触发：BOSS 跪地、头顶转星星、顶部 HUD 提示集火。
   * 只有前三关会走到这里（第四关没有 staggerMax，永远填不满槽）。
   */
  #onBossStagger() {
    this.staggerCount = (this.staggerCount || 0) + 1;
    const b = this.boss;
    if (!b || b.staggerTimer <= 0) return;
    audio.play('boss_stagger');
    const dur = b.staggerTimer;
    this.opts.onToast?.(`💫 ${this.bossDef.name} 破韧跪地！趁现在全力集火（${dur.toFixed(1)} 秒内伤害 ×${BOSS_STAGGER.damageMul}）`);
    this.skillFx.ringBurst('thunder', {
      x: b.pos.x, z: b.pos.z,
      radius: Math.max(16, (b.def.radius || 5) * 3.2), count: 96, up: 8,
    });
    this.#spawnBurst(b.pos.x, Math.max(3, (b.def.height || 6) * 0.7), b.pos.z, 0xffe08a, 2.2);
    this.fx.play('fxBoltStorm', b.pos.x, Math.max(3, (b.def.height || 6) * 0.85), b.pos.z, 1.1);
    this.#shakeCamera(0.75);
    this.hitStop = Math.max(this.hitStop, 0.06);
    // 过场慢镜：破韧跪地是整场最值得放慢的瞬间之一
    this.opts.onSlowMo?.(0.35, 0.8);
    // 冲击波做前景压暗 + 径向模糊，把「破韧」从普通命中里区分出来
    this.#fireImpact(0.8, {
      x: b.pos.x, y: Math.max(3, (b.def.height || 6) * 0.6), z: b.pos.z,
    }, 0.4);
    // 战地急救：破韧/击倒时全队回血（血量仍只由房主改，客机靠快照）
    const firstAid = this.#mutTier('mutFirstAid');
    if (firstAid > 0) {
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (this.isHost || this.solo) {
          const maxHp = p.maxHp || PLAYER_MAX_HP;
          p.hp = Math.min(maxHp, p.hp + maxHp * firstAid);
        }
        this.#playHealAura(p, { color: 0xffb15a, party: true, style: 'party' });
      }
      this.opts.onToast?.(`✚ 战地急救：全队回复 ${Math.round(firstAid * 100)}% 生命`);
    }
    if (this.isHost) this.net?.send({ t: 'bossStagger', dur });
  }

  /**
   * BOSS 技能特效：必须**从 BOSS 身体表面（嘴部/胸口）朝着目标喷出去**，
   * 而不是在它脚下原地炸一圈。喷吐/冲锋用带射程的粒子流，
   * 落点在“BOSS 正面 + 技能射程”处，正好是锁定玩家所在的方向。
   */
  #playSkillVisual(skill, info, when) {
    if (!skill || !this.skillFx || !this.boss) return;
    // 技能音效放在最前面：下面每个 kind 分支都有 early return，
    // 写在能通到的地方必然漏掉几种技能（表现为"有的技能没声音"）。
    // cast = 预警的短促高音（让玩家耳朵先知道该闪了），hit = 按元素落地。
    if (when === 'cast') audio.play(bossEventSfx(this.bossDef?.id, 'warn', 'bossWarn'), { gap: 300 });
    // 2026-12-15：专属命中音清单（<char>_<skill>_hit.mp3）到位就播；没到位仍走通用元素音
    else audio.play(skill.sfx || skillHitSfx(skill.id) || bossSkillSfx(skill.visual), { gap: 120 });
    const b = this.boss;
    const radius = b.def?.radius || 5;
    const h = Math.max(2.6, (b.def?.height || 7) * 0.62);
    // 只有第三关的雷龙是「冰霜 BOSS」：除落雷保留闪电外，技能都换成喷雪花。
    // 第四关血魔虽然也飘雪（fxTheme=ice），但它的喷火/喷血/水柱必须按技能自己的元素走。
    const frostBoss = b.def?.id === 'knight_thunder';
    let v = skill.visual || 'fire';
    // 第三关除落雷外都改成冰雪系，但新加的瞬影斩/跳劈已经声明 element:'thunder'，
    // 必须按自己的雷系走，否则“雷霆”技能会变成一团雪花
    if (frostBoss && skill.id !== 'thunder' && skill.element !== 'thunder') v = 'ice';
    const heading = info.heading ?? b.heading;
    const dx = Math.sin(heading);
    const dz = Math.cos(heading);
    // 嘴部：BOSS 正面边缘略靠内，技能从实体表面喷出
    const mx = b.pos.x + dx * radius * 0.78;
    const mz = b.pos.z + dz * radius * 0.78;
    // 全屏大招的预警不能被关卡的 telegraphScale 压短，单独取原始时长
    const tele = bossTelegraphSeconds(skill, this.boss.telegraphScale);

    if (when === 'cast') {
      const castDur = Math.max(0.5, tele * 0.7);
      // ---------- 第六关：新机制技能的起手演出 ----------
      if (skill.kind === 'seal') {
        // 圣印·天锁：每个玩家脚下先亮一圈法阵（真正的预警），读条结束统一引爆
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          this.fx?.playAttached(`seraphSeal:${p.id}`, 'fxMagicArea', () => ({
            x: p.boat.pos.x, y: 0.45, z: p.boat.pos.z,
          }), { life: tele, scale: 0.7, loop: true });
          this.skillFx.charge('holy', {
            x: p.boat.pos.x, y: 0.9, z: p.boat.pos.z,
            duration: Math.max(0.5, tele * 0.85), radius: 3.4,
          });
        }
        this.seraphSealT = tele;
        return;
      }
      if (skill.kind === 'grab') {
        // 升天圣裁：BOSS 脚下先铺金色抓取环
        this.skillFx.ringBurst('holy', {
          x: b.pos.x, z: b.pos.z, radius: radius + 4, count: 40, up: 6,
        });
        this.skillFx.charge('holy', {
          x: b.pos.x, y: h, z: b.pos.z,
          duration: Math.max(0.5, tele * 0.85), radius: radius * 1.6,
        });
        return;
      }
      if (skill.kind === 'orbs') {
        this.skillFx.charge('holy', {
          x: b.pos.x, y: h * 1.1, z: b.pos.z,
          duration: Math.max(0.5, tele * 0.85), radius: radius * 2.2,
        });
        this.skillFx.ringBurst('holy', { x: b.pos.x, z: b.pos.z, radius: 10, count: 36, up: 10 });
        return;
      }
      if (skill.kind === 'clones') {
        this.skillFx.charge('holy', {
          x: b.pos.x, y: h, z: b.pos.z,
          duration: Math.max(0.6, tele * 0.85), radius: radius * 2,
        });
        this.skillFx.ringBurst('holy', { x: b.pos.x, z: b.pos.z, radius: 12, count: 48, up: 12 });
        return;
      }
      if (skill.kind === 'rings') {
        this.fx?.play('fxMagicWater', b.pos.x, 1.2, b.pos.z, 1.1);
        this.skillFx.ringBurst('holy', { x: b.pos.x, z: b.pos.z, radius: 12, count: 40, up: 8 });
        return;
      }
      if (skill.kind === 'brand') {
        // 圣痕：被点名的人脚下先亮一枚金色圣印
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          this.skillFx.ringBurst('holy', {
            x: p.boat.pos.x, z: p.boat.pos.z, radius: 3.2, count: 16, up: 5,
          });
        }
        return;
      }
      if (skill.kind === 'screen') {
        // 血幕蓄力：BOSS 头顶聚起血云，单人模式把安全柱立起来
        this.skillFx.charge('blood', {
          x: b.pos.x, y: (b.def?.height || 7) * 1.1, z: b.pos.z,
          duration: Math.max(0.6, tele * 0.85), radius: radius * 2.4,
        });
        this.skillFx.ringBurst('blood', {
          x: b.pos.x, z: b.pos.z, radius: 6, count: 26, up: 10,
        });
        this.#maybeSpawnSafePillar(skill);
        return;
      }
      if (skill.kind === 'pull') {
        // 吸取蓄力：脚下一圈血漩涡 + 嘴前汇聚
        this.skillFx.vortex('blood', {
          x: b.pos.x, z: b.pos.z, radius: 18, height: 12, duration: Math.max(0.6, tele), rate: 120,
        });
        this.skillFx.charge('blood', {
          x: mx, y: h, z: mz, duration: Math.max(0.5, tele * 0.85), radius: radius * 1.4,
        });
        return;
      }
      if (skill.kind === 'blink') {
        // 瞬移落点先冒一团雾，提示“这里马上会有人出现”
        this.skillFx.ringBurst(v, {
          x: info.x, z: info.z, radius: 3, count: 10, up: 8,
        });
        return;
      }
      if (skill.kind === 'slam') {
        // 跳劈蓄力：落点下方雷光往上汇聚（玩家能看清“红圈中心就是砸点”）
        this.skillFx.charge('thunder', {
          x: info.x, y: 1.6, z: info.z,
          duration: Math.max(0.5, tele * 0.85),
          radius: (skill.outerRadius || 22) * 0.5,
        });
        return;
      }
      if (skill.kind === 'divecombo') {
        // 双段俯冲蓄力：锁定圈里先聚起熔岩，读条结束才砸
        this.skillFx.charge('fire', {
          x: info.x, y: 1.6, z: info.z,
          duration: Math.max(0.5, tele * 0.85),
          radius: (skill.radius || 12) * 0.7,
        });
        return;
      }
      if (skill.kind === 'geyser') {
        // 水柱预警：落点先冒泡，蓄力读完再炸起来
        this.skillFx.charge('water', {
          x: info.x, y: 1.2, z: info.z,
          duration: Math.max(0.5, tele * 0.8), radius: (skill.radius || 7) * 0.9,
        });
        return;
      }
      if (skill.kind === 'rift') {
        // 裂隙喷发：红圈里先翻涌水花，三根水柱的位置能提前看出来
        this.skillFx.charge('water', {
          x: info.x, y: 1.2, z: info.z,
          duration: Math.max(0.5, tele * 0.85), radius: (skill.radius || 16) * 0.72,
        });
        this.skillFx.ringBurst('water', { x: info.x, z: info.z, radius: 5, count: 18, up: 3 });
        return;
      }
      if (skill.kind === 'gate') {
        // 召唤门：BOSS 脚下先烧起一圈法阵，门在结算时才真正立起来
        this.skillFx.charge('fire', {
          x: b.pos.x, y: 1.4, z: b.pos.z,
          duration: Math.max(0.6, tele * 0.8), radius: radius * 2.2,
        });
        this.skillFx.ringBurst('fire', { x: b.pos.x, z: b.pos.z, radius: 10, count: 30, up: 5 });
        return;
      }
      if (skill.kind === 'grid') {
        // 棋盘蓄力：雷龙是雷环，火龙的熔火棋盘是熔岩环（同一套框架换色）
        const gc = skill.theme === 'fire' ? 'fire' : 'thunder';
        this.skillFx.charge(gc, {
          x: b.pos.x, y: h, z: b.pos.z,
          duration: Math.max(0.6, tele * 0.8), radius: radius * 2.4,
        });
        this.skillFx.ringBurst(gc, { x: b.pos.x, z: b.pos.z, radius: 14, count: 40, up: 9 });
        return;
      }
      if (skill.kind === 'laser') {
        // 旋转光束蓄力：掌/嘴部聚光；血月是血光，焚海龙息是橙金火光
        this.skillFx.charge(skill.visual || 'blood', {
          x: mx, y: h, z: mz,
          duration: Math.max(0.6, tele * 0.85), radius: radius * 1.5,
        });
        return;
      }
      if (skill.kind === 'wave') {
        // 海啸蓄力：BOSS 身前海面先亮起一片火星，提示“火墙要从这里推出去”
        this.skillFx.charge(v, {
          x: mx, y: 1.2, z: mz,
          duration: Math.max(0.6, tele * 0.85), radius: radius * 1.8,
        });
        this.skillFx.ringBurst('water', { x: b.pos.x, z: b.pos.z, radius: 6, count: 24, up: 4 });
        return;
      }
      if (skill.kind === 'zone') {
        // 暗影缠触蓄力：目标脚下一圈红雾聚起来，说明“这个圈马上长触手”
        this.skillFx.charge('blood', {
          x: info.x, y: 1.0, z: info.z,
          duration: Math.max(0.5, tele * 0.85), radius: (skill.radius || 13) * 0.75,
        });
        return;
      }
      // 蓄力：粒子朝嘴部汇聚，玩家能提前看出“要喷哪一元素”
      this.skillFx.charge(v, {
        x: mx, y: h, z: mz,
        duration: Math.max(0.5, tele * 0.85),
        radius: radius * 1.1,
      });
      if (v === 'fire') {
        this.skillFx.cone('fire', {
          x: mx, y: h, z: mz, dx, dz,
          angle: 44, range: radius * 1.7, duration: castDur,
        });
      } else if (v === 'ice') {
        // 冰霜 BOSS 开招先朝玩家方向喷一团雪花，和常驻的飘雪一起形成“雪龙”观感
        this.skillFx.cone('ice', {
          x: mx, y: h, z: mz, dx, dz,
          angle: 34, range: radius * 2.4, duration: castDur,
        });
      }
      return;
    }

    // 裂隙 / 召唤门的落地演出在各自的结算里已经把水柱、门和怪摆好了，
    // 这里只保留音效，不再补一圈多余的环爆。
    if (skill.kind === 'rift' || skill.kind === 'gate') return;
    // 第六关的新机制：命中演出都在各自的 begin/resolve 里完成
    if (skill.kind === 'ambush' || skill.kind === 'grab' || skill.kind === 'seal'
      || skill.kind === 'orbs' || skill.kind === 'clones' || skill.kind === 'rings'
      || skill.kind === 'brand') return;

    if (skill.kind === 'cone' || skill.kind === 'path') {
      // 喷吐 / 冲锋：从嘴部沿朝向喷到射程末端（判定窗口 0.95 秒，特效同样持续）
      const reach = skill.kind === 'path' ? 34 : (skill.range || 24);
      // particleFx: false 的技能完全不吃程序化粒子（第三关扇形劈砍就是这种），
      // 观感只留 Effekseer 的刀光，不再叠一层雷雾。
      if (skill.particleFx !== false) {
        this.skillFx.cone(v, {
          x: mx, y: h, z: mz, dx, dz,
          angle: skill.kind === 'path' ? 24 : (skill.angle || 55),
          range: reach, duration: 0.95,
        });
        // 射程末端的爆点，让“喷到船附近”这件事有个落点
        this.skillFx.ringBurst(v, {
          x: b.pos.x + dx * reach,
          z: b.pos.z + dz * reach,
          radius: 6.5, count: 26, up: 5,
        });
        // 冰霜 BOSS：射程末端再炸一团雪雾，喷雪花的效果更明显
        if (v === 'ice') {
          this.skillFx.frost({ x: b.pos.x + dx * reach, z: b.pos.z + dz * reach, radius: 9 });
        }
      }
      // 扇形劈砍的巨型刀光：从嘴部沿朝向甩出去。
      // 必须用 playAttached 钉在世界坐标——BOSS 结算后会立刻追击，
      // 直接 play 的实体特效会被下一帧的 BOSS 位移带着走，刀光就"贴"在身上了。
      // 如果刀光劈向身后，把 rot 的 y 改成 heading + Math.PI 即可。
      if (skill.swingFx) {
        const sfx = skill.swingFx;
        this.fx?.playAttached(
          'skillSwingFx',
          sfx.fx,
          () => ({ x: mx, y: h * 0.85, z: mz }),
          {
            life: sfx.life ?? 1.6,
            scale: sfx.scale ?? 1.5,
            rot: () => ({ x: 0, y: heading, z: 0 }),
          },
        );
      }
    } else if (skill.kind === 'blink') {
      // 瞬移后的近战横扫：落点处甩出一道刀风（元素按技能走）
      this.skillFx.cone(v, {
        x: mx, y: h, z: mz, dx, dz,
        angle: skill.angle || 130, range: (skill.radius || 10) * 0.9, duration: 0.5,
      });
      this.skillFx.ringBurst(v, {
        x: b.pos.x + dx * 4, z: b.pos.z + dz * 4, radius: 5, count: 22, up: 8,
      });
    } else if (skill.kind === 'ring') {
      // 尾扫：从 BOSS 自身向外扩散的一圈
      this.skillFx.ringBurst(v === 'fire' ? 'water' : v, {
        x: b.pos.x, z: b.pos.z, radius: skill.radius || 18,
      });
    } else if (skill.kind === 'wave') {
      // 墙体的火柱由 #spawnLavaWaveRow 逐排铺开，这里只补一圈起浪的水花
      this.skillFx.ringBurst('water', { x: b.pos.x, z: b.pos.z, radius: 8, count: 30, up: 4 });
    } else if (skill.kind === 'zone') {
      // 触手从落点中心炸开一圈血雾（范围地标环由 #beginShadowZone 自己挂）
      this.skillFx.ringBurst(v, { x: info.x, z: info.z, radius: 3.5, count: 20, up: 3.5 });
    } else {
      // ground：落点在玩家身上（俯冲/落雷/阶段大招）
      // 落雷额外补一道"从天上劈下来"的 ef_lightning02（程序化 bolt 只画主闪，缺高度感）
      if (skill.skyFx) {
        this.fx?.play(skill.skyFx, info.x, skill.skyFxY ?? 8, info.z, skill.skyFxScale ?? 2.8);
      }
      if (v === 'thunder' || skill.id === 'phaseBlast') {
        this.skillFx.bolt({ x: info.x, z: info.z, height: 30 });
      }
      if (v === 'ice') this.skillFx.frost({ x: info.x, z: info.z, radius: skill.radius || 16 });
      this.skillFx.ringBurst(v, {
        x: info.x, z: info.z, radius: skill.radius || 12,
        // 崩海咆哮主体交给 effekseer 的 7 道火带，三渲这圈粒子从 90 降到 45，
        // 否则 30m 的粒子环会把火带整个盖住（实测结算画面只剩一片黄光）
        count: skill.id === 'phaseBlast' ? 45 : 52,
      });
    }
  }

  /**
   * 全屏大招的安全柱：只在“场上只剩一艘赛艇”时立起来。
   * 位置是竞技场中央；BOSS 正好压在中央时挪到背面 30m，避免安全区变成送死区。
   */
  #maybeSpawnSafePillar(skill) {
    if (!this.isHost) return;
    const alive = [...this.players.values()].filter((p) => p.alive);
    if (alive.length > 1) return; // 多人靠两船贴靠，不放柱子
    let x = 0;
    let z = 0;
    const b = this.boss;
    if (b && Math.hypot(b.pos.x, b.pos.z) < 20) {
      const a = Math.atan2(b.pos.z, b.pos.x) + Math.PI;
      x = Math.cos(a) * 30;
      z = Math.sin(a) * 30;
    }
    this.#spawnSafePillar(x, z, skill.safeRadius || 6.2);
    this.opts.onToast?.('🛡 安全柱已升起！站进光柱里躲全屏血幕');
    this.net?.send({ t: 'bossPillar', x, z, r: skill.safeRadius || 6.2 });
  }

  /** 寒冰牢笼的冰块表现：定身/沉默仍走 bossStatus，这里只负责冰壳与定格 */
  #freezeBoss(dur) {
    if (!this.boss || this.boss.dead) return;
    this.boss.freeze(dur);
  }

  #onBossDeath() {
    if (this.phase !== 'fight') return;
    // 死亡瞬间先收掉光球 / 分身 / 回廊，避免结算演出和残留机制叠在一起
    this.#clearSeraphSkills();
    this.#clearMechanic(true);
    // 每关悬赏：达成奖励一个时间锚（福利感，不额外加数值倍率）
    if (this.variant === 'hex' && this.hexBounty) {
      const meB = this.players.get(this.myId);
      const done = this.hexBounty === 'speed' ? this.stageElapsed <= 60
        : this.hexBounty === 'noHit' ? (meB?.taken || 0) <= 0
          : (this.staggerCount || 0) >= 2;
      if (done) {
        this.timeAnchors = Math.min(3, this.timeAnchors + 1);
        this.opts.onToast?.('🎯 悬赏达成！额外获得时间锚 ×1');
      }
    }
    this.stageClearGrade = gradeStage(
      this.stageElapsed, this.players.get(this.myId)?.revives ?? 0,
      BOSS_REVIVES, BOSS_LEVELS.length, this.stage,
    );
    this.stageResults.push({
      stage: this.stage,
      name: this.level.name,
      elapsed: this.stageElapsed,
      grade: this.stageClearGrade,
    });
    this.phase = 'clear';
    // F 协同演出可能还没收尾就把 BOSS 打死了：还没开场的排程直接取消，
    // 已经开场的交给结算阶段的 #updateTeamUltTimeline 继续推进到自然收势，
    // 避免骨骼 hold 永远停在施法动作上（联机时远端会一直循环 F 大招动作）。
    this.teamUltDelayed = [];
    if (this.teamUltPending) {
      this.teamUltPending = null;
      this.#clearTeamUltLock();
    }
    // 终结一击演出（2026-12-11 用户选「分段电影档」）：
    // 0.3s 纯顿帧 → 0.22× 慢镜 1.8s → 0.6× 回升 0.5s，主观约 4~5s。
    // 只压世界 dt；输入/HUD/网络不受影响，远端靠已有 heroCast 节奏同步。
    this.hitStop = Math.max(this.hitStop, 0.3);
    if (this.opts.onSlowMoSteps) {
      this.opts.onSlowMoSteps([
        { scale: 0.22, duration: 1.8 },
        { scale: 0.6, duration: 0.5 },
      ]);
    } else {
      this.opts.onSlowMo?.(0.22, 2.3);
    }
    // 终结冲击拉满：1.25 档、1.0s，压住死亡爆裂特效。
    this.#fireImpact(1.25, {
      x: this.boss.pos.x, y: (this.boss.def?.height || 7) * 0.5, z: this.boss.pos.z,
    }, 1.0);
    // 第 5 关是"圣咏崩塌 + 沉海"，单独一条；其余关继续用通用 boss_death
    audio.play(bossEventSfx(this.bossDef?.id, 'death', 'boss_death'));
    // 死亡演出播完再结算（用户 2026-11-24 指定）：
    // 5s 死亡特效 → 5s 评分 → 1.5s 空档 → 海克斯三选一 / 普通模式升传送门。
    // clearT 和面板/选卡计时共用同一条时间轴，避免门比面板先出来。
    const isHex = this.variant === 'hex';
    // 海克斯多留 0.4s：保证三选一先弹出来把 clearT 冻住，选完才继续走向传送门
    this.clearT = RESULT_CARD_DELAY + (isHex ? 0.4 : 0);
    // 收掉还没落地/还没消失的场地危险物，避免结算面板后面还挂着红圈和熔岩柱
    this.#clearThunder();
    this.#clearBloodAltar();
    this.#resetChargeLink();
    // 棋盘雷 / 旋转激光 / 待刷新的召唤门：BOSS 倒下后必须立刻收掉，
    // 否则结算面板背后还会有一张棋盘或一道还在转的光束
    this.#clearGridThunder();
    this.#clearLaserSweep();
    this.#clearFlameSweep();
    this.lavaWaves.length = 0;
    this.#clearGateVisuals();
    this.gateQueue.length = 0;
    this.hazards.length = 0;
    this.delayedHits.length = 0;
    this.weapons.clear();
    // BOSS 倒下：召唤物直接清场。clear 阶段小怪 AI 不再更新，留在场上只会僵在原地
    this.#clearMinions();
    // 死亡演出：白色大爆裂 + 碎片（体量按关卡递增，终章最大）
    this.fx.play('fxBossDeath', this.boss.pos.x, 3.4, this.boss.pos.z, 1.2 + this.stage * 0.16);
    this.fx.play('explosion', this.boss.pos.x, 2.4, this.boss.pos.z);
    // 阶段转换闪光：用户选定的 P1_PhantasmMeteorSingle，给过关一个短促爆闪。
    this.fx.play('charPhantasmMeteorSingle', this.boss.pos.x, 3.2, this.boss.pos.z, 1.4);
    // 全屏 3D 光圈：地面冲击环 + 竖立环 + 铺满视野的色闪，颜色按 BOSS 主题
    if (!this.deathBurst) this.deathBurst = new DeathBurst(this.scene, () => this.camera);
    const burst = getBossAura(this.bossDef?.id)?.death || {};
    this.deathBurst.play({
      x: this.boss.pos.x, z: this.boss.pos.z,
      color: burst.color ?? 0xffffff, glow: burst.glow ?? 0xffffff,
    });
    // 结算面板会整块盖住死亡演出：先让全屏 3D 光圈播完再弹
    const stageResult = {
      stage: this.stage,
      total: this.runStageCount,
      name: this.level.name,
      grade: this.stageClearGrade,
      elapsed: this.stageElapsed,
      damage: [...this.damageByPlayer.entries()].map(([id, dmg]) => ({
        id, name: this.order.find((e) => e.id === id)?.name || id, dmg,
        me: id === this.myId,
      })),
      // 承伤排名：这一关每个人挨了多少（含 AI），以及全队按来源汇总的挨打明细
      taken: [...this.players.values()].map((p) => ({
        id: p.id,
        name: this.order.find((e) => e.id === p.id)?.name || p.id,
        taken: Math.round(p.taken || 0),
        me: p.id === this.myId,
      })),
      takenBy: this.#takenTotals(),
      // 治疗 / 救援 / MVP（2026-12-13）：U8 结算面板与输出、承伤同屏展示
      heal: [...this.players.values()].map((p) => ({
        id: p.id,
        name: this.order.find((e) => e.id === p.id)?.name || p.id,
        heal: Math.round(this.healByPlayer.get(p.id) || 0),
        me: p.id === this.myId,
      })),
      rescue: [...this.players.values()].map((p) => ({
        id: p.id,
        name: this.order.find((e) => e.id === p.id)?.name || p.id,
        rescue: this.rescueByPlayer.get(p.id) || 0,
        me: p.id === this.myId,
      })),
      mvp: this.#stageMvp(),
    };
    // 评分板：死亡演出满 5 秒才弹（不再 1.3/2.5 秒抢在特效前面），
    // 展示 5 秒后收起，再空 1.5 秒才发三选一 / 升传送门。
    clearTimeout(this._stageResultTimer);
    clearTimeout(this._stageResultHideTimer);
    this._stageResultTimer = setTimeout(() => {
      this.opts.onStageResult?.(stageResult);
      clearTimeout(this._stageResultHideTimer);
      this._stageResultHideTimer = setTimeout(
        () => this.opts.onStageResult?.(null), RESULT_PANEL_TIME * 1000,
      );
    }, DEATH_FX_TIME * 1000);
    if (this.isHost) this.net?.send({ t: 'bossState', stage: this.stage, phase: 'clear', hp: 0, dead: true });
    // 海克斯：通关后弹三选一。**本局计划的最后一层不发**——
    // 那一层的顺序是"先问继续挑战/结束领奖，选了继续再发卡，选完卡才升去下一层的门"，
    // 免得出现"卡还没选完就先问继续"的错位（2026-11-22 用户指定）。
    const lastOfRun = this.variant === 'hex' && this.stage >= this.runStageCount;
    if (!lastOfRun) {
      // 用户口径：评分收起后再空 1.5 秒才弹三选一（5s 特效 + 5s 评分 + 1.5s 空档）
      clearTimeout(this._hexOfferTimer);
      this._hexOfferTimer = setTimeout(() => this.#offerHexCards(), RESULT_CARD_DELAY * 1000);
    }
  }

  #advanceStage() {
    // 海克斯无尽：打完当前计划的最后一层先问「继续 / 领奖」，不直接终局
    if (this.variant === 'hex' && this.stage >= this.runStageCount) {
      this.#openEndless();
      return;
    }
    if (this.stage >= BOSS_LEVELS.length) {
      this.#finishVictory();
      return;
    }
    this.startStage(this.stage + 1, { broadcast: true });
  }

  /** 第 4 层通关后弹出无尽选择：房主/单人可点，客机只读等待 */
  #openEndless() {
    if (this.phase === 'endless') return;
    this.phase = 'endless';
    this.opts.onStageResult?.(null);
    // 通关三选一还开着：等玩家选完卡再弹，不要替玩家决定（选完/超时后 #updateHex 会补弹）
    if (this.hexCardOffer) {
      this.endlessPending = true;
      return;
    }
    this.#showEndlessPanel();
  }

  #showEndlessPanel() {
    this.endlessPending = false;
    this.opts.onHexEndless?.({
      stage: this.stage,
      nextStage: this.stage + 1,
      // 深渊罗盘：下一层的 BOSS / 变体 / 词缀 / 天气 / 前缀 / 场地 / 遗物
      preview: this.#nextStagePreview(),
      allowPick: !!(this.isHost || this.solo),
    });
    this.opts.onToast?.(this.isHost || this.solo
      ? '🌀 已通过当前最高层：继续挑战还是结束领奖？'
      : '🌀 等待房主选择：继续挑战 / 结束领奖');
  }

  /** 深渊罗盘：按同一 seed 预演下一层（不修改当前计划），供无尽面板展示 */
  #nextStagePreview() {
    if (this.variant !== 'hex' || !this.hexPlan) return null;
    const next = this.stage + 1;
    const plan = next > this.hexPlan.stages.length
      ? buildRunPlan(this.hexPlan.seed, next)
      : this.hexPlan;
    const s = plan.stages[next - 1];
    if (!s) return null;
    const find = (pool, id) => pool.find((x) => x.id === id);
    const variant = getHexVariant(s.bossId, s.variant);
    const wx = getHexWeatherEffect(s.weather);
    const prefix = find(HEX_PREFIXES, s.prefix);
    const arena = find(HEX_ARENAS, s.arena);
    const relic = find(HEX_RELICS, s.relic);
    return {
      stage: next,
      bossName: variant?.name || BOSSES[s.bossId]?.name || '',
      bossIcon: variant?.icon || HEX_BOSS_PORTRAIT[s.bossId] || '',
      variant: variant ? { name: variant.name, icon: variant.icon, desc: variant.desc } : null,
      rules: (s.rules || [])
        .map((id) => find(HEX_RULES, id))
        .filter(Boolean)
        .map((r) => ({ name: r.name, icon: r.icon, negative: !!r.negative })),
      weather: wx ? { name: wx.name, icon: wx.icon, desc: wx.desc } : null,
      prefix: prefix ? { name: prefix.name, icon: prefix.icon, desc: prefix.desc } : null,
      arena: arena ? { name: arena.name, icon: arena.icon, desc: arena.desc } : null,
      relic: relic ? { name: relic.name, icon: relic.icon, desc: relic.desc } : null,
    };
  }

  /**
   * UI 回调：无尽「继续挑战 / 结束领奖」。
   * 2026-11-22 用户口径：选完不要立刻切场景 —— 面板只是问一句，玩家仍能开船；
   * 选定后升起一扇**对应用途**的传送门（继续 → 下一层的门；领奖 → 回大厅的门），
   * 玩家自己开进去才执行。这样两边的选择都有同一个"准备/进门"的可读节奏。
   * 联机只认房主；续层时按同一 seed 延长计划并广播，客机随之进入同一层。
   */
  chooseEndless(cont, risk = false) {
    if (this.phase !== 'endless') return;
    if (!this.isHost && !this.solo) return;
    // 风险奖励：只有继续挑战才能选强敌变体（领奖直接结束）
    this.riskNextStage = !!cont && !!risk;
    this.hexRiskCardPending = !!cont && !!risk;
    this.endlessPending = false;
    this.opts.onHexEndless?.(null);
    if (!cont) {
      this.endlessPendingPortal = false;
      this.portalMode = 'lobby';
      this.#openPortal();
      this.opts.onToast?.('🌀 传送门已开启：开进去回大厅领奖');
      return;
    }
    // 继续挑战：先发本层的三选一（BOSS 倒下时没发），选完/超时后 #updateHex 自动升门。
    // 顺序按用户口径："先问继续还是领奖 → 选了继续再选卡 → 选完卡才出现去下一层的门"。
    if (this.#offerHexCards()) {
      this.endlessPendingPortal = true;
      this.opts.onToast?.('🎴 先选一张卡：选完自动升起去下一层的传送门（不选 20 秒后自动拿第一张）');
      return;
    }
    this.endlessPendingPortal = false;
    this.portalMode = 'next';
    this.#openPortal();
    this.opts.onToast?.(`🌀 传送门已开启：开进去前往第 ${this.stage + 1} 层`);
  }

  /** 选「继续挑战」并进门：按同一 seed 延长计划后开打下一层 */
  #continueEndless() {
    const next = this.stage + 1;
    if (this.hexPlan && next > this.hexPlan.stages.length) {
      this.hexPlan = buildRunPlan(this.hexPlan.seed, next);
    }
    this.portalMode = 'stage';
    this.startStage(next, { broadcast: true });
  }

  /**
   * 终局面板：汇总评分、下发客机结算数据。
   * @param {boolean} exit true = 无尽里选了「结束领奖」并进门：数据照算、照样记账，
   *   但本地不弹终局面板，直接把「回大厅」交给上层（用户口径：进传送门直接回大厅）。
   */
  #finishVictory(exit = false) {
    this.phase = 'victory';
    // 终局彩带：T1_Light4 彩色烟花在本地玩家头顶放一发，庆祝通关。
    {
      const me = this.players.get(this.myId);
      const px = me?.boat?.pos?.x ?? 0;
      const pz = me?.boat?.pos?.z ?? 0;
      this.fx?.play('charLight4', px, 6.5, pz, 1.3);
    }
    const total = this.stageResults.reduce((s, r) => s + r.elapsed, 0);
    const best = this.stageResults.reduce((bestG, r) => {
      const rank = { S: 4, A: 3, B: 2, C: 1 };
      return rank[r.grade] > rank[bestG] ? r.grade : bestG;
    }, 'C');
    const data = this.#resultData(true);
    data.grade = best;
    // 无尽层数：结算页显示“通过到第 N 层”（普通 4 层通关就是 4）
    if (this.variant === 'hex') data.endlessStage = this.stage;
    // 终局面板会盖住关卡评分卡：这里主动收起，避免“打完 BOSS 一直停在评分界面”
    this.opts.onStageResult?.(null);
    this.opts.onHexEndless?.(null);
    if (exit) this.opts.onHexExit?.(data);
    else this.opts.onVictory?.(data);
    if (this.isHost) {
      // 输出/承伤统计也随终局消息下发，客机结算面板才有完整排名
      this.net?.send({
        t: 'bossEnd', victory: true, totalTime: total, grade: best,
        damage: data.damage, taken: data.taken, takenBy: data.takenBy,
        endlessStage: data.endlessStage,
        // 领奖即离场：客机收到这条也直接回大厅，不要停在"结算面板等人点按钮"
        leaveLobby: !!exit,
      });
    }
  }

  /** 无尽「结束领奖」：进门后记录成绩并回大厅（不弹终局面板） */
  #leaveHexRun() {
    this.opts.onHexEndless?.(null);
    this.#finishVictory(true);
  }

  // ---------- 过关传送门（第一~三关） ----------
  /**
   * BOSS 死亡演出结束后升起传送门。位置由主机抽签，客机等 bossPortal 消息再摆，
   * 否则两端会各刷一个位置、玩家看到的门和判定用的门不是同一个。
   * 注意 clear 计时是每个客户端自己推的：客机先到点时没有坐标，只切到 portal
   * 等消息，但**必须先把本地的过关评分卡收掉**，否则会一直停在结算页。
   *
   * @param {object|null} pos 指定落点（客机用主机下发的坐标）
   * @param {'stage'|'next'|'lobby'|null} mode 进门后做什么；null = 沿用当前 portalMode
   */
  #openPortal(pos = null, mode = null) {
    if (mode) this.portalMode = mode;
    this.phase = 'portal';
    this.opts.onStageResult?.(null);
    // 门一升起，选择面板就该收了（客机是收到 bossPortal 才来这里，收面板也得跟着做）
    if (this.variant === 'hex') this.opts.onHexEndless?.(null);
    if (!this.isHost && !pos) return;
    const spot = pos || this.#portalSpot();
    // 主机每 1.5s 会重发一次坐标：门已经在同一位置就不要再 spawn，
    // 否则会清空 ready 集合，玩家站着不动也要反复“重新进入”。
    if (this.portal && Math.hypot(spot.x - this.portal.x, spot.z - this.portal.z) < 0.5) return;
    this.#spawnPortal(spot.x, spot.z);
    // mode 一起下发：客机也要知道这扇门是"去下一层"还是"回大厅"（门楣文案与进门动作）
    if (this.isHost) this.net?.send({ t: 'bossPortal', x: spot.x, z: spot.z, mode: this.portalMode });
    if (this.portalMode === 'lobby') {
      this.opts.onToast?.('🌀 传送门已开启：所有玩家进入后回大厅领奖');
    } else {
      this.opts.onToast?.('🌀 传送门已开启：所有玩家进入后前往下一关');
    }
  }

  /** 场地圈内的随机落点，避开 BOSS 尸体与浮岩（门是竖着的，贴着岩石会被切掉半张脸） */
  #portalSpot() {
    const R = Math.max(24, this.arena?.radius || 92);
    const bx = this.boss?.pos.x ?? 0;
    const bz = this.boss?.pos.z ?? 0;
    const rocks = this.arena?.obstacles || this.arena?.rocks || [];
    const clearOfRocks = (x, z) => {
      for (const r of rocks) {
        if (Math.hypot(x - r.x, z - r.z) < r.r + BOSS_PORTAL.doorRadius + 4) return false;
      }
      return true;
    };
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = R * (0.24 + Math.random() * 0.34);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.hypot(x - bx, z - bz) < 26) continue;
      if (!clearOfRocks(x, z)) continue;
      return { x, z };
    }
    return { x: 0, z: R * 0.5 };
  }

  #spawnPortal(x, z) {
    this.#closePortal();
    this.portal = { x, z, r: BOSS_PORTAL.radius, t: 0, doneT: 0, ready: new Set() };
    this.portalSyncT = 0;
    this.#reviveForPortal(this.portal);
    this.#createPortalMesh(x, z);
    this.#paintPortalLabel(true);
  }

  /** 门升起时把阵亡玩家复活在门外一圈：否则“人没到齐”永远无法达成 */
  #reviveForPortal(pt) {
    for (const p of this.players.values()) {
      if (p.alive) continue;
      p.alive = true;
      p.hp = PLAYER_MAX_HP;
      p.invuln = PLAYER_INVULN_TIME;
      p.respawn = 0;
      p.rescueT = null;
      this.#clearRescueMarker(p);
      // 传送门复活点：主机/AI/自己的船在本地落地，远端玩家的船由房主快照带过来。
      // 以前两端各抽一个随机角度，客机先硬拉一次、再被快照拉回去，就是一次瞬移。
      if (this.#ownsBoat(p)) {
        const a = Math.random() * Math.PI * 2;
        const d = pt.r + 7;
        p.boat?.resetTo(pt.x + Math.cos(a) * d, pt.z + Math.sin(a) * d, Math.atan2(-pt.x, -pt.z));
      }
    }
  }

  #createPortalMesh(x, z) {
    const tex = runeTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex, color: 0xa87bff, transparent: true, opacity: 0.9,
      blending: THREE.NormalBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: false,
    });
    const rune = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    rune.rotation.x = -Math.PI / 2;
    rune.position.set(x, 0.34, z);
    rune.scale.set(BOSS_PORTAL.runeSize, BOSS_PORTAL.runeSize, 1);
    rune.frustumCulled = false;
    this.scene.add(rune);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x9a6bff, transparent: true, opacity: 0.85,
      blending: THREE.NormalBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: false,
    });
    const ring = runeBand(bandGeometry(0.93, 1.0, 96), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.36, z);
    ring.scale.set(BOSS_PORTAL.radius, BOSS_PORTAL.radius, 1);
    ring.frustumCulled = false;
    this.scene.add(ring);

    // 立在水面上的门：朝向场地中心（玩家基本上都从圈中间过来）
    const door = new THREE.Group();
    door.position.set(x, BOSS_PORTAL.y + 5.4, z);
    door.lookAt(0, BOSS_PORTAL.y + 5.4, 0);
    this.scene.add(door);
    const swirlTex = astralMap('crest');
    const swirlMat = new THREE.MeshBasicMaterial({
      map: swirlTex, color: 0xd8bcff, transparent: true, opacity: 0.9,
      blending: THREE.NormalBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: false,
    });
    const swirl = new THREE.Mesh(new THREE.CircleGeometry(1, 64), swirlMat);
    swirl.scale.set(BOSS_PORTAL.doorRadius, BOSS_PORTAL.doorRadius, 1);
    swirl.frustumCulled = false;
    door.add(swirl);
    // 门框：一圈略粗的紫环 + 一圈更亮的内环，转动时能看出“门在运转”
    const frameMat = new THREE.MeshBasicMaterial({
      color: 0x9d6bff, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const frame = runeBand(
      bandGeometry(0.85, 1.06, 96), frameMat,
    );
    frame.scale.set(BOSS_PORTAL.doorRadius, BOSS_PORTAL.doorRadius, 1);
    frame.frustumCulled = false;
    door.add(frame);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xe6d4ff, transparent: true, opacity: 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const inner = runeBand(
      bandGeometry(0.9, 1.02, 96), innerMat,
    );
    inner.scale.set(BOSS_PORTAL.doorRadius * 0.9, BOSS_PORTAL.doorRadius * 0.9, 1);
    inner.frustumCulled = false;
    door.add(inner);

    // 门楣浮字（DNF 那种“已准备”）：画布贴图，文字变化时才重绘
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const labelTex = new THREE.CanvasTexture(canvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const labelMat = new THREE.SpriteMaterial({
      map: labelTex, transparent: true, depthWrite: false, depthTest: false, fog: false,
    });
    const sprite = new THREE.Sprite(labelMat);
    sprite.scale.set(12, 3, 1);
    // 门楣字放在门环内侧的上三分之一处：贴到门顶会被顶部血条挡、也会在近处跑出画面
    sprite.position.set(x, BOSS_PORTAL.y + 5.4 + BOSS_PORTAL.doorRadius * 0.5, z);
    sprite.renderOrder = 10;
    sprite.frustumCulled = false;
    this.scene.add(sprite);
    this.portalMesh = {
      rune, ring, door, swirl, frame, inner, sprite,
      mat, ringMat, swirlMat, frameMat, innerMat, swirlTex,
      labelMat, labelTex, canvas, labelText: '', t: 0,
    };
  }

  #removePortalMesh() {
    const pm = this.portalMesh;
    if (!pm) return;
    this.scene.remove(pm.rune, pm.ring, pm.door, pm.sprite);
    pm.rune.geometry.dispose();
    pm.ring.geometry.dispose();
    pm.swirl.geometry.dispose();
    pm.frame.geometry.dispose();
    pm.inner.geometry.dispose();
    pm.mat.dispose();
    pm.ringMat.dispose();
    pm.swirlMat.dispose();
    pm.frameMat.dispose();
    pm.innerMat.dispose();
    pm.labelMat.dispose();
    pm.labelTex.dispose();
    this.portalMesh = null;
  }

  #closePortal() {
    this.#removePortalMesh();
    this.portal = null;
  }

  /** 门楣文字：显示已准备人数；全员到位后切成“传送中” */
  #paintPortalLabel(force = false) {
    const pm = this.portalMesh;
    if (!pm) return;
    const total = this.players.size;
    const ready = this.portal?.ready.size ?? 0;
    const text = total > 0 && ready >= total ? '全员已准备 · 传送中…' : `已准备 ${ready}/${total}`;
    if (!force && pm.labelText === text) return;
    pm.labelText = text;
    const ctx = pm.canvas.getContext('2d');
    ctx.clearRect(0, 0, pm.canvas.width, pm.canvas.height);
    ctx.font = "bold 64px 'Microsoft YaHei','PingFang SC',sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(30,10,60,0.85)';
    ctx.strokeText(text, 256, 66);
    ctx.fillStyle = ready >= total && total > 0 ? '#ffe6a3' : '#e5d4ff';
    ctx.fillText(text, 256, 66);
    pm.labelTex.needsUpdate = true;
  }

  #updatePortal(dt) {
    const pt = this.portal;
    if (!pt) return;
    pt.t += dt;
    const pm = this.portalMesh;
    if (pm) {
      pm.t += dt;
      pm.rune.rotation.z += dt * 0.16;
      // 门面旋涡逆时针转，内环轻微呼吸，看起来“门在运转”
      pm.swirl.rotation.z -= dt * 0.55;
      const pulse = 0.9 + 0.025 * Math.sin(pm.t * 2.6);
      pm.inner.scale.set(BOSS_PORTAL.doorRadius * pulse, BOSS_PORTAL.doorRadius * pulse, 1);
      pm.mat.opacity = 0.82 + 0.16 * Math.sin(pm.t * 2.4);
      pm.ringMat.opacity = 0.72 + 0.22 * Math.sin(pm.t * 3.0);
      pm.swirlMat.opacity = 0.82 + 0.14 * Math.sin(pm.t * 2.0);
      pm.frameMat.opacity = 0.85 + 0.12 * Math.sin(pm.t * 3.4);
    }
    // 每艘船（含 AI）都在自己门口算判定：人类只算自己的，AI 由主机代算并广播，
    // 这样“我看到自己进去了”和“主机认定我进去了”不会打架。
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.id !== this.myId && !(p.ai && this.isHost)) continue;
      const inside = Math.hypot(p.boat.pos.x - pt.x, p.boat.pos.z - pt.z) <= pt.r;
      this.#setPortalReady(p, inside);
    }
    this.#paintPortalLabel();
    if (!this.isHost) return;
    // 客机切后台/漏消息时可能收不到唯一一次 bossPortal，门就永远不出现。
    // 等待全员进入期间由主机定期重发坐标，客机已经在同一位置有门就忽略。
    this.portalSyncT -= dt;
    if (this.portalSyncT <= 0) {
      this.portalSyncT = 1.5;
      this.net?.send({ t: 'bossPortal', x: pt.x, z: pt.z, mode: this.portalMode });
    }
    if (this.players.size > 0 && pt.ready.size >= this.players.size) {
      pt.doneT += dt;
      if (pt.doneT >= BOSS_PORTAL.advanceDelay) {
        // 同一扇门，三种去处（见 #openPortal 的 mode）
        const mode = this.portalMode;
        this.portalMode = 'stage';
        if (mode === 'lobby') this.#leaveHexRun();
        else if (mode === 'next') this.#continueEndless();
        else this.#advanceStage();
      }
    } else {
      pt.doneT = 0;
    }
  }

  #setPortalReady(p, inside) {
    const pt = this.portal;
    if (!pt) return;
    if (pt.ready.has(p.id) === inside) return;
    if (inside) pt.ready.add(p.id);
    else pt.ready.delete(p.id);
    if (p.id === this.myId) {
      this.opts.onToast?.(inside ? '✅ 已准备：等待其他玩家进入传送门…' : '↩ 已离开传送门，准备取消');
    }
    if (!p.ai || this.isHost) this.net?.send({ t: 'bossReady', id: p.id, ready: inside });
  }

  #checkStageEvents() {
    if (this.realm && (this.realm.active || this.realm.pending(this.boss) || this.boss.staggerTimer>0)) return;
    if (this.storm && (this.storm.sealed || this.storm.phase === 4 || this.boss?.staggerTimer > 0)) return;
    if (!this.boss || this.boss.dead) return;
    // 客机不跑刷怪计划：只等房主的 bossSummon 广播，否则两端各刷一波会翻倍
    if (!this.isHost) return;
    // 血量阈值召唤
    if (this.trial && (this.trial.sealed || this.trial.phase === 4 || this.weakT > 0 || this.mech)) return;
    for (const wave of this.summonWaves || []) {
      if (wave.fired || this.boss.hpRatio > wave.at) continue;
      if (this.stageElapsed - this.lastSummonAt < MINION_WAVE_INTERVAL * this.summonIntervalScale) continue;
      wave.fired = true;
      this.lastSummonAt = this.stageElapsed;
      const entries = [];
      const baseAngle = Math.random() * Math.PI * 2;
      const delta = this.difficulty.summonDelta || 0;
      // 按「整波总数」均分角度，而不是每类各自从 baseAngle 重头排：
      // 第三关现在岩窟兽/企鹅各 1 只，各自 count=1 会算出同一个角度、两只叠在一起。
      const total = wave.minions.reduce((n, g) => n + g.count + delta, 0);
      let idx = 0;
      for (const group of wave.minions) {
        const count = group.count + delta;
        for (let i = 0; i < count; i++) {
          const a = baseAngle + (idx / Math.max(1, total)) * Math.PI * 2;
          const r = this.arena.radius - 22;
          const x = Math.cos(a) * r;
          const z = Math.sin(a) * r;
          entries.push({ type: group.id, x, z, id: this.#allocMinionNetId() });
          idx += 1;
        }
      }
      this.#spawnMinions(entries);
      if (this.isHost) this.net?.send({ t: 'bossSummon', entries });
    }
  }

  #updateStatusTimers(dt) {
    for (const key of Object.keys(this.bossStatus)) {
      this.bossStatus[key] = Math.max(0, this.bossStatus[key] - dt);
    }
    // 玩家侧状态：「感电」/「灼热」/「禁言」按秒衰减
    for (const p of this.players.values()) {
      if (p.shockT > 0) p.shockT = Math.max(0, p.shockT - dt);
      if (p.mechBurnT > 0) p.mechBurnT = Math.max(0, p.mechBurnT - dt);
      if (p.silenceT > 0) p.silenceT = Math.max(0, p.silenceT - dt);
    }
    if (!this.boss) return;
    this.boss.speedScale = (this.bossBaseSpeed || 1)
      * (this.bossStatus.slow > 0 ? 0.4 : 1)
      * (this.bossTerrainSlow || 1)
      * (this.bossVortexMul || 1);
    this.boss.status.blind = this.bossStatus.blind;
    this.boss.status.root = this.bossStatus.root;
    this.boss.status.confuse = this.bossStatus.confuse;
    this.boss.status.silence = this.bossStatus.silence;
    this.boss.status.heavyWound = this.bossStatus.heavyWound;
    this.boss.status.launch = this.bossStatus.launch;
    this.boss.status.reverse = this.bossStatus.reverse;
    // dive / confuseCast 已在上面统一递减，这里只负责下发，不能再减一次
    // 沉水状态跳变时补入水/出水演出：压下去时水柱炸起，时效结束破水而出时再来一次
    const wasDiving = (this.boss.status.dive || 0) > 0;
    this.boss.status.dive = this.bossStatus.dive;
    // 漩涡水泡：Boss 用独立 key（bubble），不能和 airborne 混用 —— airborne 是完全免疫
    this.boss.status.bubble = this.bossStatus.bubble;
    const diving = (this.boss.status.dive || 0) > 0;
    if (!wasDiving && diving) this.#playDiveSplash(true);
    else if (wasDiving && !diving) this.#playDiveSplash(false);
    this.boss.status.slow = this.bossStatus.slow;
    if (this.variant === 'hex' && this.boss && !this.boss.dead) {
      // 联动「堡垒」：每 20 秒露 3 秒破甲窗口
      if (this.hexMods.staggerWindow > 0) {
        this.staggerWindowT = Math.max(0, (this.staggerWindowT || 20) - dt);
        if (this.staggerWindowT <= 0) {
          this.staggerWindowT = 20;
          this.bossStatus.vulnerable = Math.max(
            this.bossStatus.vulnerable || 0, this.hexMods.staggerWindow,
          );
          this.opts.onToast?.('🏰 堡垒破绽！BOSS 破甲 3 秒，集中火力');
        }
      }
      // 联动「雷云导体」：导电区逐帧判定
      for (let i = this.conductZones.length - 1; i >= 0; i--) {
        const z = this.conductZones[i];
        z.t -= dt;
        if (z.t <= 0) { this.conductZones.splice(i, 1); continue; }
        const me = this.players.get(this.myId);
        if (me?.alive && !z.hit.has(this.myId)
          && Math.hypot(me.boat.pos.x - z.x, me.boat.pos.z - z.z) < z.r) {
          z.hit.add(this.myId);
          this.#damagePlayer(this.myId, 20, { source: '⚡ 导电区', hitKind: 'shock' });
        }
      }
      // 时间·回溯快照（只在海克斯、战斗中记录，重开一局会重置）
      this.rewindSnapT = Math.max(0, (this.rewindSnapT || 0) - dt);
      if (this.rewindSnapT <= 0) {
        this.rewindSnapT = 10;
        this.rewindSnap = { hp: this.boss.hp };
      }
    }
  }

  /** 深水炸弹沉水/浮出的水面演出（BOSS 位置固定，水柱从当地波高升起） */
  #playDiveSplash(submerge) {
    const b = this.boss;
    if (!b) return;
    const x = b.pos.x;
    const z = b.pos.z;
    const y = waveHeight(x, z, this.stageElapsed) + 0.7;
    // 下沉：一股被压起来的水柱；浮出：水柱更高 + 一圈冲击环，读作"破水而出"
    this.fx.play('toonWater', x, y, z, submerge ? 3.4 : 4.4);
    this.fx.play('ring', x, y + 0.3, z, submerge ? 2.8 : 4.0);
  }

  // ---------- 小怪 ----------
  /**
   * 小怪头顶血条：深色圆角底 + 红色填充 + 白描边，右侧单独一行百分比。
   * 用 Canvas + Sprite 而不是世界空间几何：Sprite 永远正对镜头，不用每帧算朝向；
   * depthTest:false + 较高的 renderOrder 保证被蟹壳/水母伞盖挡住时也读得到。
   */
  #makeMinionHpBar() {
    const canvas = document.createElement('canvas');
    canvas.width = MINION_BAR_W;
    canvas.height = MINION_BAR_H;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, depthTest: false,
    }));
    // 画布里“条身”偏左、百分比文字在右侧占了一段空白。把锚点挪到条身中心，
    // 血条才是正对小怪头顶，而不是整体向左偏 13%。
    spr.center.set((6 + 178 / 2) / MINION_BAR_W, 0.5);
    spr.renderOrder = 58;
    spr.visible = false;
    this.scene.add(spr);
    return {
      canvas, ctx: canvas.getContext('2d'), tex, spr, ratio: -1, hp: -1,
    };
  }

  #drawMinionHpBar(bar, ratio) {
    const { ctx, canvas } = bar;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // ---- 胶囊条：左边 178px 是条身，右边留白写百分比 ----
    const bx = 6;
    const bw = 178;
    const bh = 26;
    const by = (canvas.height - bh) / 2;
    const r = bh / 2;
    ctx.fillStyle = 'rgba(10,10,14,0.82)';
    roundedRectPath(ctx, bx, by, bw, bh, r);
    ctx.fill();

    const fw = Math.max(0, Math.min(1, ratio)) * (bw - 4);
    if (fw > 0.75) {
      ctx.save();
      roundedRectPath(ctx, bx, by, bw, bh, r);
      ctx.clip();
      // 顶部亮红 → 底部暗红：平涂的红在亮海面上会发灰，渐变才读得出“血”
      const grad = ctx.createLinearGradient(0, by, 0, by + bh);
      grad.addColorStop(0, '#ff4a52');
      grad.addColorStop(0.5, '#d3142c');
      grad.addColorStop(1, '#8e0a1c');
      ctx.fillStyle = grad;
      ctx.fillRect(bx + 2, by + 2, fw, bh - 4);
      ctx.restore();
    }

    // 白描边：黑底压在水面上容易糊掉，这条边是“这是个血条”的识别线
    ctx.strokeStyle = 'rgba(248,250,253,0.92)';
    ctx.lineWidth = 2;
    roundedRectPath(ctx, bx + 1, by + 1, bw - 2, bh - 2, r);
    ctx.stroke();

    // ---- 百分比：白色描边字，和参考图一样放在条的右侧 ----
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(0,0,0,0.9)';
    const pct = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
    const tx = bx + bw + 12;
    const ty = by + bh / 2;
    ctx.strokeText(pct, tx, ty);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(pct, tx, ty);
  }

  /** 每帧把血条贴到小怪头顶，并按相机距离反算世界尺寸保持恒定屏幕占比 */
  #syncMinionBars() {
    const cam = this.camera || this.opts?.camera;
    // 牌子高 ≈ 视野高度的 2.4%（16:9 下约 13% 屏宽），比玩家名牌小一档
    const SCREEN_H = 0.024;
    const ASPECT = MINION_BAR_W / MINION_BAR_H;
    for (const m of this.minions) {
      const bar = m.bar;
      if (!bar) continue;
      // 倒地动作播放期间就收掉，不然血条会挂在尸体上
      if (!m.alive || m.dying || m.hp <= 0) {
        bar.spr.visible = false;
        continue;
      }
      bar.spr.visible = true;
      const headY = (m.def.fitHeight || 3) + 0.9;
      let h = bar.spr.scale.y;
      if (cam?.isPerspectiveCamera) {
        MINION_BAR_V.set(m.mesh.position.x, m.mesh.position.y + headY, m.mesh.position.z);
        const d = Math.max(2.5, cam.position.distanceTo(MINION_BAR_V));
        const viewH = 2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));
        h = viewH * SCREEN_H;
        bar.spr.scale.set(h * ASPECT, h, 1);
      }
      bar.spr.position.set(
        m.mesh.position.x,
        m.mesh.position.y + headY + h * 0.5,
        m.mesh.position.z,
      );
      const ratio = m.maxHp > 0 ? m.hp / m.maxHp : 0;
      const hp = Math.max(0, Math.round(m.hp));
      // 只在血量真的变了才重画 Canvas：每帧发光纹理上传的开销吃不消
      if (Math.abs(ratio - bar.ratio) > 0.001 || bar.hp !== hp) {
        bar.ratio = ratio;
        bar.hp = hp;
        this.#drawMinionHpBar(bar, ratio);
        bar.tex.needsUpdate = true;
      }
    }
  }

  /** 房主分配小怪网络 id（跨关只增不减，避免客机把旧 id 认成新怪） */
  #allocMinionNetId() {
    this.minionNetId = (this.minionNetId || 0) + 1;
    return this.minionNetId;
  }

  #spawnMinions(entries) {
    if (entries.length) audio.play('boss_minion_spawn', { gap: 120 });
    for (const entry of entries) {
      if (this.minions.length >= MAX_ACTIVE_MINIONS) break;
      const def = BOSS_MINIONS[entry.type];
      if (!def) continue;
      const mesh = new THREE.Group();
      mesh.position.set(entry.x, 0, entry.z);
      this.scene.add(mesh);
      const minion = {
        def, mesh, pos: new THREE.Vector3(entry.x, 0, entry.z),
        hp: def.hp, maxHp: def.hp, t: Math.random() * 6,
        hitCd: 0, castCd: 0, alive: true, dying: 0, heading: 0, swing: 0,
        netId: Number(entry.id) || this.#allocMinionNetId(),
        bar: this.#makeMinionHpBar(),
      };
      this.#loadMinionRig(minion);
      // 海克斯的小怪出场换成法阵，不再用会被读成漩涡的龙卷
      this.fx.play(this.variant === 'hex' ? 'fxMagicCircle' : 'tornado', entry.x, 0.8, entry.z);
      this.minions.push(minion);
    }
  }

  /** 把 walk/attack/death 三集的骨骼动画拼到同一只怪上 */
  #loadMinionRig(minion) {
    const def = minion.def;
    const loaded = []; // [url, 该文件的 clip 数]，调试用
    const build = async (gltf) => {
      const clips = [...(gltf.animations || [])];
      loaded.push([def.model, (gltf.animations || []).length]);
      if (def.clipModels?.length) {
        for (const url of def.clipModels) {
          try {
            const extra = await loadMinionModel(url);
            clips.push(...(extra.animations || []));
            loaded.push([url, (extra.animations || []).length]);
          } catch (e) {
            // 以前这里完全静默：少一集动作只会表现为"怪不播攻击/施法"，
            // 排查时根本看不出是文件没加载。至少留一条 warn。
            console.warn('[minion] 追加动作加载失败:', def.id, url, e?.message || e);
          }
        }
      }
      // 调试钩子：动画合并是静默的，缺一集只表现为"怪不播攻击"。
      // 把每个文件的 clip 数留一份，无头验收不用去猜是哪一步断了。
      if (typeof window !== 'undefined') {
        (window.__minionClips ||= {})[def.id] = {
          clips: clips.map((c) => c.name), loaded,
        };
      }
      const root = instantiateMonsterModel(gltf, { height: def.fitHeight, sink: 0.25 });
      minion.mesh.add(root);
      minion.model = root;
      if (!clips.length) return;

      const byName = new Map(clips.map((c) => [c.name, c]));
      const named = (key) => (def.anims?.[key] ? byName.get(def.anims[key]) : null);
      const match = (re) => clips.find((c) => re.test(c.name || ''));
      const walk = named('walk') || named('move') || match(/walk|run|move/i) || clips[0];
      const atk = named('attack') || match(/attack|atk|bite|claw/i);
      const cast = named('cast') || match(/skill|cast|spell/i);
      const die = named('die') || match(/death|die|dead/i);
      // 待机 / 格挡：给有这两段动作的小怪用（巨鲸鲨 idle、巨蟹 block）
      const idle = named('idle') || null;
      const block = named('block') || null;

      minion.mixer = new THREE.AnimationMixer(root);
      if (walk) {
        minion.walkAction = minion.mixer.clipAction(walk);
        minion.walkAction.play();
      }
      if (atk) {
        minion.attackAction = minion.mixer.clipAction(atk);
        minion.attackAction.setLoop(THREE.LoopOnce, 1);
        minion.attackAction.clampWhenFinished = true;
      }
      if (cast) {
        // 远程施法动作（血魔的 skill01）：原地抬手掷刀，比爪击更像"打出一道东西"
        minion.castAction = minion.mixer.clipAction(cast);
        minion.castAction.setLoop(THREE.LoopOnce, 1);
        minion.castAction.clampWhenFinished = true;
      }
      if (die) {
        minion.dieAction = minion.mixer.clipAction(die);
        minion.dieAction.setLoop(THREE.LoopOnce, 1);
        minion.dieAction.clampWhenFinished = true;
      }
      if (idle) {
        minion.idleAction = minion.mixer.clipAction(idle);
        minion.idleAction.setLoop(THREE.LoopRepeat, Infinity);
      }
      if (block) {
        minion.blockAction = minion.mixer.clipAction(block);
        minion.blockAction.setLoop(THREE.LoopOnce, 1);
        minion.blockAction.clampWhenFinished = true;
      }
      minion.walkSpeed = walk ? Math.max(0.1, walk.duration || 1) : 1;
    };
    loadMinionModel(def.model).then(build).catch(async (err) => {
      // 2026-12-13：一次重试。第二关同时召唤蟹 + 水母时，低配机会在解码阶段
      // 偶发失败；以前失败直接生成一个 radius 大小的红球，看起来像模型损坏。
      console.warn('[minion] 模型加载失败，重试一次:', def.id, def.model, err?.message || err);
      try {
        await new Promise((r) => setTimeout(r, 600));
        await build(await loadMinionModel(def.model));
        return;
      } catch (err2) {
        console.error('[minion] 模型加载最终失败，使用占位体:', def.id, def.model, err2?.message || err2);
      }
      // 兜底占位体：按 fitHeight 缩小，别再出现「比 BOSS 还大的红球」
      const r = Math.max(0.6, Math.min(def.radius, (def.fitHeight || def.radius * 2) * 0.45));
      const fallback = new THREE.Mesh(
        new THREE.SphereGeometry(r, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x661122, emissive: 0x220610, roughness: 0.9 }),
      );
      fallback.position.y = r;
      fallback.userData.ownGeometry = true; // 这个几何体是就地新建的，回收时可以释放
      minion.mesh.add(fallback);
    });
  }

  #updateMinions(dt) {
    // 小怪也跟随 BOSS 的锁定口径：草里的人不被点名，草外有人就先追草外的。
    const alive = this.#stealthTargets();
    for (const m of this.minions) {
      if (!m.alive) continue;
      m.t += dt;
      m.mixer?.update(dt);
      // 客机：位置向房主快照软对齐（AI 仍本地跑，只负责打自己这端的玩家）
      if (!this.isHost && m.netX != null) {
        const k = 1 - Math.exp(-6 * dt);
        m.pos.x += (m.netX - m.pos.x) * k;
        m.pos.z += (m.netZ - m.pos.z) * k;
      }
      // 死亡动作播完再移除，比瞬间消失有打击感
      if (m.dying) {
        m.dying -= dt;
        if (m.dying <= 0) this.#removeMinion(m);
        continue;
      }
      m.hitCd = Math.max(0, m.hitCd - dt);
      m.castCd = Math.max(0, (m.castCd || 0) - dt);
      m.blockCd = Math.max(0, (m.blockCd || 0) - dt);
      if (!alive.length) continue;
      let target = alive[0];
      let best = Infinity;
      for (const p of alive) {
        const d = Math.hypot(p.boat.pos.x - m.pos.x, p.boat.pos.z - m.pos.z);
        if (d < best) { best = d; target = p; }
      }
      const dx = target.boat.pos.x - m.pos.x;
      const dz = target.boat.pos.z - m.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      m.heading = Math.atan2(dx, dz);
      const reach = m.def.radius + 2.6;
      const rangedRange = m.def.rangedRange || 0;
      const bubbleRange = m.def.bubbleRange || 0;
      if (d <= reach) {
        // 近战：爪击（原地大弯月，命中即时结算）
        if (m.hitCd <= 0) {
          m.hitCd = m.def.attackCooldown || 1.4;
          m.idleAction?.stop();
          if (m.attackAction) {
            m.attackAction.reset();
            m.attackAction.play();
          } else {
            m.swing = 0.35;
          }
          this.#spawnSlashArc(m, target);
          if (target.id === this.myId && target.invuln <= 0) {
            this.#damagePlayer(target.id, m.def.contactDamage || 12, {
              awayFrom: { x: m.pos.x, z: m.pos.z },
              source: `💢 ${m.def.name}`,
              hitKind: 'grab',
            });
          }
        }
      } else if (rangedRange > 0 && d <= rangedRange && m.castCd <= 0) {
        // 远程（只有血魔）：停在原地抬手施法，掷出闪电弯刀
        // 伤害在读条飞到之后再结算（见 #updateArcs），视觉和掉血对得上
        m.castCd = m.def.rangedCooldown || 3.4;
        m.idleAction?.stop();
        if (m.castAction) {
          m.castAction.reset();
          m.castAction.play();
        } else {
          m.swing = 0.35;
        }
        this.#spawnFlyingBlade(m, target, m.def.rangedDamage || 8);
      } else if (bubbleRange > 0 && d <= bubbleRange && m.castCd <= 0) {
        // 巨鲸鲨吐泡泡：停下来鼓鳃张嘴，泡泡延迟 0.32s 才从嘴里出来
        // （对应吐泡泡动作第 8~9 帧的开颌时刻，不然动作还没张嘴泡泡就先飞了）
        m.castCd = m.def.bubbleCooldown || 9;
        m.idleAction?.stop();
        if (m.castAction) {
          m.castAction.reset();
          m.castAction.play();
        } else {
          m.swing = 0.35;
        }
        this.delayedHits.push({
          kind: 'whaleBubble', t: 0, delay: 0.32,
          minion: m, targetId: target.id,
        });
      } else {
        // 巨鲸鲨：进了泡泡射程、吐完一轮还在冷却、且没贴脸时原地待机鼓鳃，
        // 不再无脑复用 swim 循环；只有太近才往回游，其余情况继续追。
        const resting = bubbleRange > 0 && d <= bubbleRange && m.castCd > 0
          && d >= bubbleRange * 0.62;
        if (resting && m.idleAction) {
          if (m.walkAction?.isRunning()) m.walkAction.stop();
          if (!m.idleAction.isRunning()) m.idleAction.play();
        } else {
          // 追到近战距离 / 远程射程内。
          // 巨鲸鲨是远程炮台：进了泡泡射程后保持在射程外沿，
          // 冷却期间也往回游，不再一路冲到船脸上只剩咬人。
          let dir = 1;
          if (bubbleRange > 0 && d < bubbleRange * 0.62) dir = -1;
          const step = Math.min(m.def.speed, 14) * dt * dir;
          m.pos.x += (dx / d) * step;
          m.pos.z += (dz / d) * step;
          if (m.idleAction?.isRunning()) m.idleAction.stop();
          // 走路动画的播放速度跟着实际移速走，避免“滑步”
          if (m.walkAction) {
            if (!m.walkAction.isRunning()) m.walkAction.play();
            m.walkAction.setEffectiveTimeScale(
              THREE.MathUtils.clamp((m.def.speed || 8) / 6, 0.6, 1.8),
            );
          }
        }
      }
      m.swing = Math.max(0, m.swing - dt);
      const lunge = m.swing > 0 ? Math.sin((1 - m.swing / 0.35) * Math.PI) * 0.5 : 0;
      m.mesh.position.set(
        m.pos.x + Math.sin(m.heading) * lunge,
        0.18 + Math.sin(m.t * 6) * 0.06,
        m.pos.z + Math.cos(m.heading) * lunge,
      );
      m.mesh.rotation.y = m.heading;
      // 玩家高速撞小怪 → 击杀
      const me = this.localBoat;
      const md = Math.hypot(me.pos.x - m.pos.x, me.pos.z - m.pos.z);
      if (md < m.def.radius + 2.6 && me.speed > 9) {
        this.#damageMinion(m, me.speed * 0.9);
        me.vel.multiplyScalar(0.86);
      }
    }
    // 客机把攒下来的小怪伤害 10Hz 批量上报房主，由房主权威扣血/判死
    if (!this.isHost && this.pendingMinionHits.size) {
      this.minionHitTimer -= dt;
      if (this.minionHitTimer <= 0) {
        this.minionHitTimer = 0.1;
        this.net?.send({ t: 'bossMinionHit', hits: [...this.pendingMinionHits.values()] });
        this.pendingMinionHits.clear();
      }
    }
    // 血条的坐标/尺寸跟随后处理：上面的循环里有 continue 分支，
    // 放在循环外层才不会漏掉正在死亡动画里的小怪
    this.#syncMinionBars();
  }

  /** 距最近存活小怪的水平距离（没有小怪返回 Infinity） */
  #nearestMinionDist(x, z) {
    let best = Infinity;
    for (const m of this.minions) {
      if (!m.alive || m.dying) continue;
      const d = Math.hypot(m.pos.x - x, m.pos.z - z) - (m.def?.radius || 1);
      if (d < best) best = d;
    }
    return best;
  }

  /** BOSS 不在脸上时，K 重击转向最近的小怪 */
  #faceNearestMinion(me) {
    let best = null;
    let bd = Infinity;
    for (const m of this.minions) {
      if (!m.alive || m.dying) continue;
      const d = Math.hypot(m.pos.x - me.footPos.x, m.pos.z - me.footPos.z);
      if (d < bd) { bd = d; best = m; }
    }
    if (best) {
      me.footHeading = Math.atan2(best.pos.x - me.footPos.x, best.pos.z - me.footPos.z);
    }
  }

  /**
   * 下车技能对小怪的范围结算（2026-12-12 用户口径：只给技能加小怪判定，
   * 小怪吃 60% 伤害；普攻 J 仍然只打 BOSS）。
   */
  #damageMinionsAt(x, z, radius, dmg) {
    if (!(dmg > 0) || !this.minions.length) return;
    for (const m of this.minions) {
      if (!m.alive || m.dying) continue;
      if (Math.hypot(m.pos.x - x, m.pos.z - z) <= radius + (m.def?.radius || 1)) {
        this.#damageMinion(m, dmg);
      }
    }
  }

  /** 统一的扣血入口：炮弹 / 激光 / 陷阱 / 撞击 / 角色技能都走这里 */
  #damageMinion(m, dmg) {
    if (!m || !m.alive || m.dying || !Number.isFinite(dmg) || dmg <= 0) return 0;
    // 客机：小怪血量与死亡由房主权威结算。本机只做受击表现，
    // 伤害攒 0.1s 批量上报房主（#updateMinions 末尾），避免两端血条/死活不一致。
    if (!this.isHost && !this.solo) {
      this.#minionHitFeedback(m, dmg);
      const q = this.pendingMinionHits.get(m.netId);
      if (q) q.dmg += dmg;
      else this.pendingMinionHits.set(m.netId, { id: m.netId, dmg });
      return Math.min(m.hp, dmg);
    }
    const dealt = Math.min(m.hp, dmg);
    m.hp -= dealt;
    this.#minionHitFeedback(m, dmg, dealt);
    if (m.hp <= 0) this.#killMinion(m);
    return dealt;
  }

  /** 小怪受击表现：举盾格挡、金色碎裂、飘字（客机也播，数值仍以房主为准） */
  #minionHitFeedback(m, dmg, dealt = Math.min(m.hp, dmg)) {
    // 巨蟹举盾：命中但没打死时短暂格挡，冷却 1.4s 避免连发子弹把动作刷烂
    if (m.blockAction && m.hp > 0 && (m.blockCd || 0) <= 0) {
      m.blockCd = 1.4;
      m.blockAction.reset();
      m.blockAction.play();
    }
    this.#spawnBurst(m.pos.x, 1.6, m.pos.z, 0xffcf6a, 0.5);
    // 小怪也跳同一个字表，尺寸比 BOSS 小一号（0.75）
    this.#spawnDamageText(dealt, m.pos.x, (m.def.fitHeight || 3) * 0.75, m.pos.z, {
      crit: dealt >= 40,
      scale: 0.75,
    });
  }

  #killMinion(m) {
    if (m.dying) return;
    this.#startMinionDeath(m);
    this.opts.onToast?.(`💥 击破 ${m.def.name}`);
    // 客机不权威：补箱子/广播死亡都只由房主做，客机等 bossMinionDead
    if (!this.isHost && !this.solo) return;
    // 场上箱子太少时，小怪倒下补一个箱子
    if (this.itemBoxes.filter((b) => b.active).length < MINION_DROP_BOX_MIN) {
      const inactive = this.itemBoxes.find((b) => !b.active);
      if (inactive) {
        inactive.active = true;
        inactive.timer = 0;
        inactive.x = m.pos.x;
        inactive.z = m.pos.z;
      }
    }
    if (this.isHost) this.net?.send({ t: 'bossMinionDead', id: m.netId });
  }

  /** 倒地演出：两端共用（房主判死 / 客机收广播） */
  #startMinionDeath(m) {
    m.dying = m.dieAction ? Math.max(0.8, m.dieAction.getClip().duration * 0.9) : 0.4;
    m.walkAction?.stop();
    m.idleAction?.stop();
    m.blockAction?.stop();
    if (m.attackAction) m.attackAction.stop();
    if (m.dieAction) {
      m.dieAction.reset();
      m.dieAction.play();
    }
    this.fx.play('explosion', m.pos.x, 1.0, m.pos.z);
  }

  #removeMinion(m) {
    m.alive = false;
    this.scene.remove(m.mesh);
    this.#disposeMinionMesh(m.mesh);
    this.#disposeMinionBar(m);
    m.mixer?.stopAllAction();
    m.mixer = null;
  }

  /** 回收小怪血条：Sprite 和 Canvas 纹理都是每只怪独占的，必须手动释放 */
  #disposeMinionBar(m) {
    const bar = m.bar;
    if (!bar) return;
    this.scene.remove(bar.spr);
    bar.spr.material.dispose();
    bar.tex.dispose();
    m.bar = null;
  }

  /**
   * 回收小怪网格。几何体与缓存 gltf 共享（SkeletonUtils 克隆不会复制 geometry），
   * 无条件 dispose 会把后续召唤出来的同一只怪的显存缓冲一起销毁；
   * 每只怪单独 clone 的材质则需要回收，否则连刷小怪会持续泄漏。
   */
  #disposeMinionMesh(mesh) {
    mesh.traverse((o) => {
      if (!o.isMesh) return;
      if (o.userData.ownGeometry) o.geometry?.dispose();
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of mats) mat.dispose?.();
    });
  }

  // ---------- 道具 ----------
  #buildItemBoxes() {
    // 与道具赛同一套外观：蓝色金属框 + 自发光面板 + 独立问号 + 水面光环 + 环绕光点
    this.boxField = new ItemBoxField(this.scene, ARENA_ITEM_SPOTS.length, {
      size: 2.4,
      floatHeight: 1.6,
      bob: 0.24,
      spin: 0.5,
      phase: 1.1,
    });
    for (const spot of ARENA_ITEM_SPOTS) {
      this.itemBoxes.push({
        x: spot.x, z: spot.z, active: true, timer: 0,
      });
    }
  }

  #resetItemBoxes() {
    const offsets = this.bossDef.id === 'knight_thunder' ? [[32,-6],[0,35],[-32,6],[0,-35]] : [];
    for (const [index,b] of this.itemBoxes.entries()) {
      const spot = ARENA_ITEM_SPOTS[index];
      [b.x,b.z] = offsets[index] || [spot.x,spot.z];
      b.active = true;
      b.timer = 0;
    }
  }

  #updateItemBoxes(dt) {
    // 下车角色战（怪物模式 / 海克斯共用这套流程）：场地只留 BOSS 与角色，
    // 道具箱整体收起并停用拾取 —— 人已经站在地面上，踩着箱子开道具既不合理，
    // 2.4m 的大箱子在贴脸近战镜头里还会挡住 BOSS 的抬手动作。
    // 只切 visible + 提前 return：箱子的 active/timer 一律原样保留，
    // 复活回到驾驶座后自动恢复，不需要重建 boxField。
    const onFoot = !!this.players.get(this.myId)?.onFoot;
    if (onFoot !== this._boxesHiddenFoot) {
      this._boxesHiddenFoot = onFoot;
      this.boxField?.setVisible?.(!onFoot);
    }
    if (onFoot) return;
    for (const box of this.itemBoxes) {
      if (!box.active) {
        box.timer -= dt;
        if (box.timer <= 0) box.active = true;
        continue;
      }
      const d = Math.hypot(this.localBoat.pos.x - box.x, this.localBoat.pos.z - box.z);
      if (d < 4.6) {
        const me = this.players.get(this.myId);
        if (!me?.alive) continue;
        const slot = this.myItems.findIndex((it) => !it);
        if (slot < 0) continue;
        box.active = false;
        // 海克斯：道具补给（boxes）减半，贪婪规则通过 boxRate 再乘一档
        box.timer = 8 * (this.hexMods.boxRate || 1) * (this.#hexHas('boxes') ? 0.5 : 1);
        const type = this.#pickItemId();
        this.myItems[slot] = type;
        this.fx.play('ring', box.x, 1.2, box.z);
        // 联动「寒霜补给」：开箱附赠短护盾
        if (this.hexMods.boxShield > 0) {
          this.localBoat.shieldTimer = Math.max(
            this.localBoat.shieldTimer || 0, this.hexMods.boxShield,
          );
          this.fx.play('shield', box.x, 1.2, box.z, 0.7);
        }
        this.opts.onToast?.(`拾取 ${BOSS_ITEM_DEFS[type].icon} ${BOSS_ITEM_DEFS[type].name}`);
      }
    }
    this.boxField?.update(this.stageElapsed, this.itemBoxes);
  }

  /**
   * 本关可掉落的道具池。
   * 带 bossOnly 标签的专属道具只在对应 BOSS 登场时进池：
   *   - 经典模式：打第六关圣翼裁决者时才有那四件；
   *   - 海克斯：按本层实际抽到的 BOSS 判断（圣翼可能出现在任意一层），
   *     不是按当前层号判断，所以别的 BOSS 层不会掉出用不上的圣翼道具。
   */
  #itemPool() {
    const bossId = this.bossDef?.id;
    const pool = ITEM_IDS.filter((id) => {
      const only = BOSS_ITEM_DEFS[id].bossOnly;
      return !only || only === bossId;
    });
    return pool.length ? pool : ITEM_IDS;
  }

  #pickItemId() {
    const pool = this.#itemPool();
    return pool[Math.floor(Math.random() * pool.length)];
  }

  #bindInput() {
    if (!this.input) return;
    // 怪物模式保留 W/↑ 油门，道具槽改用 Q/E/1。
    // skillMode 必须显式归位：input 是全局单例，若上一局是在下车状态结束的，
    // 它会残留 true，把这一局的 Q/E/1 全吞掉。
    this.input.bossItemMode = true;
    this.input.skillMode = false;
    this.input.onItem = (slot) => {
      if (this.phase !== 'fight') return;
      // 下线战斗阶段 1 键让给角色技能，道具槽只认船内状态（双保险）
      if (this.players.get(this.myId)?.onFoot) return;
      const item = this.myItems[slot];
      if (!item) return;
      this.myItems[slot] = null;
      this.#useItem(item);
      // 道具回响 / 爆破·过载：都在"真的用掉一件道具"时叠层
      const hb = this.hexBuffs.get(this.myId);
      if (hb) {
        if (hb.itemEcho) hb.itemEchoT = hb.itemEcho;
        if (this.hexMods.overload) {
          hb.overloadStack = Math.min(3, (hb.overloadStack || 0) + 1);
          hb.overloadT = 5;
        }
      }
    };
  }

  // 对 BOSS 造成伤害：本地记账 + 客机上报主机
  #dealBossDamage(dmg, { crit = false, pos = null, owner = null, status = null, stagger = 0, contributors = null, weak = false, hero = false } = {}) {
    // 破甲标枪的虚弱窗口：受伤 ×1.6，同时攻击累积的韧性 ×2
    if ((this.bossStatus.vulnerable || 0) > 0) {
      dmg *= 1.6;
      stagger *= 2;
    }
    // 重伤窗口：比虚弱弱一档的奖励，和虚弱叠乘但不额外翻倍破韧
    if ((this.bossStatus.heavyWound || 0) > 0) dmg *= 1.35;
    // 被深水炸弹压在水里时是奖励窗口：挨打 +25%
    if ((this.bossStatus.dive || 0) > 0) dmg *= 1.25;
    // 第二关：四核全破后的弱点窗口
    if (this.weakT > 0) dmg *= BOSS_CORE_WAVE.weaknessMul;
    // 破韧跪地：前三关的破防窗口，全场伤害 ×damageMul
    if (this.boss?.staggerTimer > 0) dmg *= BOSS_STAGGER.damageMul;
    if (!this.boss || this.boss.dead || !Number.isFinite(dmg) || dmg <= 0) return 0;
    // 腐朽的（精英前缀）：护壳窗口内完全免疫，不跳伤害数字也不计输出
    if (this.prefixInvulnT > 0) return 0;
    // 腾空到高空时不可命中：不跳伤害数字、不记输出统计、不叠韧性，
    // 否则血条不动却满屏“-120”，玩家会以为打中了但没生效。
    if (this.boss.airborne) return 0;
    const byId = owner || this.myId;
    const b = this.boss;
    const requested = dmg;
    dmg = this.#applyBossHit(contributors || [byId], requested);
    if (!dmg) return 0;
    if (hero) weak = this.#heroFlank(byId);
    if (this.isHost) this.#rewardBossHit(byId, weak, status);
    const x = pos?.x ?? b.pos.x;
    const z = pos?.z ?? b.pos.z;
    this.#spawnDamageText(
      dmg, x, Math.max(2.4, (b.def.height || 6) * 0.55), z,
      { crit: crit || dmg >= 40, weak: weak || this.weakT > 0 },
    );
    // 自己的伤害才有金属闷响（队友/AI 的命中不播，否则就是一路嘟嘟嘟）
    // 弱点窗口内换成更"脆"的暴击音
    if (byId === this.myId) {
      audio.play(weak || crit || this.weakT > 0 ? 'weak_crit' : 'boss_damage_ranged', { gap: 120 });
      if ((weak || crit) && this.stageElapsed >= (this.nextImpact || 0)) {
        this.nextImpact = this.stageElapsed + 0.28;
        this.hitStop = Math.max(this.hitStop, crit ? 0.045 : 0.025);
        this.#shakeCamera(crit ? 0.32 : 0.16);
        if (weak) this.skillFx.sparks({ x, y: 2.5, z, color: 0x67eaff, count: 10, up: 3, spread: 1.5 });
      }
    }
    // 韧性只在主机结算：客机把自己的增量塞进 bossHit 一起上报，
    // 否则三端各自破韧会出现“我这边跪了你那边还站着”。
    if (stagger > 0 && this.isHost) {
      if (this.boss.addStagger(stagger)) this.#onBossStagger();
    }
    if (!this.isHost) {
      // 顺带把控制状态送上去：BOSS 的 AI 只在主机跑，客机的 debuff 不送等于没放
      const hit = { id: 'boss', dmg: requested };
      if (hero) hit.hero = true;
      else if (weak) hit.weak = true;
      if (status) hit.status = status;
      if (stagger > 0) hit.stagger = stagger;
      this.net?.send({ t: 'bossHit', stage:this.stage, from: this.myId, hits: [hit] });
    }
    return dmg;
  }

  /**
   * 弱点判定。
   * 前三关：正面装甲 0.85×、侧面 1.25×、背后 1.45× —— 侧后仍有优势，
   * 但不再像以前那样“绕圈就稳赢”，真正的爆发留给破韧跪地窗口（×2.2）。
   * 第四关没有破韧机制，保持原来的 0.72 / 1.9 / 2.4，强度不变。
   */
  #weaknessMul(x, z, owner = null) {
    const b = this.boss;
    if (!b) return 1;
    const dx = x - b.pos.x;
    const dz = z - b.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const dot = (dx * Math.sin(b.heading) + dz * Math.cos(b.heading)) / len;
    const staggerStage = this.ruleStage <= 3;
    if (dot > 0.62) {
      // 破甲弹头：正面装甲不再减伤（背面弱点仍然更香，只是不再惩罚正面）
      if (this.hexBuffs.get(owner || this.myId)?.pierceFront) return 1;
      return staggerStage ? 0.85 : 0.72;
    }
    if (dot < -0.2) return staggerStage ? 1.45 : 2.4;    // 背部核心
    return staggerStage ? 1.25 : 1.9;                    // 侧面弱点
  }

  /** 主炮命中：弱点倍率 → 伤害 → 韧性累积 → 命中特效 */
  #applyWeaponHit(base, x, z, def, extra = {}) {
    const b = this.boss;
    if (!b || b.dead || !def) return;
    // 第二关能量核心：核心升起期间打中核心只扣核心，不进 BOSS 的弱点倍率
    const core = this.#coreAt(x, z);
    if (core) {
      const coreDmg = base * (extra?.crit ? 1.5 : 1);
      this.#spawnBurst(x, 2.4, z, 0xffb15a, 0.9);
      this.#damageCore(core.i, coreDmg);
      this.net?.send({ t: 'bossCoreHit', i: core.i, dmg: coreDmg, from: this.myId });
      // 核心爆点同步：飘字已由 bossCoreHit 让各端 #damageCore 自己播，这里只补火星。
      this.#broadcastHitFx({ x, y: 2.4, z, bursts: [{ color: 0xffb15a, scale: 0.9 }] });
      return;
    }
    const mul = this.#weaknessMul(x, z, extra?.owner);
    // 海克斯：卡牌/核心/规则的输出加成按“开火的人”结算，队友的卡不会加到自己身上
    const dmg = base * mul * (extra?.crit ? 1.5 : 1) * this.#hexDamageMul(extra?.owner);
    // 破韧：打弱点转化率高，正面装甲几乎攒不动；BOSS 出招预警时额外奖励（抓后摇）
    const weak = mul >= 1.2;
    let stagger = dmg * (weak ? BOSS_STAGGER.gainWeak : BOSS_STAGGER.gainOther);
    if (b.state === 'telegraph') stagger += dmg * BOSS_STAGGER.gainTelegraph;
    const dealt = this.#dealBossDamage(dmg, { crit: !!extra?.crit || mul >= 2, weak, pos: { x, z }, owner: extra?.owner, stagger });
    // 潮汐·连击：连续命中叠层，2 秒不中就清零（在 #updatePlayers 里递减）
    const hb = this.hexBuffs.get(extra?.owner || this.myId);
    if (hb && this.hexMods.comboStackPct) {
      hb.comboStack = Math.min(10, (hb.comboStack || 0) + 1);
      hb.comboT = 2;
    }
    const mainColor = def.color || 0xffd28a;
    const mainScale = weak ? 1.2 : 0.72;
    this.#spawnBurst(x, 1.5, z, mainColor, mainScale);
    if (weak) this.#spawnBurst(x, 2.4, z, 0xff6a30, 1.0);
    // 主炮爆点与伤害飘字同步：房主自己开火也发，客机才看得到打中反馈。
    // 主炮原本不震屏，这里也不加，保持本机手感不变。
    this.#broadcastHitFx({
      x, y: 1.5, z,
      bursts: [
        { color: mainColor, scale: mainScale },
        ...(weak ? [{ dy: 0.9, color: 0xff6a30, scale: 1 }] : []),
      ],
      dmg: dealt, crit: mul >= 2,
      dmgY: Math.max(2.4, (b.def.height || 6) * 0.55),
    });
  }

  #applyBossHit(contributors, amount) {
    if (!this.boss || this.prefixInvulnT > 0) return 0;
    if (this.trial?.sealed) {
      const floor = this.boss.maxHp * 0.5;
      const protection = this.trial.result === 'active' ? 0.25 : 1;
      amount = Math.min(amount * protection, Math.max(0, this.boss.hp - floor));
    }
    if (this.storm) amount = this.storm.cap(this.boss.hp, this.boss.maxHp, amount);
    if (this.realm) amount = this.realm.cap(this.boss.hp, this.boss.maxHp, amount);
    const dealt = this.boss.applyDamage(amount);
    if (!(dealt > 0)) return 0;
    this.totalDamage += dealt;
    const share = dealt / contributors.length;
    for (const owner of contributors) {
      this.damageByPlayer.set(owner, (this.damageByPlayer.get(owner) || 0) + share);
      this.#addAggro(owner, share);
    }
    if (this.seraphClones && !this.boss.dead) this.#breakSeraphClones();
    return dealt;
  }

  #addAggro(id, dmg) {
    if (!id) return;
    this.aggro.set(id, (this.aggro.get(id) || 0) + dmg);
  }

  #applyBeacon(target, msg, heal, ratio) {
    if (!target.alive) {
      this.#respawnPlayer(target, { consumeRevive: false, hpRatio: ratio });
      return;
    }
    const before = target.hp;
    const maxHp = target.maxHp || PLAYER_MAX_HP;
    target.hp = msg.src === 'heroUltRevive'
      ? Math.max(before, Math.round(maxHp * ratio))
      : Math.min(maxHp, before + heal);
    this.#recordHeal(msg.by || msg.id, target.hp - before);
  }

  #healedHealth(ids) {
    return Object.fromEntries(ids.map((id) => [id, this.players.get(id)?.hp]));
  }

  /** 结算统计：按治疗者累计治疗量（只记真正加上去的血，过量治疗不算） */
  #recordHeal(id, amount) {
    if (!id || !(amount > 0)) return;
    this.healByPlayer.set(id, (this.healByPlayer.get(id) || 0) + amount);
  }

  /** 结算统计：救援次数（把队友从沉船状态拉起来才 +1） */
  #recordRescue(id) {
    if (!id) return;
    this.rescueByPlayer.set(id, (this.rescueByPlayer.get(id) || 0) + 1);
  }

  /** 阶段 MVP：输出 1.0 / 治疗 0.7 / 救援 150 / 承伤 -0.25 的粗排，只用于展示 */
  #stageMvp() {
    let best = null;
    let bestScore = 0;
    for (const p of this.players.values()) {
      const score = (this.damageByPlayer.get(p.id) || 0)
        + (this.healByPlayer.get(p.id) || 0) * 0.7
        + (this.rescueByPlayer.get(p.id) || 0) * 150
        - (p.taken || 0) * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = {
          id: p.id,
          name: this.order.find((e) => e.id === p.id)?.name || p.id,
          score: Math.round(score),
          me: p.id === this.myId,
        };
      }
    }
    return best;
  }

  /** 当前被 BOSS 盯上的人（最近输出最高） */
  #topAggro() {
    let best = null;
    let bestV = 6;
    for (const [id, v] of this.aggro) {
      if (v > bestV) { bestV = v; best = id; }
    }
    return best;
  }

  #decayAggro(dt) {
    const k = Math.exp(-0.5 * dt);
    for (const [id, v] of this.aggro) {
      const nv = v * k;
      if (nv < 1) this.aggro.delete(id);
      else this.aggro.set(id, nv);
    }
  }

  // ---------- 协同：靠近充能 → 双人同时按 F（赛艇阶段）/ 全员 1 秒内按 F（下车角色挑战）----------
  // 参赛者位置：下车后用 footPos，否则用 boat.pos。协同累积与合击距离都读这个，
  // 否则下车后船停在原地，两个角色明明站一起却判成"离队友太远"。
  #comboPos(p) {
    return (p?.onFoot && p.footPos) ? p.footPos : p?.boat?.pos;
  }

  /**
   * 全队协同就绪：每个真人参赛者（非 AI、非自己）的 charge 都必须 ≥100。
   * AI 陪练不单独攒协同（它们由房主自动带），视为就绪。
   * comboPeers 4Hz 广播、2s 过期，正常联机下每 0.25s 刷新一次；掉线者过期后不算阻塞。
   */
  #allTeammatesComboReady() {
    if (this.solo) return true;
    for (const entry of this.order || []) {
      if (entry.ai || entry.id === this.myId) continue;
      const v = this.comboPeers.get(entry.id);
      // 还没上报过的真人 = 没就绪（第一次上报前 HUD 会显示未就绪，符合预期）
      if (!v || v.charge < 100) return false;
    }
    return true;
  }

  /**
   * 房主最终闸门（2026-12-05 用户要求）：本机 + 每个真人队友的 charge 必须都 ≥100，
   * 且队友进度必须是 2 秒内的新鲜数据。客机只能用这个结果决定放行/拒绝，
   * 绝不允许「客机自己满了就 fire」——房主没满时任何端都不能释放。
   */
  #hostTeamComboReady() {
    if (this.comboCharge < 100) return false;
    if (this.solo) return true;
    for (const entry of this.order || []) {
      if (entry.ai || entry.id === this.myId) continue;
      const v = this.comboPeers.get(entry.id);
      if (!v || v.t <= 0 || v.charge < 100) return false;
    }
    return true;
  }

  #heroFlank(id) {
    const player = this.players.get(id);
    return !!player?.onFoot && !!player.footPos && this.#weaknessMul(player.footPos.x, player.footPos.z, id) >= 1.2;
  }

  #rewardBossHit(id, weak, status) {
    if (status?.silence > 0 && !this.boss.dead && this.boss.interruptCast()) this.#rewardParty('interrupt', id);
    if (weak) this.#rewardParty('flank', id);
  }

  #rewardParty(kind, id = null) {
    if (!this.isHost || this.phase !== 'fight' || (id != null && this.players.get(id)?.ai)) return;
    const bonus = this.partyCharge.award(kind, id, this.stageElapsed);
    if (!bonus) return;
    this.comboCharge = this.partyCharge.receive(bonus, this.comboCharge, this.stageElapsed);
    this.net?.send({ t: 'bossComboState', from: this.myId, stage: this.stage, bonus, c: Math.floor(this.comboCharge) });
  }

  #updateCombo(dt, me) {
    this.comboCd = Math.max(0, this.comboCd - dt);
    this.teamUltCd = Math.max(0, this.teamUltCd - dt);
    // 队友进度 2 秒没更新就当过期，避免 HUD 一直挂着旧数字
    for (const [id, v] of this.comboPeers) {
      v.t -= dt;
      if (v.t <= 0) this.comboPeers.delete(id);
    }
    const myPos = this.#comboPos(me);
    if (!myPos) return;

    const mates = [...this.players.values()].filter(
      (p) => p.alive && p.id !== this.myId && me?.alive,
    );
    let near = null;
    let nearD = Infinity;
    for (const p of mates) {
      const pp = this.#comboPos(p);
      if (!pp) continue;
      const d = Math.hypot(pp.x - myPos.x, pp.z - myPos.z);
      if (d < nearD) { nearD = d; near = p; }
    }
    this.comboMateId = near?.id || null;
    if (this.comboPinT > 0) {
      // 协同伙伴道具生效中：锁满，不按"离队友远近"重算（分开躲技能也不掉）
      this.comboPinT = Math.max(0, this.comboPinT - dt);
      this.comboCharge = 100;
    } else if (near && nearD < 24 && this.phase === 'fight') {
      // 两个人靠在一起才能攒协同：分开躲技能就会掉
      this.comboCharge = Math.min(100, this.comboCharge + dt * 16);
    } else if (this.solo && this.phase === 'fight' && me?.onFoot) {
      // 单人挑战：只有自己一个参赛者，没有"队友靠近"可言；
      // 下车角色战中改为缓慢自攒，否则协同永远为 0，全员大招在单人模式根本放不出来。
      // 速率压到联机的一半（8/s ≈ 12.5s 攒满），保持大招的珍贵感。
      this.comboCharge = Math.min(100, this.comboCharge + dt * 8);
    } else {
      if (this.stageElapsed >= this.partyCharge.until) this.comboCharge = Math.max(0, this.comboCharge - dt * 12);
    }
    // 全队门槛（2026-12-05 用户要求）：所有真人参赛者的协同都必须满，不能各自满了各自放。
    // comboPeers 由 bossComboState 广播同步，每台端拿到的全队进度一致；AI 陪练自动满足。
    const teamReady = this.#allTeammatesComboReady();
    // 用户口径：F 大招无次数/冷却限制，只要协同值集满就能放；
    // 释放后 comboCharge 归零，重新攒满本身就是间隔，不再叠加 teamUltCd 闸门。
    this.comboReady = this.comboCharge >= 100 && teamReady && this.comboCd <= 0;
    if (this.comboReady && !this.comboReadyPrev) audio.play('synergy');
    this.comboReadyPrev = this.comboReady;

    // 自己的进度同步给队友（4Hz 足够，没必要每帧发）
    this.comboSyncT -= dt;
    if (this.comboSyncT <= 0) {
      this.comboSyncT = 0.25;
      this.net?.send({ t: 'bossComboState', from: this.myId, c: Math.floor(this.comboCharge) });
    }

    // ---- 全员团队大招窗口：1.5 秒内所有存活真人必须一起按 F ----
    if (this.teamUltArmed) {
      this.teamUltArmT = Math.max(0, this.teamUltArmT - dt);
      if (this.teamUltArmT <= 0) {
        this.teamUltArmed = false;
        // 结算权只归房主/单人：客机收到 arm 后只走演出时钟，不能自行 fire。
        // 窗口结束时再校验一次：全队协同必须满，且每个存活真人都按过 F。
        if (!this.teamUltFired && (this.isHost || this.solo)) {
          if (!this.#hostTeamComboReady()) {
            this.teamUltPeers.clear();
            this.#clearTeamUltLock();
            this.opts.onToast?.('协同中断：全队协同值不足');
            if (!this.solo) this.net?.send({ t: 'bossTeamUlt', op: 'reject', to: '*', by: this.myId, why: 'combo' });
          } else if (!this.#teamUltAllPressed()) {
            this.teamUltPeers.clear();
            this.#clearTeamUltLock();
            this.opts.onToast?.('协同没接上：全队要在 1 秒内一起按 F');
            if (!this.solo) this.net?.send({ t: 'bossTeamUlt', op: 'reject', to: '*', by: this.myId, why: 'press' });
          } else {
            this.opts.onToast?.('⚡ 协同终焉 · 全员裁决！');
            this.#fireTeamUlt();
          }
        }
      }
    }

    // ---- 双人合击预备窗口（赛艇阶段，保留原逻辑）----
    if (this.comboArmed) {
      this.comboArmT = Math.max(0, this.comboArmT - dt);
      if (this.comboArmT <= 0 && this.comboArmed) {
        this.comboArmed = false;
        this.opts.onToast?.('协同没接上：需要队友在同一时间按 F');
      }
    }
    if (this.comboAiArmT > 0) {
      this.comboAiArmT -= dt;
      if (this.comboAiArmT <= 0) this.#fireCombo(this.comboAiMate);
    }

    const held = !!this.input?.combo;
    if (held && !this.comboHeld) {
      // 团队大招窗口开着时，所有人的 F 都算补按（包括还在船上的队友）；
      // 窗口没开才按原逻辑分角色 / 赛艇合击。
      if (this.teamUltArmed && !this.teamUltFired) this.#teamUltPressSelf();
      else if (me?.onFoot) this.#armTeamUlt();
      else this.#armCombo(near);
    }
    this.comboHeld = held;
  }

  /** 按下 F：自己进入预备，等队友在同一个窗口里也按下 */
  #armCombo(near) {
    if (!this.comboReady || this.comboArmed) return;
    if (!near) {
      this.opts.onToast?.('协同合击需要一名队友');
      return;
    }
    const d = Math.hypot(
      near.boat.pos.x - this.localBoat.pos.x,
      near.boat.pos.z - this.localBoat.pos.z,
    );
    if (d > 26) {
      this.opts.onToast?.('协同合击要靠近队友才能发动');
      return;
    }
    this.comboArmed = true;
    this.comboArmT = 1.2;
    this.net?.send({ t: 'bossComboArm', from: this.myId });
    if (near.ai) {
      // AI 没有输入，靠 0.35s 的延迟假装它跟着按下了 F
      this.comboAiArmT = 0.35;
      this.comboAiMate = near;
      this.opts.onToast?.('已预备协同，AI 队友正在跟上…');
    } else {
      this.opts.onToast?.('已预备协同，等队友同时按 F');
    }
  }

  #fireCombo(mate) {
    const boat = this.localBoat;
    const b = this.boss;
    if (!boat || !b || b.dead) return;
    this.comboArmed = false;
    this.comboArmT = 0;
    this.comboAiArmT = 0;
    this.comboAiMate = null;
    this.comboCharge = 0;
    this.comboReady = false;
    this.comboCd = 14;
    const ax = boat.pos.x;
    const az = boat.pos.z;
    const bx = b.pos.x;
    const bz = b.pos.z;
    this.#playComboFx(ax, az, bx, bz);
    this.#shakeCamera(0.9);
    this.hitStop = Math.max(this.hitStop, 0.08);
    const dmg = 260;
    // 破防：BOSS 定身 3.2 秒，双人集火窗口。先写 bossStatus 再结算伤害，
    // 状态就能随同一条 bossHit 送到主机——客机放的协同合击也要真的定住 BOSS
    this.bossStatus.root = Math.max(this.bossStatus.root || 0, 3.2);
    this.#dealBossDamage(dmg, {
      crit: true, pos: { x: bx, z: bz }, status: { root: 3.2 },
      stagger: dmg * BOSS_STAGGER.gainWeak,
    });
    const mateName = this.order?.find((e) => e.id === mate?.id)?.name || '队友';
    this.opts.onToast?.(`🤝 与 ${mateName} 同时按下 F，协同合击！BOSS 破防 3 秒`);
    // 完整广播（船位 + BOSS 位），其他客户端照着播同一套特效
    this.net?.send({
      t: 'bossComboFire', from: this.myId, ax, az, bx, bz, mate: mate?.id || null,
    });
  }

  // ---------- 全员团队大招（角色挑战 BOSS）----------
  /**
   * 任一下车参赛者按 F：只是「请求」。
   * 房主/单人本机直接开窗口；客机必须把请求送给房主，由房主复核全队协同后统一广播。
   */
  #armTeamUlt() {
    const me = this.players.get(this.myId);
    if (!me?.onFoot || !me.alive) return;
    // 已经开了窗口：这次按下算“补按”，只登记名单，不重置窗口。
    if (this.teamUltArmed) { this.#teamUltPressSelf(); return; }
    if (!this.comboReady) {
      this.opts.onToast?.('协同未满：需要全队协同值都攒满');
      return;
    }
    // 用户口径：从按下 F 到特效结束全程无敌，预备窗口也一起算进去。
    me.teamUltPrepT = 1.6;
    // 按下 F 当帧就锁住走位/闪避/攻击，预备窗口内也不许乱跑；fire 后由演出时长续锁。
    // 1.6s = 1.0s 窗口 + 最多 ~0.5s 的网络到达差，保证收到 fire 前不会提前解锁。
    me.teamUltLockT = Math.max(me.teamUltLockT || 0, 1.6);
    if (this.isHost || this.solo) {
      this.#hostStartTeamUlt(this.myId);
      return;
    }
    // 客机先进入本地预备态，等房主统一广播 arm；房主没放行前不会自己放。
    this.net?.send({ t: 'bossTeamUlt', op: 'request', by: this.myId });
    this.opts.onToast?.('⚡ 协同终焉已请求 · 等房主确认全队状态');
  }

  /** 窗口内按 F：所有人（包括还在船上的队友）都能补按，只登记不重置窗口 */
  #teamUltPressSelf() {
    const me = this.players.get(this.myId);
    if (!me?.alive || !this.teamUltArmed || this.teamUltFired) return;
    if (!this.comboReady) {
      this.opts.onToast?.('协同未满：需要全队协同值都攒满');
      return;
    }
    me.teamUltPrepT = 1.6;
    me.teamUltLockT = Math.max(me.teamUltLockT || 0, 1.6);
    if (this.isHost || this.solo) this.#hostTeamUltPress(this.myId);
    else this.net?.send({ t: 'bossTeamUlt', op: 'request', by: this.myId });
  }

  /** 房主：登记窗口内某位真人补按 F（不重置窗口） */
  #hostTeamUltPress(by) {
    if (!this.isHost && !this.solo) return;
    if (!this.teamUltArmed || this.teamUltFired) return;
    const p = this.players.get(by);
    if (!p?.alive) return;
    if (this.teamUltPeers.has(by)) return;
    p.teamUltPrepT = this.teamUltArmT;
    this.teamUltPeers.add(by);
    const name = this.order?.find((o) => o.id === by)?.name || '队友';
    this.opts.onToast?.(`⚡ ${name} 已按下 F`);
    this.net?.send({ t: 'bossTeamUlt', op: 'arm', by, peers: [by] });
  }

  /** 窗口结束时：所有存活真人玩家（无论下车/船上）都必须在窗口内按过 F */
  #teamUltAllPressed() {
    const need = [];
    for (const p of this.players.values()) {
      if (!p || p.ai || !p.alive) continue;
      need.push(p.id);
    }
    return need.length > 0 && need.every((id) => this.teamUltPeers.has(id));
  }

  /**
   * 统一的协同演出排程：房主广播 fire 后，所有客户端都再等 startIn 才开场。
   * 这样卡片的出现、骨骼起手、收势落在同一时间点附近，不会各家各播各的。
   */
  #scheduleTeamUltShow(data) {
    const lead = Math.max(0, Number(data.startIn) || 0);
    this.teamUltPending = { ...data, t: lead };
    // 从开场前就锁住参战者：预备窗口结束到卡片出现之间也不许走动/放技能。
    for (const e of data.participants || []) {
      const q = this.players.get(e.id);
      if (q) q.teamUltLockT = Math.max(q.teamUltLockT || 0, lead + TEAM_ULT_SHOW_LOCK);
    }
  }

  /** 排程倒计时：到点后再播过场卡片与整段特效时间轴。 */
  #updateTeamUltPending(dt) {
    const pend = this.teamUltPending;
    if (!pend) return;
    pend.t -= dt;
    if (pend.t > 0) return;
    this.teamUltPending = null;
    this.teamUltCutsceneT = 3.0;
    this.#showTeamUltCutscene(pend.names || [], pend.cards);
    // B 版协同语音：和卡片同一帧起，全端都播（房主/客机走的是同一个入口）
    this.#playTeamUltVoices(pend.cards);
    this.#playTeamUltFx(pend.participants || [], pend.bx || 0, pend.bz || 0, pend.onImpact);
  }

  /**
   * B 版协同语音：所有人听得到全部参赛角色的台词。
   * 不新增网络消息 —— cards 是 fire 载荷里已有的字段，每张卡自带 characterId。
   * 同一个角色重复出现只喊一句（5 个相同角色叠 5 遍只会变成噪音）。
   */
  #playTeamUltVoices(cards) {
    const mine = this.charRigs?.get(this.myId)?.def?.id || '';
    const ids = [];
    for (const card of cards || []) {
      const id = card?.characterId;
      if (!id || !VOICE_CHARS.has(id) || ids.includes(id)) continue;
      ids.push(id);
    }
    ids.slice(0, 5).forEach((id, i) => {
      audio.play(`voice_${id}_ult_team`, {
        gap: 0,
        vol: 0.8,
        at: i * TEAM_ULT_VOICE_STEP,
        // 别人的声音是"隔着距离"来的：低通削掉高频嘶鸣，错峰后才不像五个人贴脸喊
        lowpass: id === mine ? 0 : 2200,
      });
    });
  }

  /** 窗口失败/被拒绝：解除本机真人的协同移动锁，别把人一直定在原地。 */
  #clearTeamUltLock() {
    for (const p of this.players.values()) {
      if (p && !p.ai) {
        p.teamUltLockT = 0;
        p.teamUltPrepT = 0;
      }
    }
  }

  /** 只有房主能开窗口；任何真人未满都发送 reject，窗口不启动。 */
  #hostStartTeamUlt(by) {
    if (!this.isHost) return;
    // 窗口已经开着：这次请求就是“补按”，只登记，不重置倒计时。
    if (this.teamUltArmed && !this.teamUltFired) {
      this.#hostTeamUltPress(by);
      return;
    }
    if (!this.#hostTeamComboReady()) {
      if (by === this.myId) this.#clearTeamUltLock();
      if (by === this.myId) this.opts.onToast?.('协同未满：需要全队协同值都攒满');
      if (by !== this.myId) {
        this.net?.send({ t: 'bossTeamUlt', op: 'reject', to: by, by: this.myId });
      }
      return;
    }
    const p = this.players.get(by);
    if (!p || !p.alive || !p.onFoot) {
      if (by !== this.myId) {
        this.net?.send({ t: 'bossTeamUlt', op: 'reject', to: by, by: this.myId, why: 'foot' });
      }
      return;
    }
    this.teamUltArmed = true;
    // 联机给 1.0 秒让所有真人补按 F；单人没有“同时按”的需求，保持短窗口。
    this.teamUltArmT = this.solo ? 0.35 : 1.0;
    this.teamUltFired = false;
    this.teamUltPeers.clear();
    this.teamUltPeers.add(by);
    // 发起者从按下 F 起就无敌（预备窗口 + 整段演出），房主权威副本同样生效。
    p.teamUltPrepT = 1.6;
    p.teamUltLockT = Math.max(p.teamUltLockT || 0, 1.6);
    this.net?.send({ t: 'bossTeamUlt', op: 'arm', by, peers: [by] });
    this.opts.onToast?.(this.solo
      ? '⚡ 协同终焉已预备 · 全员裁决即将发动！'
      : '⚡ 协同终焉已预备 · 全队 1 秒内按 F！');
    // AI 陪练自动在 0.2~0.7s 内跟着按，保证每个 AI 都成为一条光束
    let delay = 0.2;
    for (const q of this.players.values()) {
      if (!q.ai || !q.alive) continue;
      this.#scheduleAiTeamUlt(q, delay);
      delay += 0.12;
    }
  }

  /** AI 陪练在窗口内自动加入（用现成的 delayed-hit 队列推进，避免额外定时器） */
  #scheduleAiTeamUlt(p, delay) {
    if (!this.teamUltDelayed) this.teamUltDelayed = [];
    this.teamUltDelayed.push({ id: p.id, t: delay });
  }

  #updateTeamUltDelayed(dt) {
    const list = this.teamUltDelayed;
    if (!list?.length) return;
    for (const item of list) item.t -= dt;
    this.teamUltDelayed = list.filter((item) => {
      if (item.t > 0) return true;
      if (this.teamUltArmed && !this.teamUltFired) {
        this.teamUltPeers.add(item.id);
        this.net?.send({ t: 'bossTeamUlt', op: 'arm', by: item.id, peers: [item.id] });
      }
      return false;
    });
  }

  /**
   * 结算：只有房主/单人能进这里；全队每个存活参赛者都有一条光束，
   * 伤害由房主算一次并广播，客机只按 fire 消息重建演出。
   */
  #fireTeamUlt() {
    const b = this.boss;
    if (!b || b.dead || this.teamUltFired) return;
    if (!this.isHost && !this.solo) return;
    // 联机里即使 solo 标记异常为 true，客机也绝不允许自行结算/自行播过场。
    // 释放权只归房主；客机只能等 op:'fire' 广播。
    if (!this.isHost && this.net) return;
    this.teamUltFired = true;
    this.teamUltFiredAt = performance.now();
    this.comboCharge = 0;
    this.comboReady = false;
    this.teamUltCd = 0;
    this.teamUltArmed = false;

    // 全员参与：真人 + AI 都从各自的 footPos/boat.pos 打一条光向 BOSS。
    // teamUltPeers 只记「谁按了 F」，不决定光束数量，避免漏按的人没有演出。
    const participants = [];
    for (const p of this.players.values()) {
      if (!p || !p.alive) continue;
      const pos = this.#comboPos(p);
      if (pos) participants.push({ id: p.id, x: +pos.x.toFixed(2), z: +pos.z.toFixed(2), ai: !!p.ai });
    }
    if (!participants.length) {
      const me = this.players.get(this.myId);
      const pos = this.#comboPos(me);
      if (pos) participants.push({ id: this.myId, x: +pos.x.toFixed(2), z: +pos.z.toFixed(2), ai: false });
    }
    const bx = b.pos.x;
    const bz = b.pos.z;

    // 全员裁决期间所有参战者无敌：从出招到光束/爆点特效结束都不掉血、不播受击骨骼。
    for (const e of participants) {
      const q = this.players.get(e.id);
      if (q) q.invuln = Math.max(q.invuln || 0, TEAM_ULT_INVULN);
    }

    // 伤害：每段光束 220，全员叠加（含 AI），房主权威结算一次
    const dmg = 220 * Math.max(1, participants.length);
    const names = participants.map((e) => this.order?.find((o) => o.id === e.id)?.name || (e.ai ? 'AI' : '队友'));
    // 过场卡片：每位参与者带角色 ID（取该玩家 rig 的 def.id），几人就几张卡；随广播同步给客机。
    const cards = participants.map((e, i) => ({
      name: names[i],
      characterId: this.charRigs?.get(e.id)?.def?.id || '',
    }));
    // 0s：通过统一排程在 TEAM_ULT_START_LEAD 后插入过场卡片；
    // 骨骼起手/伤害仍由时间轴 beat 控制，做出「先动画再骨骼再特效」的层次。
    // 破防 + 韧性 + 击退：在光束出射帧（impact beat）由房主权威结算，客机靠 bossState 同步。
    const onImpact = () => {
      if (this.boss !== b || b.dead) return;
      const dealt = this.#dealBossDamage(dmg, {
        crit: true, pos: { x: bx, z: bz }, status: { root: 3.6 },
        stagger: dmg * BOSS_STAGGER.gainWeak,
        contributors: participants.map((participant) => participant.id),
      });
      if (!dealt) return;
      this.bossStatus.root = Math.max(this.bossStatus.root || 0, 3.6);
      this.#applyTeamUltKnockdown(participants);
      this.#shakeCamera(1.1);
      this.hitStop = Math.max(this.hitStop, 0.1);
    };
    this.#scheduleTeamUltShow({
      participants, bx, bz, names, cards, onImpact,
      startIn: TEAM_ULT_START_LEAD,
    });
    this.net?.send({
      t: 'bossTeamUlt', op: 'fire', by: this.myId, dmg,
      participants, bx, bz, names, cards, startIn: TEAM_ULT_START_LEAD,
    });
  }

  /** 大招命中：BOSS 被 participants 从各方向打退；两条龙只后仰击退，其余倒地再起身 */
  #applyTeamUltKnockdown(participants) {
    const b = this.boss;
    if (!b || b.dead) return;
    const id = b.def?.id || '';
    const isDragon = /dragon_(deep|inferno)/.test(id);
    // 击退方向 = BOSS 背离参与者质心的方向；没有参与者就朝 BOSS 正面退
    let mx = 0;
    let mz = 0;
    for (const e of participants || []) { mx += e.x; mz += e.z; }
    const n = Math.max(1, (participants || []).length);
    let dx = (b.pos.x - mx / n);
    let dz = (b.pos.z - mz / n);
    if (Math.hypot(dx, dz) < 0.01) { dx = Math.sin(b.heading); dz = Math.cos(b.heading); }
    b.teamUltKnockdown(dx, dz, !isDragon);
  }

  /** F 协同的施法动作：五职业协同终结（Blender 定制 2.8s 同步合击）。 */
  #teamUltCastClip(rig) {
    // 2026-12-14：五个职业都补了同一段协同终结动作，起手 / 出力 / 收势落在同一条
    // 时间轴上（0~1.0s 蓄势 → 第 1.0s 出力 → 2.8s 回待机），正好和下面的
    // CAST_AT(3.0s) / IMPACT_AT(4.0s) / recoverAt(5.8s) 对齐，五个角色同帧出光。
    // 老素材没有这段槽位时退回各自的起手动作，演出不中断。
    if (rig?.actions?.get?.('teamFinish')) return 'teamFinish';
    const id = rig?.def?.id;
    if (id === 'boy01') return 'attack';
    if (id === 'tank01') return 'attackSword';
    if (id === 'yaoshi01') return 'staffSmite';   // 玲珑：抬杖指向 BOSS
    if (id === 'shushi01') return 'curseField';   // 术士：长吟唱抬杖指向 BOSS
    return 'slashDash';                           // 樱桃：大剑指向 BOSS 的突刺
  }

  /** 光束起点：优先取真实武器出射点，模型没挂好才退回脚位上方。 */
  #teamUltMuzzle(e) {
    const rig = this.charRigs?.get(e.id);
    const out = new THREE.Vector3();
    if (rig?.loaded) {
      const id = rig.def?.id;
      // getter 本身有手部兜底：武器异步没挂好时也会从手发出，不退回脚位。
      if (id === 'boy01') rig.getBowString(out);
      else if (id === 'yaoshi01' || id === 'shushi01') rig.getStaffTip(out);
      else rig.getSwordTip(out);
      if (Number.isFinite(out.x) && out.lengthSq() > 1e-6) return out;
    }
    return out.set(e.x, 1.6, e.z);
  }

  #playTeamUltCast(participants, cast = null) {
    if (!this.teamUltLastClips) this.teamUltLastClips = [];
    for (const e of participants) {
      const rig = this.charRigs?.get(e.id);
      if (!rig?.loaded) {
        this.teamUltLastClips.push({ id: e.id, loaded: false, hasRig: !!rig });
        continue;
      }
      // rig 晚加载的参与者只补一次，别每帧 reset 起手动作。
      if (cast?.rigPlayedIds?.has(e.id)) continue;
      const clip = this.#teamUltCastClip(rig);
      const rec = { id: e.id, clip, has: !!rig.actions?.get(clip), before: rig.currentKey };
      // hold 住到过场结束，避免下车基础姿态把「指向 BOSS」的起手动作立刻顶掉。
      rig.play(clip, { once: true, hold: true, fade: 0.08 });
      rec.after = rig.currentKey;
      this.teamUltLastClips.push(rec);
      cast?.rigPlayedIds?.add(e.id);
    }
  }

  /**
   * 团队大招演出：蓄力（P2_CosmicMist 染金收缩 + P2_Benediction 染青收束）→
   * 每人一束光（T2_Light3 染金主束 + N_MagicThunder 染青电弧）→
   * BOSS 处汇聚爆点（hit_hanmado_0409 金 + ToonHit + Tktk/Light）。
   * three.js 只补少量火星，不做光圈/光束几何体。
   */
  #playTeamUltFx(participants, bx, bz, onImpact = null) {
    const GOLD = 0xffd166;
    const CYAN = 0x6ff0b8;
    // 2026-12-11 用户口径：卡片过场保持 3.0s，但退场那一帧就要起手，不留空档。
    //   0s 过场卡片（#showTeamUltCutscene，dur 3.0s）→ 3.0s 卡片淡出结束同帧骨骼起手
    //   → 4.0s 抬起武器后出光束/结算伤害 → 爆点。
    const CUTSCENE_DUR = 3.0;          // 与 #showTeamUltCutscene 的 dur、teamUltCutsceneT 一致
    const CAST_AT = CUTSCENE_DUR;      // 卡片淡出完成的同一帧起手，不再额外等 0.1s
    const IMPACT_AT = CAST_AT + 1.0;    // 骨骼抬起武器后再出光束/结算伤害
    const BEAM_LIFE = 1.6;
    if (this.teamUltCast) this.#endTeamUltCast(this.teamUltCast, { releasePose: false, clearFx: true });
    const timeline = buildCastTimeline(
      { id: 'teamUlt', castAt: IMPACT_AT, beam: { duration: BEAM_LIFE }, endPolicy: 'auto' },
      IMPACT_AT + BEAM_LIFE + 0.2, 'beam');
    // 过场卡片出现的同一帧就先把全员掰向 BOSS：
    // 起手动作、武器尖端蓄力光球、光束方向从第一帧起就是一致的。
    this.#faceTeamUltTargets(participants);
    const cast = this.teamUltCast = {
      id: 'teamUlt', timeline, beats: timeline.beats,
      next: 0, t: 0, ended: false,
      fxHandles: [], fxKeys: [], participants, bx, bz,
      windupAt: CAST_AT, rigPlayedIds: new Set(),
    };
    // 第一段（CAST_AT）：卡片插进来之后才播施法骨骼 + 武器尖端的蓄力光球。
    const windup = () => {
      this.#playTeamUltCast(participants, cast);
      for (const e of participants) {
        const muzzle = this.#teamUltMuzzle(e);
        this.fx?.playAttached(`teamUltCharge_${e.id}`, 'fxCosmicMist', () => ({
          x: muzzle.x, y: muzzle.y, z: muzzle.z,
        }), { life: 1.0, scale: 0.46, color: GOLD, shrink: true, shrinkFrom: 1.5, shrinkTo: 0.12 });
        cast.fxKeys.push(`teamUltCharge_${e.id}`);
        this.fx?.playAttached(`teamUltAura_${e.id}`, 'fxBenediction', () => ({
          x: muzzle.x, y: muzzle.y + 0.35, z: muzzle.z,
        }), { life: 1.0, scale: 0.26, color: CYAN, shrink: true, shrinkFrom: 1.4, shrinkTo: 0.1 });
        cast.fxKeys.push(`teamUltAura_${e.id}`);
      }
    };
    // 注意：buildCastTimeline 的 beats 已按时间升序（beam@IMPACT_AT），
    // 起手事件必须 unshift 到最前面，否则时间轴按数组顺序推进会把起手拖到
    // 光束帧（4.0s）才触发，卡片退场后出现 1 秒空档 —— 用户反馈「起手太慢」的根因。
    timeline.beats.unshift({ at: CAST_AT, kind: 'windup', fn: windup });
    this.teamUltLastOrigins = [];
    // 第二段（IMPACT_AT）：光束出射 + 伤害结算，沿「武器尖端 → BOSS 胸口」连线。
    const shoot = () => {
      onImpact?.();
      const by = (this.boss?.def?.height || 6) * 0.5;
      for (const e of participants) {
        const from = this.#teamUltMuzzle(e);
        const ox = from.x, oy = from.y, oz = from.z;
        this.teamUltLastOrigins.push({ id: e.id, x: +ox.toFixed(2), y: +oy.toFixed(2), z: +oz.toFixed(2) });
        const dx = bx - ox;
        const dz = bz - oz;
        const dy = by - oy;
        // T2_Light3 竖线沿 +Y，绕 X 倾 90° 后指向 +Z，再绕 Y 转到 (dx,dz)
        const yaw = Math.atan2(dx, dz);
        const steps = 6;
        for (let i = 1; i <= steps; i++) {
          const t = i / (steps + 1);
          const x = ox + dx * t;
          const y = oy + dy * t;
          const z = oz + dz * t;
          this.fx?.playAttached(`teamUltBeam_${e.id}_${i}`, 'fxTrackBeam', () => ({ x, y, z }), {
            life: 1.8, scale: 0.7 + t * 0.5, color: GOLD,
            rot: () => ({ x: Math.PI / 2, y: yaw, z: 0 }),
          });
          cast.fxKeys.push(`teamUltBeam_${e.id}_${i}`);
        }
        // 2026-12-06：M_Undine5 水柱旋转 90° 沿射击方向，做包住金束的粗光柱。
        const jetSteps = 3;
        for (let i = 1; i <= jetSteps; i++) {
          const t = i / (jetSteps + 1);
          const x = ox + dx * t;
          const y = oy + dy * t;
          const z = oz + dz * t;
          this.fx?.playAttached(`teamUltJet_${e.id}_${i}`, 'charUndine5', () => ({ x, y, z }), {
            life: 1.5, scale: 0.5, color: 0x9ad8ff,
            rot: () => ({ x: Math.PI / 2, y: yaw, z: 0 }),
          });
          cast.fxKeys.push(`teamUltJet_${e.id}_${i}`);
        }
        // 电弧层叠在主束上（青色）
        this.fx?.playAttached(`teamUltArc_${e.id}`, 'fxMagicThunder', () => ({
          x: ox + dx * 0.6, y: oy + dy * 0.6, z: oz + dz * 0.6,
        }), { life: 1.6, scale: 0.55, color: CYAN,
          rot: () => ({ x: Math.PI / 2, y: yaw, z: 0 }) });
        cast.fxKeys.push(`teamUltArc_${e.id}`);
        // 武器尖端出射闪光：让「从武器发出」一眼可见
        this.#trackCastFx(cast, this.fx?.play('muzzleLight', ox, oy, oz, 1.5));
      }
    };
    // 汇聚爆点：1.5s 三层齐爆，2.2s 再补一层收尾爆，拉开整段节奏
    const burst1 = () => {
      const h = (this.boss?.def?.height || 6) * 0.5;
      this.#trackCastFx(cast, this.fx?.play('hanmadoHit', bx, h, bz, 2.8));
      this.#trackCastFx(cast, this.fx?.play('toonHit', bx, h * 0.9, bz, 3.0));
      this.#trackCastFx(cast, this.fx?.play('muzzleLight', bx, h * 1.1, bz, 2.8));
      // 2026-12-06：用户指定的 T1_Blow15 放在汇聚点，给全队大招一个最重的收尾爆点。
      this.#trackCastFx(cast, this.fx?.play('charBlow15', bx, h, bz, 1.2));
      this.#spawnBurst(bx, h, bz, GOLD, 2.6);            // three.js 辅助火星，不画光圈
      this.shake = Math.max(this.shake, 1.0);
      // F 协同大招命中瞬间慢镜
      this.opts.onSlowMo?.(0.35, 0.8);
    };
    const burst2 = () => {
      const h = (this.boss?.def?.height || 6) * 0.5;
      this.#trackCastFx(cast, this.fx?.play('toonHit', bx, h * 0.7, bz, 2.2));
      this.#spawnBurst(bx, h * 0.8, bz, CYAN, 1.8);
    };
    // 出射/爆点都挂同一条 beats，不再是独立 setTimeout 队列。
    // buildCastTimeline 已按 castAt=IMPACT_AT 生成 beam 事件，这里只补 fn，不能重复插一条。
    const beamBeat = timeline.beats.find((b) => b.kind === 'beam');
    if (beamBeat) beamBeat.fn = shoot;
    timeline.beats.push(
      { at: IMPACT_AT + 0.18, kind: 'burst', fn: burst1 },
      { at: IMPACT_AT + 0.8, kind: 'burst', fn: burst2 },
    );
    timeline.beats.sort((a, b) => a.at - b.at);
  }

  /**
   * F 协同强制面向 BOSS。
   * 释放瞬间到整段演出期间每帧都把参与者（含远端）的视觉朝向掰向 BOSS，
   * 避免出现「角色侧着/背对 BOSS，光束却从武器尖飞向 BOSS」的违和。
   * 只改视觉朝向（footHeading / rig），不改移动与碰撞。
   */
  #faceTeamUltTargets(participants) {
    const b = this.boss;
    if (!b || b.dead) return;
    for (const e of participants || []) {
      const p = this.players.get(e.id);
      if (!p?.alive || !p.onFoot || !p.footPos) continue;
      const dx = b.pos.x - p.footPos.x;
      const dz = b.pos.z - p.footPos.z;
      if (Math.hypot(dx, dz) < 0.01) continue;
      const h = Math.atan2(dx, dz);
      p.footHeading = h;
      if (p.footNetTarget) p.footNetTarget.h = h;
      const rig = this.charRigs?.get(e.id);
      if (rig?.loaded) rig.follow(p.footPos.x, p.footY ?? 0, p.footPos.z, h);
    }
  }

  /** F 协同时间轴推进：与 1~6 技能同口径，只是用游戏 dt 而非骨骼 time。 */
  #updateTeamUltTimeline(dt) {
    const c = this.teamUltCast;
    if (!c) return;
    // 演出期间持续锁定面向：玩家中途转镜头/移动也不会把角色带偏
    this.#faceTeamUltTargets(c.participants);
    c.t += dt;
    while (c.next < c.beats.length && c.t >= c.beats[c.next].at) {
      const ev = c.beats[c.next++];
      try { ev.fn?.(); }
      catch (err) { console.warn('[teamUlt] 时间轴事件失败', ev.kind, err); }
    }
    if (!c.ended && c.t >= c.timeline.recoverAt) {
      this.#endTeamUltCast(c, { releasePose: true, clearFx: false });
    }
  }

  /** 统一回收：取消/死亡时清句柄；正常收势只释放姿态，让短爆点自然淡出。 */
  #endTeamUltCast(c, { releasePose = false, clearFx = true } = {}) {
    if (!c || c.ended) return;
    c.ended = true;
    // 收势同一帧解除所有参战者的协同移动锁，但留 0.55s 收尾：
    // 爆点特效（hanmadoHit/toonHit/charBlow15）比骨骼晚约半秒淡出，
    // 如果收势立刻解锁，会出现「人已经能跑、最后那层爆点还在原地炸」的割裂感。
    for (const e of c.participants || []) {
      const q = this.players.get(e.id);
      if (q) q.teamUltLockT = 0.55;
    }
    if (clearFx) {
      for (const h of c.fxHandles || []) { try { h.stop?.(); } catch { /* 已结束 */ } }
      for (const key of c.fxKeys || []) this.fx?.stopAttached?.(key);
      if (c.fxHandles) c.fxHandles.length = 0;
      if (c.fxKeys) c.fxKeys.length = 0;
    }
    if (releasePose) {
      for (const e of c.participants || []) {
        const rig = this.charRigs?.get(e.id);
        if (rig?.loaded) rig.releaseCast(rig.basePose || 'standStill', 0.12);
      }
    }
    if (this.teamUltCast === c) this.teamUltCast = null;
  }

  /** 居中觉醒卡片过场：每位参与者一张角色卡，背景轻微模糊，不下黑边、不挡骨骼动作与光束。 */
  #showTeamUltCutscene(names, cards) {
    // 客机走 fire 消息时也要能显示：没带 cards 就按 names 退化成无角色卡（兼容旧包）。
    let list = Array.isArray(cards) ? cards : null;
    if (!list) {
      list = (names || []).map((name) => {
        const found = this.order?.find((o) => o.name === name);
        return { name, characterId: (found && this.charRigs?.get(found.id)?.def?.id) || '' };
      });
    }
    try { this.opts.onTeamUltCutscene?.({ names: names || [], cards: list, dur: 3.0 }); } catch { /* UI 未接时静默 */ }
    audio.play('synergy', { gap: 0 });
  }

  /**
   * 双人合击的表现：整体交给 Effekseer。
   * 船头金色蓄能 → 沿「船 → BOSS」铺一串电流柱 → BOSS 身上爆白色冲击环 + 金色能量核，
   * 这样即使没有 JS 光束，也能读出“从我这根线打到 BOSS”的方向感。
   */
  #playComboFx(ax, az, bx, bz) {
    this.fx.play('ring', ax, 1.8, az, 1.6);
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      this.fx.play('fxArcBolt', x, 1.6, z, 1.1 + t * 1.1);
    }
    this.fx.play('fxSonicBoom', bx, 1.4, bz, 2.2);
    this.fx.play('fxSpear1', bx, 2.4, bz, 1.8);
  }

  // ---------- 救援：队友沉船后 6 秒内靠近可原地救起 ----------
  #updateRescues(dt) {
    const me = this.players.get(this.myId);
    for (const p of this.players.values()) {
      if (p.alive || p.rescueT == null) continue;
      p.rescueT -= dt;
      if (p.rescueMarker) {
        p.rescueMarker.position.set(p.boat.pos.x, 0.4 + Math.sin(p.rescueT * 6) * 0.15, p.boat.pos.z);
        p.rescueMarker.rotation.y += dt * 1.4;
        p.rescueMarker.children.forEach((c) => {
          c.material.opacity = Math.max(0, Math.min(0.9, p.rescueT / 2));
        });
      }
      const canRescue = me?.alive && p.id !== this.myId;
      if (canRescue && p.rescueT > 0) {
        const d = Math.hypot(
          this.localBoat.pos.x - p.boat.pos.x,
          this.localBoat.pos.z - p.boat.pos.z,
        );
        // 救援读条（2026-12-13）：站进 5m 连续 0.8s 才拉起；离开或挨打（#damagePlayer 清空）就重来
        if (d < 5) {
          const t = ((this.rescueHold?.id === p.id ? this.rescueHold.t : 0) + dt);
          this.rescueHold = { id: p.id, t };
          if (t >= 0.8) {
            this.rescueHold = null;
            this.#rescuePlayer(p);
            this.#recordRescue(this.myId);
            this.net?.send({ t: 'bossRescue', id: p.id, from: this.myId });
          } else if (t <= dt + 0.001) {
            this.opts.onToast?.('🛟 救援中…保持靠近 0.8 秒（受击会中断）');
          }
        } else if (this.rescueHold?.id === p.id) {
          this.rescueHold = null;
        }
      }
      if (p.rescueT <= 0) this.#clearRescueMarker(p);
    }
  }

  #rescuePlayer(p) {
    if (p.alive) return;
    this.#clearRescueMarker(p);
    p.alive = true;
    p.hp = Math.max(40, Math.round(PLAYER_MAX_HP * 0.5));
    p.invuln = PLAYER_INVULN_TIME;
    p.respawn = 0;
    p.rescueT = null;
    // 救起只清自身状态；位姿仍由拥有这条船的一端写（客机别硬拉远端船）
    if (this.#ownsBoat(p)) p.boat.resetTo(p.boat.pos.x, p.boat.pos.z, p.boat.heading);
    p.boat.applyFx('shield', PLAYER_INVULN_TIME);
    this.fx.play('ring', p.boat.pos.x, 1.2, p.boat.pos.z, 1.1);
    if (p.id === this.myId) this.opts.onToast?.('🛟 被队友救起！血量 50%');
  }

  #spawnRescueMarker(p) {
    const group = new THREE.Group();
    const ring = runeBand(
      bandGeometry(2.1, 2.8, 64),
      new THREE.MeshBasicMaterial({
        color: 0x7cf7c0, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 2.4, 9, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x7cf7c0, transparent: true, opacity: 0.22,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    beam.position.y = 4.4;
    group.add(ring, beam);
    group.position.set(p.boat.pos.x, 0.4, p.boat.pos.z);
    this.scene.add(group);
    p.rescueMarker = group;
    this.rescues.push({ id: p.id, marker: group });
  }

  #clearRescueMarker(p) {
    if (!p.rescueMarker) return;
    this.scene.remove(p.rescueMarker);
    p.rescueMarker.traverse((o) => {
      if (o.isMesh) { o.geometry?.dispose(); o.material?.dispose(); }
    });
    p.rescueMarker = null;
    this.rescues = this.rescues.filter((r) => r.id !== p.id);
  }

  #useItem(item) {
    const behavior = BOSS_ITEM_BEHAVIOR[item] || {};
    const boat = this.localBoat;
    if (!boat) return;
    audio.play(itemSfxName(item));
    // 自身增益：立刻生效，不发射弹道
    switch (item) {
      case 'nitro':
        boat.applyFx('nitro');
        this.fx.play('ring', boat.pos.x, 1.2, boat.pos.z, 0.7);
        return;
      case 'shield':
        boat.applyFx('shield', behavior.duration || 3);
        this.#boatBarrier('shield:' + this.myId, 'shield', behavior.duration || 3);
        this.opts.onToast?.('🛡️ 护盾展开');
        this.fx.play('ring', boat.pos.x, 1.2, boat.pos.z, 1.8);
        return;
      case 'angel': {
        // 2026-11-22 用户口径：护盾只保自己，天使保全队（含 AI 队友）。
        // 天使庇佑的护罩原来挂的是 fxBenediction（一颗升腾的圣光球）：它的粒子按
        // 世界坐标散开，船一开走看上去就是"在原地掉下一颗光球"，完全没有包住船。
        // 改用护盾同一套 Barrior01 素材、染成金色 —— 罩子会逐帧跟着船走，
        // 天使=金罩、护盾=蓝罩，仍然一眼能分清。船底符文仍保留，按下瞬间就有反馈。
        const life = behavior.duration || 3;
        this.#applyAngelTo(boat, this.myId, life);
        // AI 队友的受伤/物理只在主机算，客机上的 AI 船是快照复刻，别在本地写状态
        if (this.isHost) {
          for (const p of this.players.values()) {
            if (p.ai && p.id !== this.myId && p.boat) this.#applyAngelTo(p.boat, p.id, life);
          }
        }
        const ids = [...this.players.keys()].filter((id) => id !== this.myId);
        if (ids.length) {
          this.net?.send({ t: 'bossTeamFx', fx: 'angel', dur: life, by: this.myId, ids });
        }
        this.opts.onToast?.('😇 天使庇佑：全队 3 秒无敌');
        return;
      }
      case 'beacon': {
        // 救援信标：优先把倒地的队友当场捞起来（不扣复活次数），没人倒地就全队回血。
        // 真人的生死/血量由他自己的客户端权威，所以远端真人只发消息、不在这里改状态。
        const heal = behavior.heal || 40;
        const ratio = behavior.revive || 0.45;
        const revived = [];
        const healed = [];
        for (const p of this.players.values()) {
          if (!p.boat) continue;
          if (!this.isHost && p.id !== this.myId) continue;
          if (!p.alive) {
            this.#respawnPlayer(p, { consumeRevive: false, hpRatio: ratio });
            revived.push(p.id);
          } else {
            const hpBefore = p.hp;
            p.hp = Math.min(p.maxHp || PLAYER_MAX_HP, p.hp + heal);
            this.#recordHeal(this.myId, p.hp - hpBefore);
            healed.push(p.id);
          }
          this.#playBeaconFx(p.boat);
        }
        const remote = [...this.players.values()]
          .filter((p) => p.id !== this.myId)
          .map((p) => p.id);
        if (remote.length) {
          this.net?.send({ t: 'bossBeacon', by: this.myId, heal, revive: ratio, ids: remote });
        }
        audio.play('respawn', { gap: 200 });
        this.opts.onToast?.(revived.length
          ? `🛟 救援信标：救起 ${revived.length} 名队友`
          : '🛟 救援信标：全队回复 40 点');
        return;
      }
      case 'synergy': {
        // 协同伙伴：把队伍协同值直接拉满，并在 6 秒内不衰减（见 #updateCombo 的 comboPinT）
        const dur = behavior.duration || 6;
        this.#fillCombo(dur);
        this.fx.play('ring', boat.pos.x, 1.4, boat.pos.z, 1.1);
        this.fx.play('fxMagic2Holy', boat.pos.x, 0.3, boat.pos.z, 0.6);
        audio.play('synergy');
        this.opts.onToast?.(this.comboCd > 0
          ? '🤝 协同值已拉满（合击还在冷却）'
          : '🤝 协同值已拉满，靠近队友按 F 合击');
        this.net?.send({ t: 'bossComboFill', from: this.myId, dur });
        return;
      }
      case 'antimagn':
        boat.applyFx('shield', 3);
        this.#boatBarrier('antimagn:' + this.myId, 'antimagn', 3);
        this.opts.onToast?.('🧿 反磁护盾');
        this.fx.play('ring', boat.pos.x, 1.2, boat.pos.z, 1.8);
        return;
      case 'ramcrest': {
        // 冲角护符：不发射弹道，给一个限时撞船增益（结算在 #update 的撞击段）
        const life = behavior.duration || 8;
        const mul = behavior.ramMul || 3;
        this.ramBuff = { t: life, mul, cdScale: behavior.ramCdScale || 0.55 };
        this.opts.onToast?.(`🐗 冲角护符：${life} 秒内撞 BOSS 伤害 ×${mul}`);
        this.fx.play('ring', boat.pos.x, 1.2, boat.pos.z, 1.5);
        // 声爆冲击环 + 跟随船的冲角光罩（Barrior02，和 shield 的 Barrior01 区分开）
        this.fx.play('fxSonicBoom', boat.pos.x, 1.2, boat.pos.z, 0.55);
        this.#boatBarrier('ramcrest:' + this.myId, 'ramCrest', life);
        return;
      }
      case 'sunstele': {
        // 曜金方碑：在船前 9m 立起实体掩体，参与 arena 的挡线与推船
        const life = behavior.duration || 8;
        this.#spawnArenaProp('stele', life);
        this.opts.onToast?.(`🗿 曜金方碑升起：${life} 秒内挡下直线圣光`);
        return;
      }
      case 'corona': {
        // 日冕护符：只免疫抓取/击飞，不挡普通伤害，和护盾区分开
        const life = behavior.duration || 4;
        this.coronaT = Math.max(this.coronaT, life);
        // 只挂金色护罩和免抓计时，不写 boat.shieldTimer —— 否则会变成第二个全伤害护盾
        this.#boatBarrier('corona:' + this.myId, 'shield', life, { color: 0xffd76a });
        this.fx.play('ring', boat.pos.x, 1.3, boat.pos.z, 1.6);
        this.opts.onToast?.(`☀️ 日冕护符：${life} 秒内免疫抓取与击飞`);
        return;
      }
      case 'compass': {
        const life = behavior.duration || 6;
        this.compassT = Math.max(this.compassT, life);
        this.#showCompassMarker();
        this.opts.onToast?.('🧭 星辉罗盘：BOSS 真身已被标记，分身变淡');
        return;
      }
      case 'anchor': {
        // 陨金锚：天降陨金，落点砸出金色掩体
        this.#castGoldAnchor(behavior);
        return;
      }
      default:
        break;
    }
    if (!this.boss || this.boss.dead) return;
    // 飞鱼群：先撕咬船附近的小怪，再让鱼群追向 BOSS
    if (item === 'fish') {
      this.#castFishSwarm(behavior);
      return;
    }
    // 放置类道具：丢在水面上当陷阱，等 BOSS 自己撞上来（双人联机时队友引怪）
    if (BOSS_TRAP_ITEMS[item]) {
      this.#placeTrap(item, BOSS_TRAP_ITEMS[item]);
      return;
    }
    this.#launchItemShot(item, behavior);
  }

  /**
   * 给「某一艘船」施加天使庇佑：状态 + 金色护罩 + 地面符文。
   * 抽出来是因为 2026-11-22 起天使要覆盖全队（含 AI），而 #boatBarrier 原来只认 localBoat。
   */
  #applyAngelTo(boat, id, life) {
    if (!boat) return;
    boat.applyFx('angel', life);
    this.#boatBarrier(`angel:${id}`, 'shield', life, { color: 0xffd76b, boat });
    this.fx.play('fxMagic2Holy', boat.pos.x, 0.25, boat.pos.z, 0.55);
    this.fx.play('ring', boat.pos.x, 1.2, boat.pos.z, 1.4);
  }

  /** 救援信标的落点演出：金色圣光球落在船上，尺度按船体来，不要糊满屏幕 */
  #playBeaconFx(boat) {
    if (!boat || !this.fx) return;
    this.fx.play('ring', boat.pos.x, 1.2, boat.pos.z, 0.55);
    this.fx.play('ring', boat.pos.x, 0.9, boat.pos.z, 1.0);
  }

  /**
   * 把协同值拉满并压住衰减。
   * `comboPinT` 期间 #updateCombo 不再按"离队友远近"重算 —— 否则队伍分开躲技能时，
   * 刚被道具拉满的槽位会立刻以 12/s 掉回去，道具等于白用。
   */
  #fillCombo(dur = 6) {
    this.comboCharge = 100;
    this.comboPinT = Math.max(this.comboPinT || 0, dur);
    this.comboReady = this.comboCharge >= 100 && this.comboCd <= 0;
  }

  /** 飞鱼群：船周围 20m 的小怪吃 2 倍伤害，随后鱼群照常追向 BOSS */
  #castFishSwarm(behavior) {
    const boat = this.localBoat;
    if (!boat) return;
    const dmg = Math.max(120, behavior.minionDamage || (behavior.damage || 120) * 2);
    let cleared = 0;
    for (const m of this.minions) {
      if (!m.alive || m.dying) continue;
      const d = Math.hypot(m.pos.x - boat.pos.x, m.pos.z - boat.pos.z);
      if (d > 20) continue;
      this.#damageMinion(m, dmg);
      cleared++;
    }
    // 鱼群出水：船周围一圈落水水花（一次性，不常驻）
    this.fx.play('fxWaterImpact', boat.pos.x, 0.2, boat.pos.z, 1.0);
    if (cleared > 0) audio.play('fish_minion');
    this.opts.onToast?.(cleared
      ? `🐟 飞鱼群撕咬，清掉附近 ${cleared} 只小怪`
      : '🐟 飞鱼群扑向 BOSS');
    this.#launchItemShot('fish', behavior);
  }

  /**
   * 跟随船的护罩（比赛模式的 Barrior01/03 那套）。
   * 怪物模式以前只写了 shieldTimer，没有任何视觉——所以玩家说"护盾不显示"。
   */
  #boatBarrier(key, effect, life, opts = {}) {
    const boat = opts.boat || this.localBoat;
    if (!boat || !this.fx) return;
    this.fx.playAttached(key, effect, () => {
      const env = boat.getEffectEnvelope?.();
      return env || { x: boat.pos.x, y: (boat.pos.y || 0) + 0.7, z: boat.pos.z };
    }, {
      life, loop: true,
      scale: opts.scale ?? (() => boat.getEffectEnvelope?.().scale || 1.25),
      // 同一段护罩素材可以被染成不同颜色（天使=金、护盾=原色），
      // 见 Effects.playAttached 的 color：Effekseer 实例级染色，逐帧也会重贴。
      color: opts.color ?? null,
    });
  }

  // ---------- 地面陷阱 ----------
  #placeTrap(item, def) {
    const boat = this.localBoat;
    if (!boat) return;
    const fx = Math.sin(boat.heading);
    const fz = Math.cos(boat.heading);
    const x = boat.pos.x + fx * 6;
    const z = boat.pos.z + fz * 6;
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(def.radius * 0.9, def.radius, 0.5, 20),
      new THREE.MeshBasicMaterial({
        color: def.visual === 'ice' ? 0x8fe8ff : 0xffd166,
        transparent: true, opacity: 0.45, depthWrite: false,
      }),
    );
    mesh.position.set(x, waveHeight(x, z, this.stageElapsed) + 0.3, z);
    this.scene.add(mesh);
    // 陷阱本体视觉：水雷挂暗红警戒环，黏性水泡挂青蓝光球
    if (item === 'mine') this.fx.play('fxThunderRing', x, 0.35, z, 1.6);
    else if (item === 'bubble') this.fx.play('fxCosmicMist', x, 1.3, z, 1.0);
    const halo = runeBand(
      bandGeometry(def.radius * 0.85, def.radius * 1.05, 40),
      new THREE.MeshBasicMaterial({
        color: 0xfff2b0, transparent: true, opacity: 0.8,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(x, 0.35, z);
    this.scene.add(halo);
    this.traps.push({ x, z, r: def.radius, def, mesh, halo, t: def.life, by: this.myId });
    this.opts.onToast?.(`${def.desc}（已放置）`);
    if (def.lure && this.boss) {
      this.boss.lure = { x, z, t: def.lure };
      // 客机的诱饵要让主机也把 BOSS 引过去
      if (!this.isHost) this.net?.send({ t: 'bossLure', x, z, dur: def.lure });
    }
    this.fx.play('ring', x, 1.1, z, 1.1);
  }

  #updateTraps(dt) {
    const boss = this.boss;
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const trap = this.traps[i];
      trap.t -= dt;
      trap.halo.material.opacity = 0.45 + Math.sin(trap.t * 8) * 0.3;
      trap.halo.scale.setScalar(1 + Math.sin(trap.t * 5) * 0.06);
      const alive = trap.t > 0;
      const hitBoss = boss && !boss.dead
        && Math.hypot(boss.pos.x - trap.x, boss.pos.z - trap.z) < trap.r + boss.def.radius * 0.6;
      // 小怪自己踩进陷阱也会引爆：所以把陷阱丢在怪堆冲锋路径上是有收益的
      const stepped = this.minions.some((m) => m.alive && !m.dying
        && Math.hypot(m.pos.x - trap.x, m.pos.z - trap.z) < trap.r + m.def.radius);
      if (!alive || hitBoss || stepped) {
        this.#removeTrap(trap, i);
        if (hitBoss || stepped) this.#triggerTrap(trap);
      }
    }
  }

  #triggerTrap(trap) {
    const def = trap.def;
    audio.play('boss_bomb');
    this.skillFx.ringBurst(def.visual || 'fire', {
      x: trap.x, z: trap.z, radius: def.r + 4, count: 64,
    });
    this.fx.play('explosion', trap.x, 1.6, trap.z, 1.6);
    this.#shakeCamera(0.5);
    this.hitStop = Math.max(this.hitStop, 0.06);
    if (def.damage) this.#dealBossDamage(def.damage);
    // 陷阱范围内的所有小怪一起掉血
    for (const m of this.minions) {
      if (!m.alive || m.dying) continue;
      if (Math.hypot(m.pos.x - trap.x, m.pos.z - trap.z) > trap.r + m.def.radius) continue;
      this.#damageMinion(m, Math.max(120, (def.damage || 60) * 1.6));
    }
    if (def.root && this.boss) {
      // 困住时长必须写进 bossStatus：boss.status.* 每帧都会被 #updateStatusTimers
      // 用 bossStatus 覆盖，直接写 boss.status.root 只会生效一帧
      this.bossStatus.root = Math.max(this.bossStatus.root || 0, def.root);
      if (!this.isHost) {
        this.net?.send({ t: 'bossHit', stage:this.stage, from: this.myId, hits: [{ id: 'boss', dmg: 0, status: { root: def.root } }] });
      }
      this.opts.onToast?.(`💧 ${this.bossDef.name} 被困住了 ${def.root}s！`);
    }
    if (def.lure && this.boss) this.boss.lure = null;
  }

  #removeTrap(trap, index) {
    if (index >= 0) this.traps.splice(index, 1);
    this.scene.remove(trap.mesh);
    this.scene.remove(trap.halo);
    trap.mesh.geometry.dispose();
    trap.mesh.material.dispose();
    trap.halo.geometry.dispose();
    trap.halo.material.dispose();
  }

  #clearTraps() {
    for (const trap of this.traps) {
      this.scene.remove(trap.mesh);
      this.scene.remove(trap.halo);
      trap.mesh.geometry.dispose();
      trap.mesh.material.dispose();
      trap.halo.geometry.dispose();
      trap.halo.material.dispose();
    }
    this.traps = [];
  }

  // ---------- 第六关金色道具（曜金方碑 / 日冕护符 / 星辉罗盘 / 陨金锚）----------
  /** 立一块实体掩体：方碑（stele）或陨金坑（crater），统一走 arena.solidProps 挡线挡船 */
  #spawnArenaProp(kind, life, at = null) {
    const boat = this.localBoat;
    if (!boat) return null;
    let x = at?.x;
    let z = at?.z;
    if (x == null || z == null) {
      const fx = Math.sin(boat.heading);
      const fz = Math.cos(boat.heading);
      x = boat.pos.x + fx * 9;
      z = boat.pos.z + fz * 9;
    }
    // 限制在竞技场围栏内，别让掩体卡在栅栏上
    const limit = 72;
    const d = Math.hypot(x, z);
    if (d > limit) { x = (x / d) * limit; z = (z / d) * limit; }

    const holder = new THREE.Group();
    holder.position.set(x, 0, z);
    const spinner = [];
    if (kind === 'stele') {
      const stone = new THREE.MeshStandardMaterial({
        color: 0xffcf5a, metalness: 0.85, roughness: 0.24,
        emissive: 0x6b4300, emissiveIntensity: 0.7, flatShading: true,
      });
      const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.8, 13, 4), stone);
      obelisk.position.y = 6.5;
      obelisk.rotation.y = Math.PI / 4;
      holder.add(obelisk);
      const gem = crystal(3.6, 'solar');
      gem.position.y = 14;
      holder.add(gem);
      for (let i = 0; i < 2; i++) {
        const rune = runeBand(
          bandGeometry(2.1 - i * 0.7, 2.6 - i * 0.7, 64),
          new THREE.MeshBasicMaterial({
            color: 0xffe6a0, transparent: true, opacity: 0.8,
            blending: THREE.AdditiveBlending, depthWrite: false,
          }),
        );
        rune.rotation.x = -Math.PI / 2;
        rune.position.y = 9 + i * 2.4;
        holder.add(rune);
        spinner.push({ mesh: rune, speed: (i % 2 ? -1 : 1) * (0.8 + i * 0.5) });
      }
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(1.0, 2.6, 18, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xffd76a, transparent: true, opacity: 0.12,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }),
      );
      beam.position.y = 9;
      holder.add(beam);
      spinner.push({ mesh: gem, speed: 1.6 });
    } else {
      // 陨金坑：一圈金色碎岩 + 中心余烬，低矮但能挡船挡线
      const gold = new THREE.MeshStandardMaterial({
        color: 0xffc45c, metalness: 0.7, roughness: 0.3,
        emissive: 0x7a4a00, emissiveIntensity: 0.6, flatShading: true,
      });
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + (i % 2) * 0.3;
        const rr = 2.4 + (i % 3) * 0.55;
        const rock = new THREE.Mesh(
          new THREE.IcosahedronGeometry(1.1 + (i % 3) * 0.4, 0), gold,
        );
        rock.position.set(Math.cos(a) * rr, 0.6 + (i % 2) * 0.5, Math.sin(a) * rr);
        rock.rotation.set(i * 0.7, a, i * 0.4);
        holder.add(rock);
      }
      const ember = new THREE.Mesh(
        new THREE.CircleGeometry(2.2, 48),
        new THREE.MeshBasicMaterial({ map: astralMap('fracture'),
          color: 0xffd04a, transparent: true, opacity: 0.65,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      );
      ember.rotation.x = -Math.PI / 2;
      ember.position.y = 0.26;
      holder.add(ember);
      spinner.push({ mesh: ember, speed: 0.4, pulse: true });
    }
    const baseRing = runeBand(
      bandGeometry(3.1, 4.3, 36),
      new THREE.MeshBasicMaterial({
        color: 0xffe6a0, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 0.32;
    holder.add(baseRing);
    spinner.push({ mesh: baseRing, speed: 0.5 });

    this.scene.add(holder);
    const prop = { x, z, r: kind === 'stele' ? 3.4 : 4.6 };
    this.arena?.solidProps?.push(prop);
    this.arenaItemProps.push({ holder, prop, life, maxLife: life, kind, spinner });
    this.fx.play('ring', x, 0.5, z, 1.5);
    return prop;
  }

  #castGoldAnchor(behavior) {
    const b = this.boss;
    if (!b) return;
    const x = b.pos.x;
    const z = b.pos.z;
    const mesh = crystal(4.6, 'solar');
    mesh.position.set(x, 78, z);
    this.scene.add(mesh);
    // 落点警戒圈：和陨金同步收缩，给 0.55 秒读条
    const warn = runeBand(
      bandGeometry(3.4, 4.6, 40),
      new THREE.MeshBasicMaterial({
        color: 0xffe08a, transparent: true, opacity: 0.75,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    warn.rotation.x = -Math.PI / 2;
    warn.position.set(x, 0.4, z);
    this.scene.add(warn);
    this.goldMeteors.push({
      mesh, warn, x, z, t: 0, dur: 0.55,
      damage: behavior.damage || 250, life: behavior.duration || 10,
    });
    this.opts.onToast?.('⚓ 陨金锚锁定 BOSS 头顶，落点将砸出掩体');
  }

  /** 星辉罗盘：BOSS 真身头顶竖金色光柱 + 旋转光环 */
  #showCompassMarker() {
    this.#clearCompassMarker();
    const g = new THREE.Group();
    g.name = 'compass-marker';
    const ring = runeBand(
      bandGeometry(5.7, 7, 80),
      new THREE.MeshBasicMaterial({
        color: 0xffe6a0, transparent: true, opacity: 0.8,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 1.2;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.6, 4.2, 90, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffd76a, transparent: true, opacity: 0.12,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    beam.position.y = 45;
    const top = crystal(5, 'solar');
    top.position.y = 16;
    g.add(ring, beam, top);
    this.scene.add(g);
    this.compassMarker = { group: g, ring, top };
  }

  #clearCompassMarker() {
    const m = this.compassMarker;
    if (!m) return;
    this.scene.remove(m.group);
    m.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      o.material?.dispose();
    });
    this.compassMarker = null;
  }

  #removeArenaProp(entry, index) {
    if (index >= 0) this.arenaItemProps.splice(index, 1);
    this.scene.remove(entry.holder);
    entry.holder.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      o.material?.dispose();
    });
    const list = this.arena?.solidProps;
    const i = list ? list.indexOf(entry.prop) : -1;
    if (i >= 0) list.splice(i, 1);
  }

  /** 每帧推进金色道具：掩体倒计时、罗盘跟随、陨金坠落与落地结算 */
  #updateArenaItems(dt) {
    this.coronaT = Math.max(0, this.coronaT - dt);
    if (this.compassT > 0) {
      this.compassT = Math.max(0, this.compassT - dt);
      const m = this.compassMarker;
      if (m && this.boss) {
        m.group.position.set(this.boss.pos.x, 0, this.boss.pos.z);
        m.group.rotation.y += dt * 0.8;
        m.top.rotation.y += dt * 2.2;
        m.top.position.y = 16 + Math.sin(this.stageElapsed * 2) * 1.4;
      }
      if (this.compassT <= 0) this.#clearCompassMarker();
    }
    for (let i = this.arenaItemProps.length - 1; i >= 0; i--) {
      const p = this.arenaItemProps[i];
      p.life -= dt;
      for (const s of p.spinner) {
        if (s.pulse) s.mesh.material.opacity = 0.4 + Math.sin(this.stageElapsed * 4) * 0.2;
        else s.mesh.rotation.y += s.speed * dt;
      }
      // 最后 1.2 秒闪烁预警，提醒掩体即将消失
      if (p.life < 1.2) {
        p.holder.visible = Math.floor(p.life * 8) % 2 === 0;
      }
      if (p.life <= 0) this.#removeArenaProp(p, i);
    }
    for (let i = this.goldMeteors.length - 1; i >= 0; i--) {
      const m = this.goldMeteors[i];
      m.t += dt;
      const k = Math.min(1, m.t / m.dur);
      m.mesh.position.set(m.x, 78 * (1 - k) + 2, m.z);
      m.mesh.rotation.x += dt * 6;
      m.mesh.rotation.y += dt * 4;
      if (m.warn) m.warn.scale.setScalar(1 + k * 0.35);
      if (k >= 1) {
        this.scene.remove(m.mesh);
        if (m.warn) { this.scene.remove(m.warn); m.warn.geometry.dispose(); m.warn.material.dispose(); }
        m.mesh.geometry.dispose();
        m.mesh.material.dispose();
        this.goldMeteors.splice(i, 1);
        this.#resolveGoldAnchor(m);
      }
    }
  }

  #resolveGoldAnchor(m) {
    const x = m.x;
    const z = m.z;
    this.fx.play('fxHoly1', x, 2.4, z, 2.0);
    this.fx.play('fxWaterImpact', x, 1.4, z, 1.6);
    this.skillFx.ringBurst('holy', { x, z, radius: 9, count: 64, up: 12 });
    this.skillFx.pillar('holy', { x, z, radius: 4.2, height: 26, duration: 0.8 });
    this.#shakeCamera(0.9);
    this.hitStop = Math.max(this.hitStop, 0.06);
    if (this.boss && !this.boss.dead) this.#dealBossDamage(m.damage);
    this.#spawnArenaProp('crater', m.life, { x, z });
    this.opts.onToast?.('⚓ 陨金轰落！BOSS 受到 250 伤害，落点化为掩体');
  }

  #clearArenaItems() {
    for (let i = this.arenaItemProps.length - 1; i >= 0; i--) {
      this.#removeArenaProp(this.arenaItemProps[i], i);
    }
    this.arenaItemProps = [];
    this.#clearCompassMarker();
    this.compassT = 0;
    for (const m of this.goldMeteors) {
      this.scene.remove(m.mesh);
      m.mesh.geometry?.dispose();
      m.mesh.material?.dispose();
      if (m.warn) {
        this.scene.remove(m.warn);
        m.warn.geometry?.dispose();
        m.warn.material?.dispose();
      }
    }
    this.goldMeteors = [];
  }

  // ---------- 玩家道具弹道 ----------
  /**
   * behavior.shots > 1 时一次打出多发（三连深水弹）。多发之间不排队、同时出手，
   * 只把弹速依次 +behavior.gap，靠到达时间差做出「连着三下」的观感——
   * 这样不用引入发射队列状态，也不用担心 reset 时漏清。
   */
  #launchItemShot(item, behavior) {
    const boat = this.localBoat;
    const style = ITEM_SHOTS[item] || DEFAULT_SHOT;
    const fx = Math.sin(boat.heading);
    const fz = Math.cos(boat.heading);
    // 天气偏航：按角度决定「这一发会不会打偏」，偏了就朝 BOSS 侧旁 2~4m 的
    // 瞄准点飞过去（角度只影响打偏概率，命中判定仍只看 BOSS 本体）。
    // 天气偏航：按角度决定「这一发会不会打偏」。
    // 2026-12-13：系数 0.05→0.03、上限 0.5→0.3，偏航变成「偶尔打偏」而不是看脸
    const spreadDeg = this.hexWeatherFx?.aimSpreadDeg || 0;
    const missChance = Math.min(0.3, spreadDeg * 0.03);
    const volley = Math.max(1, Math.min(5, behavior.shots || 1));
    const speedStep = behavior.shots > 1 ? (behavior.gap || 2) : 0;
    for (let n = 0; n < volley; n++) {
      const pos = {
        x: boat.pos.x + fx * 2.8,
        y: (boat.pos.y || 0) + 1.2,
        z: boat.pos.z + fz * 2.8,
      };
      let offX = 0;
      let offZ = 0;
      if (spreadDeg > 0 && Math.random() < missChance) {
        const side = (2.2 + Math.random() * 1.6) * (Math.random() < 0.5 ? -1 : 1);
        // 弹道右方向 = (fz, -fx)
        offX = fz * side;
        offZ = -fx * side;
      }
      const shot = {
        item, behavior, speed: style.speed + n * speedStep, life: 2.0, pos,
        // range > 0 的弹道有硬射程（深海鱼叉）：飞完就散，逼玩家贴脸放
        range: behavior.range || 0,
        travelled: 0,
        offX, offZ,
        fxKey: 'shot-' + (this.shotSeq = (this.shotSeq || 0) + 1),
      };
      // 飞行体 = 一段 effekseer 特效，每帧把位置搬过去（playAttached 的 follow 回调）
      this.fx.playAttached(shot.fxKey, style.fx, () => shot.pos, { life: 2.0, loop: true });
      this.projectiles.push(shot);
    }
    // 起手：船头一圈冲击环，明确"从船发出去"
    this.fx.play('ring', boat.pos.x + fx * 2.2, 1.2, boat.pos.z + fz * 2.2, 0.7);
  }

  #updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      const boss = this.boss;
      if (!boss || boss.dead) {
        this.#removeShot(i);
        continue;
      }
      const targetY = Math.max(1.8, (boss.def.height || 6) * 0.45);
      const pos = p.pos;
      // 偏航弹道朝「BOSS 中心 + 侧移」的瞄准点飞；命中判定仍只看 BOSS 本体，
      // 所以侧移够大时弹道会从身边擦过（= 天气导致打偏）。
      const dx = boss.pos.x + (p.offX || 0) - pos.x;
      const dy = targetY - pos.y;
      const dz = boss.pos.z + (p.offZ || 0) - pos.z;
      const d = Math.hypot(dx, dy, dz) || 0.001;
      const hd = Math.hypot(boss.pos.x - pos.x, dy, boss.pos.z - pos.z);
      const step = p.speed * dt;
      // 有射程上限的弹道：先累加已飞距离，超了就消失（不结算伤害）
      if (p.range > 0) {
        p.travelled += step;
        if (p.travelled > p.range) {
          this.opts.onToast?.('⚔️ 鱼叉射程不够，空手而归');
          this.#removeShot(i);
          continue;
        }
      }
      if (hd <= step + 1.2) {
        this.#hitBossWithItem(p.item, p.behavior);
        this.#removeShot(i);
        continue;
      }
      // 到了偏航瞄准点还没碰到 BOSS：落水散掉，给一个轻量的水花反馈
      if (d <= step + 0.6) {
        this.fx.play('fxWaterImpact', pos.x, 0.8, pos.z, 0.7);
        this.#removeShot(i);
        continue;
      }
      pos.x += (dx / d) * step;
      pos.y += (dy / d) * step;
      pos.z += (dz / d) * step;
      if (p.life <= 0) this.#removeShot(i);
    }
  }

  #removeShot(i) {
    const p = this.projectiles[i];
    if (!p) return;
    if (p.fxKey) this.fx.stopAttached(p.fxKey);
    this.projectiles.splice(i, 1);
  }

  #clearProjectiles() {
    while (this.projectiles.length) this.#removeShot(this.projectiles.length - 1);
  }

  #hitBossWithItem(item, behavior) {
    const boss = this.boss;
    if (!boss || boss.dead) return;
    const bx = boss.pos.x;
    const bz = boss.pos.z;
    const by = Math.max(1.4, (boss.def.height || 6) * 0.38);
    let dealt = 0;
    if (behavior.damage) {
      // 引雷针带 stagger：破韧只在主机结算，非主机端 #dealBossDamage 内部会跳过
      dealt = this.#dealBossDamage(behavior.damage, { stagger: behavior.stagger || 0 });
    }
    // 控制类道具的实际 debuff 集合。本地照旧写上，客机还要整包上报主机——
    // BOSS 的 AI 只在主机跑，不送过去的话客机丢的道具对 BOSS 完全无效。
    const status = {};
    // 墨鱼/寒冰牢笼/漩涡会尝试打断读条；客机打断的是自己本地的 BOSS 演出，
    // 真正的 AI 在主机那侧，所以要把这一下也报上去（见下面的 bossHit.interrupt）
    let interrupted = false;
    // 寒冰牢笼额外带一个"冰块"表现时长（不是 debuff 计时器，不走 bossStatus）
    let freezeDur = 0;
    switch (item) {
      case 'missile':
        status.slow = 3;
        break;
      case 'ink': {
        // 2026-11-22：墨鱼不再只是"沉默"——命中时如果 BOSS 正在读条，当场打断。
        // 以前只拦 #pickSkill（起新技能），玩家在 BOSS 读条时打中会看到它照放，反馈很差。
        const broke = (interrupted = this.boss.interruptCast?.() || false);
        status.silence = behavior.duration || 4;
        this.opts.onToast?.(broke
          ? '🌑 墨汁封喉！打断了 BOSS 的技能，沉默 4 秒'
          : '🔇 墨汁封喉！BOSS 沉默 4 秒，无法起技能');
        break;
      }
      case 'icecage': {
        // 寒冰牢笼：定身 + 沉默，开一个安全的输出窗口。定身走 root（Boss.js 里停移动），
        // 沉默负责"连技能也起不来"，两个一起给才不会被读条反打。
        status.root = behavior.duration || 2.6;
        status.silence = behavior.silence || 1.8;
        freezeDur = behavior.duration || 2.6;
        interrupted = this.boss.interruptCast?.() || false;
        this.#freezeBoss(freezeDur);
        this.opts.onToast?.('❄️ 寒冰牢笼！BOSS 被冻住，集火');
        break;
      }
      case 'vortex':
        // 2026-11-22：漩涡改成道具赛同款「水泡浮空」——
        // 只挡技能、不挡伤害（Boss.js 用独立的 status.bubble，不动 airborne）
        status.bubble = behavior.bubble || 2.5;
        interrupted = this.boss.interruptCast?.() || false;
        this.opts.onToast?.('🫧 巨型水泡把 BOSS 托到半空！趁现在输出');
        break;
      case 'weakspot':
        // 破甲标枪：打开 4 秒虚弱窗口，期间受伤 ×1.6、破韧 ×2
        status.vulnerable = behavior.duration || 4;
        this.opts.onToast?.('🎯 破甲命中！BOSS 虚弱 4 秒，集中火力');
        break;
      case 'harpoon':
        // 深海鱼叉：伤害最高，但射程只有 32 米，命中才给一个短破甲窗口
        status.vulnerable = behavior.duration || 2.5;
        this.opts.onToast?.('⚔️ 鱼叉贯穿！BOSS 破甲 2.5 秒');
        break;
      case 'thunderrod':
        // 引雷针：伤害 + 照搬墨鱼的沉默，额外送 90 点破韧（在伤害结算里）
        status.silence = behavior.duration || 3;
        this.opts.onToast?.('🌩️ 引雷命中！BOSS 被劈麻，沉默 3 秒');
        break;
      case 'bomb':
        // 深水炸弹：把 BOSS 压进水里 3 秒，期间不能放技能、挨打 +25%
        status.dive = 3;
        this.opts.onToast?.('💣 深水炸弹命中！BOSS 被压进水中 3 秒');
        break;
      case 'bubble':
        status.root = behavior.duration || 2;
        break;
      default:
        break;
    }
    for (const key of Object.keys(status)) {
      this.bossStatus[key] = Math.max(this.bossStatus[key] || 0, status[key]);
    }
    // BOSS 被道具命中的专属音效（A 组）
    if (item === 'weakspot') audio.play('weakspot_javelin');
    else if (['ink', 'thunderrod', 'icecage', 'bubble'].includes(item)) {
      audio.play('boss_control_hit');
    } else if (['bomb', 'missile', 'vortex', 'fish'].includes(item)) {
      audio.play(`boss_${item}`, { gap: 120 });
    } else if (['harpoon', 'barrage'].includes(item)) {
      // 这两件没有独立音效资源，借用炸弹那一下（gap 保证三连弹不会三重播）
      audio.play('boss_bomb', { gap: 150 });
    }
    if (this.isHost && interrupted) this.#rewardParty('interrupt', this.myId);
    if (!this.isHost && (Object.keys(status).length || interrupted)) {
      // 客机：状态与主机取最大值叠加；同时让主机把 dive 同步回来，沉水演出两端一致。
      // interrupt：客户端看到的读条被打断了，主机那侧的 AI 也必须打断，否则技能照放。
      this.net?.send({
        t: 'bossHit', stage:this.stage, from: this.myId,
        hits: [{
          id: 'boss', dmg: 0, status,
          ...(interrupted ? { interrupt: true } : {}),
          ...(freezeDur ? { freeze: freezeDur } : {}),
        }],
      });
    }
    // 命中特效按道具选择，位置固定在 BOSS 身上（因为弹道已经飞到这里）
    // 三件新道具刻意选了三种不同「材质」：鱼叉=穿刺爆点、三连弹=水花、引雷针=天雷落地，
    // 都和已有道具的特效错开，命中瞬间能凭画面认出丢的是哪件。
    const hitFx = {
      missile: 'missile', bomb: 'explosion', mine: 'explosion', fish: 'explosion',
      vortex: 'bubble', ink: 'fxMonsterRoar',
      decoy: 'decoy', bubble: 'bubble',
      weakspot: 'fxSpear1', harpoon: 'fxHarpoonHit', barrage: 'fxWaterImpact',
      thunderrod: 'fxLightningStrike',
      icecage: 'fxMagic1Water',
    }[item] || 'hit';
    // BOSS 技能特效本身是按大场景制作的，命中时用 1.0 左右即可；旧的小特效维持 3.0
    // 新道具这几段素材是按弹着点做的，3.0 会糊满半个屏幕，所以单独压到 1.0~1.3。
    const fxScale = {
      ink: 1.0, weakspot: 1.0, vortex: 1.2, icecage: 1.1,
      harpoon: 1.15, barrage: 1.3, thunderrod: 1.0,
    }[item] ?? 3.0;
    const shake = item === 'thunderrod' ? 0.75 : 0.5;
    const stop = item === 'thunderrod' ? 0.075 : 0.055;
    const burstColor = item === 'thunderrod' ? 0xbfe4ff : 0xffd28a;
    this.fx.play(hitFx, bx, by, bz, fxScale);
    // 三连弹要在同一帧里连播三次水花，间隔拉开一点才听得出是「三下」
    if (item === 'barrage') {
      this.fx.play('fxWaterImpact', bx, by - 0.4, bz, 0.9);
    }
    // 命中反馈：震屏 + 短顿帧 + 爆点，让“打中了”有实感
    this.#shakeCamera(shake);
    this.hitStop = Math.max(this.hitStop, stop);
    this.#spawnBurst(bx, by, bz, burstColor, 1.15);
    // 道具命中演出同步：房主放的道具客机也要看到爆点/命中特效/震屏/飘字。
    this.#broadcastHitFx({
      x: bx, y: by, z: bz,
      fx: hitFx, fxScale,
      extras: item === 'barrage' ? [{ fx: 'fxWaterImpact', scale: 0.9, dy: -0.4 }] : [],
      bursts: [{ color: burstColor, scale: 1.15 }],
      shake, stop,
      dmg: dealt, crit: false,
      dmgY: Math.max(2.4, (boss.def.height || 6) * 0.55),
    });
  }

  // ---------- 打击感：震屏 / 爆点 / 伤害飘字 ----------
  /**
   * 近战命中脉冲：只把模型组往受击方向顶一下再弹回。
   * boss.pos / 碰撞体 / 服务端权威全部不动，客机各自按同样参数演出即可。
   */
  #kickBossVisual(dx, dz, dist, meta = {}) {
    if (!this.boss || this.boss.dead) return;
    const len = Math.hypot(dx, dz) || 1;
    this.bossRecoil = {
      x: dx / len, z: dz / len, dist,
      t: 0, dur: 0.18,
    };
    this.lastImpact = { kind: 'melee', dist, at: this.stageElapsed || 0, ...meta };
  }

  #updateBossRecoil(dt) {
    const r = this.bossRecoil;
    if (!r || !this.boss?.group) return;
    r.t += dt;
    const k = Math.min(1, r.t / r.dur);
    // 0 → dist → 0：一顿之后退半步，再借惯性弹回原位。
    const pulse = Math.sin(k * Math.PI) * r.dist;
    this.boss.group.position.x = this.boss.pos.x + r.x * pulse;
    this.boss.group.position.z = this.boss.pos.z + r.z * pulse;
    if (k >= 1) {
      this.boss.group.position.x = this.boss.pos.x;
      this.boss.group.position.z = this.boss.pos.z;
      this.bossRecoil = null;
    }
  }

  /**
   * 赛艇阶段瞬时命中演出广播：只带演出参数，不碰伤害 / 状态权威。
   * 服务端转发给除发送者外的所有端（含房主），所以施法者本机已经播过不会重复；
   * 房主自己打中也会发这条，客机才不会只剩血条掉、看不到打中反馈。
   */
  #broadcastHitFx(fx) {
    if (this.solo || !this.net || !fx) return;
    this.net.send({ t: 'bossHitFx', by: this.myId, ...fx });
  }

  /** 收到别人的命中演出：爆点 / 命中特效 / 飘字 / 震屏 / 顿帧全端重建。 */
  #handleHitFx(msg) {
    if (!msg || msg.by === this.myId) return;
    const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (msg.fx) this.fx?.play(msg.fx, x, y, z, msg.fxScale ?? 1);
    for (const e of msg.extras || []) {
      if (e?.fx) this.fx?.play(e.fx, x, y + (e.dy || 0), z, e.scale ?? 1);
    }
    // 技能变异卡的附加演出：远端按同一延迟重建节拍
    if (msg.mut) {
      const play = () => this.#playMutFx(msg.mut, x, y, z, msg.mutScale ?? 1);
      if (msg.mutDelay > 0) setTimeout(play, msg.mutDelay * 1000);
      else play();
    }
    for (const b of msg.bursts || []) {
      this.#spawnBurst(x, y + (b.dy || 0), z, b.color ?? 0xffd28a, b.scale ?? 1);
    }
    if (msg.shake) this.#shakeCamera(msg.shake);
    if (msg.stop) this.hitStop = Math.max(this.hitStop, msg.stop);
    if (Number(msg.dmg) > 0) {
      this.#spawnDamageText(msg.dmg, x, msg.dmgY ?? y, z, { crit: !!msg.crit });
    }
  }

  #shakeCamera(amount) {
    if (amount < 0.7 && this.stageElapsed < this.nextShake) return;
    this.nextShake = this.stageElapsed + 0.15;
    this.shake = Math.max(this.shake, amount);
  }

  /**
   * 技能命中冲击统一查询：返回 null 表示这招不触发。
   * 所有命中路径（近战事件帧 / 弓箭 applyHit / 法杖光束）共用同一张白名单，
   * 避免三处各写一遍角色判断后漏接。只糊本端屏幕，远端 rig 不触发。
   */
  #heroImpact(skill, me, { last = false } = {}) {
    if (!me || me.id !== this.myId || !skill) return null;
    if (this.heroId === 'girl01') {
      return {
        strength: last ? IMPACT_GIRL_FINISHER : IMPACT_GIRL_SKILL,
        stop: last ? STOP_GIRL_FINISHER : STOP_GIRL_SKILL,
      };
    }
    const strength = IMPACT_BY_SKILL[skill.id];
    if (!strength) return null;
    return {
      strength,
      stop: strength >= 1.2 ? IMPACT_STOP_STRONG : IMPACT_STOP_MID,
    };
  }

  /** 把冲击送到画面层；世界坐标由 PostFx 投影成屏幕 UV。 */
  #fireImpact(strength, pos, duration) {
    this.opts.onImpactBlur?.(strength, pos, duration);
  }

  /**
   * 命中反馈：只留火星，**不再生成任何光圈**。
   *
   * 原来这里是"加色白球 + 贴水面白色圆环"，圆环放大到直径 14m、透明度 0.75，
   * 每次打中 BOSS 都会在脚下炸出一圈白环——既看不出打中了什么，又把
   * effekseer 的命中特效盖掉了。现在视觉主体交给 this.fx.play(hitFx)，
   * 这里只补一小撮 three.js 火星（带重力、0.3 秒消失）。
   */
  #spawnBurst(x, y, z, color = 0xffd28a, scale = 1) {
    this.skillFx?.sparks({
      x, y, z,
      color,
      count: Math.round(10 + 8 * scale),
      up: 6 + 3 * scale,
      spread: 4 + 2 * scale,
    });
  }

  /**
   * 小怪近战挥砍：在「小怪 → 目标」的分界面上立一片带电的新月爪痕。
   * 竖立的平面法线朝玩家，玩家从正面看到完整的月牙，读作“它确实挥了一爪”。
   */
  #spawnSlashArc(m, target) {
    const dx = target.boat.pos.x - m.pos.x;
    const dz = target.boat.pos.z - m.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const heading = Math.atan2(dx / d, dz / d);
    // 近战的爪痕要够大：3.2m 起步，血魔这种 4.6m 高的怪直接劈出 ~6.7m 的弯月
    const size = Math.max(3.2, (m.def.fitHeight || 3) * 1.45);
    const reach = (m.def.radius || 2) + 1.4;
    const hx = m.pos.x + Math.sin(heading) * reach;
    const hy = 1.5 + size * 0.48;
    const hz = m.pos.z + Math.cos(heading) * reach;
    // 配了 meleeFx 的小怪（螃蟹的钳击）整段交给 Effekseer，不再画贴图弯月；
    // meleeFx2 是可选的副特效（螃蟹：爪痕之外再补一圈小水花）
    if (m.def.meleeFx) {
      this.fx.play(m.def.meleeFx, hx, hy, hz, m.def.meleeFxScale ?? null);
      if (m.def.meleeFx2) {
        this.fx.play(m.def.meleeFx2, hx, hy, hz, m.def.meleeFx2Scale ?? null);
      }
      return;
    }
    if (!this.slashTex) this.slashTex = makeSlashArcTexture();
    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.MeshBasicMaterial({
      map: this.slashTex,
      color: m.def.slashColor || 0xffb347,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(hx, hy, hz);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = heading;
    mesh.rotation.z = -0.32;
    mesh.renderOrder = 2;
    this.scene.add(mesh);
    this.arcs.push({ mesh, t: 0, life: 0.34, type: 'ground', tilt: -0.32 });
  }

  /**
   * 小怪远程弹道，两种外观：
   * - `def.projFx`（企鹅冰锥 / 水母放电）：整段交给 Effekseer，粒子每帧跟着
   *   飞行点走，命中再放一发 `projHitFx`。不建任何 three.js 网格。
   * - 默认（血魔）：three.js 自旋新月弯刀的贴图平面。
   * 伤害都在弹体真正飞到目标位置时才结算（见 #updateArcs），
   * 这样"看到东西打到船上"和"掉血"是同一瞬间。
   */
  #spawnFlyingBlade(m, target, dmg) {
    const heading = Math.atan2(
      target.boat.pos.x - m.pos.x,
      target.boat.pos.z - m.pos.z,
    );
    const from = new THREE.Vector3(
      m.pos.x + Math.sin(heading) * (m.def.radius || 2) * 0.85,
      (m.def.fitHeight || 3) * 0.55,
      m.pos.z + Math.cos(heading) * (m.def.radius || 2) * 0.85,
    );
    const to = new THREE.Vector3(target.boat.pos.x, 1.25, target.boat.pos.z);
    const dist = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    // 45m/s 左右：20m 约 0.44s，够看清飞行轨迹
    const life = Math.min(0.7, Math.max(0.24, dist / 45));

    // ---- 纯 Effekseer 弹道 ----
    if (m.def.projFx) {
      const arc = {
        mesh: null, t: 0, type: 'fx', life, from, to, dmg,
        targetId: target.id,
        hitFx: m.def.projHitFx || null,
        pos: from.clone(),
        source: `💢 ${m.def.name}·${m.def.projName || '远程'}`,
      };
      arc.fxKey = `minionProj_${++this.projSeq}`;
      this.arcs.push(arc);
      // follow 每帧读 arc.pos，粒子在飞行轨迹上持续喷出，天然带出尾迹
      this.fx.playAttached(arc.fxKey, m.def.projFx, () => arc.pos, { life: life + 0.06 });
      return;
    }

    // ---- three.js 贴图弯刀（血魔）----
    if (!this.slashTex) this.slashTex = makeSlashArcTexture();
    const size = Math.max(3.4, (m.def.fitHeight || 3) * 1.35);
    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.MeshBasicMaterial({
      map: this.slashTex,
      color: m.def.slashColor || 0xff3b52,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(from);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = heading;
    mesh.rotation.z = 0.9;
    mesh.renderOrder = 2;
    this.scene.add(mesh);
    this.arcs.push({
      mesh, t: 0, type: 'blade', life, from, to, spin0: 0.9, dmg,
      targetId: target.id,
      source: `💢 ${m.def.name}·飞刀`,
    });
  }

  // ---------- 巨鲸鲨：吐泡泡（慢速弹幕） ----------

  /**
   * 泡泡外壳材质：一层菲涅尔蓝膜 + 球顶高光。
   * 为什么不用现成的 efk 贴图泡泡：泡泡要"在 3D 空间里慢慢飘 10 秒、能被船撞破"，
   * 尺寸/位置得由 JS 逐帧控制（Effekseer 的粒子位置由它自己的模块算，追不上）；
   * 也不用 MeshPhysicalMaterial 的 transmission —— 那要 envMap + 逐像素折射，
   * 场上同时 6~8 颗泡泡时开销不值。Effekseer 负责"出口"和"破裂"两下爆发，
   * 中间这段膜用一行菲涅尔着色器反而更通透。
   */
  #bubbleMaterial() {
    if (this.bubbleMat) return this.bubbleMat;
    this.bubbleMat = new THREE.ShaderMaterial({
      uniforms: {
        uTint: { value: new THREE.Color(0x8fe4ff) },   // 膜色（蓝）
        uCore: { value: new THREE.Color(0x0e3f74) },   // 内部（深海蓝，让泡泡在亮背景上也有实体感）
        uHi: { value: new THREE.Color(0xe8faff) },     // 高光点
      },
      vertexShader: `
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uTint;
        uniform vec3 uCore;
        uniform vec3 uHi;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vec3 n = normalize(vN);
          vec3 v = normalize(vV);
          // 边缘菲涅尔：气泡的"膜"在最外圈才亮，正面本来就是透的
          float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.6);
          // 视线空间固定方向的高光斑：气泡质感全靠这一小片亮，没有它就是个蓝球
          vec3 L = normalize(vec3(0.42, 0.72, 0.55));
          float spec = pow(max(dot(n, L), 0.0), 26.0);
          vec3 col = mix(uCore, uTint, 0.22 + 0.78 * rim);
          col = mix(col, uHi, spec * 0.9);
          float a = 0.26 + 0.60 * rim + spec * 0.55;
          gl_FragColor = vec4(col, clamp(a, 0.0, 0.93));
        }`,
      transparent: true,
      depthWrite: false,
      // 用普通混合而不是加色：终焉关是极夜冰海，背景本来就亮，
      // 加色泡泡在雪白浪花前会整个糊掉，看不出来就躲不掉。
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    return this.bubbleMat;
  }

  #bubbleGeometry() {
    if (!this.bubbleGeo) this.bubbleGeo = new THREE.SphereGeometry(1, 18, 14);
    return this.bubbleGeo;
  }

  /**
   * 吐出一串泡泡。泡泡的世界位置逐帧由 JS 推（`arcs` 里的 type: 'bubble'）：
   * - 速度只有 6m/s 左右，朝"吐出的方向"缓慢修正（转向率 0.5rad/s），
   *   满速 30m/s 的船一脚油门就能甩开，慢船/停船才会被贴上；
   * - 上下轻微起伏（每颗相位错开），看起来是水里的气泡而不是直线导弹；
   * - 碰船即破：扣血 + 破裂特效，漂到寿命也破（不扣血）。
   */
  #spawnBubbles(m, targetId) {
    const count = Math.max(1, m.def.bubbleCount || 2);
    const target = this.players.get(targetId);
    const aimPos = target ? target.boat.pos : m.pos;
    const heading = Math.atan2(aimPos.x - m.pos.x, aimPos.z - m.pos.z);
    const bodyR = m.def.radius || 3;
    const mouthY = (m.def.fitHeight || 2.5) * 0.55;
    const speed = m.def.bubbleSpeed || 6.2;
    const r = 1.35;
    const mat = this.#bubbleMaterial();
    const geo = this.#bubbleGeometry();

    for (let i = 0; i < count; i++) {
      const spread = (i - (count - 1) / 2) * 0.30;
      const dir = heading + spread;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 3;
      mesh.position.set(
        m.pos.x + Math.sin(dir) * bodyR * 0.9,
        mouthY,
        m.pos.z + Math.cos(dir) * bodyR * 0.9,
      );
      mesh.scale.setScalar(r);
      this.scene.add(mesh);
      this.arcs.push({
        type: 'bubble',
        mesh,
        pos: mesh.position.clone(),
        heading: dir,
        baseY: mouthY,
        r,
        speed,
        turn: m.def.bubbleTurn || 0.5,
        age: 0,
        life: m.def.bubbleLife || 10,
        wobble: Math.random() * Math.PI * 2,
        dmg: m.def.bubbleDamage || 8,
        targetId,
        source: `🫧 ${m.def.name}·泡泡`,
        t: 0,          // `#updateArcs` 里通用的计时字段，泡泡只把它当播放进度
        shared: true,  // 几何体/材质是全池共用的，销毁时不能 dispose
      });
    }
    // 出口那一口气：嘴部位置播一发蓝色水环（fxMagic1Water 按 0.2 倍缩放）
    this.fx?.play('fxMagic1Water', m.pos.x + Math.sin(heading) * bodyR, mouthY,
      m.pos.z + Math.cos(heading) * bodyR, 0.2);
  }

  /** 泡泡破裂：先放特效再结算伤害（伤害只结算本机，其它船各自算自己的） */
  #popBubble(a, i, hitPlayer = null) {
    this.fx?.play('fxMagic1Water', a.pos.x, a.pos.y, a.pos.z, 0.55);
    this.fx?.play('minionWaterSplash', a.pos.x, 0.6, a.pos.z, 0.14);
    if (hitPlayer) {
      this.#damagePlayer(hitPlayer.id, a.dmg, {
        awayFrom: { x: a.pos.x, z: a.pos.z },
        source: a.source,
        // 泡泡是碰撞伤害：终盘那两关也要真的掉血，否则「碰到掉血」等于没做
        hp: true,
        hitKind: 'bubble',
      });
    }
    this.#disposeArc(a, i);
  }

  #disposeArc(a, i) {
    // Effekseer 弹道没有网格，只有一条跟随句柄要停
    if (a.fxKey) this.fx.stopAttached(a.fxKey);
    if (a.mesh) {
      this.scene.remove(a.mesh);
      // 泡泡的球体几何与材质是全池共用的，逐个 dispose 会让剩下的泡泡一起变黑
      if (!a.shared) {
        a.mesh.geometry.dispose();
        a.mesh.material.dispose();
      }
    }
    this.arcs.splice(i, 1);
  }

  /** 弹体飞到终点时的统一结算：先播命中特效，再扣本机血 */
  #resolveArcHit(a) {
    if (a.hitFx) this.fx.play(a.hitFx, a.to.x, a.to.y, a.to.z);
    if (a.targetId !== this.myId) return;
    const p = this.players.get(a.targetId);
    if (!p?.alive) return;
    this.#damagePlayer(a.targetId, a.dmg, {
      awayFrom: { x: a.from.x, z: a.from.z },
      source: a.source,
    });
  }

  #updateArcs(dt) {
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      a.t += dt;
      const k = Math.min(1, a.t / a.life);
      // 纯 Effekseer 弹道：只推飞行点，画面全交给粒子
      if (a.type === 'fx') {
        a.pos.lerpVectors(a.from, a.to, k);
        if (k >= 1) {
          this.#resolveArcHit(a);
          this.#disposeArc(a, i);
        }
        continue;
      }
      if (a.type === 'blade') {
        a.mesh.position.lerpVectors(a.from, a.to, k);
        // 飞行中自旋：新月刀身转起来才有“甩出去”的感觉
        a.mesh.rotation.z = a.spin0 + k * 9.5;
        a.mesh.scale.setScalar(0.8 + k * 0.3);
        a.mesh.material.opacity = (1 - k * 0.12) * 0.95;
        if (k >= 1) {
          this.#spawnBurst(a.to.x, a.to.y, a.to.z, a.mesh.material.color.getHex(), 1.3);
          this.#resolveArcHit(a);
          this.#disposeArc(a, i);
        }
        continue;
      }
      if (a.type === 'bubble') {
        a.age += dt;
        // 朝目标缓慢修正：转向率有限，所以"绕着开"能甩掉，直线硬冲才会被糊上
        const holder = this.players.get(a.targetId);
        if (holder?.alive) {
          const want = Math.atan2(holder.boat.pos.x - a.pos.x, holder.boat.pos.z - a.pos.z);
          let diff = want - a.heading;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = a.turn * dt;
          a.heading += THREE.MathUtils.clamp(diff, -maxTurn, maxTurn);
        }
        a.pos.x += Math.sin(a.heading) * a.speed * dt;
        a.pos.z += Math.cos(a.heading) * a.speed * dt;
        // 水里上下轻微起伏 + 自转：静止的球看着像贴图，动起来才像泡
        a.pos.y = a.baseY + Math.sin(a.age * 2.1 + a.wobble) * 0.32;
        a.mesh.position.copy(a.pos);
        a.mesh.rotation.y += dt * 0.8;
        a.mesh.rotation.x += dt * 0.35;
        const pulse = 1 + Math.sin(a.age * 3.3 + a.wobble) * 0.05;
        a.mesh.scale.setScalar(a.r * pulse);

        // 碰船即破：横向距离按泡泡半径 + 船体 2.2m，竖直方向给 3.2m 容差。
        // 任何一艘船碰上都会破（多人时队友也能替你挡），但只结算本机那一份伤害。
        let popMe = null;
        let hitAny = false;
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          const dx = p.boat.pos.x - a.pos.x;
          const dz = p.boat.pos.z - a.pos.z;
          if (Math.hypot(dx, dz) > a.r + 2.2) continue;
          if (Math.abs((p.boat.pos.y || 0) - a.pos.y) > 3.2) continue;
          hitAny = true;
          if (p.id === this.myId) popMe = p;
        }
        if (hitAny) {
          this.#popBubble(a, i, popMe);
          continue;
        }
        if (a.age >= a.life) {
          this.#popBubble(a, i);
          continue;
        }
        continue;
      }
      // 近战爪痕：略微放大并斜着滑过去，再快速淡出
      a.mesh.scale.setScalar(0.85 + k * 0.6);
      a.mesh.rotation.z = a.tilt - k * 0.35;
      a.mesh.material.opacity = (1 - k) * 0.95;
      if (k >= 1) this.#disposeArc(a, i);
    }
  }

  #clearArcs() {
    for (const a of this.arcs) {
      if (a.fxKey) this.fx.stopAttached(a.fxKey);
      if (!a.mesh) continue;
      this.scene.remove(a.mesh);
      if (!a.shared) {
        a.mesh.geometry.dispose();
        a.mesh.material.dispose();
      }
    }
    this.arcs = [];
  }

  #updateBursts(dt) {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.t += dt;
      const k = Math.min(1, b.t / b.life);
      b.core.scale.setScalar(b.scale * (0.6 + k * 4.2));
      b.core.material.opacity = (1 - k) * 0.95;
      b.ring.scale.setScalar(b.scale * (0.5 + k * 7));
      b.ring.material.opacity = (1 - k) * 0.75;
      if (k >= 1) {
        this.scene.remove(b.core, b.ring);
        b.core.geometry.dispose();
        b.core.material.dispose();
        b.ring.geometry.dispose();
        b.ring.material.dispose();
        this.bursts.splice(i, 1);
      }
    }
  }

  #clearBursts() {
    for (const b of this.bursts) {
      this.scene.remove(b.core, b.ring);
      b.core.geometry.dispose();
      b.core.material.dispose();
      b.ring.geometry.dispose();
      b.ring.material.dispose();
    }
    this.bursts = [];
  }

  /**
   * 伤害飘字：世界坐标投影成屏幕像素后交给 DamageNumbers 逐字拼。
   * 字高/倾斜/上飘动画全在 src/ui/damageNumbers.js 里，这里只管投影和尺寸档。
   *
   * @param {number} amount 伤害值
   * @param {boolean} crit 是否暴击
   * @param {number} scale 尺寸倍率（小怪传 0.75，比 BOSS 小一号）
   */
  #spawnDamageText(amount, x, y, z, { crit = false, scale = 1, weak = false } = {}) {
    if (!this.camera || typeof document === 'undefined') return;
    const v = _dmgV.set(x, y, z).project(this.camera);
    if (v.z > 1) return;
    const px = (v.x * 0.5 + 0.5) * window.innerWidth;
    const py = (-v.y * 0.5 + 0.5) * window.innerHeight;
    if (!this.dmgFx) this.dmgFx = new DamageNumbers();
    this.dmgFx.spawn({ value: amount, crit, weak, x: px, y: py, scale });
  }

  // ---------- 网络 ----------
  #sendSync(dt) {
    this.syncTimer -= dt;
    if (this.syncTimer > 0) return;
    this.syncTimer = 0.1;
    const b = this.boss;
    if (!b) return;
    this.net?.send({
      t: 'bossState', stage: this.stage, phase: this.phase,
      ...(this.trial ? { trial: this.trial.snapshot(this.weakT) } : {}),
      ...(this.storm ? { storm: this.storm.snapshot() } : {}),
      ...(this.realm ? { realm:this.realm.snapshot() } : {}),
      ...(this.hexPlan ? { hexSeed:this.hexPlan.seed, hexStages:this.runStageCount, risk:!!this.hexRiskStage } : {}),
      hp: b.hp / b.maxHp, x: +b.pos.x.toFixed(2), z: +b.pos.z.toFixed(2),
      h: +b.heading.toFixed(3), dead: b.dead,
      // 破韧槽进度：客机不跑 addStagger，但顶部 HUD 的槽要靠这条同步涨起来；
      // 真正的“进入跪地”由 bossStagger 触发；这里额外下发剩余秒数，
      // 让客机能对表/自愈（漏收一次 bossStagger 也不会永久停在破韧中）。
      ...(b.staggerMax > 0
        ? { stagger: b.stagger / b.staggerMax, staggerLeft: +b.staggerLeft.toFixed(2) }
        : {}),
      // 深水炸弹的压制时长也要同步：客机的 BOSS 只跟位姿，不看 AI 状态，
      // 不单独下发的话客机永远看不到它被压进水里（只剩主机有沉水演出）
      ...(this.bossStatus.dive > 0 ? { dive: +this.bossStatus.dive.toFixed(2) } : {}),
      // 传送门坐标随状态一起下发：只靠那一条一次性的 bossPortal，
      // 客机一旦错过（切后台被节流 / 重连）就再也看不到门，整局卡在结算页。
      ...(this.portal ? { px: +this.portal.x.toFixed(2), pz: +this.portal.z.toFixed(2) } : {}),
      // 海克斯：房主选定的本局核心随状态下发，客机的伤害倍率与 HUD 才能跟上
      ...(this.variant === 'hex' && this.hexCoreId ? { hexCore: this.hexCoreId } : {}),
      // 海克斯通关卡：组队联机由房主下发具体三张卡，客机只读、等房主选完广播结果。
      // 单人仍保持各端自抽自选自用（不占这条同步通道）。
      ...(this.variant === 'hex' && !this.solo && this.hexCardOffer
        ? { hexCards: this.hexCardOffer.cards, hexCardStage: this.stage, hexCardRev: this.hexCardRev || 0 } : {}),
      // 状态条要全队一致：虚弱/沉默/失控等由主机下发，客机只取较大值
      status: {
        slow: +this.bossStatus.slow.toFixed(2),
        blind: +this.bossStatus.blind.toFixed(2),
        confuse: +this.bossStatus.confuse.toFixed(2),
        silence: +this.bossStatus.silence.toFixed(2),
        reverse: +this.bossStatus.reverse.toFixed(2),
        vulnerable: +this.bossStatus.vulnerable.toFixed(2),
        // 下车技能新增的冰封 / 中毒：客机照抄状态条，冰壳另外触发
        frozen: +this.bossStatus.frozen.toFixed(2),
        poison: +this.bossStatus.poison.toFixed(2),
        // 女近战重伤 / 挑飞：客机不仅刷状态条，还要播对应骨骼动作和离地高度
        heavyWound: +this.bossStatus.heavyWound.toFixed(2),
        launch: +this.bossStatus.launch.toFixed(2),
        // 定身 / 漩涡水泡：Boss.#applyPose 直接读 status.root/bubble 驱动姿态，
        // 以前没下发 → 客机 BOSS 站着不动、也不浮空，只有主机看得到（2026-12-06 反馈）。
        root: +this.bossStatus.root.toFixed(2),
        bubble: +this.bossStatus.bubble.toFixed(2),
      },
      // 队伍血量/生死/复活次数：以前一条都不同步，客机只能各自模拟。
      // 结果就是「房主那边 AI 已经出局，客机血条还是满的」「客机自己死了但界面还活着」。
      // 这里每 100ms 下发一份权威快照（6 人局 < 300 字节），客机照抄。
      ...(this.solo ? {} : { party: this.#partySnapshot() }),
      // 召唤小怪：房主权威下发位置/血量/朝向，客机只做插值与血条，
      // 否则两端各跑一套 AI，会出现「我这边打死了、房主那边还满血」。
      // 空数组也要发（随 bossState 一起），客机靠「不在快照里」清掉幽灵怪。
      ...(this.solo ? {} : { mins: this.#minionSnapshot() }),
    });
  }

  /** 小怪快照：[netId, x, z, 血量百分比, 朝向]，10Hz 足够插值 */
  #minionSnapshot() {
    const out = [];
    for (const m of this.minions) {
      if (!m.alive || m.dying || m.hp <= 0) continue;
      out.push([
        m.netId, +m.pos.x.toFixed(2), +m.pos.z.toFixed(2),
        Math.round((m.hp / Math.max(1, m.maxHp)) * 100), +m.heading.toFixed(2),
      ]);
    }
    return out;
  }

  /** 队伍权威状态（房主视角）：id / 血 / 存活 / 复活次数 / 复活倒计时 */
  #partySnapshot() {
    return [...this.players.values()].map((p) => ({
      i: p.id,
      h: Math.round(Math.max(0, p.hp)),
      a: p.alive ? 1 : 0,
      r: p.revives | 0,
      t: +Math.max(0, p.respawn || 0).toFixed(1),
      ai: p.ai ? 1 : 0,
      // 药师护盾：房主权威下发，客机 HUD 直接显示
      s: Math.round(Math.max(0, p.shield || 0)),
      // 下车二阶段：房主 10Hz 权威下发每位玩家的角色位置/朝向/姿态。
      // 之前没有任何通道，客机看到的远端角色永远停在下车那一刻的位置。
      // 只带坐标与姿态（伤害/碰撞仍由各端本地按房主快照算），每帧 < 30 字节/人。
      ...(p.onFoot ? {
        f: 1,
        fx: +p.footPos.x.toFixed(2), fz: +p.footPos.z.toFixed(2),
        fy: +p.footY.toFixed(2), fh: +p.footHeading.toFixed(3),
        fp: this.charRigs.get(p.id)?.currentKey || 'standStill',
        vh: Math.round(Math.max(0, p.vehicleHp || 0)),
      } : { f: 0 }),
      // 只在"已沉船"时带死亡明细：万一 bossDown 那条丢了（一次性消息），
      // 客机还有 10Hz 的快照兜底，阵亡面板不会退回「未知来源」。
      ...(p.alive ? {} : {
        k: p.deathHit?.source || p.lastHit?.source || '',
        dg: Math.round(p.deathHit?.dmg || p.lastHit?.dmg || 0),
        tk: Math.round(p.taken || 0),
      }),
    }));
  }

  /**
   * 客机套用房主的队伍快照。
   *
   * 三条口径（2026-12-01 用户反馈后统一）：
   *   ① 生死、复活次数、复活倒计时一律以房主为准 —— 客机只负责演出；
   *   ② 复活落点仍由「拥有这条船的一端」自己决定（房主不能改客机船的位置）；
   *   ③ AI 的血条只有房主模拟，客机必须照抄，否则永远是满血。
   */
  #applyPartySnapshot(list) {
    if (!Array.isArray(list)) return;
    for (const e of list) {
      const p = this.players.get(e && e.i);
      if (!p) continue;
      const alive = !!e.a;
      const hp = Math.max(0, Number(e.h) || 0);
      const hpBefore = p.hp;
      const wasAlive = p.alive;
      if (alive && !wasAlive) {
        // 房主判定复活：本机把船摆回安全点（消耗次数由房主扣，这里只演出）
        this.#respawnPlayer(p, { consumeRevive: false });
        p.hp = hp || p.maxHp || PLAYER_MAX_HP;
      } else if (!alive && wasAlive) {
        p.alive = false;
        p.hp = 0;
        // 阵亡面板靠 deathHit 才会显示；漏收致命一击时补一条兜底来源
        p.deathHit = p.deathHit || p.lastHit
          || { source: e.k || '👹 BOSS', dmg: Number(e.dg) || 0 };
        p.boat?.applyFx?.('sink', 2.4);
      } else if (alive) {
        // 本机血量允许「本地先掉、快照补回」：客机的血包/免死由自己先结算，
        // 快照只做下修，避免 10Hz 抖动把刚吃到的治疗倒回去。
        p.hp = p.id === this.myId ? Math.min(p.hp, hp) : hp;
        if (p.id === this.myId && p.hp <= 0 && hp > 0) p.hp = hp;
      }
      p.revives = Math.max(0, e.r | 0);
      p.respawn = Math.max(0, Number(e.t) || 0);
      // 药师护盾：以房主快照为准（本地治疗会先挂盾，快照到达后收敛到权威值）。
      if (e.s != null && Number.isFinite(Number(e.s))) {
        p.shield = Math.max(0, Number(e.s) || 0);
      }

      // 血怒：客机的掉血由房主结算，本机只能从快照的血量下降里补层数。
      // 只认“本机 + 血量变低”，回血 / 复活不会误叠。
      if (p.id === this.myId && alive && p.hp < hpBefore - 0.01) {
        const rage = this.hexBuffs.get(this.myId);
        if (rage?.rageStackPct) {
          rage.rageStack = Math.min(rage.rageMax || 5, (rage.rageStack || 0) + 1);
        }
      }

      // ---- 下车二阶段同步：只同步远端玩家，本机自己按本地判定 ----
      // 本机船毁下车是各自本地算的（vehicleHp 各端独立），照抄房主会来回跳；
      // 远端玩家则完全以房主快照为准，否则客机看到他们停在原地不动。
      if (p.id !== this.myId) {
        const wantFoot = !!e.f;
        if (wantFoot && !p.onFoot) {
          // 远端刚下车：复用 #enterFootMode 做 rig 卸到世界 + 挂弓/剑，
          // 它内部的 toast / 输入切换都按 p.id===myId 过滤，远端不会误触发。
          // 锚点用快照里的权威位置，不用本地船位——各端看到的船位本来就不同步，
          // 用本地船位会让同一个人在两台机器上从不同起点开始走。
          this.#enterFootMode(p, { x: e.fx, z: e.fz, h: e.fh });
        } else if (!wantFoot && p.onFoot) {
          this.#exitFootMode(p);
        }
        if (p.onFoot && Number.isFinite(e.fx) && Number.isFinite(e.fz)) {
          // 位置用插值跟随（10Hz 快照 → 每帧平滑），避免 10Hz 跳帧。
          const tx = Number(e.fx), tz = Number(e.fz);
          if (!p.footNetTarget) {
            p.footNetTarget = { x: tx, z: tz, y: Number(e.fy) || FOOT_GROUND_Y, h: Number(e.fh) || 0 };
          } else {
            p.footNetTarget.x = tx;
            p.footNetTarget.z = tz;
            p.footNetTarget.y = Number(e.fy) || FOOT_GROUND_Y;
            p.footNetTarget.h = Number(e.fh) || 0;
          }
          if (Number.isFinite(e.vh)) p.vehicleHp = Math.max(0, e.vh);
          // 远端骨骼动作：房主 10Hz 上报 currentKey（fp），客机只在动作切换时播一次。
          // 不能每包都 play() —— 那样 1~2 秒的挥砍会被 10Hz 反复 reset 在起手帧，
          // 表现就是「远端角色只会原地走动，看不到打斗动作」（2026-12-05 用户反馈根因）。
          // F 协同演出期间（含收势前的 hold）由 teamUlt 时间轴独占该角色的骨骼动作，
          // 10Hz 的 fp 快照不能覆盖/重播施法动作。
          const teamUltOwnsRig = !!this.teamUltCast?.participants?.some((e) => e && e.id === p.id);
          if (e.fp && !p.remoteCast && !p.pendingHeroCast && !teamUltOwnsRig) {
            const rig = this.charRigs.get(p.id);
            if (rig?.loaded && rig.currentKey !== e.fp) {
              const once = !FOOT_BASE_POSES.has(e.fp);
              rig.play(e.fp, { fade: once ? 0.08 : 0.16, once });
            }
          }
        }
      }

      // 承伤统计也照抄房主：客机的阵亡面板「本关累计承伤 / 来源表」才有数
      if (!alive) {
        if (Number.isFinite(e.tk)) p.taken = Math.max(p.taken || 0, Number(e.tk));
        if (p.deathHit && !p.deathHit.dmg && Number.isFinite(e.dg)) p.deathHit.dmg = Number(e.dg);
      }
    }
  }

  /**
   * 客机追帧：阶段机在客机是**本地推**的（intro/countdown/clear 全靠自己的计时器），
   * 主机那边只管把 phase 塞进 bossState 每 0.1 秒广播一次。浏览器标签页切到后台时
   * requestAnimationFrame 会被节流到几乎不跑，切回来就可能还停在 countdown，
   * 而主机早就打完、开门、甚至进下一关了 —— 表现就是"客机倒计时都没结束 / 卡在结算页"。
   *
   * 所以这里以主机为准做一次纠正，但**只往前拉、不往回拽**：
   * 客机自己可以从 countdown 走到 fight，主机也已经接受这个节奏；
   * 只有「主机已经到了终局阶段，客机还停在战斗里」才需要纠正。
   */
  /**
   * 客机套用房主的小怪快照：位置/血量/朝向以房主为准，死亡等 bossMinionDead。
   * 血量最低保到 1，避免客机凭本地旧伤害把怪“提前打死”，死亡只认房主。
   */
  #adoptMinionSnapshot(list) {
    if (!this.minions.length) return;
    const byId = new Map();
    for (const m of this.minions) if (m.alive && m.netId) byId.set(m.netId, m);
    const seen = new Set();
    for (const row of list) {
      const [id, x, z, hpPct, h] = row;
      const m = byId.get(id);
      if (!m || m.dying) continue;
      seen.add(id);
      m.missT = 0;
      if (Number.isFinite(x)) m.netX = x;
      if (Number.isFinite(z)) m.netZ = z;
      m.hp = Math.max(1, (m.maxHp || 1) * (Number(hpPct) || 0) / 100);
      if (Number.isFinite(h)) m.heading = h;
    }
    // 快照里没有、又没收到死亡广播的（丢包）：0.5s 后补倒地，避免客机留下幽灵怪
    for (const [id, m] of byId) {
      if (seen.has(id) || m.dying) continue;
      m.missT = (m.missT || 0) + 0.1;
      if (m.missT >= 0.5) this.#startMinionDeath(m);
    }
  }

  #adoptHostState(msg) {
    // 关卡落后多少都直接追上。以前只认 stage+1，漏掉一条 bossStage 就永久落后。
    if (msg.stage && msg.stage !== this.stage) {
      this.riskNextStage=!!msg.risk;
      this.startStage(msg.stage);
    }
    const host = msg.phase;
    if (host==='fight' && (this.phase==='intro' || this.phase==='countdown') && this.boss) {
      if (this.phase==='intro') this.opts.onCutsceneEnd?.();
      this.phase='fight';
      this.stageElapsed=0;
      this.#beginFight();
    }
    if (!host || host === this.phase) {
      // 阶段一致时只补一件事：主机已经开门但本机还是 clear（漏了 bossPortal）
      if (host === 'portal' && !this.portal && Number.isFinite(msg.px)) {
        this.#openPortal({ x: msg.px, z: msg.pz });
      }
      return;
    }
    if (host === 'victory' || host === 'defeat') {
      this.phase = host;
      return;
    }
    if (host !== 'clear' && host !== 'portal') return;
    // 主机已经打完 BOSS，客机还在 intro/countdown/fight：让 BOSS 走一次正常死亡流程，
    // 分关结算面板、特效、统计都会照常触发，比直接改 phase 干净
    if (this.phase === 'intro' || this.phase === 'countdown' || this.phase === 'fight') {
      if (this.boss && !this.boss.dead) {
        this.boss.applyDamage(this.boss.maxHp);
        return; // 下一帧的 bossState 再决定要不要开门
      }
      this.phase = 'clear';
      this.clearT = BOSS_PORTAL.delay;
    }
    if (host === 'portal' && this.phase !== 'portal') {
      // 门的位置由主机定：本机不能自己抽签，否则两端看到的是两道门
      if (Number.isFinite(msg.px)) this.#openPortal({ x: msg.px, z: msg.pz });
      else this.phase = 'portal';   // 等那条 bossPortal 补坐标
    }
  }

  handleNet(msg) {
    if (msg.stage!=null && msg.stage!==this.stage && (msg.t==='bossHit' || msg.t==='bossHeal' || msg.t==='bossFootState')) return;
    // 客机→房主下车状态反向同步：只有房主处理（客机之间靠房主 party 快照中转）。
    if (msg.t === 'bossFootState') { this.#handleFootState(msg); return; }
    // 下车角色施法：房主与客机都会收到对方的这一条，重建骨骼动作 + 技能特效。
    if (msg.t === 'heroCast') { this.#handleHeroCast(msg); return; }
    // V 键飞行动作：纯演出同步，不碰伤害/位移权威
    if (msg.t === 'heroFly') {
      if (!msg || msg.by === this.myId) return;
      const p = this.players.get(msg.by);
      if (!p?.onFoot) return;
      const rig = this.charRigs.get(msg.by);
      if (!rig?.loaded) return;
      if (Number.isFinite(msg.hx) && Number.isFinite(msg.hz)) {
        p.footPos?.set?.(msg.hx, 0, msg.hz);
        if (Number.isFinite(msg.hh)) p.footHeading = msg.hh;
        if (Number.isFinite(msg.hy)) p.footY = msg.hy;
      }
      p.footFlyT = 1.0;
      rig.play('fly', { once: true });
      return;
    }
    if (msg.t === 'bossState') {
      if (this.isHost) return;
      if (msg.stage < this.stage) return;
      if (this.variant === 'hex' && msg.hexSeed != null && this.hexPlan?.seed !== msg.hexSeed) {
        this.handleNet({t:'bossStage',stage:msg.stage,hexSeed:msg.hexSeed,hexStages:msg.hexStages,risk:msg.risk});
      }
      if (msg.stage === this.stage && msg.realm && this.realm && msg.realm.serial <= this.realm.received) return;
      // 海克斯：房主选定的核心同步给客机（客机不自己抽）
      if (msg.hexCore && this.variant === 'hex' && !this.hexCorePicked) {
        this.hexCorePicked = true;
        this.hexCoreId = msg.hexCore;
        this.hexCoreTimer = 0;
        this.#rebuildHexMods();
        this.#grantHexCorePickups();
        this.#applyHexStagePlayers();
        const def = HEX_CORES.find((c) => c.id === msg.hexCore);
        if (def) this.opts.onToast?.(`${def.icon} 本局核心：${def.name}`);
        this.opts.onHexCards?.(null);
      }
      if (!this.isHost) this.#adoptHostState(msg);
      if (this.realm && msg.realm && msg.stage===this.stage) {
        const active=this.realm.active;
        if (this.realm.sync(msg.realm) && this.realm.active && !active) {
          this.#clearThunder();
          this.#clearVortex();
          this.#clearBloodAltar();
          this.#clearSeraphSkills();
          this.boss?.playOnce(this.realm.spec.cast,2.5);
        }
      }
      if (!this.isHost && this.storm && msg.storm && msg.stage === this.stage) {
        if (this.storm.state !== 'mark' && msg.storm.state === 'mark') this.boss?.playOnce('gridCast',5.6);
        Object.assign(this.storm, msg.storm);
      }
      if (!this.isHost && msg.trial && this.trial && msg.stage === this.stage && this.boss) {
        const prior = this.trial.result;
        this.trial.sync(msg.trial);
        this.weakT = msg.trial.weak;
        if (prior !== 'won' && this.trial.result === 'won' && this.weakT > 0) this.#infernoBreak();
      }
      if (!this.isHost && Array.isArray(msg.mins)) this.#adoptMinionSnapshot(msg.mins);
      // 组队联机：房主把本层三张卡随 bossState 下发，客机只弹只读面板等房主选。
      // 无尽最后一层房主点了「继续挑战」后也会走这条（原来的 hexCards:1 自抽逻辑已废弃）。
      if (!this.isHost && this.variant === 'hex' && !this.solo && msg.hexCards) {
        this.#adoptHostCardOffer(msg.hexCards, msg.hexCardStage ?? msg.stage ?? this.stage, msg.hexCardRev || 0);
        if (this.phase === 'endless') {
          this.endlessPending = false;
          this.opts.onHexEndless?.(null);
        }
      }
      if (this.boss) {
        this.boss.setNetState({
          x: msg.x, z: msg.z, h: msg.h, hp: msg.hp * this.boss.maxHp,
          stagger: msg.stagger,
          // 主机通报 BOSS 已死：客机必须自己也走一遍 onDeath，
          // 否则客户端永远停在 fight、看不到分关结算面板
          ...(msg.dead ? { state: 'dying' } : {}),
        });
        // 破韧窗口以主机为准对表：主机结束就强制收起，主机还在跪就补上
        if (!this.isHost && msg.staggerLeft != null) {
          this.boss.syncStagger(msg.staggerLeft);
        }
      }
      // 主机压制的沉水时间同步过来，客机才能看到 BOSS 沉下去/浮上来
      if (msg.dive) this.bossStatus.dive = Math.max(this.bossStatus.dive || 0, msg.dive);
      // 主机权威状态同步：客机的状态条与伤害倍率都按主机的为准
      if (msg.status && !this.isHost) {
        for (const key of Object.keys(msg.status)) {
          this.bossStatus[key] = Math.max(this.bossStatus[key] || 0, msg.status[key] || 0);
        }
        // 冰封不只是状态条：客机也要长出冰壳、定格动画，否则只看到 chip 没看到冻住。
        if ((msg.status.frozen || 0) > (this.boss?.frozenT || 0.05)) {
          this.boss?.freeze?.(msg.status.frozen);
        }
        // 重伤/挑飞的骨骼演出也跟主机对表，避免客机只看到 chip、BOSS 却站着不动。
        // +0.2 容差：自己是施法者时本机已经播过，房主回包只是确认，别把 clip 重置回第 0 帧。
        if ((msg.status.heavyWound || 0) > (this.boss?.heavyWoundT || 0) + 0.2) {
          this.boss?.heavyWound?.(msg.status.heavyWound);
        }
        if ((msg.status.launch || 0) > (this.boss?.launchT || 0) + 0.2) {
          this.boss?.launch?.(msg.status.launch, 5);
        }
      }
      // 队伍血量/生死/复活次数：客机照抄房主，别自己模拟（以前 AI 血条永远满格、
      // 客机自己出局了还能开船，都是这条缺失导致的）
      if (msg.party && !this.isHost) this.#applyPartySnapshot(msg.party);
      return;
    }
    if (msg.t === 'hexCardPick') {
      // 组队联机：房主选定的卡同步给全队，每人写一份 buff。
      // 客机必须先收到卡组（hexCardOffer 已存在）才接受结果，避免乱序/迟到消息
      // 凭空给一张没展示过的卡。
      if (this.isHost || this.solo || this.variant !== 'hex') return;
      if (msg.stage != null && msg.stage !== this.stage) return;
      // 房主弃牌：客机关面板 + 各自回血 15%（不写卡）
      if (msg.discard) {
        this.hexCardOffer = null;
        this.hexCardTimer = 0;
        this.opts.onHexCards?.(null);
        const me = this.players.get(this.myId);
        if (me?.alive) {
          const maxHp = me.maxHp || PLAYER_MAX_HP;
          me.hp = Math.min(maxHp, me.hp + Math.round(maxHp * 0.15));
        }
        this.opts.onToast?.('🩹 全队弃牌换血：各回复 15% 生命');
        return;
      }
      if (!this.hexCardOffer) {
        // 结果比卡组先到（10Hz 的 bossState vs 即时的 hexCardPick）：
        // 暂存，等 #adoptHostCardOffer 收到卡组后立刻结算，避免客机平白丢一张卡
        this.hexPendingPick = { id: msg.id, stage: this.stage };
        return;
      }
      const def = HEX_CARDS.find((c) => c.id === msg.id);
      if (!def || !this.hexCardOffer.cards.includes(def.id)) return;
      this.#pickHexCard(def.id, true);
      return;
    }
    if (msg.t === 'bossGuard') {
      const q = this.players.get(msg.id);
      if (!this.isHost && q?.alive && !q.guardSuccess) {
        q.guardSuccess = true;
        this.#onHeroGuardSuccess(q);
      }
      return;
    }
    if (msg.t === 'bossHitFx') { this.#handleHitFx(msg); return; }
    if (msg.t === 'bossHit') {
      for (const hit of msg.hits || []) {
        if (hit.id === 'boss') {
          // BOSS 血量以主机为准；客机只上报，不重复扣血
          if (this.isHost && this.boss) {
            if (this.boss.dead || !Number.isFinite(hit.dmg) || hit.dmg < 0) continue;
            const dealt = this.#applyBossHit([msg.from], hit.dmg);
            if (hit.dmg > 0 && !dealt) continue;
            if (dealt) this.#rewardBossHit(msg.from, hit.hero ? this.#heroFlank(msg.from) : hit.weak, hit.status);
            // 客机打出的韧性增量由主机统一结算，满槽时主机广播 bossStagger
            if (dealt && hit.stagger > 0 && this.boss.addStagger(hit.stagger)) this.#onBossStagger();
            // 客机用控制类道具：AI 只在主机跑，必须把 debuff 叠到主机的权威状态上
            if (hit.interrupt && this.boss.interruptCast?.()) this.#rewardParty('interrupt', msg.from);
            if (hit.freeze) this.#freezeBoss(hit.freeze);
            if (hit.status) {
              for (const key of Object.keys(hit.status)) {
                this.bossStatus[key] = Math.max(this.bossStatus[key] || 0, hit.status[key] || 0);
              }
              // 冰箭：房主本体也要长出冰壳，否则房主和客机看到的 BOSS 不是一个状态。
              // freeze 既可能在顶层（道具），也可能在 status 里（下车技能）。
              const hitFreeze = Math.max(hit.freeze || 0, hit.status.freeze || 0, hit.status.frozen || 0);
              if (hitFreeze > (this.boss?.frozenT || 0) + 0.2) this.#freezeBoss(hitFreeze);
              // 客机上报的重伤/挑飞走房主权威链路，房主本体也要播同一套演出。
              // +0.2 容差：房主自己刚放同一招时别把动作从头重置。
              if ((hit.status.heavyWound || 0) > (this.boss?.heavyWoundT || 0) + 0.2) {
                this.boss?.heavyWound?.(hit.status.heavyWound);
              }
              if ((hit.status.launch || 0) > (this.boss?.launchT || 0) + 0.2) {
                this.boss?.launch?.(hit.status.launch, 5);
              }
            }
          }
        } else if (hit.id === this.myId) {
          // 主机算出的技能命中，同步扣本地玩家的血；
          // src 是主机带过来的伤害来源标签，阵亡面板据此显示“被什么打死”
          if (String(hit.src || '').includes('追踪漩涡')) {
            audio.play('boss_vortex_hit', { gap: 80 });
          }
          this.#damagePlayer(this.myId, hit.dmg, {
            knockback: false,
            source: hit.src || '👹 BOSS',
            // 受击姿态由主机定、客机照抄，不然两边一个打转一个不转
            hitKind: hit.kind || null,
            // 房主已经按海克斯减伤/海草减免算过最终值，客机别再乘一遍
            exact: true,
          });
          // 落雷/霜雪吐息命中还带限速：主机算出来，本端自己压自己的船
          if (hit.slow) {
            const speed = hit.slowSpeed || BOSS_THUNDER.slowSpeed;
            const label = hit.label || (hit.slowSpeed === BOSS_THUNDER.slowSpeed
              ? '⚡ 被雷击' : '❄ 被霜雪冻住');
            this.#applySlow(this.players.get(this.myId), speed, hit.slow, label,
              label.includes('漩涡') ? { variant: 'scroll' } : undefined);
          }
          // 焚风灼膛：主机算出的缴械时长，本端自己挂到自己的状态上
          if (hit.lock) this.#lockWeapon(this.players.get(this.myId), hit.lock);
        }
      }
      return;
    }
    if (msg.t === 'bossStagger') {
      // 主机判定破韧：客机本地进入跪地（计时/动画/伤害窗口都按同一时长推进），
      // 顶部提示和星星由本机播放，不再回传
      if (this.boss && this.boss.beginStagger(msg.dur)) this.#onBossStagger();
      return;
    }
    if (msg.t === 'bossPortal') {
      // 主机抽签的门的落点：客机按同一坐标升起，画面和判定才是同一道门。
      // mode 一起带过来：这扇门是通往下一层还是回大厅领奖（门楣文案 / 进门后的动作）。
      if (this.phase === 'portal' || this.phase === 'clear' || this.phase === 'endless') {
        this.#openPortal({ x: msg.x, z: msg.z }, msg.mode || 'stage');
      }
      return;
    }
    if (msg.t === 'bossAltarSpawn') {
      // 主机挑的祭坛落点：客机按同一坐标升起，画面上才是同一座祭坛
      this.#spawnBloodAltar(
        Number(msg.x) || 0,
        Number(msg.z) || 0,
        Number(msg.life) || BOSS_BLOOD_ALTAR.life,
      );
      return;
    }
    if (msg.t === 'bossAltarDone') {
      const a = this.bloodAltar;
      const x = a?.x ?? 0;
      const z = a?.z ?? 0;
      const fallback = Math.max(1, Math.round((this.boss?.maxHp || 1) * BOSS_BLOOD_ALTAR.damagePct));
      // 客机完成的献祭：血量由主机结算，主机再把带伤害值的版本广播给其他人
      if (this.isHost && !msg.dmg) {
        if (!a) return;
        this.#rewardParty('objective');
        this.#dealBossDamage(msg.dmg ? msg.dmg : fallback, { owner: msg.by, pos: { x, z } });
        this.bloodAltarT = BOSS_BLOOD_ALTAR.interval;
        this.net?.send({ t: 'bossAltarDone', by: msg.by, dmg: fallback });
      }
      if (a) {
        this.fx.play('fxMagicDark', x, 1.8, z, 2.4);
        this.fx.play('fxThunderRing', x, 0.6, z, 2.0);
      }
      this.#clearBloodAltar();
      return;
    }
    if (msg.t === 'bossReady') {
      // 准备状态：自己的本地权威，别人的（含主机代算的 AI）以广播为准
      if (msg.id === this.myId || !this.portal) return;
      if (msg.ready) this.portal.ready.add(msg.id);
      else this.portal.ready.delete(msg.id);
      this.#paintPortalLabel();
      return;
    }
    if (msg.t === 'bossComboState') {
      // 队友的协同进度：只用来显示，蓄力本身仍在各自客户端
      if (msg.from === this.myId) return;
      if (!this.isHost && msg.bonus && msg.stage === this.stage && this.phase === 'fight') {
        this.comboCharge = this.partyCharge.receive(msg.bonus, this.comboCharge, this.stageElapsed);
        this.comboSyncT = 0;
      }
      const c = Math.max(0, Math.min(100, Number(msg.c) || 0));
      this.comboPeers.set(msg.from, { charge: c, t: 2 });
      return;
    }
    if (msg.t === 'bossComboFill') {
      if (msg.stage != null && msg.stage !== this.stage) return;
      // 队友用了「协同伙伴」：本端也把槽位锁满（协同是两队各自蓄力，不替他改就会一边满一边空）
      if (msg.from === this.myId) return;
      this.#fillCombo(Number(msg.dur) || 6);
      audio.play('synergy', { gap: 400 });
      this.opts.onToast?.('🤝 队友拉满了协同值，靠近按 F 合击');
      return;
    }
    if (msg.t === 'bossBeacon') {
      const heal = Number(msg.heal) || 40;
      const ratio = Number(msg.revive) || 0.45;
      if (this.isHost && !msg.fxOnly && Array.isArray(msg.ids)) {
        for (const target of this.players.values()) {
          if (!target.boat || target.id === this.myId) continue;
          if (target.id !== msg.by && !msg.ids.includes(target.id)) continue;
          this.#applyBeacon(target, msg, heal, ratio);
        }
      }
      if (!Array.isArray(msg.ids) || !msg.ids.includes(this.myId)) return;
      const me = this.players.get(this.myId);
      if (!me?.boat) return;
      const health = msg.health?.[this.myId];
      if (!this.isHost && msg.fxOnly && me.alive && Number.isFinite(health)) {
        me.hp = Math.min(me.maxHp || PLAYER_MAX_HP, Math.max(0, health));
      }
      if (msg.fxOnly && msg.by === this.myId) return;
      const wasDown = !me.alive;
      if (!msg.fxOnly) this.#applyBeacon(me, msg, heal, ratio);
      this.#playBeaconFx(me.boat);
      if (msg.src === 'heroUltRevive') {
        this.#playHealAura(me, { color: 0x6ff0b8, party: true, style: 'party' });
        this.opts.onToast?.(wasDown ? '✚ 万华回生 · 以 50% 生命复活' : '✚ 万华回生 · 生命至少恢复至 50%');
      } else if (msg.src === 'healer') {
        // 远端治疗：脚底法阵 + 身上绿色光环，和本地治疗同一套 Effekseer。
        this.#playHealAura(me, { color: 0x2bd47a, party: true, style: 'party' });
        this.opts.onToast?.('💚 收到队友治疗');
      } else {
        this.opts.onToast?.(wasDown ? '🛟 队友的信标把你救起来了' : `🛟 队友的信标：回复 ${heal} 点`);
      }
      return;
    }
    if (msg.t === 'bossTeamFx') {
      // 全队增益（目前只有天使庇佑）：真人各自施加，主机还要替它代算的 AI 补上
      if (!Array.isArray(msg.ids) || msg.fx !== 'angel') return;
      const life = Number(msg.dur) || 3;
      const me = this.players.get(this.myId);
      if (msg.ids.includes(this.myId) && me?.boat) this.#applyAngelTo(me.boat, this.myId, life);
      if (this.isHost) {
        for (const p of this.players.values()) {
          if (p.ai && p.id !== this.myId && p.boat && msg.ids.includes(p.id)) {
            this.#applyAngelTo(p.boat, p.id, life);
          }
        }
      }
      return;
    }
    if (msg.t === 'bossTeamUlt') {
      // 全员团队大招：request = 客机按 F；arm = 房主放行窗口；reject = 房主拒绝；
      // fire = 房主已结算，其他端照着播演出。结算权永远只在房主手上。
      if (msg.op === 'request') {
        if (!this.isHost || msg.by === this.myId) return;
        this.#hostStartTeamUlt(msg.by);
        return;
      }
      if (msg.op === 'arm') {
        // 房主发来的窗口广播：发起者自己也要进入预备态，
        // 否则发起者在窗口内补按 F（尤其还在船上时）会被当成普通合击。
        if (this.isHost) return;
        if (!this.teamUltArmed) {
          this.teamUltArmed = true;
          this.teamUltArmT = 1.0;
          this.teamUltFired = false;
          this.teamUltPeers.clear();
          this.opts.onToast?.('⚡ 协同终焉已预备 · 1 秒内按 F！');
        }
        for (const id of (Array.isArray(msg.peers) ? msg.peers : [msg.by])) {
          if (id !== this.myId) this.teamUltPeers.add(id);
        }
        return;
      }
      if (msg.op === 'reject') {
        // to:'*' 是窗口失败的全员广播；旧判断会把它当成“发给别人”直接丢掉，
        // 导致客机一直停在预备态。这里显式放行广播。
        if (msg.to && msg.to !== '*' && msg.to !== this.myId) return;
        this.teamUltArmed = false;
        this.teamUltArmT = 0;
        this.teamUltPeers.clear();
        this.#clearTeamUltLock();
        if (msg.why === 'foot') this.opts.onToast?.('协同大招需要全队都进入角色战斗');
        else if (msg.why === 'press') this.opts.onToast?.('协同没接上：全队要在 1 秒内一起按 F');
        else this.opts.onToast?.('全队协同值未满，无法释放');
        return;
      }
      if (msg.op === 'fire') {
        if (this.teamUltFired) return;
        this.teamUltFired = true;
        this.teamUltFiredAt = performance.now();
        this.comboCharge = 0;
        this.comboReady = false;
        this.teamUltCd = 0;
        this.teamUltArmed = false;
        const pts = Array.isArray(msg.participants) ? msg.participants : [];
        // 客机同样把参战者按整段演出挂无敌：本地收到 bossHit 时也不再掉血/播受击骨骼。
        for (const e of pts) {
          const q = this.players.get(e.id);
          if (q) q.invuln = Math.max(q.invuln || 0, TEAM_ULT_INVULN);
        }
        const onImpact = () => {
          this.#shakeCamera(1.0);
          this.hitStop = Math.max(this.hitStop, 0.09);
          // 客机不扣 BOSS 血：血量以房主 bossHit/bossState 为准（这段仅 solo/房主自收时生效）。
          if (this.isHost && Number(msg.dmg) > 0 && this.boss && !this.boss.dead) {
            this.#dealBossDamage(Number(msg.dmg), {
              crit: true, pos: { x: msg.bx, z: msg.bz }, status: { root: 3.6 },
            });
            this.bossStatus.root = Math.max(this.bossStatus.root || 0, 3.6);
          }
          // 击退是纯演出：客机也要照着倒一次，否则联机里只有房主那边 BOSS 有反应
          this.#applyTeamUltKnockdown(pts);
        };
        // 扣掉一半网络 RTT 再等统一 lead，让所有端尽量和房主同一时刻开场。
        const rttHalf = Math.max(0, Number(this.net?.rtt) || 0) / 2000;
        const startIn = Math.max(0, (Number(msg.startIn) || TEAM_ULT_START_LEAD) - rttHalf);
        this.#scheduleTeamUltShow({
          participants: pts, bx: msg.bx || 0, bz: msg.bz || 0,
          names: msg.names || [], cards: msg.cards, onImpact, startIn,
        });
        return;
      }
      return;
    }
    if (msg.t === 'bossComboArm') {
      // 两边都在预备窗口里按下了 F 才算合击：id 小的一方负责结算与广播，避免双份伤害
      if (!this.comboArmed || !this.comboReady) return;
      const p = this.players.get(msg.from);
      if (!p?.alive || !this.localBoat) return;
      const d = Math.hypot(
        p.boat.pos.x - this.localBoat.pos.x,
        p.boat.pos.z - this.localBoat.pos.z,
      );
      if (d > 26) return;
      if (this.myId < msg.from) this.#fireCombo(p);
      return;
    }
    if (msg.t === 'bossComboFire') {
      // 队友发起的合击：照抄同一套 Effekseer 特效，伤害由发起者结算
      this.#playComboFx(msg.ax, msg.az, msg.bx, msg.bz);
      this.#shakeCamera(0.7);
      this.hitStop = Math.max(this.hitStop, 0.05);
      this.comboCharge = 0;
      this.comboReady = false;
      this.comboArmed = false;
      this.comboArmT = 0;
      this.comboCd = 14;
      const name = this.order?.find((e) => e.id === msg.from)?.name || '队友';
      this.opts.onToast?.(`🤝 ${name} 与你协同合击！BOSS 破防 3 秒`);
      return;
    }
    if (msg.t === 'bossDown') {
      // 队友沉船：本地同步“已沉船”状态并立起救生圈，等待谁去救
      const p = this.players.get(msg.id);
      if (p && p.alive) {
        p.alive = false;
        p.hp = 0;
        p.boat.applyFx('sink', 2.4);
        // 阵亡面板要的三块数据随这条消息一起到（含自己沉船的情况）
        if (msg.src) p.deathHit = { source: msg.src, dmg: Number(msg.dmg) || 0 };
        if (Number.isFinite(msg.tk)) p.taken = Number(msg.tk);
        if (Array.isArray(msg.tb)) p.takenBy = new Map(msg.tb);
        if (p.revives > 0) {
          p.respawn = PLAYER_RESCUE_WINDOW;
          p.rescueT = PLAYER_RESCUE_WINDOW;
          this.#spawnRescueMarker(p);
        }
      }
      // 队友的死亡状态到齐之后，主机也要重新判一次全队存活：
      // 否则最后一艘船死在客机上时，主机永远收不到判负。
      this.#checkDefeat();
      return;
    }
    if (msg.t === 'bossRescue') {
      const p = this.players.get(msg.id);
      if (p && !p.alive) {
        this.#rescuePlayer(p);
        this.#recordRescue(msg.from);
      }
      return;
    }
    if (msg.t === 'bossThunder') {
      // 客机：落点由主机算，这里只负责把红色预警圈画出来。
      // 伤害和限速由主机结算后通过 bossHit 下发，避免两端各判一次。
      this.#showThunderWarn(msg.x, msg.z);
      return;
    }
    if (msg.t === 'bossVortex') {
      // 客机：只把跟人的龙卷画出来；伤害/减速等主机的 bossHit
      this.#clearVortex();
      this.vortex = {
        phase: 'warn', t: 0,
        warnDur: msg.warnDur || BOSS_VORTEX_CHASE.telegraph,
        x: msg.x, z: msg.z,
        targetId: msg.targetId, dur: msg.dur || BOSS_VORTEX_CHASE.duration,
        tick: 0,
      };
      audio.play('boss_vortex_warn', { gap: 120 });
      return;
    }
    if (msg.t === 'bossRespawn') {
      // 客机按 R 立刻复活：次数与生死都在房主这边结算，结算后随 party 快照回传
      if (this.isHost) {
        const p = this.players.get(msg.id);
        if (p && !p.alive && p.revives > 0) {
          p.respawn = 0;
          this.#respawnPlayer(p);
        }
      }
      return;
    }
    if (msg.t === 'bossHeal') {
      if (!this.isHost) return;
      if (msg.src === 'heroHeal' && Array.isArray(msg.ids) && Number.isFinite(msg.heal)) {
        // 玲珑治疗：房主按名单加血（自己 + AI + 全部真人），随后 10Hz 快照把结果带给全队。
        const amount = Math.max(0, Number(msg.heal) || 0);
        const ids = new Set(msg.ids);
        for (const p of this.players.values()) {
          if (!p?.boat || !p.alive || !ids.has(p.id)) continue;
          const before = p.hp;
          p.hp = Math.min(p.maxHp || PLAYER_MAX_HP, p.hp + amount);
          this.#recordHeal(msg.id, p.hp - before);
          if (this.charRigs.get(msg.id)?.def?.id === 'yaoshi01') this.realm?.heal(p.id,p.hp-before);
          if (msg.id !== p.id && before <= (p.maxHp || PLAYER_MAX_HP) * 0.35 && p.hp > before
            && this.charRigs.get(msg.id)?.def?.id === 'yaoshi01') this.#rewardParty('rescue', msg.id);
          // 过量治疗转护盾：房主权威副本也要挂盾，快照下发给客机显示。
          const overheal = Math.max(0, amount - (p.hp - before));
          if (overheal > 0) this.#grantShield(p, overheal);
          if (p.hp > before) this.#playHealAura(p, { color: 0x2bd47a, party: true });
        }
        // 只补演出；各端血量已经由权威快照接管
        const fxIds = [...this.players.values()]
          .filter((p) => p?.alive && !p.ai && p.boat && ids.has(p.id))
          .map((p) => p.id);
        if (fxIds.length) {
          this.net?.send({
            t: 'bossBeacon', by: msg.id, heal: amount, revive: 0,
            ids: fxIds, src: 'healer', fxOnly: 1, health: this.#healedHealth(fxIds),
          });
        }
        return;
      }
      // 客机本地回血（医疗包/信标）报给房主，房主的 party 快照才不会被抹回去
      const p = this.players.get(msg.id);
      if (p && p.alive) {
        p.hp = Math.min(p.maxHp || PLAYER_MAX_HP, Math.max(p.hp, Number(msg.hp) || 0));
      }
      return;
    }
    if (msg.t === 'healPack') {
      // 队友吃到了血包：本地把同一个收掉，别看起来还留在场上
      for (let i = this.healPacks.length - 1; i >= 0; i--) {
        const pk = this.healPacks[i];
        if (Math.hypot(pk.x - msg.x, pk.z - msg.z) > 1.5) continue;
        this.#removeHealPack(i);
        break;
      }
      return;
    }
    if (msg.t === 'healSpawn') {
      // 主机刷出了血包：客机在同一个坐标摆一个（以前各自 Math.random 选点，两端对不上）
      if (Number.isFinite(msg.x) && Number.isFinite(msg.z)) {
        if (!this.healPacks.some((pk) => Math.hypot(pk.x - msg.x, pk.z - msg.z) < 1.5)) {
          this.#spawnHealPack(msg.x, msg.z);
        }
      }
      return;
    }
    if (msg.t === 'fireCoreSpawn') {
      // 主机刷出了火力核心：客机在同一个位置摆一枚
      if (!this.fireCores.length) this.fireCores.push(this.#makeFireCore(msg.x, msg.z));
      return;
    }
    if (msg.t === 'fireCore') {
      // 别人吃掉了：本地也收掉（强化只加在吃的人身上，自己那份不共享）
      if (msg.by !== this.myId) {
        this.#clearFireCores();
        // 主机收到客机吃掉的消息后必须重置刷新计时，
        // 否则下一帧 fireCoreT 仍是 0，会立刻再刷一枚
        this.fireCoreT = BOSS_FIRE_CORE.interval;
      }
      return;
    }
    if (msg.t === 'bossCoreWave') {
      // 主机升起四枚核心：客机在同一批位置摆出同样的特效
      this.#clearCoreWave();
      const cores = (msg.cores || []).map((c) => ({
        i: c.i, x: c.x, z: c.z, hp: BOSS_CORE_WAVE.hp, max: BOSS_CORE_WAVE.hp,
      }));
      this.coreWave = { cores, left: BOSS_CORE_WAVE.window };
      for (const c of cores) this.#showCore(c);
      this.opts.onToast?.(
        `🔶 能量核心升起！${BOSS_CORE_WAVE.window} 秒内打掉 ${BOSS_CORE_WAVE.count} 枚才出弱点窗口`,
      );
      return;
    }
    if (msg.t === 'bossCoreHit') {
      if (msg.from !== this.myId) this.#damageCore(msg.i, msg.dmg, msg.from);
      return;
    }
    if (msg.t === 'bossCoreWin') {
      // 主机确认四核全破：客机同步弱点窗口（伤害倍率在 #dealBossDamage 里按 weakT 统一算）
      this.weakT = msg.dur || BOSS_CORE_WAVE.weaknessTime;
      this.#clearCoreWave();
      this.fx?.play('fxMagic2Holy', this.boss?.pos.x ?? 0, 0.6, this.boss?.pos.z ?? 0, 3.4);
      this.opts.onToast?.(`💥 四核全破！弱点窗口 ${Math.round(this.weakT)} 秒`);
      return;
    }
    if (msg.t === 'bossCoreWaveEnd') {
      this.#clearCoreWave();
      return;
    }
    if (msg.t === 'bossCast') {
      // 延迟补偿：预警时长扣掉一半 RTT（这条消息从主机走到本机花掉的时间），
      // 红圈才会和主机在同一瞬间消失。不扣的话客机永远慢半拍——
      // 观感就是“圈还亮着，人已经被打飞了”。最多扣 0.4 秒，避免弱网时圈直接不显示。
      const lag = Math.min(0.4, (Number(this.net?.rtt) || 0) / 2000);
      // 熔岩追猎这类"跟人走"的红圈必须带上目标 id，客机才知道该追谁
      this.boss?.showWarning(
        msg.skill, msg.x, msg.z, msg.h,
        Math.max(0.25, (msg.dur || 1.2) - lag), msg.target ?? null,
      );
      // 客机也要看到蓄力演出（嘴前汇聚 / 血云 / 漩涡），否则红圈亮 3 秒才突然炸开
      const skill = BOSS_SKILLS[msg.skill];
      if (skill) this.#playSkillVisual(skill, { x: msg.x, z: msg.z, heading: msg.h }, 'cast');
      return;
    }
    if (msg.t === 'bossSkill') {
      // 主机结算后的技能演出：客机自己也放一遍（判定仍由主机算）。
      // bossHit 稍后会单独下发，所以这里绝不能碰 #damagePlayer。
      const skill = BOSS_SKILLS[msg.skill];
      if (!skill || !this.boss) return;
      const info = { x: msg.x, z: msg.z, heading: msg.h, ox: msg.ox, oz: msg.oz };
      if (skill.kind === 'pull') {
        // 客机也要被吸：本端的船由本端物理模拟，所以吸取状态本地开一份
        this.#beginPull(skill, info, false);
      } else if (skill.kind === 'geyser') {
        this.#resolveGeyserSkill(skill, info);
      } else if (skill.kind === 'screen') {
        this.#resolveScreenSkill(skill, info);
      } else if (skill.kind === 'blink') {
        // 客机不挪 BOSS 位置（主机的 bossState 会同步），只补残影和落点雾气
        this.skillFx.residue(skill.visual || 'blood', {
          x: this.boss.pos.x, z: this.boss.pos.z, height: (this.boss.def.height || 7) * 0.9,
        });
        this.skillFx.ringBurst(skill.visual || 'blood', {
          x: msg.x, z: msg.z, radius: 8, count: 40, up: 10,
        });
        this.#shakeCamera(0.4);
      } else if (skill.kind === 'slam') {
        // 客机：落地雷柱 + 余波环都本地演一遍，伤害由主机的 bossHit 下发
        this.#resolveSlamSkill(skill, info, false);
      } else if (skill.kind === 'rain') {
        // 客机：落点用同一套确定性螺旋复算，只演特效、不结算（判定由主机下发）
        this.#resolveRainSkill(skill, info, false);
      } else if (skill.kind === 'wave') {
        // 客机：本地也推一道火墙，伤害由主机的 bossHit 下发
        this.#resolveLavaWave(skill, info);
        this.#playSkillVisual(skill, info, 'hit');
      } else if (skill.kind === 'zone') {
        // 客机：触手圈本地演一遍（判定在主机），客机也能看到自己被缠
        this.#beginShadowZone(skill, info);
        this.#playSkillVisual(skill, info, 'hit');
      } else if (skill.kind === 'rift') {
        // 客机：三根水柱的落点只依赖 info，本地复算完全一致
        this.#resolveRift(skill, info);
      } else if (skill.kind === 'gate') {
        // 客机：只演门，不刷怪（怪由 bossSummon 下发）
        this.#beginSummonGate(skill, info);
      } else if (skill.kind === 'grid') {
        this.#beginGridThunder(skill, info);
      } else if (skill.kind === 'laser') {
        this.#beginLaserSweep(skill, info);
      } else if (skill.kind === 'divecombo') {
        // 客机：两段砸击的落点只依赖 info，本地复算一致；伤害由 bossHit 下发
        this.#resolveDiveCombo(skill, info, false);
      } else if (skill.kind === 'flamesweep') {
        this.#beginFlameSweep(skill, info, false);
      } else if (skill.kind === 'ambush') {
        this.#resolveAmbushSkill(skill, info);
      } else if (skill.kind === 'grab') {
        this.#beginGrab(skill, info, false);
      } else if (skill.kind === 'seal') {
        this.#resolveSeal(skill, info, false);
      } else if (skill.kind === 'orbs') {
        this.#beginOrbs(skill, info);
      } else if (skill.kind === 'clones') {
        this.#beginClones(skill, info, false);
      } else if (skill.kind === 'rings') {
        this.#beginSeraphRings(skill, info);
      } else if (skill.kind === 'brand') {
        // 客机用主机下发的点名 id 复现标记，只演特效不结算
        info.brandIds = msg.ids;
        this.#beginBrands(skill, info, false);
      } else {
        this.#playSkillVisual(skill, info, 'hit');
      }
      return;
    }
    if (msg.t === 'bossPillar') {
      // 主机立的安全柱：客机也要看到（只剩一人时全屏大招的唯一解法）
      this.#spawnSafePillar(msg.x || 0, msg.z || 0, msg.r || 6.2);
      return;
    }
    if (msg.t === 'bossSummon') {
      this.#spawnMinions(msg.entries || []);
      return;
    }
    if (msg.t === 'bossMinionHit') {
      // 客机上报的小怪伤害：房主统一扣血/判死，再随 bossState 快照回落
      if (!this.isHost) return;
      for (const h of msg.hits || []) {
        const m = this.minions.find((x) => x.alive && !x.dying && x.netId === h.id);
        if (m) this.#damageMinion(m, Number(h.dmg) || 0);
      }
      return;
    }
    if (msg.t === 'bossMinionDead') {
      if (this.isHost) return;
      // 房主判死：客机只补倒地演出，血量与箱子都以房主为准
      const m = this.minions.find((x) => x.alive && !x.dying && x.netId === msg.id);
      if (m) {
        this.#startMinionDeath(m);
        this.opts.onToast?.(`💥 击破 ${m.def.name}`);
      }
      return;
    }
    if (msg.t === 'bossLava') {
      // kind 缺省 = 老存档/老房主的熔岩柱，保持兼容
      for (const z of msg.zones || []) this.#addHazardZone(z.x, z.z, msg.kind || 'lava');
      return;
    }
    if (msg.t === 'bossMech') {
      // 核心机制：房主只广播起手/结束与随机落点，伤害由各端自己结算
      if (msg.act === 'start') {
        const cfg = this.bossDef?.mechanic;
        if (cfg && cfg.id === msg.id) {
          this.#clearMechanic(false);
          this.#beginMechanic(
            { ...cfg, warn: msg.warn ?? cfg.warn, duration: msg.dur ?? cfg.duration },
            msg.zones || [],
          );
        }
      } else if (msg.act === 'end') {
        this.#clearMechanic(false);
        this.mechTimer = this.bossDef?.mechanic?.cycle ?? 20;
      }
      return;
    }
    if (msg.t === 'bossLure') {
      if (this.isHost && this.boss) {
        this.boss.lure = { x: msg.x, z: msg.z, t: msg.dur || 3 };
      }
      return;
    }
    if (msg.t === 'bossStage') {
      if (this.isHost || (msg.stage<this.stage && (!msg.hexSeed || msg.hexSeed===this.hexPlan?.seed))) return;
      // 强敌变体标记随换关消息下发；每条消息都重置一次，避免残留到后面的层
      this.riskNextStage = !!msg.risk;
      // 海克斯：先按房主 seed 复现整局计划，再开对应关卡（hexStages 让无尽续层长度一致）
      if (msg.hexSeed != null && this.variant === 'hex'
        && (!this.hexPlan || this.hexPlan.seed !== msg.hexSeed
          || this.hexPlan.stages.length < (msg.hexStages || 4))) {
        // 换 seed = 新一局，积分标记要重置；同 seed 延长层数属于同一局，不能重置
        if (!this.hexPlan || this.hexPlan.seed !== msg.hexSeed) {
          this.hexPointsAwarded = false;
          this.hexPointsResult = null;
        }
        this.hexPlan = buildRunPlan(msg.hexSeed, Math.max(msg.hexStages || 4, msg.stage || 1));
        this.hexWaiting = false;
        this.startStage(msg.stage || 1);
        return;
      }
      if (this.hexWaiting) {
        this.hexWaiting = false;
        this.startStage(msg.stage || 1);
        return;
      }
      if (msg.stage !== this.stage) this.startStage(msg.stage);
      return;
    }
    if (msg.t === 'bossEnd') {
      if (msg.victory) {
        this.phase = 'victory';
        const data = {
          stages: this.stageResults,
          totalTime: msg.totalTime,
          grade: msg.grade || 'C',
          damage: msg.damage || [],
          taken: msg.taken || [],
          takenBy: msg.takenBy || [],
          endlessStage: msg.endlessStage,
          // 客机用自己的计划与选卡生成回顾（seed 与房主一致）
          hex: this.#hexReview(),
        };
        // 房主选了「结束领奖」并进门：客机也跟着回大厅，不停在结算面板
        if (msg.leaveLobby) this.opts.onHexExit?.(data);
        else this.opts.onVictory?.(data);
      } else {
        this.phase = 'defeat';
        const data = this.#resultData(false);
        // 输出/承伤统计以主机为准：客机本地只算得到自己那一部分
        if (msg.damage) data.damage = msg.damage;
        if (msg.taken) data.taken = msg.taken;
        if (msg.takenBy) data.takenBy = msg.takenBy;
        if (msg.elapsed != null) data.elapsed = msg.elapsed;
        this.opts.onDefeat?.(data);
      }
    }
  }

  /** 全队按来源汇总的承伤（结算面板“伤害来源”一栏的数据源） */
  #takenTotals() {
    const out = new Map();
    for (const p of this.players.values()) {
      for (const [source, dmg] of p.takenBy || []) {
        out.set(source, (out.get(source) || 0) + dmg);
      }
    }
    return [...out.entries()]
      .map(([source, dmg]) => ({ source, dmg: Math.round(dmg) }))
      .sort((a, b) => b.dmg - a.dmg);
  }

  /**
   * 海克斯本局积分：通关/失败/领奖都结算一次，失败按已通过层数算。
   * 只在本地存档，不参与联机同步。
   */
  #awardHexPointsOnce(victory) {
    if (this.variant !== 'hex' || this.hexPointsAwarded) return;
    this.hexPointsAwarded = true;
    // 失败时这一层没打完：awardHexPoints 内部按 stage-1 计已通过层数
    const res = awardHexPoints({
      stage: this.stage,
      won: victory,
      grade: this.stageClearGrade || 'C',
    });
    this.hexPointsResult = res;
    this.opts.onToast?.(`💠 深渊积分 +${res.points}（累计 ${res.total}）`);
  }

  #resultData(victory) {
    this.#awardHexPointsOnce(victory);
    return {
      victory,
      stages: this.stageResults,
      stage: this.stage,
      // 本层用时：团灭小结也要显示“坚持了多久”
      elapsed: this.stageElapsed,
      hexPoints: this.hexPointsResult?.points || 0,
      hexPointsTotal: this.hexPointsResult?.total || 0,
      // 海克斯按「层」计数（无尽续层），UI 用它决定显示“关 / 层”
      layer: this.variant === 'hex',
      totalTime: this.stageResults.reduce((s, r) => s + r.elapsed, 0),
      damage: [...this.damageByPlayer.entries()].map(([id, dmg]) => ({
        id, name: this.order.find((e) => e.id === id)?.name || id, dmg,
        me: id === this.myId,
      })),
      taken: [...this.players.values()].map((p) => ({
        id: p.id,
        name: this.order.find((e) => e.id === p.id)?.name || p.id,
        taken: Math.round(p.taken || 0),
        me: p.id === this.myId,
      })),
      takenBy: this.#takenTotals(),
      // 海克斯本局回顾：核心 / 拿到的卡牌 / 每关构成（结算面板用）
      hex: this.#hexReview(),
    };
  }

  /** 海克斯本局回顾数据：只做展示，不参与结算数值 */
  #hexReview() {
    if (this.variant !== 'hex' || !this.hexPlan) return null;
    const find = (pool, id) => pool.find((x) => x.id === id);
    return {
      seed: this.hexPlan.seed,
      boatId: this.order?.find((e) => e.id === this.myId)?.boatId || null,
      core: this.hexCore
        ? { id: this.hexCore.id, name: this.hexCore.name, icon: this.hexCore.icon }
        : null,
      cards: this.hexCardsPicked
        .map((id) => find(HEX_CARDS, id))
        .filter(Boolean)
        .map((c) => ({ id: c.id, name: c.name, icon: c.icon, rarity: c.rarity })),
      mutations: [...this.hexMutations.entries()].map(([id, stacks]) => {
        const m = getHexMutation(id);
        return m ? { id, name: m.name, icon: m.icon, category: m.category, stacks } : null;
      }).filter(Boolean),
      // P4 深渊遗物（按进入过的层累积）
      relics: this.hexRelics.map((r) => ({ id: r.id, name: r.name, icon: r.icon, desc: r.desc })),
      // 只回顾实际打过的层：无尽计划会预先延长，没打到的不该出现在结算里
      stages: this.hexPlan.stages.slice(0, Math.max(1, this.stage)).map((s, i) => ({
        stage: i + 1,
        bossName: (() => {
          const v = getHexVariant(s.bossId, s.variant);
          return v?.name || BOSSES[s.bossId]?.name || '';
        })(),
        variant: (() => {
          const v = getHexVariant(s.bossId, s.variant);
          return v ? { name: v.name, icon: v.icon } : null;
        })(),
        arena: (() => {
          const a = find(HEX_ARENAS, s.arena);
          return a ? { name: a.name, icon: a.icon } : null;
        })(),
        relic: (() => {
          const r = find(HEX_RELICS, s.relic);
          return r ? { name: r.name, icon: r.icon } : null;
        })(),
        rules: (s.rules || [])
          .map((id) => find(HEX_RULES, id))
          .filter(Boolean)
          .map((r) => ({ name: r.name, icon: r.icon, negative: !!r.negative })),
        hazards: (s.hazards || [])
          .map((h) => find(HEX_HAZARDS, h.id))
          .filter(Boolean)
          .map((h) => ({ name: h.name, icon: h.icon })),
        prefix: s.prefix
          ? (() => {
            const p = find(HEX_PREFIXES, s.prefix);
            return p ? { name: p.name, icon: p.icon, desc: p.desc } : null;
          })()
          : null,
      })),
    };
  }

  // ---------- 相机 ----------
  // 过场：4 段运镜。战斗阶段交回 CameraRig 的追尾机位，
  // 只把注视点锁在 BOSS 身上（不是绕 BOSS 转的俯视轨道镜头）。
  updateCamera(camera, dt) {
    this.camera = camera;
    if (!this.boss || this.phase !== 'intro') return false;
    // 按放慢后的时间轴取段，并对每段做 smoothstep，镜头不会在关键帧上突然加速
    const t = this.introT / BOSS_INTRO_TIME_SCALE;
    const boss = this.boss;
    const bx = boss?.pos.x || 0;
    const bz = boss?.pos.z || 0;
    const lerp = (a, b, k) => a + (b - a) * Math.max(0, Math.min(1, k));
    const ease = (k) => { const x = Math.max(0, Math.min(1, k)); return x * x * (3 - 2 * x); };
    let px, py, pz, tx, ty, tz;
    if (t < 1.2) {
      const k = ease(t / 1.2);
      px = 0; py = lerp(78, 54, k); pz = lerp(150, 120, k);
      tx = 0; ty = 2; tz = 0;
    } else if (t < 3.0) {
      const k = ease((t - 1.2) / 1.8);
      px = lerp(0, 14, k); py = lerp(54, 20, k); pz = lerp(120, 56, k);
      tx = bx; ty = 4; tz = bz;
    } else if (t < 4.6) {
      const k = ease((t - 3.0) / 1.6);
      px = lerp(14, bx + 22, k); py = lerp(20, 13, k); pz = lerp(56, bz + 34, k);
      tx = bx; ty = 5; tz = bz;
    } else {
      const k = ease((t - 4.6) / 1.0);
      px = lerp(bx + 22, bx + 26, k); py = lerp(13, 15, k); pz = lerp(bz + 34, bz + 40, k);
      tx = bx; ty = 5; tz = bz;
    }
    camera.position.set(px, py, pz);
    camera.lookAt(tx, ty, tz);
    return true;
  }

  /** 战斗阶段的镜头注视点：BOSS 胸口高度 */
  getLockTarget() {
    // 传送门阶段要玩家自己把船开进门里，镜头必须回到正常追尾，
    // 不能再锁在 BOSS 尸体上（否则整段路都是背对门开车）
    if (!this.boss || this.phase === 'portal') return null;
    return {
      x: this.boss.pos.x,
      y: Math.max(3.2, (this.boss.def?.height || 7) * 0.42),
      z: this.boss.pos.z,
    };
  }

  /** 命中震屏：由 Game 在追尾相机摆好之后叠加 */
  applyCameraShake(camera, dt) {
    if (this.shake <= 0.001) return;
    // 震动幅度乘设置里的强度（0 = 完全不抖）。缩放放在消费点而不是发起处：
    // 发起处有十几处调用，还夹着直接写 this.shake 的地方，漏一个就"关了还在抖"。
    const s = this.shake * (this.shakeScale ?? 1);
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s * 0.5;
    camera.position.z += (Math.random() - 0.5) * s;
    this.shake = Math.max(0, this.shake - dt * 14);
  }

  dispose() {
    this.#clearFootFx();
    for (const sh of this.heroShields.values()) sh.dispose();
    this.heroShields.clear();
    clearTimeout(this._stageResultTimer);
    clearTimeout(this._stageResultHideTimer);
    clearTimeout(this._hexOfferTimer);
    this.#clearBoss();
    this.deathBurst?.dispose();
    this.deathBurst = null;
    this.#clearMinions();
    this.#clearProjectiles();
    this.#clearBursts();
    this.#clearArcs();
    this.#clearTraps();
    this.#removeSafeRingMesh();
    this.#closePortal();
    this.#clearCoreWave();
    this.#clearGridThunder();
    this.#clearLaserSweep();
    this.#clearFlameSweep();
    this.lavaWaves.length = 0;
    this.#clearGateVisuals();
    this.gateQueue.length = 0;
    this.weapons?.clear();
    this.#clearAiWeapons();
    for (const p of this.players.values()) this.#clearRescueMarker(p);
    this.skillFx?.clear();
    this.dmgFx?.destroy();
    this.dmgFx = null;
    this.boxField?.dispose();
    this.boxField = null;
    this.itemBoxes.length = 0;
    if (this.input) {
      this.input.onItem = null;
      this.input.bossItemMode = false;
      // 下车战斗状态直接退出（回大厅/结算）时必须归还 1-6 键，
      // 否则下一局船内 Q/E/1 全部失效。
      this.input.skillMode = false;
    }
  }

  #clearMinions() {
    for (const m of this.minions) {
      m.mixer?.stopAllAction();
      this.scene.remove(m.mesh);
      this.#disposeMinionMesh(m.mesh);
      this.#disposeMinionBar(m);
    }
    this.minions = [];
    this.pendingMinionHits?.clear();
    this.minionHitTimer = 0;
  }

  // ---------- BOSS 核心机制（前三关各一个） ----------
  // 房主起手并广播随机落点，各端只结算自己（与熔岩柱落区同一套口径）。
  // 赛艇阶段真实掉血；英雄阶段角色战不下血，改成移速 / 技能冷却压制。

  #clearMechanic(notify = false) {
    const m = this.mech;
    if (!m) return;
    for (const mesh of m.visuals || []) {
      this.scene.remove(mesh);
      mesh.geometry?.dispose?.();
      mesh.material?.dispose?.();
    }
    for (const p of this.players.values()) {
      p.footSpeedMul = 1;
      p.mechBurnT = 0;
      p.silenceT = 0;
    }
    this.mechFlash = 0;
    this.mechPulse = 0;
    this.mech = null;
    if (notify && this.isHost) this.net?.send({ t: 'bossMech', act: 'end' });
  }

  /** 房主起手：随机落点只在这里生成，随广播下发，各端结果一致 */
  #startMechanic(cfg) {
    const zones = [];
    if (this.trial) {
      for (const zone of this.trial.cooling) {
        const reduced = this.trial.failedSides.includes(Math.sign(zone.x));
        zones.push({ ...zone, r: reduced ? 3.7 : zone.r });
      }
      this.trial.failedSides = [];
    } else if (cfg.id === 'heatWave' || cfg.id === 'solarScorch') {
      const n = cfg.safeCount || 3;
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n + Math.random() * 0.45;
        const r = 10 + Math.random() * 12;
        zones.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, r: cfg.safeR || 5.4 });
      }
    } else if (this.storm && this.storm.phase === 3) {
      for (const [x,z] of RODS) zones.push({ x, z, r: 9 });
    } else if (cfg.id === 'thunderField') {
      const n = cfg.pillarCount || 4;
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n + Math.random() * 0.5;
        const r = 9 + Math.random() * 15;
        zones.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, r: cfg.pillarR || 5.2 });
      }
    }
    this.#beginMechanic(cfg, zones);
    this.net?.send({
      t: 'bossMech', act: 'start', id: cfg.id, zones,
      warn: cfg.warn, dur: cfg.duration,
    });
  }

  #beginMechanic(cfg, zones = []) {
    const visuals = [];
    const addRing = (x, z, inner, outer, color, opacity) => {
      const mesh = runeBand(
        bandGeometry(inner, outer, 56),
        new THREE.MeshBasicMaterial({
          color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.08, z);
      mesh.userData.baseOpacity = opacity;
      this.scene.add(mesh);
      visuals.push(mesh);
    };
    if (cfg.id === 'lavaTide') {
      const dim = cfg.dim || 32;
      addRing(0, 0, dim, dim + 18, 0xff4a12, 0.2);
    } else if (!this.trial) {
      for (const z of zones) {
        const color = this.storm ? 0xff6826 : cfg.id === 'heatWave' ? 0x9fe8ff
          : (cfg.id === 'solarScorch' ? 0xffd66b : 0x9fd0ff);
        addRing(z.x, z.z, z.r * 0.7, z.r, color, 0.3);
        if (this.storm) addRing(z.x, z.z, z.r * 0.96, z.r, color, 0.95);
      }
    }
    this.mech = {
      id: cfg.id, name: cfg.name, icon: cfg.icon, cfg,
      t: 0, warn: cfg.warn ?? 3, dur: cfg.duration ?? 6,
      zones, visuals, active: false, tickT: 0.2, lastPos: new Map(),
    };
  }

  #updateMechanic(dt) {
    const cfg = this.bossDef?.mechanic;
    if (!cfg || !this.boss || this.boss.dead) {
      if (this.mech) this.#clearMechanic(false);
      return;
    }
    if (this.isHost && !this.mech) {
      if (this.realm && (this.realm.active || this.realm.pending(this.boss) || this.teamUltCast
        || this.teamUltPending || this.boss.staggerTimer>0)) return;
      if (this.storm && (this.storm.sealed || this.storm.phase === 4 || this.boss.staggerTimer > 0
        || this.teamUltCast || this.teamUltPending)) return;
      if (this.trial && (this.trial.phase === 4 || this.trial.result === 'active' || this.weakT > 0
        || this.teamUltPending || this.teamUltCast || this.boss.staggerTimer > 0)) return;
      this.mechTimer -= dt;
      if (this.realm && (this.boss.airborne || this.boss.state==='telegraph')) return;
      if (this.storm && this.boss.state === 'telegraph') return;
      if (this.trial && (this.boss.airborne || this.boss.state === 'telegraph')) return;
      if (this.mechTimer <= 0) this.#startMechanic(cfg);
    }
    const m = this.mech;
    if (!m) return;
    m.t += dt;
    const active = m.t >= m.warn;
    if (active && !m.active) this.#beginMechActive(m);
    m.active = active;
    // 圆环明暗：预警期慢闪，生效期呼吸
    for (const mesh of m.visuals) {
      const base = mesh.userData.baseOpacity ?? 0.2;
      mesh.material.opacity = active
        ? base * (1.1 + Math.sin(m.t * 5) * 0.12)
        : base * 0.5 * (0.8 + Math.sin(m.t * 6) * 0.2);
    }
    const me = this.players.get(this.myId);
    if (me?.alive) {
      me.footSpeedMul = 1;
      if (active) this.#applyMechField(m, me, dt);
    }
    // 第六关「圣阳灼世」：生效期整屏泛白（走 UI 的 #flash-overlay），
    // 只在本地相机画，不影响客机；倍率压得很低，只做“刺眼”不挡航道。
    this.mechFlash = (active && m.id === 'solarScorch')
      ? 0.22 + Math.sin(m.t * 7) * 0.1
      : 0;
    if (m.t >= m.warn + m.dur) {
      this.#clearMechanic(true);
      if (this.isHost) {
        // 海克斯深层层数越高，机制间隔越短（第 5 层起每层 -4%，最多 -25%）
        let cycle = cfg.cycle || 20;
        if (this.variant === 'hex' && this.stage >= 5) {
          cycle *= Math.max(0.75, 1 - (this.stage - 4) * 0.04);
        }
        this.mechTimer = cycle;
      }
    }
  }

  /** 生效瞬间：每个机制一层“起手爆发”，全部走已有 / 新注册的 Effekseer */
  #beginMechActive(m) {
    const cfg = m.cfg;
    const bx = this.boss?.pos.x ?? 0;
    const bz = this.boss?.pos.z ?? 0;
    // 机制起手的专属骨骼演出（Blender 新做：tideRise / heatRise / fieldCast /
    // bd_blood_rise / ab_mech_fall / sr_sun_rise）
    if (cfg.anim) this.boss?.playOnce?.(cfg.anim, 1.8);
    if (m.id === 'lavaTide') {
      this.fx.play('fxShockwave', bx, 0.6, bz, 2.6);
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI * 2 * i) / 6;
        this.fx.play('fxMeteo1', Math.cos(a) * (cfg.dim || 32), 0.8,
          Math.sin(a) * (cfg.dim || 32), 1.6);
      }
      this.opts.onToast?.('🌋 熔岩潮汐！外圈化为熔岩，向 BOSS 靠近');
    } else if (m.id === 'heatWave') {
      this.fx.play('fxSalamander', bx, 1.4, bz, 3.0);
      for (const z of m.zones) this.fx.play('fxSnowstorm', z.x, 0.4, z.z, 1.4);
      if (!this.trial) this.opts.onToast?.('🔥 焚海热浪！站进冷却柱内躲避灼烧');
    } else if (m.id === 'thunderField') {
      this.fx.play('fxTornade', bx, 1.2, bz, 2.2);
      for (const z of m.zones) this.fx.play('fxThunder3', z.x, 1.2, z.z, 1.6);
      if (!this.storm) this.opts.onToast?.('⚡ 雷狱磁场！远离雷柱，否则会「感电」');
    } else if (m.id === 'bloodWhisper') {
      // 血雾从血魔脚下翻出：暗红染色的治疗光环 + 一记血色爆点
      this.fx.play('fxCureAura2', bx, 1.2, bz, 3.2, 0x7a0f26);
      this.fx.play('fxBlow1', bx, 0.9, bz, 2.2, 0x8a1030);
      this.opts.onToast?.('🩸 血月低语！血雾漫场，停下来的船会被吞噬——保持移动');
    } else if (m.id === 'fallenSilence') {
      this.fx.play('fxHoly2', bx, 1.4, bz, 2.8);
      this.fx.play('fxMagic1Holy', bx, 0.6, bz, 2.4);
      this.opts.onToast?.('🔇 堕翼禁言！英雄技能被封印，靠普通攻击撑过这段');
    } else if (m.id === 'solarScorch') {
      this.fx.play('fxLight1', bx, 1.6, bz, 3.0);
      for (const z of m.zones) this.fx.play('fxGohlemShield', z.x, 0.4, z.z, 1.6, 0xffd66b);
      this.opts.onToast?.('☀ 圣阳灼世！站进金色阴影柱躲避灼烧');
    }
  }

  /** 生效期逐帧判定：伤害只在本机结算，英雄阶段只压移速 / 挂状态 */
  #applyMechField(m, me, dt) {
    const cfg = m.cfg;
    const px = me.onFoot ? me.footPos.x : me.boat.pos.x;
    const pz = me.onFoot ? me.footPos.z : me.boat.pos.z;
    // 海克斯前 4 层机制伤害同步享受早期的难度缓冲，避免和随机危险物叠加过猛
    const dmgScale = this.variant === 'hex' ? hexEarlyScale(this.stage) : 1;
    if (m.id === 'lavaTide') {
      const dim = cfg.dim || 32;
      if (Math.hypot(px, pz) <= dim) return;
      me.mechBurnT = Math.max(me.mechBurnT || 0, 1.3);
      if (me.onFoot) {
        me.footSpeedMul = cfg.heroSlow || 0.78;
        return;
      }
      m.tickT -= dt;
      if (m.tickT > 0) return;
      m.tickT += 1;
      this.#damagePlayer(this.myId, (cfg.dmg || 7) * dmgScale, {
        source: '🌋 熔岩潮汐', quiet: true, hitKind: 'burn', mech: true,
      });
    } else if (m.id === 'heatWave') {
      const inside = m.zones.some((z) => Math.hypot(px - z.x, pz - z.z) < z.r - 0.4);
      if (inside) return;
      me.mechBurnT = Math.max(me.mechBurnT || 0, 1.3);
      if (me.onFoot) {
        me.footSpeedMul = cfg.heroSlow || 0.82;
        return;
      }
      m.tickT -= dt;
      if (m.tickT > 0) return;
      m.tickT += 1;
      this.#damagePlayer(this.myId, (cfg.dmg || 8) * dmgScale, {
        source: '🔥 焚海热浪', quiet: true, hitKind: 'burn', mech: true,
      });
    } else if (m.id === 'thunderField') {
      const near = m.zones.find((z) => Math.hypot(px - z.x, pz - z.z) < z.r);
      if (!near) return;
      m.tickT -= dt;
      if (m.tickT > 0) return;
      m.tickT += 1;
      // 英雄阶段 #damagePlayer 只做受击演出、不扣血；「感电」照常挂上。
      // quiet：雷柱每秒都会跳，不能每跳都触发 2 秒失控，否则站进去就再也开不出来。
      this.#damagePlayer(this.myId, (cfg.dmg || 9) * dmgScale, {
        awayFrom: { x: near.x, z: near.z },
        source: '⚡ 雷狱磁场', hitKind: 'shock', quiet: true, mech: true,
      });
      me.shockT = Math.max(me.shockT || 0, cfg.shock || 3.5);
    } else if (m.id === 'bloodWhisper') {
      // 每秒检查一次「这一秒是否移动过」：静止会被血雾吞噬。
      // 英雄阶段换成移速压制 + 灼热状态，不扣血（下车角色战既有设计）。
      if (me.onFoot) {
        me.footSpeedMul = cfg.heroSlow || 0.8;
        me.mechBurnT = Math.max(me.mechBurnT || 0, 1.3);
      }
      m.tickT -= dt;
      if (m.tickT > 0) return;
      m.tickT += 1;
      const last = m.lastPos.get(me.id);
      m.lastPos.set(me.id, { x: px, z: pz });
      if (!last) return;
      const moved = Math.hypot(px - last.x, pz - last.z);
      if (moved >= (cfg.moveDist || 5)) return;
      if (me.onFoot) return;
      this.#damagePlayer(this.myId, (cfg.dmg || 6) * dmgScale, {
        source: '🩸 血月低语', quiet: true, hitKind: 'burn', mech: true,
      });
    } else if (m.id === 'fallenSilence') {
      // 禁言每帧续一次：生效期内英雄 1-6 / K / 0 全部不可用
      me.silenceT = Math.max(me.silenceT || 0, cfg.silence || 5.5);
      if (me.onFoot) {
        me.footSpeedMul = cfg.heroSlow || 0.85;
        me.mechBurnT = Math.max(me.mechBurnT || 0, 1.3);
        return;
      }
      m.tickT -= dt;
      if (m.tickT > 0) return;
      m.tickT += 1;
      this.#damagePlayer(this.myId, (cfg.dmg || 5) * dmgScale, {
        source: '🔇 堕翼禁言', quiet: true, hitKind: 'shock', mech: true,
      });
    } else if (m.id === 'solarScorch') {
      const inside = m.zones.some((z) => Math.hypot(px - z.x, pz - z.z) < z.r - 0.4);
      if (inside) return;
      me.mechBurnT = Math.max(me.mechBurnT || 0, 1.3);
      if (me.onFoot) {
        me.footSpeedMul = cfg.heroSlow || 0.78;
        return;
      }
      m.tickT -= dt;
      if (m.tickT > 0) return;
      m.tickT += 1;
      this.#damagePlayer(this.myId, (cfg.dmg || 8) * dmgScale, {
        source: '☀ 圣阳灼世', quiet: true, hitKind: 'burn', mech: true,
      });
    }
  }

  // ---------- 场地落区：熔岩柱 / 落石 / 毒雾 / 尖刺 ----------
  // 第三批把「预警圈 → 落区生效」这套熔岩柱逻辑扩成通用危险物：
  // kind 只影响外观、时长与伤害；联机仍只同步落点，各端只结算自己。
  #updateLavaZones(dt) {
    // 场上已有落区（例如「陨石齐落」事件）时也要继续更新，哪怕本关没有常驻危险物
    if (!this.lavaHazard && !this.hexHazardKinds?.length && !this.lavaZones.length) return;
    if (this.isHost && (this.lavaHazard || this.hexHazardKinds?.length)) {
      this.hexForceLava = Math.max(0, this.hexForceLava - dt);
      this.lavaTimer -= dt;
      if (this.lavaTimer <= 0) {
        this.lavaTimer = 4.0 + Math.random() * 1.8;
        const kind = this.#pickHazardKind();
        const zones = this.#rollHazardZones(kind);
        for (const z of zones) this.#addHazardZone(z.x, z.z, kind);
        this.net?.send({ t: 'bossLava', kind, zones });
      }
    }
    for (let i = this.lavaZones.length - 1; i >= 0; i--) {
      const zone = this.lavaZones[i];
      const cfg = HAZARD_ZONE[zone.kind] || HAZARD_ZONE.lava;
      zone.t += dt;
      // 联动「盲陨」：陨石落点预警提前 1.5 秒
      const warn = cfg.warn + (zone.kind === 'meteor' ? (this.hexMods.meteorWarnAdd || 0) : 0);
      if (zone.t < warn) {
        // 预警：红圈由暗转亮地闪，给玩家反应时间（和其他技能落点预警同一套红环）
        const k = zone.t / warn;
        zone.ring.material.opacity = 0.6 + k * 0.4;
        zone.ring.rotation.z = k * 0.65;
        if (zone.column) zone.column.visible = false;
        continue;
      }
      const k = zone.t - warn;
      if (k > cfg.life + 0.35) {
        this.#removeLavaZone(zone, i);
        continue;
      }
      const p = Math.min(1, k / cfg.life);
      zone.ring.material.opacity = zone.kind === 'poison'
        ? 0.24 + Math.sin(k * 4) * 0.05
        : 0.85 * (1 - p);
      // 熔岩柱沿用原来的实体表现；落石/毒雾/尖刺一律交给 Effekseer，
      // 不再手搓圆柱/圆锥（那正是玩家看到的"绿色圆盘"和"灰色三角锥"）
      if (zone.column) {
        zone.column.visible = true;
        zone.column.scale.set(1, 0.4 + p * 1.6, 1);
        zone.column.position.y = 2 + p * 3;
        zone.column.material.opacity = 0.9 * (1 - p * 0.55);
      }
      if (cfg.dot) {
        // 毒雾：在存续时间里反复结算（只扣本机角色）
        zone.tick = (zone.tick ?? 0.35) - dt;
        if (zone.tick <= 0) {
          zone.tick += cfg.dot;
          const me = this.localBoat;
          if (me && Math.hypot(me.pos.x - zone.x, me.pos.z - zone.z) < cfg.r + 1.2) {
            this.#damagePlayer(this.myId, cfg.dmg, { source: cfg.source });
            // 联动「瘟疫」：毒雾同时腐蚀 BOSS（每跳 1% 最大血）
            if (zone.kind === 'poison' && this.hexMods.poisonBossDot > 0
              && this.boss && !this.boss.dead) {
              this.#dealBossDamage(this.boss.maxHp * this.hexMods.poisonBossDot,
                { pos: { x: zone.x, z: zone.z } });
            }
          }
        }
      } else if (!zone.hit && k >= (cfg.hitDelay || 0)) {
        zone.hit = true;
        const me = this.localBoat;
        const d = Math.hypot(me.pos.x - zone.x, me.pos.z - zone.z);
        if (d < cfg.r + 1.4) {
          this.#damagePlayer(this.myId, cfg.dmg, {
            awayFrom: { x: zone.x, z: zone.z },
            source: cfg.source,
          });
          // 联动「礁场悬赏」：高危词缀命中后给 1 秒无敌作为补偿
          if (this.hexMods.hazardPostInvuln > 0) {
            const meP = this.players.get(this.myId);
            if (meP) meP.invuln = Math.max(meP.invuln || 0, this.hexMods.hazardPostInvuln);
          }
          this.#shakeCamera(0.6);
        }
      }
      if (!zone.fxPlayed && k >= (cfg.hitDelay || 0)) {
        zone.fxPlayed = true;
        if (zone.kind === 'lava') {
          this.skillFx.ringBurst('fire', { x: zone.x, z: zone.z, radius: cfg.r + 3, count: 46 });
          this.fx.play('fxMeteor', zone.x, 1.2, zone.z, 1.2);
        } else if (zone.kind === 'rockfall') {
          // 落石：陨石竖柱 + 入水水花，两层都是 Effekseer
          this.fx.play('fxMeteor', zone.x, 1.2, zone.z, 1.6);
          this.fx.play('fxWaterImpact', zone.x, 0.4, zone.z, 1.5);
        } else if (zone.kind === 'spike') {
          // 尖刺：用破水水花代替手搓的灰色圆锥
          this.fx.play('fxWaterImpact', zone.x, 0.3, zone.z, 2.0);
          this.fx.play('fxUpdraft', zone.x, 0.2, zone.z, 0.7);
        } else if (zone.kind === 'meteor') {
          // 陨石雨：更大一号的 Effekseer 陨石 + 入水水花
          this.fx.play('fxMeteor', zone.x, 1.6, zone.z, 2.2);
          this.fx.play('fxWaterImpact', zone.x, 0.4, zone.z, 1.8);
        } else if (zone.kind === 'poison') {
          // 毒雾：用膨胀冰雾表现"雾团"，替代半透明绿色圆柱
          this.fx.play('fxIceMist', zone.x, 1.2, zone.z, 1.8);
          this.fx.play('fxCosmicMist', zone.x, 1.6, zone.z, 0.9);
        }
      }
      // 毒雾的雾团会散，隔一会儿补一团，让危险区一直看得见
      if (zone.kind === 'poison' && k < cfg.life) {
        zone.fxTimer = (zone.fxTimer ?? 0) - dt;
        if (zone.fxTimer <= 0) {
          zone.fxTimer += 1.15;
          this.fx.play('fxIceMist', zone.x, 1.1, zone.z, 1.5);
        }
      }
    }
  }

  /** 本关可能出现的落区种类：熔岩 + 海克斯抽到的落石/毒雾/尖刺 */
  #pickHazardKind() {
    if (this.hexForceLava > 0) return 'lava';
    const pool = [];
    if (this.lavaHazard) pool.push('lava');
    for (const kind of this.hexHazardKinds || []) pool.push(kind);
    return pool[Math.floor(Math.random() * pool.length)] || 'lava';
  }

  /** 每波落区的数量与散布半径按种类区分 */
  #rollHazardZones(kind) {
    // 陨石雨「少而重」：固定 2 个落点；其余沿用原来的数量分布
    const count = kind === 'meteor'
      ? 2
      : kind === 'poison'
        ? 1 + Math.floor(Math.random() * 2)
        : kind === 'spike'
          ? 3 + Math.floor(Math.random() * 2)
          : 2 + Math.floor(Math.random() * 2);
    const zones = [];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = kind === 'poison' ? 10 + Math.random() * 14 : 14 + Math.random() * 18;
      zones.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
    }
    return zones;
  }

  #addHazardZone(x, z, kind = 'lava') {
    const cfg = HAZARD_ZONE[kind] || HAZARD_ZONE.lava;
    const r = cfg.r;
    const ring = decal(r, 'omen', cfg.ring, 0.7);
    ring.position.set(x, 0.09, z);
    this.scene.add(ring);
    // 只有熔岩柱保留实体柱体；新增危险物完全交给 Effekseer
    let column = null;
    if (kind === 'lava') {
      column = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.34, r * 0.7, 8, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xff8a2a, transparent: true, opacity: 0.85,
          depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        }),
      );
      column.position.set(x, 2, z);
      column.visible = false;
      this.scene.add(column);
    }
    this.lavaZones.push({
      kind, x, z, r, t: 0, hit: false, tick: 0.35, fxPlayed: false, fxTimer: 0, ring, column,
    });
  }

  #removeLavaZone(zone, index) {
    if (index >= 0) this.lavaZones.splice(index, 1);
    this.scene.remove(zone.ring);
    zone.ring.geometry.dispose();
    zone.ring.material.dispose();
    if (zone.column) {
      this.scene.remove(zone.column);
      zone.column.geometry.dispose();
      zone.column.material.dispose();
    }
  }

  #clearLavaZones() {
    for (const zone of this.lavaZones) {
      this.scene.remove(zone.ring);
      zone.ring.geometry.dispose();
      zone.ring.material.dispose();
      if (zone.column) {
        this.scene.remove(zone.column);
        zone.column.geometry.dispose();
        zone.column.material.dispose();
      }
    }
    this.lavaZones = [];
  }

  // ================= 海克斯：本局计划 / 核心 / 卡牌 / 随机事件 =================

  /** 本关是否抽到了某个危险物 */
  #hexHas(id) {
    return !!this.hexEntry?.hazards?.some((h) => h.id === id);
  }

  /** 结算本关的数值修正：核心 + 关卡规则 + 天气 + 前缀 + 变体 + 场地 + 遗物；同时重置本关事件 */
  #prepareHexStage() {
    if (this.variant !== 'hex' || !this.hexEntry) {
      this.hexMods = mergeMods([], []);
      this.hexWeatherFx = null;
      this.hexPrefix = null;
      this.hexArena = null;
      this.hexVariant = null;
      this.hexRelics = [];
      this.timeAnchors = 0;
      this.timeAnchorTier = 0;
      this.hexRerollUsed = false;
      this.hexNoGoldStreak = 0;
      this.prefixInvulnT = 0;
      this.prefixInvulnCd = 0;
      this.hexEvents = [];
      return;
    }
    // 换关时如果还挂着上一关的选卡浮层，先自动选第一张并关掉，避免卡住 UI
    if (this.hexCardOffer) this.#pickHexCard(this.hexCardOffer.cards[0]);
    this.opts.onHexCards?.(null);
    // 天气玩法效果：数值并进本关倍率，偏航角按难度放大
    const wx = getHexWeatherEffect(this.hexEntry.weather);
    const spreadMul = HEX_AIM_SPREAD_DIFF[this.difficulty.id] || 1;
    this.hexWeatherFx = wx
      ? { ...wx, aimSpreadDeg: (wx.aimSpread || 0) * spreadMul }
      : null;
    // 精英前缀：只在前缀池里找，找不到就是不带头衔的普通 BOSS
    this.hexPrefix = HEX_PREFIXES.find((p) => p.id === this.hexEntry.prefix) || null;
    this.prefixInvulnT = 0;
    this.prefixInvulnCd = this.hexPrefix?.decayInvuln?.cd || 0;
    // P4 深渊变体 / 场地修饰（plan 里存 id，按同一份表查回定义）
    this.hexVariant = getHexVariant(this.hexEntry.bossId, this.hexEntry.variant);
    this.hexArena = HEX_ARENAS.find((a) => a.id === this.hexEntry.arena) || null;
    // 深渊遗物：按「已经进入过的层」累积，每 5 层 1 个，全程永久生效
    this.hexRelics = this.hexPlan.stages
      .slice(0, Math.max(1, this.stage))
      .map((s) => HEX_RELICS.find((r) => r.id === s.relic))
      .filter(Boolean);
    // 时间锚：每 10 层 +1（第 10/20/30… 层进入时获得），全队共享、跨层保留
    const anchorTier = Math.floor(this.stage / 10);
    if (anchorTier > this.timeAnchorTier) {
      const gain = anchorTier - this.timeAnchorTier;
      this.timeAnchorTier = anchorTier;
      this.timeAnchors += gain;
      this.opts.onToast?.(`⚓ 获得时间锚 ×${gain}：本局可免死 ${this.timeAnchors} 次`);
    }
    this.#rebuildHexMods();
    // 关前预告：一进关就把本关 BOSS / 词缀 / 联动亮出来，玩家有时间想打法
    if (this.variant === 'hex' && this.isHost) {
      const ruleNames = (this.hexEntry?.rules || [])
        .map((id) => HEX_RULES.find((r) => r.id === id)?.name).filter(Boolean).join(' / ');
      this.opts.onToast?.(`🌀 第 ${this.stage} 关：${this.bossDef.name}${ruleNames ? ' · ' + ruleNames : ''}${this.hexEntry?.quiet ? ' · 静水层' : ''}`);
      if (this.hexSynergies?.length) {
        this.opts.onToast?.(`✦ 联动触发：${this.hexSynergies.map((s) => `${s.icon}${s.name}`).join(' · ')}`);
      }
      if (this.hexBounty) {
        this.opts.onToast?.(`🎯 本关悬赏：${{ speed: '60 秒内击破', noHit: '全程不受伤', stagger: '打出 2 次破韧' }[this.hexBounty]}`);
      }
    }
    // 事件按「开打后第几秒」触发，进关时全部复位
    this.hexEvents = (this.hexEntry.events || []).map((e) => ({ ...e, done: false }));
    this.hexEventT = 0;
    this.hexBerserkT = 0;
    this.hexBerserkBase = null;
    this.hexCardOffer = null;
    this.hexCardTimer = 0;
    this.hexOfferStage = 0;
    this.hexCardRev = 0;
    this.hexPendingPick = null;
    // 换关时清掉上一关的延迟伤害，避免回响/灼烧打到新 BOSS 身上
    this.hexMutTimers.length = 0;
  }

  /** 汇总本层所有数值来源（核心 / 词缀 / 天气 / 前缀 / 变体 / 场地 / 遗物） */
  #rebuildHexMods() {
    // 跨体系联动：规则 / 前缀 / 天气 / 危险物 / 场地 / 核心 / 遗物撞在一起时额外加成。
    // 全部来自 buildRunPlan 的确定性数据，两端自然一致。
    this.hexSynergies = matchHexSynergies(
      this.hexEntry, this.hexCoreId, this.hexRelics.map((r) => r.id),
    );
    this.hexMods = combineMods(
      mergeMods(this.hexCoreId ? [this.hexCoreId] : [], HEX_CORES),
      mergeMods(this.hexEntry?.rules || [], HEX_RULES),
      this.hexWeatherFx?.mods || {},
      this.hexPrefix?.mods || {},
      this.hexVariant?.mods || {},
      this.hexArena?.mods || {},
      mergeMods(this.hexRelics.map((r) => r.id), HEX_RELICS),
      mergeMods(this.hexSynergies.map((s) => s.id), HEX_SYNERGIES),
    );
    // 静水层：每 3 层喘口气（主题关优先，不叠加）
    if (this.hexEntry?.quiet) this.hexMods.bossCdMul *= 1.2;
    // 叠乘总上限：玩家选了"允许叠乘"，但要有护栏，避免十条联动同时命中时数值滚雪球
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    this.hexMods.bossHpMul = clamp(this.hexMods.bossHpMul, 0.6, 2.2);
    this.hexMods.bossDmgMul = clamp(this.hexMods.bossDmgMul, 0.6, 2.0);
    this.hexMods.bossCdMul = clamp(this.hexMods.bossCdMul, 0.5, 1.8);
    this.hexMods.bossSpeedMul = clamp(this.hexMods.bossSpeedMul, 0.7, 1.5);
    this.hexMods.playerDmgMul = clamp(this.hexMods.playerDmgMul, 0.7, 2.2);
    this.hexMods.playerTakenMul = clamp(this.hexMods.playerTakenMul, 0.55, 1.8);
    this.hexMods.playerSpeedMul = clamp(this.hexMods.playerSpeedMul, 0.8, 1.4);
    this.hexCore = HEX_CORES.find((c) => c.id === this.hexCoreId) || null;
  }

  /** 玩家身上的卡牌加成（跨关累计，退出房间才清空） */
  #hexBuff(id) {
    let b = this.hexBuffs.get(id);
    if (!b) {
      b = {
        dmgMul: 1, takenMul: 1, revive: 0, starterItems: 0, cards: [],
        // 2026-11-22 机制卡运行时状态
        parryT: 0, itemEchoT: 0, comboStack: 0, comboT: 0,
        overloadStack: 0, overloadT: 0, lastStandUsed: false,
        staggerBonus: 0, staggerFallback: 0, bossHighHpBonus: 0, pierceFront: 0,
        itemEcho: 0, shockFeedback: 0, lastStand: 0, reflectHits: 0,
        mechTakenMul: 1, stageShield: 0, rageStack: 0, rageStackPct: 0, rageMax: 0,
        // 2026-12-07 下车角色双态卡：乘算位默认 1，加算位默认 0
        heroDmgMul: 1, heroCdMul: 1, heroFootCdMul: 1,
        footSpeedMul: 1, footJumpMul: 1, skillRangeMul: 1, dotDpsMul: 1,
        statusDurAdd: 0, bossLowHpBonus: 0, heroStaggerBonus: 0,
      };
      this.hexBuffs.set(id, b);
    }
    return b;
  }

  #hexDamageMul(id) {
    const b = this.hexBuffs.get(id);
    let mul = (this.hexMods.playerDmgMul || 1) * (b?.dmgMul || 1);
    // 破韧猎手：BOSS 跪地窗口额外伤害；未破韧时给一小段兜底，避免打不破韧的层白板
    if (b?.staggerBonus) {
      mul *= (this.boss?.staggerTimer > 0)
        ? 1 + b.staggerBonus
        : 1 + (b.staggerFallback || 0);
    }
    // 残血狂热（已改）：BOSS 血量高于 70% 时增伤
    if (b?.bossHighHpBonus && this.boss?.maxHp) {
      if (this.boss.hp / this.boss.maxHp > 0.7) mul *= 1 + b.bossHighHpBonus;
    }
    // 血怒（已改）：每受击一次叠 8% 伤害，最多 5 层
    if (b?.rageStackPct && b.rageStack > 0) {
      mul *= 1 + Math.min(b.rageMax || 5, b.rageStack) * b.rageStackPct;
    }
    // 潮汐·连击：连续命中叠层（每层 5%，上限 50%）
    if (this.hexMods.comboStackPct && b?.comboStack > 0) {
      mul *= 1 + Math.min(10, b.comboStack) * this.hexMods.comboStackPct;
    }
    // 爆破·过载：道具后叠层（每层 15%，上限 3 层）
    if (this.hexMods.overload && b?.overloadStack > 0) {
      mul *= 1 + Math.min(3, b.overloadStack) * 0.15;
    }
    return mul;
  }

  #hexTakenMul(id) {
    const b = this.hexBuffs.get(id);
    let mul = (this.hexMods.playerTakenMul || 1) * (b?.takenMul || 1);
    // 弹反装甲：受击后 1.5 秒内的二次伤害减半
    if (b?.parryT > 0) mul *= 0.5;
    return mul;
  }

  // ---------- P2 技能变异卡 ----------

  #mutStacks(id) {
    return this.hexMutations.get(id) || 0;
  }

  #mutTier(id) {
    return hexMutationTier(id, this.#mutStacks(id));
  }

  /** 本关是否发变异卡：第 2/4/6 关；精英/噩梦难度每关都发 */
  #mutationEligible() {
    if (this.variant !== 'hex') return false;
    const diff = this.difficulty?.id;
    if (diff === 'elite' || diff === 'nightmare') return true;
    return this.stage >= 2 && this.stage <= 6 && this.stage % 2 === 0;
  }

  /** 从没满层的变异卡里抽 1 张（房主/单人才调用；客机只收广播） */
  #rollMutationId(rng) {
    const pool = HEX_MUTATIONS.filter((m) => this.#mutStacks(m.id) < HEX_MUTATION_MAX_STACKS);
    if (!pool.length) return null;
    return pool[Math.floor(rng() * pool.length)].id;
  }

  /** 变异卡入账：全局共享层数（联机由房主选定、广播后各端各记一份） */
  #applyMutationPick(id) {
    const def = getHexMutation(id);
    if (!def) return 0;
    const n = Math.min(HEX_MUTATION_MAX_STACKS, this.#mutStacks(id) + 1);
    this.hexMutations.set(id, n);
    this.hexBuildCache = null;
    return n;
  }

  #queueMut(delay, fn) {
    this.hexMutTimers.push({ t: Math.max(0, delay), fn });
  }

  #updateMutTimers(dt) {
    if (!this.hexMutTimers.length) return;
    for (let i = this.hexMutTimers.length - 1; i >= 0; i--) {
      const q = this.hexMutTimers[i];
      q.t -= dt;
      if (q.t > 0) continue;
      this.hexMutTimers.splice(i, 1);
      try { q.fn(); } catch (err) { console.warn('[mutation] 延迟结算失败', err); }
    }
  }

  /** 变异卡命中特效：本机与远端共用同一套矢量/EFFK 演出 */
  #playMutFx(kind, x, y, z, scale = 1) {
    if (!this.fx || !Number.isFinite(x) || !Number.isFinite(z)) return;
    try {
      if (kind === 'split') {
        this.fx.play('fxCosmicMist', x, y, z, 0.7 * scale);
        this.skillFx?.sparks?.({ x, y, z, color: 0x7fc7ff, count: 12, up: 3, spread: 2.2 });
      } else if (kind === 'homing') {
        this.fx.play('fxCosmicMist', x, y, z, 0.65 * scale);
        this.skillFx?.sparks?.({ x, y, z, color: 0x9fe8ff, count: 10, up: 2, spread: 1.4 });
      } else if (kind === 'echo') {
        this.fx.play('fxMagicCircle', x, y, z, 0.8 * scale);
        this.fx.play('fxCosmicMist', x, y - 0.4, z, 0.6 * scale);
      } else if (kind === 'overload') {
        this.skillFx?.ringBurst?.('fire', { x, z, radius: 2.6 * scale, count: 28, up: 5 });
        this.fx.play('fxFireBurst', x, y, z, 0.85 * scale);
      } else if (kind === 'chain') {
        this.fx.play('fxLightningStrike', x, y + 1.2, z, 0.8 * scale);
        this.skillFx?.sparks?.({ x, y, z, color: 0xffe08a, count: 16, up: 3, spread: 2.6 });
      } else if (kind === 'ember') {
        this.fx.play('fxFireBurst', x, y - 0.7, z, 0.7 * scale);
        this.skillFx?.sparks?.({ x, y, z, color: 0xff8a33, count: 12, up: 4, spread: 1.8 });
      } else if (kind === 'leech') {
        this.skillFx?.sparks?.({ x, y, z, color: 0x6ff0b8, count: 14, up: 3, spread: 1.6 });
      }
    } catch (err) {
      console.warn('[mutation] FX 播放失败', kind, err);
    }
  }

  #broadcastMutFx(x, y, z, kind, { delay = 0, scale = 1 } = {}) {
    this.#broadcastHitFx({ x, y, z, mut: kind, mutDelay: delay, mutScale: scale });
  }

  /**
   * 技能命中后的变异结算。
   * 只由 #dealHeroDamage 调用；额外伤害直接走 #dealBossDamage，避免递归触发变异。
   */
  #mutOnHit(dealt, opts = {}) {
    if (this.variant !== 'hex' || opts.noMut || !(dealt > 0)) return;
    if (!this.boss || this.boss.dead) return;
    const owner = opts.owner || this.myId;
    const p = this.players.get(owner);
    // 多段技能同一帧连打时不重复炸：每 0.18 秒最多触发一次
    const now = this.stageElapsed || 0;
    if (p && (p.mutProcAt || 0) > now) return;
    if (p) p.mutProcAt = now + 0.18;

    const x = opts.pos?.x ?? this.boss.pos.x;
    const z = opts.pos?.z ?? this.boss.pos.z;
    const has = (id) => this.#mutStacks(id) > 0;
    if (!has('mutSplit') && !has('mutHoming') && !has('mutEcho') && !has('mutOverload')
      && !has('mutChain') && !has('mutEmber') && !has('mutLeech')) return;

    // 汲取：按实际造成的技能伤害转护盾
    const leech = this.#mutTier('mutLeech');
    if (leech > 0 && owner === this.myId && p?.alive) {
      this.#grantShield(p, dealt * leech);
      this.#playMutFx('leech', p.onFoot ? p.footPos.x : p.boat.pos.x, 1.4,
        p.onFoot ? p.footPos.z : p.boat.pos.z, 1);
    }

    const atBoss = () => ({ pos: { x: this.boss.pos.x, z: this.boss.pos.z }, owner });

    // 裂变弹：2 枚小弹，延迟命中
    const split = this.#mutTier('mutSplit');
    if (split > 0) {
      this.#broadcastMutFx(x, 1.8, z, 'split', { delay: 0.12 });
      for (let i = 0; i < 2; i++) {
        this.#queueMut(0.12 + i * 0.1, () => {
          if (!this.boss || this.boss.dead) return;
          this.#playMutFx('split', this.boss.pos.x, 1.8, this.boss.pos.z, 0.7);
          this.#dealBossDamage(dealt * split, atBoss());
        });
      }
    }
    // 追踪弹：1 枚锁定 BOSS 的追踪弹
    const homing = this.#mutTier('mutHoming');
    if (homing > 0) {
      this.#broadcastMutFx(x, 1.8, z, 'homing', { delay: 0.26 });
      this.#queueMut(0.26, () => {
        if (!this.boss || this.boss.dead) return;
        this.#playMutFx('homing', this.boss.pos.x, 1.8, this.boss.pos.z, 0.8);
        this.#dealBossDamage(dealt * homing, atBoss());
      });
    }
    // 回响弹：0.3 秒后原地再爆
    const echo = this.#mutTier('mutEcho');
    if (echo > 0) {
      this.#broadcastMutFx(x, 1.8, z, 'echo', { delay: 0.3 });
      this.#queueMut(0.3, () => {
        if (!this.boss || this.boss.dead) return;
        this.#playMutFx('echo', this.boss.pos.x, 1.8, this.boss.pos.z, 0.9);
        this.#dealBossDamage(dealt * echo, atBoss());
      });
    }
    // 过载核心：命中点半径爆炸（额外伤害 + 小怪溅射）
    const overload = this.#mutTier('mutOverload');
    if (overload > 0) {
      this.#playMutFx('overload', x, 1.8, z, 1);
      this.#broadcastMutFx(x, 1.8, z, 'overload', {});
      this.#dealBossDamage(dealt * overload, atBoss());
      if (this.isHost) {
        const radius = 1.5 + (this.#mutStacks('mutOverload') - 1) * 0.25;
        for (const m of this.minions) {
          if (m.alive && Math.hypot(m.pos.x - x, m.pos.z - z) <= radius + (m.def?.radius || 1)) {
            this.#damageMinion(m, dealt * overload);
          }
        }
      }
    }
    // 连锁闪雷：概率触发，电弧链到附近目标
    const chainChance = this.#mutTier('mutChain');
    if (chainChance > 0 && Math.random() < chainChance) {
      this.#playMutFx('chain', x, 1.8, z, 1);
      this.#broadcastMutFx(x, 1.8, z, 'chain', {});
      this.#dealBossDamage(dealt * 0.35, atBoss());
      if (this.isHost) {
        for (const m of this.minions) {
          if (m.alive && Math.hypot(m.pos.x - x, m.pos.z - z) <= 6) {
            this.#damageMinion(m, dealt * 0.35);
          }
        }
      }
    }
    // 余烬：3 秒灼烧，按 6 跳结算
    const burn = this.#mutTier('mutEmber');
    if (burn > 0) {
      this.#playMutFx('ember', x, 1.4, z, 1);
      this.#broadcastMutFx(x, 1.4, z, 'ember', {});
      for (let i = 1; i <= 6; i++) {
        this.#queueMut(i * 0.5, () => {
          if (!this.boss || this.boss.dead) return;
          this.#dealBossDamage((dealt * burn) / 6, atBoss());
        });
      }
    }
  }

  /**
   * 下车角色双态卡的倍率：全局核心走 hexMods，卡牌走每人的 hexBuff。
   * 乘算位默认 1、加算位默认 0，没抽到就是「等于没加成」。
   */
  #hexHeroMul(id = this.myId) {
    const b = this.hexBuffs.get(id);
    const m = this.hexMods;
    const p = this.players.get(id);
    // 「感电」：英雄技能冷却 +30%；机制减速直接压在英雄移速上
    const shockCd = (p?.shockT || 0) > 0 ? 1.3 : 1;
    // 疾奏：1~6 技能冷却按层数线性缩减
    const mutCd = 1 - this.#mutTier('mutTempo');
    return {
      dmg: (m.heroDmgMul || 1) * (b?.heroDmgMul || 1),
      cd: (m.heroCdMul || 1) * (b?.heroCdMul || 1) * shockCd * Math.max(0.45, mutCd),
      footCd: (m.heroFootCdMul || 1) * (b?.heroFootCdMul || 1),
      speed: (m.footSpeedMul || 1) * (b?.footSpeedMul || 1) * (p?.footSpeedMul || 1)
        * ((p?.perfectDodgeT || 0) > 0 ? 1 + PERFECT_DODGE_SPEED : 1),
      jump: (m.footJumpMul || 1) * (b?.footJumpMul || 1),
      range: (m.skillRangeMul || 1) * (b?.skillRangeMul || 1),
      dotDps: (m.dotDpsMul || 1) * (b?.dotDpsMul || 1),
      statusDur: (m.statusDurAdd || 0) + (b?.statusDurAdd || 0),
      lowHp: (m.bossLowHpBonus || 0) + (b?.bossLowHpBonus || 0),
      staggerBonus: (m.heroStaggerBonus || 0) + (b?.heroStaggerBonus || 0),
    };
  }

  /**
   * 完美闪避判定（只读本地 telegraph，不发联机消息）：
   * 按下闪避那一帧，BOSS 的预警还剩 ≤0.2s，且角色确实在「即将命中」的形状里 → 成功。
   * 扇形 / 通道 / 环带各按自己的判定形状算，站在背后或圆心这些真安全区不会白拿奖励。
   */
  #tryPerfectDodge(me) {
    const b = this.boss;
    const tg = b?.telegraph;
    if (!b || b.dead || !tg || !Number.isFinite(tg.timer)) return false;
    if (tg.timer > PERFECT_DODGE_WINDOW || tg.timer < -0.05) return false;
    const sk = tg.skill || {};
    const info = tg.info || {};
    const cx = info.x ?? b.pos.x;
    const cz = info.z ?? b.pos.z;
    const dx = me.footPos.x - cx;
    const dz = me.footPos.z - cz;
    const dist = Math.hypot(dx, dz);
    const heading = info.heading ?? b.heading;
    // 全屏大招：所有人都在判定里
    if (sk.kind === 'screen') return true;
    if (sk.kind === 'cone' || sk.kind === 'flamesweep') {
      const span = THREE.MathUtils.degToRad((sk.angle || 60) + (sk.sweepDeg || 0)) / 2;
      if (dist > (sk.range || 20) + 4) return false;
      const rel = Math.atan2(dx, dz) - heading;
      const ang = Math.abs(Math.atan2(Math.sin(rel), Math.cos(rel)));
      return ang <= span + 0.18;
    }
    if (sk.kind === 'path' || sk.kind === 'wave') {
      const len = sk.kind === 'wave' ? (sk.reach || 54) : 46;
      const halfW = (sk.width || 8) / 2 + 4;
      const fwd = dx * Math.sin(heading) + dz * Math.cos(heading);
      const lat = Math.abs(dx * Math.cos(heading) - dz * Math.sin(heading));
      return fwd >= -4 && fwd <= len + 2 && lat <= halfW;
    }
    // 环带：圆心是安全区，只有贴着环才算躲
    if (sk.kind === 'ring') return Math.abs(dist - (sk.radius || 20)) <= 7.4;
    const rad = sk.radius || sk.waveRadius || sk.secondRadius || sk.outerRadius || 10;
    return dist <= rad + 6;
  }

  /** 下车命中统一入口：先乘角色卡倍率，再走原有房主权威伤害链。 */
  #dealHeroDamage(dmg, opts = {}) {
    const owner = opts.owner || this.myId;
    const h = this.#hexHeroMul(owner);
    let out = dmg * h.dmg;
    if (h.lowHp > 0 && this.boss?.maxHp && this.boss.hp / this.boss.maxHp < 0.3) {
      out *= 1 + h.lowHp;
    }
    if (h.staggerBonus > 0 && this.boss?.staggerTimer > 0) out *= 1 + h.staggerBonus;
    const b = this.hexBuffs.get(owner);
    if (this.hexMods.comboStackPct && b?.comboStack > 0) {
      out *= 1 + Math.min(10, b.comboStack) * this.hexMods.comboStackPct;
    }
    // 双发：每第 3 次施放追加一次伤害（只吃一次，避免多段招每段都翻倍）
    const me = this.players.get(this.myId);
    if (owner === this.myId && (me?.mutTwinBonus || 0) > 0) {
      out *= 1 + me.mutTwinBonus;
      me.mutTwinBonus = 0;
    }
    // 完美闪避奖励：窗口内命中按 25% 概率暴击（×1.5），伤害数字同步走暴击样式
    let crit = !!opts.crit;
    const ownerP = this.players.get(owner);
    if (!crit && (ownerP?.perfectDodgeT || 0) > 0 && Math.random() < PERFECT_DODGE_CRIT) {
      out *= PERFECT_DODGE_CRIT_MUL;
      crit = true;
    }
    const dealt = this.#dealBossDamage(out, { ...opts, owner, crit, hero: true });
    // 连击是「命中后才叠」：和主炮命中同口径，2 秒不中就由 #updatePlayers 清零。
    if (this.hexMods.comboStackPct && b && dealt > 0) {
      b.comboStack = Math.min(10, (b.comboStack || 0) + 1);
      b.comboT = 2;
    }
    if (dealt > 0) {
      // 变异卡：命中后裂变 / 追踪 / 回响 / 过载 / 闪雷 / 余烬 / 汲取
      this.#mutOnHit(dealt, { owner, pos: opts.pos, noMut: opts.noMut });
      // 蓄能：命中时给其他技能返 CD
      const charge = this.#mutTier('mutCharge');
      if (charge > 0 && owner === this.myId && !opts.noMut) {
        const cur = me?.cast?.id;
        for (const s of this.heroSkills) {
          if (s.id !== cur && s.cdLeft > 0) s.cdLeft = Math.max(0, s.cdLeft - charge);
        }
      }
    }
    return dealt;
  }

  /** 每关开局把核心/规则/卡牌效果写进玩家：开局护盾、开局道具、清空血怒层数 */
  #applyHexStagePlayers() {
    if (this.variant !== 'hex') return;
    for (const p of this.players.values()) {
      const card = this.hexBuffs.get(p.id);
      // 复活只在选卡/选核心时发一次（#grantHexCardTo / #pickHexCore），
      // 这里不再每层累加，否则「+1 复活」会越滚越多。
      const shield = card?.stageShield || 0;
      if (shield > 0 && p.boat) {
        p.boat.shieldTimer = Math.max(p.boat.shieldTimer || 0, shield);
      }
      // 血怒层数每层重置，避免跨层白嫖满层增伤
      if (card) card.rageStack = 0;
    }
    // 开局道具只发给本地玩家（客机自己的道具栏由本机维护）
    const me = this.players.get(this.myId);
    if (me) {
      const card = this.hexBuffs.get(this.myId);
      const extra = (this.hexMods.starterItems || 0) + (card?.starterItems || 0);
      for (let i = 0; i < extra; i++) {
        const slot = this.myItems.findIndex((it) => !it);
        if (slot < 0) break;
        this.myItems[slot] = this.#pickItemId();
        // 联动「先遣补给」：第一件开局道具自带一次免伤
        if (i === 0 && this.hexMods.firstItemInvuln > 0) {
          me.invuln = Math.max(me.invuln || 0, 2);
        }
      }
    }
  }

  /**
   * 主动消耗一枚时间锚：立刻回 35% 血 + 短暂无敌，并触发「回溯」核心的 BOSS 血条回退。
   * 和被动免死共用同一份库存（每 10 层 +1），玩家自己决定什么时候用。
   */
  useTimeAnchor() {
    if (this.variant !== 'hex' || this.phase !== 'fight') return false;
    if (this.timeAnchors <= 0) {
      this.opts.onToast?.('⚓ 没有时间锚了（每 10 层获得 1 枚）');
      return false;
    }
    const me = this.players.get(this.myId);
    if (!me?.alive) return false;
    this.timeAnchors -= 1;
    const maxHp = me.maxHp || PLAYER_MAX_HP;
    me.hp = Math.min(maxHp, me.hp + Math.round(maxHp * 0.35));
    me.invuln = Math.max(me.invuln || 0, 1.2);
    this.fx.play('ring', me.boat.pos.x, 1.6, me.boat.pos.z, 2.2);
    if (this.hexMods.rewind && this.rewindSnap && this.boss && !this.boss.dead) {
      this.boss.hp = Math.max(this.boss.hp, this.rewindSnap.hp);
    }
    this.opts.onToast?.(`⚓ 主动回溯：回 35% 生命（剩 ${this.timeAnchors} 枚）`);
    return true;
  }

  // ---------- 海克斯：关卡规则 / 卡牌 ----------

  /** 开启核心三选一：客机只展示，按钮只对房主可点 */
  #offerHexCore() {
    if (this.variant !== 'hex' || !this.hexPlan || this.hexCorePicked) return;
    this.hexCoreOptions = this.hexPlan.coreOptions;
    this.hexCoreTimer = 20;
    this.opts.onHexCards?.({
      kind: 'core',
      cards: this.hexPlan.coreOptions,
      timeout: 20,
      allowPick: this.isHost,
      seed: this.hexPlan.seed,
    });
  }

  /** 房主确认本局核心：写入计划并立刻生效 */
  /**
   * 核心只在选定那一刻发一次：额外复活 / 回溯核心送的时间锚。
   * 以前复活写在 #applyHexStagePlayers 里，结果每层都 +1，越滚越多。
   */
  #grantHexCorePickups() {
    const rv = this.hexMods.revive || 0;
    if (rv > 0) {
      for (const p of this.players.values()) p.revives = (p.revives || 0) + rv;
    }
    if (this.hexMods.rewind) this.timeAnchors = (this.timeAnchors || 0) + 1;
  }

  #pickHexCore(id) {
    if (this.variant !== 'hex' || this.hexCorePicked || !this.isHost) return;
    const pick = this.hexCoreOptions?.includes(id) ? id : this.hexCoreOptions?.[0];
    if (!pick) return;
    this.hexCorePicked = true;
    this.hexCoreId = pick;
    this.hexCoreTimer = 0;
    this.#rebuildHexMods();
    this.#grantHexCorePickups();
    this.#applyHexStagePlayers();
    if (this.hexCore) this.opts.onToast?.(`${this.hexCore.icon} 本局核心：${this.hexCore.name}`);
    this.opts.onHexCards?.(null);
    // 核心是房主一人选：选完立刻把 bossState 推给客机（含 hexCore），
    // 客机才能在同一帧关掉核心选卡浮层、和房主一起进倒计时。
    // 以前只在 fight 阶段才发 bossState，客机会把整个倒计时压在选卡页上。
    this.syncTimer = 0;
    this.#sendSync(0.01);
  }

  /**
   * 通关三选一抽卡池：单人本地抽；组队由房主抽并通过 bossState 下发给客机
   * （2026-12-01 用户指定：组队改成房主统一选、全队共享一套 build）
   */
  /**
   * 按 seed + 本关生成三张；连续 3 关没金卡时第 4 关塞一张（玩家选了"允许叠乘+保底福利"）。
   * withMutation：变异卡固定占 1 个槽位，另外 2 张仍是普通海克斯卡。
   */
  #rollHexCardIds(rng, salt = 0, withMutation = false) {
    const counts = new Map();
    for (const id of this.hexCardsPicked) counts.set(id, (counts.get(id) || 0) + 1);
    const pool = HEX_CARDS.filter((c) => (counts.get(c.id) || 0) < HEX_CARD_MAX_STACKS);
    const picked = [];
    if (withMutation) {
      const mut = this.#rollMutationId(rng);
      if (mut) picked.push(mut);
    }
    const normal = [];
    while (normal.length < 3 - picked.length && pool.length) {
      const card = pickWeightedCard(rng, pool);
      pool.splice(pool.indexOf(card), 1);
      normal.push(card.id);
    }
    picked.push(...normal);
    // 金卡保底：连续 3 关没见到金卡，这一发必给一张（只顶普通卡槽，不动变异卡）
    const hasGold = normal.some((id) => HEX_CARDS.find((c) => c.id === id)?.rarity === 'gold');
    if (!hasGold && (this.hexNoGoldStreak || 0) >= 3 && !salt) {
      const gold = pool.find((c) => c.rarity === 'gold');
      if (gold && normal.length) picked[picked.length - 1] = gold.id;
      this.hexNoGoldStreak = 0;
    } else if (!salt) {
      this.hexNoGoldStreak = hasGold ? 0 : (this.hexNoGoldStreak || 0) + 1;
    }
    return picked;
  }

  /** 三选一面板用：本局已拥有的普通卡 / 变异卡层数（画实体叠卡） */
  #hexCardStacks() {
    const counts = {};
    for (const id of this.hexCardsPicked) counts[id] = (counts[id] || 0) + 1;
    for (const [id, n] of this.hexMutations) counts[id] = n;
    return counts;
  }

  /** 三选一面板用：本局生效的跨体系联动 */
  #hexSynergyChips() {
    return (this.hexSynergies || []).map((s) => ({
      id: s.id, name: s.name, icon: s.icon, desc: s.desc,
    }));
  }

  #offerHexCards() {
    if (this.variant !== 'hex' || !this.hexEntry || !this.hexPlan) return false;
    // 同一层只发一次：本局最后一层不再在 BOSS 倒下时发，
    // 而是等玩家选了「继续挑战」才发（2026-11-22 用户指定顺序：先问继续/领奖，再选卡）
    if (this.hexOfferStage === this.stage) return false;
    const teamMode = this.variant === 'hex' && !this.solo;
    // 组队联机：客机不自己抽卡，等房主通过 bossState.hexCards 下发具体卡组
    // （以前各端按 seed 自抽虽然结果一样，但“谁选”这件事是各管各的，队伍 build 会分裂）
    if (teamMode && !this.isHost) return false;
    const rng = makeRng((this.hexPlan.seed ^ Math.imul(this.stage, 0x9e3779b1)) >>> 0);
    const picked = this.#rollHexCardIds(rng, 0, this.#mutationEligible());
    // 风险奖励（2026-12-13）：强敌变体这一层的卡组必有一张金卡（一次性）
    if (this.hexRiskCardPending && picked.length) {
      const hasGold = picked.some((id) => HEX_CARDS.find((c) => c.id === id)?.rarity === 'gold');
      if (!hasGold) {
        const owned = new Set(this.hexCardsPicked || []);
        const gold = HEX_CARDS.find((c) => c.rarity === 'gold' && !owned.has(c.id));
        // 优先顶掉普通卡槽，别把变异卡挤掉
        const idx = picked.findIndex((id) => HEX_CARDS.some((c) => c.id === id));
        if (gold) picked[idx >= 0 ? idx : picked.length - 1] = gold.id;
      }
      this.hexRiskCardPending = false;
      this.hexNoGoldStreak = 0;
    }
    if (!picked.length) return false;
    this.hexCardOffer = { cards: picked };
    this.hexCardTimer = 20;
    this.hexOfferStage = this.stage;
    audio.play('hex_card_offer', { gap: 120 });
    this.opts.onHexCards?.({
      kind: 'card', cards: picked, timeout: 20, teamShared: teamMode,
      // 组队时客机只读，按钮置灰显示「等待房主选择」
      allowPick: !teamMode || this.isHost, stage: this.stage,
      stacks: this.#hexCardStacks(),
      synergies: this.#hexSynergyChips(),
      extra: { reroll: !this.hexRerollUsed, discard: !teamMode || this.isHost },
    });
    return true;
  }

  /**
   * 组队联机：房主把当前卡组下发给客机（随 bossState 走，已在服务端白名单）。
   * 客机收到后弹一份只读面板；结果靠 hexCardPick 广播同步。
   */
  #adoptHostCardOffer(cards, stage, rev = 0) {
    if (this.variant !== 'hex' || this.isHost || this.solo) return;
    if (!Array.isArray(cards) || !cards.length) return;
    // 同一关重掷后 rev 会变大，允许覆盖旧面板；否则拒绝乱序/重复下发
    // （选完之后 hexCardOffer 已清空，但 hexOfferStage/rev 还留着，靠它们挡住迟到的旧卡组）
    if ((this.hexCardRev || 0) > rev) return;
    if (this.hexOfferStage === stage && (this.hexCardRev || 0) >= rev) return;
    this.hexCardOffer = { cards: cards.slice() };
    this.hexCardTimer = 20;
    this.hexOfferStage = stage;
    this.hexCardRev = rev;
    // 结果比卡组先到（bossState 是 10Hz 轮询、hexCardPick 是即时消息）：
    // 直接把卡结算掉，不闪一个只有一帧的只读面板
    const pend = this.hexPendingPick;
    this.hexPendingPick = null;
    if (pend && pend.stage === stage && cards.includes(pend.id)) {
      this.#pickHexCard(pend.id, true);
      return;
    }
    this.opts.onHexCards?.({
      kind: 'card', cards: this.hexCardOffer.cards, timeout: 20, teamShared: true,
      allowPick: false, stage,
      stacks: this.#hexCardStacks(),
      synergies: this.#hexSynergyChips(),
      extra: { reroll: false, discard: false },
    });
  }

  /** 选卡面板上的附加操作：重掷 / 弃牌换血（组队时只有房主能操作） */
  hexPickAction(act) {
    if (this.variant !== 'hex' || !this.hexCardOffer) return;
    const teamMode = !this.solo;
    if (teamMode && !this.isHost) return;
    if (act === 'reroll') {
      if (this.hexRerollUsed || !this.hexPlan) return;
      this.hexRerollUsed = true;
      const rng = makeRng((this.hexPlan.seed ^ Math.imul(this.stage, 0x51ed270b)) >>> 0);
      const picked = this.#rollHexCardIds(rng, 1, this.#mutationEligible());
      this.hexCardOffer = { cards: picked };
      this.hexCardTimer = 20;
      // 卡组版本 +1：客机据此覆盖旧的只读面板（否则 hexOfferStage 锁住会拒收）
      this.hexCardRev = (this.hexCardRev || 0) + 1;
      this.opts.onToast?.('🔄 已重掷本关三选一');
      this.opts.onHexCards?.({
        kind: 'card', cards: picked, timeout: 20, allowPick: true, stage: this.stage, teamShared: teamMode,
        stacks: this.#hexCardStacks(),
        synergies: this.#hexSynergyChips(),
        extra: { reroll: false, discard: !teamMode },
      });
      return;
    }
    if (act === 'discard') {
      const me = this.players.get(this.myId);
      this.hexCardOffer = null;
      this.hexCardTimer = 0;
      this.opts.onHexCards?.(null);
      // 组队：弃牌是全队一起弃，房主广播让客机同步关面板 + 各自回血
      if (teamMode && this.isHost) {
        this.net?.send({ t: 'hexCardPick', discard: true, stage: this.stage });
      }
      if (me?.alive) {
        const maxHp = me.maxHp || PLAYER_MAX_HP;
        me.hp = Math.min(maxHp, me.hp + Math.round(maxHp * 0.15));
        this.fx.play('ring', me.boat.pos.x, 1.4, me.boat.pos.z, 1.0);
      }
      this.opts.onToast?.(teamMode ? '🩹 全队弃牌换血：各回复 15% 生命' : '🩹 弃牌换血：回复 15% 生命');
    }
  }

  /**
   * 把一张卡的效果写进某个玩家的 buff（伤害结算时按 owner id 取）。
   * 单人只写自己；组队联机房主选定后全队每人写一份，实现「一支队伍一个 build」。
   */
  #grantHexCardTo(id, def) {
    const buff = this.#hexBuff(id);
    const m = def.mods || {};
    if (m.dmgMul) buff.dmgMul *= m.dmgMul;
    if (m.takenMul) buff.takenMul *= m.takenMul;
    if (m.starterItems) buff.starterItems += m.starterItems;
    if (m.revive) {
      buff.revive += m.revive;
      const p = this.players.get(id);
      if (p) p.revives += m.revive;
    }
    // 机制卡：登记数值，运行时状态在 #hexDamageMul / #damagePlayer 里消费
    for (const key of ['staggerBonus', 'staggerFallback', 'bossHighHpBonus', 'pierceFront',
      'itemEcho', 'shockFeedback', 'lastStand', 'stageShield', 'rageStackPct', 'rageMax']) {
      if (m[key]) buff[key] += m[key];
    }
    // 下车角色双态卡：乘算走 *=，加算走 +=；和 #hexHeroMul 的默认值对齐
    for (const key of ['heroDmgMul', 'heroCdMul', 'heroFootCdMul', 'footSpeedMul', 'footJumpMul', 'skillRangeMul', 'dotDpsMul', 'mechTakenMul']) {
      if (m[key]) buff[key] *= m[key];
    }
    for (const key of ['statusDurAdd', 'bossLowHpBonus', 'heroStaggerBonus']) {
      if (m[key]) buff[key] += m[key];
    }
    buff.cards.push(def.id);
  }

  /**
   * 选卡：
   * - 单人：本地选、只给自己（保持原样）
   * - 组队联机：房主选、全队共享（客机面板 allowPick=false，只等广播）
   */
  #pickHexCard(id, fromNet = false) {
    const offer = this.hexCardOffer;
    if (!offer) return;
    const teamMode = this.variant === 'hex' && !this.solo;
    // 组队时落子权在房主：客机只能通过房主广播（fromNet）落子，不能本地选；
    // 房主不接受网络回投，单人也不接受（单机没有网络来源）
    if (teamMode ? (!this.isHost && !fromNet) : fromNet) return;
    this.hexCardOffer = null;
    this.hexCardTimer = 0;
    // 卡组里既有普通海克斯卡，也有技能变异卡：按 id 回查同一份定义表
    const pickId = offer.cards.includes(id) ? id : offer.cards[0];
    const mut = getHexMutation(pickId);
    const def = mut || HEX_CARDS.find((c) => c.id === pickId);
    if (!def) return;
    const icon = mut
      ? (HEX_MUTATION_CATEGORIES[mut.category]?.glyph || '✦')
      : def.icon;
    if (mut) {
      // 变异卡是全队共享的全局层数：房主广播 id，两端各记一份
      const lv = this.#applyMutationPick(mut.id);
      if (teamMode && this.isHost && !fromNet) {
        this.net?.send({ t: 'hexCardPick', id: mut.id, stage: this.stage });
      }
      this.opts.onToast?.(`${icon} ${teamMode ? '全队获得' : '获得'}变异卡：${mut.name}（${lv}/${HEX_MUTATION_MAX_STACKS} 层）`);
    } else if (teamMode) {
      this.hexCardsPicked.push(def.id);
      // 房主：选完立刻广播，全队（含房主自己）一起拿这张卡。
      // 用 order 兜底：客机刚进 BossMode 时 players 可能还没按 order 重建完，
      // 只遍历 players 会让先到的几张卡漏掉远端玩家，补卡也补不上。
      const ids = new Set(this.players.keys());
      for (const entry of this.order || []) ids.add(entry.id);
      ids.add(this.myId);
      for (const pid of ids) this.#grantHexCardTo(pid, def);
      if (this.isHost && !fromNet) {
        this.net?.send({ t: 'hexCardPick', id: def.id, stage: this.stage });
      }
      this.opts.onToast?.(`${def.icon} 全队获得卡牌：${def.name}（${def.desc}）`);
    } else {
      this.hexCardsPicked.push(def.id);
      this.#grantHexCardTo(this.myId, def);
      this.opts.onToast?.(`${def.icon} 获得卡牌：${def.name}（${def.desc}）`);
    }
    this.hexBuildCache = null;
    this.opts.onHexCards?.(null);
  }

  /** 轻量局内事件：全部复用已有系统，不改战斗框架 */
  #triggerHexEvent(id) {
    if (id === 'airdrop') {
      const me = this.players.get(this.myId);
      if (me?.alive) {
        const max = me.maxHp || PLAYER_MAX_HP;
        me.hp = Math.min(max, me.hp + max * 0.3);
        this.opts.onToast?.('🪂 空投补给：回复 30% 生命');
      }
    } else if (id === 'berserk') {
      if (!this.boss) return;
      if (this.isHost) {
        this.hexBerserkBase = { dmg: this.boss.damageScale, cd: this.boss.cooldownScale };
        this.boss.damageScale *= 1.35;
        this.boss.cooldownScale *= 0.75;
      }
      this.hexBerserkT = 10;
      this.opts.onToast?.('💢 BOSS 暴走 10 秒！');
    } else if (id === 'storm') {
      // 全场闪电：每台机器只结算自己的角色，避免联机重复扣血
      this.opts.onToast?.('🌩 全场闪电！');
      const me = this.players.get(this.myId);
      if (me?.alive) this.#damagePlayer(this.myId, 14, { source: '全场闪电', hp: true });
    } else if (id === 'terrain') {
      // 熔岩地形：复用熔岩柱的落点/伤害链路，保证联机两端一致
      if (this.isHost) {
        this.lavaHazard = true;
        this.lavaTimer = 0;
        this.hexForceLava = 14;
      }
      this.opts.onToast?.('🌋 熔岩地形开始喷发');
    } else if (id === 'meteorshower') {
      // 陨石齐落：主机定落点，客机按 bossLava 消息复现（和普通危险物同一条链路）
      if (this.isHost) {
        const zones = this.#rollHazardZones('meteor');
        for (const z of zones) this.#addHazardZone(z.x, z.z, 'meteor');
        this.net?.send({ t: 'bossLava', kind: 'meteor', zones });
      }
      this.opts.onToast?.('☄ 陨石齐落！');
    } else if (id === 'armory') {
      // 军械补给：只补给本机（各端各领一份，和空投补给同一口径）
      const slot = this.myItems.findIndex((it) => !it);
      if (slot >= 0) {
        this.myItems[slot] = this.#pickItemId();
        this.opts.onToast?.('🧰 军械补给：获得 1 个随机道具');
      } else {
        this.opts.onToast?.('🧰 军械补给：道具栏已满');
      }
    }
  }

  /** 海克斯选卡未结束：核心三选一或本层卡牌浮层还开着，阶段机不许推进。 */
  #hexPicking() {
    return this.variant === 'hex' && (!this.hexCorePicked || !!this.hexCardOffer);
  }

  /** 海克斯每帧逻辑：卡牌/核心倒计时、暴走恢复、事件触发 */
  #updateHex(dt) {
    if (this.variant !== 'hex' || !this.hexPlan) return;
    // 变异卡的延迟结算（回响 / 裂变 / 追踪 / 灼烧）先走，避免被下面的阶段 return 卡住
    this.#updateMutTimers(dt);
    if (this.hexCardOffer) {
      this.hexCardTimer -= dt;
      // 组队联机只有房主能落子；客机超时后继续挂着等房主的 hexCardPick 广播，
      // 否则客机 20 秒一到就自作主张拿第一张，和房主选的不一致。
      if (this.hexCardTimer <= 0 && (this.solo || this.isHost)) {
        this.#pickHexCard(this.hexCardOffer.cards[0]);
      }
    }
    // 无尽面板要等通关卡选完再弹（#openEndless 里遇到卡牌浮层会挂起）；
    // 选了「继续挑战」但还在选卡时，由 endlessPendingPortal 接管：卡一选完就升门。
    if (!this.hexCardOffer && this.phase === 'endless') {
      if (this.endlessPendingPortal) {
        this.endlessPendingPortal = false;
        this.portalMode = 'next';
        this.#openPortal();
        this.opts.onToast?.(`🌀 传送门已开启：开进去前往第 ${this.stage + 1} 层`);
      } else if (this.endlessPending) {
        this.#showEndlessPanel();
      }
    }
    if (!this.hexCorePicked && this.hexCoreTimer > 0) {
      this.hexCoreTimer -= dt;
      if (this.hexCoreTimer <= 0) this.#pickHexCore(this.hexCoreOptions?.[0]);
    }
    if (this.hexBerserkT > 0) {
      this.hexBerserkT -= dt;
      if (this.hexBerserkT <= 0 && this.hexBerserkBase && this.boss) {
        this.boss.damageScale = this.hexBerserkBase.dmg;
        this.boss.cooldownScale = this.hexBerserkBase.cd;
        this.hexBerserkBase = null;
        this.opts.onToast?.('💢 BOSS 暴走结束');
      }
    }
    if (this.phase !== 'fight') return;
    // 腐朽的（精英前缀）：每 20 秒进入 2 秒无敌护壳
    const decay = this.hexPrefix?.decayInvuln;
    if (decay && this.boss && !this.boss.dead) {
      if (this.prefixInvulnT > 0) {
        this.prefixInvulnT = Math.max(0, this.prefixInvulnT - dt);
        if (this.prefixInvulnT === 0) this.opts.onToast?.('💀 腐朽护壳结束');
      } else {
        this.prefixInvulnCd -= dt;
        if (this.prefixInvulnCd <= 0) {
          this.prefixInvulnT = decay.time;
          this.prefixInvulnCd = decay.cd;
          this.fx.play('ink', this.boss.pos.x, 2.4, this.boss.pos.z, 4.0);
          this.opts.onToast?.('💀 BOSS 进入腐朽护壳 · 2 秒无敌');
        }
      }
    }
    for (const e of this.hexEvents) {
      if (e.done || this.stageElapsed < e.at) continue;
      e.done = true;
      this.#triggerHexEvent(e.id);
    }
  }

  /** UI 三选一回调：有通关卡就先选卡，否则选本局核心 */
  pickHexPick(id) {
    if (this.hexCardOffer) {
      this.#pickHexCard(id);
      return;
    }
    if (!this.hexCorePicked) this.#pickHexCore(id);
  }

  /** 给 UI 用的当前构筑快照（带缓存：HUD 每帧取，避免每帧新建数组） */
  hexBuildInfo() {
    if (this.variant !== 'hex') return null;
    const rules = this.hexEntry?.rules || [];
    const hazards = this.hexEntry?.hazards || [];
    const mutSig = [...this.hexMutations.entries()].map(([id, n]) => `${id}${n}`).join(',');
    const sig = `${this.stage}|${this.runStageCount}|${this.hexCoreId}|${this.hexCardsPicked.length}`
      + `|${rules.join(',')}|${hazards.map((h) => h.id).join(',')}|${this.hexWeather?.id || ''}`
      + `|${this.hexPrefix?.id || ''}|${this.hexVariant?.id || ''}|${this.hexArena?.id || ''}`
      + `|${this.hexRelics.length}|${this.timeAnchors}|${mutSig}`;
    if (this.hexBuildCache?.sig === sig) return this.hexBuildCache.info;
    const info = {
      seed: this.hexPlan?.seed || 0,
      stage: this.stage,
      total: this.runStageCount,
      core: HEX_CORES.find((c) => c.id === this.hexCoreId) || null,
      cards: this.hexCardsPicked.map((id) => HEX_CARDS.find((c) => c.id === id)).filter(Boolean),
      // 技能变异卡：层数 + 当前层数值，构筑面板单独一排
      mutations: [...this.hexMutations.entries()].map(([id, stacks]) => {
        const m = getHexMutation(id);
        if (!m) return null;
        const cat = HEX_MUTATION_CATEGORIES[m.category] || {};
        return {
          id, name: m.name, icon: m.icon, category: m.category,
          categoryName: cat.name || '', glyph: cat.glyph || '✦',
          stacks, max: HEX_MUTATION_MAX_STACKS,
          tier: hexMutationTier(id, stacks), unit: m.unit || '',
        };
      }).filter(Boolean),
      rules: rules.map((id) => HEX_RULES.find((r) => r.id === id)).filter(Boolean),
      hazards: hazards.map((h) => HEX_HAZARDS.find((d) => d.id === h.id)).filter(Boolean),
      // 天气玩法增益（无效果时只是展示名）
      weather: this.hexWeatherFx
        ? { icon: this.hexWeatherFx.icon, name: this.hexWeatherFx.name, desc: this.hexWeatherFx.desc }
        : null,
      // 精英前缀（第 2 层起 40%）
      prefix: this.hexPrefix
        ? { icon: this.hexPrefix.icon, name: this.hexPrefix.name, desc: this.hexPrefix.desc }
        : null,
      // P4：深渊变体 / 场地修饰 / 已累积遗物 / 剩余时间锚
      variant: this.hexVariant
        ? { icon: this.hexVariant.icon, name: this.hexVariant.name, desc: this.hexVariant.desc }
        : null,
      arena: this.hexArena
        ? { icon: this.hexArena.icon, name: this.hexArena.name, desc: this.hexArena.desc }
        : null,
      relics: this.hexRelics.map((r) => ({ id: r.id, icon: r.icon, name: r.name, desc: r.desc })),
      anchors: this.timeAnchors || 0,
    };
    this.hexBuildCache = { sig, info };
    return info;
  }
}
