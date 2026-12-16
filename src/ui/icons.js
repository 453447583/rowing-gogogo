// 全量图标表（明亮赛博 Q 版，原 1024² 透明 PNG 已压成 WebP：大图 512 / 小图 256）
//
// 25 枚道具图标在 public/icons/items/，其余 67 枚按类别分在 mob_items / weapons /
// modes / weather / maps / boss / mobs / status / ui 下。
// 用法：
//   iconImg('modeRace', 'lp-icon')        → '<img class="lp-icon" src="...">'
//   iconImg('mapCanyon')                  → 同上，无 class
//   iconSrc('stWeak')                     → 只要路径
// 找不到就返回空字符串，调用方自行回退到原来的 emoji。

export const ICONS = {
  // ---------- 怪物模式专属道具 ----------
  armorHarpoon: '/icons/mob_items/23_armor_harpoon.webp',
  deepHarpoon: '/icons/mob_items/24_deep_harpoon.webp',
  tripleCharge: '/icons/mob_items/25_triple_charge.webp',
  lightningRod: '/icons/mob_items/26_lightning_rod.webp',
  ramCharm: '/icons/mob_items/27_ram_charm.webp',

  // ---------- 船载主炮 ----------
  twinAutocannon: '/icons/weapons/28_twin_autocannon.webp',
  twinTorpedo: '/icons/weapons/29_twin_torpedo.webp',
  chargeLaser: '/icons/weapons/30_charge_laser.webp',
  tripleCannon: '/icons/weapons/31_triple_cannon.webp',
  waterBlade: '/icons/weapons/32_water_blade.webp',
  singleCannon: '/icons/weapons/33_single_cannon.webp',
  magnetBlade: '/icons/weapons/34_magnet_blade.webp',
  hornCannon: '/icons/weapons/35_horn_cannon.webp',

  // ---------- 游戏模式 ----------
  modeRace: '/icons/modes/36_mode_race.webp',
  modeItem: '/icons/modes/37_mode_item.webp',
  modeLaunch: '/icons/modes/38_mode_launch.webp',
  modeMonster: '/icons/modes/39_mode_monster.webp',
  modeArena: '/icons/modes/40_mode_arena.webp',
  // 挑战模式（影子对战）：4 个玩法卡里最后一个没上图的
  modeChallenge: '/icons/modes/107_mode_challenge.webp',

  // ---------- 天气 ----------
  weatherSunny: '/icons/weather/41_weather_sunny.webp',
  weatherDusk: '/icons/weather/42_weather_dusk.webp',
  weatherStorm: '/icons/weather/43_weather_storm.webp',
  weatherSnow: '/icons/weather/44_weather_snow.webp',
  weatherStarry: '/icons/weather/45_weather_starry.webp',
  // 第五关主题「圣辉雪原」：雪花中心嵌金色小十字 + 紫冰晶，和普通暴雪区分
  weatherHolySnow: '/icons/weather/106_weather_holy_snow.webp',

  // ---------- 地图 ----------
  mapCanyon: '/icons/maps/46_map_canyon.webp',
  mapLake: '/icons/maps/47_map_lake.webp',
  mapCanyonWave: '/icons/maps/48_map_canyon_wave.webp',
  mapDragonPalace: '/icons/maps/49_map_dragon_palace.webp',
  mapIceStrait: '/icons/maps/50_map_ice_strait.webp',
  mapNeonStrait: '/icons/maps/51_map_neon_strait.webp',
  mapMistyRiver: '/icons/maps/52_map_misty_river.webp',
  mapLavaNight: '/icons/maps/53_map_lava_night.webp',

  // ---------- BOSS 与难度 ----------
  bossAbyss: '/icons/boss/54_boss_abyss_dragon.webp',
  bossInferno: '/icons/boss/55_boss_inferno_dragon.webp',
  bossThunder: '/icons/boss/56_boss_thunder_knight.webp',
  bossBlood: '/icons/boss/57_boss_blood_demon.webp',
  // 第五关「深渊传令官」：六翼张开的徽记，30px 下只靠轮廓认（细节在缩略尺寸会糊成一团）
  bossHerald: '/icons/boss/104_boss_herald.webp',
  // 第六关「圣翼裁决者」（2026-12-03 素材包 v1）：BOSS 头像 + 7 招 + 压力技 + 4 件专属道具 + 来源徽记
  bossSeraph: '/icons/boss6/131_boss_seraph_ascendant.webp',
  skSeraphAmbush: '/icons/boss6/132_sk_seraph_ambush.webp',
  skSeraphGrab: '/icons/boss6/133_sk_seraph_grab.webp',
  skSeraphSeal: '/icons/boss6/134_sk_seraph_seal.webp',
  skSeraphOrbs: '/icons/boss6/135_sk_seraph_orbs.webp',
  skSeraphClones: '/icons/boss6/136_sk_seraph_clones.webp',
  skSeraphRings: '/icons/boss6/137_sk_seraph_rings.webp',
  skSeraphBrand: '/icons/boss6/138_sk_seraph_brand.webp',
  skSeraphSunfall: '/icons/boss6/139_sk_seraph_sunfall.webp',
  itemSunstele: '/icons/boss6/140_item_sunstele.webp',
  itemCorona: '/icons/boss6/141_item_corona.webp',
  itemCompass: '/icons/boss6/142_item_compass.webp',
  itemAnchor: '/icons/boss6/143_item_anchor.webp',
  skSrcSeraph: '/icons/boss6/144_sk_src_seraph.webp',
  diffNormal: '/icons/boss/58_diff_normal.webp',
  diffElite: '/icons/boss/59_diff_elite.webp',
  diffNightmare: '/icons/boss/60_diff_nightmare.webp',

  // ---------- 小怪 ----------
  mobRockBeast: '/icons/mobs/61_mob_rock_beast.webp',
  mobBloodDemon: '/icons/mobs/62_mob_blood_demon.webp',
  mobWhaleShark: '/icons/mobs/63_mob_whale_shark.webp',
  mobFrostPenguin: '/icons/mobs/64_mob_frost_penguin.webp',
  mobShellCrab: '/icons/mobs/65_mob_shell_crab.webp',
  mobElectricJelly: '/icons/mobs/66_mob_electric_jelly.webp',

  // ---------- BOSS 状态 ----------
  stWeak: '/icons/status/67_st_weak.webp',
  stSilence: '/icons/status/68_st_silence.webp',
  stLoseControl: '/icons/status/69_st_lose_control.webp',
  stBlind: '/icons/status/70_st_blind.webp',
  stChaos: '/icons/status/71_st_chaos.webp',
  stSlow: '/icons/status/72_st_slow.webp',
  stSink: '/icons/status/73_st_sink.webp',

  // ---------- 界面 ----------
  uiChampion: '/icons/ui/74_ui_champion.webp',
  uiMedalGold: '/icons/ui/75_ui_medal_gold.webp',
  uiMedalSilver: '/icons/ui/76_ui_medal_silver.webp',
  uiMedalBronze: '/icons/ui/77_ui_medal_bronze.webp',
  uiDead: '/icons/ui/78_ui_dead.webp',
  uiConfirm: '/icons/ui/79_ui_confirm.webp',
  uiSignal: '/icons/ui/80_ui_signal.webp',
  uiRandom: '/icons/ui/81_ui_random.webp',
  uiSettings: '/icons/ui/82_ui_settings.webp',
  uiRename: '/icons/ui/83_ui_rename.webp',
  uiWarning: '/icons/ui/84_ui_warning.webp',
  uiHelp: '/icons/ui/85_ui_help.webp',
  uiThemeVolcano: '/icons/ui/86_ui_theme_volcano.webp',
  uiThemeIsland: '/icons/ui/87_ui_theme_island.webp',
  uiThemeFactory: '/icons/ui/88_ui_theme_factory.webp',
  uiThemeStarsea: '/icons/ui/89_ui_theme_starsea.webp',
  // HUD 常驻符号（此前一直是 emoji：🏁 圈数 / ⏱️ 计时 / ⚠ 逆行 / 👻 影子 / ❔ 空槽）
  uiLap: '/icons/ui/109_ui_lap.webp',
  uiTimer: '/icons/ui/110_ui_timer.webp',
  uiWrongWay: '/icons/ui/111_ui_wrongway.webp',
  uiGhost: '/icons/ui/108_ui_ghost.webp',
  uiEmptySlot: '/icons/ui/112_ui_empty_slot.webp',

  // ---------- 云端天梯（2026-11-28 Q 版二次元，18 枚） ----------
  stMode: '/icons/tower/113_st_mode.webp',
  stL1Football: '/icons/tower/114_st_l01_football.webp',
  stL2Bun: '/icons/tower/115_st_l02_bun.webp',
  stL3ItemRush: '/icons/tower/116_st_l03_itemrush.webp',
  stL4ThunderKnight: '/icons/tower/117_st_l04_thunder_knight.webp',
  stL5Thunder: '/icons/tower/118_st_l05_thunder.webp',
  stL6Defense: '/icons/tower/119_st_l06_defense.webp',
  stL7Shrink: '/icons/tower/120_st_l07_shrink.webp',
  stL8Crystal: '/icons/tower/121_st_l08_crystal.webp',
  stL9Paint: '/icons/tower/122_st_l09_paint.webp',
  stL10Crown: '/icons/tower/123_st_l10_crown.webp',
  stEvFootball: '/icons/tower/124_st_ev_football.webp',
  stEvBun: '/icons/tower/125_st_ev_bun.webp',
  stEvBubble: '/icons/tower/126_st_ev_bubble.webp',
  stEvBolt: '/icons/tower/127_st_ev_bolt.webp',
  stEvMinion: '/icons/tower/128_st_ev_minion.webp',
  stEvCrystal: '/icons/tower/129_st_ev_crystal.webp',
  stEvPaint: '/icons/tower/130_st_ev_paint.webp',
};

