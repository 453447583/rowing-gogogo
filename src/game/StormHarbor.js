import { astralMap, crystal, decal } from './AstralArt.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getGlowTexture } from './BossAura.js';
import { RODS, ROD_RADIUS } from './StormTrial.js';

const TAU = Math.PI * 2;
const light = (color, opacity = 1) => new THREE.MeshBasicMaterial({
  color, transparent: opacity < 1, opacity, depthWrite: opacity === 1,
  side: THREE.DoubleSide, toneMapped: false,
});

function mesh(parent, geometry, material, x=0, y=0, z=0) {
  const obj = new THREE.Mesh(geometry, material);
  obj.position.set(x,y,z);
  parent.add(obj);
  return obj;
}

function flare(parent, color, size, x,y,z) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getGlowTexture(), color, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
  }));
  sprite.position.set(x,y,z);
  sprite.scale.setScalar(size);
  parent.add(sprite);
  return sprite;
}

function batch(parent) {
  const groups = new Map();
  const put = (mat,geo,x,y,z,angle=0) => {
    geo.rotateZ(angle).translate(x,y,z);
    if (!groups.has(mat)) groups.set(mat,[]);
    groups.get(mat).push(geo.index ? geo.toNonIndexed() : geo);
    if (geo.index) geo.dispose();
  };
  const box = (mat,x,y,z,w,h,d,angle=0) => {
    const geo = new THREE.BoxGeometry(w,h,d);
    const uv = geo.attributes.uv;
    for (let i=0;i<uv.count;i++) {
      const face = Math.floor(i/8);
      uv.setXY(i,uv.getX(i)*Math.max(.25, (face===0?d:w)/6),uv.getY(i)*Math.max(.25,(face===1?d:h)/6));
    }
    put(mat,geo,x,y,z,angle);
  };
  const beam = (mat,x1,y1,x2,y2,z,width) =>
    box(mat,(x1+x2)/2,(y1+y2)/2,z,Math.hypot(x2-x1,y2-y1),width,width,Math.atan2(y2-y1,x2-x1));
  const finish = () => {
    for (const [mat,geos] of groups) {
      mesh(parent,mergeGeometries(geos),mat);
      geos.forEach(geo=>geo.dispose());
    }
  };
  return {put,box,beam,finish};
}

function buildGate(parent, palette) {
  const { steel, dark, brass, lamp, amber } = palette;
  const { box,beam,put,finish } = batch(parent);
  for (const side of [-1,1]) {
    const x = 18*side;
    box(dark,x,11,0,13,30,15);
    box(steel,x,21,1,10,27,12);
    for (let tier=0;tier<5;tier++) {
      const y=5+tier*6;
      box(dark,x,y,1,13,.9,15);
      box(brass,x,y+.55,1,13,.22,15);
      for(let i=-2;i<=2;i++) box(tier%2?amber:lamp,x+i*1.65,y+2,7.12,1.1,.62,.35);
    }
    for (const offset of [-4,4]) {
      box(dark,x+offset,19,8,1.4,33,1.4);
      box(lamp,x+offset,24,8.8,.22,19,.25);
      put(brass,new THREE.CylinderGeometry(.05,1.1,9,8),x+offset,39,8);
    }
    box(brass,x,35,1,12,1,13);
    put(dark,new THREE.CylinderGeometry(1.6,6.6,6,4),x,38,1);
    box(lamp,x,43,1,.4,8,.4);
    flare(parent,0x54ccff,5,x,47,1);
    for (let i=0;i<7;i++) {
      const offset=side*(26+i*4.5);
      const height=10+4*Math.cos(i*1.3);
      box(steel,offset,height*.5-2,1,4.4,height+4,9);
      box(brass,offset,height-1,1,4.5,.4,9.4);
      box(amber,offset,height-3,5.7,2,.4,.35);
    }
    for (let i=0;i<25;i++) {
      const t=i/24;
      const link = new THREE.TorusGeometry(1.03,.22,5,10).scale(1,.65,1)
        .rotateX(i%2?1.15:0);
      put(dark,link,side*(21+36*t),32-14*t-10*Math.sin(t*Math.PI),9,side*(t-.7));
    }
    for (let i=0;i<5;i++) {
      beam(brass,side*(3+i*1.8),18,side*(11+i*1.2),30-i*1.4,8,.65);
    }
  }
  box(steel,0,9,0,25,22,8);
  for(let i=-5;i<=5;i++) box(dark,i*2,8,4.3,.55,22,1);
  for(const radius of [7.8,6.9,5.4]) put(radius===6.9?lamp:brass,new THREE.TorusGeometry(radius,.28,6,64),0,19,8);
  for(let i=0;i<24;i++){
    const a=i*TAU/24;
    box(brass,8*Math.sin(a),19+8*Math.cos(a),8,.7,1.7,.6,-a);
  }
  for(const side of [-1,1]) {
    beam(lamp,0,24,side*3,19,8,.65);
    beam(lamp,side*3,19,0,14,8,.65);
  }
  flare(parent,0x49cfff,19,0,19,9);
  finish();
}

