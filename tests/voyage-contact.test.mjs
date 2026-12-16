import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { MAPS } from '../src/data/maps.js';
import { BoxGeometry, Group, Matrix4, Mesh, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Voyage, stations } from '../src/game/Voyage.js';
import { rockSurface, sweepRock, envelope, sweep, deflect } from '../src/game/VoyageContact.js';

const frame={x:0,y:0,z:0,dx:0,dz:1};
const boat=(from,to,y=0)=>({
  prevPos:{x:from,y,z:0},pos:{x:to,y,z:0},vel:{x:to-from,y:0},
});

for(const type of ['ship','sail','raft','cart','duck','crab','jelly','beast','gate','hammer','beam','roller','bar','log','ball','reef','fall']){
  const entity=boat(-14,14),bounds=envelope({type,radius:5});
  const hit=sweep(entity,frame,bounds,{side:0,lift:0},{side:0,lift:0});
  assert.ok(bounds.solid&&hit,`${type} must block a high-speed route crossing`);
  deflect(entity,hit,frame,0);
  assert.ok(Number.isFinite(entity.pos.x)&&Number.isFinite(entity.pos.z),`${type} contact must be finite`);
  assert.ok(Math.hypot(entity.pos.x,entity.pos.z)>0,`${type} contact must move the boat clear`);
}

// Only the exposed mesh can block passage, including during a fast crossing.
{
  const body = new Group();
  const rock = new Mesh(new BoxGeometry(2,2,2));
  body.add(rock);
  const surface = rockSurface(body);
  const crossing = boat(-10,10);
  const detect = (from,to) => sweepRock(crossing,frame,surface,{side:0,lift:from},{side:0,lift:to});
  assert.ok(detect(0,0));
  assert.equal(detect(0,-1.01),undefined,'fully submerged at the end of a drop');
  assert.equal(detect(1.7,1.7),undefined,'overhead clearance');
  assert.ok(detect(2,0),'descending through the hull during a crossing');
  crossing.prevPos.z=crossing.pos.z=2.3;
  assert.equal(detect(0,0),undefined,'inside warning area but outside rock');
  rock.visible=false;
  assert.equal(rockSurface(body).triangles.length,0);
  rock.geometry.dispose();
}

const raised=boat(-14,14);
assert.equal(sweep(raised,frame,envelope({type:'gate',radius:5}),{side:0,lift:0},{side:0,lift:5}),undefined,
  'swept obstruction must be clear when its animation moves above the boat');
const glidingDuck=boat(-14,14);
assert.ok(sweep(glidingDuck,frame,envelope({type:'duck',radius:5}),{side:-6.5,lift:0},{side:6.5,lift:0}),
  'moving hazards must sweep against the boat trajectory');
for(const type of ['jet','wind','vortex','current','gap'])assert.equal(envelope({type,radius:5}).solid,false,
  `${type} must use its authored pass-through trigger, not a solid collider`);
const buoy=boat(-9,9);
assert.ok(sweep(buoy,frame,{w:2.1,depth:2.1,bottom:-.78,top:.78},{side:-6,along:0,lift:0},{side:0,along:0,lift:0},.86),
  'moving river hoops must detect the relative swept boat path');

const modelFor={ship:'yacht',raft:'skiff',sail:'boat_ship',cart:'boat_ship',beast:'props/pet_whale',jelly:'props/pet_whale',
  duck:'props/pet_otter',crab:'hazards/hazard_bot',ball:'props/rock_hazard_a',reef:'props/sea_eroded_pillar',fall:'props/rock_hazard_b',
  wheel:'props/rotating_obstacle',hammer:'props/rock_hazard_b',gate:'track/rail_beam',beam:'track/tunnel_rib',
  roller:'props/rotating_obstacle',bar:'track/rail_beam',log:'track/rail_beam',jet:'boost_water_lane',wind:'props/rotating_obstacle',
  vortex:'props/whirlpool_warning',current:'props/whirlpool_warning'};