/** 25 枚道具图标：按**道具名**索引（ITEM_DEFS / BOSS_ITEM_DEFS 共用一份） */
export const ITEM_ART = {
  '氮气瓶': '/icons/items/01_nitro.webp',
  '深水炸弹': '/icons/items/02_depth_charge.webp',
  '章鱼': '/icons/items/03_octopus.webp',
  '护盾': '/icons/items/04_shield.webp',
  '追踪导弹': '/icons/items/05_homing_missile.webp',
  '漩涡': '/icons/items/06_vortex.webp',
  '磁力吸盘': '/icons/items/07_magnet.webp',
  '墨鱼喷墨': '/icons/items/08_ink_squid.webp',
  '深海瀑布': '/icons/items/09_deep_waterfall.webp',
  '天使庇佑': '/icons/items/10_angel.webp',
  '飞鱼群': '/icons/items/11_flying_fish.webp',
  '海洋之怒': '/icons/items/12_ocean_wrath.webp',
  '减速艇': '/icons/items/13_turtle_boat.webp',
  '方向转换器': '/icons/items/14_reverse_wheel.webp',
  '泡泡蜻蜓': '/icons/items/15_bubble_dragonfly.webp',
  '鱼雷齐射': '/icons/items/16_torpedo_salvo.webp',
  '血枪狙击': '/icons/items/17_blood_railgun.webp',
  '圣光沙暴': '/icons/items/18_holy_sandstorm.webp',
  '逆流之门': '/icons/items/19_reverse_portal.webp',
  '剑刃风暴': '/icons/items/20_blade_storm.webp',
  '圣域': '/icons/items/21_sanctuary.webp',
  '护盾墙': '/icons/items/22_shield_wall.webp',
  '冰封弹': '/icons/items/23_ice_cage.webp',
  '协同信标': '/icons/items/24_synergy_beacon.webp',
  '水幕护墙': '/icons/items/25_water_barrier.webp',
  // 怪物模式专属 5 件（23~27）
  '破甲标枪': '/icons/mob_items/23_armor_harpoon.webp',
  '深海鱼叉': '/icons/mob_items/24_deep_harpoon.webp',
  '三连深水弹': '/icons/mob_items/25_triple_charge.webp',
  '引雷针': '/icons/mob_items/26_lightning_rod.webp',
  '冲角护符': '/icons/mob_items/27_ram_charm.webp',
  // 第六关「黄金圣阳·环星海」专属四件（2026-12-03 素材包 v1）
  '曜金方碑': '/icons/boss6/140_item_sunstele.webp',
  '日冕护符': '/icons/boss6/141_item_corona.webp',
  '星辉罗盘': '/icons/boss6/142_item_compass.webp',
  '陨金锚': '/icons/boss6/143_item_anchor.webp',
};

