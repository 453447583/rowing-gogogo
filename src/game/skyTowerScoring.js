import { SKY_TOWER } from '../data/skyTowerRun.js';

const RULES = SKY_TOWER.SCORING;

function scoreRows(rows, target) {
  const standings = rows.slice().sort((a, b) => b.raw - a.raw);
  let place = 0;
  return standings.map((row, i) => {
    if (i === 0 || standings[i - 1].raw !== row.raw) place = i;
    const performance = Math.round(RULES.PERFORMANCE * Math.min(1, Math.max(0, row.raw / target)));
    const placement = row.raw > 0 ? (RULES.PLACEMENT[place] || 0) : 0;
    return {
      ...row, place: row.raw > 0 ? place + 1 : null, performance, placement,
      score: Math.max(0, performance + placement - row.penalty),
    };
  });
}

export function scoreTowerLayer(layer, players, teamMode) {
  const target = RULES.TARGETS[layer];
  const individuals = scoreRows(players, target);
  let teams = [];
  if (teamMode) {
    // 球、包子、皇冠都是全场唯一目标，按全队完成次数结算。
    const sharedObjective = layer === 0 || layer === 1 || layer === 9;
    const rows = ['blue', 'red'].flatMap((id) => {
      const members = players.filter((p) => p.team === id);
      if (!members.length) return [];
      const total = (key) => members.reduce((sum, p) => sum + p[key], 0);
      const raw = total('raw') / (sharedObjective ? 1 : members.length);
      return [{ id, raw, penalty: Math.round(total('penalty') / members.length) }];
    });
    teams = scoreRows(rows, target);
  }
  return { layer, individuals, teams };
}

export function towerEventLayer(type) {
  if (typeof type !== 'string') return null;
  if (type.startsWith('foot')) return 0;
  if (type.startsWith('deliver') || type.startsWith('bubble')) return 1;
  if (type.startsWith('towerBomb') || type.startsWith('item')) return 2;
  if (type.startsWith('towerBoss')) return 3;
  if (type.startsWith('towerBolt')) return 4;
  if (type.startsWith('towerDef')) return 5;
  if (type.startsWith('towerShrink')) return 6;
  if (type.startsWith('towerDrop')) return 7;
  if (type.startsWith('towerBridge')) return 8;
  if (type.startsWith('towerCrown')) return 9;
  return null;
}
