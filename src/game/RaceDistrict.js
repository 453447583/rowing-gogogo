import * as T from 'three';
import { createGLTFLoader } from './gltfLoader.js';
import { rockSurface, sweepRock, deflect, sweep } from './VoyageContact.js';
import { waveHeight } from '../utils/waves.js';

// [collectible, model, scenery, crossing obstacle, accent]
const reduced = new Set(['arena_brazier', 'boat_ship', 'gislinge_viking_boat', 'hazard_bot', 'heal_relic', 'iceberg_large', 'lava_drum', 'lava_roller', 'old_lighthouse', 'orn_cherry', 'pet_otter', 'pet_soul_lamp', 'pet_whale', 'pvp_tower', 'rock_hazard_a', 'rock_hazard_b', 'rowboat', 'sea_eroded_pillar', 'sea_kelp', 'skiff', 'skytower_crystal_tip']);
export function raceAsset(path){
  const file=path.split('/').pop();
  return '/models/'+(reduced.has(file)?'race-lod/'+file:path)+'.glb';
}
export const themes={
 canyon:['竹海灵灯','props/pet_soul_lamp',['props/skytower_sakura_landmarks','props/fantasy_island'],'props/rock_hazard_b',0x69efaa],
 lake:['樱花御守','props/orn_cherry',['props/skytower_sakura_windmill','props/skytower_sakura_festival'],'rowboat',0xff8cb6],
 ocean:['矿脉晶簇','props/skytower_crystal_tip',['canyon/arch','props/cliff_segment'],'props/rock_hazard_a',0xffc472],
 palace:['龙宫珠贝','props/giant_clam',['props/abyss_arch','props/stone_arch_undersea'],'props/pet_whale',0x82fcff],
 tide:['冰川晶核','props/iceberg_small',['props/arena_ice_dome','gislinge_viking_boat'],'props/iceberg_large',0x91cfff],
 strait:['港湾电芯','props/flow_marker',['props/pvp_tower','old_lighthouse'],'boat_ship',0x29ffed],
 baked:['森之精魄','props/heal_relic',['props/fantasy_island','props/skytower_floating_rock'],'props/sea_kelp',0xe5a2ff],
 magma:['熔火鼓','props/lava_drum',['props/volcano_cone','props/arena_brazier'],'props/lava_roller',0xff7640],
};

export function reward(b,id,t){
  b.gems=((b.gems||0)+1)%3;
  const shield=id==='lake'||id==='palace'||id==='tide';
  if(id==='magma'){b.heat=Math.max(0,(b.heat||0)-35);b.overheat=0}
  const duration=b.gems?(id==='strait'?2:shield?.9:1.5):5;
  b.boostTimer=Math.max(b.boostTimer||0,duration);
  if(shield||!b.gems)b.wardUntil=Math.max(b.wardUntil||0,t+(b.gems?2:5));
  b.feedback=themes[id][0]+' · '+(b.gems?(id==='magma'?'降温加速':shield?'护盾加速':'加速')+' '+b.gems+'/3':'集齐！5秒加速护盾');
  b.feedbackUntil=t+1.65;
}

