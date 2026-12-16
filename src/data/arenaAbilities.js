// 竞技场（大乱斗）独立技能表 —— 与 PVE 的 HeroSkills.js 完全分离。
//
// 设计口径（2026-12-13 用户确认）：
// 1. 竞技场优先读本表；HeroSkills.js 继续只服务 PVE / 怪物模式，互不覆盖。
// 2. 本表数值是「PVP 直接数值」，不再走 pvpSkillsFor 的 PVE 系数换算。
// 3. 紫瞳在竞技场只保留 4 招（1~4 键）+ 大招；5/6 格已删除，PVE / 怪物 / 海克斯不受影响。
// 4. 本文件只做数据；运行时接入见 ArenaPvpMode（#buildSkills / #castArena / 指示器）。
// 5. AoE 口径（2026-12-13 用户确认，长期有效）：扇形 / 圆形 / 直线扫射类技能必须对范围内
//    全部敌方单位（敌方英雄 + 敌方小兵，建筑除外）逐一结算，不能只打最近一个；
//    单体弹道要在 hit 里显式写 pierce: false，并在 tip 说明「单体」。
//
// 字段说明：
// - cast.windup   前摇秒数：期间锁移动，动作播完才结算
// - cast.recover  后摇秒数：可被移动 / 下一个技能取消（走 A 手感来源）
// - cast.chargeMax 蓄力上限秒数（0 = 非蓄力技）：按住技能键蓄力，松手按比例结算
// - aim.mode      self | target | direction | ground
// - aim.shape     point | line | circle | cone
// - aim.requiresLock 是否必须右键锁定目标才能施放
// - aim.rangeMax  蓄力满时的射程上限（配合 cast.chargeMax）
// - aim.fan       { count, spread } 扇形散射：count 发、相邻夹角 spread 度
// - aim.dash      self 位移技的后退距离（米）
// - hit.resolve   instant（即时）| travel（弹道飞行）| delay（地面延迟）
// - hit.dmgMax    蓄力满时的伤害上限（和 hit.dmg 按 chargeK 线性插值）
// - hit.visual    'arrow' = 用真箭矢飞行体（弓手），否则用通用魔法弹
// - hit.combo     组合规则：consumeMark 消耗标记、bonusVsMarked 对被标记目标加伤、
//                 spreadRadius / spreadDmgRatio 命中后向周围扩散
// - cc / fallbackCc 主控制与无标记时的退化控制
// - cd           冷却秒数（T2 定稿：6 / 7 / 11 / 14）
// - clip         语义槽名，CharacterRig 按 characters.js 的 clips 映射到真实动画名
// - net          hostAuthoritative：命中由房主结算，客机只复现表现

/**
 * 紫瞳（shushi01）· 瑞兹式标记连招。
 * 连招口径：
 *   1 → 2   灵魂烙印 → 暗影过载：命中带标记者触发 4m 范围爆裂（瑞兹 EQ）
 *   1 → 3   灵魂烙印 → 符文禁锢：有标记变定身，无标记只减速（瑞兹 EW）
 *   1 → 3 → 2  定身后接 EQ，标记不被 W 消耗，可以继续打 Q
 */
