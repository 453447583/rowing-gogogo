import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A single mesh for the distant skyline. Radial gullies carry snow below the snowline.
function summit() {
  const xyz=[], rgb=[], triangles=[], n=160;
  const rock=new T.Color(0x597496), snow=new T.Color(0xfafcff), c=new T.Color();
  for(let j=0;j<=58;j++)for(let i=0;i<n;i++){
    const t=j/58, a=2*Math.PI*i/n;
    const r=24+482*t**1.3;
    const ridge=Math.sin(17*a+t*3)+.6*Math.sin(33*a-t*6)+.32*Math.sin(65*a+t*9);
    const h=306*(1-t)**1.37 + ridge*(3+9*Math.sin(t*Math.PI))+3*Math.sin(a*5);
    xyz.push(r*Math.sin(a),h-9,r*Math.cos(a));
    const white=T.MathUtils.smoothstep(h-22*ridge+8*Math.sin(44*a),131,181);
    c.copy(rock).lerp(snow,white).multiplyScalar(.84+.09*ridge+.08*Math.cos(a));
    rgb.push(c.r,c.g,c.b);
    const v=j*n+i,b=j*n+(i+1)%n;
    if(j)triangles.push(v-n,b-n,v,b-n,b,v);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  g.setIndex(triangles);
  const mountain=new T.Mesh(g,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide,fog:false}));
  mountain.position.set(112,0,-1460);
  mountain.name='Fuji · spring snow';
  return mountain;
}

// Share one draw call per moving vehicle, including window frames and roof equipment.
function carriage(gondola){
  const parts=[];
  function panel(x,y,z,w,h,d,hex){
    const geom=new T.BoxGeometry(w,h,d).translate(x,y,z);
    const c=new T.Color(hex),colors=[];
    for(let i=0;i<geom.attributes.position.count;i++)colors.push(c.r,c.g,c.b);
    geom.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    parts.push(geom);
  }
  const ink=0x22384b,cream=0xfff3da,red=gondola?0xd93641:0x258982;
  const l=gondola?2.45:15;
  panel(0,1.32,0,2.66,2.55,l,cream);
  panel(0,.47,0,2.69,.84,l+.025,red);
  panel(0,.1,0,2.3,.52,l-.25,ink);
  panel(0,2.69,0,2.78,.23,l+.1,ink);
  for(const s of [-1,1]){
    for(let j=0;j<(gondola?2:9);j++){
      panel(s*1.341,1.74,(j-(gondola?.5:4))*(gondola?1.1:1.61),.05,1.12,gondola?.98:1.42,ink);
    }
    panel(0,1.74,s*l*.5,2.31,1.17,.07,ink);
    panel(0,2.12,s*(l*.5+.05),.85,.21,.06,0xffc971);
    if(!gondola){
      panel(0,2.96,s*4,1.6,.35,3.4,0x788494);
      panel(0,-.31,s*4.7,2.3,.45,2.9,ink);
      for(const f of [-1,1])panel(f*.92,.61,s*(l*.5+.04),.29,.22,.05,0xfff6a2);
    }
  }
  if(gondola)panel(0,3.72,0,.14,2.02,.12,ink);
  const g=mergeGeometries(parts);
  for(const p of parts)p.dispose();
  return new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true,roughness:.48}));
}