function crane(parent,palette,index) {
  const { dark,steel,brass,amber } = palette;
  const { box,beam,put,finish } = batch(parent);
  const sign = index%2 ? 1 : -1;
  const height=17+index%3*4;
  box(dark,0,0,0,16,7,13);
  for (const side of [-1,1]) {
    beam(steel,side*5,2,side*2,height,0,2.1);
    beam(brass,side*5,2,side*2,height,1.15,.4);
    beam(dark,side*3,height,0,height+10,0,1);
  }
  box(steel,0,height,0,10,3,7);
  box(brass,-sign*4,height+3,0,5,4,5);
  box(amber,-sign*4,height+3,2.6,4,1,.2);
  const px = i=>sign*(i*3-9);
  const py = i=>height+i*1.35;
  for(let i=0;i<11;i++){
    for(const level of [0,2.2]) beam(brass,px(i),py(i)+level,px(i+1),py(i+1)+level,0,.47);
    beam(steel,px(i),py(i)+2.2*(i%2),px(i+1),py(i+1)+2.2*((i+1)%2),0,.34);
  }
  beam(dark,0,height+10,px(11),py(11)+2,0,.16);
  beam(dark,0,height+10,px(0),py(0),0,.16);
  for(const side of [-1,1]) beam(dark,px(11)+side*.35,py(11),px(11)+side*.35,10,0,.14);
  put(brass,new THREE.TorusGeometry(1,.26,5,16,5),px(11),9,0);
  box(amber,px(11),py(11)+2,0,.8,.8,.8);
  flare(parent,0xff7d27,3,px(11),py(11)+2,0);
  finish();
}

function tower(root,x,z,palette) {
  const group = new THREE.Group();
  group.position.set(x,0,z);
  root.add(group);
  const { dark, steel, brass } = palette;
  const {put,box,finish} = batch(group);
  const core = light(0x68f6ff);
  const cylinder=(mat,top,base,h,y)=>put(mat,new THREE.CylinderGeometry(top,base,h,12),0,y,0);
  cylinder(steel,1.05,1.65,1.7,.15);
  cylinder(brass,1.1,1.18,.16,1);
  cylinder(dark,.55,.94,1.4,1.75);
  cylinder(core,.22,.42,3,3.6);
  for(let i=0;i<6;i++){
    const angle=i*TAU/6;
    const geo=new THREE.BoxGeometry(.22,3.2,.34).rotateX(-.1).translate(0,0,.65).rotateY(angle);
    put(steel,geo,0,3.55,0);
    put(brass,new THREE.CylinderGeometry(.01,.18,1.3,5),Math.sin(angle)*.49,5.72,Math.cos(angle)*.49);
    cylinder(i%2?core:brass,.84,.84,.13,1.4+i*.26);
  }
  cylinder(brass,.69,.78,.18,4.9);
  cylinder(core,.01,.27,2.3,6);
  finish();
  const glow=flare(group,0x55deff,5,0,5.2,0);
  const rim=decal(ROD_RADIUS,'sanctum',0x65ecff);
  const fill=decal(ROD_RADIUS,'fracture',0x219dff,.16);
  rim.position.y=.42;
  fill.position.y=.38;
  group.add(rim,fill);
  const pillar=mesh(group,new THREE.CylinderGeometry(.04,.42,15,12,1,true),light(0x63eaff,.36),0,12);
  return {group,core,glow,fill,rim,pillar};
}

