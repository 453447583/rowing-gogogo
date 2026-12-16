import assert from 'node:assert/strict';
import { StormTrial, RODS, ROD_RADIUS } from '../src/game/StormTrial.js';
import { getBossTheme } from '../src/data/bossThemes.js';
import { BOSS_SKILLS } from '../src/data/bosses.js';

for (let theme=1;theme<=6;theme++) {
  for(const [x,z] of RODS) {
    for(const rock of getBossTheme(theme).rocks.layout) {
      assert.ok(Math.hypot(rock.x-x,rock.z-z)>rock.r+ROD_RADIUS);
    }
  }
}
const pilot={alive:true,id:'pilot',boat:{pos:{x:0,z:22}}};
const runner={alive:true,id:'runner',onFoot:true,footPos:{x:-23,z:0}};
const players=new Map([['pilot',pilot],['runner',runner]]);
const storm=new StormTrial();
const boss={hpRatio:1};
function advance(ratio,phase){
  boss.hpRatio=ratio;
  storm.advance(boss);
  assert.equal(storm.phase,phase);
  for(const id of boss.skillDeck) assert.ok(BOSS_SKILLS[id],id);
}
advance(1,0);
assert.equal(storm.cap(100,100,200),50);
advance(.75,1);
storm.start(players,0);
assert.equal(storm.target,'pilot');
assert.equal(storm.tick(9,players).success,true);
assert.equal(storm.target,'runner');
advance(.5,1);
const peer=Object.assign(new StormTrial(),storm.snapshot());
assert.deepEqual(peer.nearest(runner),storm.nearest(runner));
assert.equal(storm.tick(7,players).success,true);
assert.equal(storm.state,'won');
advance(.5,2);
advance(.3,3);
assert.equal(storm.cap(30,100,100),20);
advance(.1,4);
storm.final='spent';
assert.equal(storm.cap(10,100,100),10);
const fail=new StormTrial();
const hex={variant:'hex',skillDeck:['thunder'],hpRatio:.74};
fail.advance(hex);
assert.deepEqual(hex.skillDeck,['thunder']);
fail.start(players,0);
fail.tick(9,players);
runner.alive=false;
fail.tick(.1,players);
assert.equal(fail.target,'pilot');
assert.equal(fail.tick(7,players).success,false);
fail.tick(7,players);
assert.equal(fail.state,'failed');
assert.equal(fail.sealed,false);
console.log('Storm trial passed');
