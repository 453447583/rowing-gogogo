/**
 * 竞技场 PVP 命中反馈分级 + 特效收敛预算（2026-12-10）。
 *
 * 只做视觉/听感层，不碰伤害权威、不加联机消息。
 * 三档：basic=普攻 / skill=技能 / finisher=击杀或大招。
 * 顿帧是「局部」的：只压攻击者自己的 rig.mixer.timeScale，世界 dt 不动，
 * 对手与小兵照常，避免实时对战里把对手一起卡住。
 */

export const PVP_FEEDBACK = {
  basic: {
    freeze: 0.06,          // 局部顿帧秒数（只冻结攻击方骨骼动作）
    shake: 0.16,           // 镜头轻震（吃设置里的 shakeScale）
    text: { scale: 0.82, crit: false },
    sfx: 'boss_damage_ranged', sfxGap: 80,
    sparks: 7, sparkColor: 0xffd28a, sparkUp: 5,
    ring: false,
  },
  skill: {
    freeze: 0.09,
    shake: 0.36,
    text: { scale: 1.04, crit: false },
    sfx: 'weak_crit', sfxGap: 110,
    sparks: 13, sparkColor: 0x9fe8ff, sparkUp: 7,
    ring: false, ringRadius: 2.2, ringColor: 0x8fd8ff,
  },
  finisher: {
    freeze: 0.15,
    shake: 0.8,
    text: { scale: 1.3, crit: true },
    sfx: 'boss_stagger', sfxGap: 160,
    sparks: 20, sparkColor: 0xffb44a, sparkUp: 9,
    ring: false, ringRadius: 3.4, ringColor: 0xffc25e,
  },
};

/** 同屏特效收敛：限制短时间内的命中爆点与火星数量，避免群战糊成一片。 */
export const PVP_FX_BUDGET = {
  // 2026-12-15 D2：5v5 团战元素层扩容（帧率过低时 ArenaPvpMode 会按帧时间回落到 5 / 96）
  hitFxMax: 8,             // 同时存活的 effekseer 命中爆点上限（本模块内计数）
  hitFxWindow: 0.10,       // 计数窗口（秒）
  sparkTotalMax: 140,      // three.js 火星上限（超出就不再补）
  sparkMinGap: 0.035,      // 同一攻击者两次火星的最小间隔（秒）
};

/** 命中来源 → 档位。kill / ult 归到 finisher。 */
export function pvpFeedbackTier(kind) {
  if (kind === 'finisher' || kind === 'kill' || kind === 'ult') return 'finisher';
  if (kind === 'basic' || kind === 'attack') return 'basic';
  return 'skill';
}
