import {
  HERO_SKILLS, HERO_BOW_SKILLS, HERO_STAFF_SKILLS, HERO_WARLOCK_SKILLS, HERO_TANK_SKILLS, HERO_ULTIMATES,
} from '../game/HeroSkills.js';

/**
 * 终极竞技场（4 角色步战 PK）基础数据。
 *
 * 设计约束（与 PRD v1.1 一致）：
 * - 纯角色步行战斗，不使用赛艇；普攻 + 6 技能 + 终极技。
 * - 个人 = 2~6 人自由混战；单局最多 6 人。
 * - 3 分钟 / 先到 10 杀，死亡 4 秒复活。
 * - 技能数值全部复用 HeroSkills，仅在 PVP 侧做全局系数收敛，不新增技能。
 */

export const ARENA_PVP_RULES = {
  MAX_PLAYERS: 6,
  TIME: 180,
  KILLS_TO_WIN: 10,
  RESPAWN: 4,
  SPAWN_INVULN: 1.5,
  SPAWN_NO_TARGET: 0.4,
  // 闪避 / 跳跃沿用怪物模式「艇毁下车」的口径，手感一致
  // 2026-12-15 A3 口径：锁定目标在射程内、普攻 CD 好了立刻出手（删除 0.35s 站定等待）。
  // 字段保留 0 兼容旧探针读数。
  AUTO_ATK_IDLE: 0,
  // 2026-12-11 LOL 战斗口径：锁定/attack move 自动走到攻击范围边缘再出手。
  ATTACK_GOAL_GAP: 0.35,      // 停在「射程 + 目标半径 - gap」，避免来回抖
  ATTACK_MOVE_ACQUIRE: 11,    // attack move 沿途索敌半径（不转发包，纯本地）
  // 普攻前摇：远程 0.25s（箭矢离弦后才飞）；近战 0.2s（到点才结算刀光，前摇移动＝取消＝假A）。
  ATK_WINDUP: 0.25,
  MELEE_WINDUP: 0.2,
  // 输入缓冲（LoL 口径）：技能施法期间按下的普攻/技能排队 0.15s，施法一结束立刻执行。
  INPUT_BUFFER: 0.15,
  RANGE_RING_SHOW: 1.2,       // 右键点目标后攻击范围圈显示秒数
  DODGE_TIME: 0.4,
  DODGE_CD: 2.5, // 2026-12-10 大乱斗：从 1.1 提到 2.5，闪避变成要留一手的资源
  DODGE_DIST: 4.2,
  JUMP_VY: 7.9,
  GRAVITY: 18,
  // 2026-12-13 地面着底力（kinematic character controller：加速度 + 摩擦）：
  // 角色起步不再瞬间满速、停步不再瞬间归零，转向有惯性。位移仍由脚点驱动，
  // 命中/射程/仇恨判定口径一律不变，只把「速度怎么变」改成有重量感。
  MOVE_ACCEL: 34,        // 起步加速度 m/s²：5.4 移速约 0.16s 到满速
  MOVE_FRICTION: 42,     // 松手/停步摩擦 m/s²：约 0.13s 刹停（走A到位不滑过）
  // 地面：浮空遗迹的地面抬高到水面之上（ArenaPvpArena.FLOOR_Y = 0.45）
  GROUND_Y: 0.55,
  // 终极技能量
  ENERGY_MAX: 100,
  ENERGY_PER_DMG: 0.04,
  ENERGY_ON_KILL: 25,
  ENERGY_KEEP_ON_DEATH: 0.7,
  KILL_HEAL_PCT: 0.08,
  // PVP 伤害/治疗系数
  SKILL_SINGLE: 0.6,
  SKILL_AOE: 0.5,
  ULT_SCALE: 0.55,
  HEAL_SCALE: 0.75,
  HIT_STOP: 0.045,
  // 开场（沿用现有竞技场开场浮层/镜头）
  INTRO_TIME: 5,
  CINEMA_TIME: 7,
  COUNTDOWN: 3,
};

