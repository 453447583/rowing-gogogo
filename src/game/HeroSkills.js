// 下车角色六招技能：1-6 键。J 连斩 / K 圣光术保持原样。
//
// 约定：
// - 女角色六招（含 ranged）特效起点都取「剑尖世界坐标」，由 CharacterRig#getSwordTip() 提供；
//   发射方向取「握柄 → 剑尖」的水平投影（CharacterRig#getSwordDirection()），
//   命中点固定在 BOSS 身上；不再从角色胸口 / 相机 / 隐藏船位凭空发出。
// - 男角色六招从弓弦搭箭位发出（CharacterRig#getBowString()），方向直瞄 BOSS。
// - 每招都有 Effekseer（主演出）+ SkillFx 的 three.js 粒子（命中反馈）。
// - invuln > 0 的招在释放瞬间给角色无敌，用来挑了 5/6 两招。
//
// 2026-12-03 近战重做（用户口径）：
// - 招式以近战骨骼动作为主，全部来自 Blender 在同一套骨架上派生的真动作片段
//   （slash_double / slash_overhead / slash_horizontal / slash_leap / slash_combo4）。
// - 特效避开 BOSS 48 招高频占用的 fxFireBurst×8 / fxHoly1×7 / fxFireBand×5 /
//   fxClawSlash×5，只用零重合池 fxSwordStorm / fxIceShards / fxLightningStrike /
//   fxMagicCircle / fxThunderRing / fxCosmicMist / fxScaleRain / fxMonsterRoar，
//   或低频（BOSS 各 1 次）fxSword1 / fxFireRune / fxBenediction。
// - 第 2 招「裂地剑气」只允许正前方 ±25° 命中，BOSS 不在正面就放空。

export const HERO_SKILLS = [
  {
    id: 'moonSlash', key: '1', name: '双月连斩', type: 'melee',
    clip: 'slashDouble', fx: 'charBlow6', hitFx: 'charSlash12',
    fxScale: 0.55, hitFxScale: 0.55,
    dmg: 30, cd: 4, range: 10, arc: 100, color: 0xffcf6b, glyph: '⚔',
    hitStop: 0.034, shake: 0.3, recoil: 0.12,
    // 连砍两刀：两段伤害，间隔由 BossMode 按 multiHit 结算
    multiHit: 2, beatAt: 0.20, hitGap: 0.84, fx2: 'charSlash7',
    tip: '剑连砍两刀 · 两段前方扇形',
  },
  {
    id: 'earthCleave', key: '2', name: '裂地剑气', type: 'melee',
    clip: 'attackSword', fx: 'charUltBlow9', hitFx: 'charUltBlow5',
    fxScale: 1.0, hitFxScale: 0.85,
    dmg: 46, cd: 6, range: 18, arc: 50, color: 0x9fe8ff, glyph: '✂',
    hitStop: 0.067, shake: 0.5, recoil: 0.22,
    // 严格前方判定：只认剑尖方向 ±25°，BOSS 不在正面直接放空（不位移、不结算）
    frontOnly: true, frontArc: 50, groundWave: true,
    tip: '双手上劈 · 剑气只走正前方，BOSS 不在正面就放空',
  },
  {
    id: 'sweepStorm', key: '3', name: '横扫千军', type: 'melee',
    clip: 'slashHorizontal', fx: 'charUltBlow1', hitFx: 'charRadial',
    fxScale: 0.95, hitFxScale: 1.0,
    dmg: 34, cd: 5, range: 12, arc: 160, color: 0xbfa8ff, glyph: '〰',
    hitStop: 0.067, shake: 0.55, recoil: 0.25,
    // 命中 BOSS：重伤 3s（塌翼 + 头颈低垂新形态，承伤 ×1.35）
    heavyWound: 3,
    tip: '大幅横劈 · 前方 160° 大扇形 · 重伤 BOSS 3 秒',
  },
  {
    id: 'thunderRush', key: '4', name: '雷光突进', type: 'melee',
    clip: 'slashDash', fx: 'charUltThunder2', hitFx: 'fxThunderRing',
    fxScale: 0.9, hitFxScale: 0.7,
    dmg: 30, cd: 5, range: 20, arc: 80, color: 0x9ad8ff, glyph: '⚡',
    hitStop: 0.083, shake: 0.6, recoil: 0.3,
    // 瞬移到 BOSS 身前 3m 再劈，短无敌防落地瞬间被贴地技能反打
    dashToBoss: 3, invuln: 0.35,
    tip: '瞬移到 BOSS 面前雷斩 · 短无敌',
  },
  {
    id: 'starFall', key: '5', name: '星陨跳斩', type: 'melee',
    clip: 'slashLeap', fx: 'charGohlem5', hitFx: 'charHalo',
    fxScale: 1.15, hitFxScale: 1.0,
    dmg: 42, cd: 8, range: 11, arc: 120, color: 0xffd166, glyph: '✦',
    hitStop: 0.117, shake: 0.85, recoil: 0.35,
    // 跃起下劈：起跳高度额外加成，落地 8m 范围冲击
    leap: true, landRadius: 8, invuln: 0.6,
    // 命中 BOSS：挑飞 1.4s / 离地 5m（hopY 真抬 group，不是只摆姿势）
    launch: 1.4, launchHeight: 5,
    tip: '跃起空中下劈 · 落地 8m 冲击 · 挑飞 BOSS 离地',
  },
  {
    id: 'bladeDance', key: '6', name: '四象剑舞', type: 'melee',
    clip: 'comboBackhand', fx: 'charUltBlow11', hitFx: 'charUltBlow13',
    fxScale: 1.2, hitFxScale: 1.1,
    dmg: 96, cd: 14, range: 13, arc: 140, color: 0xffd166, glyph: '✹',
    hitStops:  [0.05, 0.067, 0.083, 0.15],
    shakes:    [0.4, 0.5, 0.6, 1.0],
    recoils:   [0.15, 0.22, 0.3, 0.5],
    finisherStagger: 20,
    // 2026-12-05：旧的 slash_combo4 是同一段动作重复四刀，用户明确要求换掉。
    // 现在四刀各播一段 Blender 从真动作裁出的短 clip，骨骼轮廓完全不同。
    comboClips: ['comboBackhand', 'comboOverhead', 'comboSpin', 'comboLeap'],
    // 飞到 BOSS 面前连劈 4 刀，每刀不同动作 + 不同特效 + 不同粒子色
    multiHit: 4, hitGap: 0.42, dashToBoss: 3.4, invuln: 1.4,
    comboFx: ['charS1MagmaAura', 'charUltBlow13', 'charUltBlow7', 'charUltBlow11'],
    comboColors: [0x9fe8ff, 0xbfa8ff, 0x9fe8ff, 0xffd166],
    tip: '飞到 BOSS 面前四连斩 · 四段不同骨骼动作 · 每刀不同特效 · 无敌 1.4s',
  },
];

