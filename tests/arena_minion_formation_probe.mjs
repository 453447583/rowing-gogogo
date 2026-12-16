// 2026-12-11 三项实机验收：
//   ① 近战兵新 GLB（剑绑 R_Hand 向上 / 5 段动作 / 2MB）已替换企鹅
//   ② 出生一竖排，交汇后近战前排散开、远程后排
//   ③ 烽火台不再挂 Effekseer 火焰，只留 10 个暖光点光源
//   node tests/arena_minion_formation_probe.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-minion-' + Date.now());
const port = 9498;
const httpPort = 5173;
const shot = 'D:/3dgame-tmp/arena_minion_probe.png';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=900,560',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    await wait(200);
  }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      if (m.error) q.rej(new Error(m.error.message)); else q.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (/texImage2D|getParameter|effekseer|null function|WebGL/i.test(msg)) return;
      errors.push(msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  // ---------- 进入大乱斗 ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(360,240);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① fight 已进入');

  // ---------- 出生队形 ----------
  await ev('(function(){const l=window.__game.bossMode.lane;l.waveT=0.01;return 1})()');
  await waitFor('window.__game.bossMode.lane.minions.size >= 8', 30000, '第一波小兵');
  const born = JSON.parse(await ev(`(function(){
    const l=window.__game.bossMode.lane;
    const b=[...l.minions.values()].filter(m=>m.team==='blue').map(m=>({x:+m.x.toFixed(2),z:+m.z.toFixed(2),k:m.subKind}));
    return JSON.stringify({blue:b, xs:[...new Set(b.map(m=>m.x))]});
  })()`));
  console.log('② 出生一竖排：', JSON.stringify(born));
  ok(born.xs.length === 1 && born.xs[0] === 0, '全部小兵 x=0，一竖排出发');
  ok(born.blue.every((m, i, a) => i === 0 || m.z < a[i - 1].z), '排头在前，后面按 z 依次跟随');

  // ---------- GLB / 剑 / 动作 ----------
  await waitFor(`(function(){
    const l=window.__game.bossMode.lane;
    return !!l.glbCache.get('melee') && [...l.visuals.values()].some(v=>v.kind==='melee'&&v.glb);
  })()`, 90000, '近战兵 GLB 加载');
  const model = JSON.parse(await ev(`(function(){
    const l=window.__game.bossMode.lane;
    const gltf=l.glbCache.get('melee');
    const vis=[...l.visuals.values()].find(v=>v.kind==='melee'&&v.glb);
    if(!gltf||!vis) return JSON.stringify({gltf:!!gltf,vis:!!vis});
    const sword=vis.root.getObjectByName('PvpMeleeSword');
    const hand=vis.root.getObjectByName('R_Hand');
    vis.root.updateWorldMatrix(true,true);
    // 剑的局部 +Y 轴（刀尖方向）与手骨局部 +Y 轴的点积：不受动画相位影响。
    const up = (o)=>{const e=o.matrixWorld.elements;const v=[e[4],e[5],e[6]];const l=Math.hypot(...v)||1;return v.map(q=>q/l);};
    const su=sword?up(sword):[0,0,0], hu=hand?up(hand):[0,0,0];
    const dot=su.reduce((n,q,i)=>n+q*hu[i],0);
    // 剑自身局部坐标里的固定握柄点，变换到世界后应与手骨原点重合。
    let bmin=[1e9,1e9,1e9], bmax=[-1e9,-1e9,-1e9];
    if(sword) sword.traverse(o=>{
      if(!o.isMesh) return;
      if(!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b=o.geometry.boundingBox, m=o.matrix.elements;
      for(const x of [b.min.x,b.max.x]) for(const y of [b.min.y,b.max.y]) for(const z of [b.min.z,b.max.z]){
        const px=m[0]*x+m[4]*y+m[8]*z+m[12];
        const py=m[1]*x+m[5]*y+m[9]*z+m[13];
        const pz=m[2]*x+m[6]*y+m[10]*z+m[14];
        bmin=[Math.min(bmin[0],px),Math.min(bmin[1],py),Math.min(bmin[2],pz)];
        bmax=[Math.max(bmax[0],px),Math.max(bmax[1],py),Math.max(bmax[2],pz)];
      }
    });
    const gp=[(bmin[0]+bmax[0])*0.5,bmin[1],(bmin[2]+bmax[2])*0.5];
    const se=sword?sword.matrixWorld.elements:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
    const gx=se[0]*gp[0]+se[4]*gp[1]+se[8]*gp[2]+se[12];
    const gy=se[1]*gp[0]+se[5]*gp[1]+se[9]*gp[2]+se[13];
    const gz=se[2]*gp[0]+se[6]*gp[1]+se[10]*gp[2]+se[14];
    const hp=hand?hand.matrixWorld.elements:[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
    const gripDx=gx-hp[12], gripDy=gy-hp[13], gripDz=gz-hp[14];
    return JSON.stringify({
      url: gltf.animations?.length ? 'new' : 'old',
      clips:(gltf.animations||[]).map(a=>a.name).sort(),
      sword:!!sword, handParent:sword?.parent?.name, sameHand:sword?.parent===hand,
      parentMatrixSame: sword?.parent?.matrixWorld?.elements?.every((v,i)=>Math.abs(v-hand.matrixWorld.elements[i])<1e-6),
      swordHandDot:+dot.toFixed(3),
      gripOffset:[+gripDx.toFixed(2),+gripDy.toFixed(2),+gripDz.toFixed(2)],
      gripBind:sword?.userData?.gripOffset,
      gripLocalNow:gp.map(v=>+v.toFixed(3)), gripLocalBind:sword?.userData?.gripLocal,
      swordPosNow:sword?.position?.toArray().map(v=>+v.toFixed(3)), swordPosBind:sword?.userData?.swordPos,
      actions: vis.actions ? Object.keys(vis.actions).sort() : [],
    });
  })()`));
  console.log('③ 新模型：', JSON.stringify(model));
  ok(model.clips?.length === 5 && ['attack1', 'attack2', 'death', 'idle', 'walk'].every((c) => model.clips.includes(c)), '5 段骨骼动作齐全');
  ok(model.sword && model.handParent === 'R_Hand', '剑挂在 R_Hand 右手骨骼');
  ok(model.swordHandDot > 0.8, '剑刀轴与手骨上轴同向（向上持剑，不随动作相位误判）');
  ok(model.gripOffset.every((v) => Math.abs(v) < 0.3), '剑柄贴住手骨原点（不是悬空）');

  // ---------- 交汇横排 ----------
  await ev(`(function(){
    const l=window.__game.bossMode.lane;
    l.waveT=999;
    const ms=[...l.minions.values()];
    for(const m of ms){m.hp=100000;m.maxHp=100000;}
    const b=ms.filter(m=>m.team==='blue'&&m.subKind==='melee');
    const r=ms.filter(m=>m.team==='red'&&m.subKind==='melee');
    b.forEach((m,i)=>{m.x=0;m.z=-3-i*0.5;});
    r.forEach((m,i)=>{m.x=0;m.z=3+i*0.5;});
    return 1;
  })()`);
  await waitFor('[...window.__game.bossMode.lane.minions.values()].some(m=>m.formed)', 60000, '交汇展开');
  // 远程兵从基地后排走到近战身后（给足墙钟，无头帧率低）。
  await waitFor(`[...window.__game.bossMode.lane.minions.values()]
    .filter(m=>m.team==='blue'&&m.subKind!=='melee'&&m.alive)
    .every(m=>m.z > -8)`, 80000, '远程兵补上后排');
  await wait(1200);
  const form = JSON.parse(await ev(`(function(){
    const l=window.__game.bossMode.lane;
    const ms=[...l.minions.values()];
    const b=ms.filter(m=>m.team==='blue'&&m.subKind==='melee'&&m.alive).map(m=>({x:+m.x.toFixed(2),z:+m.z.toFixed(2),formed:!!m.formed}));
    const caster=ms.filter(m=>m.team==='blue'&&m.subKind!=='melee'&&m.alive).map(m=>({x:+m.x.toFixed(2),z:+m.z.toFixed(2),formed:!!m.formed}));
    return JSON.stringify({melee:b,caster});
  })()`));
  console.log('④ 交汇横排：', JSON.stringify(form));
  ok(form.melee.length >= 2 && form.melee.every((m) => m.formed), '交汇后近战进入横排');
  ok(new Set(form.melee.map((m) => m.x)).size >= 2, '近战向两侧散开，不再重叠在同一列');
  ok(form.caster.length && form.caster[0].formed && form.caster[0].z < Math.max(...form.melee.map((m) => m.z)), '远程兵站近战后排');

  // ---------- 无目标不许空挥 ----------
  await ev(`(function(){
    const l=window.__game.bossMode.lane;
    for(const m of l.minions.values()){
      m.atkT=0; m.target=null; m.targetId=null; m.retargetT=999;
      if(m.team==='red') { m.x=30; m.z=30; }
    }
    return 1;
  })()`);
  await waitFor(`![...window.__game.bossMode.lane.visuals.values()]
    .filter(v=>v.kind==='melee').some(v=>v.anim&&v.anim.startsWith("attack"))`, 12000, '无目标时停止挥砍');
  ok(true, '没有敌人在攻击范围内时不播挥砍动作');

  // ---------- 挥剑动作 ----------
  await ev(`(function(){
    const l=window.__game.bossMode.lane;
    const ms=[...l.minions.values()];
    const m=ms.find(q=>q.team==='blue'&&q.subKind==='melee'&&q.alive);
    const e=ms.find(q=>q.team==='red'&&q.subKind==='melee'&&q.alive);
    if(!m||!e) return 0;
    m.x=e.x; m.z=e.z-2.1; m.atkT=0; m.retargetT=999; m.target=e; m.targetId=e.id;
    return 1;
  })()`);
  await waitFor('[...window.__game.bossMode.lane.visuals.values()].some(v=>v.anim&&v.anim.startsWith("attack"))', 30000, '挥剑动画');
  console.log('⑤ 挥剑动画：attack1/attack2 已触发');
  const samples = [];
  for (let i = 0; i < 8; i++) {
    samples.push(await ev(`(function(){
      const l=window.__game.bossMode.lane;
      const v=[...l.visuals.values()].find(q=>q.anim&&q.anim.startsWith('attack'));
      if(!v) return 'none';
      const h=v.root.getObjectByName('R_Hand'), s=v.root.getObjectByName('PvpMeleeSword');
      if(!h||!s) return 'no-node';
      v.root.updateWorldMatrix(true,true);
      const p=(o)=>{const e=o.matrixWorld.elements;return [e[12],e[13],e[14]].map(n=>+n.toFixed(2));};
      const e=s.matrixWorld.elements;
      const tip=[e[4],e[5],e[6]].map(n=>+n.toFixed(2));
      return JSON.stringify({anim:v.anim,hand:p(h),sword:p(s),tipRel:tip});
    })()`));
    await wait(120);
  }
  console.log('⑤b 剑随手采样：', samples.join(' '));

  // ---------- 火焰取消 ----------
  const fire = JSON.parse(await ev(`(function(){
    const g=window.__game, tr=g.track;
    let glow=0;
    tr.group.traverse(o=>{if(o.isPointLight&&o.color){const c=o.color.getHex();if(c===0xff9648||c===0xff8a3c) glow++;}});
    const keys=[...(g.fx?.attached?.keys?.()||[])].filter(k=>k.startsWith('arenaFire:'));
    return JSON.stringify({torch:tr.braziers.length,glow,fireKeys:keys.length});
  })()`));
  console.log('⑥ 烽火台：', JSON.stringify(fire));
  ok(fire.torch === 10 && fire.glow === 10, '10 座塔 + 10 个暖光点光源保留');
  ok(fire.fireKeys === 0, '常驻火焰特效已取消');

  // 诊断：玩家锁定小兵后普通攻击是否真的扣血（只改探针，不改产品逻辑）。
  const atk0 = JSON.parse(await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    const t=[...b.lane.minions.values()].find(m=>m.alive&&m.team==='red');
    if(!t) return JSON.stringify({err:'no red minion'});
    me.team='blue'; me.alive=true; me.noTarget=0; me.invuln=999; me.atkCd=0;
    me.footPos.set(t.x,0.55,t.z-2.2);
    b.moveGoal=null; b.lockId=t.id; b.lockKind='npc'; b.lockIdleT=999;
    return JSON.stringify({id:t.id,hp:t.hp,x:t.x,z:t.z});
  })()`));
  await wait(2600);
  const atk1 = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    const t=b.lane.minions.get('${atk0.id}');
    return JSON.stringify({hp:t?t.hp:null,alive:t?t.alive:null,lockId:b.lockId});
  })()`));
  console.log('⑦ 玩家普攻打兵诊断：', JSON.stringify({before:atk0,after:atk1}));

  // 相机贴近横排前方的近战兵，检查正面朝向（只改探针，不改产品逻辑）。
  await ev(`(function(){
    const g=window.__game;
    const m=[...g.bossMode.lane.minions.values()].find(q=>q.team==='blue'&&q.subKind==='melee'&&q.alive);
    if(!m) return 0;
    const x=m.x, z=m.z;
    // 停掉追尾接管，固定从 +z 侧看士兵正脸。
    g.cameraRig.follow=()=>{}; g.cameraRig.followLookAt=()=>{};
    window.__probeCam=setInterval(()=>{
      g.camera.position.set(x+1.2,2.6,z-6.5);
      g.camera.lookAt(x,1.1,z);
    },16);
    return 1;
  })()`);
  await wait(1200);
  await cdp('Page.enable');
  const png = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.mkdirSync(path.dirname(shot), { recursive: true });
  fs.writeFileSync(shot, Buffer.from(png.data, 'base64'));
  console.log('截图:', shot);
  ok(errors.length === 0, '页面无新增异常: ' + errors.slice(0, 3).join(' | '));
  console.log('\n全部通过');
} finally {
  try { ws?.close(); } catch {}
  child.kill(); server.kill();
}
