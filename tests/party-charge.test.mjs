import assert from 'node:assert/strict';
import { PartyCharge } from '../src/game/PartyCharge.js';
import { InfernoTrial, CORE_RANGE } from '../src/game/InfernoTrial.js';
import { getBossTheme } from '../src/data/bossThemes.js';
import { buildRunPlan } from '../src/data/hexRun.js';

const host = new PartyCharge();
for (let theme = 1; theme <= 6; theme++) {
  const trial = new InfernoTrial(theme);
  trial.start(new Map());
  const client = new InfernoTrial(theme);
  client.sync(trial.snapshot(0));
  assert.deepEqual(client.cores, trial.cores);
  for (const point of [...trial.cores, ...trial.cooling]) {
    for (const rock of getBossTheme(theme).rocks.layout) {
      assert.ok(Math.hypot(point.x - rock.x, point.z - rock.z) >= rock.r + (point.r ?? CORE_RANGE));
    }
  }
}
const peer = new PartyCharge();
let charge = 0;
for (const [kind, gain] of Object.entries({ guard: 12, rescue: 16, flank: 6, interrupt: 15, objective: 25 })) {
  const event = host.award(kind, 'a', 1);
  assert.equal(host.award(kind, 'a', 1.1), null);
  assert.equal(host.receive(event, charge, 1), charge + gain);
  charge = peer.receive(event, charge, 1);
  assert.equal(peer.receive(event, charge, 1), charge);
  assert.equal(peer.until, 3);
}
assert.equal(charge, 74);
assert.ok(host.award('guard', 'b', 1.2));
assert.equal(host.receive(host.award('guard', 'a', 4), 99, 4), 100);
let runs = 0;
for (let seed = 1; seed <= 100; seed++) {
  for (const entry of buildRunPlan(seed).stages) {
    if (entry.bossId !== 'dragon_inferno') continue;
    const boss = { variant: 'hex', skillDeck: [...entry.skills] };
    const trial = new InfernoTrial();
    for (const ratio of [1, .75, .5, .3, .1]) {
      boss.hpRatio = ratio;
      trial.advance(boss);
      if (ratio === .75) trial.result = 'won';
      assert.deepEqual(boss.skillDeck, entry.skills);
    }
    runs++;
  }
}
assert.ok(runs);
console.log('Party charge and Hex trials passed', runs);
