import { wakeMap } from './RaceMarkings.js';
import * as T from 'three';
import { currents, floats } from '../data/mirrorRiver.js';

const tau=Math.PI*2;
export function buildMirrorRiver(track, water){
  const {gates,gateY:y,group}=track, n=gates.length;
  const pines=[], textures=[], moving=[], batches=new Map(), dummy=new T.Object3D();
  let seed=837;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const frame=gates.map(([x,z],i)=>{
    const a=gates[(i+n-1)%n], b=gates[(i+1)%n];
    const dir=Math.atan2(b[0]-a[0],b[1]-a[1]);
    return {x,z,dir,dx:Math.cos(dir),dz:-Math.sin(dir)};
  });
  function point(i,side,h=0,along=0){
    const {x,z,dx,dz}=frame[i];
    return [x+side*dx-along*dz,y[i]+h,z+side*dz+along*dx];
  }
  function texture(url,normal=false){
    const m=new T.TextureLoader().load('/textures/'+url);
    m.wrapS=m.wrapT=T.RepeatWrapping;
    if(!normal)m.colorSpace=T.SRGBColorSpace;
    m.anisotropy=4;
    textures.push(m);
    return m;
  }
  const rockMap=texture('rock/rock_face_diff_1k.jpg'), normalMap=texture('rock/rock_face_nor_gl_1k.jpg',true);
  const stone=new T.MeshStandardMaterial({map:rockMap,normalMap,color:0xe6fff5,roughness:.78,emissive:0x21363c,emissiveMap:rockMap});
  group.add(new T.HemisphereLight(0xfff9da,0x83bbbb,.86));
  const moss=new T.MeshStandardMaterial({map:texture('forest/leafy_grass_diff_1k.jpg'),color:0xa7c582,side:T.DoubleSide});
  const jade=new T.MeshStandardMaterial({map:texture('realms/marble.jpg'),color:0x588781,roughness:.44,side:T.DoubleSide});
  const gold=new T.MeshStandardMaterial({color:0xffbf57,metalness:.46,roughness:.31,emissive:0x542509});
  const glow=new T.MeshBasicMaterial({color:0x68ffef});
  const amber=new T.MeshBasicMaterial({color:0xffe690});
  const cube=new T.BoxGeometry(), gem=new T.OctahedronGeometry(), column=new T.CylinderGeometry(.81,1,1,12);
  const boulder=new T.IcosahedronGeometry(1,2);
  const bp=boulder.attributes.position;
  for(let i=0;i<bp.count;i++){
    const x=bp.getX(i),a=bp.getY(i),z=bp.getZ(i),r=1+.14*Math.cos(7*x+3*z)*Math.sin(5*a+x);
    bp.setXYZ(i,x*r,Math.tanh(a*1.65),z*r);
  }
  boulder.computeVertexNormals();
  const ring=new T.TorusGeometry(1,.033,8,96),thread=new T.TorusGeometry(1,.008,6,96);
  function put(geo,mat,pos,s,ry=0,rz=0,rx=0,tint=0xffffff){
    const key=geo.id+'/'+mat.id;
    if(!batches.has(key)) batches.set(key,{geo,mat,list:[]});
    dummy.position.set(...pos);
    dummy.rotation.set(rx,ry,rz,'YXZ');
    if(Array.isArray(s))dummy.scale.set(...s);else dummy.scale.setScalar(s);
    dummy.updateMatrix();
    batches.get(key).list.push([dummy.matrix.clone(),tint]);
  }
  function mesh(geo,mat,name){
    const m=new T.Mesh(geo,mat);
    m.name=name;
    group.add(m);
    return m;
  }
  // Continuous cross-sections. Use substeps to match the ocean shader's wave displacement.
  function strip(first,last,cols,mat,name,steps=1){
    const pos=[],uv=[],ids=[];
    let dist=0;
    for(let k=0;k<=(last-first)*steps;k++){
      const u=first+k/steps,i=Math.floor(u)%n,j=(i+1)%n,t=u%1;
      if(k)dist+=Math.hypot(frame[i].x-frame[(i+n-1)%n].x,frame[i].z-frame[(i+n-1)%n].z)/steps;
      cols.forEach(([side,h],c)=>{
        const offset=k=>side*((track.map?.widths?.[k]??11)/11);
        const a=point(i,offset(i),h),b=point(j,offset(j),h);
        const idx=pos.length/3;
        pos.push(...a.map((v,l)=>v+(b[l]-v)*t));
        uv.push((side+h)/8,dist/8);
        if(k&&c){
          const p=idx-cols.length;
          ids.push(p-1,idx-1,p,p,idx-1,idx);
        }
      });
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.setIndex(ids);g.computeVertexNormals();
    return mesh(g,mat,name);
  }
  const channel=strip(24,104,Array.from({length:19},(_,i)=>[(i-9)*1.38,.035]),water||jade,'mirror_water',12);
  channel.userData.sharedAsset=!!water;
  const lightRail=new T.MeshBasicMaterial({color:0x52ffe3,side:T.DoubleSide});
  for(const s of [-1,1]){
    strip(24,104,[[11.4*s,-2],[11.4*s,1.24],[13*s,1.24],[13*s,-3],[0,-4]],jade,'jade_aqueduct');
    strip(24,104,[[11.37*s,.79],[11.37*s,1.01]],lightRail,'guiding_inlay');
    for(const [a,b] of [[0,25],[103,n]])
      strip(a,b,[[10.95*s,-1],[13*s,.85],[19*s,2],[31*s,5],[39*s,-3]],moss,'river_bank');
  }
  function pine([x,h,z],height){
    pines.push({x,y:h,z,h:height,rotY:rand()*tau,variant:pines.length%3});
  }
  function altar(i,side,h,scale){
    const pos=(a,b,c)=>point(i,side+a*scale,h+b*scale,c*scale);
    const dir=frame[i].dir;
    for(let j=0;j<4;j++) put(column,j===2?gold:jade,pos(0,j,0),[(10-j)*scale,scale,(10-j)*scale]);
    for(let j=0;j<8;j++){
      const a=Math.sin(j*tau/8)*6,c=Math.cos(j*tau/8)*6;
      put(column,jade,pos(a,8,c),[scale,10*scale,scale]);
      for(const b of [4,12.5])put(column,gold,pos(a,b,c),[1.4*scale,.8*scale,1.4*scale]);
      put(gem,glow,pos(a,15,c),[scale,2*scale,scale]);
    }
    put(ring,gold,pos(0,15,0),9*scale,dir,0,Math.PI/2);
    put(gem,amber,pos(0,15,0),[2*scale,6*scale,2*scale],dir);
  }
  for(let i=0;i<n;i++){
    const dir=frame[i].dir;
    const high=i>=26&&i<=102, gorge=i>=110&&i<=138;
    for(const s of [-1,1]){
      if(!high){
        for(let j=0;j<5;j++){
          const d=2+rand()*4;
          put(boulder,stone,point(i,s*(11.8+d),-.7,rand()*18-9),[d,d*(.35+rand()*.7),d],rand()*tau);
        }
        const h=gorge?25+rand()*34:7+rand()*13;
        put(boulder,stone,point(i,s*31,0),[13,h,15],dir);
        put(boulder,moss,point(i,s*31,h*.76),[10,h*.23,12],dir);
        for(let k=0;k<3;k++)pine(point(i,s*(28+rand()*5),h*.83,rand()*14-7),11+rand()*23);
        pine(point(i,s*(17+rand()*4),.9,rand()*16-8),10+rand()*15);
      } else {
        put(column,jade,point(i,s*12.2,1.15),[1,3,1]);
        put(column,gold,point(i,s*12.2,2.55),[1.07,.45,1.07]);
        put(gem,glow,point(i,s*12.2,3.8),[.48,1.15,.48]);
      }
      if(i%3===0&&!high){
        put(column,jade,point(i,s*12.6,1),[.55,4,.55]);
        put(gem,amber,point(i,s*12.6,3.6),[.48,1,.48]);
      }
    }
    if(high&&i%4===0){
      put(column,jade,point(i,0,-y[i]/2-3),[5,y[i]+3,5]);
      put(column,gold,point(i,0,-5),[7,2,7]);
    }
  }

  // Sky islands with suspended shrines. Keep their footprints outside every bend.
  const veil=new T.ShaderMaterial({
    uniforms:{clock:{value:0}},side:T.DoubleSide,transparent:true,depthWrite:false,
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float clock;varying vec2 v;
    float hash(float x){return fract(sin(x)*13758.17);}
    void main(){
      float x=v.x+.008*sin(v.y*21.+clock*3.);
      float streak=hash(floor(x*89.));
      float f=.5+.5*sin(46.*v.y+clock*7.+streak*5.);
      float a=smoothstep(0.,.21,min(v.x,1.-v.x))*(.25+.44*streak+.21*f);
      gl_FragColor=vec4(mix(vec3(.14,.61,.74),vec3(.9,1.,1.),streak*f),a);
      #include <colorspace_fragment>
    }`
  });
  const curtain=new T.PlaneGeometry();
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const ctx=canvas.getContext('2d');
  for(let k=0;k<22;k++){
    const a=k*2.4, d=55+(k%7)*21;
    const x=256+Math.cos(a)*d,z=256+Math.sin(a)*d;
    ctx.strokeStyle='#514529';
    ctx.lineWidth=4;
    ctx.beginPath();ctx.moveTo(256,256);ctx.lineTo(x,z);ctx.stroke();
    for(let j=0;j<70;j++){
      const t=j*2.4, r=60*Math.sqrt(j/70);
      ctx.fillStyle=['#355d32','#638632','#81ad43','#adc958'][(k+j)%4];
      ctx.beginPath();ctx.ellipse(x+r*Math.cos(t),z+r*Math.sin(t),16,6,t,0,tau);ctx.fill();
    }
  }
  const leaves=new T.CanvasTexture(canvas);
  leaves.colorSpace=T.SRGBColorSpace;
  textures.push(leaves);
  const foliage=new T.MeshStandardMaterial({map:leaves,side:T.DoubleSide,
    alphaTest:.39,roughness:.94,emissive:0x102106});
  const bark=new T.MeshStandardMaterial({map:texture('forest/bark_brown_02_diff_1k.jpg')});
  const rapids=new T.MeshBasicMaterial({map:texture('realms/ice.jpg'),transparent:true,
    opacity:.48,depthWrite:false,blending:T.AdditiveBlending,side:T.DoubleSide});
  for(const s of [-1,1]){
    strip(82,101,[[s*7,.24],[s*11.36,.28]],rapids,'cascade_froth',8);
    for(let i=0;i<n;i++){
      if(i>=25&&i<=103)continue;
      for(let j=0;j<8;j++){
        const size=1.8+rand()*3;
        put(curtain,foliage,point(i,s*(13.5+rand()*2.5),1.4,rand()*16-8),[size,size,1],rand()*tau,rand()-.5);
      }
      if(i%2===0){
        const h=7+rand()*7;
        put(column,bark,point(i,s*18,h*.5),[.8,h,.8]);
        for(let j=0;j<15;j++){
          const size=5+rand()*6;
          put(curtain,foliage,point(i,s*(17+rand()*5),h+rand()*5-2,rand()*10-5),[size,size,1],rand()*tau,rand()*tau,rand()*2);
        }
      }
    }
  }
  for(const i of [111,116,125,133]){
    put(curtain,veil,point(i,(i%2?1:-1)*14,14),[14,31,1],frame[i].dir+Math.PI/2);
  }
  for(let i=28;i<=100;i+=3){
    const s=i%2?-1:1,side=s*(59+rand()*52),h=rand()*60-25,w=16+rand()*14;
    const [x,top,z]=point(i,side,h);
    if(top<18||gates.some(([a,b])=>Math.hypot(a-x,b-z)<w+21))continue;
    put(boulder,stone,[x,top-w,z],[w,w,w],rand()*tau);
    put(boulder,moss,[x,top-3,z],[w*.79,4,w*.79]);
    altar(i,side,h,1.3);
    for(let k=0;k<8;k++)pine(point(i,side+Math.cos(k)*w*.57,h-2,Math.sin(k)*w*.57),14+rand()*12);
    put(curtain,veil,point(i,side-s*w*.88,h-top/2-5),[w*.65,top-9,1],frame[i].dir+Math.PI/2);
  }
  for(const i of [2,24,40,55,69,81,88,94,106,119,136,154,172,190]){
    const dir=frame[i].dir, center=point(i,0,4);
    put(ring,gold,center,15,dir);
    put(thread,glow,center,14,dir);
    put(thread,amber,center,16.7,dir);
    for(let k=-10;k<=10;k++){
      const a=k*tau/32;
      put(gem,k%4?gold:glow,point(i,16*Math.sin(a),4+16*Math.cos(a)),k%4?[.38,1.35,.45]:[1.2,3,1.25],dir,-a);
    }
    for(const s of [-1,1]){
      put(column,jade,point(i,s*15,4),[2,13,2]);
      put(column,gold,point(i,s*15,10),[2.4,1,2.4]);
    }
  }
  // Twin polished discs embedded in the canyon walls.
  for(const s of [-1,1]){
    for(const i of [3,150,154,158,162,188])altar(i,35*s,10,1.65);
    for(let i=148;i<=165;i+=2){
      const pos=point(i,s*15,11);
      put(column,jade,pos,[1.75,24,1.75]);
      put(column,gold,point(i,s*15,23),[2.5,1,2.5]);
      put(gem,amber,point(i,s*15,27),[1.1,4,1.1]);
    }
  }
  const mirror=new T.MeshPhongMaterial({color:0x238791,specular:0xbfffff,shininess:65,side:T.DoubleSide,
    map:texture('realms/ice.jpg'),emissive:0x0e535d});
  const disc=new T.CircleGeometry(1,64);
  for(const i of [113,121,129,135])for(const s of [-1,1]){
    const angle=frame[i].dir+Math.PI/2+s*.24,center=point(i,s*15,12);
    put(disc,mirror,center,11,angle);
    put(ring,gold,center,11,angle);
    put(thread,glow,center,11.8,angle);
  }
  const peak=new T.CylinderGeometry(.05,1,1,23,15);
  const v=peak.attributes.position;
  for(let j=0;j<v.count;j++){
    const a=v.getX(j),b=v.getY(j),c=v.getZ(j);
    const r=1+.19*Math.sin(11*a+7*c+b*4)+.12*Math.sin(c*34-a*18+b*9);
    v.setXYZ(j,a*r+.21*b,b+.09*Math.sin(a*16+c*27),c*r);
  }
  peak.computeVertexNormals();
  for(let k=0;k<105;k++){
    const a=k*tau/105,r=860+rand()*330,h=85+rand()*310;
    put(peak,stone,[345+Math.sin(a)*r,h*.5-25,-208+Math.cos(a)*r],[173,h,159],a);
  }
  const foam=wakeMap();textures.push(foam);
  const trail=new T.MeshBasicMaterial({map:foam,color:0xbbffed,transparent:true,opacity:.88,depthWrite:false,side:T.DoubleSide});
  const wake=new T.PlaneGeometry(6.4,10);
  for(const [i,side] of currents){
    const [x,,z]=point(i,side),{dir}=frame[i];
    track.pads.push({x,z,dir,halfW:3.2,halfL:5});
    const slope=Math.atan2(y[i+1]-y[i-1],Math.hypot(frame[i+1].x-frame[i-1].x,frame[i+1].z-frame[i-1].z));
    put(wake,trail,point(i,side,.48),1,dir,0,Math.PI/2-slope);
  }
  const tubeGeo=new T.TorusGeometry(1.62,.52,12,48);
  const rubber=new T.MeshStandardMaterial({color:0xff5120,roughness:.34});
  const stripe=new T.TorusGeometry(1.62,.54,10,5,.48);
  for(const i of floats){
    const tube=mesh(tubeGeo,rubber,'river_float');
    for(let j=0;j<4;j++){
      const band=new T.Mesh(stripe,amber);
      band.rotation.z=j*tau/4;tube.add(band);
    }
    const coll={x:0,y:y[i],z:0,kind:'tube',r:2.1};
    track.bakedObstacles.push(coll);
    moving.push({tube,i,coll});
  }
  for(const {geo,mat,list} of batches.values()){
    const m=new T.InstancedMesh(geo,mat,list.length);
    list.forEach(([matrix,tint],k)=>{
      m.setMatrixAt(k,matrix);
      if(tint!==0xffffff)m.setColorAt(k,new T.Color(tint));
    });
    m.receiveShadow=true;
    group.add(m);
  }
  function update(t){
    veil.uniforms.clock.value=t;
    rapids.map.offset.y=-t*1.7;
    for(const {tube,i,coll} of moving){
      const [x,h,z]=point(i,6.5*Math.sin(t*.83+i),.44+.15*Math.sin(t*3+i));
      tube.position.set(x,h,z);
      tube.rotation.set(Math.PI/2+.14*Math.cos(t*2+i),0,t*.6);
      coll.px=coll.ready?coll.x:x;coll.pz=coll.ready?coll.z:z;
      coll.x=x;coll.z=z;coll.y=h;coll.ready=true;
    }
  }
  update(0);
  return {pines,update,dispose(){
    if(water)channel.geometry.dispose();
    textures.forEach(m=>m.dispose());
    group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
    track.fallSplash?.geometry.dispose();
    track.fallSplash?.material.dispose();
  }};
}
