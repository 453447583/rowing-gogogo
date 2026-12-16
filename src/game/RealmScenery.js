import { astralMap, crystal, decal } from './AstralArt.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getGlowTexture } from './BossAura.js';
import { seals, radius, locationOf } from './RealmTrial.js';

const TAU=Math.PI*2;
const palettes={
  lava:[0x462430,0x181626,0xff6127,0xffb458],
  blood:[0x422143,0x1c102e,0xff285b,0xe9a46a],
  ice:[0x9ce3ff,0x214787,0x79fff4,0xf1ffff],
  sun:[0xfff3df,0x89643c,0xffed88,0xffc052],
};
const lit=(color,opacity=1)=>new THREE.MeshBasicMaterial({
  color,opacity,transparent:opacity<1,depthWrite:opacity===1,toneMapped:false,side:THREE.DoubleSide,
});
function add(parent,obj,x=0,y=0,z=0){
  obj.position.set(x,y,z);
  parent.add(obj);
  return obj;
}
function mesh(parent,geo,mat,...pos){return add(parent,new THREE.Mesh(geo,mat),...pos);}
function glow(parent,color,size,...pos){
  const sprite=add(parent,new THREE.Sprite(new THREE.SpriteMaterial({
    color,map:getGlowTexture(),blending:THREE.AdditiveBlending,transparent:true,depthWrite:false,
  })),...pos);
  sprite.scale.setScalar(size);
  return sprite;
}