const SHUSHI_SKILLS = [
  {
    id: 'soulBrand',
    key: '1',
    name: '灵魂烙印',
    type: 'target',
    cd: 6,
    cast: { windup: 0.3, recover: 0.35, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'target', shape: 'point', range: 12, indicator: 'target',
      requiresLock: true, // 用户口径：必须右键锁定才能放
    },
    hit: {
      resolve: 'instant', dmg: 45, dmgType: 'magic',
      mark: { name: 'soul', duration: 4 },
      markSpread: { radius: 4, duration: 4 },
    },
    clip: { windup: 'castSoulW', release: 'castSoulR', recover: null },
    // 指向性：自身聚气 → 目标脚下天光锁定柱 → 目标点暗影爆发（无飞行物 = 必中）
    // 用户口径 2026-12-13：竞技场禁用 fxMagicCircle（五芒星阵太丑），此后新角色也不得使用
    // D1（2026-12-15）技能签名层：element/trail/impact/residue + 元素主色
    fx: { element: 'shadow', cast: 'charDarkAura', lock: 'fxTrackBeam', trail: 'shadowTail', impact: 'charMagic2Fire', residue: 'shadowMist', tint: 0xc9a2ff },
    net: { hostAuthoritative: true, castId: true },
    color: 0x9b6bff,
    glyph: '☾',
    tip: '锁定目标挂灵魂烙印 4 秒，并向 4m 内敌人扩散',
  },
  {
    id: 'shadowOverload',
    key: '2',
    name: '暗影过载',
    type: 'skillshot',
    cd: 7,
    cast: { windup: 0.3, recover: 0.35, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'direction', shape: 'line', range: 11, width: 1.6, indicator: 'line',
    },
    hit: {
      // 真弹道：飞行中可被走位躲开；贯穿所有敌人
      resolve: 'travel', speed: 26, radius: 0.9, pierce: true, maxTargets: 99,
      dmg: 55, dmgType: 'magic',
      combo: {
        consumeMark: 'soul', bonusVsMarked: 0.4,
        spreadRadius: 4, spreadDmgRatio: 0.6,
      },
    },
    clip: { windup: 'castBoltW', release: 'castBoltR', recover: null },
    // 非指向直线：起手环绕符文 → 可躲的飞行暗影弹 → 命中点爆刺（视觉上必须先看到弹体）
    fx: { element: 'shadow', cast: 'charMagicOrbit2', trail: 'shadowTail', projectile: 'fxCosmicMist', impact: 'fxDark2', residue: 'shadowMist', tint: 0xc9a2ff },
    net: { hostAuthoritative: true, castId: true },
    color: 0x9b6bff,
    glyph: '✧',
    tip: '直线暗影弹 · 命中带标记者爆裂扩散 4m',
  },
  {
    id: 'runePrison',
    key: '3',
    name: '符文禁锢',
    type: 'target',
    cd: 11,
    cast: { windup: 0.3, recover: 0.35, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'target', shape: 'point', range: 10, indicator: 'target',
      requiresLock: true, // 用户口径：必须右键锁定才能放
    },
    hit: {
      resolve: 'instant', dmg: 40, dmgType: 'magic',
      // 标记不被消耗：定身后还能接 2 键打 EQ
      cc: { type: 'root', duration: 1.5, requiresMark: 'soul' },
      fallbackCc: { type: 'slow', amount: 0.3, duration: 1.5 },
    },
    clip: { windup: 'castPrisonW', release: 'castPrisonR', recover: null },
    // 指向性控制：目标脚下直接落暗影束缚（不做五芒星阵，已按用户口径禁用 fxMagicCircle）
    fx: { element: 'shadow', cast: 'charDarkAura', lock: 'fxTrackBeam', trail: 'shadowTail', impact: 'fxMagicDark', residue: 'shadowMist', tint: 0xc9a2ff },
    net: { hostAuthoritative: true, castId: true },
    color: 0x8a4dff,
    glyph: '✖',
    tip: '锁定目标 · 有烙印则定身 1.5 秒，否则减速 30%',
  },
  {
    id: 'doomField',
    key: '4',
    name: '厄运领域',
    type: 'ground',
    cd: 14,
    cast: { windup: 0.35, recover: 0.4, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'ground', shape: 'circle', range: 10, radius: 4, indicator: 'circle',
    },
    hit: {
      // 地面延迟：0.6 秒后结算，站在圈里的敌人可以走出去
      resolve: 'delay', delay: 0.6, radius: 4, maxTargets: 99,
      dmg: 60, dmgType: 'magic',
      cc: { type: 'slow', amount: 0.35, duration: 2 },
    },
    clip: { windup: 'castDoomW', release: 'castDoomR', recover: null },
    // 地面延迟：落点先亮符文进度圈（GroundIndicators），读满才炸；炸开是暗影爆刺
    fx: { element: 'shadow', cast: 'charMagicOrbit2', trail: 'shadowTail', impact: 'fxDark2', residue: 'shadowMist', tint: 0xb98bff },
    net: { hostAuthoritative: true, castId: true },
    color: 0xb98bff,
    glyph: '✺',
    tip: '鼠标落点延迟 0.6 秒爆发 · 半径 4m · 减速 35%',
  },
];

/**
 * 银凛（boy01）· 弓手：蓄力 / 散射 / 后跃 / 陷阱。
 *
 * 用户口径（2026-12-13 M2 确认）：
 * - 只保留 4 招（与紫瞳一致）+ 大招，5/6 格删除；PVE / 怪物 / 海克斯仍走 HeroSkills.js。
 * - 1 键蓄力直线箭：按住蓄力、松手射出（0~1.0s，伤害 45→110，长度 8→14m，不穿透）。
 * - 3 键后跃：向后位移 5.5m，落地小范围伤害 + 减速。
 * - 普攻弹道化：前摇 0.25s → 真箭矢飞行 → 命中帧结算（走 A 可取消后摇）。
 */