export class StormHarbor {
  constructor(scene) {
    this.root=new THREE.Group();
    this.root.name='storm-harbor';
    scene.add(this.root);
    this.time=0;
    this.fall=0;
    const loader=new THREE.TextureLoader();
    this.textures=['plate','normal','rough'].map(name=>{
      const map=loader.load('/textures/storm/'+name+'.jpg');
      map.wrapS=map.wrapT=THREE.RepeatWrapping;
      map.anisotropy=4;
      if(name==='plate') map.colorSpace=THREE.SRGBColorSpace;
      return map;
    });
    const metal=(color,metalness)=>new THREE.MeshStandardMaterial({
      color,metalness,roughness:.92,map:this.textures[0],normalMap:this.textures[1],roughnessMap:this.textures[2],
    });
    const palette={steel:metal(0xa2c2db,.36),dark:metal(0x475777,.26),brass:metal(0xffa143,.24),
      lamp:light(0x8bfaff),amber:light(0xffaf49)};
    this.palette=palette;
    const cloudMap=loader.load('/textures/storm/squall.jpg');
    cloudMap.colorSpace=THREE.SRGBColorSpace;
    cloudMap.wrapS=THREE.RepeatWrapping;
    this.textures.push(cloudMap);
    this.sky=mesh(this.root,new THREE.CylinderGeometry(210,210,155,96,1,true),
      new THREE.MeshBasicMaterial({map:cloudMap,side:THREE.BackSide,fog:false,depthWrite:false,
        transparent:true,opacity:.88,toneMapped:false}),0,66);
    this.sky.renderOrder=-50;
    const gate=new THREE.Group();
    gate.position.z=-110;
    this.root.add(gate);
    buildGate(gate,palette);
    this.cranes=[];
    for(let i=0;i<6;i++){
      const angle=[.84,-.93,1.66,-1.78,2.55,-2.68][i];
      const pivot=new THREE.Group();
      this.root.add(pivot);
      pivot.position.set(105*Math.sin(angle),0,-105*Math.cos(angle));
      pivot.rotation.y=-angle;
      const arm=new THREE.Group();
      pivot.add(arm);
      crane(arm,palette,i);
      this.cranes.push(arm);
    }
    const dock=batch(this.root);
    for(let i=0;i<44;i++){
      const angle=(i+.5)*TAU/44;
      if(Math.cos(angle)>.79) continue;
      const height=5+6*Math.cos(angle*7)**2;
      const place=(mat,r,y,w,h,d)=>dock.put(mat,new THREE.BoxGeometry(w,h,d).rotateY(-angle),
        r*Math.sin(angle),y,-r*Math.cos(angle));
      place(palette.dark,103,height*.5-2,15,height+4,12);
      place(palette.steel,103,height,15,.8,13);
      place(palette.amber,96.8,height-1.5,7,.38,.4);
      if(i%3===0){
        for(const [level,span,radius,mat] of [[10,30,2,palette.steel],[23,1,2.4,palette.brass],[25,.35,2.2,palette.amber]]){
          dock.put(mat,new THREE.CylinderGeometry(radius,radius*1.15,span,12),106*Math.sin(angle),level,-106*Math.cos(angle));
        }
      }
    }
    dock.finish();
    this.towers=RODS.map(([x,z])=>tower(this.root,x,z,palette));
    this.mark=decal(5.5,'omen',0xff7945);
    this.marker=crystal(2,'solar');
    this.root.add(this.mark,this.marker);
    this.marker.visible=this.mark.visible=false;
    this.bolt=new THREE.Group();
    this.root.add(this.bolt);
    const arc=batch(this.bolt);
    for(let i=0;i<3;i++){
      const path=Array.from({length:28},(_,j)=>new THREE.Vector3(
        Math.sin(j*7.74+i)*Math.min(1,j/6)*2+i*j*.21,j*2.3,Math.cos(j*21)*1.1));
      arc.put(light(i?0x70baff:0xeaffff),new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path),56,i?.055:.16,5),0,0,0);
    }
    arc.finish();
    flare(this.bolt,0x43baff,19,0,3,0);
    this.flash=new THREE.PointLight(0x77ceff,0,52);
    this.bolt.add(this.flash);
    this.rim=new THREE.DirectionalLight(0x91dfff,1.05);
    this.rim.position.set(-24,30,-42);
    this.root.add(this.rim);
    this.key=new THREE.DirectionalLight(0xffe4c1,2.2);
    this.key.position.set(15,18,29);
    this.root.add(this.key);
    this.bounce=new THREE.HemisphereLight(0xc0eaff,0x6970ad,.9);
    this.root.add(this.bounce);
  }

  update(dt,trial,players,fight,myId) {
    this.time+=dt;
    this.sky.rotation.y=this.time*.006;
    this.sky.material.opacity=.78+trial.flash*.38;
    this.sky.material.color.setScalar(1+trial.flash*2);
    this.rim.intensity=1.05+trial.flash*4;
    const active=fight && trial.state==='mark';
    this.fall=Math.min(1,this.fall+(trial.phase>=3?dt/2.3:0));
    this.cranes.forEach((arm,index)=>{
      if(index===0 || index===3) {
        arm.rotation.z=(index?-1:1)*this.fall**2*1.39;
        arm.position.y=-6*this.fall;
      }
    });
    this.palette.lamp.color.setHex(trial.phase>=3?0xff7b32:0x8bfaff);
    const player=players.get(trial.target);
    const pos=player?.onFoot?player.footPos:player?.boat?.pos;
    this.marker.visible=this.mark.visible=active && !!pos;
    const nearest=trial.nearest(player);
    if(this.mark.visible){
      this.mark.position.set(pos.x,.58,pos.z);
      this.mark.material.color.setHex(nearest?.distance<=ROD_RADIUS?0x92ffbb:0xff6841);
      this.mark.rotation.z=this.time*.25;
      this.marker.material.map=astralMap(nearest?.distance<=ROD_RADIUS?'jade':'solar');
      this.marker.position.set(pos.x,4.6+Math.sin(this.time*5)*.4,pos.z);
      this.marker.rotation.y=this.time*3;
    }
    this.towers.forEach((site,index)=>{
      site.group.visible=active;
      const lit=trial.lit.includes(index);
      const focus=nearest?.index===index && myId===trial.target;
      site.core.color.setHex(lit?0xffad44:0x65ecff);
      site.rim.visible=site.fill.visible=site.pillar.visible=!lit;
      site.rim.rotation.z=-this.time*.28;
      site.fill.material.opacity=focus?.24+.08*Math.sin(this.time*6):.1;
      site.glow.material.color.copy(site.core.color);
      site.glow.scale.setScalar(focus?3:1.7);
    });
    this.bolt.visible=fight && trial.flash>0 && !!trial.strike;
    if(this.bolt.visible){
      this.bolt.position.set(trial.strike.x,0,trial.strike.z);
      this.flash.intensity=550*trial.flash;
      this.bolt.rotation.y=Math.sin(this.time*40)*.22;
    }
  }

  dispose() {
    this.root.removeFromParent();
    const mats=new Set();
    this.root.traverse(obj=>{
      if (!obj.isSprite) obj.geometry?.dispose();
      if(obj.material) mats.add(obj.material);
    });
    mats.forEach(mat=>mat.dispose());
    this.textures.forEach(map=>map.dispose());
    this.flash.dispose();
    this.rim.dispose();
    this.key.dispose();
  }
}
