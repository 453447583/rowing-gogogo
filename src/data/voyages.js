// Closed splines in the XZ plane. Resample by distance so each sector has a predictable duration.
const plans = {
 canyon: [
 '竹海古渡 水帘洞 云栈仙渠 机枢水坝 万丈飞瀑 玉峡回澜','竹海初鸣 机关开闸 洪峰逃生',
 '落石:fall 滚木:log 倒木:bar 水轮:wheel 闸门:gate 旋涡:vortex 吊桥:bar 礁石:reef 灵鳄:beast 木筏:raft',
 [0x265d54,0x164131,0xda4431,0xffcf66,0x28ab97],
 [[0,0],[8,-9],[-4,-18],[1,-29],[12,-31],[15,-28],[10,-25],[5,-21],[15,-20],[18,-37],[6,-42],[15,-54],[28,-50],[31,-35],[44,-39],[50,-27],[38,-23],[46,-13],[33,-5],[29,-15],[17,-12],[22,1],[11,7]],
 [[0,0],[70,0],[94,64],[122,100],[138,100],[149,4],[154,0]]
 ],
 lake:[
 '富士樱雪 花见小町 樱川运河 白峰雪场 鸟居长堤 夏祭花湾','湖畔初晴 樱吹雪 落日花火',
 '游轮:ship 摩托艇:raft 尾浪:jet 吊桥:gate 水球:ball 风车:wheel 喷泉:jet 货箱:hammer 帆船:sail 香蕉船:log 橡皮鸭:duck 滚筒:roller',
 [0x948579,0xee6589,0xce2e22,0xffde87,0x2195c2],
 [[0,0],[1,-14],[-4,-21],[-10,-24],[-9,-31],[-2,-41],[19,-46],[26,-36],[16,-27],[25,-20],[39,-27],[38,-44],[54,-45],[62,-32],[55,-20],[65,-7],[54,5],[41,0],[32,10],[19,8],[14,-5],[6,5]],
 [[0,0],[106,0],[122,40],[134,46],[145,0]]
 ],
 ocean:[
 '赤砂峡 采矿井 碎岩车间 腾空栈桥 风暴断层 塌方出口','矿场运转 机械暴走 峡谷崩塌',
 '粉碎机:hammer 齿轮:wheel 矿车:cart 吊钩:bar 液压锤:hammer 巨石:fall 塌方:reef 风扇:wind 水管:jet 钢墙:gate 扫描带:beam 断渠:gap 输送带:current 交叉艇:raft',
 [0xb15e33,0x394856,0xf88b18,0xffde65,0x2d838b],
 [[0,0],[0,-22],[4,-26],[8,-23],[8,-9],[12,-6],[16,-9],[16,-23],[20,-26],[24,-22],[24,-7],[30,-5],[32,-13],[23,-32],[4,-35],[-7,-44],[0,-57],[12,-49],[24,-57],[36,-50],[30,-38],[45,-34],[49,-51],[62,-44],[60,-28],[40,-24],[37,-15],[54,-10],[59,3],[46,6],[33,-3],[25,7],[13,3],[5,8]],
 [[0,0],[40,0],[58,26],[82,0],[92,0],[116,65],[142,89],[156,24],[168,0],[181,0],[198,56],[207,0]]
 ],
 palace:[
 '月湾 珊瑚海 亚特兰蒂斯 鲸落深渊 水晶龙宫 龙门','龙宫沉眠 龙王苏醒 龙神赐福',
 '水母:jelly 触手:bar 石门:wheel 贝壳:gate 泉眼:jet 珊瑚:reef 鲸群:beast 海涡:vortex 沉船:ship 断柱:fall 巨蟹:crab 柱阵:hammer 龙尾:log 暗流:wind 灯笼鱼:beast',
 [0x245184,0x26d6bc,0xc22e4b,0xffdb7b,0x1374ae],
 [[0,0],[-6,-12],[-1,-16],[8,-17],[10,-22],[1,-25],[-9,-33],[2,-47],[14,-43],[24,-54],[40,-44],[32,-34],[18,-32],[23,-22],[46,-28],[56,-16],[50,-2],[37,-8],[28,1],[20,-12],[12,-3],[11,9]],
 [[0,0],[14,0],[26,-18],[55,-18],[66,0],[76,0],[92,-32],[125,-45],[159,-24],[188,-24],[202,0]]
 ],
 tide:[
 '晨霜峡湾 冰封都市 蓝冰洞 雪山滑道 极地研究站 极光冰宫','极地清晨 极寒风暴 雪崩逃生',
 '浮冰:ball 冰山:reef 冰锥:fall 冰崩:hammer 逆潮:current 风雪:wind 雪球:ball 裂缝:gap 破冰船:ship 雪地车:cart 机械门:gate 冰泉:jet 企鹅:duck 巨鲸:beast 冰旋风:vortex 极寒:beam',
 [0x80acd2,0xefffff,0x315997,0x61ffea,0x398cac],
 [[0,0],[6,-10],[-7,-17],[-5,-33],[9,-37],[8,-49],[16,-53],[22,-46],[29,-54],[35,-54],[41,-42],[24,-35],[26,-23],[41,-21],[50,-33],[61,-29],[55,-11],[36,-8],[43,5],[32,13],[21,3],[21,-14],[11,-6],[10,7]],
 [[0,0],[94,0],[113,84],[119,85],[139,0],[164,0],[174,-18],[189,-18],[198,0]]
 ],
 magma:[
 '黑沙群岛 海底火山 熔瀑峡 地心火口 黑曜神殿 火龙巢穴','星夜火山 地心暴动 黎明逃生',
 '陨石:fall 岩泉:jet 滚石:ball 熔瀑:gate 气泡:vortex 火柱:wheel 喷火:beam 裂缝:gap 尖刺:reef 灰暴:wind 滚筒:roller 火涡:vortex 石像:bar 巨人:hammer 龙焰:beam 岩岛:fall 蒸汽:jet 熔潮:current',
 [0x453449,0x7f1a24,0xff580d,0xffbd35,0x30466e],
 [[0,0],[-2,-14],[9,-25],[1,-39],[14,-49],[27,-39],[44,-53],[55,-48],[57,-38],[45,-29],[31,-19],[20,-25],[21,-33],[29,-35],[41,-22],[52,-17],[55,-11],[48,-8],[35,-14],[53,-11],[60,4],[51,9],[38,2],[32,5],[44,15],[38,19],[22,9],[14,16],[6,14]],
 [[0,0],[23,0],[32,-16],[45,-16],[54,0],[82,0],[114,120],[124,128],[135,14],[141,0],[161,0],[173,45],[180,0]]
 ]
};
const underwater={
 palace:[[38,62,-13],[112,136,-39],[137,158,-18]],
 tide:[[174,189,-18]],
 magma:[[32,45,-16]]
};
export const underwaterSections=underwater;
export const N=216;
export function voyageMap(base){
 const plan=plans[base.id];
 if(!plan)return base;
 const [names,events,hazards,colors,keys,profile]=plan;
 const samples=[],length=[0],m=keys.length;
 for(let i=0;i<=m*100;i++){
   const t=i%100/100,k=Math.floor(i/100);
   const p=[0,1].map(axis=>{
     const [a,b,c,d]=[-1,0,1,2].map(j=>keys[(k+j+m)%m][axis]);
     return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
   });
   if(i)length.push(length[i-1]+Math.hypot(p[0]-samples[i-1][0],p[1]-samples[i-1][1]));
   samples.push(p);
 }
 const gates=[],bakedY=[],scale=5300/length.at(-1);
 let j=1;
 for(let i=0;i<N;i++){
   const l=i/N*length.at(-1);
   while(length[j]<l)j++;
   gates.push(samples[j-1].map((v,a)=>scale*(v+(samples[j][a]-v)*(l-length[j-1])/(length[j]-length[j-1]))));
   const k=profile.findIndex(([gate])=>gate>i);
   if(k<0)bakedY.push(0);
   else{
     const [start,h]=profile[k-1],[end,target]=profile[k];
     bakedY.push(h+(target-h)*(i-start)/(end-start));
   }
 }
 const mid=[0,1].map(axis=>{const v=gates.map(p=>p[axis]);return (Math.min(...v)+Math.max(...v))/2});
 const radius=Math.ceil(Math.max(...gates.map(([x,z])=>Math.hypot(x-mid[0],z-mid[1]))))+140;
 const difficulty={lake:2,canyon:3,palace:3,tide:4,ocean:5,magma:5}[base.id];
 const turns=gates.map(([x,z],i)=>{
   const [a,b]=gates[(i+N-1)%N],[c,d]=gates[(i+1)%N];
   return Math.atan2((x-a)*(d-z)-(z-b)*(c-x),(x-a)*(c-x)+(z-b)*(d-z));
 });
 const widths=turns.map((angle,i)=>{
   if(i<5||i>N-4)return 12;
   const bend=Math.max(...[-1,0,1,2].map(k=>Math.abs(turns[(i+k+N)%N])));
   const throat=Math.max(0,Math.cos(i*.23+1.4))*Math.max(0,difficulty-2);
   return Math.max(6.2,12-Math.min(bend*5,difficulty*.82)-throat*.85);
 });
 const shortcuts=[];
 for(const [from,to] of [[5,68],[142,210]]){
   let best=0,entry=0,exit=0;
   for(let k=from;k<to-4;k++)for(let end=k+5;end<=Math.min(to,k+5+difficulty);end++){
     if(bakedY.slice(k,end+1).some(v=>v!==0))continue;
     const a=gates[k],b=gates[end];
     const distance=Math.hypot(a[0]-b[0],a[1]-b[1]);
     if(distance<65)continue;
     const score=(end-k)*scale*length.at(-1)/N-distance;
     if(score>best){best=score;entry=k;exit=end}
   }
   if(best>8){
     const a=gates[entry],b=gates[exit];
     shortcuts.push({from:entry,to:exit,width:5.7-difficulty*.45,points:[a,a.map((v,k)=>(v+b[k])/2),b]});
   }
 }
 const drops={ocean:[127,138],tide:[116,122],magma:[165,172]}[base.id];
 if(drops)for(let i=drops[0];i<=drops[1];i++)widths[i]=12;
 const {id,name,icon,skyTop,skyBottom,sunColor}=base;
 const map={...base,id,name,icon,skyTop,skyBottom,sunColor,laps:1,style:'baked',gateWidth:12,startWidth:24,
   fogDensity:.0026,fogColor:id==='magma'?0x682943:base.fogColor,
   waterColor:colors[4],waterDeep:base.waterDeep,waterCrest:base.waterCrest||0xc2ffff,
   desc:names.split(' ').join(' → '),boundary:{x:mid[0],z:mid[1],r:radius},
   gates,bakedY,shortcuts,widths,turns,difficulty,podium:{x:mid[0],z:mid[1]+radius-55,heading:0},
   baked:{closed:true,edgeDrop:drops?[{from:drops[0],to:drops[1],edge:11.7}]:[]},
   jumps:id==='canyon'?[{gate:30,minSpeed:17,vy:8},{gate:111,minSpeed:19,vy:9}]:
      id==='lake'?[{gate:90,minSpeed:16,vy:7},{gate:155,minSpeed:18,vy:8}]:
      id==='ocean'?[{gate:105,minSpeed:21,vy:10},{gate:166,minSpeed:18,vy:8}]:
      id==='palace'?[{gate:71,minSpeed:16,vy:8},{gate:174,minSpeed:20,vy:10}]:
      id==='tide'?[{gate:72,minSpeed:18,vy:9},{gate:147,minSpeed:18,vy:8}]:
      [{gate:70,minSpeed:20,vy:10},{gate:144,minSpeed:18,vy:8}],
   voyage:{names:names.split(' '),events:events.split(' '),hazards:hazards.split(' ').map(v=>v.split(':')),colors}};
 const remap=gate=>Math.max(1,Math.min(N-2,Math.round(gate/(base.gates.length||1)*N)));
 if(base.marineFeatures){
   const f=base.marineFeatures;
   map.marineFeatures={...f,boostGate:remap(f.boostGate),buoyGate:remap(f.buoyGate),
     launchChain:{...f.launchChain,startGate:remap(f.launchChain.startGate)}};
 }
 if(base.palaceGate)map.palaceGate={...base.palaceGate,gate:remap(base.palaceGate.gate)};
 if(base.coaster)map.coaster={...base.coaster,from:remap(base.coaster.from),to:remap(base.coaster.to)};
 for(const key of ['rocks','islands','iceZone','icebergs','cliffs','gateHeights','current','dives','overpass',
   'faults','magmaHazards','magmaObstacles','courseProps','hazards','tunnel','straitProps','bakedObstacles'])
   delete map[key];
 if(base.boostPads)map.boostPads=base.boostPads.map(p=>({...p,gate:remap(p.gate)}));
 return map;
}