/**
 * 男角色（银凛）专用：白羽金弓 · 六招全远程箭矢。
 * 特效起点由 CharacterRig#getBowString() 提供（弓弦搭箭位），命中点固定在 BOSS 身上。
 * 1/2 是速射连珠与贯穿箭，3/4 元素箭，5/6 跃起大招带无敌 —— 与女角色近战六招互不干扰。
 */
export const HERO_BOW_SKILLS = [
  {
    id: 'swiftShot', key: '1', name: '连珠箭', type: 'ranged',
    clip: 'attack', fx: 'charArrow1', hitFx: 'fxPartsHit1',
    fxScale: 0.4, hitFxScale: 0.45,
    dmg: 24, cd: 2.5, range: 22, color: 0xffd166, glyph: '➶',
    arrow: { color: 'gold', variant: 'triple' }, // 三连金箭 · 爆伤快速（真实箭矢飞行体）
    tip: '弓弦速射 · 远程单体',
  },
  {
    id: 'pierceShot', key: '2', name: '贯穿箭', type: 'ranged',
    clip: 'attack2', beatAt: 0.44, fx: 'charSpear2', hitFx: 'charLance3',
    fxScale: 0.5, hitFxScale: 0.55,
    dmg: 30, cd: 4, range: 26, color: 0x9ad8ff, glyph: '➹',
    arrow: { color: 'cyan', variant: 'spear' }, // 青色贯穿投枪 · 直线飞行
    tip: '蓄力贯穿 · 远程直线',
  },
  {
    id: 'flameArrow', key: '3', name: '烈焰箭', type: 'ranged',
    clip: 'attack3', fx: 'charFlame', hitFx: 'fxFireBurst',
    fxScale: 0.7, hitFxScale: 0.7,
    dmg: 26, cd: 3, range: 24, color: 0xff8a33, glyph: '✹',
    arrow: { color: 'orange', variant: 'single' }, // 橙色火矢 · 星火拖尾
    tip: '火箭爆燃 · 远程单体',
  },
  {
    id: 'frostArrow', key: '4', name: '寒霜箭', type: 'ranged',
    clip: 'attack', beatAt: 0.18, fx: 'charUltBlow3B', hitFx: 'fxIceShards',
    fxScale: 0.9, hitFxScale: 0.65,
    dmg: 20, cd: 8, range: 20, slow: 2.5, color: 0x9fe8ff, glyph: '❄',
    arrow: { color: 'white', variant: 'single' }, // 白羽箭 · 雪花拖尾（减速）
    // 命中 BOSS：冰封 2s（Boss.freeze 冰壳 + root/silence + 冰柱），见 BossMode#castBowSkill
    freeze: 2,
    tip: '霜箭冰封 BOSS 2 秒 · 远程范围',
  },
  {
    id: 'starfall', key: '5', name: '星陨箭', type: 'ranged',
    clip: 'attack4', castAt: 0.5, fx: 'charSylph15', hitFx: 'fxHoly1',
    fxScale: 0.8, hitFxScale: 1.0,
    dmg: 56, cd: 12, range: 30, invuln: 1.2, leap: true, color: 0xffd166, glyph: '✦',
    beam: { color: 0xffd166, duration: 0.9, width: 1.1 }, // 大招光束：拉弓后光柱直射 BOSS
    tip: '跃起天箭 · 释放时无敌 1.2s',
  },
  {
    id: 'shadowArrow', key: '6', name: '影袭箭', type: 'ranged',
    clip: 'attack6', beatAt: 0.36, fx: 'charUltBlow7', hitFx: 'charUltBlow13',
    fxScale: 1.2, hitFxScale: 1.15,
    dmg: 34, cd: 7, range: 24, invuln: 0.8, color: 0xc86bff, glyph: '◆',
    arrow: { color: 'purple', variant: 'single' }, // 紫晶箭 · 毒泡拖尾
    dotDps: 12, dotTime: 3, poisonPool: true,       // 毒素 DoT + 地面毒池
    tip: '立姿暗箭 · 释放时无敌 0.8s',
  },
];