/** 每个角色的 PVP 基础面板；普攻按职业区分（近战三连 / 远程射击） */
export const PVP_CHARACTERS = {
  girl01: {
    name: '樱桃',
    hp: 1200, speed: 5.4,
    // 竞技场普攻动作：2026-12-15 换成 Blender 重排的 arenaSlash1（0.55s，命中帧 0.22s）
    attack: { dmg: 55, range: 3.2, arc: 110, cd: 0.55, type: 'melee', clip: 'arenaSlash1' },
    color: 0xffcf6b,
  },
  boy01: {
    name: '银凛',
    hp: 950, speed: 5.6,
    attack: { dmg: 45, range: 22, arc: 14, cd: 0.55, type: 'ranged', clip: 'attack2' },
    color: 0x9fe8ff,
  },
  yaoshi01: {
    name: '玲珑',
    hp: 1000, speed: 5.2,
    // 玲珑普攻动作：staffFlick 0.67s 的持杖弹指，比 attack2（4.3s）更跟手
    attack: { dmg: 50, range: 16, arc: 16, cd: 0.62, type: 'ranged', clip: 'staffFlick' },
    color: 0x6ff0b8,
  },
  shushi01: {
    name: '紫瞳',
    hp: 1000, speed: 5.3,
    attack: { dmg: 55, range: 18, arc: 16, cd: 0.62, type: 'ranged', clip: 'attack2' },
    color: 0x9b6bff,
  },
  // 磐盾：高血量低速的近战前排。技能只建表不启用（见 SKILL_TABLE.tank01）。
  tank01: {
    name: '磐盾',
    hp: 1600, speed: 4.8,
    attack: { dmg: 60, range: 3.4, arc: 120, cd: 0.65, type: 'melee', clip: 'arenaTankAttack' },
    color: 0xffd166,
  },
};

const SKILL_TABLE = {
  girl01: HERO_SKILLS,
  boy01: HERO_BOW_SKILLS,
  yaoshi01: HERO_STAFF_SKILLS,
  shushi01: HERO_WARLOCK_SKILLS,
  // 只建表不启用：用户 2026-12-14 口径，技能素材/数值到位后再由后续 AI 启用。
  tank01: HERO_TANK_SKILLS,
};

export function pvpCharacter(characterId) {
  return PVP_CHARACTERS[characterId] || PVP_CHARACTERS.girl01;
}

/** 把 HeroSkills 的招式映射成 PVP 版：只改伤害/治疗系数与冷却初值，其余字段保留 */
export function pvpSkillsFor(characterId) {
  const table = SKILL_TABLE[characterId] || HERO_SKILLS;
  return table.map((s, index) => {
    const aoe = (s.arc || 0) >= 120 || (s.landRadius || 0) > 0 || !!s.nova
      || (s.type === 'magic' && (s.arc || 0) >= 140);
    const scale = aoe ? ARENA_PVP_RULES.SKILL_AOE : ARENA_PVP_RULES.SKILL_SINGLE;
    const dmg = s.dmg ? Math.max(1, Math.round(s.dmg * scale)) : 0;
    const heal = s.heal ? Math.round(s.heal * ARENA_PVP_RULES.HEAL_SCALE) : 0;
    return {
      ...s,
      dmg,
      heal,
      baseDmg: dmg,
      baseHeal: heal,
      rank: 0, // 未学习：要在技能栏点「↑」花 1 点才亮起（2026-12-13 严格 LoL 口径）
      mana: ARENA_GROWTH.SKILL_MANA[index] ?? 75,
      cdLeft: 0,
    };
  });
}

export function pvpUltimateFor(characterId) {
  return HERO_ULTIMATES[characterId] || HERO_ULTIMATES.girl01;
}

/** 地图 1「浮空遗迹」：85~100m 圆形浮岛 + 中央断桥高台。M0 只做这一张。 */
// 2026-12-10 大乱斗单路：蓝方 -z 端、红方 +z 端，各 3 点。
// index 0/1/2 → 蓝队，3/4/5 → 红队，与 laneTeamOf 对半分一致。
// 2026-12-10 加长中线：中间无塔区 14m→30m（±7→±15），两端塔/基地/出生整体外推 8m。
// 否则最中间两塔间距 14m 恰等于射程，英雄一进中线就被塔点名。
const spawns = [
  { x: -5, z: -41, heading: 0 },
  { x: 0, z: -43, heading: 0 },
  { x: 5, z: -41, heading: 0 },
  { x: -5, z: 41, heading: Math.PI },
  { x: 0, z: 43, heading: Math.PI },
  { x: 5, z: 41, heading: Math.PI },
];

// 掩体：中央断桥两侧的断裂石柱 + 外圈残墙。全部是圆形碰撞体。
const rocks = [
  { x: -8, z: 0, r: 2.4 },
  { x: 8, z: 0, r: 2.4 },
  { x: -13, z: -15, r: 3.0 },
  { x: 13, z: 15, r: 3.0 },
  { x: -20, z: -20, r: 2.0 },
  { x: 20, z: 20, r: 2.0 },
  { x: -20, z: 20, r: 2.0 },
  { x: 20, z: -20, r: 2.0 },
];

