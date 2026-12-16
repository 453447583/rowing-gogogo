import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Group,Texture,TextureLoader,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MAPS} from '../src/data/maps.js';
import {RaceDistrict,reward} from '../src/game/RaceDistrict.js';
import {Voyage} from '../src/game/Voyage.js';
import {sweepRock} from '../src/game/VoyageContact.js';

const tasks=[];
globalThis.self=globalThis;
globalThis.document={createElement:()=>({style:{},getContext:()=>new Proxy({},{get:(_,k)=>k==='createRadialGradient'?()=>({addColorStop(){}}):()=>{}})})};
TextureLoader.prototype.load=function(url,cb){const t=new Texture();cb?.(t);return t};
GLTFLoader.prototype.load=function(url,cb){
 tasks.push(readFile('public'+url).then(buf=>this.parseAsync(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),'')).then(cb));
};
for(const map of MAPS){
 const track={map,gates:map.gates,gateY:map.bakedY||map.gateHeights,group:new Group(),shortcuts:map.shortcuts||[]};
 const run=map.voyage?new Voyage(track,null):null;
 const district=run?.district||new RaceDistrict(track);
 await Promise.all(tasks.splice(0));
 assert.ok(district.items.length>=6);
 assert.ok(district.crossings.length>0,map.id);
 const boat={};
 for(let i=1;i<=3;i++){
   reward(boat,map.id,i);
   assert.equal(boat.gems,i%3);
   assert.ok(boat.boostTimer>0);
 }
 assert.equal(boat.wardUntil,8);
 for(const h of district.crossings){
   district.update(1,h.i);
   const f=district.frames[h.i],s=h.now;
   const boatAt=(d,z)=>new Vector3(f.x+f.dz*d+f.dx*z,f.y+s.lift,f.z-f.dx*d+f.dz*z);
   const outside=s.side+h.surface.bounds.max.x+1.5;
   assert.equal(sweepRock({pos:boatAt(outside,14),prevPos:boatAt(outside,-14)},f,h.surface,s,s),undefined);
   assert.ok(h.surface.triangles.length);
   const width=map.widths[h.i]-.6;
   const clear=width+Math.abs(h.side)-.95-h.surface.bounds.max.x;
   assert.ok(clear>=3.4,map.id+' passage '+clear);
   const under={...s,lift:s.waterline-h.surface.bounds.max.y-.01};
   assert.equal(sweepRock({pos:boatAt(s.side,13),prevPos:boatAt(s.side,-13)},f,h.surface,under,under),undefined);
 }
 if(run){
   for(const h of run.hazards.filter(h=>h.bounds.solid))assert.ok(h.surface.triangles.length);
   run.dispose();
 }else district.dispose();
 console.log(map.id,district.items.length,district.scenery.length,district.crossings.length);
}
