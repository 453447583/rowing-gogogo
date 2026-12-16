// 成就定义：服务端判定与前端展示共用同一份，新增成就只改这里。
//
// 规则（2026-12-09 与用户确认）：
// - 只统计联机 / 局域网成绩，练习模式不算。
// - 普通 60、进阶 100、隐藏 / 硬核 150；积分与成就点数同值。
// - 每 100 成就点 1 级，满级 30。
// - 图标先用现有素材占位，正式图放 public/icons/achievements/<id>.webp 后直接替换路径。
// - 2026-12-14：图标走生成清单（skillIconManifest.js#achievementIcon）——目录里有真图就用，
//   没有继续用下面的旧占位，成就图分批交付也不会破图。新图到位后跑 npm run icons:manifest 即可。

import { achievementIcon } from '../ui/skillIconManifest.js';

export const ACH_LEVEL_STEP = 100;
export const ACH_LEVEL_MAX = 30;

export const ACH_CATEGORIES = [
  { id: 'race', name: '竞速', color: '#FF8C61' },
  { id: 'item', name: '道具', color: '#8FD9C0' },
  { id: 'boss', name: 'BOSS', color: '#B9A6F2' },
  { id: 'online', name: '联机', color: '#FFD166' },
];

/**
 * metric 说明：
 * - 计数类：race_finish / race_wins / item_hit …，直接累加。
 * - 最大值类：race_streak / boss_hex_max / tower_max，取历史最高。
 * - 最小值为好：race_best_lap，越快越接近完成。
 * - 标记类：item_comeback / boss_solo_clear …，0 或 1。
 */