export class RaceDistrict {
  constructor(track,run){
    this.track=track;
    this.id=track.map.id;
    const [name,token,landmarks,block,color]=themes[this.id];
    this.name=name;
    this.root=new T.Group();
    track.group.add(this.root);
    this.assets=new Set();
    this.loader=createGLTFLoader();
    this.items=[];
    this.scenery=[];
    this.animations=[];
    this.crossings=[];
    this.t=0;
    this.frames=run?.frames||track.gates.map(([x,z],i,g)=>{
      const [u,v]=g[(i+1)%g.length],dir=Math.atan2(u-x,v-z);
      return {x,z,y:track.gateY[i]||0,dir,dx:Math.sin(dir),dz:Math.cos(dir)};
    });
    const n=this.frames.length;
    const gates=run?run.rings.filter(r=>r.kind==='gem'):
      (this.id==='baked'?[8,34,60,78,112,130,151,180]:[2,13,21,27,36,45,53,64]).map(i=>({i,side:0}));
    this.load(token,model=>{
      for(const {i,side} of gates){
        const holder=this.fit(model,2.8);
        holder.position.copy(this.point(i,side,1.5));
        this.items.push({i,side,holder});
      }
    });
    landmarks.forEach((path,k)=>this.load(path,model=>{
      for(let j=0;j<3;j++){
        const i=Math.floor(n*(.09+j*.32+k*.12));
        const sky=this.id==='baked'||(this.id==='canyon'&&k===1);
        const size=sky?64:this.id==='lake'?25:48;
        const side=(j+k)%2?1:-1;
        const p=this.point(i,side*(size+35),sky?46:-1);
        if(this.frames.some(f=>Math.hypot(f.x-p.x,f.z-p.z)<size*.8+30))continue;
        const m=this.fit(model,size);
        m.position.copy(p);m.rotation.y=this.frames[i].dir-side*Math.PI/2;
        this.scenery.push(m);
      }
    }));
    // Paired slalom. Adjacent passages are on opposite banks, never across the whole course.
    const starts={canyon:[65],lake:[77],palace:[104],tide:[42,145],ocean:[73,150],magma:[58,154],baked:[12,134],strait:[24,60]};
    const hazard={canyon:'岩礁',lake:'游船',ocean:'矿脉岩',palace:'鲸群',tide:'冰山',strait:'货轮',baked:'藤蔓',magma:'熔岩滚筒'}[this.id];
    this.load(block,model=>{
      for(const start of starts[this.id]){
        for(let j=0;j<(track.map.difficulty>=4?2:1);j++){
          let i=start+j*(n>100?3:2);
          if(run?.hazards.some(h=>h.i===i))i++;
          if(run?.rings.some(r=>r.i===i))i--;
          if(track.shortcuts.some(sc=>sc.from<=i&&sc.to>=i))continue;
          if(run?.hazards.some(h=>h.i===i))continue;
          const width=track.map.widths[i]-.6;
          const wide=Math.min(width*1.25,width*2-5.4);
          const m=this.fit(model,wide,true);
          const surface=rockSurface(m);
          if(!surface.triangles.length){m.removeFromParent();continue}
          const span=surface.bounds.max.x;
          const h={i,holder:m,surface,side:(j?1:-1)*Math.max(0,width-span-1),label:hazard};
          this.crossings.push(h);
          this.move(h,0);
        }
      }
    });
    if(this.id==='strait')this.skyline(color);
    this.backdrop();
  }
  backdrop(){
    // Set pieces stay outside the collision corridor. Each type uses its own depth and animation.
    const routes={
      canyon:['props/skytower_sakura_shrine', [36,82,126],30,45],
      ocean:['props/skytower_crystal_tip',[41,75,142],24,0],
      palace:['props/small_fish',[41,98,145],3,7],
      tide:['props/iceberg_large',[12,66,179],46,0],
      baked:['props/skytower_sakura_windmill',[44,65,83],38,38],
      magma:['props/lava_geyser',[28,94,128],23,0],
      strait:['props/arena_shop_hut',[16,32,54],19,0]
    };
    const route=routes[this.id];
    if(!route)return;
    const [path,gates,size,height]=route;
    this.load(path,model=>{
      const fish=this.id==='palace',floating=this.id==='baked',geyser=this.id==='magma';
      for(const i of gates){
        const f=this.frames[i];
        const copies=fish?8:floating?1:3;
        for(let j=0;j<copies;j++){
          const k=(i+j)%2?1:-1;
          const span=size*(1-.07*j);
          const p=this.point(i,k*(fish?8+j*1.3:span+29+12*j),height+(fish?j%4:0));
          p.x+=f.dx*j*5;p.z+=f.dz*j*5;
          if(!fish&&this.frames.some(o=>Math.hypot(p.x-o.x,p.z-o.z)<span*.65+26))continue;
          const m=this.fit(model,span);
          m.position.copy(p);m.rotation.y=f.dir+j*.6;
          this.scenery.push(m);
          if(fish||floating||geyser)this.animations.push({m,p,f,j,fish,floating});
        }
      }
    });
  }
  point(i,s,h){
    const f=this.frames[i];
    return new T.Vector3(f.x+s*f.dz,f.y+h,f.z-s*f.dx);
  }
  load(path,fn){
    this.loader.load(raceAsset(path),({scene})=>{
      if(this.dead){this.release(scene);return}
      this.assets.add(scene);fn(scene);
    },undefined,()=>console.warn('Race scenery unavailable',path));
  }
  fit(source,size,cross=false){
    const mesh=source.clone(true),g=new T.Group();
    mesh.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
    const box=new T.Box3().setFromObject(mesh),d=box.getSize(new T.Vector3()),c=box.getCenter(new T.Vector3());
    const scale=size/Math.max(d.x,d.z,cross?d.y*.85:d.y,.01);
    mesh.position.sub(new T.Vector3(c.x,box.min.y,c.z));
    const axis=new T.Group();axis.add(mesh);
    if(cross&&d.z>d.x)axis.rotation.y=Math.PI/2;
    axis.scale.setScalar(scale);
    if(cross)axis.position.y=-Math.min(.38,d.y*scale*.18);
    g.add(axis);this.root.add(g);return g;
  }
  move(h,t){
    const f=this.frames[h.i],side=h.side+Math.sin(t*.85+h.i)*.95;
    const p=this.point(h.i,side,0);
    const lift=f.y>=0?waveHeight(p.x,p.z,t):0;
    h.old=h.now||{lift,side,waterline:lift};
    h.now={side,lift,waterline:lift};
    h.holder.position.copy(p);h.holder.position.y+=lift;
    h.holder.rotation.y=f.dir;
  }
  skyline(color){
    const cv=document.createElement('canvas');cv.width=128;cv.height=256;
    const ctx=cv.getContext('2d');ctx.fillStyle='#162a44';ctx.fillRect(0,0,128,256);
    for(let y=3;y<256;y+=8)for(let x=2;x<128;x+=8){
      ctx.fillStyle=(x*13+y*7)%23<7?'#ffd598':'#457692';ctx.fillRect(x,y,5,4);
    }
    const tex=new T.CanvasTexture(cv);tex.colorSpace=T.SRGBColorSpace;
    const g=new T.BoxGeometry(),mat=new T.MeshBasicMaterial({map:tex});
    const towers=new T.InstancedMesh(g,mat,48),crowns=new T.InstancedMesh(g,new T.MeshBasicMaterial({color}),48);
    const matrix=new T.Matrix4();
    for(let i=0;i<48;i++){
      const a=i*2.39996,r=740+i%4*42,h=38+i*73%128;
      const x=Math.cos(a)*r-32,z=Math.sin(a)*r-285;
      towers.setMatrixAt(i,matrix.makeScale(34,h,34).setPosition(x,h/2,z));
      crowns.setMatrixAt(i,matrix.makeScale(35,1.6,35).setPosition(x,h,z));
    }
    this.root.add(towers,crowns);this.assets.add(towers);this.assets.add(crowns);
  }
  update(t,index){
    this.t=t;this.index=index;
    const p=this.frames[index]||this.frames[0];
    const range=this.track.opts?.raceQuality?.()==='low'?180:410;
    for(const m of this.scenery)m.visible=Math.hypot(m.position.x-p.x,m.position.z-p.z)<range;
    for(const {m,p,f,j,fish,floating} of this.animations){
      if(!m.visible)continue;
      if(fish){
        const d=12*Math.sin(.56*t+j*.25);
        m.position.set(p.x+f.dx*d,p.y+.7*Math.sin(t+j),p.z+f.dz*d);
        m.rotation.y=f.dir+Math.PI*(.5-.5*Math.tanh(7*Math.cos(.56*t+j*.25)))+.14*Math.sin(t*6+j);
      }else if(floating){
        m.position.y=p.y+2*Math.sin(t*.6+j);
      }else{
        m.scale.y=.4+.6*Math.pow(.5+.5*Math.sin(t*2.4+j),3);
      }
    }
    for(const {i,holder} of this.items){
      holder.visible=Math.abs(index-i)<(range<200?5:9);
      if(!holder.visible)continue;
      holder.position.y=this.frames[i].y+1.6+.32*Math.sin(3*t+i);
      holder.rotation.y=t*1.6;
    }
    for(const h of this.crossings){
      this.move(h,t);
      h.holder.visible=Math.abs(index-h.i)<10;
    }
  }
  apply(b,collect){
    const i=b.gateHint??this.index;
    if(i==null||b.fallTimer>0||b.hidden)return;
    if(collect)for(const r of this.items){
      if(Math.abs(r.i-i)>2||b.lastRing===r.i)continue;
      const pos={side:r.side,lift:0};
      if(sweep(b,this.frames[r.i],{w:2,depth:2,bottom:-1,top:4},pos,pos)){
        b.lastRing=r.i;reward(b,this.id,this.t);
      }
    }
    for(const h of this.crossings){
      if(Math.abs(i-h.i)>2)continue;
      const f=this.frames[h.i],hit=sweepRock(b,f,h.surface,h.old,h.now);
      if(!hit)continue;
      const impact=Math.abs(b.vel.x*hit.nx+b.vel.y*hit.nz)/Math.max(1,b.vel.length());
      deflect(b,hit,f,h.now.side,.32);
      if(b.wardUntil>this.t||b.districtHitUntil>this.t)continue;
      b.districtHitUntil=this.t+.85;
      const cost=.94-.34*impact*impact;
      b.speed*=cost;b.vel.multiplyScalar(cost);
      b.feedback=h.label+(impact>.38?' · 撞击':' · 擦碰');b.feedbackUntil=this.t+1;
    }
  }
  release(root){
    root.traverse(m=>{
      if(!m.isMesh)return;
      m.geometry.dispose();
      for(const mat of [m.material].flat()){
        for(const tex of Object.values(mat))if(tex?.isTexture)tex.dispose();
        mat.dispose();
      }
      if(m.isInstancedMesh)m.dispose();
    });
  }
  dispose(){
    this.dead=true;this.root.removeFromParent();
    for(const m of this.assets)this.release(m);
  }
}

