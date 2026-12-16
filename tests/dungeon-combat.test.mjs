import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ARENA_ITEM_SPOTS, BOSS_SKILLS, BOSS_SPAWN_DISTANCE } from '../src/data/bosses.js';
import { BOSS_THEMES } from '../src/data/bossThemes.js';
import { CHARACTERS } from '../src/data/characters.js';
import { buildRunPlan } from '../src/data/hexRun.js';
import { Boss, bossTelegraphSeconds } from '../src/game/Boss.js';
import { bossHitRadius } from '../src/game/BossMode.js';
import { buildCastTimeline } from '../src/game/HeroCast.js';
import { FX_DEFS } from '../src/game/Effects.js';
import {
  HERO_SKILLS, HERO_BOW_SKILLS, HERO_STAFF_SKILLS, HERO_TANK_SKILLS,
  HERO_WARLOCK_SKILLS, heroUltFor,
} from '../src/game/HeroSkills.js';

const layouts = new Set();
const readSource = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const game = readSource('../src/game/Game.js').split('const bossNetTypes = [')[1].split('];')[0];
const relay = readSource('../server/server.js').split('const RELAY_TYPES = new Set([')[1].split(']);')[0];
const mode = readSource('../src/game/BossMode.js');
for (const [, event] of mode.matchAll(/msg\.t === '([^']+)'/g)) {
  assert.ok(game.includes("'" + event + "'"), 'Game subscription ' + event);
  assert.ok(relay.includes("'" + event + "'"), 'Relay ' + event);
}
for (const theme of Object.values(BOSS_THEMES)) {
  const rocks = theme.rocks.layout;
  layouts.add(JSON.stringify(rocks.map(({ x, z }) => [x, z])));
  for (const rock of rocks) {
    assert.ok(Math.hypot(Math.max(0, Math.abs(rock.x) - 22), rock.z - BOSS_SPAWN_DISTANCE) >= rock.r + 4);
    for (const spot of ARENA_ITEM_SPOTS) {
      assert.ok(Math.hypot(rock.x - spot.x, rock.z - spot.z) >= rock.r + 3, theme.name);
    }
    for (const other of rocks) {
      if (rock === other) continue;
      assert.ok(Math.hypot(rock.x - other.x, rock.z - other.z) >= rock.r + other.r + 6, theme.name);
    }
  }
}
assert.equal(layouts.size, 6);
for (let seed = 1; seed <= 1000; seed++) {
  const { stages, coreOptions } = buildRunPlan(seed, 20);
  const first = buildRunPlan(seed, 4);
  assert.deepEqual(first.coreOptions, coreOptions);
  assert.deepEqual(first.stages, stages.slice(0, 4));
  for (const [index, entry] of stages.entries()) {
    assert.notEqual(stages[index - 1]?.bossId, entry.bossId);
    assert.ok(!stages.slice(Math.max(0, index - 3), index).some((prev) => prev.themeStage === entry.themeStage));
    const gate = entry.skills.some((id) => BOSS_SKILLS[id].kind === 'gate');
    const vortex = entry.hazards.some((hazard) => hazard.id === 'vortex');
    assert.ok(!(gate && vortex));
    if (index < 4) assert.ok(!gate && !vortex);
    if (entry.quiet) assert.equal(entry.hazards.length, 0);
  }
}
const player = { boat: { def: { hull: { length: 4.5 } } } };
assert.ok(Math.abs(bossHitRadius(player, 0.12) - 2.19) < 1e-6);
player.onFoot = true;
assert.equal(bossHitRadius(player, 0.12), 0.9);
const boss = { hp: 81, hitFlash: 0, def: {} };
for (const amount of [NaN, Infinity, 0, -1]) assert.equal(Boss.prototype.applyDamage.call(boss, amount), 0);
assert.equal(boss.hitFlash, 0);
assert.equal(boss.hp, 81);
assert.equal(Boss.prototype.applyDamage.call(boss, 11), 11);
assert.equal(boss.hp, 70);
assert.ok(boss.hitFlash > 0);
boss.airborne = true;
assert.equal(Boss.prototype.applyDamage.call(boss, 20), 0);
const skills = Object.values(BOSS_SKILLS);
for (const skill of skills) {
  const warning = bossTelegraphSeconds(skill, 0.55);
  assert.ok(warning >= 0.35);
  if (skill.fixedTelegraph) assert.equal(warning, skill.telegraph);
  if (skill.kind === 'screen') assert.ok(warning >= 3);
}
for (const [id, table] of Object.entries({
  girl01: HERO_SKILLS, boy01: HERO_BOW_SKILLS, yaoshi01: HERO_STAFF_SKILLS,
  shushi01: HERO_WARLOCK_SKILLS, tank01: HERO_TANK_SKILLS,
})) {
  const hero = CHARACTERS[id];
  const data = readFileSync(new URL('../public' + hero.url, import.meta.url));
  const gltf = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)));
  const animations = new Map(gltf.animations.map((anim) => [
    anim.name, Math.max(...anim.samplers.map((sampler) => gltf.accessors[sampler.input].max[0])),
  ]));
  for (const skill of [...table, heroUltFor(id)]) {
    skills.push(skill);
    for (const key of [skill.clip, ...(skill.comboClips || [])]) {
      assert.ok(animations.get(hero.clips[key]) > 0, id + ' ' + key);
    }
    if (!table.includes(skill)) continue;
    const duration = animations.get(hero.clips[skill.clip]);
    const kind = skill.beam ? 'beam' : skill.arrow ? 'bow' : skill.type === 'heal' ? 'heal' : 'melee';
    const timeline = buildCastTimeline(skill, duration, kind);
    assert.ok(timeline.recoverAt >= timeline.lastBeat, skill.id);
    if (!skill.comboClips) assert.ok(timeline.lastBeat < duration, skill.id);
    if (skill.beam) assert.equal(timeline.fxEnd, timeline.recoverAt);
    if (skill.type === 'guard') assert.ok(timeline.recoverAt >= skill.guard);
  }
}
for (const skill of skills) {
  for (const field of ['fx', 'fx2', 'hitFx', 'fxLoop', 'comboFx', 'waveFx']) {
    for (const name of [skill[field]].flat().filter(Boolean)) assert.ok(FX_DEFS[name], name);
  }
}
const dance = buildCastTimeline(HERO_SKILLS[5], 0.58);
assert.deepEqual(dance.beats.map((beat) => beat.clip), HERO_SKILLS[5].comboClips);
assert.deepEqual(dance.beats.map((beat) => Math.round(beat.at * 100)), [8, 50, 92, 134]);
assert.deepEqual(buildCastTimeline(HERO_SKILLS[0], 1.95).beats.map((beat) => beat.at), [0.2, 1.04]);
assert.equal(buildCastTimeline(HERO_BOW_SKILLS[5], 1.02, 'bow').lastBeat, 0.36);
console.log('Dungeon combat checks passed. 1000 seeds, 6 layouts, ' + skills.length + ' skill definitions.');
