import { raceAsset } from './RaceDistrict.js';
import { buildFuji } from './FujiLake.js';
import { rockSurface } from './VoyageContact.js';
import { wakeMap, beaconProfile, plume } from './RaceMarkings.js';
import * as T from 'three';
import { N } from '../data/voyages.js';
import { obstacle } from './Voyage.js';
import { loadBoulderVariant, loadPineVariants } from './Environment.js';
import { createGLTFLoader } from './gltfLoader.js';

export function buildWorld(run,water){
 const {track,frames,id}=run;
 const [rock,leaf,paint,light]=run.info.colors;
 const ice=id==='tide',lava=id==='magma',reef=id==='palace',mine=id==='ocean',lake=id==='lake',forest=id==='canyon';
 const root=new T.Group();
 track.group.add(root);
 const point=(...args)=>run.point(...args);
 const geometries=new Set(),materials=new Set(),maps=new Set();
 function tex(name){
   const t=new T.TextureLoader().load('/textures/'+name);
   t.wrapS=t.wrapT=T.RepeatWrapping;t.colorSpace=T.SRGBColorSpace;maps.add(t);return t;
 }
 const stone=tex(ice?'realms/ice.jpg':'rock/rock_face_diff_1k.jpg');
 const mat=new T.MeshStandardMaterial({roughness:.73,side:T.DoubleSide});
 const normal=tex('rock/rock_face_nor_gl_1k.jpg');normal.colorSpace=T.NoColorSpace;
 stone.repeat.set(3,2);normal.repeat.copy(stone.repeat);
 const terrain=new T.MeshStandardMaterial({map:stone,normalMap:normal,normalScale:new T.Vector2(.64,.64),
   emissiveMap:stone,emissive:0x595454,roughness:.89,side:T.DoubleSide});
 terrain.color.setScalar(1.6);
 const moss=new T.MeshStandardMaterial({map:tex(ice?'realms/ice.jpg':'forest/leafy_grass_diff_1k.jpg')});
 const bark=new T.MeshStandardMaterial({map:tex('forest/bark_brown_02_diff_1k.jpg')});
 const wood=new T.MeshStandardMaterial({map:tex('decor/decor_stone.png')});
 const trees=[],stones=[];
 const glow=new T.MeshBasicMaterial({side:T.DoubleSide});
 const box=new T.BoxGeometry(),pole=new T.CylinderGeometry(.85,1,1,10),cone=new T.ConeGeometry(1,1,8);
 const orb=new T.SphereGeometry(1,14,9),gem=new T.OctahedronGeometry(),ring=new T.TorusGeometry(1,.055,6,48);
 const chunk=new T.IcosahedronGeometry(1,5),peak=new T.CylinderGeometry(.06,1,1,23,14);
 for(const g of [chunk,peak]){
   const v=g.attributes.position;
   for(let k=0;k<v.count;k++){
     const x=v.getX(k),y=v.getY(k),z=v.getZ(k);
     const r=1+.14*Math.sin(9*x+3*z+y)*Math.sin(7*z-y);
     v.setXYZ(k,x*r+.13*y,y+.06*Math.sin(x*15-z*7),z*r);
   }
   g.computeVertexNormals();
 }
 let seed=id.charCodeAt(1)*457;
 const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
 const cards=new T.PlaneGeometry();
 const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
 const ctx=canvas.getContext('2d');
 for(let k=0;k<32;k++){
   const a=k*2.4,d=rand()*166;
   const x=256+Math.cos(a)*d,z=256+Math.sin(a)*d;
   ctx.strokeStyle='#48342b';ctx.lineWidth=3;
   ctx.beginPath();ctx.moveTo(256,256);ctx.lineTo(x,z);ctx.stroke();
   for(let j=0;j<108;j++){
     const t=lake?rand()*Math.PI*2:j*2.4,r=72*Math.sqrt(lake?rand():j/108);
     ctx.fillStyle=(lake?['#db839c','#ffbcd5','#ffdae7','#fff6ff']:['#255233','#45662c','#75a549','#c6d867'])[(k+j)%4];
     ctx.beginPath();ctx.ellipse(x+r*Math.cos(t),z+r*Math.sin(t),lake?5+rand()*6:21,lake?4+rand()*4:4,t,0,Math.PI*2);ctx.fill();
   }
 }
 const leaves=new T.CanvasTexture(canvas);leaves.colorSpace=T.SRGBColorSpace;maps.add(leaves);
 const foliage=new T.MeshStandardMaterial({map:leaves,emissiveMap:leaves,emissive:0x666666,alphaTest:.37,side:T.DoubleSide});
 const batches=new Map(),dummy=new T.Object3D();
 function put(g,m,color,p,size,dir=0,roll=0,tilt=0){
   const key=g.id+'_'+m.id;
   if(!batches.has(key))batches.set(key,{g,m,cells:[]});
   dummy.position.set(...p);dummy.rotation.set(tilt,dir,roll,'YXZ');
   if(Array.isArray(size))dummy.scale.set(...size);else dummy.scale.setScalar(size);
   dummy.updateMatrix();batches.get(key).cells.push([dummy.matrix.clone(),new T.Color(color)]);
 }
 // A distant peak can be wider than the space between its origin and the course.
 // Check the full horizontal footprint against the main channel and shortcuts.
 const channelSegments=frames.map(({x,z},i)=>{
   const next=frames[(i+1)%N];
   return {x,z,dx:next.x-x,dz:next.z-z,width:Math.max(12.7,track.map.gateWidth)+5};
 });
 for(const shortcut of track.shortcuts){
   for(let i=1;i<shortcut.points.length;i++){
     const [x,z]=shortcut.points[i-1], [nextX,nextZ]=shortcut.points[i];
     channelSegments.push({x,z,dx:nextX-x,dz:nextZ-z,width:shortcut.width+5});
   }
 }
 function clearChannel(x,z,radius){
   return channelSegments.every(segment=>{
     const dx=x-segment.x,dz=z-segment.z;
     const lengthSq=segment.dx**2+segment.dz**2 || 1;
     const t=T.MathUtils.clamp((dx*segment.dx+dz*segment.dz)/lengthSq,0,1);
     return (dx-t*segment.dx)**2+(dz-t*segment.dz)**2>=(segment.width+radius)**2;
   });
 }
 function outsideChannel(position,radius,outX,outZ,maxShift){
   const [x,y,z]=position;
   for(let shift=0;shift<=maxShift;shift+=8){
     const px=x+outX*shift,pz=z+outZ*shift;
     if(clearChannel(px,pz,radius))return [px,y,pz];
   }
   return null;
 }
 function rockRadius(geometry){
   const vertices=geometry.attributes.position;
   let radius=0;
   for(let i=0;i<vertices.count;i++){
     radius=Math.max(radius,Math.hypot(vertices.getX(i),vertices.getZ(i)));
   }
   return radius;
 }
 const peakRadius=rockRadius(peak),chunkRadius=rockRadius(chunk);
 const {x,z,r}=track.map.boundary;
 for(let i=0;i<72;i++){
   const a=i*Math.PI/36,d=r+rand()*330,h=130+rand()*390;
   const outX=Math.sin(a),outZ=Math.cos(a);
   if(lake&&outZ<-.35)continue;
   const position=outsideChannel([x+d*outX,h*.44,z+d*outZ],peakRadius*170,outX,outZ,192);
   if(position)put(peak,terrain,ice?0xffffff:mine?0xffb577:0xccedff,position,[170,h,170],a);
 }
 const clear=i=>track.shortcuts.some(s=>i>=s.from-1&&i<=s.to+1);
 const lantern=beaconProfile(),silk=plume();
 const alloy=new T.MeshStandardMaterial({roughness:.36,metalness:.32,side:T.DoubleSide});
 const enamel=new T.MeshStandardMaterial({roughness:.44,side:T.DoubleSide});
 const foam=wakeMap();maps.add(foam);
 const wake=new T.MeshBasicMaterial({map:foam,transparent:true,depthWrite:false,side:T.DoubleSide,opacity:.9});
 const golden=0xffc35e;
 function shrine(i,s,dist){
   const a=frames[i].dir;
   const p=(d,h,f=0)=>point(i,s*(dist+d),h,f);
   const tiers=forest?5:lake?2:4;
   for(let k=0;k<tiers;k++){
     const w=10-k,h=k*6+3;
     put(box,mat,paint,p(0,h),[w*1.65,6,w*1.65],a);
     for(let j=-2;j<=2;j++){
       put(box,glow,light,p(-w*.84,h,j*w*.29),[.35,3,w*.2],a);
       put(pole,mat,0x381d25,p(-w*.88,h,(j+.5)*w*.29),[.27,6,.27],a);
     }
     put(cone,mat,reef?0x038e9a:0x263140,p(0,h+4),[w*1.63,4,w*1.63],a+Math.PI/8);
     put(pole,mat,golden,p(0,h+2.3),[w*1.59,.23,w*1.59],a);
   }
   put(gem,glow,light,p(0,tiers*6+5),[1.2,5,1.2]);
 }
 function wheel(i,s){
   const a=frames[i].dir;
   const center=point(i,s*42,30);
   for(const r of [26,24,4])put(ring,r===24?glow:mat,r===24?light:paint,center,r,a);
   for(let j=0;j<16;j++){
     const b=Math.PI*j/8;
     put(box,mat,0xf5f0d9,center,[.45,50,.45],a,b);
     put(box,mat,[0xff4571,0x30c6d4,0xf7b528][j%3],point(i,s*42+Math.cos(b)*26,30+Math.sin(b)*26),[4,4,4],a);
   }
   for(const sign of [-1,1])put(box,mat,paint,point(i,s*42+sign*7,14),[2,36,2],a,sign*.44);
 }
 function portal(i){
   const a=frames[i].dir;
   for(const s of [-1,1]){
     put(pole,mat,paint,point(i,s*14,7),[1.1,19,1.1],a);
     for(const h of [1,12,15])put(pole,mat,golden,point(i,s*14,h),[1.45,.6,1.45]);
     put(orb,glow,light,point(i,s*10,11),[.8,1.3,.8]);
     put(box,mat,paint,point(i,s*17,16),[9,1.1,2],a,s*.22);
   }
   for(const h of [13,15.3])put(box,mat,paint,point(i,0,h),[36,1,2],a);
   put(box,mat,0x112f3b,point(i,0,14),[5,4,1],a);
   put(gem,glow,light,point(i,0,14),[1.6,1.7,1.5],a);
 }
 for(let i=0;i<N;i++){
   const {dir,y}=frames[i],sector=Math.floor(i/36);
   if(!clear(i)&&(i===2||i%23===12)){
     if(forest||lake||reef)portal(i);
     else if(mine){
       for(const s of [-1,1])put(box,mat,paint,point(i,s*14,7),[1.5,16,2],dir);
       for(const h of [12,15])put(box,mat,0x33333b,point(i,0,h),[34,1.2,2],dir);
       for(let j=-7;j<=7;j++)put(box,mat,paint,point(i,j*2,13.5),[.6,4,.5],dir,j%2?.6:-.6);
     }else{
       put(ring,alloy,ice?0x80a1be:0x5b3931,point(i,0,2),16,dir);
       for(let j=-6;j<=6;j++)put(gem,alloy,j%2?paint:golden,point(i,16*Math.sin(j*.22),2+16*Math.cos(j*.22)),[1,2.2,1],dir,-j*.22);
     }
   }
   if(lake&&i===182)wheel(i,-1);
   for(const s of [-1,1]){
     if(clear(i)||lava&&[81,82,111,112,123,124,125,146,147].includes(i))continue;
     const p=(d,h,f=0)=>point(i,s*d,h,f);
     const tall=forest||mine||lava||(ice&&sector!==1);
     const h=tall?12+rand()*46:4+rand()*7;
     if((y<4||rand()>.55)&&!lake){
       const col=ice?0xe4faff:mine?0xffb684:lava?0xb399ac:0xd8ebdb;
       const [startX,,startZ]=p(44,0);
       const position=outsideChannel(p(44,h*.14),chunkRadius*23,s*frames[i].dz,-s*frames[i].dx,80);
       if(position){
         put(chunk,terrain,col,position,[23,h,21],dir);
         if(!mine&&!lava)put(chunk,moss,ice?0xffffff:0xabc486,[position[0],y+h*.97,position[2]],[17,h*.26,16],dir);
       }
       if(forest||ice||(lake&&sector===3))for(let k=0;k<4;k++){
         const tree=p(43+rand()*7,h*1.07,rand()*16-8),height=8+rand()*18,angle=rand()*6;
         if(position){
           tree[0]+=position[0]-startX;
           tree[2]+=position[2]-startZ;
           trees.push([tree,height,angle]);
         }
       }
     }
     if(y<=3||i%2)for(let k=0;k<5;k++)stones.push([p(16+rand()*6,-.8,k*5-10),4+rand()*6,rand()*6]);
     if(!lava&&!mine)put(chunk,moss,ice?0xe1ffff:0xcbe699,p(26,-.6),[12,3,19],dir);
     if((forest||reef||(lake&&i>145&&i<179))&&i%11===1)shrine(i,s,27);
     if(ice&&sector===1){
       const height=ice?25+70*rand():7+13*rand();
       const c=ice?0x326b92:[0xfdf0d8,0xa14f44,0x657a99][i%3];
       put(box,mat,c,p(38,height/2),[17,height,17],dir);
       for(let k=2;k<height;k+=4)put(box,glow,k%3?light:0x418294,p(29.4,k),[.25,1.35,14],dir);
       put(cone,mat,ice?0xbaffff:0x293147,p(38,height+1.8),[14,5,14],dir);
     }
     if(forest||ice||(lake&&sector===3))for(let k=0;k<4;k++)trees.push([p(18+rand()*8,.6,rand()*22-11),10+rand()*22,rand()*6]);
     if(forest||(lake&&sector!==3)){
       for(let k=0;k<(lake?(i>=32&&i<=62?1:2):5);k++){
         const d=17+rand()*8,f=rand()*22-11,b=5+rand()*7;
         put(pole,bark,0xebd1af,p(d,b/2,f),[lake?.34:.14,b,lake?.34:.14]);
         for(let j=-1;j<=1;j++){
           put(pole,bark,0xffe4bb,p(d+j,b-1,f),[.16,4,.16],dir,-j*s*.56);
           for(let a=0;a<4;a++)put(cards,foliage,0xffffff,p(d+j*2,b+rand()*2,f+rand()*3-1.5),[lake?8:5,lake?6:4,1],a*1.5+dir,rand()-.5,rand());
         }
       }
     }
     if(reef||lava||ice){
       for(let j=0;j<6;j++){
         const h=2+rand()*10;
         put(gem,j===2?glow:mat,j===2?light:ice?0x84c9ff:reef?[0xf288a1,0x2cc8ce,0xb465cb][j%3]:0x342033,p(17+rand()*5,h*.31,rand()*17-8),[1.3,h,1.5],dir,(rand()-.5)*.68);
       }
     }
     if(mine||lava){
       put(pole,mat,rock,p(19,9),[2.5,25,2.5]);
       for(let j=0;j<4;j++)put(pole,j===3?glow:mat,j===3?light:paint,p(19,3+j*5),[2.8,.7,2.8]);
       if(mine)put(pole,mat,paint,p(19,18),[1,30,1],dir,0,Math.PI/2);
       if(lava&&i%3===0){
         put(peak,terrain,0x563232,p(72,22),[40,65,40],dir);
         put(cone,glow,0xff5021,p(72,57),[9,13,9]);
         put(box,glow,0xff5821,p(46,27),[1.5,69,5],dir,-s*.5);
       }
     }
     put(lantern,alloy,paint,p(track.map.widths[i]+.35,0),1);
     put(orb,glow,light,p(track.map.widths[i]+.35,1.51),[.23,.26,.23]);
     put(pole,alloy,golden,p(track.map.widths[i]+.35,.32),[.43,.13,.43]);
   }
 }
 const lane=i=>track.map.widths[i%N];
 const strip=(a,b,width,offset,m,side=0)=>{
   const pos=[],idx=[],uv=[];
   for(let k=a*8;k<=b*8;k++){
     const i=Math.floor(k/8)%N,t=(k%8)/8;
     for(let j=0;j<=8;j++){
       const d=side+(width<=13?lane(i)*(1-t)+lane(i+1)*t+width-12:width)*(j/4-1);
       const v=point(i,d,offset),w=point((i+1)%N,d,offset);
       const p=pos.length/3;
       pos.push(...v.map((q,l)=>q+(w[l]-q)*t));uv.push(j*.32,k*.19);
       if(k>a*8&&j)idx.push(p-10,p-1,p-9,p-9,p-1,p);
     }
   }
   const g=new T.BufferGeometry();
   g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();
   const obj=new T.Mesh(g,m);root.add(obj);geometries.add(g);if(m!==water)materials.add(m);
 };
 const rail=new T.MeshBasicMaterial({color:light,side:T.DoubleSide});
 for(let i=0;i<N;i++){
   const y=frames[i].y;
   if(y>0||frames[(i+1)%N].y>0)strip(i,i+1,12.7,.01,water||mat);
   if(y<0||frames[(i+1)%N].y<0){
     strip(i,i+1,46,-12,terrain);
     for(const side of [-1,1]){
       put(chunk,terrain,reef?0x449699:0x689fa9,point(i,side*27,-8),[15,10,20],frames[i].dir);
       for(let j=0;j<6;j++){
         const d=side*(11+rand()*9),z=rand()*22-11;
         put(chunk,terrain,0x699ea4,point(i,d,-11,z),[2+rand()*3,1+rand()*4,3],rand()*6);
         for(let l=-1;l<=1;l++)put(silk,enamel,reef?0xfc927a:0x47b699,point(i,d,-9,z+l),[2+rand()*4,.8,2],rand()*6,1.58+l*.35);
       }
     }
   }
   if(clear(i))continue;
   const edge=track.edgeDrops?.some(e=>i>=e.from&&i<e.to);
   for(const s of [-1,1]){
     const u=point(i,s*(lane(i)+.05),.65),v=point((i+1)%N,s*(lane(i+1)+.05),.65);
     const [x,h,z]=v.map((q,k)=>q-u[k]);
     const a=Math.atan2(x,z),slope=-Math.atan2(h,Math.hypot(x,z));
     const center=u.map((q,k)=>(q+v[k])*.5);
     if(y>0||mine||lava||ice||lane(i)<10){
       if(!edge)put(box,wood,0xd6dddb,[center[0],center[1]-1,center[2]],[1.15,3,Math.hypot(x,h,z)+.6],a,0,slope);
       put(box,glow,edge?0xff4537:light,center,[.27,.18,Math.hypot(x,h,z)+.4],a,0,slope);
     }
   }
 }
 if(ice){
   const sheet=new T.MeshPhongMaterial({map:stone,color:0xcdf5ff,specular:0xffffff,shininess:60,side:T.DoubleSide});
   for(let i=31;i<140;i++)if((i<69||i>=93)&&frames[i].y>=0&&frames[i+1].y>=0)strip(i,i+1,12.3,.5,sheet);
 }
 if(lava){
   const flow=new T.MeshBasicMaterial({map:tex('realms/fire.jpg'),color:0xff8846,side:T.DoubleSide});
   for(let i=59;i<199;i++)if(i%38>7&&frames[i].y>=0&&frames[i+1].y>=0)strip(i,i+1,12,.25,flow);
 }

 for(const sc of track.shortcuts){
   const [[x,z],,[a,b]]=sc.points;
   for(let k=1;k<9;k++)for(const s of [-1,1]){
     const dir=Math.atan2(a-x,b-z);
     const anchor=[x+(a-x)*k/9+s*(sc.width+1)*Math.cos(dir),0,z+(b-z)*k/9-s*(sc.width+1)*Math.sin(dir)];
     put(lantern,alloy,0x17765e,anchor,.83);
     put(orb,glow,0x97ffbd,[anchor[0],1.26,anchor[2]],.2);
   }
 }
 for(const r of run.rings){
   const c={jump:0xffbd49,boost:0x80fbe4,cool:0x78cfff,gem:0xf58abe}[r.kind];
   const {i,side}=r,a=frames[i].dir;
   const slope=Math.atan2(frames[i+1].y-frames[i-1].y,49);
   if(r.kind==='gem')continue;
   if(r.kind==='jump'){
     for(const sideSign of [-1,1])for(let k=0;k<3;k++){
       put(silk,enamel,c,point(i,side+sideSign*2.5,.7+k*.43,k*1.36-1.4),[1.1,.5,1],a,.3*sideSign);
     }
   }
   const lanes=r.kind==='boost'?3:r.kind==='jump'?2:1;
   for(let j=0;j<lanes;j++){
     const d=side+(j-(lanes-1)/2)*2.35;
     put(cards,wake,c,point(i,d,.49),[7.7/lanes,9,1],a,0,Math.PI/2-slope);
   }
   for(const s of [-1,1]){
     const d=side+s*4.1;
     put(lantern,alloy,0x243849,point(i,d),1.25);
     put(orb,glow,c,point(i,d,1.9),[.32,.34,.32]);
     put(pole,alloy,golden,point(i,d,1.45),[.46,.13,.46]);
     put(silk,enamel,c,point(i,d,2.35),[1.46,.67,1],a+(s<0?Math.PI:0),.32);
   }
 }
 const lakeScene=lake?buildFuji({run,root,put,box,pole,mat,glow,wood,alloy,point,geometries,maps,materials,clearChannel}):null;
 for(const {g,m,cells} of batches.values()){
   const buckets=new Map();
   for(const cell of cells){
     const p=cell[0].elements,key=Math.floor(p[12]/320)+','+Math.floor(p[14]/320);
     if(!buckets.has(key))buckets.set(key,[]);
     buckets.get(key).push(cell);
   }
   for(const list of buckets.values()){
     const im=new T.InstancedMesh(g,m,list.length);
     list.forEach(([a,c],k)=>{im.setMatrixAt(k,a);im.setColorAt(k,c)});
     im.computeBoundingSphere();root.add(im);
   }
 }
 const paints=new Map();
 function part(parent,g,c,x,y,z,w,h,d,roll=0){
   if(!paints.has(c))paints.set(c,new T.MeshStandardMaterial({color:c,emissive:c,emissiveIntensity:.19}));
   const obj=new T.Mesh(g,paints.get(c));obj.position.set(x,y,z);obj.scale.set(w,h,d);obj.rotation.z=roll;
   parent.add(obj);return obj;
 }
 const warning=new T.PlaneGeometry(2,2);
 const foamMat=new T.MeshBasicMaterial({map:foam,transparent:true,opacity:.7,depthWrite:false,side:T.DoubleSide});
 materials.add(foamMat);
 const objects=run.hazards.map(h=>{
   const base=new T.Group(),body=new T.Group(),r=h.radius-.5;
   base.add(body);root.add(base);base.rotation.y=frames[h.i].dir;
   h.frame=frames[h.i];
   const mark=new T.Mesh(warning,foamMat);
   if(!h.bounds.solid){
     h.bounds.w=Math.min(3.6,r);
     h.bounds.depth=2.6;
     h.bounds.bottom=-.6;
     h.bounds.top=1.5;
   }
   mark.scale.set(h.bounds.w,h.bounds.depth,1);mark.rotation.x=-Math.PI/2;base.add(mark);
   const draw=(...a)=>part(body,...a);
   const type=h.type;
   if(['raft','ship','cart','sail'].includes(type)){
     draw(box,paint,0,1,0,2*r,2,3);
     draw(box,0xfff4d8,0,2.6,0,r,1.6,2.4);
     draw(box,0x184169,0,2.9,0,r*.91,.7,2.5);
     if(type==='sail')draw(cone,0xffe7cc,0,6,0,2.8,7,.4);
     if(type==='cart')for(const x of [-2,2])draw(orb,0x28232b,x,.6,0,.82,.8,1.8);
   }else if(['duck','crab','jelly','beast'].includes(type)){
     const col=type==='duck'?(ice?0x192b48:0xffc527):type==='jelly'?0xff59c9:type==='crab'?0xff4334:0x4182aa;
     draw(orb,col,0,1.2,0,r,1.7,1.7);
     draw(orb,col,1,2.7,0,1.34,1.3,1.4);
     for(const s of [-1,1])draw(orb,0x102133,1.5,3,s*1.26,.22,.22,.22);
     if(type==='duck')draw(orb,0xff6611,2.3,2.5,0,.92,.24,.7);
     if(type==='beast')draw(cone,col,-2,2,0,1,2,.28);
     if(type==='jelly'||type==='crab')for(let j=-2;j<=2;j++)draw(pole,col,j,0,0,.25,3,.25,j*.26);
   }else if(type==='wheel'||type==='wind'||type==='vortex'){
     draw(ring,paint,0,0,0,r,r,r);
     for(let j=0;j<4;j++)draw(box,light,0,0,0,r*2,.29,.68,j*Math.PI/4);
   }else if(['hammer','gate','beam','gap','current'].includes(type)){
     draw(box,paint,0,1.1,0,r*2,2.7,1.4);
     for(let j=-3;j<=3;j++)draw(box,light,j,1.1,0,.44,2.7,1.55,.4);
   }else if(type==='roller'||type==='bar'||type==='log'){
     draw(pole,type==='log'?0x854223:paint,0,1,0,1.2,r*2,1.2,Math.PI/2);
     for(const s of [-1,1])draw(pole,light,s*r*.73,1,0,1.27,.32,1.27,Math.PI/2);
   }else if(type==='jet')for(let j=-2;j<=2;j++)draw(cone,lava?0xff5814:0x65ffff,j,2,0,.83,6,.85,-j*.14);
   else draw(type==='ball'?orb:chunk,ice?0xc6ecff:type==='fall'?0xef7130:rock,0,1,0,r,r,r);
   if(h.bounds.solid)h.surface=rockSurface(body);
   return {base,body,h,mark};
 });
 const obstacleModels={ship:ice?'boat_ship':'yacht',raft:'skiff',sail:'boat_ship',cart:lava?'props/lava_roller':'boat_ship',
   beast:'props/pet_whale',jelly:'props/pet_whale',duck:'props/pet_otter',crab:'hazards/hazard_bot',
   ball:ice?'props/iceberg_small':'props/rock_hazard_a',reef:ice?'props/iceberg_small':'props/sea_eroded_pillar',
   fall:ice?'props/iceberg_large':'props/rock_hazard_b',
   wheel:'props/rotating_obstacle',hammer:lava?'props/lava_roller':'props/rock_hazard_b',
   gate:reef?'props/palace_gate_leaf':'track/rail_beam',beam:'track/tunnel_rib',
   roller:lava?'props/lava_roller':'props/rotating_obstacle',bar:'track/rail_beam',log:'track/rail_beam',
   jet:'boost_water_lane',wind:'props/rotating_obstacle',vortex:'props/whirlpool_warning',current:'props/whirlpool_warning'};
 const loader=createGLTFLoader();
 const sharedModels=new Map(),modelTypes=new Map();
 for(const item of objects){const path=obstacleModels[item.h.type];if(path){if(!modelTypes.has(path))modelTypes.set(path,[]);modelTypes.get(path).push(item)}}
 for(const [path,items] of modelTypes){
   loader.load(raceAsset(path),({scene})=>{
     if(disposed){freeModel(scene);return}
 scene.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=true}});
     const bounds=new T.Box3().setFromObject(scene),center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3());
     const surfaces=new Map();
     for(const item of items){
       const h=item.h,model=scene.clone(true);
       const across=size.z>size.x && ['ship','raft','sail','log','bar','beam','gate','roller'].includes(h.type);
       const width=across?size.z:size.x, depth=across?size.x:size.z;
       const scale=Math.min(h.bounds.w*2/Math.max(width,.01),Math.max(2*h.bounds.depth,h.bounds.w*1.3)/Math.max(depth,.01),
         (h.bounds.top-h.bounds.bottom)*1.45/Math.max(size.y,.01));
       const mount=new T.Group();
       mount.rotation.y=across?Math.PI/2:0;
       model.position.set(-center.x,-bounds.min.y,-center.z);
       mount.scale.setScalar(scale);
       mount.position.y=Math.max(h.bounds.bottom,-size.y*scale*.21);
       mount.add(model);
       for(const child of item.body.children)child.visible=false;
       item.body.add(mount);
       if(!h.bounds.solid){
         mount.position.y=.12;
         h.bounds.w=Math.min(h.bounds.w,width*scale/2);
         h.bounds.depth=Math.min(h.bounds.depth,depth*scale/2);
         item.mark.scale.set(h.bounds.w,h.bounds.depth,1);
       }
       if(h.bounds.solid){
         const key=[scale,across,mount.position.y].join('/');
         if(!surfaces.has(key))surfaces.set(key,rockSurface(item.body));
         h.surface=surfaces.get(key);
         item.mark.scale.set(width*scale*.53,depth*scale*.6,1);
       }
     }
     sharedModels.set(path,scene);
   },undefined,()=>console.warn('障碍模型加载失败',path));
 }
 root.add(new T.HemisphereLight(0xfdf6e4,0x759fb0,.9));
 const chunks=root.children.filter(m=>m.isInstancedMesh && m.frustumCulled);
 let disposed=false;
 function pool(proto,list,isTree){
   if(!list.length||!proto||disposed)return;
   const g=proto.geo,center=g.boundingBox.getCenter(new T.Vector3());
   const bins=new Map();
   for(const [[x,y,z],h,a] of list){
     const k=Math.floor(x/150)+','+Math.floor(z/150);
     if(!bins.has(k))bins.set(k,[]);
     const scale=h/(isTree?proto.height:proto.width);
     dummy.rotation.set(0,a,0);dummy.scale.setScalar(scale);
     dummy.position.set(x,y,z);dummy.updateMatrix();
     bins.get(k).push(dummy.matrix.clone().multiply(new T.Matrix4().makeTranslation(-center.x,isTree?-g.boundingBox.min.y:-center.y,-center.z)));
   }
   for(const list of bins.values()){
     const mesh=new T.InstancedMesh(g,proto.material,list.length);
     list.forEach((m,k)=>mesh.setMatrixAt(k,m));mesh.computeBoundingSphere();
     mesh.userData.borrowed=true;mesh.visible=false;mesh.receiveShadow=true;
     root.add(mesh);chunks.push(mesh);
   }
 }
 if(trees.length)loadPineVariants().then(v=>{if(v?.length)pool(v[0],trees,true)});
 loadBoulderVariant().then(v=>pool(v,stones,false));
 const models={
   canyon:['props/fantasy_island','canyon/arch'],lake:['yacht','lighthouse','props/skytower_sakura_shrine','props/skytower_sakura_festival'],
   ocean:['canyon/cliff','props/sea_eroded_pillar'],palace:['coral_palace','shipwreck','generated/generated-02'],
   tide:['props/iceberg_large','props/iceberg_small','generated/generated-04','generated/generated-01'],
   magma:['props/volcano_cone','magma/volcanic_pillar','generated/generated-03']
 };
 const landmarks=[];
 const freeModel=model=>model.traverse(o=>{
   if(!o.isMesh)return;
   o.geometry.dispose();
   for(const m of [o.material].flat()){
     for(const value of Object.values(m))if(value?.isTexture)value.dispose();
     m.dispose();
   }
 });
 models[id].forEach((name,j)=>loader.load('/models/'+name+'.glb',({scene})=>{
   if(disposed){freeModel(scene);return}
   const bounds=new T.Box3().setFromObject(scene);
   const center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3());
   const supplied = j >= 2;
   const span = supplied ? (j === 3 ? 22 : 34) : lake ? 31 : reef ? 52 : 84;
   const holder=new T.Group();holder.add(scene);
   scene.position.sub(new T.Vector3(center.x,bounds.min.y,center.z));
   holder.scale.setScalar(span/Math.max(size.x,size.y,size.z,.1));
   for(let k=0;k<(supplied ? 1 : 5);k++){
     let i=lake&&supplied?(j===2?158:187):3+j*19+40*k;
     if(supplied){
       const first = i;
       while(clear(i) && i < Math.min(frames.length - 1, first + 20)) i++;
     }
     if(clear(i))continue;
     const m=holder.clone();
     m.rotation.y=frames[i].dir+(j?1:-1)*.65;
     const side = supplied && j === 3 ? -1 : j ? 1 : -1;
     const radius=.5*Math.hypot(size.x,size.z)*holder.scale.x;
     const position=outsideChannel(point(i,side*(span*.54+(supplied?35:19)),forest&&j===0?18:-1.5),
       radius,side*frames[i].dz,-side*frames[i].dx,112);
     if(!position)continue;
     m.position.set(...position);
     if (supplied) m.name = name;
     root.add(m);landmarks.push(m);
   }
   sharedModels.set('landmark:'+name,scene);
 },undefined,()=>console.warn('场景模型加载失败',name)));
 return {
   update(t,i,lap){
     const p=frames[i]||frames[0];
     lakeScene?.update(t,i,p);
     const low=track.opts?.raceQuality?.()==='low';
     for(const m of chunks){
       const {center,radius}=m.boundingSphere;
       m.visible=Math.hypot(center.x-p.x,center.z-p.z)<radius+(m.userData.borrowed?(low?115:165):radius>130?1050:low?205:340);
     }
     for(const m of landmarks)m.visible=Math.hypot(m.position.x-p.x,m.position.z-p.z)<320;
     for(const {base,body,h,mark} of objects){
       base.visible=Math.hypot(p.x-frames[h.i].x,p.z-frames[h.i].z)<(low?180:320);
       if(!base.visible)continue;
       const {side,lift,open,a,roll,waterline=0}=obstacle(h,t);
       base.position.set(...point(h.i,side));
       body.position.y=lift;
       if(!h.bounds.solid)body.visible=!open;
       body.rotation.z=roll||0;
       if(h.type==='wind'||h.type==='vortex')body.rotation.y=a;
       mark.visible=!open;
       mark.position.y=waterline+.12;
     }
   },
   dispose(){
     disposed=true;
     for(const m of landmarks) m.removeFromParent();
     for(const m of sharedModels.values())freeModel(m);
     root.removeFromParent();
     root.traverse(o=>{
       if(o.userData.borrowed){o.dispose();return}
       if(o.geometry)geometries.add(o.geometry);
       if(o.material&&o.material!==water)materials.add(o.material);
       if(o.isInstancedMesh)o.dispose();
     });
     for(const resource of new Set([...materials,...geometries,...maps,cards,foliage,moss,wood,bark,mat,glow,terrain,warning,rail,gem,orb,chunk,ring,box,peak,pole,cone,lantern,silk]))resource.dispose();
   }
 };
}
