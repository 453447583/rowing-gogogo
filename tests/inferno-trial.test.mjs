import assert from 'node:assert/strict';
import { InfernoTrial, TRIAL_PHASES, COOLING } from '../src/game/InfernoTrial.js';
import { BOSS_SKILLS } from '../src/data/bosses.js';

for (const phase of TRIAL_PHASES) {
  for (const skill of phase.skills) assert.equal(BOSS_SKILLS[skill]?.id, skill);
}
const boss = { hpRatio: 1 };
const trial = new InfernoTrial();
const pilot = { alive: true, boat: { pos: { x: -11, z: 10 } } };
const players = new Map([['pilot', pilot]]);
trial.advance(boss);
assert.equal(trial.phase, 0);
boss.hpRatio = 0.5;
trial.advance(boss);
assert.equal(trial.phase, 1);
trial.start(players);
assert.equal(trial.duration, 24);
trial.tick(0.825, players);
pilot.boat.pos.x = 0;
trial.tick(1, players);
assert.equal(trial.cores[0].progress, 0.5);
const remote = new InfernoTrial();
remote.sync(trial.snapshot(0));
assert.deepEqual(remote.snapshot(0), trial.snapshot(0));
for (const core of trial.cores) {
  pilot.boat.pos = { x: core.x, z: core.z };
  assert.equal(trial.tick(1.7, players).length, 1);
}
assert.equal(trial.result, 'won');
assert.match(trial.hud(8).text, /×1.7/);
assert.doesNotMatch(trial.hud(0).text, /接近金色/);
for (const [ratio, phase] of [[0.5, 2], [0.3, 3], [0.1, 4]]) {
  boss.hpRatio = ratio;
  assert.ok(trial.advance(boss));
  assert.equal(trial.phase, phase);
  assert.deepEqual(boss.skillDeck, TRIAL_PHASES[phase].skills);
}
const team = new InfernoTrial();
const runner = { alive: true, onFoot: true, footPos: { x: 11, z: -10 } };
players.set('runner', runner);
team.advance({ hpRatio: 0.75 });
team.start(players);
assert.equal(team.duration, 16);
assert.equal(team.tick(1, players).length, 1);
runner.footPos.z = 10;
team.tick(2, players);
team.tick(14, players);
assert.equal(team.result, 'failed');
assert.deepEqual(team.failedSides, [-1]);
assert.ok(team.advance({ hpRatio: 0.5 }));
remote.sync(team.snapshot(0));
assert.deepEqual(remote.failedSides, [-1]);
pilot.boat.pos = COOLING[0];
assert.equal(remote.hud(0, { zones: COOLING, warn: 4, t: 1 }, pilot).tone, 'blue');
console.log('Inferno trial passed');
