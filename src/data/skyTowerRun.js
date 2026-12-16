// 云端天梯（Sky Tower）— 玩法配置
// 设计稿见 docs/云顶竞技三关-PRD.md。
// 2026-11-24 按实机反馈重构：赛场中央高塔 / 10 层 / 无螺旋梯 / 可推人。
// 2026-11-27 用户口径：取消 1 分钟收集期（开球即开放升降光柱）；
// 所有楼层开出平台都不再坠落/淘汰，统一重置回本层内侧。
// 2026-11-24 二次改动：第一层改浮在竞技场海面上 + 每层天空复用现有天气。
// 所有数值都集中在这里，方便探针读取和调参。
import { WEATHERS } from './maps.js';

export const SKY_TOWER = {
  SCORING: {
    // 水球、送达、传弹、伤害、躲雷、击杀分、米数、命中分、跑动分、加冕。
    // 以 60 秒一层设定的首轮试玩目标，按多人实测再调。
    TARGETS: [3, 6, 8, 1800, 16, 12, 800, 12, 12, 3],
    PERFORMANCE: 70,
    PLACEMENT: [30, 20, 12],
    BOAT_FALL_COST: 10,
  },
  // ---- 场景尺度：10 层，初始范围大，越往上越小（留出容错空间）----
  LAYER_Y: [0, 18, 36, 54, 72, 90, 108, 126, 144, 162],
  LAYER_R: [82, 71, 62, 54, 47, 41, 35, 30, 26, 22],
  // 每层拾取半径一层比一层小（这是"越高越难捡"的硬约束）
  PICKUP_R: [5.2, 4.9, 4.6, 4.3, 4.0, 3.7, 3.4, 3.1, 2.8, 2.5],
  SPIRE_H: 190,                // 中央水晶塔高度
  // 塔柱碰撞半径（船用）。视觉塔身是 2.7~4.0m 的 Lathe（带正弦起伏），
  // 取中间值给一个圆：偏一点总比"直接开进柱子穿模"好读。
  SPIRE_R: 3.9,
  // 塔身从第 2 层地板起（18.3 = layerY(1)+0.30）。
  // 原来从 y=10 起：柱子悬在第 1 层球场上方 10m，还正好穿过第 2 层地板中心，
  // 把石台和包子整个埋进柱子（截图才看出来）。现在第 1 层头顶干净，
  // 第 2 层是"塔从自己地板长出来"，货再沿 z 偏出去。
  SPIRE_BASE_Y: 18.3,
  // CLOUD_Y（塔下云海）在 2026-11-24 撤掉：第一层改浮在竞技场海面上，
  // 塔底下是水不是云海（水的 y 见 WATER_Y）。云只在天空着色器里画。
  UPLINK_R: 4.2,               // 浮空升降光柱的触发半径
  LIFT_TIME: 2.6,              // 浮空上升时长（垂直升，不绕圈）
  // ---- 出界落水演出（2026-11-30：视觉版，不扣分、不改层、不淘汰）----
  // 时长按层号线性增长并封顶：既有"越高掉得越久"的感觉，也不把 60s 一层拖垮。
  FALL: {
    PREPARE: 0.18,             // 出界后短失控，保留惯性
    TIME_BASE: 0.9,            // 第 1 层下落时长
    TIME_PER_LAYER: 0.2,       // 每高一层多加 0.2s
    TIME_MAX: 2.8,             // 高层硬上限
    SPLASH: 0.45,              // 落水后短暂停留，给水花读清楚
    FADE: 0.3,                 // 回场淡入（视觉层用，不改物理）
    INVULN: 1.5,               // 回场无敌，和原 #resetOnLayer 保持一致
    SAFE_MARGIN: 3.0,          // 安全点离台边的距离
    SAFE_WINDOW: 0.6,          // 只记最近 0.6s 的安全点
    SAFE_SAMPLE: 0.1,          // 安全点采样间隔
    // 水平飞行距离 = 出界瞬间的水平速度 × 下落时长（再乘一个手感系数）。
    // 2026-11-30 用户反馈：旧版写死 16m 上限，高层高速飞出去也只离塔 16m，
    // 看起来像"贴着塔掉下去"。改成速度驱动：慢速就近落，高速真的飞远。
    TRAVEL_SCALE: 1.0,         // 1 = 按真实惯性；调大更夸张，调小更收敛
    TRAVEL_MAX: 120,           // 只防极端异常速度，正常 30m/s × 2.8s ≈ 84m 不会被截断
  },
  // ---- 单局（2026-11-27 逐层赛制）----
  // 一层一局：等全员到齐 → 2.5s 规则过场 → 60s 本层比赛 → 清场开升降门 → 上一层。
  // 10 层跑完约 12~14 分钟，900s 是整场硬上限（防止有人卡住导致永不结算）。
  ROUND_TIME: 900,             // 15 分钟整场硬上限
  OVERTIME: 30,
  LAYER_ROUND: 60,             // 每层比赛时长（用户口径：1 分钟）
  LAYER_CUTSCENE: 2.5,         // 每层开赛前的规则过场（镜头环绕本层）
  LAYER_WAIT: 20,              // 等全员到齐的上限，超时强拉
  // 每层的名字与规则（过场卡 / HUD 横幅 / 「?」随时查看都用这一份）
  LAYER_INFO: [
    { name: '水球赛', rule: '把球撞进对方球门 · K 冲刺' },
    { name: '泡泡送包子', rule: '靠近包子争夺货物 · 送回己方终点 · K 放泡泡拦截' },
    { name: '烫手山芋', rule: '轮流开弹 · 撞对手传弹 · 每人每颗首传 +1 · 引信 6 秒 · 1/2/3 用道具' },
    { name: '雷霆龙骑士', rule: '1 键发雷炮 · K 冲刺撞击伤害翻倍 · 龙骑士跪地时多打 25% 伤害' },
    { name: '棋盘落雷', rule: '红格出现斜纹后 1.5 秒落雷 · 转入附近安全格 · 每躲过一波 +1' },
    { name: '塔防竞速', rule: 'J 键开炮清怪 · 优先击杀高分精英 · 集火可记协攻' },
    { name: '缩圈里程', rule: '安全圈内行驶累计里程 · 离圈停止计程 · 及时回到圈内' },
    { name: '云端射击馆', rule: '鼠标瞄准 · 左键/J 射击 · 星星1分 / 金桃2分 / 星核3分 · 打中炸弹 -1 并被震退 · 掉下射击台 -10' },
    { name: '断桥环跑', rule: '每 1/4 圈 +1 · 整圈 +2 · 留意扇叶扫过前的斜纹预警 · 掉下去 -10 回检查点' },
    { name: '加冕仪式', rule: '抢皇冠回自家加冕区站 3 秒 · 组队赛敌人进圈会暂停加冕' },
  ],
  // ---- 货物 ----
  CARGO_MAX: 6,                // 单船最多挂几件
  DROP_SPREAD: 2.6,            // 掉货散开半径
  // 货物品级：越高的层越值钱，也越重
  CARGO_TYPES: [
    { id: 'potato',  name: '土豆',  value: 1,  weight: 1, color: 0xd9a441, scale: 0.9 },
    { id: 'crystal', name: '水晶',  value: 3,  weight: 2, color: 0x5fe0ff, scale: 1.0 },
    { id: 'starcore',name: '星核',  value: 10, weight: 4, color: 0xffd35e, scale: 1.35 },
  ],
  // 每层地面刷新的货物数与品级权重（索引对应 CARGO_TYPES），10 层逐层升级
  LAYER_SPAWN: [
    { counts: [7, 0, 0] },
    { counts: [6, 2, 0] },
    { counts: [5, 4, 0] },
    { counts: [4, 5, 0] },
    { counts: [3, 6, 1] },
    { counts: [2, 6, 2] },
    { counts: [2, 5, 3] },
    { counts: [1, 5, 4] },
    { counts: [1, 4, 5] },
    { counts: [0, 3, 6] },
  ],
  RESPAWN_CARGO: 6,            // 被捡走的货几秒后重刷（该层补货）
  // ---- 第 1 层：水球赛（球 + 球门 + 障碍）----
  // 2026-11-24 用户改玩法：第 1 层不再是运货，改成"把球撞进对方球门"。
  // 场地按真实足球场比例铺在玻璃盘上（100×62，对角 58.8m < 平台半径 82m），
  // 球被四周围板（能量网）关在球场里，船可以照常冲出玻璃边缘掉下去。
  FOOTBALL: {
    LAYER: 0,
    HALF_L: 50,            // 球场半长：全长 100m
    HALF_W: 31,            // 球场半宽：全宽 62m
    GOAL_W: 16,            // 门宽（立柱内侧）
    GOAL_H: 6,             // 门高（判定用，球跳过去也算进）
    POST_R: 0.45,          // 门柱半径（球撞柱会弹）
    BALL_R: 2.2,           // 球半径
    BALL_MASS_K: 1.7,      // 球质量 = 船质量 × 1.7（重，但推得动）
    BOARD_H: 1.6,          // 围板高度：只挡球，船能开过去
    RESET_DELAY: 1.4,      // 进球后多久把球放回中圈
    KICKOFF_R: 3.2,        // 球回中圈后，球心周围这一圈内船不参与碰撞（防"刚发球就被顶飞"）
    // 障碍：只在中圈带生成，球门前留禁区，避免变成零封局
    OBS_BAND_X: 26,        // |x| < 26 才放障碍（离两端球门至少 24m）
    OBS_BAND_Z: 18,        // |z| < 18（离边线留 13m，球能绕过去）
    OBS_CENTER_CLEAR: 7,   // 中圈 7m 内不放，保证开球干净
    OBS_COUNT: [2, 3],     // 2~3 个
    OBS_ROCK_R: [3.2, 4.8],
    OBS_PILLAR_R: [2.6, 3.2],
    PILLAR_H: [5.5, 7.0],  // 别做成 9m：那在球场里读起来是一堵黑墙，不是柱子
    SEED: 20261124,        // 确定性布局：两端各自生成同一份障碍，不需要同步
  },
  // ---- 第 2 层：泡泡送包子 ----
  // 用户玩法：中间一个货物（包子），谁先碰到谁背着；背的人变慢、不能放泡泡；
  // 追的人按 K 放泡泡（3 秒引信）炸他，炸中就掉货；谁先把货送到自己那一端的终点谁得分。
  DELIVER: {
    LAYER: 1,
    GATE_X: 46,            // 终点门中心（层半径 71，留 25m 缓冲）
    GATE_SPAN: 22,         // 门的横向开口（视觉；判定用 GATE_R）
    GATE_R: 9.5,           // 到达判定：持货者进入这个圆就算送到
    CARGO_PICK_R: 5.2,     // 拾取半径
    // 石台中心：原点被水晶塔柱占着（半径约 3.8m），货摆进去等于看不见。
    // 沿 z 偏出去仍然到两个门（x=±46, z=0）**等距**，公平性不变；沿 x 偏会偏袒一方。
    PEDESTAL_Z: 15,
    CARGO_RESPAWN: 1.6,    // 掉货/送成之后多久回到中央
    CARRY_SPEED: 0.72,     // 持货极速倍率
    CARRY_TURN: 0.8,       // 持货转向倍率（由 mode 写进 boat.speedMul 之外的转向）
    BUBBLE_FUSE: 3.0,      // 泡泡引信：放出去 3 秒后炸
    BUBBLE_R: 6.5,         // 爆炸半径
    BUBBLE_SPEED: 18,      // 发射初速
    BUBBLE_DRAG: 2.6,      // 飞行阻尼
    BUBBLE_AHEAD: 4.6,     // 在船头前方多远生成
    BUBBLE_CD: 2.2,        // 单人冷却
    BUBBLE_MAX: 3,         // 单人同时最多几个在场
    STUN: 1.2,             // 炸中后的僵直
    SCORE: 2,              // 送成一次得几分
  },
  // ---- 第 3 层：烫手山芋（炸弹传递）----
  // 用户口径（2026-12-08，2026-12-11 改随机持弹）：原来的「道具箱大乱斗」一直在吃箱子，没有对抗感。
  // 改成炸弹传递：开局 / 每次爆炸后由房主随机挑一人持弹，撞到对手自动把炸弹塞过去（传球 +1），
  // 引信 6 秒烧完就炸在手里的人（-2、击飞）；道具箱只留在外圈刷辅助道具
  // （护盾/加速/天使/墨鱼），不再刷攻击道具。组队模式只能传给对手，队友之间不触发传球。
  // 炸弹空闲时落在中圈外围（南侧 9m）：正中心是水晶塔柱，放那里会被柱身完全挡住。
  // 视觉只用现成 GLB：炸弹 = props/comical_bomb.glb（用户提供，已压缩），爆炸 = 现有 explosion 特效。
  ITEMRUSH: {
    LAYER: 2,
    DURATION: 60,          // 本层限时 1 分钟
    // 辅助道具箱：只放外圈两环，中圈留给炸弹，避免一开始就被箱子挡住视线
    RING_R: [30, 44],
    RING_N: [10, 14],
    RING_TWIST: 0.39,      // 每圈错开的角度（弧度），避免箱子排成一条条放射线
    BOX_RESPAWN: 6,        // 辅助道具少一点，吃掉后 6 秒补一个
    // ---- 炸弹 ----
    SCORE_PASS: 1,         // 成功把炸弹传给对手
    SCORE_BOOM: -2,        // 引信归零炸在自己手里（有护盾/无敌则免）
    // 炸弹落点离中央塔柱的距离。塔柱半径 3.9（SPIRE_R），而且从第 2 层地板
    // 一直插到 190m 高，正中心 (0,0) 整个被柱子占住 —— 炸弹放那里会被
    // 柱身完全挡住，玩家既看不见也开不进去。
    BOMB_SPAWN_R: 9.0,
    BOMB_PASS_R: 5.0,      // 碰撞传球半径（两船擦身而过就能塞过去）
    BOMB_FUSE: 6.0,        // 引信时长（不因传球刷新，防止无限传递）
    BOMB_ARM: 1.0,         // 炸弹落到中圈后的准备时间（公平起跑）
    // 2026-12-11：不再等玩家碰中圈炸弹，开局 / 每次爆炸后都由房主随机挑一人持弹，
    // 否则所有人都躲着中圈 → 这一层全员 0 分且没人扣分，等于白打。
    HOLD_SPEED: 1.08,      // 持弹者极速/推力 ×1.08，追得上对手才传得出去（1v1 不至于必被炸）
    BOMB_MIN_HOLD: 0.4,    // 拿到后至少握这么久才能传出（防止同一帧弹回）
    BOMB_PASS_CD: 0.5,     // 两次传球的最小间隔
    BOMB_REPASS_LOCK: 1.2, // 传出去的人这段时间内不能再接回来（防两人互相刷分）
    BOMB_RESPAWN: 1.4,     // 爆炸后多久重新随机落到一人头上
    BOMB_BLAST_R: 7.0,     // 爆炸波及半径
    BOMB_BLAST_PUSH: 16,   // 波及击退速度（沿爆炸方向）
    BOMB_BLAST_STUN: 0.6,  // 波及僵直
    POLE_COUNT: 12,        // 场边灯柱（复用 low_poly_street_light_pole.glb）
    ARCH_COUNT: 4,         // 外圈进场拱门（canyon/arch.glb 石拱）
  },
  // ---- 第 4 层：雷霆龙骑士 · 双船伤害竞速 ----
  // 用户口径：小 BOSS 会攻击会放技能，两艘船各自打，60 秒内谁伤害高谁赢。
  // 复用怪物模式的龙骑士本体 + 三招，但伤害压到原版 1/3 左右 ——
  // 天梯比的是输出量，不该让"被打死"抢走主题。
  BOSSRUSH: {
    LAYER: 3,
    DURATION: 60,
    BOSS_HP: 9000,          // 两人满打 60 秒大约打掉 70~85%，不会中途提前结束
    ARENA_R: 52,            // layerRadius(3)=54，给 Boss 留 2m 边距
    // BOSS 三招伤害（原版 slash 14 / thunder 32 / sweep 26）
    DMG_SLASH: 12,
    DMG_THUNDER: 16,
    DMG_SWEEP: 14,
    TELEGRAPH_SCALE: 1.15,  // 浮空盘比海面小、退路少，预警稍微放长
    COOLDOWN_SCALE: 0.85,
    // 玩家手段①：雷炮（按 1，自动锁定 BOSS）
    CANNON_DMG: 30,
    CANNON_CD: 1.5,
    CANNON_RANGE: 38,
    // 玩家手段②：撞 BOSS（K 冲刺时翻倍，沿用怪物模式口径）
    RAM_BASE: 60,
    RAM_NITRO: 2,
    RAM_CD: 0.9,
    // 赋分制：BOSS 层不再 1 伤害 = 1 分（60 秒能打出 1000~2000 分，
    // 其他层只有 20~40 分，后面几层根本追不回来）。
    // 每 60 点伤害折 1 分，层末再按伤害排名给 SCORE_RANK。
    DMG_PER_POINT: 60,
    SCORE_RANK: [6, 3, 1],
    ARCH_COUNT: 3,          // 场边拱门（palace_gate_frame.glb，和别的层错开模型）
    POLE_COUNT: 8,          // 场边灯柱（复用 low_poly_street_light_pole.glb）
  },
  // ---- 第 5 层：棋盘落雷 · 躲雷 + 推人 ----
  // 2026-11-28 用户口径：改成 BOSS 模式「雷霆棋盘」那一套 —— 整层铺网格，
  // 每波随机点亮**一半**格子（红色地面预警），1.5 秒后整片落雷；
  // 站在亮格里会被劈，亮格之外安全；每波没被劈的人 +1 分、被劈的 0 分。
  // 这层没有货、不刷货，纯走位 + 互推。
  THUNDER: {
    LAYER: 4,                // 第 5 层（layerY=72、layerRadius=47）
    DURATION: 60,
    WAVE_FIRST: 2.4,         // 开场到第一波的间隔（给玩家认出场地的时间）
    WAVE_INTERVAL: 3.4,      // 每波间隔（1.5 秒预警 + 1.9 秒空档）
    GRID_COLS: 8,            // 赛场网格：8×8，约 11.8m 一格
    GRID_ROWS: 8,
    TELEGRAPH: 1.5,          // 红色预警时长（用户指定 1.5 秒）
    // 命中反馈：天梯没有血条，把伤害换成了「失控 + 击退 + 计次」
    STUN: 0.85,
    PUSH: 11,                // 从格子中心向外的水平冲量
    PUSH_LIFT: 1.8,
    SLOW: 1.4,
    // 视觉：沿用 BOSS_SKILLS.thunder 那套（fxLightningStrike + fxArcBolt）
    SKY_H: 9,
    SKY_SCALE: 2.3,
    HIT_FX_SCALE: 1.5,
    // 计分：每躲过一波 +1；层结束按被劈次数升序再给排名分
    SCORE_DODGE: 1,
    SCORE_RANK: [6, 3, 1],
    // 本层「互推」是核心玩法，船对船推力放大到 1.35 倍（公式仍在 mode.constrainBoat）
    PUSH_SCALE: 1.35,
    POLE_COUNT: 8,
    ARCH_COUNT: 3,          // 场边旗门（flag_gate.glb）
  },
  // ---- 第 6 层：塔防 · 杀怪竞速 ----
  // 用户口径（2026-11-25）：怪物模式那套小怪冲过来，各船用主炮打，
  // 谁打掉的多谁赢；有队伍就按队伍总分算。
  // 复用：BOSS_MINIONS（岩窟兽 / 冰霜企鹅 / 血魔 / 巨鲸鲨）+ 小怪走路&攻击动作
  //      + 赛艇主炮 BoatWeapons（J 键，弹道/过热/炮口特效全现成）。
  DEFENSE: {
    LAYER: 5,                // 第 6 层（layerY=90、layerRadius=41）
    DURATION: 75,
    WAVE_FIRST: 2.0,
    WAVE_INTERVAL: 6.0,
    MAX_ALIVE: 10,           // 同屏最多几只（再多主炮就成割草，看不出层次）
    SPAWN_R: 0.9,            // 出生在层半径 90% 的边缘圈
    // 血量压到原版 16%：岩窟兽 42 / 企鹅 35 / 血魔 72 / 巨鲸鲨 144。
    // 实测依据（2026-11-25）：默认艇单发 5 伤、0.18s 节奏（受 100 热上限 + 2.4s 过热压制，
    // 实际 ~9dps），原 32% 时一只岩窟兽要打满 9 秒，75 秒内根本打不出层次；
    // 16% 后常规艇（21~30 伤）2~4 发一只，新手艇 8~12 发，配合 6 秒一波刚好够抢。
    HP_MUL: 0.16,
    SPEED_MUL: 0.9,
    // 击杀积分（精英更值钱，鼓励先打大的）
    POINTS: { beast: 1, penguin: 1, blood: 2, whale_shark: 3 },
    // 每波解锁新怪种：前两波只有岩窟兽，之后逐层加压
    UNLOCK: { penguin: 3, blood: 5, whale_shark: 7 },
    RAM_DMG: 0.9,            // 撞怪伤害 = 船速 × 0.9（沿用怪物模式口径）
    HURT_STUN: 0.35,         // 被怪挠到：短暂失控 + 击退（天梯没血条，不扣血）
    HURT_PUSH: 6,
    RANGED_CD: 3.2,          // 血魔/巨鲸鲨的远程弹
    RANGED_SPEED: 24,
    RANGED_DMG: 1,           // 只用于飘字，不给玩家扣血
    SCORE_RANK: [6, 3, 1],
    POLE_COUNT: 6,
    ARCH_COUNT: 2,          // 场边拱门（shortcut_arch.glb，只留 2 座）
  },
  // ---- 第 7 层：缩圈 · 累计里程竞速 ----
  // 用户口径（2026-11-25）：圈一直缩，船在里面漂移/直线跑都算里程，
  // 谁（或哪队总和）跑得远谁赢；掉下去扣里程；圈缩到一定半径就停，别太狠。
  SHRINK: {
    LAYER: 6,                // 第 7 层（layerY=108、layerRadius=35）
    DURATION: 75,
    R0: 0.98,                // 起始安全圈 = 层半径 × 0.98（约 34.3m）
    R1: 16,                  // 终点半径：缩到这里就停（用户口径 35→16）
    SHRINK_TIME: 60,         // 60 秒匀速收完，最后 15 秒稳定小圈
    WALL_H: 7,               // 圈墙高度（淡青光幕，禁 AdditiveBlending）
    MIN_STEP: 0.02,          // 单帧位移小于它不计（抖动噪声）
    MAX_STEP: 6,             // 单帧位移大于它当作传送（重生/回写），不计里程
    OUT_GRACE: 1.6,          // 圈外停留多久掉下去（给一次回头的机会）
    FALL_PENALTY: 80,        // 掉下去扣的里程（米）
    RESPAWN_R: 0.55,         // 抓回来落在安全圈半径的 55%
    RESPAWN_INVULN: 1.2,
    AI_R: 0.62,              // AI 绕圈半径 = 安全圈 × 0.62
    AI_W: 0.5,               // AI 绕圈角速度（rad/s）
    AI_EDGE: 7,              // AI 距安全圈/平台边小于这个值就往塔心跑（顶速 25m/s 的刹车距离）
    SCORE_RANK: [6, 3, 1],
    POLE_COUNT: 6,
    ARCH_COUNT: 2,          // 场边石拱（canyon/arch.glb）
  },
  // ---- 第 8 层：云端射击馆（第一人称 · 固定射击台） ----
  // 用户口径（2026-12-06）：第一人称，人物并排站在固定射击台上抬头看天；
  // 星星/金桃/星核/炸弹从左右横飞，鼠标瞄准、左键/J 射击；命中加分，漏过不扣分；
  // 打中炸弹 -1 并把人往塔外震退，被震出射击台就掉下去 -10。
  // 计分：命中分封顶 HIT_CAP=12，层末再按命中分给 SCORE_RANK [6,3,1]。
  DROP: {
    LAYER: 7,                // 第 8 层（layerY=126、layerRadius=30）
    DURATION: 60,
    // 固定站位：所有人排成一条横线，面朝 -z（塔外），抬头看天
    STATION_Z: 27.6,         // 站位离塔心的 z 距离（平台半径 30，站在边缘内侧）
    STATION_GAP: 3.0,        // 相邻站位间距
    PAD_R: 1.4,              // 射击台视觉半径
    EYE_H: 3.0,              // 第一人称眼睛高度（人物 rig 放大 2.1 倍，取头部附近）
    AIM_PITCH: 0.24,         // 视角仰角（弧度，约 14°）
    // 射击
    FIRE_CD: 0.28,           // 射击冷却
    HIT_CAP: 12,             // 本层命中分上限
    // 子弹：命中以飞行中的子弹与目标碰撞为准（不再用鼠标点击点判定）
    BULLET_SPEED: 90,        // 子弹速度 m/s（留出能看清弹道的时间）
    BULLET_LIFE: 1.2,        // 子弹存活时间 s（约 180m 射程）
    BULLET_R: 0.45,          // 子弹碰撞半径（与目标 hitR 相加做扫掠判定）
    MUZZLE_OFFSET: 2.2,      // 枪口离眼睛的距离
    // 目标飞行
    SPAWN_X: 54,             // 从屏幕左右哪一侧飞进来
    SPAWN_Z_MIN: 50,         // 目标离站位的深度范围
    SPAWN_Z_MAX: 66,
    SPAWN_Y_MIN: 8,
    SPAWN_Y_MAX: 20,
    MAX_ITEMS: 8,            // 同屏最多几个目标
    SPAWN_INTERVAL: 1.0,     // 基础刷新间隔（实际按 RAMP 覆盖）
    // 目标种类：pts 命中分，size 视觉最大边（米），hitR 命中判定球半径
    TARGET: {
      buoy:   { pts: 1,  size: 2.8, hitR: 1.8 },
      crown:  { pts: 2,  size: 2.4, hitR: 1.6 },
      planet: { pts: 3,  size: 3.6, hitR: 2.3 },
      bomb:   { pts: -1, size: 2.2, hitR: 1.6 },
    },
    // 难度四档：速度 / 刷新间隔 / 炸弹占比 / 星核占比 / 上下浮动幅度
    RAMP: [
      { t: 0,  speed: [8, 12],  interval: 1.15, bomb: 0.10, planet: 0.05, bob: 0.0 },
      { t: 15, speed: [12, 16], interval: 1.00, bomb: 0.16, planet: 0.10, bob: 1.2 },
      { t: 30, speed: [15, 19], interval: 0.85, bomb: 0.20, planet: 0.16, bob: 2.0 },
      { t: 45, speed: [18, 24], interval: 0.70, bomb: 0.24, planet: 0.20, bob: 3.0 },
    ],
    // 炸弹震退：命中炸弹后沿塔外方向推一段，超过 FALL_R 就掉下去
    KNOCK_MIN: 2.0,
    KNOCK_MAX: 4.0,
    KNOCK_TIME: 0.32,
    FALL_R: 3.0,             // 被震出射击台这么远就坠落
    // 掉下平台与赛艇落水同口径：扣 10 分
    FALL_PENALTY: 10,
    RESPAWN_LOCK: 2.5,       // 复活锁 2.5 秒
    RESPAWN_STUN: 0.35,
    SCORE_RANK: [6, 3, 1],
    // 人物移动手感（第 8/9 层共用一套；第 8 层固定站桩，不用移动/跳跃/冲刺）
    FOOT_SPEED: 7.2,
    DASH_MUL: 1.9,
    DASH_TIME: 0.3,
    DASH_CD: 1.2,
    JUMP_VY: 7.9,
    GRAVITY: 18,
    // AI 开枪间隔
    AI_CD: [0.55, 1.25],
  },
  // ---- 第 9 层：断桥环跑（人物 · 普通追尾视角） ----
  // 用户口径（2026-12-05）：环形浮空跑道上跑圈；每 1/4 圈检查点 +1，整圈额外 +2；
  // 跑道用现有 GLB（栈道/旗门/旋转障碍）拼装，有缺口、旋转扫杆、伸缩板；
  // 掉下去与赛艇落水同口径 -10，播放坠落动画后再回上一个检查点。
  // 计分：跑动分（检查点 + 整圈）封顶 MOVE_CAP=12，层末再加 SCORE_RANK [6,3,1]，
  //      60 秒约 2.5~3 圈，整层 12~18 分，和其他层保持同一量级。
  BRIDGE: {
    LAYER: 8,                // 第 9 层（layerY=144、layerRadius=26）
    DURATION: 60,
    TRACK_R: 19.5,           // 跑道中心半径（外沿 22.3 < 平台 26）
    TRACK_W: 5.6,            // 跑道宽度
    CP_COUNT: 4,             // 每 1/4 圈一个检查点
    CP_R: 3.4,               // 检查点触发半径
    CP_SCORE: 1,             // 每个检查点 +1
    LAP_SCORE: 2,            // 整圈额外 +2
    MOVE_CAP: 12,            // 跑动分封顶（层末排名分另外算）
    GAP_ANGLES: [0.35, 1.75, 3.45, 5.05],
    GAP_HALF: 0.055,         // 缺口半角（约 1.1m）
    // 伸缩板：到点收起，掉下去一样算失误
    RETRACT: [
      { angle: 0.95, half: 0.075, period: 5.0, on: 3.2, phase: 0 },
      { angle: 4.30, half: 0.075, period: 5.0, on: 3.2, phase: 2.5 },
    ],
    MOVER_COUNT: 1,          // 场地中央一座四臂风车（GLB：rotating_obstacle）
    MOVER_SPEED: 0.7,        // 角速度（rad/s）
    MOVER_WIDTH: 0.7,        // 扇叶厚度（点到扇叶线段的命中判定）
    // 脚掌圆压在甲板上才算有支撑：缝隙/板外立刻无支撑，视觉与判定一致。
    FOOT_R: 0.12,
    // 掉落判定不设 snap 深度阈值、不设离板宽限（2026-12-07 定稿）：
    // 每帧只问「当前脚掌下方有没有甲板」，有板就站住/落地（跳跃后落回板上也站住），
    // 没板就真下坠到 KILL_DEPTH 再触发坠落。这是 Unity/Godot/UE 角色控制器通行做法。
    // 风车命中：沿扇叶旋转方向的切向冲量为主，少量向外分量把人推下跑道，
    // 命中不再立即判定掉落，交给重力 + Kill-plane 自然结算。
    MOVER_PUSH_TAN: 13,
    MOVER_PUSH_OUT: 3.5,
    MOVER_PUSH_UP: 1.4,
    MOVER_HIT_LOCK: 0.35,
    KILL_DEPTH: 2.5,         // 脚下没板时真实下坠，低于甲板这么深才触发坠落/复活
    // 掉下跑道与赛艇落水同口径：扣 10 分（用户 2026-12-05 要求统一）
    FALL_PENALTY: 10,
    RESPAWN_LOCK: 2.5,       // 坠落动画 + 复活保护（期间风车不再判定）
    RESPAWN_STUN: 0.45,      // 复活后的操作锁：只做短暂顿挫，不要长时间动不了
    SCORE_RANK: [6, 3, 1],
    FOOT_SPEED: 8.0,
    DASH_MUL: 1.85,
    DASH_TIME: 0.28,
    DASH_CD: 1.2,
    JUMP_VY: 7.9,
    GRAVITY: 18,
  },
  // ---- 第 10 层：加冕仪式（抢皇冠） ----
  // 用户口径（2026-11-26）：皇冠从塔顶落到绕塔 8m 的随机点，抢到后变慢、不能冲刺；
  // 每队一个 ±x 加冕区，在自家区里连续站 3 秒加冕一次 +8 分；
  // 被撞/泡泡命中会掉冠并弹开，掉平台本层边缘复活、皇冠留在原地。
  // 90 秒打满比加冕次数。排名分沿用 [6,3,1]。
  CROWN: {
    LAYER: 9,                // 第 10 层（layerY=162、layerRadius=22）
    DURATION: 90,
    SPAWN_R: 8,              // 皇冠落点绕塔半径
    PICK_R: 3.2,             // 拾取半径
    DROP_LOCK: 2,            // 掉冠后多久才能再次拾取
    SPAWN_LOCK: 1.5,         // 开场落地后多久可抢
    HOLD_SPEED: 0.78,        // 持冠极速倍率
    ZONE_X: 15,              // 加冕区中心 |x|
    ZONE_R: 4.5,             // 加冕区半径
    // 王座宫门相对加冕区中心再往外挪多少（2026-12-02：原来只有 3.4，
    // 门扇连同碰撞圆压在加冕区里，挡住皇冠放置位）。6.0 → 门中心 |x|=21，
    // 门扇圆心离区心约 6.2m，连 r=1.5 的碰撞体也完全落在区外；场地半径 22，门仍在盘内。
    GATE_OUTSET: 6.0,
    HOLD_TIME: 3,            // 连续站 3 秒
    SCORE_CROWN: 8,          // 每次加冕 +8
    RAM_MIN: 8,
    RAM_CD: 0.9,
    KNOCK: 8,                // 掉冠弹开距离
    BUBBLE_R: 5,
    BUBBLE_FUSE: 2.0,
    BUBBLE_CD: 2.5,
    ROTORS: 2,
    SCORE_RANK: [6, 3, 1],
    POLE_COUNT: 6,
  },
  // ---- 冲刺 / 过热 ----
  DASH_ENERGY_MAX: 100,

  DASH_COST: 25,
  DASH_REGEN: 15,
  DASH_BOOST: 26,
  DASH_THRESHOLD: 3,
  DASH_WINDOW: 3,
  OVERHEAT_TIME: 2,
  RAM_R: 5.2,
  RAM_MIN: 7,                  // 触发掉货的最小相对速度
  RAM_COOLDOWN: 0.8,
  RAM_DROP: [1, 2, 3],
  // ---- 推人下平台（新增：撞击除了掉货，还把对手往平台外推）----
  PUSH_BASE: 9,                // 基础水平冲量
  PUSH_PER_SPEED: 0.85,        // 每 1m/s 相对速度追加的冲量
  PUSH_MAX: 34,
  PUSH_LIFT: 3.2,              // 上抛分量：把人"顶飞"，更容易冲出边缘
  PUSH_INVULN: 1.0,            // 推飞后短暂免推，避免连撞卡在边界外
  // ---- 海面（2026-11-24）：第一层浮在竞技场那片水上 ----
  // 水面整块下移 6m：第一层玻璃盘顶面在 +0.3，往下看 6m 才是海面，
  // 既不会让浪打到玻璃上，又让"塔浮在水上"读得出来。数值直接喂给
  // Game 的 water.mesh.position.y（见 Game 构造函数天梯分支）。
  WATER_Y: -6,
  // ---- 每层天气：复用 WEATHERS（道具/竞速赛那套），10 层按顺序轮两轮 ----
  // 第一层用玩家在大厅选的天气，往上依次切换 —— 爬一层天就换一张脸。
  // 顺序 = WEATHERS 数组顺序（day → dusk → storm → blizzard → starry），
  // 不另写一份色板，天气那边调色改了天梯自动跟着变。
  // ---- 流程 ----
  COUNTDOWN: 3,
  INTRO_TIME: 4.5,
  CINEMA_TIME: 8,
  END_TIME: 3.5,
  // ---- 颜色主题：10 层从暖金到极光青，越爬天越"变脸"----
  LAYER_SKY: [
    0xffb26b, 0xff9f7d, 0xe88bb0, 0xc788d8, 0xa681ee,
    0x827df2, 0x5b7ff0, 0x3a92ea, 0x2fc5df, 0x2de2e6,
  ],
};