function landscape(root,kind,mats) {
  const {stone,shadow,trim,light,flow}=mats;
  const batches=new Map();
  for(let i=0;i<16;i++){
    const a=i*TAU/16;
    const dist=118+Math.sin(3*a)*7;
    const put=(material,geo,x,y,z,roll=0)=>{
      geo.rotateZ(roll).translate(x,y,z-dist).rotateY(a);
      const list=batches.get(material)||[];
      list.push(geo.index?geo.toNonIndexed():geo);
      if(geo.index)geo.dispose();
      batches.set(material,list);
    };
    const column=(mat,x,y,z,top,base,height,sides=10)=>put(mat,new THREE.CylinderGeometry(top,base,height,sides),x,y,z);
    const bar=(mat,x,y,z,w,h,d,roll=0)=>put(mat,new THREE.BoxGeometry(w,h,d),x,y,z,roll);
    const shard=(mat,x,y,z,w,h,roll)=>put(mat,new THREE.OctahedronGeometry(1).scale(w,h,w),x,y,z,roll);
    const arch=(mat,x,y,z,r,tube)=>put(mat,new THREE.TorusGeometry(r,tube,6,28,Math.PI),x,y,z);
    const height=16+Math.sin(7.38*i)*8+(i%4===0?13:0);
    if(kind==='lava'){
      for(let k=0;k<11;k++){
        const peak=height*(.35+.7*Math.cos(k*2.6+i)**2);
        const x=k*4-20;
        column(k%2?stone:shadow,x,peak*.42,k%3,2.5,4,peak,6);
        if(k%3===0){
          bar(flow,x,peak*.4,5,1.4,peak,.45);
          column(light,x,peak*.88,k%3,2.6,2.6,.28,6);
        }
        shard(shadow,x,2,8,3,peak*.48,(k-5)*.12);
      }
      if(i%2===0) {
        for(const side of [-1,1]){
          for(let k=0;k<6;k++){
            const roll=side*(.2*k-.45);
            const x=side*(13+4*Math.sin(k*.56));
            put(trim,new THREE.CylinderGeometry(2.2-.32*k,2.6-.32*k,6.8,7),x,9+k*4.4,8,roll);
          }
        }
      }
    }else if(kind==='blood'){
      if(i%4!==0){
        column(shadow,0,height*.44,0,5,7,height,8);
        column(stone,0,height,0,4,5,9,8);
        column(trim,0,height+4,0,5.5,5.6,.65);
        column(shadow,0,height+13,0,.06,5.5,18,8);
        shard(light,0,height+22,0,.55,2,0);
        for(const side of [-1,1]){
          for(const x of [2,4]){
            bar(light,x*side,height-1,4.1,.48,6,1);
            bar(trim,x*side,height+2,4.6,.8,.8,.4,Math.PI/4);
          }
          column(stone,side*6,10,0,1.4,2,24,6);
          column(trim,side*6,25,0,0,1.6,8,6);
        }
      }
      for(const side of [-1,1]){
        const x=side*14;
        column(shadow,x,6,0,1.6,2.7,17);
        column(trim,x,14,0,2.1,2.1,.7);
        column(stone,x,19,0,.05,2,10);
        arch(stone,x,6,1,8,1.12);
        arch(trim,x,6,1,6.9,.21);
        for(let j=-3;j<=3;j++)bar(shadow,x+j*1.7,5,1,.26,15-Math.abs(j)*.9,.33);
        shard(light,x,13,2,.8,2,0);
      }
    }else if(kind==='ice'){
      for(let k=-4;k<=4;k++){
        const peak=(height+10)*(1-Math.abs(k)*.18);
        const x=k*4.5;
        shard(shadow,x,1,-4,7,peak*1.25,-.08*k);
        shard(stone,x,4,3,4.2,peak,-.12*k);
        shard(light,x,4,6,.35,peak*.77,-.12*k);
        shard(stone,x,2,9,2.5,peak*.46,.24*k);
      }
      if(i%2){
        for(const side of [-1,1]){
          for(let j=0;j<4;j++)bar(j%2?trim:shadow,side*(10-j*.8),17,9+j,.75,32,1,side*.32);
          shard(trim,side*6,34,10,1.25,6,0);
        }
        put(light,new THREE.TorusGeometry(5,.28,6,6),0,23,12);
        shard(trim,0,23,12,1.4,4,0);
      }
    }else{
      const base=6+8*Math.sin(i*2.3);
      column(shadow,0,base+1,0,14,1,15,9);
      for(let k=0;k<4;k++)column(k%2?trim:stone,0,base+8+k*.72,0,15-k*.6,15.5-k*.6,.75,12);
      for(const side of [-1,1]){
        const x=side*9;
        column(stone,x,base+19,0,1.2,1.9,18);
        for(const y of [11,12,25,27])column(trim,x,base+y,0,2.2,2.1,.55);
        column(trim,x,base+32,0,.02,2.4,10);
        shard(light,x,base+37,0,.65,2,0);
        for(let k=0;k<5;k++)shard(k%2?stone:trim,side*(13+k*1.7),base+12+k,2,1.4,9,-side*(.38+.15*k));
      }
      arch(stone,0,base+23,0,9,1.5);
      arch(trim,0,base+23,1,8,.42);
      bar(flow,0,base*.5+2,14,3.4,base+18,.22);
    }
  }
  for(const [material,list] of batches){
    mesh(root,mergeGeometries(list),material);
    list.forEach(geo=>geo.dispose());
  }
}

function seal(root,x,z,index,kind) {
  const holder=add(root,new THREE.Group(),x,.45,z);
  const rim=add(holder,decal(radius,'sanctum',0xffffff));
  const fill=add(holder,decal(radius,'fracture',0xffffff,.17),0,-.02);
  const emblem=add(holder,crystal(3.4,'solar'),0,3.1);
  if(kind==='ice'){
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=128;
      const ctx=canvas.getContext('2d');
      ctx.font='bold 98px Georgia';ctx.textAlign='center';ctx.lineWidth=10;
      ctx.strokeStyle='#082346';ctx.fillStyle='#fff';
      ctx.strokeText(String(index+1),64,96);ctx.fillText(String(index+1),64,96);
      const map=new THREE.CanvasTexture(canvas);
      const label=add(holder,new THREE.Sprite(new THREE.SpriteMaterial({map,depthTest:false,depthWrite:false})),0,6);
      label.scale.setScalar(3.8);
      label.renderOrder=10;
  }
  const aura=glow(holder,0xffcc6b,3,0,3,0);
  return {holder,rim,fill,emblem,aura};
}

