// 成就服务端：权威判定、累计计数、积分发放、排行榜与历史补算。
//
// 存储直接挂在 players[uid].ach 上：
// - JSON / MySQL 的 players 本来就是整档案落盘，不需要新表。
// - 线上 remote 通过 writeAchEvent 把「事件」推给家里，家里用同一套 applyEvent
//   重算，天然幂等；玩家下拉时 /lb-api/boards 会把 ach 一起带回。
//
// 只统计联机 / LAN：事件来自服务器结算，不接受练习模式上报。

import {
  ACHIEVEMENTS, ACH_TOTAL, ACH_LEVEL_STEP, ACH_LEVEL_MAX,
} from '../src/data/achievements.js';
import { createBlankPlayer } from './wallet.js';

const MAX_OPS = 240;
const MAX_LOG = 60;

function clampInt(v, min, max) {
  const n = Math.round(Number(v) || 0);
  return Math.max(min, Math.min(max, n));
}

function blankAch() {
  return {
    v: 1,
    c: {
      race_finish: 0, race_wins: 0, race_streak_cur: 0, race_streak_best: 0,
      race_map_wins: 0,
      item_finish: 0, item_wins: 0, item_hit: 0, item_defend: 0, item_rescue: 0, item_comeback: 0,
      boss_classic_clear: 0, boss_hex_max: 0, boss_team_clear: 0, boss_solo_clear: 0,
      boss_classic_clears: 0, boss_team_clears: 0, boss_hex_clears: 0, boss_best_time: 0,
      online_finish: 0, online_full_finish: 0, online_team_win: 0, online_matches: 0,
      online_full_finishes: 0, online_team_wins: 0,
      tower_max: 0,
    },
    maps: {},
    bestLap: 0,
    u: {},
    ops: {},
    backfilled: 0,
  };
}

function progressValue(def, a) {
  const c = a.c || {};
  if (def.metric === 'race_map_wins') return Object.keys(a.maps || {}).length;
  if (def.metric === 'race_best_lap') return Number(a.bestLap) || 0;
  return Number(c[def.metric]) || 0;
}

/** 0~1 的进度；最快圈是“越小越好”，单独算。 */
function progressRatio(def, a) {
  const cur = progressValue(def, a);
  if (def.lowerIsBetter) {
    if (!cur) return 0;
    return Math.max(0, Math.min(1, Number(def.goal) / cur));
  }
  return Math.max(0, Math.min(1, cur / Math.max(1, Number(def.goal) || 1)));
}

function meets(def, a) {
  const cur = progressValue(def, a);
  return def.lowerIsBetter ? (cur > 0 && cur <= def.goal) : cur >= def.goal;
}

function achPoints(p) {
  const u = p?.ach?.u || {};
  let n = 0;
  for (const def of ACHIEVEMENTS) if (u[def.id]) n += def.points;
  return n;
}

function achLevel(points) {
  return Math.max(1, Math.min(ACH_LEVEL_MAX, Math.floor((Number(points) || 0) / ACH_LEVEL_STEP) + 1));
}

function hasAch(p) {
  return !!(p && p.ach && p.ach.v === 1);
}