export const SKYFALL_ARENA = {
  id: 'skyfall',
  name: '浮空遗迹',
  radius: 52, // 中线加长后容纳 ±45 的水晶与 ±43 出生点
  spawns,
  rocks,
};

/**
 * 大乱斗草丛（LOL brush）：每方 3 坨，放在石板路内、塔与塔之间。
 * 区域是纯数据：两端客户端按同一份区域 + 已同步的脚点位置各自推导，
 * 不需要新增联机消息，也不改服务端白名单。
 */
// 随中线加长整体外推 8m（塔 ±7→±15），草丛仍落在塔与塔之间。
// x 从 ±7.4 内移到 ±6.2（2026-12-15 A2）：草丛落在石板路内侧，贴边是雪地暗区，构图更有纵深。
export const ARENA_BRUSH_ZONES = [
  { id: 'blue_bush_1', team: 'blue', x: -6.2, z: -20, r: 3.0 },
  { id: 'blue_bush_2', team: 'blue', x: 6.2, z: -29, r: 3.0 },
  { id: 'blue_bush_3', team: 'blue', x: -6.2, z: -38, r: 3.0 },
  { id: 'red_bush_1', team: 'red', x: 6.2, z: 20, r: 3.0 },
  { id: 'red_bush_2', team: 'red', x: -6.2, z: 29, r: 3.0 },
  { id: 'red_bush_3', team: 'red', x: 6.2, z: 38, r: 3.0 },
];

/**
 * 单位水平碰撞半径（脚点层，单位：米）。塔/水晶按 GLB 视觉外径收敛。
 * 2026-12-13：建筑视觉统一放大 2.0 倍（PvpLaneSystem#BUILDING_SCALE），
 * 这三项按同倍率跟随，否则角色能直接钻进变大后的塔身/水晶底盘里。
 *   tower 1.55→3.1 / inhib 1.9→3.8 / nexus 2.6→5.2
 * 塔位同时外移到 x=±7.2（PvpLaneSystem#TOWER_X），塔身内缘仍留约 3m 走位。
 */
export const ARENA_COLLIDERS = {
  player: 0.55,
  tower: 3.1,
  inhib: 3.8,
  nexus: 5.2,
  minion: 0.5,
  siege: 0.95,
};