export const ACHIEVEMENTS = [
  // ---------- 竞速 ----------
  {
    id: 'race_first_finish', cat: 'race', name: '初航完赛', points: 60,
    desc: '完成第 1 场联机竞速（练习模式不计）', metric: 'race_finish', goal: 1,
    icon: '/icons/modes/36_mode_race.webp',
  },
  {
    id: 'race_first_win', cat: 'race', name: '首夺桂冠', points: 60,
    desc: '首次获得联机竞速第 1 名', metric: 'race_wins', goal: 1,
    icon: '/icons/tower/123_st_l10_crown.webp',
  },
  {
    id: 'race_streak_3', cat: 'race', name: '三连冠', points: 100,
    desc: '连续 3 场联机竞速获得第 1 名', metric: 'race_streak_best', goal: 3,
    icon: '/icons/events/97_ev_enrage.webp',
  },
  {
    id: 'race_wins_10', cat: 'race', name: '十胜船长', points: 100,
    desc: '累计 10 场联机竞速获得第 1 名', metric: 'race_wins', goal: 10,
    icon: '/icons/events/102_ev_core.webp',
  },
  {
    id: 'race_all_maps', cat: 'race', name: '全图制霸', points: 100,
    desc: '在 3 张不同竞速地图各获得 1 次第 1 名', metric: 'race_map_wins', goal: 3,
    icon: '/icons/maps/47_map_lake.webp',
  },
  {
    id: 'race_best_lap', cat: 'race', name: '浪尖时速', points: 150,
    desc: '任意竞速地图单场最快圈不超过 45 秒', metric: 'race_best_lap', goal: 45,
    icon: '/icons/items/01_nitro.webp', lowerIsBetter: true, unit: '秒',
  },
  {
    id: 'race_finish_50', cat: 'race', name: '百场竞速', points: 100,
    desc: '累计完成 50 场联机竞速', metric: 'race_finish', goal: 50,
    icon: '/icons/modes/36_mode_race.webp',
  },
  {
    id: 'race_wins_25', cat: 'race', name: '二十五胜', points: 150,
    desc: '累计 25 场联机竞速获得第 1 名', metric: 'race_wins', goal: 25,
    icon: '/icons/events/102_ev_core.webp',
  },
  {
    id: 'race_maps_5', cat: 'race', name: '五图霸主', points: 100,
    desc: '在 5 张不同竞速地图各获得 1 次第 1 名', metric: 'race_map_wins', goal: 5,
    icon: '/icons/maps/47_map_lake.webp',
  },
  {
    id: 'race_best_lap_38', cat: 'race', name: '破浪时速', points: 150,
    desc: '任意竞速地图单场最快圈不超过 38 秒', metric: 'race_best_lap', goal: 38,
    icon: '/icons/items/01_nitro.webp', lowerIsBetter: true, unit: '秒',
  },

  // ---------- 道具 ----------
  {
    id: 'item_first_finish', cat: 'item', name: '道具启航', points: 60,
    desc: '完成第 1 场联机道具赛', metric: 'item_finish', goal: 1,
    icon: '/icons/modes/37_mode_item.webp',
  },
  {
    id: 'item_hit_50', cat: 'item', name: '百发百中', points: 100,
    desc: '累计用道具命中对手 50 次', metric: 'item_hit', goal: 50,
    icon: '/icons/items/05_homing_missile.webp',
  },
  {
    id: 'item_defend_20', cat: 'item', name: '铜墙铁壁', points: 100,
    desc: '累计成功防御 20 次道具攻击', metric: 'item_defend', goal: 20,
    icon: '/icons/items/04_shield.webp',
  },
  {
    id: 'item_first_win', cat: 'item', name: '道具赛冠军', points: 60,
    desc: '首次获得联机道具赛第 1 名', metric: 'item_wins', goal: 1,
    icon: '/icons/items/10_angel.webp',
  },
  {
    id: 'item_rescue_10', cat: 'item', name: '救生员', points: 100,
    desc: '累计救援队友 10 次', metric: 'item_rescue', goal: 10,
    icon: '/icons/events/101_ev_heal.webp',
  },
  {
    id: 'item_comeback', cat: 'item', name: '绝地反击', points: 150, hidden: true,
    desc: '单局被击中 5 次以上仍获得第 1 名', metric: 'item_comeback', goal: 1,
    icon: '/icons/items/06_vortex.webp',
  },
  {
    id: 'item_finish_30', cat: 'item', name: '道具老手', points: 100,
    desc: '累计完成 30 场联机道具赛', metric: 'item_finish', goal: 30,
    icon: '/icons/modes/37_mode_item.webp',
  },
  {
    id: 'item_hit_200', cat: 'item', name: '火力全开', points: 150,
    desc: '累计用道具命中对手 200 次', metric: 'item_hit', goal: 200,
    icon: '/icons/items/05_homing_missile.webp',
  },
  {
    id: 'item_defend_60', cat: 'item', name: '铁壁专家', points: 100,
    desc: '累计成功防御 60 次道具攻击', metric: 'item_defend', goal: 60,
    icon: '/icons/items/04_shield.webp',
  },
  {
    id: 'item_rescue_30', cat: 'item', name: '金牌救生员', points: 150,
    desc: '累计救援队友 30 次', metric: 'item_rescue', goal: 30,
    icon: '/icons/events/101_ev_heal.webp',
  },

  // ---------- BOSS ----------
  {
    id: 'boss_first_clear', cat: 'boss', name: '初次讨伐', points: 60,
    desc: '首次通关经典 BOSS', metric: 'boss_classic_clear', goal: 1,
    icon: '/icons/boss/54_boss_abyss_dragon.webp',
  },
  {
    id: 'boss_hex_1', cat: 'boss', name: '深渊来客', points: 60,
    desc: '首次通关海克斯 1 层', metric: 'boss_hex_max', goal: 1,
    icon: '/icons/boss/104_boss_herald.webp',
  },
  {
    id: 'boss_hex_4', cat: 'boss', name: '四层深渊', points: 100,
    desc: '海克斯单次通关 4 层', metric: 'boss_hex_max', goal: 4,
    icon: '/icons/boss/59_diff_elite.webp',
  },
  {
    id: 'boss_hex_8', cat: 'boss', name: '八层征服', points: 150,
    desc: '海克斯单次通关 8 层', metric: 'boss_hex_max', goal: 8,
    icon: '/icons/boss/60_diff_nightmare.webp',
  },
  {
    id: 'boss_team_clear', cat: 'boss', name: '组队讨伐', points: 100,
    desc: '2 人以上组队通关经典 BOSS', metric: 'boss_team_clear', goal: 1,
    icon: '/icons/boss/56_boss_thunder_knight.webp',
  },
  {
    id: 'boss_solo_clear', cat: 'boss', name: '孤胆深渊', points: 150, hidden: true,
    desc: '单人通关经典 BOSS', metric: 'boss_solo_clear', goal: 1,
    icon: '/icons/boss/57_boss_blood_demon.webp',
  },
  {
    id: 'boss_classic_10', cat: 'boss', name: '十次讨伐', points: 100,
    desc: '累计通关经典 BOSS 10 次', metric: 'boss_classic_clears', goal: 10,
    icon: '/icons/boss/54_boss_abyss_dragon.webp',
  },
  {
    id: 'boss_team_10', cat: 'boss', name: '组队专家', points: 100,
    desc: '累计组队通关经典 BOSS 10 次', metric: 'boss_team_clears', goal: 10,
    icon: '/icons/boss/56_boss_thunder_knight.webp',
  },
  {
    id: 'boss_hex_5', cat: 'boss', name: '深渊常客', points: 100,
    desc: '累计通关海克斯 5 次', metric: 'boss_hex_clears', goal: 5,
    icon: '/icons/boss/104_boss_herald.webp',
  },
  {
    id: 'boss_fast_180', cat: 'boss', name: '速战速决', points: 150,
    desc: '任意一次经典 BOSS 通关用时不超过 180 秒', metric: 'boss_best_time', goal: 180,
    icon: '/icons/boss/59_diff_elite.webp', lowerIsBetter: true, unit: '秒',
  },

  // ---------- 联机 ----------
  {
    id: 'online_first', cat: 'online', name: '初次联机', points: 60,
    desc: '完成第 1 场局域网或在线联机对局', metric: 'online_finish', goal: 1,
    icon: '/icons/modes/39_mode_monster.webp',
  },
  {
    id: 'online_full_room', cat: 'online', name: '满员起航', points: 100,
    desc: '8 人房间全员完赛', metric: 'online_full_finish', goal: 1,
    icon: '/icons/avatars/av_anchor.webp',
  },
  {
    id: 'online_team_win', cat: 'online', name: '团队首胜', points: 60,
    desc: '组队赛获胜', metric: 'online_team_win', goal: 1,
    icon: '/icons/avatars/av_whale.webp',
  },
  {
    id: 'tower_first', cat: 'online', name: '天梯新星', points: 60,
    desc: '云端天梯首次通关第 1 层', metric: 'tower_max', goal: 1,
    icon: '/icons/tower/114_st_l01_football.webp',
  },
  {
    id: 'tower_reach_10', cat: 'online', name: '天梯十层', points: 100,
    desc: '云端天梯到达第 10 层', metric: 'tower_max', goal: 10,
    icon: '/icons/tower/123_st_l10_crown.webp',
  },
  {
    id: 'online_matches_50', cat: 'online', name: '百场老将', points: 150, hidden: true,
    desc: '累计完成 50 场联机对局', metric: 'online_matches', goal: 50,
    icon: '/icons/avatars/av_wave.webp',
  },
  {
    id: 'online_team_wins_10', cat: 'online', name: '组队十胜', points: 150,
    desc: '累计在组队赛中获胜 10 次', metric: 'online_team_wins', goal: 10,
    icon: '/icons/avatars/av_whale.webp',
  },
  {
    id: 'online_full_5', cat: 'online', name: '满员常客', points: 100,
    desc: '累计 5 次 8 人房间全员完赛', metric: 'online_full_finishes', goal: 5,
    icon: '/icons/avatars/av_anchor.webp',
  },
  {
    id: 'tower_reach_5', cat: 'online', name: '天梯五层', points: 60,
    desc: '云端天梯到达第 5 层', metric: 'tower_max', goal: 5,
    icon: '/icons/tower/114_st_l01_football.webp',
  },
  {
    id: 'online_matches_100', cat: 'online', name: '百场航行', points: 150,
    desc: '累计完成 100 场联机对局', metric: 'online_matches', goal: 100,
    icon: '/icons/avatars/av_wave.webp',
  },
];

export const ACH_BY_ID = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));

/** 成就展示图：清单里有真图用真图，否则回落定义里的旧占位图标。 */
export function achIconSrc(def) {
  if (!def) return '';
  return achievementIcon(def.id) || def.icon || '';
}
export const ACH_TOTAL = ACHIEVEMENTS.length;
export const ACH_POINTS_TOTAL = ACHIEVEMENTS.reduce((n, a) => n + a.points, 0);

export function achLevel(points) {
  return Math.max(1, Math.min(ACH_LEVEL_MAX, Math.floor((Number(points) || 0) / ACH_LEVEL_STEP) + 1));
}
