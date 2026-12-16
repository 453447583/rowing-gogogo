import * as THREE from 'three';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { BOSSES, BOSS_SKILLS } from '../src/data/bosses.js';
import { CharacterRig } from '../src/game/CharacterRig.js';

// Exercise the live combat methods in isolation without loading a level or network.
const hooks = registerHooks({load(url, context, next) {
  const mod = next(url, context);
  if (url.endsWith('/game/BossMode.js')) {
    mod.source = String(mod.source).replace('this.#buildItemBoxes();', 'return;')
      .replace('export class BossMode {', `export class BossMode {
        cast(s,i){this.#playSkillVisual(s,i,"cast")}
        resolve(s,i){this.#resolveSkill(s,i)}
        step(dt){this.#updateDelayedHits(dt);this.#updateLaserSweep(dt);this.#updateShadowZone(dt)}
        tickFoot(dt, p){this.#updateOnFoot(dt,p)} core(){return this.#makeFireCore(0,0)}`);
  }
  if (url.endsWith('/game/Boss.js')) {
    mod.source = String(mod.source).replace('this.def = def;', 'this.def = def; this.opts = opts; return;')
      .replace('export class Boss {', 'export class Boss { warn(s,i){return this.#makeWarning(s,i)}');
  }
  return mod;
}});
const {BossMode} = await import('../src/game/BossMode.js');
const {Boss} = await import('../src/game/Boss.js');
hooks.deregister();
THREE.TextureLoader.prototype.load = function(url) {
  assert.ok(existsSync('public'+url),url);
  return new THREE.Texture();
};
const ctx = new Proxy({createRadialGradient:()=>({addColorStop(){}})}, {get:(obj,key)=>obj[key]||(()=>{})});
globalThis.document={createElement:()=>({getContext:()=>ctx})};
for (const variant of ['classic','hex']) {
  const scene = new THREE.Scene();
  const input = {keys:new Set(['shift'])};
  const rig = new CharacterRig({scene,autoLoad:false});
  rig.root = new THREE.Group();
  rig.mixer = new THREE.AnimationMixer(rig.root);
  rig.actions.set('dodge',rig.mixer.clipAction(new THREE.AnimationClip('dodge',.4,[])));
  rig.loaded = true;
  const game = new BossMode({scene,variant,solo:true,myId:1,order:[1],input,characterRigs:new Map([[1,rig]])});
  const p = {id:1,alive:true,onFoot:true,footPos:{x:0,z:0},footY:.5,footVy:0,footHeading:0,boat:{pos:new THREE.Vector3()}};
  game.players.set(1,p);
  for(let i=0;i<90;i++){
    game.tickFoot(1/60,p);
    rig.update(1/60);
    game.skillFx.update(1/60);
    if (!i) assert.equal(rig.currentKey,'dodge');
  }
  assert.ok(Math.abs(p.footPos.z+4.2)<.001);
  assert.equal(rig.__ghostPool,undefined);
  const fx=game.skillFx;
  fx.ringBurst('ice',{x:0,z:0});
  for(const type of ['thunder','ice','fire','water','holy','blood']){
    fx.pillar(type,{x:0,z:0});
    fx.impact(type,0,1,0);
  }
  assert.ok(scene.children.every(o=>!o.isMesh));
  for(let i=0;i<120;i++) fx.update(1/60);
  assert.equal(scene.children.length,0);
  const core=game.core();
  core.group.traverse(o=>assert.notEqual(o.geometry?.type,'CylinderGeometry'));
}

for (const variant of ['classic','hex']) {
  const seen = new Set();
  for (const def of Object.values(BOSSES)) {
    for (const id of [...def.skills,'rage','screen','phaseBlast']) {
      const scene = new THREE.Scene();
      const game = new BossMode({scene,variant,solo:true,myId:1,order:[1],input:{keys:new Set()}});
      game.isHost = false;
      game.arena = {radius:92};
      game.bossDef = def;
      game.boss = new Boss(scene,def,{});
      Object.assign(game.boss,{pos:new THREE.Vector3(),heading:0,telegraphScale:1,group:new THREE.Group()});
      const info = {x:5,z:6,heading:0,ox:0,oz:0};
      const skill = BOSS_SKILLS[id];
      const warning = game.boss.warn(skill,info);
      if (warning) assert.ok(warning.material.map && warning.geometry.attributes.uv,id);
      game.cast(skill,info);
      game.skillFx.update(.03);
      game.resolve(skill,info);
      for (let n=0;n<90;n++) {
        game.step(.05);
        game.skillFx.update(.05);
        for (const f of game.skillFx.flashes) {
          assert.ok(f.mesh.material.map,id);
          assert.ok(Number.isFinite(f.mesh.position.length()+f.mesh.rotation.y+f.mesh.scale.length()),id);
        }
      }
      assert.equal(game.skillFx.flashes.length,0,id);
      game.skillFx.clear();
      seen.add(id);
    }
  }
  assert.deepEqual(seen,new Set(Object.keys(BOSS_SKILLS)));
}