const clampLayer = (layer) => Math.max(0, Math.min(SKY_TOWER.LAYER_Y.length - 1, layer | 0));

/** 总层数 */
export const layerCount = () => SKY_TOWER.LAYER_Y.length;
/** 平台半径（带出厂校验，写错层数时能立刻发现） */
export function layerRadius(layer) { return SKY_TOWER.LAYER_R[clampLayer(layer)]; }
export function layerY(layer) { return SKY_TOWER.LAYER_Y[clampLayer(layer)]; }
/** 每层拾取半径：逐层递减 */
export function pickupRadius(layer) { return SKY_TOWER.PICKUP_R[clampLayer(layer)]; }

/**
 * 每层用哪套天气：从起始天气（大厅选的）开始，按 WEATHERS 顺序循环。
 * 10 层 × 5 种天气 = 每种天气刚好出现两轮，越往上"变脸"越频繁。
 * 不复制天气参数：返回的就是 WEATHERS 里的对象本身，天气调色改了天梯跟着变。
 */
export function weatherForLayer(layer, startId = 'day') {
  const idx = WEATHERS.findIndex((w) => w.id === startId);
  const base = idx < 0 ? 0 : idx;
  return WEATHERS[(base + Math.max(0, layer | 0)) % WEATHERS.length];
}

