export const realms = {
  dragon_deep: {
    kind: 'lava', title: '熔岩裂谷 · 龙之巢穴', cast: 'riftSlam',
    intro: '引导龙焰击碎岩柱。落点锁死后，迅速离开红圈。',
    names: ['火山初醒','龙息破岩','熔岩奔流','地脉断裂','焚巢'],
    decks: [['flame','sweepDeep','biteCombo'],['wingShockGround','flameSweep','rift'],['hunterBeam','diveCombo','rift','flame'],['magmaChess','wingShockGround','flameSweep','biteCombo'],['diveCombo','sweepDeep','flame']],
  },
  blood_nightmare: {
    kind: 'blood', title: '血月圣殿 · 永夜祭坛', cast: 'mechRise',
    intro: '血链点名时靠近被困队友。独行时前往圣印自救，治疗可加快解咒。',
    names: ['月蚀','血链囚笼','暗影汲取','赤月献祭','永夜'],
    decks: [['blink','thunder','bloodRend'],['shadowTendrils','pull','blink'],['geyser','bloodRend','shadowTendrils','pull'],['laserSweep','blink','geyser','thunder'],['bloodRend','laserSweep','blink']],
  },
  abyss_herald: {
    kind: 'ice', title: '极寒深渊 · 冰封王庭', cast: 'roar',
    intro: '记住依次亮起的金色冰镜，按顺序触碰。队友可分头接力。',
    names: ['霜刃','冰镜回声','裂冰召唤','极光迷阵','长夜尽头'],
    decks: [['abyssCharge','abyssSweep','abyssRoar'],['abyssSlam','abyssBlinkSlash','abyssCharge'],['abyssSword','abyssHeraldGate','abyssSpikes','abyssSweep'],['heraldJudgement','abyssBlinkSlash','abyssSword','abyssRoar'],['abyssCharge','abyssSlam','heraldJudgement']],
  },
  seraph_ascendant: {
    kind: 'sun', title: '天穹神域 · 最终审判', cast: 'handseal',
    intro: '先分散占据不同光印，再集合到金色主印。终局审判成功可发动团队合击。',
    names: ['天门','星轨分立','圣翼分身','众星归一','最终审判'],
    decks: [['seraphAmbush','seraphOrbs','seraphSeal'],['seraphGrab','seraphRings','seraphAmbush'],['seraphClones','seraphBrand','seraphRings','seraphOrbs'],['seraphSunEdge','seraphSeal','seraphGrab','seraphRings'],['seraphBrand','seraphAmbush','seraphSunEdge']],
  },
};
export const seals = [[0,15],[-15,0],[0,-15],[15,0]];
export const radius = 5;
export const locationOf = player => player?.onFoot ? player.footPos : player?.boat?.pos;
const distance = (pos, [x,z]) => pos ? Math.hypot(pos.x-x,pos.z-z) : Infinity;
const near = (player,site) => distance(locationOf(player),site)<=radius;
const gates = [.75,.30,.10];