export function createAchievements({ store, db, leaderboard } = {}) {
  const players = () => (db?.players || (db ? (db.players = {}) : {}));

  function save(p, uid) {
    // 只落盘 / 只让 store 调度写文件；这里不伪造 op，remote 的写入口由 persist 单独处理。
    try { store?.writePlayer?.(uid, p, null); } catch { /* 忽略 */ }
  }

  function logUnlock(p, def, at) {
    p.seen ||= {};
    p.log ||= [];
    p.pts = (Number(p.pts) || 0) + def.points;
    p.earned = (Number(p.earned) || 0) + def.points;
    const opId = `ach:${p.uid}:${def.id}`;
    p.seen[opId] = at;
    p.log.unshift({ id: opId, d: `成就「${def.name}」+${def.points}`, mode: 'ach', at });
    if (p.log.length > MAX_LOG) p.log.length = MAX_LOG;
  }

  /** 把能补的历史成绩补进来：竞速完赛/最快圈、BOSS 通关、天梯层数。 */
  function backfill(p, name) {
    const a = p.ach;
    const nm = String(name || p.n || '').trim();
    if (!nm) return;
    const boards = leaderboard?.raw?.() || {};
    let touched = false;
    for (const [key, list] of Object.entries(boards)) {
      for (const e of Array.isArray(list) ? list : []) {
        const team = Array.isArray(e?.p) ? e.p : [];
        const member = e?.n === nm || team.some((x) => x?.n === nm || x?.name === nm);
        if (!member) continue;
        if (key.startsWith('r:')) {
          a.c.race_finish = Math.max(a.c.race_finish, 1);
          a.c.online_finish = Math.max(a.c.online_finish, 1);
          a.c.online_matches = Math.max(a.c.online_matches, 1);
          const bl = Number(e.bl) || 0;
          if (bl > 0 && (!a.bestLap || bl < a.bestLap)) a.bestLap = bl;
          touched = true;
        } else if (key.startsWith('bt:') || key.startsWith('bs:')) {
          a.c.boss_classic_clear = 1;
          a.c.boss_classic_clears += 1;
          const humans = clampInt(key.split(':')[1], 1, 6);
          if (humans >= 2) {
            a.c.boss_team_clear = 1;
            a.c.boss_team_clears += 1;
          }
          if (humans === 1) a.c.boss_solo_clear = 1;
          const tt = Number(e.t) || 0;
          if (tt > 0 && (!a.c.boss_best_time || tt < a.c.boss_best_time)) a.c.boss_best_time = tt;
          a.c.online_finish = Math.max(a.c.online_finish, 1);
          a.c.online_matches = Math.max(a.c.online_matches, 1);
          touched = true;
        } else if (key.startsWith('hx:')) {
          a.c.boss_hex_max = Math.max(a.c.boss_hex_max, clampInt(e.c, 1, 9));
          a.c.boss_hex_clears += 1;
          a.c.online_finish = Math.max(a.c.online_finish, 1);
          a.c.online_matches = Math.max(a.c.online_matches, 1);
          touched = true;
        } else if (key.startsWith('tw:')) {
          a.c.tower_max = Math.max(a.c.tower_max, clampInt(e.c, 1, 10));
          a.c.online_finish = Math.max(a.c.online_finish, 1);
          a.c.online_matches = Math.max(a.c.online_matches, 1);
          touched = true;
        }
      }
    }
    if (touched) a.backfilled = 1;
  }

  /** 确保玩家档案 + ach 状态存在；首次进入时用榜单做一次补算。 */
  function ensure(uid, name = '') {
    const id = String(uid || '');
    if (!id) return null;
    const all = players();
    let p = all[id];
    if (!p) p = all[id] = createBlankPlayer(id);
    if (!p.ach || p.ach.v !== 1) {
      p.ach = blankAch();
      backfill(p, name || p.n);
      finalize(p, { save: false });
      save(p, id);
    }
    if (name && !p.n) p.n = String(name).slice(0, 12);
    return p;
  }

  /** 检查所有未解锁成就；返回本次新解锁条目。 */
  function finalize(p, { save: doSave = true } = {}) {
    const a = p.ach;
    const now = Date.now();
    const newly = [];
    for (const def of ACHIEVEMENTS) {
      if (a.u[def.id]) continue;
      if (!meets(def, a)) continue;
      a.u[def.id] = now;
      logUnlock(p, def, now);
      newly.push({ id: def.id, at: now, name: def.name, points: def.points, icon: def.icon });
    }
    if (newly.length && doSave) save(p, p.uid);
    return newly;
  }

  function pushRemote(op) {
    try { store?.writeAchEvent?.(op); } catch { /* 忽略 */ }
  }

  function persist(uid, p, event, data, opId, { fromRemote = false } = {}) {
    if (!fromRemote && store?.kind === 'remote') {
      pushRemote({
        id: opId,
        uid,
        kind: 'achEvent',
        event,
        data,
        n: p.n || '',
        at: Date.now(),
      });
      return;
    }
    save(p, uid);
  }

  function applyEvent(uid, name, event, data = {}, opts = {}) {
    const p = ensure(uid, name);
    if (!p) return { ok: false, newly: [] };
    const a = p.ach;
    const opId = String(opts.opId || '');
    if (opId) {
      a.ops ||= {};
      if (a.ops[opId]) return { ok: true, duplicate: true, newly: [], player: p };
      a.ops[opId] = Date.now();
      const ids = Object.keys(a.ops);
      for (let i = 0; i < ids.length - MAX_OPS; i++) delete a.ops[ids[i]];
    }

    if (event === 'race') {
      // 只有真人完赛才计入成就；DNF 不算“完成”。
      if (data.finished === false) return { ok: true, newly: [], player: p };
      a.c.online_finish += 1;
      a.c.online_matches += 1;
      const mode = String(data.mode || '');
      if (mode === 'race') {
        a.c.race_finish += 1;
        if (Number(data.rank) === 1) {
          a.c.race_wins += 1;
          a.c.race_streak_cur += 1;
          a.c.race_streak_best = Math.max(a.c.race_streak_best, a.c.race_streak_cur);
          const mapId = String(data.mapId || '');
          if (mapId) {
            a.maps[mapId] = 1;
            a.c.race_map_wins = Object.keys(a.maps).length;
          }
        } else {
          a.c.race_streak_cur = 0;
        }
        const bl = Number(data.bestLap) || 0;
        if (bl > 0 && (!a.bestLap || bl < a.bestLap)) a.bestLap = bl;
      } else if (mode === 'item') {
        a.c.item_finish += 1;
        const st = data.stats || {};
        a.c.item_hit += Math.max(0, Math.round(Number(st.hit) || 0));
        a.c.item_defend += Math.max(0, Math.round(Number(st.defend) || 0));
        a.c.item_rescue += Math.max(0, Math.round(Number(st.rescue) || 0));
        if (Number(data.rank) === 1) {
          a.c.item_wins += 1;
          if ((Number(st.taken) || 0) >= 5) a.c.item_comeback = 1;
        }
      }
      if (data.teamWin === true) {
        a.c.online_team_win = 1;
        a.c.online_team_wins += 1;
      }
      if (data.humans >= 8 && data.allFinished === true) {
        a.c.online_full_finish = 1;
        a.c.online_full_finishes += 1;
      }
    } else if (event === 'boss') {
      a.c.online_finish += 1;
      a.c.online_matches += 1;
      const variant = String(data.variant || 'classic');
      const humans = clampInt(data.humans, 1, 6);
      if (variant === 'hex') {
        a.c.boss_hex_max = Math.max(a.c.boss_hex_max, clampInt(data.cleared, 0, 9));
        if ((Number(data.cleared) || 0) >= 1) a.c.boss_hex_clears += 1;
      } else if (data.victory === true) {
        a.c.boss_classic_clear = 1;
        a.c.boss_classic_clears += 1;
        if (humans >= 2) {
          a.c.boss_team_clear = 1;
          a.c.boss_team_clears += 1;
        }
        if (humans === 1) a.c.boss_solo_clear = 1;
        const tt = Number(data.totalTime) || 0;
        if (tt > 0 && (!a.c.boss_best_time || tt < a.c.boss_best_time)) a.c.boss_best_time = tt;
      }
    } else if (event === 'tower') {
      a.c.online_finish += 1;
      a.c.online_matches += 1;
      a.c.tower_max = Math.max(a.c.tower_max, clampInt(data.layer, 1, 10));
    } else {
      return { ok: false, newly: [], player: p };
    }

    const newly = finalize(p, { save: false });
    persist(uid, p, event, data, opId, { fromRemote: opts.fromRemote === true });
    return { ok: true, newly, player: p };
  }

  /** 家里收到线上推来的 achEvent 时调用；重复 id 直接忽略。 */
  function applyOp(op) {
    if (!op || op.kind !== 'achEvent') return { ok: false, newly: [] };
    const uid = String(op.uid || '');
    if (!uid) return { ok: false, newly: [] };
    return applyEvent(uid, op.n || '', op.event, op.data || {}, {
      opId: op.id, fromRemote: true,
    });
  }

  function board() {
    const list = [];
    for (const [uid, p] of Object.entries(players())) {
      if (!hasAch(p)) continue;
      const pts = achPoints(p);
      list.push({
        uid,
        n: p.n || '',
        pts,
        level: achLevel(pts),
        done: Object.keys(p.ach.u || {}).length,
        total: ACH_TOTAL,
      });
    }
    list.sort((x, y) => (y.pts - x.pts) || (y.done - x.done) || String(x.n).localeCompare(String(y.n)));
    return list;
  }

  function snapshot(uid, name = '', { withBoard = true } = {}) {
    const p = ensure(uid, name);
    if (!p) {
      return {
        ok: true, uid: '', name: '', points: 0, level: 1, unlocked: 0,
        total: ACH_TOTAL, completion: 0, items: {}, top: [], rank: 0,
      };
    }
    const a = p.ach;
    const points = achPoints(p);
    const items = {};
    for (const def of ACHIEVEMENTS) {
      const at = a.u[def.id] || 0;
      items[def.id] = {
        at,
        cur: progressValue(def, a),
        p: progressRatio(def, a),
      };
    }
    const unlocked = Object.keys(a.u || {}).length;
    let top = [];
    let rank = 0;
    let totalPlayers = 0;
    if (withBoard) {
      const all = board();
      totalPlayers = all.length;
      top = all.slice(0, 50).map((x, i) => ({
        rank: i + 1, n: x.n, pts: x.pts, level: x.level, done: x.done, me: x.uid === p.uid,
      }));
      const at = all.findIndex((x) => x.uid === p.uid);
      rank = at >= 0 ? at + 1 : 0;
    }
    return {
      ok: true,
      uid: p.uid,
      name: p.n || name || '',
      points,
      level: achLevel(points),
      unlocked,
      total: ACH_TOTAL,
      completion: ACH_TOTAL ? unlocked / ACH_TOTAL : 0,
      items,
      top,
      rank,
      totalPlayers,
      at: Date.now(),
    };
  }

  return { ensure, applyEvent, applyOp, snapshot, board, achPoints };
}
