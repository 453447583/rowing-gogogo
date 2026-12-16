import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {simplify, weld, meshopt, prune} from '@gltf-transform/functions';
import {MeshoptDecoder,MeshoptEncoder,MeshoptSimplifier} from 'meshoptimizer';
import {mkdir} from 'node:fs/promises';
await Promise.all([MeshoptDecoder.ready,MeshoptEncoder.ready,MeshoptSimplifier.ready]);
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder':MeshoptDecoder,'meshopt.encoder':MeshoptEncoder});
await mkdir('public/models/race-lod',{recursive:true});
for(const path of ['boat_ship','props/pet_whale','props/orn_cherry','props/lava_roller','skiff','rowboat','props/sea_kelp','props/pet_soul_lamp','props/heal_relic','props/lava_drum','props/skytower_crystal_tip','gislinge_viking_boat','props/pvp_tower','old_lighthouse','props/arena_brazier','props/iceberg_large','props/rock_hazard_b','props/rock_hazard_a','props/sea_eroded_pillar','props/pet_otter','hazards/hazard_bot']){
 const doc=await io.read('public/models/'+path+'.glb');
 const count=()=>doc.getRoot().listMeshes().flatMap(m=>m.listPrimitives()).reduce((n,p)=>n+(p.getIndices()||p.getAttribute('POSITION')).getCount()/3,0);
 const before=count();
 await doc.transform(weld(),simplify({simplifier:MeshoptSimplifier,ratio:Math.min(1,4500/before),error:.025}),prune(),meshopt({encoder:MeshoptEncoder,level:'medium'}));
 await io.write('public/models/race-lod/'+path.split('/').pop()+'.glb',doc);
 console.log(path,before,count());
}