const BOY_SKILLS = [
  {
    id: 'chargeShot',
    key: '1',
    name: '贯日箭',
    type: 'skillshot',
    cd: 6,
    // 蓄力发生在「按住瞄准」阶段；松手后的 windup 只是离弦定格
    cast: { windup: 0.2, recover: 0.3, chargeMax: 1.0, lockMove: true },
    aim: {
      mode: 'direction', shape: 'line', range: 8, rangeMax: 14, width: 1.1,
      indicator: 'line',
    },
    hit: {
      resolve: 'travel', speed: 34, radius: 0.75, dmg: 45, dmgMax: 110,
      pierce: false, visual: 'arrow', dmgType: 'physical',
    },
    clip: { windup: 'arenaChargeHold', release: 'arenaChargeRelease', recover: null, speed: 1.0 },
    // 非指向直线：冰蓝聚弓 → 真箭矢飞行（带冰尾）→ 命中冰晶爆点 + 霜雾残留
    fx: { element: 'frost', cast: 'charArrow1', trail: 'frostTrail', impact: 'charLance3', residue: 'frostMist', tint: 0x9fe8ff },
    net: { hostAuthoritative: true, castId: true },
    color: 0x9fe8ff,
    glyph: '➶',
    tip: '按住蓄力 1 秒松手 · 伤害 45→110 · 射程 8→14m · 单体不穿透',
  },
  {
    id: 'fanShot',
    key: '2',
    name: '三连散射',
    type: 'skillshot',
    cd: 7,
    cast: { windup: 0.25, recover: 0.3, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'direction', shape: 'line', range: 10, width: 1.2,
      indicator: 'line', fan: { count: 3, spread: 12 },
    },
    hit: {
      // AoE（用户口径 2026-12-13）：扇形是范围技，3 支箭各自贯穿路径上的全部敌方单位，
      // 队伍模式下红队英雄和小兵一起吃伤害；建筑仍被 #isStructure 过滤。
      resolve: 'travel', speed: 30, radius: 0.7, dmg: 35,
      pierce: true, maxTargets: 99, visual: 'arrow', dmgType: 'physical',
    },
    clip: { windup: 'arenaFanShot', release: null, recover: null, speed: 1.0 },
    // 非指向扇形：三支冰箭各自飞行、贯穿扇形内所有敌人；命中冰碎而非通用火星
    fx: { element: 'frost', cast: 'charArrow1', trail: 'frostTrail', impact: 'fxIceShards', residue: 'frostMist', tint: 0x9fe8ff },
    net: { hostAuthoritative: true, castId: true },
    color: 0x9fe8ff,
    glyph: '⋔',
    tip: '扇形三箭（±12°）· 每支 35 · 命中扇区内全部敌方单位',
  },
  {
    id: 'backLeap',
    key: '3',
    name: '回身跃射',
    type: 'skillshot',
    cd: 10,
    cast: { windup: 0.15, recover: 0.25, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'point', range: 6, dash: 5.5, indicator: 'point',
    },
    hit: {
      // 落地才结算：后跃瞬间的落点圈读满 0.18s 才炸（纯近身惩罚，不追人）
      resolve: 'delay', delay: 0.18, radius: 2.2, dmg: 30, dmgType: 'physical',
      cc: { type: 'slow', amount: 0.3, duration: 1.5 },
    },
    clip: { windup: 'arenaBackLeap', release: null, recover: null, speed: 1.0 },
    // 自身位移：声爆起跳 → 落点冰雾（范围伤害 + 30% 减速）
    fx: { element: 'frost', cast: 'fxSonicBoom', trail: 'frostTrail', impact: 'fxIceMist', residue: 'frostMist', tint: 0x9fe8ff },
    net: { hostAuthoritative: true, castId: true },
    color: 0x9fe8ff,
    glyph: '⇤',
    tip: '后跃 5.5m · 落点 2.2m 范围 30 伤害 + 减速 30%',
  },
  {
    id: 'snareTrap',
    key: '4',
    name: '霜缚陷阱',
    type: 'ground',
    cd: 11,
    cast: { windup: 0.25, recover: 0.3, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'ground', shape: 'circle', range: 11, radius: 2.6, indicator: 'circle',
    },
    hit: {
      // 地面延迟：0.5 秒后结算，站在圈里的才吃伤害 + 减速
      resolve: 'delay', delay: 0.5, radius: 2.6, dmg: 30, dmgType: 'magic',
      cc: { type: 'slow', amount: 0.4, duration: 2 },
    },
    clip: { windup: 'arenaSnareTrap', release: null, recover: null, speed: 1.0 },
    // 地面延迟：落点符文进度圈读满 → 冰晶爆开（冰雾 + 碎冰）
    fx: { element: 'frost', cast: 'charSpear2', trail: 'frostTrail', impact: 'fxIceShards', residue: 'frostMist', tint: 0x9fe8ff },
    net: { hostAuthoritative: true, castId: true },
    color: 0x9fe8ff,
    glyph: '❄',
    tip: '鼠标落点延迟 0.5 秒 · 半径 2.6m · 30 伤害 + 减速 40% 2 秒',
  },
];

/**
 * 银凛的竞技场大招（陨星贯日）：2026-12-15 接入 Blender 重排的 2.4s 动作 arenaUltMeteor。
 * 动作拍点：0~0.9s 拉满弓对天蓄力 → 0.9s 松弦射出贯日巨箭 → 0.9~1.35s 箭离弦 → 1.35~2.4s 收弓。
 * 竞技场结算沿用大招通用口径（castAt 起手、hitAt 在自身周围 radius 内一次爆发），
 * 时长按动作拍点重新对齐（原来走 PVE ultBoy 4.2s：hitDelay 3.5、range 当半径 30m）。
 */