// ============================================================================
// 大乱斗（ARAM 3D）单路规则 · 2026-12-10
// 口径来源：LOL Wiki ARAM/Turret/Minion + GitHub LeagueSandbox/GameServer 的
// LaneMinionAI.cs / ClassifyUnit 优先级表。数值按本项目角色尺度重标定：
// 角色 hp≈1000 / 移速≈5.4 / 普攻≈50 / 技能 60~200。
// 只做数据，逻辑在 PvpLaneSystem.js。玩家数值/技能数值一律不改。
// ============================================================================
export const LANE_RULES = {
  // 单路：沿 z 轴，蓝方出生在 -z，红方在 +z
  LANE_HALF_WIDTH: 7,
  NEXUS_Z: 45,
  NEXUS_HP: 5200,
  INHIB_HP: 2200,
  // 每方 4 座塔：外1 / 外2 / 内 / 兵营前；从河道向基地排列。
  // 2026-12-10 中间无塔区 ±7→±15：最外两塔从 ±7 外推到 ±15，让中线 30m 无塔，
  // 避免英雄一对线就进塔射程（原 ±7 间距 14m == 射程 14m）。其余塔/基地整体 +8。
  TOWER_Z: [15, 24, 33, 40],
  TOWER_HP: [1500, 1500, 1700, 1900],
  // 塔对小兵伤害（清线手感保持原值）
  TOWER_DMG: 88,
  // 2026-12-11：塔对英雄伤害单独下调。原来对英雄也用 TOWER_DMG=88，
  // ×(Warming Up 最高 2.5)=220/发，950~1200 血的玩家站塔下 4~5 发就死。
  // 改为独立 32：暖满 80/发、基础 32/发，站塔不动约 12~14 发才死。
  TOWER_CHAMPION_DMG: 32,
  TOWER_RANGE: 10,
  TOWER_INTERVAL: 1.15,
  // 塔 Warming Up：连续命中英雄每次 +50%，上限 +150%，最后一次命中英雄后 5s 重置
  TOWER_WARM_STEP: 0.5,
  TOWER_WARM_MAX: 1.5,
  TOWER_WARM_RESET: 5,
  // 塔强化护甲：附近无敌方小兵时减伤 80%（含真实伤害），有小兵立即解除
  TOWER_ARMOR_REDUCE: 0.8,
  TOWER_ARMOR_RADIUS: 16,
  // 大乱斗 Fortification：开局 5 分钟内所有防御塔额外减伤 50%（LOL 原版是 5min，
  // 大乱斗对齐召唤师峡谷外墙塔口径）。与强化护甲叠乘，逼前期抱兵推进。
  TOWER_FORTIFY_SEC: 300,
  TOWER_FORTIFY_REDUCE: 0.5,
  // 炮车对塔专属加成（LOL Anti-Tower Socks）：对塔伤害 ×1.5，受塔伤害 -30%。
  // 和 MINION_STRUCT_MUL 叠乘后炮车仍是推塔核心，但不会一刀秒塔。
  SIEGE_TO_TOWER_MUL: 1.5,
  SIEGE_TOWER_DAMAGE_REDUCE: 0.3,
  // 塔强制转火：敌方英雄伤害了塔 TOWER_AGGRO_RADIUS 内的我方英雄
  TOWER_AGGRO_RADIUS: 16,
  // 小兵波次：25s 起，随时间缩短到 13s；攻城车第 3 波起每 2 波一辆
  WAVE_FIRST: 8,
  WAVE_INTERVAL_START: 25,
  WAVE_INTERVAL_MIN: 13,
  WAVE_RAMP_SEC: 480,
  WAVE_MELEE: 3,
  WAVE_CASTER: 3,       // 2026-12-15 C1：3 近战 + 3 远程（LOL 大乱斗口径）
  WAVE_SUPER: 1,        // 2026-12-15 C3：敌方兵营被推后，每波额外 1 个超级兵
  // 2026-12-15 C2：近战小兵抬手前摇（命中帧结算，可走位/死亡取消）
  MELEE_WINDUP_MIN: 0.35,
  MELEE_WINDUP_MAX: 0.45,
  SIEGE_FROM_WAVE: 3,
  SIEGE_EVERY: 2,
  // 2026-12-11 兵线队形：出发时一竖排，双方接近后横向展开（LOL 大乱斗口径）。
  FORM_ENGAGE: 5.5,    // 敌我小兵小于这个距离就展开（再往前 1.5m 接战）
  FORM_RELEASE: 18,    // 敌人清完后恢复单列推进（滞回避免来回抖）
  FORM_SPACING: 1.15,  // 横排相邻间距
  FORM_BACK_ROW: 1.5,  // 远程/炮车站在近战后面几米
  // 小兵获取范围 / Call for Help 范围（我方英雄被攻击时触发）
  MINION_ACQUIRE: 12,
  MINION_CALL_HELP: 20,
  MINION_RETARGET: 0.25, // LOL LaneMinionAI：0.25s 一次优先级扫描
  MINION_FORGET: 4,      // LOL：4s 打不到当前目标就临时忽略
  MINION_IGNORE: 0.5,    // 临时忽略时长（LOL 500ms）
  MINION_REVEAL: 4,      // 己方小兵 4m 内揭示草丛里的敌方英雄
  MINION_TURN_RATE: 9,   // 转身速度 rad/s，没转正不许挥砍
  MINION_ATTACK_ARC: 1.05, // 目标要在正面 ±60° 内才允许出手
  // 2026-12-13 近战兵贴身开打：2.5m 内有任何敌方单位（小兵/英雄/塔），
  // 无视兵种优先级与队形锚点，直接打最近的——修复兵线交汇时近战兵站桩不动。
  MELEE_BRAWL_RADIUS: 2.5,
  // 2026-12-13 小兵着底力：起步/停步有加速度与摩擦，不再像漂移一样瞬间变速。
  MINION_ACCEL: 26,
  MINION_FRICTION: 34,
  // 被玩家攻击后小兵反击 / 短暂追击，超离队锚点就回线（LOL 仇恨脱战口径）
  MINION_CALL_MINION: 12,  // 友军小兵响应「我方小兵被英雄打」的半径
  MINION_CHASE_LEASH: 9,   // 追击目标离队锚点上限；超过就回兵线
  MINION_AGGRO_LEASH: 26,  // 目标跑太远直接清仇恨
  // 小兵对英雄/建筑 60% 伤害；对小兵本身满伤
  MINION_STRUCT_MUL: 0.6,
  // 补刀奖励（能量 + 回血）；附近敌方小兵死亡但非己补刀也给少量能量
  LASTHIT_ENERGY: 8,
  LASTHIT_HEAL_PCT: 0.02,
  NEAR_DEATH_ENERGY: 3,
  NEAR_DEATH_RADIUS: 16,
  // 血量圣物：每方 2 个，定时刷新，回血 20% 最大生命
  RELIC_COUNT: 2,
  RELIC_INTERVAL: 18,
  RELIC_HEAL_PCT: 0.2,
  RELIC_Z: [11, 29],
  RELIC_X: 10,
};