export function buildFuji({run,root,put,box,pole,mat,glow,wood,alloy,point,geometries,maps,materials,clearChannel}){
  root.add(summit());
  const frames=run.frames;
  const ink=0x243445,cedar=0x714337;
  const shops=[['麺処　白峰','RAMEN', '#822832'],['花見町　さくら屋','LAKESIDE MARKET','#135561'],['雪あかり旅館','YUKIAKARI INN','#423452']];
  const signs=shops.map(([title,subtitle,paint])=>{
    const canvas=document.createElement('canvas');
    canvas.width=1024;canvas.height=256;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=paint;ctx.fillRect(0,0,1024,256);
    ctx.strokeStyle='#ebca84';ctx.lineWidth=5;ctx.strokeRect(14,14,996,228);
    ctx.fillStyle='#fff1d0';ctx.font='bold 106px sans-serif';ctx.textAlign='center';
    ctx.fillText(title,512,144);ctx.font='36px sans-serif';ctx.fillText(subtitle,512,211);
    const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;
    maps.add(tex);
    const material=new T.MeshBasicMaterial({map:tex});materials.add(material);
    return material;
  });
  const tile=new T.CylinderGeometry(.106,.134,7.77,6);
  tile.rotateZ(Math.PI/2);
  const lamp=new T.LatheGeometry([[.19,-.61],[.35,-.47],[.4,0],[.35,.47],[.19,.61]].map(([x,y])=>new T.Vector2(x,y)),12);
  const cloth=new T.PlaneGeometry(1.05,1.37,6,5);
  const pos=cloth.attributes.position;
  for(let k=0;k<pos.count;k++)pos.setZ(k,.085*Math.sin(pos.getX(k)*10)+.09*pos.getY(k)**2);
  cloth.computeVertexNormals();
  const shelf=new T.PlaneGeometry(1.75,1.44);
  const cv=document.createElement('canvas');cv.width=256;cv.height=192;
  const paint=cv.getContext('2d');
  paint.fillStyle='#2d3941';paint.fillRect(0,0,256,192);
  for(let row=0;row<3;row++){
    for(let j=0;j<12;j++){
      const x=j*21+4,y=row*59+22;
      paint.fillStyle=['#f1cf83','#cb6555','#97bcbe','#ebe7cd'][(j+row)%4];
      paint.fillRect(x,y,15,31);paint.fillRect(x+4,y-6,7,7);
      paint.fillStyle='#fff6da';paint.fillRect(x,y+9,15,9);
    }
    paint.fillStyle='#c6b999';paint.fillRect(0,row*59+54,256,5);
  }
  const goods=new T.CanvasTexture(cv);goods.colorSpace=T.SRGBColorSpace;maps.add(goods);
  const market=new T.MeshBasicMaterial({map:goods});materials.add(market);
  const face=new T.PlaneGeometry(8,2);geometries.add(face);
  // Quayside shops, deep tiled eaves, two storeys of timber-framed windows.
  const wires=[];
  for(let i=32;i<=194;i++){
    const snow=i>=108&&i<144;
    if(!(i<=62||i>=180||snow&&i%4===0))continue;
    for(const side of [-1,1]){
      if(snow&&side<0)continue;
      const base=point(i,side*34);
      if(!clearChannel(base[0],base[2],12))continue;
      const at=(d,h,z=0)=>point(i,side*(34+d),h,z);
      const yaw=frames[i].dir,h=6.7+(i%3)*1.15;
      const beam=(d,y,z,w,b,l,c,m=mat,roll=0)=>put(box,m,c,at(d,y,z),[w,b,l],yaw,roll);
      beam(0,-1,0,28,4,25,0x958a84,wood);
      beam(0,1+h/2,0,12,h,15,[0xffefce,0xe3b3a2,0xb8d1d7][i%3]);
      for(const f of [-1,1]){
        beam(f*3.36,2.25+h,0,7.6,.38,17,snow?0xfafcfe:ink,mat,-f*side*.33);
        beam(f*3.36,2+h,0,7.7,.23,17.1,cedar,mat,-f*side*.33);
      }
      for(const y of [2.85,h-.65]){
        beam(-6.05,y,0,.16,2.2,13.6,0x344758);
        for(let k=-6;k<=6;k+=2){
          beam(-6.17,y,k,.17,2.4,.14,cedar);
          beam(-6.15,y+.48,k,.12,.79,1.78,(k+i)%3?0xffd4a1:0x87b5c6,glow);
        }
      }
      beam(-6.85,4.32,0,2.5,.25,15.7,ink,mat,.18*side);
      for(const z of [-7,0,7])beam(-6.24,h/2+1,z,.3,h,.29,cedar);
      const style=snow?2:(i+(side>0?1:0))%3,front=yaw-side*Math.PI/2;
      put(face,signs[style],0xffffff,at(-7.2,5.49),.86,front);
      beam(0,h+3.53,0,.5,.44,17.65,ink);
      for(const end of [-1,1]){
        for(const x of [-5.9,-1.9,1.9,5.9])beam(x,h/2+1,end*7.59,.21,h,.21,cedar);
        for(const y of [1.55,4.43,h+.86])beam(0,y,end*7.63,12.3,.22,.24,cedar);
        for(const x of [-3.9,0,3.9]){
          beam(x,h-.63,end*7.6,2.94,1.95,.17,ink);
          beam(x,h-.63,end*7.71,2.66,1.73,.08,style===2?0xffdf9b:0x7592a0,glow);
          beam(x,h+.41,end*7.91,3.36,.16,.95,ink);
          for(const dx of [-.72,0,.72])beam(x+dx,h-.63,end*7.79,.08,1.93,.1,cedar);
          beam(x,2.89,end*7.6,3.5,2.22,.22,0x865447);
          for(let k=-3;k<=3;k++)beam(x+k*.47,2.89,end*7.78,.09,2.23,.09,cedar);
        }
        beam(3.32,4.71,end*7.89,5.4,.21,1.1,ink);
        put(face,signs[style],0xffffff,at(-2.42,3,end*7.88),.62,yaw+(end<0?Math.PI:0));
      }
      if(!snow)for(let z=-8;z<=8;z+=.56)for(const f of [-1,1])
        put(tile,mat,0x42526a,at(f*3.36,h+2.47,z),1,yaw,-f*side*.33);
      for(let j=-2;j<=2;j++)put(cloth,mat,[0xb43931,0x205564,0x463663][style],at(-8.04,3.57,j*1.09),1,front);
      for(const end of [-1,1]){
        put(lamp,glow,style===2?0xffdd9b:0xff744b,at(-7.94,3.35,end*5.7),1);
        for(const y of [2.71,4])beam(-7.94,y,end*5.7,.46,.16,.46,ink);
        for(let j=0;j<5;j++)beam(-6.42,2.44,end*(1.65+j*.28),.1,2.76,.075,cedar);
        if(style===1)for(const z of [4,6])put(shelf,market,0xffffff,at(-6.3,2.45,z*end),1,front);
      }
      if(style===2){
        beam(-6.93,h-1.79,0,1.85,.2,14,cedar);
        beam(-7.78,h-.64,0,.18,.16,14,cedar);
        for(let k=-13;k<=13;k++)beam(-7.78,h-1.2,k*.52,.12,1.12,.1,cedar);
      }
      beam(-8.5,2,5,.95,2,1.2,0xdb4149);
      beam(-9,2.4,5,.07,.78,1.02,0xaeecff,glow);
      put(pole,mat,0x59505a,at(-11,7),[.16,14,.16]);
      beam(-11,13,0,3,.14,.16,ink);
      if(i<62)for(const offset of [-1,1]){
        const line=new T.QuadraticBezierCurve3(new T.Vector3(...at(-11+offset,13)),
          new T.Vector3(...at(-11+offset,10,12)),new T.Vector3(...point(i+1,side*(23+offset),13)));
        const wire=new T.TubeGeometry(line,8,.041,3,false);
        wires.push(wire);
      }
    }
  }

  if(wires.length){
    root.add(new T.Mesh(mergeGeometries(wires),new T.MeshBasicMaterial({color:ink})));
    for(const wire of wires)wire.dispose();
  }
  // Railway crosses the canal. Both abutments sit beyond the racing corridor.
  const bridge=67,yaw=frames[bridge].dir;
  put(box,mat,ink,point(bridge,0,11),[168,1.5,5],yaw);
  for(const s of [-1,1]){
    put(box,wood,0xbdb7b0,point(bridge,s*19,5),[3,13,4],yaw);
    put(box,mat,0xa43832,point(bridge,0,12.4,s*2.4),[168,1.15,.23],yaw);
    put(box,alloy,ink,point(bridge,0,11.9,s*.9),[168,.2,.15],yaw);
  }
  const railcar=carriage(false);
  const train=[railcar,railcar.clone(),railcar.clone()];
  root.add(...train);
  // Snow ridge east of the course, with two pistes separated by wind-scoured banks.
  const slope=new T.PlaneGeometry(500,450,90,80);
  const v=slope.attributes.position;
  function hill(x,z){
    const d=Math.hypot((x-1350)/248,(z+540)/221);
    return -8+182*Math.max(0,1-d**1.5)**1.4
      + Math.min(1,Math.abs(z+540)/90)*Math.sin(x*.071+z*.05)*6;
  }
  for(let k=0;k<v.count;k++){
    const x=v.getX(k)+1350,z=v.getY(k)-540;
    v.setXYZ(k,x,hill(x,z),z);
  }
  slope.computeVertexNormals();
  root.add(new T.Mesh(slope,new T.MeshStandardMaterial({side:T.DoubleSide,color:0xe4f4ff})));
  for(let j=0;j<20;j++){
    const x=1130+j*10;
    for(const s of [-1,1]){
      const z=-540+15*Math.sin(j*.33)+s*19;
      const y=hill(x,z);
      put(pole,alloy,ink,[x,y+2,z],[.11,4,.11]);
      put(box,mat,s<0?0xf63b3b:0x1953ca,[x,y+3,z],[1.7,1.1,.09]);
    }
  }
  const cable=new T.CatmullRomCurve3(Array.from({length:7},(_,i)=>{
    const x=1118+i*39,z=-584;
    const y=hill(x,z)+21;
    put(pole,alloy,ink,[x,y-12,z],[.45,24,.45]);
    put(box,alloy,ink,[x,y,z],[1.2,1,5]);
    return new T.Vector3(x,y,z);
  }));
  root.add(new T.Mesh(new T.TubeGeometry(cable,72,.11,4,false),new T.MeshBasicMaterial({color:ink})));
  const car=carriage(true);
  const cabins=Array.from({length:7},()=>car.clone());
  root.add(...cabins);
  const shape=new T.Shape();
  shape.moveTo(0,-.16);shape.bezierCurveTo(-.22,.02,-.09,.25,0,.12);
  shape.bezierCurveTo(.09,.25,.22,.02,0,-.16);
  const petals=new T.InstancedMesh(new T.ShapeGeometry(shape,5),
    new T.MeshBasicMaterial({color:0xffb6d1,side:T.DoubleSide}),300);
  petals.frustumCulled=false;
  petals.instanceMatrix.setUsage(T.DynamicDrawUsage);
  root.add(petals);
  const dummy=new T.Object3D();
  return {update(t,i,p){
    const visible=Math.abs(i-bridge)<16;
    train.forEach((coach,k)=>{
      const d=58*Math.sin(t*.23)+(k-1)*15.4;
      coach.visible=visible;
      coach.position.set(...point(bridge,d,12.45));
      coach.rotation.y=yaw+Math.PI/2;
    });
    cabins.forEach((c,k)=>{
      c.visible=i>96&&i<153;
      if(c.visible){
        cable.getPointAt((k/7+t*.025)%1,c.position);
        c.position.y-=4.7;
        c.rotation.y=Math.PI*.5;
      }
    });
    const boat=run.player;
    petals.visible=!!boat&&(i<104||i>145);
    if(!petals.visible)return;
    const quality=run.track.opts?.raceQuality?.();
    petals.count=quality==='low'?80:quality==='medium'?164:300;
    const {x,y,z}=boat.pos;
    const wrap=(a,n)=>a-n*Math.floor(a/n);
    for(let k=0;k<petals.count;k++){
      const phase=k*1.63+t;
      const px=x+wrap(k*13.3+t*1.8-x,44)-22;
      const pz=z+wrap(k*23.57+Math.sin(phase)*1.8-z,54)-27;
      const dist=Math.hypot(px-x,pz-z);
      const wake=Math.max(0,1-dist/6)*Math.min(1,Math.abs(boat.speed)/30);
      const py=p.y+.22+wrap(phase*3.12-t*4.64,13);
      dummy.position.set(px+Math.cos(phase)*wake,py+2*wake,pz);
      dummy.rotation.set(phase,phase*.54,phase*.93);
      dummy.scale.setScalar(Math.min(1,Math.max(0,(22-dist)*.3))*(.47+.14*Math.cos(k)));
      dummy.updateMatrix();petals.setMatrixAt(k,dummy.matrix);
    }
    petals.instanceMatrix.needsUpdate=true;
  }};
}

