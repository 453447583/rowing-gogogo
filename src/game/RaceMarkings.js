import * as T from 'three';

// Pressure streaks, spray and split feather tips. Transparent edges break up the
// footprint against moving water. No additive pass or solid colour rectangle.
export function wakeMap(){
  const canvas=document.createElement('canvas');
  canvas.width=512;canvas.height=768;
  const c=canvas.getContext('2d');
  let seed=812;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const wash=c.createRadialGradient(256,364,12,256,364,252);
  wash.addColorStop(0,'#e1ffff80');wash.addColorStop(.7,'#eaffff46');wash.addColorStop(1,'#ffffff00');
  c.fillStyle=wash;c.fillRect(0,0,512,768);
  for(const s of [-1,1]){
    c.save();c.translate(256,0);c.scale(s,1);
    for(let i=0;i<460;i++){
      const d=random(),x=24+197*Math.pow(d,.45),y=92+random()*570;
      c.strokeStyle='rgba(255,255,255,'+(.12+random()*.62)+')';
      c.lineWidth=.6+random()*3;
      c.beginPath();c.moveTo(x,y);
      c.quadraticCurveTo(x-15,y-14,x-22-random()*15,y-23-random()*69);c.stroke();
      c.fillStyle='#ffffffad';
      c.beginPath();c.arc(x+random()*12,y+random()*27,random()*3,0,Math.PI*2);c.fill();
    }
    for(const y of [114,333,552]){
      c.fillStyle='#ffffffed';
      c.beginPath();c.moveTo(0,y);c.bezierCurveTo(48,y+65,95,y+86,175,y+94);
      c.quadraticCurveTo(135,y+118,68,y+101);c.lineTo(120,y+135);
      c.quadraticCurveTo(50,y+125,0,y+77);c.fill();
    }
    c.restore();
  }
  const map=new T.CanvasTexture(canvas);map.anisotropy=4;return map;
}

// Flaring brass feet, inset enamel and lens grille on each navigation lantern.
export function beaconProfile(){
  return new T.LatheGeometry([[.24,-.46],[.54,-.28],[.61,.12],[.57,.25],[.38,.29],
    [.3,.42],[.24,1.02],[.32,1.12],[.32,1.24],[.2,1.28],[.18,1.7],[.3,1.75],
    [.31,1.85],[.12,2],[0,2.1]].map(([x,y])=>new T.Vector2(x,y)),16);
}

export function plume(){
  const g=new T.PlaneGeometry(1,1,14,5),p=g.attributes.position;
  for(let i=0;i<p.count;i++){
    const u=p.getX(i)+.5,v=p.getY(i);
    p.setXYZ(i,u,v*(1-u*.68)-.28*u*u+.1*Math.sin(6*u),.13*Math.sin(u*8+v)*u);
  }
  g.computeVertexNormals();return g;
}

export function hazardStencil(color='#dc8464'){
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;
  const c=canvas.getContext('2d');
  const halo=c.createRadialGradient(128,128,34,128,128,126);
  halo.addColorStop(0,'rgba(236,205,164,.02)');
  halo.addColorStop(.65,'rgba(236,205,164,.08)');
  halo.addColorStop(1,'rgba(236,205,164,0)');
  c.fillStyle=halo;c.fillRect(0,0,256,256);
  c.save();c.translate(128,128);c.rotate(-.13);
  c.setLineDash([31,15,11,18]);c.lineCap='round';c.lineWidth=3;
  c.strokeStyle=color;c.globalAlpha=.38;
  c.beginPath();c.ellipse(0,0,101,77,0,0,Math.PI*2);c.stroke();
  c.setLineDash([]);c.globalAlpha=.32;
  for(let i=0;i<9;i++){
    const a=i*2.399,r=71+(i%3)*10;
    const x=Math.cos(a)*r,y=Math.sin(a)*r;
    c.beginPath();c.ellipse(x,y,3+(i%2),7, a,0,Math.PI*2);c.stroke();
  }
  c.restore();
  const t=new T.CanvasTexture(canvas);t.colorSpace=T.SRGBColorSpace;return t;
}