const BOY_ULT = {
  id: 'ultMeteorArrow',
  key: '0',
  name: '陨星贯日',
  clip: 'arenaUltMeteor',
  // 0.3s 横幅后起手；起手后 0.9s 命中帧（松弦瞬间）；总锁 1.5s（含 0.6s 收弓）
  castAt: 0.3, hitDelay: 0.9, duration: 1.5,
  ground: false, radius: 8, range: 24, dmg: 240, invuln: 1.0,
  cc: { type: 'root', duration: 1.5 },
  color: 0x8ffff0, fx: 'charArrow1', fxScale: 1.4,
  element: 'frost', trail: 'frostTrail', residue: 'frostMist', tint: 0x9fe8ff,
  fxLoop: 'charSylph15', loopLife: 1.8, loopScale: 0.45, loopColor: 0x8ffff0,
  // 拍点相对起手（castAt）：0.9s 松弦 → 1.25s 巨箭离弦
  slashBeats: [
    { at: 0.9, fx: 'charArrow1', color: 0xffd166, scale: 1.0 },
    { at: 1.25, fx: 'charArrow1', color: 0x8ffff0, scale: 1.2 },
  ],
  glyph: '✦',
  tip: '拉满弓 0.9 秒 · 自身 8m 范围 240 伤害 + 定身 1.5 秒',
};

/**
 * 樱桃（girl01）· 剑意连斩：越打越猛的近战刺客。
 *
 * 用户口径（2026-12-13 M3 确认）：
 * - 只保留 4 招 + 大招；1 键三段斩、2 键踏风突刺、3 键剑心守御、4 键剑意风暴、0 键万剑归宗。
 * - 「剑意」：普攻/技能命中叠 1 层（上限 3 层，4s 掉落），满层后下一次命中 ×1.4 并回 30 血。
 * - 三段斩：连按 1 出三段（横劈 → 上劈 → 旋身斩），第三段范围更大并击倒；连段期间不重新进 CD。
 * - AoE：三段斩第三段、踏风突刺路径、剑意风暴、万剑归宗都必须打范围内全部敌方单位。
 */
const GIRL_SKILLS = [
  {
    id: 'tripleSlash',
    key: '1',
    name: '三段斩',
    type: 'melee',
    cd: 6,
    cast: { windup: 0.12, recover: 0.16, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'cone', range: 2.7, indicator: 'point',
      // self + forward：朝面朝方向挥砍（同键连按出下一段）
      forward: true, dash: 0,
    },
    // 连段表：mul 是相对槽位伤害的倍率（槽位已含等级加成）；最后一段范围更大 + 击倒
    combo: {
      window: 1.2,
      stages: [
        { mul: 1.0, range: 2.7, arc: 150, clip: 'arenaTripleSlash1', speed: 1.0 },
        { mul: 1.12, range: 2.7, arc: 170, clip: 'arenaTripleSlash2', speed: 1.0 },
        { mul: 1.5, range: 3.0, arc: 210, clip: 'arenaTripleSlash3', speed: 1.0, knockdown: true },
      ],
    },
    hit: { resolve: 'melee', dmg: 40, dmgType: 'physical' },
    clip: { windup: 'arenaTripleSlash1', release: null, recover: null, speed: 1.0 },
    // 近战扇形（赤金剑意）：起手剑轨 → 命中斩击弧 + 赤金火星残留
    fx: { element: 'blade', cast: 'charSlash7', trail: 'bladeTail', impact: 'charSlash12', residue: 'bladeEmbers', tint: 0xffcf6b },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffb45a,
    glyph: '⚔',
    tip: '连按 1 出三段（40/45/60）· 第三段范围击倒 · 每段都可走位取消后摇',
  },
  {
    id: 'windDash',
    key: '2',
    name: '踏风突刺',
    type: 'dash',
    cd: 9,
    cast: { windup: 0.15, recover: 0.25, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'direction', shape: 'line', range: 6, width: 2.4, indicator: 'line', dash: 6,
    },
    hit: {
      // 突进路径 AoE：路径上全部敌方单位都吃 45，可穿兵位移
      resolve: 'instant', pierce: true, maxTargets: 99, dmg: 45, dmgType: 'physical',
    },
    clip: { windup: 'arenaWindDash', release: null, recover: null, speed: 1.0 },
    fx: { element: 'blade', cast: 'charS1Sword', trail: 'bladeTail', impact: 'charSlash2', residue: 'bladeEmbers', tint: 0xffcf6b },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffb45a,
    glyph: '⇢',
    tip: '朝鼠标突进 6m · 路径上全部敌人 45 伤害 · 可穿兵位移',
  },
  {
    id: 'swordGuard',
    key: '3',
    name: '剑心守御',
    type: 'guard',
    cd: 12,
    cast: { windup: 0.05, recover: 0.15, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'point', range: 3, indicator: 'point', forward: true, dash: 0,
    },
    // 伤害为零：纯防御技；格挡成功由 #applyDamage 读取 guard 配置结算
    hit: { resolve: 'guard', dmg: 0, dmgType: 'physical' },
    guard: { time: 0.6, reduction: 0.6, heal: 35, stacks: 2 },
    clip: { windup: 'arenaGuard', release: null, recover: null, speed: 1.0 },
    fx: { element: 'blade', cast: 'charHalo', trail: 'bladeTail', impact: 'charHalo2', residue: 'bladeEmbers', tint: 0xffcf6b },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffb45a,
    glyph: '⛨',
    tip: '0.6s 格挡：减伤 60% · 挡住回 35 血并直接叠 2 层剑意',
  },
  {
    id: 'swordStorm',
    key: '4',
    name: '剑意风暴',
    type: 'aoe',
    cd: 14,
    cast: { windup: 0.15, recover: 0.25, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'circle', range: 4.5, radius: 4.5,
      indicator: 'circle', forward: true, dash: 0,
    },
    hit: {
      // 自身圆形 AoE：0.18s 读条后对圈内全部敌方单位结算
      resolve: 'delay', delay: 0.18, radius: 4.5, dmg: 90, dmgType: 'physical',
      cc: { type: 'slow', amount: 0.3, duration: 1.5 },
    },
    clip: { windup: 'arenaBladeStorm', release: null, recover: null, speed: 1.0 },
    fx: { element: 'blade', cast: 'charS1Sword', trail: 'bladeTail', impact: 'charSlash2', residue: 'bladeEmbers', tint: 0xffcf6b },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffb45a,
    glyph: '✺',
    tip: '自身周围 4.5m · 0.18s 后 90 伤害 + 减速 30% · 打中全部敌人',
  },
];

