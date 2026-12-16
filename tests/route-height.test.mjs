import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import {MAPS} from '../src/data/maps.js';
import {Voyage} from '../src/game/Voyage.js';
const hook=registerHooks({load(url,context,next){
 const mod=next(url,context);
 if(url.endsWith('/game/Track.js'))mod.source=String(mod.source)
 .replace('export class Track {','export class Track { probe(x,z,i){return this.#probeUnion(x,z,0,null,i)}')
 .replace('this.#snapShortcutEnds();','this.#snapShortcutEnds();return;');
 return mod;
}});
const {Track}=await import('../src/game/Track.js');
hook.deregister();
for(const map of MAPS){
 const track=new Track(null,map);
 track.openTrack=map.id==='baked';
 track.loopClosed=true;
 track.gateY=map.bakedY;
 if(map.voyage)track.voyage=Object.assign(Object.create(Voyage.prototype),{track,frames:map.gates.map(([x,z],i)=>({x,z,y:map.bakedY[i]}))});
 for(const [i,[x,z]] of map.gates.entries()){
  assert.ok(track.probe(x,z,i).over<=0,map.id);
  assert.ok(track.checkGate({x,z},i));
  if(map.bakedY)assert.ok(Math.abs(track.surfaceYAt(x,z,i)-map.bakedY[i])<.01,map.id);
 }
 for(const sc of track.shortcuts){
  const [x,z]=map.gates[sc.to];
  for(let k=sc.from+1;k<=sc.to;k++)assert.ok(track.checkGate({x,z},k),map.id);
  for(const [a,b] of sc.points)assert.ok(track.probe(a,b,sc.from+1).over<=0,map.id);
 }
 if(map.id==='magma')for(const [a,b] of [[81,111],[124,146]]){
  const [x,z]=map.gates[a];
  assert.ok(Math.abs(track.surfaceYAt(x,z,a)-track.surfaceYAt(x,z,b))>90);
 }
}