/**
 * 第三角色「玲珑」专用：法杖辅助 · 六键全套。
 * 定位：奶妈为主 —— 1 单体自疗 / 2 全队治疗，3~5 法术防身，
 * 6 键圣光裁决：杖尖射出光束命中 BOSS，高伤但 CD 长。
 * 2026-12-05：六招动作全部换成 Blender 裁出的 0.65~1.1s 短 clip；
 * 治疗落在被治疗者身上（脚底法阵 + 身上绿光环），联机血量由房主权威结算。
 */
export const HERO_STAFF_SKILLS = [
  {
    id: 'selfHeal', key: '1', name: '回春术', type: 'heal',
    clip: 'staffPulse', fx: 'fxMagic1Water', heal: 55, cd: 5.5,
    color: 0x6ff0b8, glyph: '✚', fxColor: 0x6ff0b8,
    tip: '短促抬杖自疗 · 身上绿色法阵光环 · 联机自己回血',
  },
  {
    id: 'partyHeal', key: '2', name: '群体治愈', type: 'heal',
    clip: 'staffBlossom', fx: 'fxMagic2Holy', heal: 50, cd: 11, party: true,
    color: 0x6ff0b8, glyph: '✛', fxColor: 0x6ff0b8,
    tip: '全队回血 · 每位队友脚下绿色传送法阵 + 身上光环',
  },
  {
    id: 'arcaneBolt', key: '3', name: '灵光弹', type: 'magic',
    // clip 用 characters.js 的语义槽名；2026-12-05 改为 Blender 裁出的 0.67s 短动作
    clip: 'staffFlick', fx: 'charMagicLight', fx2: 'charCure3', hitFx: 'charCure5',
    fxScale: 0.5, hitFxScale: 0.5,
    dmg: 26, cd: 2.4, range: 22, color: 0x6ff0b8, glyph: '✧',
    hitStop: 0.034, shake: 0.3, recoil: 0.12,
    // 命中 BOSS：虚弱 4s（bossStatus.vulnerable → 承伤 ×1.25）
    weaken: 4,
    beatPct: 0.38,
    tip: '杖尖翠光弹 + 圣光爆点 · 虚弱 BOSS 4 秒',
  },
  {
    id: 'fireball', key: '4', name: '炽焰球', type: 'magic',
    clip: 'staffFlick', fx: 'charFlame', fx2: 'charFire1', hitFx: 'charMagicFire',
    fxScale: 0.7, hitFxScale: 0.7,
    dmg: 32, cd: 4, range: 20, color: 0xff8a33, glyph: '✹',
    hitStop: 0.05, shake: 0.4, recoil: 0.16,
    beatPct: 0.4,
    tip: '杖尖火球 + 冰晶碎屑双层特效 · 命中爆裂',
  },
  {
    id: 'holyNova', key: '5', name: '翠光环', type: 'magic',
    clip: 'staffSweep', fx: 'charUltThunder1', fx2: 'charCure5', hitFx: 'charUltBlow5B',
    fxScale: 1.0, hitFxScale: 1.1,
    dmg: 36, cd: 7, range: 18, arc: 160, color: 0x6ff0b8, glyph: '❋',
    hitStop: 0.067, shake: 0.5, recoil: 0.22,
    // 命中 BOSS：沉默 3s（bossStatus.silence → Boss.status.silence，BOSS 无法起技能）
    silenceBoss: 3,
    beatPct: 0.42,
    tip: '翠绿法阵 + 圣光环 · 大范围冲击 · 沉默 BOSS 3 秒',
  },
  {
    id: 'judgmentBeam', key: '6', name: '圣光裁决', type: 'beam',
    clip: 'staffSmite', fx: 'charHozyo5', hitFx: 'charUltBlow3',
    fxScale: 0.7, hitFxScale: 1.3,
    dmg: 112, cd: 16, range: 30, invuln: 1.2, color: 0x6ff0b8, glyph: '✦',
    beam: { color: 0x6ff0b8, duration: 1.1, width: 1.6 },
    // 命中 BOSS：虚弱 5s（与 3 键同源，大招窗口更长）
    weaken: 5,
    tip: '翠绿圣光柱 · 高伤 · 虚弱 BOSS 5 秒 · 无敌 1.2s',
  },
];