/** 樱桃的竞技场大招（万剑归宗）：鼠标落点剑阵，1.3s 后爆发。 */
const GIRL_ULT = {
  id: 'ultWanJian',
  key: '0',
  name: '万剑归宗',
  clip: 'arenaUltWanJian',
  // 1.3s 内完成：0.3s 起跳蓄势 → 1.3s 万剑落下（伤害只结算这一次）
  castAt: 0.3, hitDelay: 1.0, duration: 1.1,
  ground: true, radius: 6, range: 12, dmg: 200, invuln: 0.8,
  color: 0xffb45a, fx: 'charSlash12', fxScale: 2.0,
  element: 'blade', trail: 'bladeTail', residue: 'bladeEmbers', tint: 0xffcf6b,
  fxLoop: 'fxSwordStorm', loopLife: 1.2, loopScale: 0.8, loopColor: 0xffcf6b,
  slashBeats: [
    { at: 0.45, fx: 'charSlash7', color: 0xffcf6b, scale: 0.9 },
    { at: 0.75, fx: 'charS1Sword', color: 0xff9a4a, scale: 1.0 },
    { at: 1.05, fx: 'charSlash3', color: 0xffd27a, scale: 0.95 },
  ],
  // AoE：落点 6m 内全部敌方单位 200 伤害 + 减速 40% 2s
  cc: { type: 'slow', amount: 0.4, duration: 2 },
  glyph: '⚔',
  tip: '鼠标落点 6m 剑阵 · 1.3s 后 200 伤害 + 减速 40% · 自身无敌 0.8s',
};

/**
 * 玲珑（yaoshi01，原「药师」）· 治疗护盾辅助。
 *
 * 用户口径（2026-12-13 M4 确认）：
 * - 定位：治疗 + 护盾辅助（伤害偏低、生存强）。
 * - 1 灵光弹（非指向弹道：命中队友治疗 / 命中敌人伤害）
 * - 2 翠光环（自身圆形：治疗队友 + 伤害敌人）
 * - 3 守护之环（自身 6m 内友方上护盾；指向队友的 UI 未做，先按群体护盾落地）
 * - 4 圣光束缚（鼠标落点延迟圈，定身）
 * - 0 万华回生：全队大治疗；自身无敌做成「护盾包围圈」（沿用 PVE 过量治疗护盾的读感）
 * - 治疗量在 PVP 收敛（约为 PVE 的 50%），并随技能等级小幅成长。
 */
