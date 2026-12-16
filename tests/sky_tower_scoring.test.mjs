import assert from 'node:assert/strict';
import { SKY_TOWER } from '../src/data/skyTowerRun.js';
import { scoreTowerLayer } from '../src/game/skyTowerScoring.js';

const player = (id, raw, team = '', penalty = 0) => ({ id, team, raw, penalty });
for (const [layer, target] of SKY_TOWER.SCORING.TARGETS.entries()) {
  const { individuals } = scoreTowerLayer(layer, [
    player('first', target * 2), player('second', target / 2),
    player('third', 0), player('fourth', -2),
  ], false);
  assert.deepEqual(individuals.map((p) => p.score), [100, 55, 0, 0]);
}

const tied = scoreTowerLayer(0, [player('a', 3), player('b', 3), player('c', 1)], false);
assert.deepEqual(tied.individuals.map((p) => p.placement), [30, 30, 12]);
const weak = scoreTowerLayer(0, [player('a', 1), player('b', 0)], false);
assert.equal(weak.individuals[0].score, 53);
const fall = scoreTowerLayer(3, [player('a', 1800, '', 10), player('b', 0, '', 50)], false);
assert.deepEqual(fall.individuals.map((p) => p.score), [90, 0]);

const roster = [player('a', 3, 'blue', 10), player('b', 0, 'blue'), player('c', 2, 'red')];
const shared = scoreTowerLayer(0, roster, true);
assert.deepEqual(shared.teams.map((t) => [t.id, t.raw, t.score]), [['blue', 3, 95], ['red', 2, 67]]);
const individualTasks = scoreTowerLayer(6, [
  player('a', 800, 'blue'), player('b', 800, 'blue'), player('c', 800, 'red'),
], true);
assert.deepEqual(individualTasks.teams.map((t) => t.score), [100, 100]);
console.log('sky tower scoring: PASS');
