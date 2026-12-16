// 男角色白羽金弓验收：BOSS 艇毁下车 → 左手挂弓 / 箭搭弦 / 六招远程箭矢从弓弦发出。
//   node tests/bow_probe.mjs   （需 3000 服务在跑，用真 token）
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/bow-probe-' + Date.now());
const cdpPort = 9460 + Math.floor(Math.random() * 40);
const httpPort = 5174;
const shots = path.resolve('shots/verify');
fs.mkdirSync(shots, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  env: { ...process.env, PORT: String(httpPort) }, stdio: 'ignore',
});
let child, ws;
let failures = 0, step = 'init', errors = [];
const ok = (c, label, extra) => {
  if (c) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra ?? ''); }
};
// 注册/登录一个带 boy01 角色的账号（HTTP register 支持 characterId）。
async function boyToken() {
  const base = 'http://127.0.0.1:3000';
  const post = async (action, body) => {
    try {
      const r = await fetch(`${base}/auth/${action}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      return await r.json();
    } catch { return null; }
  };
  const user = 'bow' + Date.now().toString(36);
  const reg = await post('register', { user, pass: 'sail123456', nick: '弓手', characterId: 'boy01' });
  if (reg?.ok && reg.token) return reg.token;
  const login = await post('login', { user, pass: 'sail123456' });
  if (login?.token) {
    // 老账号可能是 girl01：用 WS char 改角色后再取 token（token 不变）。
    return login.token;
  }
  return '';
}
try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch(`http://127.0.0.1:${httpPort}/`)).ok; } catch {}
    if (!ready) await wait(200);
  }
  if (!ready) throw new Error('静态服务未就绪');
  child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--window-size=1280,760', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
  }
  if (!tabs) throw new Error('CDP 未就绪');
  ws = new WebSocket((tabs.find(t => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  errors = [];
  let seq = 0; const pending = new Map();
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '';
      if (/texImage2D|Overload resolution failed|null function or function signature mismatch|Cannot read properties of null \(reading 'getParameter'\)/.test(d)) return;
      errors.push(d.split('\n').slice(0, 3).join(' | '));
    }
  });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
  await cdp('Runtime.enable');
  const ev = async expr => {
    const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr});}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    return r.result?.value;
  };
  const nap = ms => cdp('Runtime.evaluate', { expression: `new Promise(r=>setTimeout(r,${ms}))`, awaitPromise: true });
  const waitFor = async (expr, label, ms = 30000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) { last = await ev(expr); if (last === true || last === 'true') return true; await nap(250); }
    throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
  };
  const shot = async name => {
    const r = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, name), Buffer.from(r.data, 'base64'));
  };

  step = 'account';
  const token = await boyToken();
  if (!token) throw new Error('拿不到测试账号 token');
  await cdp('Runtime.evaluate', {
    expression: `localStorage.setItem('rr-name','弓箭探针');localStorage.setItem('rr-account-token','${token}');localStorage.setItem('rr-character-id','boy01');1`,
  });
  await cdp('Page.reload', { ignoreCache: true });
  await nap(1800);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', '主菜单', 60000);

  step = 'boot-boss';
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby")?.classList.contains("hidden")', '大厅', 15000);
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector(\'#lobby-pick-body [data-mode="boss"]\')', '模式抽屉', 8000);
  await ev('document.querySelector(\'#lobby-pick-body [data-mode="boss"]\').click()');
  await ev('(function(){const c=document.querySelector("#btn-lobby-pick-close");if(c)c.click();return 1})()');
  const acctDiag = await ev(`(function(){
    return {token:!!localStorage.getItem('rr-account-token'), charId:localStorage.getItem('rr-character-id')};
  })()`);
  console.log('  DEBUG acct', JSON.stringify(acctDiag));
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game?.bossMode', 'BOSS 实例');
  const rigDiag = await ev(`(function(){
    const g=window.__game;
    return [...g.characterRigs.entries()].map(([id,r])=>({id,def:r.def?.id,loaded:r.loaded,failed:r.failed,url:r.def?.url}));
  })()`);
  console.log('  DEBUG rigs', JSON.stringify(rigDiag));
  await waitFor('[...window.__game.characterRigs.values()].some(r=>r.loaded)', '角色 GLB', 30000);

  const role = await ev(`(function(){
    const g=window.__game,b=g.bossMode,r=g.characterRigs.get(b.myId);
    return {defId:r?.def?.id, skills:b.heroSkills.map(s=>s.id), types:b.heroSkills.map(s=>s.type)};
  })()`);
  ok(role.defId === 'boy01', '本机角色为男角色 boy01', role);
  ok(role.skills.join(',') === 'swiftShot,pierceShot,flameArrow,frostArrow,starfall,shadowArrow',
    '男角色用远程箭六招', role.skills);
  ok(role.types.every(t => t === 'ranged'), '六招全部远程型（弓箭为主）', role.types);

  step = 'foot';
  await ev('(function(){const b=window.__game.bossMode;b.introT=99;return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', '倒计时');
  await ev('(function(){window.__game.bossMode.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', '开打');
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.invuln=0; me.vehicleHp=4;
    b.hazards.push({skill:{kind:'cone',damage:20,range:34,angle:70,visual:'fire'},
      info:{x:0,z:0,heading:0},t:0,next:0,hitCd:new Map()});
    me.boat.pos.x=0; me.boat.pos.z=20;
    return 1;
  })()`);
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId).onFoot === true', '切下车', 20000);
  await ev('(function(){window.__game.bossMode.hazards.length=0;return 1})()');
  // 等弓异步加载
  await waitFor(`!!window.__game.bossMode.charRigs.get(window.__game.bossMode.myId)?.bow`, '弓挂到左手', 12000);

  const bowState = await ev(`(function(){
    const g=window.__game,b=g.bossMode,r=b.charRigs.get(b.myId);
    const hand=r.root.getObjectByName('mixamorigLeftHand');
    const bowParentOk=r.bow?.parent===hand;
    const anchor=r.getBowString?.(new (r.root.position.constructor)());
    return {bow:!!r.bow, bowParentOk, hasBowString:!!r.bowString,
      anchor:anchor?{x:+anchor.x.toFixed(2),y:+anchor.y.toFixed(2),z:+anchor.z.toFixed(2)}:null,
      hasSword:!!r.sword, scale:r.bow?.scale?.x};
  })()`);
  ok(bowState.bow && bowState.bowParentOk, '弓挂到男角色左手骨骼', bowState);
  ok(bowState.hasBowString, '弓弦锚点已建立（远程起点）', bowState);
  ok(!bowState.hasSword, '男角色不挂剑（分工明确）', bowState);
  // three.js 加载后实际最长边约 5.34m（原始 GLB bbox 15.455 是未计父节点缩放的），
  // k=1.9/5.34≈0.356；只要缩放在 0.25~0.5 之间即为合理手持尺寸。
  ok(bowState.scale > 0.25 && bowState.scale < 0.5, '弓归一到手持尺寸', bowState.scale);
  await nap(600);
  await shot('bow_boy_foot.png');
  // 侧面近景：确认弓真的握在左手、箭搭弦（背影机位左手被身体挡住看不到）。
  // 先把角色挪到远离 BOSS 的空地、清掉 BOSS 技能，避免强光把画面刷白。
  await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    b.hazards.length=0;
    if(b.boss){ b.boss.pos.x=60; b.boss.pos.z=60; }
    me.footPos.x=-40; me.footPos.z=-40; me.footY=0.28; me.footVy=0;
    me.invuln=30;
    g.cameraRig.follow=()=>{};
    const cam=g.camera;
    cam.position.set(me.footPos.x-3, me.footY+1.7, me.footPos.z+1.2);
    cam.lookAt(me.footPos.x, me.footY+1.2, me.footPos.z);
    return 1;
  })()`);
  await nap(200);
  await shot('bow_boy_side.png');

  step = 'skills';
  // 隔离：无敌 + 满血 + BOSS 放到固定位置，避免 BOSS 自己乱动影响弹道断言。
  const resetFight = () => ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    me.alive=true; me.hp=100; me.invuln=30; me.footY=0.28; me.footVy=0;
    b.boss.pos.x=me.footPos.x+8; b.boss.pos.z=me.footPos.z+2;
    b.dots.length=0; b.arrowFx.clear();
    for(const s of b.heroSkills) s.cdLeft=0;
    b.input.skillMode=true;
    return 1;
  })()`);
  await resetFight();

  // 逐帧采样箭矢世界位置，验证飞行始终在「起点→终点」直线上（物理弹道准确）。
  const castAndSample = async (key) => {
    await resetFight();
    await ev(`(function(){
      const b=window.__game.bossMode;
      window.__arrowSamples=[]; window.__arrowOn=true;
      const tick=()=>{
        if(!window.__arrowOn)return;
        for(const a of b.arrowFx.arrows){
          window.__arrowSamples.push({
            x:a.group.position.x, y:a.group.position.y, z:a.group.position.z,
            fx:a.from.x, fy:a.from.y, fz:a.from.z,
            tx:a.to.x, ty:a.to.y, tz:a.to.z, hit:a.hit,
          });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      b.input.keys.add('${key}');
      return 1;
    })()`);
    await nap(120);
    const snap = await ev(`(function(){
      const b=window.__game.bossMode;
      b.input.keys.delete('${key}');
      const f=b.lastHeroFx;
      return {
        fx: f,
        arrows:b.arrowFx?.arrows?.length ?? -1,
        beams:b.arrowFx?.beams?.length ?? -1,
        pools:b.arrowFx?.pools?.length ?? -1,
        dots:b.dots?.length ?? -1,
        cds:b.heroSkills.map(s=>s.cdLeft),
        samples:(window.__arrowSamples||[]).slice(),
        diag:{skillMode:b.input.skillMode, cd:b.heroSkills[0]?.cdLeft, myId:b.myId, hasBow:!!b.charRigs.get(b.myId)?.bow},
      };
    })()`);
    await ev('window.__arrowOn=false');
    if (typeof snap === 'string') console.log('  DEBUG snap ERR', snap);
    return snap;
  };

  // ① 连珠箭（金 · triple）：起点=弓弦，弹道直线，到达命中。
  const a1 = await castAndSample('1');
  console.log('  DEBUG a1', JSON.stringify({id:a1.fx?.id, n:a1.samples.length, keys:Object.keys(a1.fx||{})}));
  ok(a1.fx?.id === 'swiftShot' && a1.fx.type === 'ranged', '1 键连珠箭触发', a1.fx?.id);
  ok(a1.fx?.arrow?.color === 'gold' && a1.fx?.arrow?.variant === 'triple', '金箭 triple 变体', a1.fx?.arrow);
  const bowD = (a1.fx.origin && a1.fx.bowAtCast)
    ? Math.hypot(a1.fx.origin.x-a1.fx.bowAtCast.x, a1.fx.origin.y-a1.fx.bowAtCast.y, a1.fx.origin.z-a1.fx.bowAtCast.z) : 999;
  ok(bowD < 0.01, '箭起点=释放瞬间弓弦坐标（箭离弦）', {d:bowD});
  // 弹道直线度：每个采样点到「起点→终点」线段的垂距应很小。
  let maxOff = 0;
  for (const s of a1.samples) {
    const vx=s.tx-s.fx, vy=s.ty-s.fy, vz=s.tz-s.fz;
    const len2=vx*vx+vy*vy+vz*vz||1;
    const t=Math.max(0,Math.min(1,((s.x-s.fx)*vx+(s.y-s.fy)*vy+(s.z-s.fz)*vz)/len2));
    const px=s.fx+vx*t, py=s.fy+vy*t, pz=s.fz+vz*t;
    maxOff=Math.max(maxOff,Math.hypot(s.x-px,s.y-py,s.z-pz));
  }
  ok(a1.samples.length > 1 && maxOff < 0.85, '箭矢弹道贴直线（无飘移/偏航）', {n:a1.samples.length,maxOff:+maxOff.toFixed(3)});
  ok(a1.cds[0] > 0, '1 键冷却启动', a1.cds[0]);

  // ② 贯穿箭（cyan · spear）：直线贯穿投枪。
  const a2c = await castAndSample('2');
  ok(a2c.fx?.id === 'pierceShot' && a2c.fx?.arrow?.variant === 'spear', '2 键贯穿箭 spear 变体', a2c.fx?.arrow);

  // ③ 烈焰箭（orange · single）：橙色火矢。
  const a3 = await castAndSample('3');
  ok(a3.fx?.id === 'flameArrow' && a3.fx?.arrow?.color === 'orange', '3 键烈焰箭（橙）', a3.fx?.arrow);

  // ④ 寒霜箭（白 · single）：白羽箭 + 雪花拖尾 + 减速。
  const a4 = await castAndSample('4');
  ok(a4.fx?.id === 'frostArrow' && a4.fx?.arrow?.color === 'white' && a4.fx?.arrow?.variant === 'single',
    '4 键寒霜箭（白 single）', a4.fx?.arrow);

  // ⑤ 星陨箭（beam）：大招光束 + 无敌。
  const a5 = await castAndSample('5');
  ok(a5.fx?.id === 'starfall' && a5.beams > 0, '5 键星陨箭光束生成', {id:a5.fx?.id,beams:a5.beams});
  ok(a5.fx?.invuln >= 1.2, '5 键大招无敌 1.2s', a5.fx?.invuln);

  // ⑥ 影袭箭（紫 · DoT）：命中生成毒池 + dots + 无敌。
  await resetFight();
  await ev(`(function(){window.__game.bossMode.input.keys.add('6');return 1})()`);
  // 箭要飞到 BOSS 才结算 DoT/毒池，无头帧率不稳：轮询等命中而不是固定 400ms。
  await waitFor('window.__game.bossMode.dots.length > 0', '紫箭命中生成 DoT', 6000).catch(() => {});
  await ev(`window.__game.bossMode.input.keys.delete('6')`);
  const a6 = await ev(`(function(){
    const b=window.__game.bossMode,f=b.lastHeroFx;
    return {id:f?.id,arrow:f?.arrow,dotDps:f?.dotDps,invuln:f?.invuln,dots:b.dots.length,pools:b.arrowFx.pools.length,hp:b.boss.hp};
  })()`);
  ok(a6.id === 'shadowArrow' && a6.arrow?.color === 'purple', '6 键影袭箭（紫）', a6);
  ok(a6.dotDps > 0 && a6.dots > 0 && a6.pools > 0, '紫箭命中生成 DoT + 毒池', a6);
  ok(a6.invuln >= 0.8, '6 键影袭箭无敌 0.8s', a6.invuln);
  ok(errors.length === 0, '无未捕获页面异常', errors.slice(0, 3));
} catch (err) {
  failures++;
  console.error('PROBE ERROR @' + step, err?.message || err);
  console.error('STACK', err?.stack?.split('\n').slice(0, 6).join('\n'));
  console.error('page errors:', errors.slice(0, 5));
} finally {
  console.log(`${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
  try { ws?.close(); } catch {}
  try { child?.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
  process.exitCode = failures ? 1 : 0;
}