/** 小兵/攻城车面板。damage 已含对英雄 60% 的系数由系统按目标类型套用。 */
export const LANE_MINIONS = {
  melee: { hp: 330, dmg: 24, range: 1.8, speed: 4.2, interval: 1.1, bounty: 1 },
  caster: { hp: 205, dmg: 32, range: 8, speed: 4.0, interval: 1.3, bounty: 1 },
  siege: { hp: 760, dmg: 55, range: 10, speed: 3.4, interval: 1.6, bounty: 3 },
  // 2026-12-15 C3 超级兵：高血高伤近战（模型复用近战兵放大 + 金色染色），近战口径。
  super: { hp: 1150, dmg: 50, range: 2.0, speed: 4.2, interval: 1.2, bounty: 4 },
};

/** 塔目标优先级：数值越小越优先（对齐 LOL ClassifyUnit） */
export const LANE_TARGET_PRIORITY = {
  siege: 1,
  super: 1,   // 2026-12-15 C3：超级兵与炮车同级（最优先清）
  melee: 2,
  caster: 3,
  champion: 4, // 英雄排最后——带兵推塔才安全
};

/** 由 order / teamOf 推出单路两队。无 team 标记时按 index 对半分。 */
export function laneTeamOf(order, teamOf, id) {
  const t = teamOf?.get?.(id);
  if (t === 'blue' || t === 'red') return t;
  const idx = order.findIndex((e) => e.id === id);
  return idx >= 0 && idx < Math.floor(order.length / 2) ? 'blue' : 'red';
}

// ============================================================================
// P0 成长闭环（2026-12-12）
// 用户逐题确认：原版18级表 / 经典技能点 / 固定属性成长 / 死亡商店 /
// 房主权威 + 扩展 arenaHp。所有数值集中在这里，ArenaPvpMode 与探针共用。
// ============================================================================
export const ARENA_GROWTH = {
  MAX_LEVEL: 18,
  // 累计经验阈值：索引 0 = 1 级起点，索引 17 = 18 级。
  XP_TO_LEVEL: [
    0, 280, 660, 1140, 1720, 2400, 3180, 4060, 5040,
    6120, 7300, 8580, 9960, 11440, 13020, 14700, 16480, 18360,
  ],
  PASSIVE_XP_PER_SEC: 12,
  // 共享经验：范围内同队按 1 + 0.4*(n-1) 放大后人均分配（原版公式）。
  SHARE_RADIUS: 16,
  SHARE_BONUS: 0.4,
  LASTHIT_XP_BONUS: 0.25,
  // 击杀英雄：0.75 ×「击杀者下一级所需经验」，再按等级差修正。
  HERO_KILL_XP_RATIO: 0.75,
  LEVEL_DIFF_ADJ: { lower: 0.75, higher: 1.25 },
  // 2026-12-13 用户定稿：严格 LoL 加点口径。
  // - 技能 0 级起（未学习不能释放），每级 1 点，1 级送 1 点。
  // - 1 级只有 1 号技能可加；2 级起 1~6 号（大招除外）都能加。
  // - 单个技能上限 = ceil(等级/2)（9 级满 5），与 LoL 一致。
  // - 大招不耗点，6 / 11 / 16 级自动解锁（0 / 1 / 2 / 3 级）。
  SKILL_RANK_CAP: 5,
  SKILL_RANK_DMG: 0.18,
  SKILL_POINTS_START: 1,
  SKILL_UNLOCK_LEVEL_ALL: 2,
  SKILL_CAP_HALF_LEVEL: true,
  ULT_RANKS: [6, 11, 16],
  SKILL_MANA: [30, 45, 60, 75, 75, 75],
  ULT_MANA: 100,
  // 泉水商店：站在己方泉水这个半径内才能点开商店（与 LoL 大乱斗一致）。
  SHOP_RANGE: 15,
  MANA_MAX: 400,
  MANA_REGEN_PER_SEC: 8,          // 2% 最大法力/秒
  OUT_OF_COMBAT_SEC: 5,
  OOC_HP_REGEN: 0.02,             // 脱战 5s 后 2% 最大生命/秒
  OOC_MP_REGEN: 0.03,             // 脱战 5s 后 3% 最大法力/秒
  RELIC_MANA_PCT: 0.15,           // 血包额外回 15% 法力
  // 固定成长：升级时按差值补当前血/蓝，不按比例膨胀。
  STAT_PER_LEVEL: { hp: 90, ad: 3.5, as: 0.03, range: 0.1 },
  // 经济
  GOLD_START: 1400,
  PASSIVE_GOLD_TICK: 60,
  PASSIVE_GOLD_SEC: 10,
  HERO_KILL_GOLD: 180,
  MINION_GOLD: 6,
  BOUNTY_STREAK: [0, 0, 30, 60, 100, 150, 200],
  DEATH_STREAK_GOLD: [180, 180, 120, 90, 50], // 连死 0/1/2/3/4+ 时击杀赏金基数
};