const YAO_SKILLS = [
  {
    id: 'spiritBolt',
    key: '1',
    name: '灵光弹',
    type: 'skillshot',
    cd: 5,
    cast: { windup: 0.2, recover: 0.25, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'direction', shape: 'line', range: 11, width: 1.4, indicator: 'line',
    },
    hit: {
      // 双向弹道：先碰到的单位决定结果（队友回血 / 敌人掉血），不穿透
      resolve: 'travel', speed: 28, radius: 0.8, dmg: 40, dmgType: 'magic',
      heal: 90, healAllies: true, pierce: false,
    },
    clip: { windup: 'arenaSpiritBolt', release: null, recover: null, speed: 1.0 },
    fx: { element: 'holy', cast: 'charMagicLight', trail: 'holyTrail', impact: 'charCure1', residue: 'holyBloom', tint: 0x9dffd0 },
    net: { hostAuthoritative: true, castId: true },
    color: 0x6ff0b8,
    glyph: '✦',
    tip: '直线灵光弹 · 队友回 90 / 敌人掉 40 · 不穿透',
  },
  {
    id: 'verdantHalo',
    key: '2',
    name: '翠光环',
    type: 'aoe',
    cd: 8,
    cast: { windup: 0.15, recover: 0.25, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'circle', range: 4.5, radius: 4.5,
      indicator: 'circle', forward: true, dash: 0,
    },
    hit: {
      // 自身 AoE：圈内敌人吃伤害 + 减速，圈内队友（含自己）回血
      resolve: 'delay', delay: 0.18, radius: 4.5, dmg: 45, dmgType: 'magic',
      heal: 70, healAllies: true,
      cc: { type: 'slow', amount: 0.2, duration: 1.2 },
    },
    clip: { windup: 'arenaVerdantHalo', release: null, recover: null, speed: 1.0 },
    fx: { element: 'holy', cast: 'charCureAura4', trail: 'holyTrail', impact: 'charCure3', residue: 'holyBloom', tint: 0x9dffd0 },
    net: { hostAuthoritative: true, castId: true },
    color: 0x6ff0b8,
    glyph: '❀',
    tip: '自身 4.5m · 队友回 70 / 敌人 45 + 减速 20%',
  },
  {
    id: 'guardianShield',
    key: '3',
    name: '守护之环',
    type: 'shield',
    cd: 11,
    cast: { windup: 0.12, recover: 0.2, chargeMax: 0, lockMove: true },
    aim: {
      // 悬停单体大盾：按住 3 显示 10m 内友方选择环，松开给指到的友方上盾；
      // 没指到人就给自己（allyRadius 是鼠标落点到友方的吸附半径）
      mode: 'self', shape: 'circle', range: 10, radius: 10,
      indicator: 'circle', forward: true, dash: 0,
      pickAlly: true, allyRadius: 3.2,
    },
    // 纯护盾技：不造成伤害；护盾值在 release 里按等级成长结算
    hit: { resolve: 'shield', dmg: 0, dmgType: 'magic' },
    shield: { amount: 320, time: 4 },
    clip: { windup: 'arenaGuardianShield', release: null, recover: null, speed: 1.0 },
    fx: { element: 'holy', cast: 'charCure5', trail: 'holyTrail', impact: 'charHalo2', residue: 'holyBloom', tint: 0x6ff0b8 },
    net: { hostAuthoritative: true, castId: true },
    color: 0x6ff0b8,
    glyph: '⛨',
    tip: '指向 10m 内友方：320 护盾 4 秒（悬停选择，未指到则给自己）',
  },
  {
    id: 'holyBind',
    key: '4',
    name: '圣光束缚',
    type: 'ground',
    cd: 12,
    cast: { windup: 0.25, recover: 0.3, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'ground', shape: 'circle', range: 10, radius: 2.4, indicator: 'circle',
    },
    hit: {
      // 地面延迟：0.5s 后落圣光，圈内敌人吃伤害并被定身
      resolve: 'delay', delay: 0.5, radius: 2.4, dmg: 40, dmgType: 'magic',
      cc: { type: 'root', duration: 1.2 },
    },
    clip: { windup: 'arenaHolyBind', release: null, recover: null, speed: 1.0 },
    fx: { element: 'holy', cast: 'charMagicLight', trail: 'holyTrail', impact: 'charUltBlow3', residue: 'holyBloom', tint: 0x9dffd0 },
    net: { hostAuthoritative: true, castId: true },
    color: 0x6ff0b8,
    glyph: '✧',
    tip: '鼠标落点 0.5 秒 · 2.4m 内 40 伤害 + 定身 1.2 秒',
  },
];

/**
 * 玲珑的竞技场大招（万华回生）：全队大治疗。
 * 自身无敌做成「护盾包围圈」——施法瞬间套一层可见护盾，无敌时间绑在这层盾上，
 * 和 PVE 过量治疗护盾共用同一套读感（脚下/身周绿环）。
 */
const YAO_ULT = {
  id: 'ultThousandBloom',
  key: '0',
  name: '万华回生',
  clip: 'ultYaoShi',
  castAt: 0.5, hitDelay: 1.6, duration: 2.4,
  ground: false, radius: 8, heal: 320, selfShield: 260, shieldTime: 4,
  invuln: 1.2, dmg: 0,
  color: 0x6ff0b8, fx: 'charUltBlow3', fxScale: 1.8,
  element: 'holy', trail: 'holyTrail', residue: 'holyBloom', tint: 0x9dffd0,
  fxLoop: 'charCureAura4', loopLife: 2.4, loopScale: 0.7, loopColor: 0x6ff0b8,
  slashBeats: [
    { at: 0.5, fx: 'charCure1', color: 0x9dffd0, scale: 0.9 },
    { at: 1.0, fx: 'charCure3', color: 0x6ff0b8, scale: 1.0 },
    { at: 1.5, fx: 'charHozyo3', color: 0x6ff0b8, scale: 0.9 },
  ],
  glyph: '✿',
  tip: '8m 全队回 320 · 自身获得 260 护盾（无敌圈）4 秒',
};

/**
 * 磐盾（tank01）· 剑盾守护前排。
 *
 * 用户口径（2026-12-14）：守护 + 护盾；技能不得复用 BOSS 用过的 Effekseer。
 * 本表只用 charShieldDome (N_MagicShield) / charGuardRune (N_MagicHeal2) /
 * charMagicHeal (N_MagicHeal1) 三段素材，地面冲击由 three.js 晕染。
 * 四招：盾击（近战扇形）/ 破阵冲锋（位移）/ 铁壁（格挡）/ 震地（自身圆形）。
 * 2026-12-14：磐盾 7 段攻击动作已在 GLB 里整体提速约 1.6~1.9 倍（原来动作本身偏慢），
 * 这里的播放倍速按同比例下调，保持竞技场手感不变（原 attack 1.7 / attack4 1.9 / attack5 1.35）。
 */
