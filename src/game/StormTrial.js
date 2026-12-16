export const RODS = [[0,22],[-23,0],[0,-22],[23,0]];
export const ROD_RADIUS = 5.5;
const phases = [
  ['铁港交锋', '横移躲冲锋 · 绕到侧后方反击', ['charge','slash','rushCombo','thunder']],
  ['四塔引雷', '封锁解除 · 攻击骑士至半血', ['slash','thunder','sweep']],
  ['雷狱瞬影', '留意瞬移落点 · 避开磁场', ['blinkSlash','slam','rushCombo','thunder']],
  ['港湾崩塌', '吊机倾覆 · 避开橙色带电水域', ['gridThunder','blinkSlash','charge','slam','rushCombo']],
  ['最后冲锋', '横移避开冲锋 · 格挡可使骑士跪地', ['charge','rushCombo','slash']],
];

function position(player) {
  return player?.onFoot ? player.footPos : player?.boat?.pos;
}

export class StormTrial {
  constructor() {
    this.phase = -1;
    this.state = 'waiting';
    this.lit = [];
    this.target = null;
    this.left = 0;
    this.round = 0;
    this.flash = 0;
    this.final = 'waiting';
  }

  get sealed() { return this.state === 'waiting' || this.state === 'mark'; }

  advance(boss) {
    const ratio = boss.hpRatio;
    const next = this.sealed ? (ratio <= .75 ? 1 : 0) : ratio <= .100001 ? 4 : ratio <= .3 ? 3 : ratio <= .500001 ? 2 : 1;
    if (next <= this.phase) return false;
    this.phase = next;
    if (boss.variant !== 'hex') boss.skillDeck = [...phases[next][2]];
    return true;
  }

  cap(hp, max, amount) {
    const floor = this.sealed ? .5 : this.final === 'waiting' || this.final === 'casting' ? .1 : 0;
    return Math.min(amount, Math.max(0, hp - max * floor));
  }

  choose(players) {
    const live = [...players.values()].filter(player => player.alive && position(player));
    const humans = live.filter(player => !player.ai);
    const pool = humans.length ? humans : live;
    this.target = pool.length ? pool[(this.startIndex + this.round) % pool.length].id : null;
  }

  start(players, random = Math.random()) {
    this.state = 'mark';
    this.startIndex = Math.floor(random * Math.max(1, players.size));
    this.left = 9;
    this.choose(players);
  }

  nearest(player) {
    const pos = position(player);
    if (!pos) return null;
    return RODS.map(([x,z], index) => ({ index, x, z, distance: Math.hypot(x-pos.x, z-pos.z) }))
      .filter(site => !this.lit.includes(site.index)).sort((a,b) => a.distance-b.distance)[0];
  }

  tick(dt, players) {
    if (this.state !== 'mark') return null;
    if (!players.get(this.target)?.alive) {
      this.choose(players);
      this.left = Math.max(this.left, 6);
    }
    if (this.target == null) return null;
    this.left -= dt;
    if (this.left > 0) return null;
    const player = players.get(this.target);
    const site = this.nearest(player);
    const success = site && site.distance <= ROD_RADIUS;
    if (success) this.lit.push(site.index);
    const point = success ? site : position(player);
    const strike = { x: point.x, z: point.z, success: !!success, id: this.target };
    this.round++;
    this.strike = strike;
    this.flash = .48;
    if (this.lit.length >= 2 || this.round >= 3) {
      this.state = this.lit.length >= 2 ? 'won' : 'failed';
      this.target = null;
      this.left = 0;
    } else {
      this.choose(players);
      this.left = 7;
    }
    return strike;
  }

  snapshot() {
    const {phase,state,lit,target,left,round,final,strike,flash} = this;
    return {phase,state,lit:[...lit],target,left,round,final,strike,flash};
  }

  hud(player, boss, mech, players, hex) {
    const [name,hint] = phases[Math.max(this.phase,0)];
    let text = hex && this.phase === 2 ? '随机连招 · 避开磁场' : hint;
    let tone = 'gold', meter = 0;
    if (this.state === 'mark') {
      const marked = this.target === player?.id;
      const distance = this.nearest(player)?.distance ?? Infinity;
      const safe = distance <= ROD_RADIUS;
      const target = players.get(this.target);
      const action = marked ? safe ? '已接地 · 留在圈内' : '你被点名 · 进入蓝圈 ' + Math.ceil(distance) + 'm'
        : (target?.name || '队友') + ' 引雷 · 远离落点';
      text = '引雷 ' + this.lit.length + '/2　' + action + '　' + this.left.toFixed(1) + 's';
      tone = marked && !safe ? 'red' : 'blue';
      meter = this.left / (this.round ? 7 : 9);
    } else if (boss.staggerTimer > 0) {
      text = '骑士失衡 · 集火 ×2.2　' + boss.staggerTimer.toFixed(1) + 's';
      tone = 'blue';
      meter = Math.min(1,boss.staggerTimer/5);
    } else if (this.phase === 4 && this.final === 'spent') {
      text = '骑士力竭 · 集中输出';
    } else if (mech) {
      const left = Math.max(0, mech.warn + (mech.active ? mech.dur : 0) - mech.t);
      text = (mech.active ? '水域带电 · 远离橙圈' : '磁场将至 · 离开橙圈') + '　' + left.toFixed(1) + 's';
      tone = 'red';
      meter = left / (mech.active ? mech.dur : mech.warn);
    }
    return { name, text, tone, meter, phase: this.phase };
  }
}