/**
 * 第四角色「术士」专用：暗影输出 · 六键全伤害。
 *
 * 特效严格用 Effects.js 里 2026-12-06 为术士预留的池子，不另找素材：
 *   charFire1(T1_Fire1) / charFire5(T1_Fire5) / charDark1(T1_Dark1)
 *   charMagicFire(N_MagicFire1) / charMagic2Fire(M_Magic2Fire)
 *   武器光效 charMagicOrbit2(T1_Magic2) / charDarkAura(T1_Dark2)
 * 动作全部来自用户给的 16 段真骨骼素材（见 characters.js 的 shushi01.clips）。
 *
 * 1/2 是单手魔法、3 是 4.27s 长吟唱（beatAt 延后到 0.55s）、
 * 4/5 是杖刃近战、6 是「格挡待机」动作触发的暗影新星（0.4s 后脚下爆发）。
 */
export const HERO_WARLOCK_SKILLS = [
  {
    id: 'shadowBolt', key: '1', name: '暗影弹', type: 'magic',
    clip: 'shadowBolt', fx: 'charDark1', fx2: 'charMagicFire', hitFx: 'fxDark2',
    fxScale: 0.6, hitFxScale: 0.55,
    dmg: 30, cd: 2.6, range: 24, color: 0x9b6bff, glyph: '☾',
    hitStop: 0.034, shake: 0.3, recoil: 0.12,
    sparkColor: 0x9b6bff, coneVisual: 'blood',
    // 暗影飞行体：Effekseer 光球从杖尖飞到 BOSS，伤害仍在命中帧结算。
    beatPct: 0.24,
    projectile: { body: 'fxCosmicMist', color: 0x9b6bff, scale: 0.2 },
    tip: '杖尖暗影弹 · 远程单体',
  },
  {
    id: 'soulBurn', key: '2', name: '燃魂术', type: 'magic',
    clip: 'soulBurn', fx: 'charFire1', fx2: 'charMagic2Fire', hitFx: 'charFire5',
    fxScale: 0.7, hitFxScale: 0.65,
    dmg: 28, cd: 4.2, range: 22, color: 0xff6a3d, glyph: '♨',
    hitStop: 0.05, shake: 0.4, recoil: 0.16,
    // 命中 BOSS：虚弱 4s（承伤 ×1.25）
    weaken: 4,
    sparkColor: 0xff6a3d, coneVisual: 'fire',
    beatPct: 0.26,
    projectile: { body: 'fxCosmicMist', color: 0xff6a3d, scale: 0.22 },
    tip: '灵魂火 · 命中虚弱 BOSS 4 秒',
  },
  {
    id: 'curseField', key: '3', name: '厄运诅咒', type: 'magic',
    clip: 'curseField', fx: 'charMagic2Fire', fx2: 'charDarkAura', hitFx: 'charDark1',
    fxScale: 1.0, hitFxScale: 1.0,
    dmg: 46, cd: 9, range: 20, arc: 160, color: 0x9b5cff, glyph: '✖',
    hitStop: 0.067, shake: 0.55, recoil: 0.22,
    // 2026-12-10 Blender 重做：attack3 的 4.27s 长吟唱压成 1.33s 短吟唱，
    // 0.96s 顿杖释放；endPolicy auto 让整段短动作播完再收势。
    beatPct: 0.72, endPolicy: 'auto',
    // 命中 BOSS：沉默 2.5s
    silenceBoss: 2.5,
    sparkColor: 0x9b5cff, coneVisual: 'blood',
    tip: '短吟唱暗影领域 · 大范围 · 沉默 BOSS 2.5 秒',
  },
  {
    id: 'staffCleave', key: '4', name: '杖刃横扫', type: 'magic',
    clip: 'staffCleave', fx: 'charFire5', fx2: 'charDark1', hitFx: 'charMagicFire',
    fxScale: 0.85, hitFxScale: 0.8,
    // 2026-12-08：术士是远程职业，4/5 从近战改成中距魔法斩，只改判定距离，不动伤害/CD。
    dmg: 38, cd: 5, range: 20, arc: 140, color: 0xff8a33, glyph: '⚔',
    hitStop: 0.067, shake: 0.55, recoil: 0.25,
    heavyWound: 2.5,
    sparkColor: 0xff7a3d, coneVisual: 'fire',
    beatPct: 0.5, recoverPct: 0.7,
    tip: '大剑挥砍动作化作杖刃横扫 · 重伤 BOSS 2.5 秒',
  },
  {
    id: 'emberSweep', key: '5', name: '业火挥击', type: 'magic',
    clip: 'emberSweep', fx: 'charMagicFire', fx2: 'charFire1', hitFx: 'charFire5',
    fxScale: 0.9, hitFxScale: 0.9,
    dmg: 44, cd: 6.5, range: 22, arc: 120, color: 0xff5a3d, glyph: '✹',
    hitStop: 0.083, shake: 0.6, recoil: 0.28,
    sparkColor: 0xff5a3d, coneVisual: 'fire',
    beatPct: 0.45, recoverPct: 0.7,
    tip: '火炬挥击动作 · 前方烈焰重击',
  },
  {
    id: 'shadowNova', key: '6', name: '暗影新星', type: 'magic',
    clip: 'shadowNova', fx: 'charDarkAura', fx2: 'charMagic2Fire', hitFx: 'charDark1',
    fxScale: 1.15, hitFxScale: 1.15,
    dmg: 74, cd: 14, range: 16, arc: 360, color: 0x8a4dff, glyph: '✺',
    hitStop: 0.117, shake: 0.9, recoil: 0.3,
    // 格挡待机 0.4s 后脚下暗影爆发；释放瞬间短无敌。
    // guard：0.4s 内被 BOSS 命中则格挡成功，新星伤害 ×1.5、半径 ×1.4。
    beatAt: 0.4, nova: true, invuln: 1.2, guard: 0.4, recoverPct: 0.45,
    finisherStagger: 18,
    sparkColor: 0x8a4dff, novaWave: 'blood',
    tip: '格挡反击 · 0.4 秒内被命中则强化暗影新星 · 无敌 1.2 秒',
  },
];