// ---------- 游戏内 id → 图标 key 的对照（统一放这里，各处直接用） ----------
export const MODE_ICON = {
  race: 'modeRace', item: 'modeItem', launch: 'modeLaunch',
  boss: 'modeMonster', arena: 'modeArena', challenge: 'modeChallenge',
  skytower: 'stMode',
};

/** 云端天梯槽位代号 → ICONS key（和素材包 113~130 一一对应） */
export const SKY_TOWER_ICON = {
  mode: 'stMode',
  l1: 'stL1Football', l2: 'stL2Bun', l3: 'stL3ItemRush', l4: 'stL4ThunderKnight',
  l5: 'stL5Thunder', l6: 'stL6Defense', l7: 'stL7Shrink', l8: 'stL8Crystal',
  l9: 'stL9Paint', l10: 'stL10Crown',
  evBall: 'stEvFootball', evBun: 'stEvBun', evBubble: 'stEvBubble', evBolt: 'stEvBolt',
  evMinion: 'stEvMinion', evCrystal: 'stEvCrystal', evPaint: 'stEvPaint',
};

/** 天梯 HUD 文案开头的 emoji → ICONS key（只做前缀替换，正文不动） */
export const SKY_TOWER_EMOJI_ICON = {
  '🗼': 'stMode',
  '🥟': 'stL2Bun',
  '🎁': 'stL3ItemRush',
  '⚡': 'stL4ThunderKnight',
  '🌩': 'stL5Thunder',
  '🗡': 'stL6Defense',
  '🌀': 'stL7Shrink',
  '💎': 'stL8Crystal',
  '🎨': 'stL9Paint',
  '👑': 'stL10Crown',
};
export const MAP_ICON = {
  canyon: 'mapCanyon', lake: 'mapLake', ocean: 'mapCanyonWave',
  palace: 'mapDragonPalace', tide: 'mapIceStrait', strait: 'mapNeonStrait',
  baked: 'mapMistyRiver', magma: 'mapLavaNight',
};
export const WEATHER_ICON = {
  day: 'weatherSunny', dusk: 'weatherDusk', storm: 'weatherStorm',
  blizzard: 'weatherSnow', starry: 'weatherStarry', random: 'uiRandom',
};
export const BOSS_ICON = {
  dragon_deep: 'bossAbyss', dragon_inferno: 'bossInferno',
  knight_thunder: 'bossThunder', blood_nightmare: 'bossBlood',
  // 第五关：以前缺这一条，HUD 徽记和经典模式过场卡一直回退成 emoji 😈
  abyss_herald: 'bossHerald',
  // 第六关：2026-12-03 起不再回退成 ✦ 文本
  seraph_ascendant: 'bossSeraph',
};
export const DIFF_ICON = {
  normal: 'diffNormal', elite: 'diffElite', nightmare: 'diffNightmare',
};
export const STATUS_ICON = {
  vulnerable: 'stWeak', silence: 'stSilence', reverse: 'stLoseControl',
  blind: 'stBlind', confuse: 'stChaos', slow: 'stSlow', dive: 'stSink',
};
export const MOB_ICON = {
  beast: 'mobRockBeast', blood: 'mobBloodDemon', whale_shark: 'mobWhaleShark',
  penguin: 'mobFrostPenguin', crab: 'mobShellCrab', jelly: 'mobElectricJelly',
};
export const WEAPON_ICON = {
  rower: 'twinAutocannon', skiff: 'twinTorpedo', falcon: 'chargeLaser',
  titan: 'tripleCannon', dolphin: 'waterBlade', vintage: 'singleCannon',
  longship: 'magnetBlade', cow: 'hornCannon',
};