export class RealmTrial {
  constructor(id) {
    this.id=id;
    this.spec=realms[id];
    this.phase=-1;
    this.round=0;
    this.mode='free';
    this.left=0;
    this.progress=0;
    this.result='';
    this.notice=0;
    this.pattern=[];
    this.step=0;
    this.used=[];
    this.occupied=[];
    this.target=null;
    this.serial=0;
    this.received=-1;
  }
  get active(){return this.mode!=='free';}
  get floor(){return gates[this.round] && (this.round<2 || this.spec.kind==='sun') ? gates[this.round] : 0;}
  cap(hp,max,amount){return Math.min(amount,Math.max(0,hp-this.floor*max));}
  pending(boss){return this.floor>0 && boss.hpRatio<=this.floor+1e-6;}
  advance(boss) {
    const hp=boss.hpRatio;
    const phase=hp<=.100001?4:hp<=.300001?3:hp<=.500001?2:hp<=.750001?1:0;
    if(phase<=this.phase) return;
    this.phase=phase;
    if(boss.variant!=='hex') boss.skillDeck=[...this.spec.decks[phase]];
  }
  living(players) {
    const live=[...players.values()].filter(p=>p.alive && locationOf(p));
    const humans=live.filter(p=>!p.ai);
    return humans.length?humans:live;
  }
  setMode(mode,seconds) {
    this.mode=mode;
    this.duration=this.left=seconds;
    this.progress=0;
  }
  start(players, random=Math.random) {
    const team=this.living(players);
    if(!team.length) return;
    const sites=[0,1,2,3].filter(index=>!this.used.includes(index));
    this.pattern=[];
    while(sites.length) this.pattern.push(sites.splice(Math.floor(random()*sites.length),1)[0]);
    this.target=team[Math.floor(random()*team.length)].id;
    this.step=0;
    this.notice=0;
    this.occupied=[];
    this.lock=null;
    const kind=this.spec.kind;
    if(kind==='lava') {
      const pos=locationOf(players.get(this.target));
      this.pattern.sort((a,b)=>distance(pos,seals[a])-distance(pos,seals[b]));
      this.setMode('bait',Math.max(this.round?7:9,Math.ceil(distance(pos,seals[this.pattern[0]])/6)+2));
    } else if(kind==='blood') {
      this.solo=team.length===1;
      if(this.solo) this.pattern.sort((a,b)=>distance(locationOf(team[0]),seals[a])-distance(locationOf(team[0]),seals[b]));
      this.setMode('link',this.round?12:15);
    } else if(kind==='ice') {
      this.pattern.length=2+this.round;
      this.setMode('show',this.pattern.length*1.25);
    } else {
      this.required=Math.min(4,team.length);
      this.count=0;
      this.setMode('spread',this.round===2?10:14);
    }
  }
  heal(id,amount) {
    if(this.mode==='link' && this.target===id && amount>0) this.progress=Math.min(1,this.progress+.45);
  }
  finish(win) {
    this.round++;
    this.notice=3;
    this.result=win?'won':'failed';
    this.setMode('free',0);
    return this.result;
  }
  tick(dt,players) {
    this.notice=Math.max(0,this.notice-dt);
    if(!this.active) return;
    const team=this.living(players);
    this.left=Math.max(0,this.left-dt);
    if(!team.length) return this.finish(false);
    if(!team.some(p=>p.id===this.target)){
      this.target=team[0].id;
      if(this.mode!=='dodge') this.left=Math.max(this.left,7);
    }
    const victim=players.get(this.target);
    const pos=locationOf(victim);
    const site=seals[this.pattern[0]];
    if(this.mode==='bait' && near(victim,site)) this.progress+=dt;
    else if(this.mode==='bait') this.progress=0;
    if(this.mode==='bait' && (!this.left || this.progress>=1)) {
      this.lock=[pos.x,pos.z];
      this.setMode('dodge',1.9);
      return;
    }
    if(this.mode==='dodge' && !this.left) {
      const hit=Math.hypot(site[0]-this.lock[0],site[1]-this.lock[1])<=radius;
      if(hit) this.used.push(this.pattern[0]);
      return this.finish(hit && distance(pos,this.lock)>radius);
    }
    if(this.mode==='link'){
      if(team.length===1 && !this.solo){this.solo=true;this.left=Math.max(this.left,Math.ceil(distance(pos,site)/6)+4);}
      const helpers=team.filter(p=>p.id!==this.target && near(p,[pos.x,pos.z])).length;
      const strength=this.solo ? Number(near(victim,site)) : helpers;
      this.progress=Math.min(1,this.progress+strength*dt/(2+this.round*.4));
    }
    if(this.mode==='show' && !this.left){
      this.setMode('mirror',this.pattern.length*7+5);
      this.inside=[];
      return;
    }
    if(this.mode==='mirror'){
      const touched=seals.map((point,index)=>team.some(p=>near(p,point))?index:-1).filter(index=>this.pattern.includes(index));
      const current=this.pattern[this.step];
      if(touched.includes(current)){
        this.step++;
        this.progress=this.step/this.pattern.length;
      } else if(touched.some(index=>!this.inside.includes(index) && this.pattern.indexOf(index)>this.step)){
        this.left=Math.max(0,this.left-1);
      }
      this.inside=touched;
    }
    if(this.mode==='spread'){
      this.required=Math.min(this.required,team.length);
      this.occupied=seals.map((point,index)=>team.some(p=>near(p,point))?index:-1).filter(index=>index>=0);
      this.progress=this.occupied.length>=this.required?this.progress+dt:0;
      if(this.progress>=1){
        this.required=team.length;
        this.setMode('gather',this.round===2?9:12);
        return;
      }
    } else if(this.mode==='gather'){
      this.required=Math.min(this.required,team.length);
      this.count=team.filter(p=>near(p,site)).length;
      this.progress=this.count>=this.required?this.progress+dt:0;
    }
    if(this.progress>=1) return this.finish(true);
    if(!this.left) return this.finish(false);
  }
  snapshot(){
    const {id,phase,round,mode,duration,progress,target,pattern,step,lock,used,solo,required,occupied,count,result}=this;
    return {id,phase,round,mode,duration,progress,target,pattern:[...pattern],step,lock,used:[...used],solo,required,
      occupied:[...occupied],count,result,serial:++this.serial,left:+this.left.toFixed(2),notice:+this.notice.toFixed(2)};
  }
  sync(state) {
    if(state.id!==this.id || state.serial<=this.received) return false;
    Object.assign(this,state);
    this.received=state.serial;
    return true;
  }
  get lit(){
    if(this.mode==='show') return this.pattern[Math.min(this.pattern.length-1,Math.max(0,Math.floor((this.duration-this.left)/1.25)))];
    if(this.mode==='mirror' && this.left<=5*(this.pattern.length-this.step)) return this.pattern[this.step];
    return -1;
  }
  hud(me,players,boss,mech) {
    const phase=Math.max(0,this.phase);
    const mine=this.target===me?.id;
    const site=seals[this.pattern[0]];
    const victim=players.get(this.target);
    const to=point=>Math.ceil(distance(locationOf(me),point))+'m';
    const pct=Math.floor(this.progress*100)+'%';
    let text=this.spec.intro.split('。')[0],tone='gold',meter=0;
    if(this.mode==='bait') text=mine?(near(me,site)?'保持 1 秒 · 锁定后离开':'你被点名 · 引火到金柱 '+to(site)):'远离带火印的队友';
    if(this.mode==='dodge'){text='落点锁定 · 离开红圈';tone='red';}
    if(this.mode==='link') text=(this.solo?'进入圣印自救 '+to(site):mine?'血链缠身 · 靠近队友':'进入队友血环解咒 '+to([locationOf(victim)?.x||0,locationOf(victim)?.z||0]))+'　'+pct;
    if(this.mode==='show') text='记住冰镜顺序　'+this.pattern.slice(0,this.pattern.indexOf(this.lit)+1).map(i=>i+1).join(' → ');
    if(this.mode==='mirror') text='破镜 '+this.step+'/'+this.pattern.length+(this.lit<0?' · 按记忆顺序触碰冰镜':' · 触碰 '+(this.lit+1)+' 号镜 '+to(seals[this.lit]));
    if(this.mode==='spread') text='分站不同蓝印 '+this.occupied.length+'/'+this.required+' · 保持 1 秒';
    if(this.mode==='gather') text='集合金印 '+(this.count||0)+'/'+this.required+' · '+to(site);
    if(this.active){text+='　'+this.left.toFixed(1)+'s';meter=Math.min(1,this.left/this.duration);}
    else if(boss.staggerTimer>0){text='破防集火 ×2.2　'+boss.staggerTimer.toFixed(1)+'s';tone='blue';}
    else if(this.notice>0) {text=this.result==='won'?'机制完成 · 全队协同提升':this.spec.kind==='blood'?'解咒失败 · 血魔汲取生命':'机制失败 · 环境攻击提前';tone=this.result==='won'?'blue':'red';}
    else if(mech){text=({lava:'退回内圈 · 避开熔岩',blood:'保持移动 · 躲避血月低语',ice:'禁言将至 · 留意技能状态',sun:'进入金色阴影柱'})[this.spec.kind]+'　'+Math.max(0,mech.warn+(mech.active?mech.dur:0)-mech.t).toFixed(1)+'s';tone='red';}
    else if(this.round>=2 && this.spec.kind!=='sun') text='狂暴阶段 · 绕后集火';
    else if(this.round===3) text='审判结束 · 全力终结';
    return {name:this.spec.names[phase],phase,text,tone,meter};
  }
}