/**
 * 分层商店（2026-12-13 M6 扩到 45 件）：起始 12 / 进阶 11 / 传说 22。
 * 属性：攻击/攻速/生命/法力/移速/射程 + 法强/护甲/魔抗/技能急速/重伤。
 * 装备可重复购买，6 格上限；出售返还 70%。`tags` 供商店筛选，
 * `desc` 只写被动/主动，属性行由 UI 按 stats 自动拼。
 */
export const ARENA_ITEMS = [
  // ---- 起始装备 ----
  { id: 'longSword', name: '长剑', tier: '起始', cost: 350, stats: { ad: 12 }, iconKey: 'magnetBlade', tags: ['ad'], desc: '' },
  { id: 'dagger', name: '短剑', tier: '起始', cost: 250, stats: { as: 0.08 }, iconKey: 'magnetBlade', tags: ['as'], desc: '' },
  { id: 'recurveBow', name: '短弓', tier: '起始', cost: 300, stats: { as: 0.12 }, iconKey: 'tripleCannon', tags: ['as'], desc: '' },
  { id: 'rubyCrystal', name: '红水晶', tier: '起始', cost: 400, stats: { hp: 180 }, iconKey: 'ramCharm', tags: ['hp'], desc: '' },
  { id: 'sapphireCrystal', name: '蓝水晶', tier: '起始', cost: 400, stats: { mp: 180 }, iconKey: 'stSink', tags: ['mp'], desc: '' },
  { id: 'travelBoots', name: '旅行靴', tier: '起始', cost: 300, stats: { ms: 0.4 }, iconKey: 'uiSignal', tags: ['ms'], desc: '' },
  { id: 'charm', name: '生命护符', tier: '起始', cost: 350, stats: { hp: 120, mp: 60 }, iconKey: 'ramCharm', tags: ['hp', 'mp'], desc: '' },
  { id: 'huntBlade', name: '猎人短刃', tier: '起始', cost: 300, stats: { ad: 8, hp: 60 }, iconKey: 'armorHarpoon', tags: ['ad', 'hp'], desc: '' },
  { id: 'clothArmor', name: '布甲', tier: '起始', cost: 300, stats: { armor: 15 }, iconKey: 'armorHarpoon', tags: ['tank'], desc: '' },
  { id: 'nullMagic', name: '抗魔斗篷', tier: '起始', cost: 300, stats: { mr: 15 }, iconKey: 'stSink', tags: ['tank'], desc: '' },
  { id: 'amplifyingTome', name: '增幅典籍', tier: '起始', cost: 435, stats: { ap: 20 }, iconKey: 'stSink', tags: ['ap'], desc: '' },
  { id: 'brawlersGloves', name: '格斗手套', tier: '起始', cost: 300, stats: { as: 0.06 }, iconKey: 'twinAutocannon', tags: ['as'], desc: '' },

  // ---- 进阶装备 ----
  { id: 'boots', name: '疾行靴', tier: '进阶', cost: 500, stats: { ms: 0.7 }, iconKey: 'uiSignal', tags: ['ms'], desc: '' },
  { id: 'pickaxe', name: '十字镐', tier: '进阶', cost: 875, stats: { ad: 20 }, iconKey: 'armorHarpoon', tags: ['ad'], desc: '' },
  { id: 'bfSword', name: '暴风大剑', tier: '进阶', cost: 1050, stats: { ad: 30 }, iconKey: 'magnetBlade', tags: ['ad'], desc: '' },
  { id: 'giantBelt', name: '巨人腰带', tier: '进阶', cost: 900, stats: { hp: 380 }, iconKey: 'ramCharm', tags: ['hp'], desc: '' },
  { id: 'zeal', name: '狂热', tier: '进阶', cost: 1100, stats: { as: 0.25, ms: 0.15 }, iconKey: 'twinAutocannon', tags: ['as', 'ms'], desc: '' },
  { id: 'manaTome', name: '蓝霸符', tier: '进阶', cost: 800, stats: { mp: 350 }, iconKey: 'stSink', tags: ['mp'], desc: '' },
  { id: 'chainVest', name: '锁子甲', tier: '进阶', cost: 800, stats: { armor: 35 }, iconKey: 'armorHarpoon', tags: ['tank'], desc: '' },
  { id: 'negatronCloak', name: '负极斗篷', tier: '进阶', cost: 900, stats: { mr: 35 }, iconKey: 'stSink', tags: ['tank'], desc: '' },
  { id: 'blastingWand', name: '爆裂魔杖', tier: '进阶', cost: 850, stats: { ap: 40 }, iconKey: 'stSink', tags: ['ap'], desc: '' },
  { id: 'kindlegem', name: '燃烧宝石', tier: '进阶', cost: 800, stats: { hp: 250, haste: 10 }, iconKey: 'ramCharm', tags: ['hp', 'ap'], desc: '' },
  { id: 'vampiricScepter', name: '吸血鬼节杖', tier: '进阶', cost: 900, stats: { ad: 15 }, iconKey: 'magnetBlade', tags: ['ad', 'passive'], passive: 'drain', desc: '汲取：普攻附加目标当前生命 4%，回复其一半' },

  // ---- 传说装备 ----
  { id: 'trinity', name: '三相之力', tier: '传说', cost: 3700, stats: { ad: 30, as: 0.2, hp: 250 }, iconKey: 'ramCharm', tags: ['ad', 'as', 'hp', 'passive'], passive: 'spellblade', desc: '咒刃：技能后下次普攻 +100% 攻击力' },
  { id: 'botrk', name: '破败王者之刃', tier: '传说', cost: 3100, stats: { ad: 30, as: 0.3 }, iconKey: 'armorHarpoon', tags: ['ad', 'as', 'passive'], passive: 'drain', desc: '汲取：普攻附加目标当前生命 4%，回复其一半' },
  { id: 'deathDance', name: '死亡之舞', tier: '传说', cost: 3300, stats: { ad: 40, as: 0.15 }, iconKey: 'magnetBlade', tags: ['ad', 'as', 'passive'], passive: 'bleed', desc: '流血：造成英雄伤害的 15% 在 3 秒内回血' },
  { id: 'infinity', name: '无尽之刃', tier: '传说', cost: 3400, stats: { ad: 55 }, iconKey: 'magnetBlade', tags: ['ad', 'passive'], passive: 'execute', desc: '处刑：对生命低于 30% 的英雄伤害 +20%' },
  { id: 'ghostblade', name: '幽梦之灵', tier: '传说', cost: 3100, stats: { ad: 35, ms: 0.6 }, iconKey: 'uiSignal', tags: ['ad', 'ms', 'passive'], passive: 'ghost', desc: '疾行：脱战时额外 +15% 移速' },
  { id: 'lichBane', name: '巫妖之祸', tier: '传说', cost: 3200, stats: { ad: 45, mp: 200 }, iconKey: 'stSink', tags: ['ad', 'mp', 'passive'], passive: 'spellblade', desc: '法术刃：技能后下次普攻 +80% 攻击力' },
  { id: 'hydra', name: '巨型九头蛇', tier: '传说', cost: 3300, stats: { ad: 40, hp: 350 }, iconKey: 'waterBlade', tags: ['ad', 'hp', 'passive'], passive: 'cleave', desc: '顺劈：普攻溅射 4m 内敌人 40% 攻击力' },
  { id: 'iceHammer', name: '冰霜之锤', tier: '传说', cost: 3100, stats: { ad: 30, mp: 300 }, iconKey: 'stSlow', tags: ['ad', 'mp', 'passive'], passive: 'slow', desc: '减速：普攻命中英雄降低 25% 移速，持续 2s' },
  { id: 'bloodthirster', name: '饮血剑', tier: '传说', cost: 3500, stats: { ad: 45, hp: 150 }, iconKey: 'magnetBlade', tags: ['ad', 'hp', 'passive'], passive: 'drain', desc: '汲取：普攻附加目标当前生命 4%，回复其一半' },
  { id: 'rapidFire', name: '疾射火炮', tier: '传说', cost: 3200, stats: { as: 0.4, range: 1.5 }, iconKey: 'tripleCannon', tags: ['as'], desc: '射程外的一发普攻补足距离，适合远程风筝' },
  { id: 'deadman', name: '亡者的板甲', tier: '传说', cost: 3000, stats: { hp: 450, ms: 0.8 }, iconKey: 'uiSignal', tags: ['hp', 'ms', 'passive'], passive: 'ghost', desc: '疾行：脱战时额外 +15% 移速' },
  { id: 'sterak', name: '斯特拉克的挑战护手', tier: '传说', cost: 3200, stats: { ad: 35, hp: 350 }, iconKey: 'ramCharm', tags: ['ad', 'hp'], desc: '近战续航核心：血厚、攻击高，站桩不吃亏' },
  { id: 'rabadon', name: '灭世者之帽', tier: '传说', cost: 3600, stats: { ap: 90 }, iconKey: 'stSink', tags: ['ap', 'passive'], desc: '法术核心：法强越高，技能伤害越夸张' },
  { id: 'zhonya', name: '中娅沙漏', tier: '传说', cost: 3000, stats: { ap: 50, armor: 40 }, iconKey: 'itemCompass', tags: ['ap', 'tank', 'passive'], passive: 'stasis', desc: '主动（5 键）：凝滞 2 秒，期间无敌但不能行动，冷却 75 秒' },
  { id: 'sunfire', name: '日炎圣盾', tier: '传说', cost: 3100, stats: { hp: 450, armor: 40 }, iconKey: 'ramCharm', tags: ['hp', 'tank'], desc: '前排核心：生命与护甲一起堆，站得更久' },
  { id: 'thornmail', name: '荆棘之甲', tier: '传说', cost: 2950, stats: { armor: 70 }, iconKey: 'armorHarpoon', tags: ['tank', 'passive'], passive: 'grievous', desc: '重伤：你的伤害让目标 3 秒内受到的治疗 -40%' },
  { id: 'spiritVisage', name: '振奋盔甲', tier: '传说', cost: 2900, stats: { hp: 400, mr: 50 }, iconKey: 'ramCharm', tags: ['hp', 'tank'], desc: '魔抗与生命：对抗法系爆发' },
  { id: 'morellonomicon', name: '莫雷洛秘典', tier: '传说', cost: 3000, stats: { ap: 60, hp: 150 }, iconKey: 'stSink', tags: ['ap', 'passive'], passive: 'grievous', desc: '重伤：你的伤害让目标 3 秒内受到的治疗 -40%' },
  { id: 'redemption', name: '救赎', tier: '传说', cost: 3100, stats: { ap: 30, hp: 200, haste: 10 }, iconKey: 'itemSunstele', tags: ['ap', 'hp', 'passive'], passive: 'redeem', desc: '主动（6 键）：8m 内全体友方回复 160 生命，冷却 90 秒' },
  { id: 'frozenHeart', name: '冰霜之心', tier: '传说', cost: 2900, stats: { armor: 65, haste: 20 }, iconKey: 'stSlow', tags: ['tank', 'ap'], desc: '护甲与技能急速：更频繁地放技能' },
  { id: 'abyssalMask', name: '深渊面具', tier: '传说', cost: 3000, stats: { mr: 55, ap: 40 }, iconKey: 'stSink', tags: ['ap', 'tank'], desc: '魔抗与法强：法系内战更耐打' },
  { id: 'guardianAngel', name: '守护天使', tier: '传说', cost: 3200, stats: { ad: 30, armor: 35 }, iconKey: 'itemAnchor', tags: ['ad', 'tank'], desc: '攻守兼备：攻击与护甲同时补足' },
];

export const ARENA_ITEM_MAP = Object.fromEntries(ARENA_ITEMS.map((it) => [it.id, it]));

/** 商店分组顺序（仿 LoL 的「起始 / 核心 / 传说」段落）。 */
export const ARENA_ITEM_TIERS = ['起始', '进阶', '传说'];