/**
 * 第五角色「磐盾」：守护前排 · 剑盾。
 *
 * 2026-12-14 正式启用（用户口径：守护 + 护盾；技能不得复用 BOSS 用过的 Effekseer）。
 * 特效全部走素材库里 BOSS 与其它角色都没用过的三段：
 *   charShieldDome (N_MagicShield) / charGuardRune (N_MagicHeal2) /
 *   charMagicHeal (N_MagicHeal1，此前注册但零引用) + slashRibbon（剑轨）。
 * 地面冲击波用 SkillFx 的 three.js 圆环补一层，不借 BOSS 的 fxShockwave。
 *
 * 动作只用 characters.js 里已有的 attack~attack6 / guard / attackSword；
 * 盾系招式 origin:'shield' 让特效从盾面而不是剑尖发出。
 */
export const HERO_TANK_SKILLS = [
  {
    id: 'tankShieldBash', key: '1', name: '盾击', type: 'melee',
    clip: 'attack', origin: 'shield',
    fx: 'charShieldDome', hitFx: 'charMagicHeal', fxScale: 0.45, hitFxScale: 0.55,
    dmg: 34, cd: 4.5, range: 7, arc: 110, color: 0xffd166, fxColor: 0xffd166, glyph: '⛨',
    hitStop: 0.034, shake: 0.3, recoil: 0.14,
    weaken: 4, coneVisual: 'holy',
    tip: '盾面前撞 · 7m 扇形 · 虚弱 BOSS 4 秒',
  },
  {
    id: 'tankCleave', key: '2', name: '裂甲横扫', type: 'melee',
    clip: 'attack2', origin: 'sword',
    fx: 'slashRibbon', hitFx: 'charMagicHeal', fxScale: 0.5, hitFxScale: 0.6,
    dmg: 44, cd: 6.5, range: 13, arc: 160, color: 0xffb347, fxColor: 0xffb347, glyph: '⚔',
    hitStop: 0.067, shake: 0.5, recoil: 0.22,
    heavyWound: 3, coneVisual: 'holy',
    tip: '重剑横扫 · 13m 大扇形 · 重伤 BOSS 3 秒',
  },
  {
    id: 'tankBulwark', key: '3', name: '铁壁', type: 'guard',
    clip: 'guard', origin: 'shield',
    fx: 'charShieldDome', hitFx: 'charShieldDome', fxScale: 0.55, hitFxScale: 0.4,
    dmg: 0, cd: 11, range: 12, color: 0xffd166, fxColor: 0xffd166, glyph: '🛡',
    hitStop: 0.02, shake: 0.12,
    invuln: 1.0, guard: 1.0,
    tip: '举盾格挡 · 1 秒无敌 · 格挡窗口 1 秒',
  },
  {
    id: 'tankCharge', key: '4', name: '破阵冲锋', type: 'melee',
    clip: 'attack4', origin: 'shield',
    fx: 'charMagicHeal', hitFx: 'charShieldDome', fxScale: 0.55, hitFxScale: 0.6,
    dmg: 52, cd: 8, range: 18, arc: 70, color: 0xffd166, fxColor: 0xffd166, glyph: '➤',
    hitStop: 0.083, shake: 0.6, recoil: 0.3,
    dashToBoss: 3.6, invuln: 0.35, launch: 1.0, launchHeight: 1.8,
    coneVisual: 'holy',
    tip: '持盾冲锋 · 撞飞 BOSS 1 秒 · 冲锋短无敌',
  },
  {
    id: 'tankQuake', key: '5', name: '震地盾砸', type: 'magic',
    clip: 'attack5', origin: 'shield',
    fx: 'charGuardRune', hitFx: 'charMagicHeal', fxScale: 0.7, hitFxScale: 0.7,
    dmg: 58, cd: 9, range: 8.5, arc: 360, color: 0xffd166, fxColor: 0xffd166, glyph: '◎',
    hitStop: 0.083, shake: 0.7, recoil: 0.28,
    heavyWound: 2.5, groundWave: true, waveVisual: 'holy', waveFx: 'charGuardRune',
    coneVisual: 'holy',
    tip: '盾砸地面 · 周身 8.5m 冲击 · 重伤 2.5 秒',
  },
  {
    id: 'tankCommand', key: '6', name: '守护号令', type: 'heal',
    clip: 'attack6', origin: 'shield',
    fx: 'charGuardRune', heal: 45, cd: 15, party: true,
    color: 0xffd166, fxColor: 0xffd166, glyph: '✚',
    tip: '举盾号令 · 全队回复 45 · 金色守护符文落在每人脚下',
  },
];

