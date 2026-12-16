import { envelope, sweepRock, sweep, deflect } from './VoyageContact.js';
import { N, underwaterSections } from '../data/voyages.js';
import { buildWorld } from './VoyageWorld.js';

const swing=new Set(['ship','cart','raft','sail','ball','duck','crab','beast','log','bar','jelly','roller']);
const pulse=new Set(['gate','hammer','fall','jet','wheel','beam','gap']);
export function obstacle(h,time){
 const phase=(time/(h.period)+h.i*.317)%1;
 const a=phase*Math.PI*2;
 const active=pulse.has(h.type)&&phase<.43;
 const side=swing.has(h.type)?6.6*Math.sin(a):h.side;
 const lift=active?(h.type==='jet'?-10:10*Math.sin(phase/.43*Math.PI)):0;
 if(h.surface){
   const y=lift+.14*Math.sin(time*3+h.i), box=h.surface.bounds;
   return {side,lift:y,open:box.max.y+y<=0||box.min.y+y>.65,phase,a};
 }
 const open=h.type==='jet'?active:lift> (h.type==='fall'?2.4:2);
 return {side,lift,open,phase,a};
}
export function stations(map){
 const list=[],kinds=map.voyage.hazards;
 let count=0;
 for(let i=5;i<N-3;){
   const [label,type]=kinds[count%kinds.length];
   list.push({i,label,type,side:count%2?-4:4,period:4.5+(count%5)*.43,
     radius:['gate','beam','bar','log','ship','current','roller'].includes(type)?5.1:3.55});
   count++;
   i+=map.id==='ocean'||map.id==='magma'?(i>160?3:i>70?4:6):map.id==='palace'||map.id==='tide'?(i>115?5:8):7;
 }
 return list;
}
export class Voyage{
 constructor(track,water){
   this.track=track;
   const {map,gates,gateY}=track;
   this.id=map.id;this.info=map.voyage;
   this.sections=underwaterSections[this.id]||[];
   this.frames=gates.map(([x,z],i)=>{
     const [a,b]=gates[(i+N-1)%N],[c,d]=gates[(i+1)%N];
     const dir=Math.atan2(c-a,d-b);
     let height=gateY[i];
     for(const [from,to,depth] of this.sections){
       const fade=5;
       const blend=Math.min(1,Math.max(0,(i-from+fade)/fade),Math.max(0,(to-i+fade)/fade));
       height=height*(1-blend)+depth*blend;
     }
     return {x,z,y:height,dir,dx:Math.sin(dir),dz:Math.cos(dir)};
   });
   this.hazards=stations(map);
   for(const h of this.hazards)h.bounds=envelope(h);
   this.rings=Array.from({length:18},(_,k)=>{
     let i=k*12+3;
     while(this.hazards.some(h=>h.i===i))i++;
     return {i,side:((k%3)-1)*5,kind:['boost','jump','gem','cool','gem','boost'][k%6]};
   });
   this.world=buildWorld(this,water);
   this.time=0;this.lap=1;
   this.status=null;
 }
 point(i,side,h=0,along=0){
   const p=this.frames[i];
   return [p.x+p.dz*side+p.dx*along,p.y+h,p.z-p.dx*side+p.dz*along];
 }
 focus(boat,pm,phase,input,dt){
   this.status=null;
   if(!boat||!pm)return;
   this.player=boat;this.lap=pm.lap;this.index=pm.gate%N;
   const keys=input?.keys;
   const control=Number(!!keys?.has('q'))-Number(!!keys?.has('e'));
   const diving=this.sections.some(([a,b])=>this.index>=a&&this.index<=b);
   const target=diving?control*7:0;
   boat.depthOffset=(boat.depthOffset||0)+(target-(boat.depthOffset||0))*Math.min(1,dt*4);
   if(phase!=='racing'||pm.finished)return;

   const event=this.info.events[Math.floor(this.index/N*3)];
   const sector=this.info.names[Math.floor(this.index/36)];
   const hazard=this.hazards.find(h=>h.i>=this.index&&h.i<=this.index+3);
   let alert='', action='', tone='';
   if(hazard){
     const state=obstacle(hazard,this.time);
     alert=hazard.label;
       action=state.open?'窗口开放':state.side<0?'靠左避让':'靠右避让';
     tone=state.open?'open':'warning';
   }
   if(boat.feedbackUntil>this.time){
     alert=boat.feedback;
     action='';
     tone='feedback';
   }
   const controls=diving?'Q 上浮 · E 下潜':'';
   let condition='';
   if(this.id==='magma')condition='热量 '+Math.round(boat.heat||0)+'%';
   if(this.id==='tide')condition=(Math.sin(this.time*Math.PI/10)>0?'顺潮':'逆潮')+' '+Math.ceil(10-this.time%10)+'s';
   this.status={map:this.id,event,sector,alert,action,tone,controls,condition,gems:boat.gems||0};
 }
 depthAt(pos,hint){
   const probe=this.track.lateralAt(pos,hint),at=probe.i,index=((at%N)+N)%N;
   const next=(index+1)%N;
   const a=this.frames[index],b=this.frames[next],dx=b.x-a.x,dz=b.z-a.z;
   const t=Math.max(0,Math.min(1,((pos.x-a.x)*dx+(pos.z-a.z)*dz)/(dx*dx+dz*dz||1)));
   let y=this.frames[index].y+(this.frames[next].y-this.frames[index].y)*t;
   return y;
 }
 depth(b){return this.depthAt(b.pos,b.gateHint)+(b.depthOffset||0)}
 underwater(cameraY){return Math.max(0,...this.sections.map(([a,b,depth])=>{
   const idx=this.index??0;
   const close=this.frames[idx]?.y<0;
   if(!close)return 0;
   return Math.max(0,Math.min(1,(0.8-cameraY)/2));
 }))}
 surface(b){
   const i=b.gateHint||0;
   if(this.id==='tide'&&((i>31&&i<69)||(i>93&&i<140))){
     b.surfaceGrip=.66;b.surfaceSlip=1.35;b.surfaceDriftGain=1.55;
     if(!b.diveTargetY)b.iceRideY=.55;
   }
 }
 update(time){
   this.previousTime=Math.abs(time-this.time)<.35?this.time:time;
   this.time=time;
   this.world.update(time,this.index??0,this.lap);
 }
 avoid(i,b){
   const h=this.hazards.find(o=>o.i>=i&&o.i<=i+2);
   if(!h)return [0,0];
   const f=this.frames[h.i];
   const t=Math.hypot(b.pos.x-f.x,b.pos.z-f.z)/Math.max(16,b.speed);
   const {side,open}=obstacle(h,this.time+t);
   const v=open?0:(side<0?6.4:-6.4);
   return [v*f.dz,-v*f.dx];
 }
 apply(b,dt){
   if(b.fallTimer>0||b.hidden)return;
   const i=b.gateHint||0,t=this.time;
   const feedback=text=>{b.feedback=text;b.feedbackUntil=t+1.1};
   const boost=d=>{b.boostTimer=Math.max(b.boostTimer||0,d)};
   const jump=v=>{
     if(b.airborne||b.pos.y< -1)return;
     b.waveJump=true;b.airborne=true;b.airTime=0;b.vy=v;
     b.surfaceSplashed=false;b.underwaterLandingY=null;
   };
   b.voyagePower=1;
   if(this.id==='magma'){
     const hot=i>58&&i<199&&i%38>7;
     b.heat=Math.max(0,(b.heat||0)+dt*(hot?5.7:-7));
     if(b.heat>=100){b.heat=32;b.overheat=t+2;feedback('过热 · 进入水帘')}
     b.voyagePower=b.overheat>t?.6:b.heat>=90?1.18:b.heat>=70?1.12:b.heat>=40?1.05:1;
   }
   if(this.id==='tide'&&b.iceRideY==null&&i>10&&b.wardUntil<t)
     b.voyagePower+=.19*Math.sin(t*Math.PI/10);
   if(b.wardUntil==null)b.wardUntil=0;
   if(b.voyageLap>=3&&i>175&&b.speed>25)b.voyagePower*=1.09;
   const near=o=>Math.abs(o.i-i)<4;
   const range=(o,side)=>{
     const f=this.frames[o.i],x=b.pos.x-f.x,z=b.pos.z-f.z;
     return [Math.abs(x*f.dx+z*f.dz),Math.abs(x*f.dz-z*f.dx-side),Math.abs(b.pos.y-f.y)];
   };
   for(const r of this.rings){
     if(!near(r)||b.lastRing===r.i)continue;
     const anchor={side:r.side,lift:0};
     if(!sweep(b,this.frames[r.i],{w:3.85,depth:4,bottom:-3,top:4},anchor,anchor,0))continue;
     b.lastRing=r.i;
     if(r.kind==='jump'){jump(7.8);boost(1.5);feedback('跃浪')}
     if(r.kind==='cool'){b.heat=0;b.wardUntil=t+6;boost(1.4);feedback('清凉护盾')}
     if(r.kind==='boost'){boost(2.5);feedback('疾流加速')}
     if(r.kind==='gem'){
       b.gems=((b.gems||0)+1)%3;
       if(!b.gems){boost(5);b.wardUntil=t+5;feedback('三晶共鸣 · 超级加速')}
     }
   }
   for(const h of this.hazards){
     if(!near(h))continue;
     const now=obstacle(h,t),old=obstacle(h,this.previousTime??t);
     const {side,open}=now,f=this.frames[h.i];
     const [d,w,dy]=range(h,side);
     if(h.type==='jet'&&open&&d<4&&dy<5&&w<h.radius+1.2){
       if(b.lastVoyageHit!==h.i){b.lastVoyageHit=h.i;b.lastVoyageTime=t;jump(8);feedback('借力腾空')}
       continue;
     }
     const hit=h.surface?sweepRock(b,f,h.surface,old,now):sweep(b,f,h.bounds,old,now);
     if(!hit||(!h.bounds.solid&&open)){
       if(d<1.6&&dy<2&&w<h.radius+1.6&&b.lastVoyageHit!==h.i&&b.lastDodge!==h.i
           &&(open||w>h.bounds.w+1.15)){
         b.lastDodge=h.i;boost(1.25);feedback('完美闪避');
       }
       continue;
     }
     if(h.bounds.solid)deflect(b,hit,f,side);
     if(b.lastVoyageHit===h.i&&t-b.lastVoyageTime<1.2)continue;
     b.lastVoyageHit=h.i;b.lastVoyageTime=t;
     if(h.type==='jet'){jump(8);feedback('借力腾空');continue}
     if(h.type==='gap'&&b.speed>=22){jump(6.3);feedback('飞跃裂隙');continue}
     if(b.wardUntil>t)continue;
     b.cancelDriftForCollision?.();
     const cost=(b.voyageLap||1)>1?.57:.68;
     b.vel.multiplyScalar(cost);b.speed*=cost;
     if(h.type==='wind'||h.type==='vortex'||h.type==='wheel'){
       const push=side<0?7:-7;
       b.vel.x+=f.dz*push;b.vel.y-=f.dx*push;
     }
     if(this.id==='magma')b.heat=Math.min(100,b.heat+10);
     b.boostTimer=0;feedback(h.label+' · 受阻');
   }
 }
 dispose(){this.world.dispose()}
}
