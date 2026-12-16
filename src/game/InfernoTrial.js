export const TRIAL_PHASES = [
  { name: '潮汐初鸣', skills: ['lavaTsunami', 'sweep', 'biteCombo'], hint: '横移避浪 · 蓝色光柱可避热浪' },
  { name: '四核封印', skills: ['sweep', 'lavaTsunami'], hint: '分头接近金色核心 · 进入光环引导' },
  { name: '龙鳞风暴', skills: ['scaleRain', 'wingShockAir', 'dive', 'summonGate', 'overheat'], hint: '留意头顶落点 · 清理召唤物' },
  { name: '焚海日轮', skills: ['twinTsunami', 'infernoBeam', 'scaleRainX', 'biteCombo'], hint: '错开双浪 · 躲到礁石后避开龙息' },
  { name: '落日终焉', skills: ['sweep', 'biteCombo', 'infernoBeam'], hint: '终局 · 绕向侧后集中输出' },
];

export const CORE_RANGE = 5;
export const CORE_SITES = [[-11, 10], [-11, -10], [11, 10], [11, -10]];
export const COOLING = [[0, 18], [-16, -3], [16, -3]].map(([x, z]) => ({ x, z, r: 5.8 }));

export function trialPhase(ratio) {
  return ratio <= 0.1 ? 4 : ratio <= 0.3 ? 3 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 1 : 0;
}

export class InfernoTrial {
  constructor(theme = 2) {
    this.sites = theme === 3 ? [[-11, 10], [-6, -10], [6, 10], [11, -10]] : CORE_SITES;
    this.cooling = COOLING.map(zone => theme === 3 && zone.x < 0 ? { ...zone, z: 1 } : zone);
    this.phase = -1;
    this.result = 'waiting';
    this.left = 0;
    this.duration = 0;
    this.cores = [];
    this.failedSides = [];
  }

  get sealed() {
    return this.result === 'waiting' || this.result === 'active';
  }

  advance(boss) {
    const next = Math.min(this.sealed ? 1 : 4, trialPhase(boss.hpRatio));
    if (next <= this.phase) return false;
    this.phase = next;
    if (boss.variant !== 'hex') boss.skillDeck = [...TRIAL_PHASES[next].skills];
    return true;
  }

  start(players) {
    const humans = [...players.values()].filter(player => !player.ai && player.alive).length;
    this.duration = humans <= 1 ? 24 : 16;
    this.left = this.duration;
    this.result = 'active';
    this.cores = this.sites.map(([x, z]) => ({ x, z, progress: 0, count: 0 }));
  }

  tick(dt, players) {
    if (this.result !== 'active') return [];
    const completed = [];
    const elapsed = Math.min(this.left, dt);
    for (const core of this.cores) {
      if (core.progress >= 1) continue;
      core.count = 0;
      for (const player of players.values()) {
        if (!player.alive) continue;
        const pos = player.onFoot ? player.footPos : player.boat?.pos;
        if (pos && Math.hypot(pos.x - core.x, pos.z - core.z) <= CORE_RANGE) core.count++;
      }
      if (!core.count) continue;
      core.progress = Math.min(1, core.progress + elapsed * (core.count > 1 ? 1.65 : 1) / 1.65);
      if (core.progress >= 1) completed.push(core);
    }
    this.left -= elapsed;
    if (this.cores.every(core => core.progress >= 1)) this.result = 'won';
    else if (this.left <= 0) {
      this.result = 'failed';
      this.failedSides = [...new Set(this.cores.filter(core => core.progress < 1).map(core => Math.sign(core.x)))];
    }
    return completed;
  }

  snapshot(weak) {
    return {
      phase: this.phase, result: this.result, left: +this.left.toFixed(2), duration: this.duration,
      weak: +weak.toFixed(2), sides: this.failedSides,
      cores: this.result === 'active' ? this.cores.map(core => [Math.floor(core.progress * 1000), core.count]) : [],
    };
  }

  sync(state) {
    this.phase = state.phase;
    this.result = state.result;
    this.left = state.left;
    this.duration = state.duration;
    this.failedSides = state.sides;
    this.cores = state.cores.map(([progress, count], index) => ({
      x: this.sites[index][0], z: this.sites[index][1], progress: progress / 1000, count,
    }));
  }

  hud(weak, mech, player, hex = false) {
    const phase = TRIAL_PHASES[Math.max(0, this.phase)];
    const pos = player?.onFoot ? player.footPos : player?.boat?.pos;
    let text = phase.hint;
    if (hex && this.phase === 2) text = '随机连招 · 留意预警和召唤物';
    if (hex && this.phase === 3) text = '火龙狂暴 · 分散躲避连招';
    let tone = 'gold';
    let meter = 0;
    if (this.result === 'active') {
      const pending = this.cores.filter(core => core.progress < 1);
      const distance = core => Math.hypot(core.x - pos.x, core.z - pos.z);
      const near = pos && pending.sort((first, second) => distance(first) - distance(second))[0];
      const action = near && distance(near) <= CORE_RANGE
        ? (near.count > 1 ? '协作引导 ' : '引导中 ') + Math.floor(near.progress * 100) + '%'
        : near ? '最近金环 ' + Math.ceil(distance(near)) + 'm · 双人加速' : '进入金环引导';
      text = '破核 ' + (4 - pending.length) + '/4　' + action + '　' + Math.ceil(this.left) + 's';
      meter = this.left / this.duration;
    } else if (weak > 0) {
      text = '四核已破 · 集火 ×1.7　' + weak.toFixed(1) + 's';
      meter = weak / 8;
      tone = 'blue';
    } else if (mech) {
      const inside = pos && mech.zones.some(zone => Math.hypot(pos.x - zone.x, pos.z - zone.z) < zone.r - 0.4);
      const left = (mech.active ? mech.dur : 0) + mech.warn - mech.t;
      const action = inside ? '冷却区内 · 保持位置' : '焚海热浪 · 进入蓝柱';
      text = action + (mech.active ? '　剩余 ' : '　即将生效 ') + Math.max(0, left).toFixed(1) + 's';
      meter = left / (mech.active ? mech.dur : mech.warn);
      tone = inside ? 'blue' : 'red';
    } else if (this.phase === 1 && !this.sealed) {
      text = '封印已解除 · 集火火龙至半血';
    }
    return { name: phase.name, text, tone, meter, phase: this.phase };
  }
}
