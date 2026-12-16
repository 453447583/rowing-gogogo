import assert from 'node:assert/strict';
import { RealmTrial,realms,seals,radius } from '../src/game/RealmTrial.js';
import { BOSS_SKILLS } from '../src/data/bosses.js';
import { getBossTheme } from '../src/data/bossThemes.js';
import { buildRunPlan } from '../src/data/hexRun.js';

const party=count=>new Map(Array.from({length:count},(_,id)=>[id,{id,alive:true,onFoot:id%2===1,
  footPos:{x:0,z:0},boat:{pos:{x:0,z:0}}}]));
function move(p,[x,z]){
  if(p.onFoot)p.footPos={x,z};
  else p.boat.pos={x,z};
}
for(let stage=1;stage<=6;stage++){
  for(const [x,z] of seals) for(const rock of getBossTheme(stage).rocks.layout) {
    assert.ok(Math.hypot(x-rock.x,z-rock.z)>rock.r+radius);
  }
}
for(const [id,spec] of Object.entries(realms)){
  for(const deck of spec.decks)for(const key of deck)assert.ok(BOSS_SKILLS[key],key);
  for(const count of [1,2,4,6]) {
    const players=party(count);
    const host=new RealmTrial(id);
    const peers=Array.from({length:3},()=>new RealmTrial(id));
    const boss={hpRatio:1};
    host.advance(boss);
    for(const ratio of [.75,.5,.3,.1]){
      boss.hpRatio=ratio;
      host.advance(boss);
      if(!host.pending(boss))continue;
      assert.equal(host.cap(ratio*100,100,200),0);
      host.start(players,()=>.31);
      let result;
      for(let tick=0;tick<350&&host.active;tick++){
        const goal=seals[host.pattern[host.step]];
        for(const player of players.values()){
          move(player,host.mode==='spread'?seals[player.id%4]:host.mode==='dodge'?[0,0]:goal);
        }
        const state=JSON.parse(JSON.stringify(host.snapshot()));
        peers.forEach((peer,index)=>{
          if(tick%(index+2)===1)return;
          assert.ok(peer.sync(state));
          assert.equal(peer.sync(state),false);
          assert.equal(peer.hud(players.get(0),players,boss).name,host.hud(players.get(0),players,boss).name);
        });
        result=host.tick(.1,players);
      }
      assert.equal(result,'won',id);
      const final=host.snapshot();
      for(const peer of peers){
        assert.ok(peer.sync(final));
        assert.equal(peer.active,false);
        assert.equal(peer.round,host.round);
      }
    }
    assert.equal(host.floor,0);
    assert.equal(host.round,spec.kind==='sun'?3:2);
  }
  const fail=new RealmTrial(id), team=party(4);
  fail.start(team,()=>0);
  team.get(fail.target).alive=false;
  for(const player of team.values())move(player,[player.id*13+30,45]);
  for(let tick=0;tick<500&&fail.active;tick++)fail.tick(.1,team);
  assert.equal(fail.result,'failed',id);
  assert.equal(fail.round,1);
}
const blood=new RealmTrial('blood_nightmare'),players=party(2);
blood.start(players,()=>0);
blood.heal(1,20);
assert.equal(blood.progress,0);
blood.heal(0,20);
assert.equal(blood.progress,.45);
players.get(1).alive=false;
blood.tick(.1,players);
assert.equal(blood.solo,true);
for(let seed=1;seed<=100;seed++){
  for(const entry of buildRunPlan(seed,12).stages) {
    if(!realms[entry.bossId])continue;
    const boss={variant:'hex',skillDeck:[...entry.skills]};
    const trial=new RealmTrial(entry.bossId);
    for(const hpRatio of [1,.75,.5,.3,.1]){
      boss.hpRatio=hpRatio;
      trial.advance(boss);
      assert.deepEqual(boss.skillDeck,entry.skills);
    }
  }
}
console.log('Realm trials passed');
