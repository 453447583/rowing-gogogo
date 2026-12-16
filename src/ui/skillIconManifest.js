// 本文件由 scripts/gen-skill-icon-manifest.mjs 自动生成，请勿手改。
// 重新生成：node scripts/gen-skill-icon-manifest.mjs
//
// 作用：UI 只在清单里查到文件名时才用真 PNG，查不到继续用程序化 canvas，
// 这样分批交付素材的过程中不会出现空白图标或 404 请求。

/** 模式 → Map(文件名主键 → 真实文件名)，形如 girl01_moonSlash → girl01_moonSlash.png。 */
export const SKILL_ICON_FILES = {
  pve: new Map([
    ['boy01_flameArrow', 'boy01_flameArrow.png'],
    ['boy01_frostArrow', 'boy01_frostArrow.png'],
    ['boy01_pierceShot', 'boy01_pierceShot.png'],
    ['boy01_shadowArrow', 'boy01_shadowArrow.png'],
    ['boy01_starfall', 'boy01_starfall.png'],
    ['boy01_swiftShot', 'boy01_swiftShot.png'],
    ['boy01_ultMeteorArrow', 'boy01_ultMeteorArrow.png'],
    ['girl01_bladeDance', 'girl01_bladeDance.png'],
    ['girl01_earthCleave', 'girl01_earthCleave.png'],
    ['girl01_moonSlash', 'girl01_moonSlash.png'],
    ['girl01_starFall', 'girl01_starFall.png'],
    ['girl01_sweepStorm', 'girl01_sweepStorm.png'],
    ['girl01_thunderRush', 'girl01_thunderRush.png'],
    ['girl01_ultThunderPrison', 'girl01_ultThunderPrison.png'],
    ['shushi01_curseField', 'shushi01_curseField.png'],
    ['shushi01_emberSweep', 'shushi01_emberSweep.png'],
    ['shushi01_shadowBolt', 'shushi01_shadowBolt.png'],
    ['shushi01_shadowNova', 'shushi01_shadowNova.png'],
    ['shushi01_soulBurn', 'shushi01_soulBurn.png'],
    ['shushi01_staffCleave', 'shushi01_staffCleave.png'],
    ['shushi01_ultBloodMoon', 'shushi01_ultBloodMoon.png'],
    ['tank01_tankBulwark', 'tank01_tankBulwark.png'],
    ['tank01_tankCharge', 'tank01_tankCharge.png'],
    ['tank01_tankCleave', 'tank01_tankCleave.png'],
    ['tank01_tankCommand', 'tank01_tankCommand.png'],
    ['tank01_tankQuake', 'tank01_tankQuake.png'],
    ['tank01_tankShieldBash', 'tank01_tankShieldBash.png'],
    ['tank01_ultAegisBastion', 'tank01_ultAegisBastion.png'],
    ['yaoshi01_arcaneBolt', 'yaoshi01_arcaneBolt.png'],
    ['yaoshi01_fireball', 'yaoshi01_fireball.png'],
    ['yaoshi01_holyNova', 'yaoshi01_holyNova.png'],
    ['yaoshi01_judgmentBeam', 'yaoshi01_judgmentBeam.png'],
    ['yaoshi01_partyHeal', 'yaoshi01_partyHeal.png'],
    ['yaoshi01_selfHeal', 'yaoshi01_selfHeal.png'],
    ['yaoshi01_ultThousandBloom', 'yaoshi01_ultThousandBloom.png'],
  ]),
  pvp: new Map([
    ['boy01_backLeap', 'boy01_backLeap.png'],
    ['boy01_chargeShot', 'boy01_chargeShot.png'],
    ['boy01_fanShot', 'boy01_fanShot.png'],
    ['boy01_snareTrap', 'boy01_snareTrap.png'],
    ['boy01_ultMeteorArrow', 'boy01_ultMeteorArrow.png'],
    ['girl01_swordGuard', 'girl01_swordGuard.png'],
    ['girl01_swordStorm', 'girl01_swordStorm.png'],
    ['girl01_tripleSlash', 'girl01_tripleSlash.png'],
    ['girl01_ultWanJian', 'girl01_ultWanJian.png'],
    ['girl01_windDash', 'girl01_windDash.png'],
    ['shushi01_doomField', 'shushi01_doomField.png'],
    ['shushi01_runePrison', 'shushi01_runePrison.png'],
    ['shushi01_shadowOverload', 'shushi01_shadowOverload.png'],
    ['shushi01_soulBrand', 'shushi01_soulBrand.png'],
    ['shushi01_ultBloodMoon', 'shushi01_ultBloodMoon.png'],
    ['tank01_earthShatter', 'tank01_earthShatter.png'],
    ['tank01_ironBulwark', 'tank01_ironBulwark.png'],
    ['tank01_shieldBash', 'tank01_shieldBash.png'],
    ['tank01_shieldCharge', 'tank01_shieldCharge.png'],
    ['tank01_ultAegisBastion', 'tank01_ultAegisBastion.png'],
    ['yaoshi01_guardianShield', 'yaoshi01_guardianShield.png'],
    ['yaoshi01_holyBind', 'yaoshi01_holyBind.png'],
    ['yaoshi01_spiritBolt', 'yaoshi01_spiritBolt.png'],
    ['yaoshi01_ultThousandBloom', 'yaoshi01_ultThousandBloom.png'],
    ['yaoshi01_verdantHalo', 'yaoshi01_verdantHalo.png'],
  ]),
  common: new Map([
    ['dodge', 'dodge.png'],
  ]),
};