// 2026-12-14：除 ICONS 里的 key，也直接吃「以 / 或 http 开头的真实路径」——
// 竞技场 45 件装备图标由 skillIconManifest#itemIcon() 给出 /icons/items/pvp/*.png，
// 这样调用方不用既判断 key 又判断路径。
const isIconPath = (key) => typeof key === 'string' && (key.charCodeAt(0) === 47 || key.startsWith('http'));

export function iconSrc(key) {
  return ICONS[key] || (isIconPath(key) ? key : '');
}

/** 生成一个 <img>；key 不存在返回 ''，调用方回退 emoji */
export function iconImg(key, cls = '', extra = '') {
  const src = iconSrc(key);
  if (!src) return '';
  return `<img src="${src}" alt="" draggable="false"${cls ? ` class="${cls}"` : ''}${extra}>`;
}

/** 把已存在的元素内容换成图标；key 不存在返回 false */
export function setIcon(el, key) {
  const src = ICONS[key];
  if (!el || !src) return false;
  // 幂等：HUD 每帧都会调 setIcon（血条刷新），若无脑重写 innerHTML，
  // <img> 每帧被销毁重建 → 图片反复重新解码、偶发闪一下空白。
  // src 没变就只补 class，不动 DOM。
  const cur = el.firstElementChild;
  if (cur && cur.tagName === 'IMG' && cur.getAttribute('src') === src) {
    el.classList.add('has-art');
    return true;
  }
  el.innerHTML = `<img src="${src}" alt="" draggable="false">`;
  el.classList.add('has-art');
  return true;
}