export class RealmScenery {
  constructor(scene,kind,hex){
    this.root=add(scene,new THREE.Group());
    this.root.name='realm-'+kind;
    this.time=0;
    this.kind=kind;
    this.maps=[];
    const loader=new THREE.TextureLoader();
    const texture=(name,srgb=true)=>{
      const map=loader.load('/textures/'+name+'.jpg');
      map.wrapS=map.wrapT=THREE.RepeatWrapping;
      if(srgb)map.colorSpace=THREE.SRGBColorSpace;
      map.anisotropy=4;
      this.maps.push(map);
      return map;
    };
    const [base,dark,accent,metal]=palettes[kind];
    const lava=kind==='lava';
    const stone=new THREE.MeshStandardMaterial({map:texture(lava?'rock/rock_face_diff_1k':'realms/marble'),
      normalMap:texture('rock/rock_face_nor_gl_1k',false),normalScale:new THREE.Vector2(.36,.36),
      color:base,roughness:kind==='ice'?.21:.57,flatShading:kind==='ice'});
    const shadow=stone.clone();shadow.color.setHex(dark);
    const trim=new THREE.MeshStandardMaterial({color:metal,metalness:.44,roughness:.32,emissive:metal,emissiveIntensity:.13});
    this.light=lit(accent);
    const flow=lava?lit(0xffffff):kind==='sun'?lit(0xe4faff,.54):this.light;
    if(lava) flow.map=this.flow=texture('realms/fire');
    landscape(this.root,kind,{stone,shadow,trim,light:this.light,flow});
    if(!hex){
      const skyMat=new THREE.MeshBasicMaterial({map:texture('realms/'+kind),side:THREE.BackSide,depthWrite:false,
        toneMapped:false,fog:false,transparent:true,opacity:.94});
      this.sky=mesh(this.root,new THREE.CylinderGeometry(218,218,166,96,1,true),skyMat,0,76);
      this.sky.renderOrder=-60;
    }
    this.disk=add(this.root,new THREE.Group(),0,kind==='sun'?51:42,-149);
    if(kind==='blood'||kind==='sun'){
      const sun=kind==='sun';
      const face=lit(sun?0xffeca0:0xff7078);
      face.fog=false;
      if(!sun)face.map=texture('realms/moon');
      mesh(this.disk,new THREE.CircleGeometry(sun?13:20,96),face);
      glow(this.disk,accent,80,0,0,1);
      for(const r of sun?[16,20,23,28]:[21,23]){
        mesh(this.disk,new THREE.TorusGeometry(r,.24,6,100),this.light);
      }
      const rays=[];
      for(let i=0;i<48;i++){
        rays.push(new THREE.OctahedronGeometry(1).scale(.65,(i%4?2:6)*(sun?1:.45),.5)
          .translate(0,sun?25:23,0).rotateZ(i*TAU/48));
      }
      mesh(this.disk,mergeGeometries(rays),this.light);
      rays.forEach(geo=>geo.dispose());
    }
    this.key=add(this.root,new THREE.DirectionalLight(kind==='ice'?0xe7fbff:0xffdbbc,hex?.7:kind==='blood'||lava?2.2:1.15),20,24,36);
    this.fill=add(this.root,new THREE.HemisphereLight(0xb4ccff,accent,lava||kind==='blood'?.86:.26));
    this.rim=add(this.root,new THREE.DirectionalLight(accent,1.4),-23,19,-45);
    const seeds=new Float32Array(1350);
    for(let i=0;i<450;i++) seeds.set([Math.sin(i*37)*((i*17)%79),(i*.798)%22,Math.cos(i*37)*((i*17)%79)],3*i);
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(seeds,3));
    this.dust=add(this.root,new THREE.Points(geo,new THREE.PointsMaterial({
      map:getGlowTexture(),color:accent,size:.29,opacity:.73,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    })));
    this.sites=seals.map(([x,z],i)=>seal(this.root,x,z,i,kind));
    this.mark=add(this.root,decal(radius,'omen',0xff3047));
    this.target=add(this.root,crystal(2.2,'blood'));
    const link=new THREE.TorusGeometry(.17,.052,6,14).scale(1,3.6,1);
    this.chain=new THREE.InstancedMesh(link,new THREE.MeshStandardMaterial({
      map:stone.map,color:0xff5365,emissive:0xbf092d,metalness:.55,roughness:.27,
    }),384);
    const matrix=new THREE.Matrix4();
    for(let i=0;i<384;i++){
      matrix.makeRotationY(i%2?Math.PI/2:0).setPosition(0,i+.5,0);
      this.chain.setMatrixAt(i,matrix);
    }
    this.chain.frustumCulled=false;
    this.root.add(this.chain);
    this.mark.visible=this.target.visible=this.chain.visible=false;
    this.sites.forEach(site=>site.holder.visible=false);
    this.up=new THREE.Vector3(0,1,0);
    this.delta=new THREE.Vector3();
  }
  update(dt,trial,players,boss,fight) {
    const t=this.time+=dt;
    if(this.sky)this.sky.rotation.y=t*.004;
    if(this.flow)this.flow.offset.y=t*.28;
    this.disk.rotation.z=t*.043;
    this.disk.position.y=(this.kind==='sun'?51:42)+Math.sin(t*.4)*1.7-(trial.phase>=3?6:0);
    this.dust.rotation.y=t*.03;
    this.dust.position.y=2*Math.sin(t*.55);
    this.rim.intensity=(trial.phase>=3?2.1:1.35)+Math.sin(t*2)*.12;
    const mode=trial.mode;
    const index=trial.pattern[0];
    const pos=locationOf(players.get(trial.target));
    const marked=fight && pos && (mode==='link'||mode==='bait'||mode==='dodge');
    this.target.visible=this.mark.visible=!!marked;
    this.chain.visible=!!marked && mode==='link';
    if(marked){
      this.mark.rotation.z=t*.25;
      this.target.rotation.y=t*1.6;
      this.target.position.set(pos.x,5+Math.sin(t*4)*.25,pos.z);
      this.mark.position.set(trial.lock?.[0]??pos.x,.6,trial.lock?.[1]??pos.z);
      if(this.chain.visible){
        this.delta.set(pos.x-boss.pos.x,-2,pos.z-boss.pos.z);
        this.chain.position.set(boss.pos.x,3,boss.pos.z);
        const length=this.delta.length();
        this.chain.count=Math.min(384,Math.ceil(length/.46));
        this.chain.scale.y=length/this.chain.count;
        this.chain.quaternion.setFromUnitVectors(this.up,this.delta.normalize());
      }
    }
    this.sites.forEach((site,i)=>{
      const mirror=mode==='show'||mode==='mirror';
      site.holder.visible=fight && trial.active && (mode==='spread'||(mirror?trial.pattern.includes(i):index===i && (mode!=='link'||trial.solo)));
      if(!site.holder.visible)return;
      const done=mirror?trial.pattern.slice(0,trial.step).includes(i):mode==='spread'&&trial.occupied.includes(i);
      const gold=mirror?trial.lit===i:mode!=='spread';
      const color=done?0x63ffae:gold?0xffc641:0x53dfff;
      site.emblem.material.map=astralMap(done?'jade':gold?'solar':'frost');
      site.emblem.position.y=3.1+.24*Math.sin(t*2+i);
      site.rim.rotation.z=-t*.24;
      site.emblem.rotation.y=t*1.15;
      site.rim.material.color.setHex(color);
      site.fill.material.color.setHex(color);
      site.fill.material.opacity=(gold?.32:.13)+Math.sin(t*5)*.04;
      site.aura.material.color.setHex(color);
      site.aura.scale.setScalar(gold?3.8:2.2);
    });
  }
  dispose(){
    this.chain.dispose();
    this.root.removeFromParent();
    const materials=new Set();
    this.root.traverse(obj=>{
      if(!obj.isSprite)obj.geometry?.dispose();
      if(obj.material)materials.add(obj.material);
    });
    materials.forEach(mat=>{if(mat.map?.isCanvasTexture && mat.map!==getGlowTexture())mat.map.dispose();mat.dispose();});
    this.maps.forEach(map=>map.dispose());
    this.key.dispose();this.rim.dispose();
  }
}
