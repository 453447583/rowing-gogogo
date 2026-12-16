import assert from 'node:assert/strict';
import * as T from 'three';
import {RealmScenery} from '../src/game/RealmScenery.js';
import {StormHarbor} from '../src/game/StormHarbor.js';
import {InfernoShrine} from '../src/game/InfernoShrine.js';
import {InfernoTrial} from '../src/game/InfernoTrial.js';
import {StormTrial} from '../src/game/StormTrial.js';
import {bandGeometry} from '../src/game/AstralArt.js';
import {existsSync} from 'node:fs';
T.TextureLoader.prototype.load=function(url){
  assert.ok(existsSync('public'+url),url);
  const map=new T.Texture();
  map.name=url;
  return map;
};
globalThis.document={createElement:()=>({getContext:()=>({createRadialGradient:()=>({addColorStop(){}}),fillRect(){}})})};
const scene=new T.Scene(),boss={pos:{x:25,z:0}},team=new Map([[1,{boat:{pos:{x:0,z:22}}}]]);
const storm=new StormTrial(),harbor=new StormHarbor(scene);
Object.assign(storm,{state:'mark',target:1});
harbor.update(.2,storm,team,true,1);
assert.match(harbor.marker.material.map.name,/jade/);
harbor.update(.2,storm,team,false,1);
assert.equal(harbor.mark.visible,false);
harbor.dispose();
const trial=new InfernoTrial(1), shrine=new InfernoShrine(scene,trial);
trial.result='active';
trial.cores=[{progress:.5,count:1}];
shrine.update(.1,trial,{zones:trial.cooling},boss,1,'fight');
assert.equal(shrine.cores[0].arc.geometry.drawRange.count,288);
assert.equal(shrine.shelters[0].root.visible,true);
shrine.dispose();
for(const hex of [true,false]){
  const realm=new RealmScenery(scene,'blood',hex);
  realm.update(.1,{phase:1,mode:'link',active:true,pattern:[0],solo:true,target:1},team,boss,true);
  assert.ok(realm.chain.count>1 && realm.target.visible);
  assert.match(realm.sites[0].emblem.material.map.name,/solar/);
  realm.dispose();
}
assert.equal(scene.children.length,0);
const gap=bandGeometry(4,6,96,1,0,Math.PI*1.5);
assert.equal(gap.parameters.thetaLength,Math.PI*1.5);
gap.dispose();