// ---------- C 类第二批（2026-11-20）：头像 / 皇冠 / 技能来源 / 战斗事件 ----------
// 这 23 枚是新生成素材，用途是把最后一批 emoji 换掉：
//   头像管"人是谁"，皇冠管"谁是房主"，技能管"这招什么属性"，事件管"场上发生了什么"。

/** 9 个默认头像（8 内置 + 1 个 AI 专用）+ 3 个 AI 配色变体。都是「圆角深蓝底 + 主体居中」。 */
export const AVATAR_ART = {
  wave: '/icons/avatars/av_wave.webp',
  whale: '/icons/avatars/av_whale.webp',
  shark: '/icons/avatars/av_shark.webp',
  turtle: '/icons/avatars/av_turtle.webp',
  sail: '/icons/avatars/av_sail.webp',
  anchor: '/icons/avatars/av_anchor.webp',
  squid: '/icons/avatars/av_squid.webp',
  diver: '/icons/avatars/av_diver.webp',
  bot: '/icons/avatars/av_bot.webp',
  // 同一副机器人造型只换配色：一屋子 AI 不再长同一张脸（按 ai1/ai2/ai3 轮换）
  botA: '/icons/avatars/av_bot_A.webp',
  botB: '/icons/avatars/av_bot_B.webp',
  botC: '/icons/avatars/av_bot_C.webp',
  // 角色头像占位：正式立绘到位后直接替换同名文件即可（尺寸 128×128）
  char_cherry: '/icons/avatars/char_cherry_v2.webp',
  char_yinlin: '/icons/avatars/char_yinlin_v2.webp',
  char_linglong: '/icons/avatars/char_linglong_v2.webp',
  char_warlock: '/icons/avatars/char_warlock.webp',
  char_tank: '/icons/avatars/char_tank.webp',
};

/** AI 玩家的头像轮换表：按 id 尾号取，取不到就回落到通用 bot */
export const AI_AVATAR_ROTATION = ['botA', 'botB', 'botC', 'bot'];

/** 大厅房间列表的房主标记 */
export const CROWN = '/icons/ui/90_ui_crown.webp';

/** BOSS 技能属性（怪物模式技能预警 toast 的前缀图标） */
export const SKILL_SRC = {
  fire: '/icons/skills/91_sk_fire.webp',
  ice: '/icons/skills/92_sk_ice.webp',
  thunder: '/icons/skills/93_sk_thunder.webp',
  water: '/icons/skills/94_sk_water.webp',
  blood: '/icons/skills/95_sk_blood.webp',
  // 第五关「深渊传令官」的 7 招是圣光系，不该再借用血滴图标
  holy: '/icons/skills/105_sk_holy.webp',
  // 第六关「圣翼裁决者」7 招 + 压力技 + 来源徽记（2026-12-03 素材包 v1）
  skSeraphAmbush: '/icons/boss6/132_sk_seraph_ambush.webp',
  skSeraphGrab: '/icons/boss6/133_sk_seraph_grab.webp',
  skSeraphSeal: '/icons/boss6/134_sk_seraph_seal.webp',
  skSeraphOrbs: '/icons/boss6/135_sk_seraph_orbs.webp',
  skSeraphClones: '/icons/boss6/136_sk_seraph_clones.webp',
  skSeraphRings: '/icons/boss6/137_sk_seraph_rings.webp',
  skSeraphBrand: '/icons/boss6/138_sk_seraph_brand.webp',
  skSeraphSunfall: '/icons/boss6/139_sk_seraph_sunfall.webp',
  skSrcSeraph: '/icons/boss6/144_sk_src_seraph.webp',
};

