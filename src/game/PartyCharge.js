const rewards = {
  guard: ['格挡', 12, 3],
  rescue: ['救急治疗', 16, 5],
  flank: ['弱点命中', 6, 2.5],
  interrupt: ['打断施法', 15, 4],
  objective: ['机制完成', 25, 2],
};

export class PartyCharge {
  constructor() {
    this.cooldowns = new Map();
    this.seq = 0;
    this.until = 0;
  }

  award(kind, id, now) {
    const key = JSON.stringify([kind, id]);
    if (now < (this.cooldowns.get(key) || 0)) return null;
    this.cooldowns.set(key, now + rewards[kind][2]);
    return { kind, seq: ++this.seq };
  }

  receive(event, current, now) {
    if (!Object.hasOwn(rewards, event?.kind) || !Number.isSafeInteger(event.seq)
      || event.seq <= (this.last || 0)) return current;
    this.last = event.seq;
    const [label, points] = rewards[event.kind];
    const next = Math.min(100, current + points);
    this.until = now + 2;
    this.hint = label + ' · 全队协同 +' + points;
    return next;
  }
}