const TANK_SKILLS = [
  {
    id: 'shieldBash',
    key: '1',
    name: '盾击',
    type: 'melee',
    cd: 6,
    cast: { windup: 0.16, recover: 0.3, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'cone', range: 2.9, indicator: 'point',
      forward: true, dash: 0,
    },
    hit: {
      resolve: 'melee', dmg: 45, dmgType: 'physical',
      cc: { type: 'slow', amount: 0.25, duration: 1.2 },
    },
    clip: { windup: 'arenaShieldBash', release: null, recover: null, speed: 1.0 },
    fx: { element: 'gold', cast: 'charShieldDome', trail: 'goldTail', impact: 'charMagicHeal', residue: 'goldDust', tint: 0xffd166 },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffd166,
    glyph: '⛨',
    tip: '盾面前撞 · 2.9m 扇形 45 伤害 · 减速 25% 1.2 秒',
  },
  {
    id: 'shieldCharge',
    key: '2',
    name: '破阵冲锋',
    type: 'dash',
    cd: 8,
    cast: { windup: 0.18, recover: 0.28, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'direction', shape: 'line', range: 6.5, width: 2.2,
      indicator: 'line', dash: 6.5,
    },
    hit: {
      // 突进路径 AoE：路径上全部敌方单位都吃 50，可穿兵位移
      resolve: 'instant', pierce: true, maxTargets: 99, dmg: 50, dmgType: 'physical',
      cc: { type: 'slow', amount: 0.3, duration: 1.5 },
    },
    clip: { windup: 'arenaShieldCharge', release: null, recover: null, speed: 1.0 },
    fx: { element: 'gold', cast: 'charMagicHeal', trail: 'goldTail', impact: 'charShieldDome', residue: 'goldDust', tint: 0xffd166 },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffd166,
    glyph: '➤',
    tip: '朝鼠标冲锋 6.5m · 路径全中 50 伤害 · 减速 30% 1.5 秒',
  },
  {
    id: 'ironBulwark',
    key: '3',
    name: '铁壁',
    type: 'guard',
    cd: 12,
    cast: { windup: 0.05, recover: 0.15, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'point', range: 3, indicator: 'point',
      forward: true, dash: 0,
    },
    hit: { resolve: 'guard', dmg: 0, dmgType: 'physical' },
    guard: { time: 0.7, reduction: 0.6, heal: 40, stacks: 2 },
    clip: { windup: 'arenaIronBulwark', release: null, recover: null, speed: 1.0 },
    fx: { element: 'gold', cast: 'charShieldDome', trail: 'goldTail', impact: 'charMagicHeal', residue: 'goldDust', tint: 0xffd166 },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffd166,
    glyph: '🛡',
    tip: '0.7 秒格挡：减伤 60% · 挡下回 40 血',
  },
  {
    id: 'earthShatter',
    key: '4',
    name: '震地盾砸',
    type: 'aoe',
    cd: 12,
    cast: { windup: 0.15, recover: 0.25, chargeMax: 0, lockMove: true },
    aim: {
      mode: 'self', shape: 'circle', range: 4.2, radius: 4.2,
      indicator: 'circle', forward: true, dash: 0,
    },
    hit: {
      // 自身圆形 AoE：0.25 秒读条后对圈内全部敌方单位结算
      resolve: 'delay', delay: 0.25, radius: 4.2, dmg: 70, dmgType: 'physical',
      cc: { type: 'slow', amount: 0.35, duration: 1.5 },
    },
    clip: { windup: 'arenaEarthShatter', release: null, recover: null, speed: 1.0 },
    fx: { element: 'gold', cast: 'charGuardRune', trail: 'goldTail', impact: 'charMagicHeal', residue: 'goldDust', tint: 0xffd166 },
    net: { hostAuthoritative: true, castId: true },
    color: 0xffd166,
    glyph: '◎',
    tip: '自身 4.2m · 0.25 秒后 70 伤害 + 减速 35% · 打中全部敌人',
  },
];

/** 磐盾的竞技场大招（铁壁擎天）：自身守护领域 + 大盾。
 *  2026-12-14 用户按新横幅素材改名：磐石壁垒 → 铁壁擎天（id `ultAegisBastion` 不动，联机快照按 id 认）。 */