/** 战斗事件（战斗提示 toast 的前缀图标） */
export const EVENT_ICON = {
  boom: '/icons/events/96_ev_boom.webp',
  enrage: '/icons/events/97_ev_enrage.webp',
  shield: '/icons/events/98_ev_shield.webp',
  danger: '/icons/events/99_ev_danger.webp',
  melee: '/icons/events/100_ev_melee.webp',
  heal: '/icons/events/101_ev_heal.webp',
  core: '/icons/events/102_ev_core.webp',
  bind: '/icons/events/103_ev_bind.webp',
};

/**
 * toast 开头 emoji → 图标路径。
 *
 * 为什么用映射而不是把几十处 `onToast('🔥 熔岩海啸！…')` 全改掉：
 * 那些调用散在 BossMode 的二十多个技能里，逐条改字符串既容易漏、又会把
 * 玩法代码和美术资源绑死。这里只做**开头一个字符**的替换，调用方零改动；
 * 以后想加新图标，往这张表里加一行即可。
 *
 * 注意 ❄️ / 🛡️ / ☠️ / 🗡️ / ⛓️ 带变体选择符 U+FE0F，比较前统一去掉（见 stripVs）。
 */
export const TOAST_ICON = {
  '🔥': SKILL_SRC.fire,
  '❄': SKILL_SRC.ice,
  '⚡': SKILL_SRC.thunder,
  '🌊': SKILL_SRC.water,
  '🩸': SKILL_SRC.blood,
  // 圣光：没有对应 emoji，用 ✦ 当占位符（skillSource 会把 holy 技能的来源标成 '✦ 技能名'）
  '✦': SKILL_SRC.holy,
  '💥': EVENT_ICON.boom,
  '👹': EVENT_ICON.enrage,
  '🛡': EVENT_ICON.shield,
  '☠': EVENT_ICON.danger,
  '🗡': EVENT_ICON.melee,
  '💚': EVENT_ICON.heal,
  '🔶': EVENT_ICON.core,
  '⛓': EVENT_ICON.bind,
  // 顺带把几个高频 UI 符号也接上（值来自第一批 89 枚）
  '💫': '/icons/status/67_st_weak.webp',
  '💀': '/icons/ui/78_ui_dead.webp',
  '🏆': '/icons/ui/74_ui_champion.webp',
  '👑': CROWN,
  '🎲': '/icons/ui/81_ui_random.webp',
  '📶': '/icons/ui/80_ui_signal.webp',
  '✅': '/icons/ui/79_ui_confirm.webp',
  // 第六关专用前缀：①~⑦ 是 7 招，⑧ 是圣阳坠落，⑨ 是圣翼徽记（toast 正文前缀仍是单字符 token）
  '①': SKILL_SRC.skSeraphAmbush,
  '②': SKILL_SRC.skSeraphGrab,
  '③': SKILL_SRC.skSeraphSeal,
  '④': SKILL_SRC.skSeraphOrbs,
  '⑤': SKILL_SRC.skSeraphClones,
  '⑥': SKILL_SRC.skSeraphRings,
  '⑦': SKILL_SRC.skSeraphBrand,
  '⑧': SKILL_SRC.skSeraphSunfall,
  '⑨': SKILL_SRC.skSrcSeraph,
  // 第六关专属道具：emoji 兜底也换成专用图标
  '🗿': ICONS.itemSunstele,
  '☀': ICONS.itemCorona,
  '🧭': ICONS.itemCompass,
  '⚓': ICONS.itemAnchor,
};