const passThrough=new Set(['jet','wind','vortex','current','gap']);
const voyages=MAPS.filter(map=>map.voyage);
assert.equal(voyages.length,6,'all six re-authored voyages must be audited');
for(const map of voyages){
  const hazards=stations(map);
  assert.ok(hazards.length>=25,`${map.id} needs a populated obstacle course`);
  for(const hazard of hazards){
    const bounds=envelope(hazard);const source=modelFor[hazard.type];
    assert.ok(bounds.w>0&&bounds.depth>0,`${map.id}/${hazard.type} has collision bounds`);
    if(bounds.solid){
      const hit=sweep(boat(-14,14),frame,bounds,{side:0,lift:0},{side:0,lift:0});
      assert.ok(hit,`${map.id}/${hazard.type} can be hit and blocked`);
    }else assert.ok(passThrough.has(hazard.type),`${map.id}/${hazard.type} needs an explicit trigger`);
    if(source){
      const selected=map.id==='tide'&&['ball','reef','fall'].includes(hazard.type)?
        `props/iceberg_${hazard.type==='fall'?'large':'small'}`:source;
      await access(new URL(`../public/models/${selected}.glb`,import.meta.url));
    }
  }
}

// The decorative peak at 31–33% used to enclose the boat at race height.
// Use the actual Three.js instances, with canvas drawing and asset loading stubbed.
const oldDocument = globalThis.document;
const oldLoad = GLTFLoader.prototype.load;
const noop = () => {};
const gradient = { addColorStop: noop };
globalThis.document = {
  body: { append: noop },
  createElement: () => ({
    style: {},
    getContext: () => new Proxy({}, {
      get: (_target, key) => key === 'createRadialGradient' ? () => gradient : noop,
    }),
  }),
  createElementNS: () => ({ addEventListener: noop }),
};
GLTFLoader.prototype.load = noop;
try {
  for(const map of MAPS){
    assert.equal(map.widths.length,map.gates.length);
    assert.ok(Math.min(...map.widths)>=6 && Math.max(...map.widths)>Math.min(...map.widths));
    assert.ok(map.difficulty>=2 && map.difficulty<=5);
    if(!map.voyage)continue;
    const group=new Group();
    const track={map,group,gates:map.gates,gateY:map.bakedY,shortcuts:map.shortcuts};
    const course=new Voyage(track,null);
    if(map.id==='lake')assert.ok(group.getObjectByName('Fuji · spring snow'));
    if(!['palace','tide','magma'].includes(map.id))assert.ok(course.frames.every(f=>f.y>=0));
    for(const [i,f] of course.frames.entries()){
      const boat={pos:f,speed:31};
      course.focus(boat,{gate:i,lap:1},'racing',null,.016);
      course.update(i/2);
    }
    group.traverse(o=>{
      if(o.isInstancedMesh)assert.ok(o.instanceMatrix.array.every(Number.isFinite),map.id);
    });
    course.dispose();
    assert.equal(group.children.length,0);
  }
  const map = voyages.find(map => map.id === 'ocean');
  const group = new Group();
  const voyage = new Voyage({ map, group, gates: map.gates, gateY: map.bakedY, shortcuts: map.shortcuts }, null);
  const peaks = group.children[0].children.filter(mesh =>
    mesh.isInstancedMesh && mesh.geometry.type === 'CylinderGeometry' && mesh.material.map);
  assert.ok(peaks.length > 0, 'the canyon still has mountain scenery');
  const transform = new Matrix4();
  const ray = new Raycaster(new Vector3(), new Vector3(0,-1,0), 0, 1000);
  for (const batch of peaks) {
    const mesh = new Mesh(batch.geometry, batch.material);
    for (let n = 0; n < batch.count; n++) {
      batch.getMatrixAt(n, transform);
      mesh.matrixWorld.copy(transform);
      for (let gate = 65; gate <= 74; gate++) {
        const frame = voyage.frames[gate];
        for (const side of [-12, 0, 12]) {
          const [x, y, z] = voyage.point(gate, side);
          ray.ray.origin.set(x, 800, z);
          const hits = ray.intersectObject(mesh);
          assert.ok(!hits.length || hits[0].point.y < y - 2 || hits.at(-1).point.y > frame.y + 8,
            `canyon scenery overlaps the racing corridor at gate ${gate}, offset ${side}`);
        }
      }
    }
  }
  voyage.focus({}, { gate: 68, lap: 1 }, 'racing', null, 0.016);
  assert.ok(voyage.status.event && voyage.status.sector, 'the race exposes its current event and sector');
  voyage.focus({}, { gate: 68, lap: 1, finished: true }, 'racing', null, 0.016);
  assert.equal(voyage.status, null, 'course status clears after finishing');
  voyage.dispose();
} finally {
  if (oldDocument === undefined) delete globalThis.document;
  else globalThis.document = oldDocument;
  GLTFLoader.prototype.load = oldLoad;
}

console.log('voyage CCD, dynamic obstacle and clearance checks: PASS');