/** 查一张技能图标的 URL；没有素材返回空串（调用方回落到程序化图标）。 */
export function skillIconByKey(mode, key) {
  if (!key) return '';
  const map = SKILL_ICON_FILES[mode];
  const file = map && map.get(key);
  if (!file) return '';
  return `/icons/skills/${mode}/${file}`;
}

/** 通用格（闪避等）：key 直接是文件名，如 dodge。 */
export function commonIcon(key) {
  return skillIconByKey('common', key);
}

/** 竞技场装备图标：itemId → 真实文件名（public/icons/items/pvp/ 下 128×128 PNG）。 */
export const ITEM_ICON_FILES = new Map([
  ['abyssalMask', 'abyssalMask.png'],
  ['amplifyingTome', 'amplifyingTome.png'],
  ['bfSword', 'bfSword.png'],
  ['blastingWand', 'blastingWand.png'],
  ['bloodthirster', 'bloodthirster.png'],
  ['boots', 'boots.png'],
  ['botrk', 'botrk.png'],
  ['brawlersGloves', 'brawlersGloves.png'],
  ['chainVest', 'chainVest.png'],
  ['charm', 'charm.png'],
  ['clothArmor', 'clothArmor.png'],
  ['dagger', 'dagger.png'],
  ['deadman', 'deadman.png'],
  ['deathDance', 'deathDance.png'],
  ['frozenHeart', 'frozenHeart.png'],
  ['ghostblade', 'ghostblade.png'],
  ['giantBelt', 'giantBelt.png'],
  ['guardianAngel', 'guardianAngel.png'],
  ['huntBlade', 'huntBlade.png'],
  ['hydra', 'hydra.png'],
  ['iceHammer', 'iceHammer.png'],
  ['infinity', 'infinity.png'],
  ['kindlegem', 'kindlegem.png'],
  ['lichBane', 'lichBane.png'],
  ['longSword', 'longSword.png'],
  ['manaTome', 'manaTome.png'],
  ['morellonomicon', 'morellonomicon.png'],
  ['negatronCloak', 'negatronCloak.png'],
  ['nullMagic', 'nullMagic.png'],
  ['pickaxe', 'pickaxe.png'],
  ['rabadon', 'rabadon.png'],
  ['rapidFire', 'rapidFire.png'],
  ['recurveBow', 'recurveBow.png'],
  ['redemption', 'redemption.png'],
  ['rubyCrystal', 'rubyCrystal.png'],
  ['sapphireCrystal', 'sapphireCrystal.png'],
  ['spiritVisage', 'spiritVisage.png'],
  ['sterak', 'sterak.png'],
  ['sunfire', 'sunfire.png'],
  ['thornmail', 'thornmail.png'],
  ['travelBoots', 'travelBoots.png'],
  ['trinity', 'trinity.png'],
  ['vampiricScepter', 'vampiricScepter.png'],
  ['zeal', 'zeal.png'],
  ['zhonya', 'zhonya.png'],
]);