/**
 * 四角色究极大招（技能栏第七格 · 0 键）。
 * 设计口径：每关一次；触发条件四个维度互不重复，且都由现有状态字段判定，
 * 不引出新的联机消息——演出走 heroCast，伤害/状态仍走 bossHit 房主权威链。
 * 素材全部是 09/10 两张候选图里已注册、已预载的 .efkefc，零新增加载。
 */
export const HERO_ULTIMATES = {
  girl01: {
    id: 'ultThunderPrison', key: '0', name: '雷狱一闪', clip: 'ultGirl',
    fx: 'charBlow15', color: 0xff5544, fxScale: 1.5,
    // 2026-12-08 v2：0s 横幅；0.9s 起手；4.2s Blender 连招
    // （冲 1s → 横斩 → 竖斩十字 → 跃起乱挥 → 右上左下终极一击）。
    // 伤害不在十字斩当场结算，而是压到终极一击那一帧（动作 3.37s）；
    // 中段每一刀只放剑尖挥砍特效，横幅 1.3s 先淡出，剑风暴常驻到 5.1s。
    castAt: 0.9, hitDelay: 3.37, duration: 4.2,
    fxLoop: 'fxSwordStorm', loopLife: 4.0, loopScale: 0.7, loopColor: 0xff5544,
    // 每一挥砍的剑尖爆点：相对动作起点的秒数 + Effekseer 素材 + 主色。
    // 顺序对齐 gen_ult_girl_v2.py：横斩 1.25s / 竖斩 1.85s / 乱挥 6 刀 / 终极 3.37s。
    slashBeats: [
      { at: 1.20, fx: 'charSlash12', color: 0x9fe8ff, scale: 0.85 },
      { at: 1.80, fx: 'charSlash7',  color: 0xbfa8ff, scale: 0.9 },
      { at: 2.15, fx: 'charSlash3',  color: 0xffcf6b, scale: 0.8 },
      { at: 2.45, fx: 'charSlash2',  color: 0x9fe8ff, scale: 0.8 },
      { at: 2.72, fx: 'charS1Sword', color: 0xbfa8ff, scale: 0.85 },
      { at: 2.98, fx: 'charSlash12', color: 0xffcf6b, scale: 0.9 },
    ],
    dmg: 300, range: 9, invuln: 1.2, status: { root: 2 }, stagger: 40,
    glyph: '✹', trigger: 'girl',
    tip: '破韧/重伤 + 跳起离地 + 8m 内 · 本关一次',
    cond: ['BOSS 破韧或重伤中', '自己跳起离地 0.8m 以上', '距离 BOSS ≤9m'],
  },
  boy01: {
    id: 'ultMeteorArrow', key: '0', name: '陨星贯日', clip: 'ultBoy',
    // 命中闪光也用箭系素材，不再出现任何陨石/流星雨素材（用户要纯箭）。
    fx: 'charArrow1', color: 0x8ffff0, fxScale: 1.4,
    // 2026-12-08 v2：4.2s 腾空拉弓 → 朝天射一箭 → 箭在 BOSS 上方分裂箭雨下坠。
    // 腾空 6.5m（用户定）；伤害在箭雨落地帧一次结算，走原有 bossHit 权威链。
    castAt: 0.9, hitDelay: 3.5, duration: 4.2,
    // 持续层 charSylph15「金色龙卷」恢复原酷炫规格（用户定：回之前的特效，只把拖尾改彩色）。
    fxLoop: 'charSylph15', loopLife: 4.0, loopScale: 0.45, loopColor: 0x8ffff0,
    flightHeight: 6.5,
    // 演出节拍：只用真箭矢，不叠 fxScaleRain/fxMeteor 陨石雨素材（用户定）。
    // 剑尖/弓弦处的少量 charArrow1 只作发射闪光，箭雨本体由 ArrowFx 真箭绘制。
    slashBeats: [
      { at: 1.85, fx: 'charArrow1', color: 0xffd166, scale: 1.0 },
      { at: 3.20, fx: 'charArrow1', color: 0x8ffff0, scale: 1.1 },
    ],
    // 96 支彩色放大箭（用户定：再密一倍；每箭落地小爆，BOSS 命中帧叠大爆）
    arrowRain: { count: 96, scale: 2.6, splitAt: 2.55, fallTime: 0.95 },
    dmg: 320, range: 30, minRange: 18, invuln: 1.0,
    status: { root: 1.5 }, stagger: 30,
    glyph: '✦', trigger: 'boy',
    tip: 'BOSS 冰封 + 18~30m + 4s 未受击 · 本关一次',
    cond: ['BOSS 处于冰封', '距离 18~30m', '连续 4 秒未被命中'],
  },
  yaoshi01: {
    id: 'ultThousandBloom', key: '0', name: '万华回生', clip: 'ultYaoShi',
    fx: 'charUltBlow3', color: 0x6ff0b8, fxScale: 1.6,
    // 2026-12-08 v2：4.2s 举杖绿光 → 扫杖复活全队 → 指杖 BOSS 花草绽放。
    castAt: 0.9, hitDelay: 2.6, duration: 4.2,
    fxLoop: 'charCureAura4', loopLife: 4.0, loopScale: 0.6, loopColor: 0x6ff0b8,
    // 复活在扫杖帧（2.2s）；花草绽放 + debuff 在 2.6s 命中帧。
    slashBeats: [
      { at: 1.4, fx: 'charCure1', color: 0x6ff0b8, scale: 0.9 },
      { at: 2.1, fx: 'charCure5', color: 0x6ff0b8, scale: 1.1 },
      { at: 2.4, fx: 'staffBlossom', color: 0x6ff0b8, scale: 1.0 },
    ],
    reviveAll: { at: 2.2, hpRatio: 0.5 },  // 用户定：无视次数全复活，血量50%
    bloom: { at: 2.6, clusters: 10 },
    dmg: 180, range: 30, invuln: 1.2,
    // 用户定：按建议四 debuff
    status: { poison: 5, vulnerable: 5, silence: 3, heavyWound: 4 }, stagger: 20,
    glyph: '✚', trigger: 'healer', partyHeal: true, needHeal: 120, healWindow: 3,
    tip: '群疗救到 ≤35% 队友后 3s 内 + 虚弱 + 累计治疗 120 · 本关一次',
    cond: ['3s 内群疗救到 ≤35% 血队友', 'BOSS 虚弱中', '本关累计治疗 ≥120'],
  },
  shushi01: {
    id: 'ultBloodMoon', key: '0', name: '血月龙卷', clip: 'ultShushi',
    fx: 'charFire5', color: 0xff5a3d, fxScale: 1.8,
    // 2026-12-08 v2：4.2s 吟唱召唤 → 腾空引流星雨 → 杖顿地开地狱火。
    // 用户定「先流星雨后地狱火」；伤害在地狱火爆发帧一次结算。
    castAt: 0.9, hitDelay: 3.4, duration: 4.2,
    fxLoop: 'charDarkAura', loopLife: 4.0, loopScale: 0.5, loopColor: 0x9b4dff,
    // 节拍：吟唱聚火(1.2) → 流星雨连锁(1.9~3.0) → 地狱火(3.4)
    slashBeats: [
      { at: 1.2, fx: 'charDark1', color: 0x9b4dff, scale: 0.9 },
      { at: 1.9, fx: 'fxMeteor', color: 0xff8a33, scale: 1.2 },
      { at: 2.35, fx: 'fxScaleRain', color: 0xff5a3d, scale: 1.4 },
      { at: 2.8, fx: 'fxMeteor', color: 0xffd166, scale: 1.2 },
      { at: 3.1, fx: 'charMagicFire', color: 0xff5a3d, scale: 1.1 },
    ],
    // 地狱火：落地后 BOSS 周围多段火柱（纯演出，伤害已一次结算）
    inferno: { at: 3.4, pillars: 8 },
    dmg: 360, range: 10, invuln: 1.2,
    // 用户定：三选（poison/silence/vulnerable）+ root 定身
    status: { poison: 5, silence: 2, vulnerable: 5, root: 1.5 },
    stagger: 45, glyph: '✺', trigger: 'warlock', execute: 0.08,
    tip: '中毒+虚弱+沉默同时存在 + BOSS HP≤30% + 10m 内 · 本关一次',
    cond: ['BOSS 同时中毒/虚弱/沉默', 'BOSS HP ≤30%', '距离 BOSS ≤10m'],
  },
  // 磐盾「铁壁擎天」：守护领域。举盾落地展开半球护罩，领域内减速 + BOSS 破韧重伤。
  // 2026-12-14 用户按新横幅素材改名（磐石壁垒 → 铁壁擎天），id `ultAegisBastion` 保持不变，
  // 联机快照/探针都按 id 认，改名只影响横幅与技能卡显示。
  // 0 键条件：BOSS 破韧/重伤 + 3 秒内成功格挡过 + 10m 内（三条都与其它角色不重复）。
  tank01: {
    id: 'ultAegisBastion', key: '0', name: '铁壁擎天', clip: 'ultTank',
    fx: 'charMagicHeal', color: 0xffd166, fxScale: 0.6,
    castAt: 0.9, hitDelay: 2.2, duration: 3.4,
    // 三段节拍：横扫（金色剑轨）→ 盾击（脚下守护符文）→ 过顶盾砸（onHit 领域展开）。
    // 2026-12-14 用户口径：中段不要护盾球，金色刀光/符文也要小一号，别把角色糊住。
    slashBeats: [
      { at: 0.8, fx: 'slashRibbon', color: 0xffd166, scale: 0.55 },     // 第一段：裂甲横扫
      { at: 1.53, fx: 'charGuardRune', color: 0xffd166, scale: 0.3 },   // 第二段：盾击
    ],
    dmg: 260, range: 10, invuln: 1.6,
    status: { root: 1.5, heavyWound: 3, vulnerable: 4 },
    stagger: 40, glyph: '⛨', trigger: 'tank',
    tip: '守护领域 · 破韧/格挡后 · 10m 内 · 本关一次',
    cond: ['BOSS 破韧或重伤中', '3 秒内成功格挡过', '距离 BOSS ≤10m'],
  },
};

/** 按角色 id 取大招配置（无对应角色返回 null）。 */
export function heroUltFor(heroId) {
  return HERO_ULTIMATES[heroId] || null;
}

const ICON_CACHE = new Map();

/** 程序化图标：纯 canvas，无外部资源。以后要换专属 PNG，直接替换生成的 dataURL 即可。 */
export function skillIconDataUrl(skill) {
  if (ICON_CACHE.has(skill.id)) return ICON_CACHE.get(skill.id);
  if (typeof document === 'undefined') return '';
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d');
  const hex = '#' + skill.color.toString(16).padStart(6, '0');
  const g = ctx.createRadialGradient(48, 40, 4, 48, 48, 46);
  g.addColorStop(0, hex);
  g.addColorStop(0.55, hex + '66');
  g.addColorStop(1, hex + '00');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  ctx.strokeStyle = hex;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(48, 48, 36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#fff8e8';
  ctx.font = 'bold 52px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(skill.glyph, 48, 50);
  const url = c.toDataURL('image/png');
  ICON_CACHE.set(skill.id, url);
  return url;
}
