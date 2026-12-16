// 本文件由 scripts/gen-hit-sfx-manifest.mjs 自动生成，请勿手改。
// 重新生成：node scripts/gen-hit-sfx-manifest.mjs（prebuild 自动跑）
// 只含已落盘文件；缺图继续走通用元素音，不会破音。
export const HIT_SAMPLES = new Map([
  ['moonSlash', '/audio/sfx/hero/girl01_moonSlash_hit.wav'], // girl01_moonSlash
  ['earthCleave', '/audio/sfx/hero/girl01_earthCleave_hit.wav'], // girl01_earthCleave
  ['sweepStorm', '/audio/sfx/hero/girl01_sweepStorm_hit.wav'], // girl01_sweepStorm
  ['thunderRush', '/audio/sfx/hero/girl01_thunderRush_hit.wav'], // girl01_thunderRush
  ['starFall', '/audio/sfx/hero/girl01_starFall_hit.wav'], // girl01_starFall
  ['bladeDance', '/audio/sfx/hero/girl01_bladeDance_hit.wav'], // girl01_bladeDance
  ['swiftShot', '/audio/sfx/hero/boy01_swiftShot_hit.wav'], // boy01_swiftShot
  ['pierceShot', '/audio/sfx/hero/boy01_pierceShot_hit.wav'], // boy01_pierceShot
  ['flameArrow', '/audio/sfx/hero/boy01_flameArrow_hit.wav'], // boy01_flameArrow
  ['frostArrow', '/audio/sfx/hero/boy01_frostArrow_hit.wav'], // boy01_frostArrow
  ['starfall', '/audio/sfx/hero/boy01_starfall_hit.wav'], // boy01_starfall
  ['shadowArrow', '/audio/sfx/hero/boy01_shadowArrow_hit.wav'], // boy01_shadowArrow
  ['selfHeal', '/audio/sfx/hero/yaoshi01_selfHeal_hit.wav'], // yaoshi01_selfHeal
  ['partyHeal', '/audio/sfx/hero/yaoshi01_partyHeal_hit.wav'], // yaoshi01_partyHeal
  ['arcaneBolt', '/audio/sfx/hero/yaoshi01_arcaneBolt_hit.wav'], // yaoshi01_arcaneBolt
  ['fireball', '/audio/sfx/hero/yaoshi01_fireball_hit.wav'], // yaoshi01_fireball
  ['holyNova', '/audio/sfx/hero/yaoshi01_holyNova_hit.wav'], // yaoshi01_holyNova
  ['judgmentBeam', '/audio/sfx/hero/yaoshi01_judgmentBeam_hit.wav'], // yaoshi01_judgmentBeam
  ['shadowBolt', '/audio/sfx/hero/shushi01_shadowBolt_hit.wav'], // shushi01_shadowBolt
  ['soulBurn', '/audio/sfx/hero/shushi01_soulBurn_hit.wav'], // shushi01_soulBurn
  ['curseField', '/audio/sfx/hero/shushi01_curseField_hit.wav'], // shushi01_curseField
  ['staffCleave', '/audio/sfx/hero/shushi01_staffCleave_hit.wav'], // shushi01_staffCleave
  ['emberSweep', '/audio/sfx/hero/shushi01_emberSweep_hit.wav'], // shushi01_emberSweep
  ['shadowNova', '/audio/sfx/hero/shushi01_shadowNova_hit.wav'], // shushi01_shadowNova
  ['tankShieldBash', '/audio/sfx/hero/tank01_tankShieldBash_hit.wav'], // tank01_tankShieldBash
  ['tankCleave', '/audio/sfx/hero/tank01_tankCleave_hit.wav'], // tank01_tankCleave
  ['tankBulwark', '/audio/sfx/hero/tank01_tankBulwark_hit.wav'], // tank01_tankBulwark
  ['tankCharge', '/audio/sfx/hero/tank01_tankCharge_hit.wav'], // tank01_tankCharge
  ['tankQuake', '/audio/sfx/hero/tank01_tankQuake_hit.wav'], // tank01_tankQuake
  ['tankCommand', '/audio/sfx/hero/tank01_tankCommand_hit.wav'], // tank01_tankCommand
]);

export function skillHitSfx(id) { return HIT_SAMPLES.get(id) || ''; }