/** 查一件装备的图标 URL；这批没交素材返回空串（调用方回落到 iconKey 的赛艇图标）。 */
export function itemIcon(itemId) {
  if (!itemId) return '';
  const file = ITEM_ICON_FILES.get(itemId);
  if (!file) return '';
  return `/icons/items/pvp/${file}`;
}

/** 成就图标：achievementId → 真实文件名（public/icons/achievements/ 下 256×256）。 */
export const ACHIEVEMENT_ICON_FILES = new Map([
  ['boss_classic_10', 'boss_classic_10.png'],
  ['boss_fast_180', 'boss_fast_180.png'],
  ['boss_first_clear', 'boss_first_clear.png'],
  ['boss_hex_1', 'boss_hex_1.png'],
  ['boss_hex_4', 'boss_hex_4.png'],
  ['boss_hex_5', 'boss_hex_5.png'],
  ['boss_hex_8', 'boss_hex_8.png'],
  ['boss_solo_clear', 'boss_solo_clear.png'],
  ['boss_team_10', 'boss_team_10.png'],
  ['boss_team_clear', 'boss_team_clear.png'],
  ['item_comeback', 'item_comeback.png'],
  ['item_defend_20', 'item_defend_20.png'],
  ['item_defend_60', 'item_defend_60.png'],
  ['item_finish_30', 'item_finish_30.png'],
  ['item_first_finish', 'item_first_finish.png'],
  ['item_first_win', 'item_first_win.png'],
  ['item_hit_200', 'item_hit_200.png'],
  ['item_hit_50', 'item_hit_50.png'],
  ['item_rescue_10', 'item_rescue_10.png'],
  ['item_rescue_30', 'item_rescue_30.png'],
  ['online_first', 'online_first.png'],
  ['online_full_5', 'online_full_5.png'],
  ['online_full_room', 'online_full_room.png'],
  ['online_matches_100', 'online_matches_100.png'],
  ['online_matches_50', 'online_matches_50.png'],
  ['online_team_win', 'online_team_win.png'],
  ['online_team_wins_10', 'online_team_wins_10.png'],
  ['race_all_maps', 'race_all_maps.png'],
  ['race_best_lap', 'race_best_lap.png'],
  ['race_best_lap_38', 'race_best_lap_38.png'],
  ['race_finish_50', 'race_finish_50.png'],
  ['race_first_finish', 'race_first_finish.png'],
  ['race_first_win', 'race_first_win.png'],
  ['race_maps_5', 'race_maps_5.png'],
  ['race_streak_3', 'race_streak_3.png'],
  ['race_wins_10', 'race_wins_10.png'],
  ['race_wins_25', 'race_wins_25.png'],
  ['tower_first', 'tower_first.png'],
  ['tower_reach_10', 'tower_reach_10.png'],
  ['tower_reach_5', 'tower_reach_5.png'],
]);

/** 查一张成就图标；未交付返回空串（调用方回落到 achievements.js 的旧占位图）。 */
export function achievementIcon(achievementId) {
  if (!achievementId) return '';
  const file = ACHIEVEMENT_ICON_FILES.get(achievementId);
  if (!file) return '';
  return `/icons/achievements/${file}`;
}