const TANK_ULT = {
  id: 'ultAegisBastion',
  key: '0',
  name: '铁壁擎天',
  clip: 'ultTank', clipSpeed: 1.55,
  castAt: 0.5, hitDelay: 1.42, duration: 2.2,
  ground: false, radius: 7, range: 7, dmg: 160,
  // 2026-12-14 用户口径：护盾球太大把角色糊住了。改成金色紧凑护罩（1.35）+
  // 短时长，护盾值仍作为「无敌圈」结算，但不再是一颗罩满屏幕的绿球。
  selfShield: 300, shieldTime: 2.6, invuln: 1.2,
  shieldRadius: 1.35, shieldColor: 0xffd166,
  cc: { type: 'slow', amount: 0.5, duration: 2 },
  color: 0xffd166, fx: 'charGuardRune', fxScale: 0.45, fxY: 0.25,
  element: 'gold', trail: 'goldTail', residue: 'goldDust', tint: 0xffd166,
  // 守护领域地面圈：命中帧铺一层贴地金盘，标出 7m 领域范围（薄透，不挡角色）
  field: true, fieldRadius: 7, fieldTime: 2,
  slashBeats: [
    { at: 0.52, fx: 'slashRibbon', color: 0xffd166, scale: 0.55 },    // 第一段：裂甲横扫（金色剑轨）
    { at: 0.99, fx: 'charGuardRune', color: 0xffd166, scale: 0.3 },   // 第二段：盾击（脚下符文）
  ],
  glyph: '⛨',
  tip: '自身 7m 守护领域 · 160 伤害 + 减速 50% 2 秒 · 自身 300 护盾 2.6 秒',
};

/** 角色 → 竞技场技能集的注册表。后续新角色按同样结构追加。 */
export const ARENA_ABILITY_SETS = {
  shushi01: {
    characterId: 'shushi01',
    label: '紫瞳 · 瑞兹式标记连招',
    // 2026-12-13 用户口径：竞技场紫瞳只保留 4 个技能 + 大招（5/6 格删除）。
    // PVE / 怪物模式 / 海克斯模式仍走 HeroSkills.js 的 6 招，不受影响。
    replaceAll: true,
    skills: SHUSHI_SKILLS,
  },
  boy01: {
    characterId: 'boy01',
    label: '银凛 · 蓄力弓手',
    // 4 招 + 大招；5/6 格删除，PVE 六招不动
    replaceAll: true,
    skills: BOY_SKILLS,
    ult: BOY_ULT,
  },
  girl01: {
    characterId: 'girl01',
    label: '樱桃 · 剑意连斩',
    // 4 招 + 新大招「万剑归宗」；PVE 六招与 PVE 大招（雷狱一闪）都不动
    replaceAll: true,
    skills: GIRL_SKILLS,
    ult: GIRL_ULT,
  },
  yaoshi01: {
    characterId: 'yaoshi01',
    label: '玲珑 · 治疗护盾辅助',
    // 4 招 + 万华回生；PVE 六招与 PVE 大招不动
    replaceAll: true,
    skills: YAO_SKILLS,
    ult: YAO_ULT,
  },
  tank01: {
    characterId: 'tank01',
    label: '磐盾 · 剑盾守护前排',
    // 4 招 + 铁壁擎天；PVE 六招与 PVE 大招互不影响
    replaceAll: true,
    skills: TANK_SKILLS,
    ult: TANK_ULT,
  },
};

/** 取某角色的竞技场技能集（含 replaceAll 等装配开关）。 */
export function arenaSetFor(characterId) {
  return ARENA_ABILITY_SETS[characterId] || null;
}

/**
 * 取某角色在竞技场用的技能表。
 * 未迁移的角色返回 null：运行时继续回退到旧的 pvpSkillsFor。
 */
export function arenaSkillsFor(characterId) {
  return ARENA_ABILITY_SETS[characterId]?.skills || null;
}

/**
 * F 键通用技能「雪球突进」（Mark/Dash，ARAM 口径，2026-12-15 E1）：
 * - 不属于任何角色技能表，所有角色共用；不占 1~4/大招槽，不加新联机消息类型。
 * - 第一次按 F：朝鼠标方向丢直线雪球（16~18m，穿透小兵，只命中敌方英雄），
 *   命中挂 3s 雪球标记并造成小额伤害。
 * - 标记期间再按 F：冲向标记目标并停在目标身前 1.2m（不造成冲撞伤害）。
 * - 复用 arenaSkill（skillId:'snowball'）/ arenaDmg / arenaHp 三条既有通道。
 */
export const ARENA_SNOWBALL = {
  id: 'snowball',
  key: 'f',
  name: '雪球突进',
  cd: 12,
  markTime: 3,
  dashGap: 1.2,
  dashDur: 0.16,
  hit: {
    resolve: 'travel', speed: 26, radius: 0.85, dmg: 35, dmgType: 'magic',
    pierce: false, championOnly: true, mark: { name: 'snowball', duration: 3 },
  },
  aim: { mode: 'direction', shape: 'line', range: 17, width: 1.2, indicator: 'line' },
  fx: {
    element: 'frost', cast: 'fxIceMist', trail: 'frostTrail',
    impact: 'fxIceShards', residue: 'frostMist', tint: 0xeaf8ff,
  },
  color: 0x9fe8ff,
  glyph: '❄',
  tip: '按 F 丢雪球（直线 17m，穿兵只打英雄）· 命中挂 3s 标记 · 再按 F 冲到目标身前 1.2m',
};

/** 按技能 id 取单招（给探针 / 调试面板用，避免各处重复 find）。 */
export function arenaAbilityById(characterId, abilityId) {
  return arenaSkillsFor(characterId)?.find((s) => s.id === abilityId) || null;
}
