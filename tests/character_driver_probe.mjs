// 驾驶人角色原型验收：注册页骨骼选角 + 竞速坐姿 + BOSS 船毁下车近战。
//   node tests/character_driver_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/character-driver-' + Date.now());
const cdpPort = 9440 + Math.floor(Math.random() * 40);
const httpPort = 5173;
const shots = path.resolve('shots/verify');
fs.mkdirSync(shots, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  env: { ...process.env, PORT: String(httpPort) }, stdio: 'ignore',
});
let child, ws;
let failures = 0;
let step = 'init';
let errors = [];
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra ?? ''); }
};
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
  const boot = async mode => {
    await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', '主菜单');
    console.log('  DEBUG preboot', mode, await ev(`({token:!!localStorage.getItem('rr-account-token'),panelHidden:document.querySelector('#account-panel')?.classList.contains('hidden'),lobbyHidden:document.querySelector('#lobby')?.classList.contains('hidden')})`));
    await ev('document.querySelector("#btn-solo").click()');
    await waitFor('!document.querySelector("#lobby")?.classList.contains("hidden")', '大厅');
    if (mode !== 'race') {
      await ev('document.querySelector("#btn-lobby-mode").click()');
      await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="${mode}"]')`, '模式抽屉');
      await ev(`document.querySelector('#lobby-pick-body [data-mode="${mode}"]').click()`);
      await ev('(function(){const c=document.querySelector("#btn-lobby-pick-close");if(c)c.click();return 1})()');
    }
    await ev('document.querySelector("#btn-start-race").click()');
    await waitFor('!!window.__game', '游戏实例');
  };

  step = 'register';
  // ---- ① 注册页骨骼选角预览 ----
  await nap(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', '主菜单就绪', 60000);
  await ev('document.querySelector("#btn-solo").click()');
  const acOpen = await waitFor('!document.querySelector("#account-panel")?.classList.contains("hidden")', '账号面板', 12000).then(() => true).catch(() => false);
  if (acOpen) {
    await ev('(function(){const t=document.querySelector("[data-ac-tab=\\"register\\"]");if(t)t.click();return 1})()');
    await waitFor('!!document.querySelector("[data-ac=\\"char-stage\\"] canvas")', '选角 canvas', 12000);
    ok(await ev('!!document.querySelector("[data-ac=\\"char-stage\\"] canvas")'), '注册页有角色预览 canvas');
    ok(await ev('!!document.querySelector("[data-char-pick=\\"girl01\\"]")'), '注册页有角色选项');
    await shot('character_register.png');
    await ev('(function(){const c=document.querySelector("#account-panel [data-ac=\\"close\\"]");if(c)c.click();return 1})()');
  } else {
    ok(false, '账号面板可打开（无 token 时应弹登录）');
  }

  step = 'race';
  // ---- ② 竞速：坐姿驾驶 ----
  // 单人入口要过账号关：用真 token 注入 localStorage（serve-dist 的 /auth/session 404
  // 不会清 token，因为客户端只在 HTTP 400 才清），后面 boot 才能直接进大厅。
  const token = await ensureTestAccount('http://127.0.0.1:3000', '角色探针', 'sail123456');
  if (!token) throw new Error('拿不到测试账号 token（需要 3000 服务在跑）');
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '角色探针', token }) });
  await cdp('Page.reload', { ignoreCache: true });
  await nap(1500);
  await boot('race');
  await waitFor('!!window.__game?.characterRigs?.size', '角色 rig 表', 30000);
  await waitFor('[...window.__game.characterRigs.values()].some(r=>r.loaded)', '角色 GLB 加载', 30000);
  const raceState = await ev(`(function(){
    const g=window.__game, r=g.characterRigs.get(g.myId);
    return {loaded:!!r?.loaded, pose:r?.currentKey, parent:r?.root?.parent===g.localBoat?.modelRoot,
      clips:r?.actions?.size, anims:document.title?1:0};
  })()`);
  ok(raceState.loaded && raceState.parent, '竞速角色挂在驾驶座', raceState);
  ok(raceState.pose === 'sit', '竞速播放 sit 坐姿', raceState);
  ok(raceState.clips >= 10, '12 段动作映射齐全', raceState);
  await nap(800);
  await shot('character_race_seat.png');

  // ---- ②b 海草隐身切换角色：角色贴图必须始终是原版，不带船体的青白克隆材质 ----
  // 病根：CharacterRig.root 是 boat.modelRoot 的子节点，过去的船体材质遍历会连角色
  // 一起染成透明青白；下车后角色被搬出船体，船体再也找不到它还原，就成了永久白模。
  const stealthGuard = await ev(`(function(){
    const g=window.__game, r=g.characterRigs.get(g.myId), b=g.localBoat;
    const sig=()=>{
      const out=[];
      r.root.traverse(o=>{
        if(!o.isMesh)return;
        const ms=Array.isArray(o.material)?o.material:[o.material];
        for(const m of ms){ if(!m)continue;
          out.push([m.uuid.slice(0,8), m.color?.getHexString?.()||'',
            +(m.opacity??1).toFixed(3), !!m.transparent].join('/'));
        }
      });
      return out.join('|');
    };
    const before=sig();
    b.setStealth(1);
    const during=sig();
    const boatMats=b._kelpStealthMats?.length||0;
    // 模拟「隐身瞬间切角色」：直接把 rig 从船体摘到世界，和 #enterFootMode 同一动作。
    r.detachToWorld(0, 0.28, 0, 0, 2.1);
    const after=sig();
    const detached=r.root.parent===g.scene;
    b.setStealth(0);
    return {sameDuring:during===before, sameAfter:after===before, boatMats, detached,
      beforeLen:before.length, afterLen:after.length};
  })()`);
  ok(stealthGuard.boatMats > 0, '海草隐身确实改了船体材质（对照组）', stealthGuard);
  ok(stealthGuard.detached, '隐身中角色已切为下车态', stealthGuard);
  ok(stealthGuard.sameDuring, '海草隐身期间角色贴图保持不变', stealthGuard);
  ok(stealthGuard.sameAfter, '下车后角色仍是原版贴图（不是青白隐身白模）', stealthGuard);

  step = 'boss';
  // ---- ③ BOSS：船体耐久耗尽 → 下车近战 ----
  await cdp('Page.reload', { ignoreCache: true });
  await nap(1500);
  await boot('boss');
  await waitFor('!!window.__game?.bossMode', 'BOSS 模式');
  await waitFor('[...window.__game.characterRigs.values()].some(r=>r.loaded)', 'BOSS 角色 GLB 加载', 30000);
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
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId).onFoot === true', '切换下车', 20000);
  // 无敌必须立刻生效：waitFor 每 250ms 轮询一次，所以此时至少还剩 2.5 秒。
  // 艇毁光效是短生命特效（约 1 秒内散尽），也在切换瞬间抓，不能等 650ms 后。
  const switchState = await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    return {invuln:me.invuln,fx:b.footFx.length};
  })()`);
  ok(switchState.invuln >= 2.5, '艇毁切换瞬间获得 3 秒无敌', switchState.invuln);
  ok(switchState.fx > 0, '艇毁光效已生成', switchState.fx);
  await nap(650);
  // 隐藏是按游戏时间 0.35s 触发的；无头环境帧率不稳，不能靠墙钟 650ms 硬等。
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId).boat.group.visible === false', '赛艇隐藏', 8000);
  const footState = await ev(`(function(){
    const g=window.__game,b=g.bossMode,r=g.characterRigs.get(b.myId),me=b.players.get(b.myId);
    return {onFoot:me.onFoot, detached:r?.root?.parent===g.scene,
      boatHidden:me.boat.group.visible===false, boatHideT:me.boatHideT, boatVisible:me.boat.group.visible,
      invuln:me.invuln, camera:b.getFollowTarget()?.pos?.x === me.footPos.x, hud:b.hudData().onFoot,
      footScale:r?.root?.scale?.x};
  })()`);
  ok(footState.onFoot && footState.detached, '船体耐久耗尽后角色下车', footState);
  ok(Math.abs(footState.footScale - 2.1) < 0.001, '下车角色放大到 2.1', footState.footScale);
  ok(footState.hud === true, 'HUD 上报下车状态', footState);
  ok(footState.boatHidden, '赛艇被隐藏（艇毁消失）', footState);
  ok(footState.camera, '相机跟随目标切到角色', footState);
  ok(footState.invuln > 1.5, '无敌在 AoE 覆盖下仍持续', footState.invuln);
  // 用于触发艇毁的 cone hazard 已完成使命：不清掉会在后续测试里把角色打死。
  await ev('(function(){window.__game.bossMode.hazards.length=0;return 1})()');
  await nap(500);
  await shot('character_boss_foot.png');

  // ---- 移动连续性长窗口验收：用户反馈「走一段又从前面一点重复」----
  step = 'move-continuity';
  // 长窗口（2.5s+）会超出艇毁的 3 秒无敌：给角色持续无敌并回满血，
  // 让这段只验证移动本身，不被 BOSS 补刀打断（后续技能段会自行重置 invuln）。
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.alive=true; me.hp=100; me.invuln=999; me.respawn=0;
    // 移动段只验证移动：清掉场地障碍，避免角色贴着礁石滑行时位移方向
    // 合法地偏离按键方向，把「碰撞正常」误判成「移动方向错」。碰撞另有探针。
    if(b.arena){ b.arena.rocks.length=0; if(b.arena.solidProps) b.arena.solidProps.length=0; }
    return 1;
  })()`);
  // ① 确定性断言：剥后的 walk/run clip 里根骨水平位移幅度必须归零。
  // 减首帧只会把起点归零、幅度不变（walk 0.92m / run 1.68m），动画每循环
  // 身体就前窜再跳回 —— 这是「反复前进」的根因。修好幅度应为 0。
  const rootAmp = await ev(`(function(){
    const g=window.__game, r=g.characterRigs.get(g.myId);
    const out={};
    for(const k of ['walk','run']){
      const a=r?.actions?.get(k), clip=a?.getClip?.();
      let maxSpan=0;
      for(const t of (clip?.tracks||[])){
        if(!/(Hip|Hips|mixamorigHips|HIFER|position)/i.test(t.name)) continue;
        if(!/\\.position$/.test(t.name)) continue;
        const v=t.values; let mnx=1e9,mxx=-1e9,mnz=1e9,mxz=-1e9;
        for(let i=0;i<v.length;i+=3){mnx=Math.min(mnx,v[i]);mxx=Math.max(mxx,v[i]);mnz=Math.min(mnz,v[i+2]);mxz=Math.max(mxz,v[i+2]);}
        maxSpan=Math.max(maxSpan, mxx-mnx, mxz-mnz);
      }
      out[k]=+maxSpan.toFixed(4);
    }
    return out;
  })()`);
  ok(rootAmp.walk < 0.01 && rootAmp.run < 0.01,
    '动画 root motion 水平位移已归零（不再推身体循环前窜）', rootAmp);

  // ② 按住 W 2.5 秒逐帧采样：投影到初始前进方向必须单调、无回退。
  await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    b.input.codes.add(b.input.bindings['throttle']);
    window.__moveS=[]; window.__moveOn=true;
    const f=g.camera.position.clone(); g.camera.getWorldDirection(f); f.y=0; f.normalize();
    window.__moveDir={x:f.x,z:f.z};
    const tick=()=>{ if(!window.__moveOn)return;
      window.__moveS.push({x:me.footPos.x,z:me.footPos.z});
      requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    return 1;
  })()`);
  await nap(2500);
  const cont2 = await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    b.input.codes.delete(b.input.bindings['throttle']);
    const S=window.__moveS.slice(), d=window.__moveDir;
    window.__moveOn=false;
    const proj=S.map(p=>p.x*d.x+p.z*d.z);
    let back=0, maxJump=0;
    for(let i=1;i<proj.length;i++){
      const delta=proj[i]-proj[i-1];
      if(delta < -0.05) back++;
      maxJump=Math.max(maxJump,Math.abs(delta));
    }
    const start=proj[0]||0, end=proj[proj.length-1]||0;
    return {frames:S.length, back, maxJump:+maxJump.toFixed(3), net:+(end-start).toFixed(3),
      stopX:me.footPos.x, stopZ:me.footPos.z};
  })()`);
  ok(cont2.net > 3, '按住 W 2.5s 沿初始方向持续前进（净位移>3m）', cont2);
  ok(cont2.back === 0, '全程无回退跳变（不再「走一段又重复」）', cont2);
  ok(cont2.maxJump < 1.2, '逐帧位移平滑（无瞬移，最大帧跳<1.2m）', cont2);
  await nap(500);
  const stopped = await ev(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return {x:me.footPos.x,z:me.footPos.z};
  })()`);
  const drift = Math.hypot(stopped.x-cont2.stopX, stopped.z-cont2.stopZ);
  ok(drift < 0.05, '松开方向键立即停止（无惯性滑行）', {drift});

  // 移动方向：和 driveBoat() 完全同一套口径。
  // Input.throttle/steer 走 codes（存 KeyboardEvent.code，如 KeyW），不是 keys（小写 e.key）。
  // 从 bindings 动态取 code，顺带验证「跟随玩家改键」。
  // 屏幕上方 = 相机水平前向 f；屏幕左 = (fz, -fx)，与 BossMode.driveBoat() 的映射一致。
  // 注意：相机跟着人物转，长窗口里「屏幕左」本身会转，所以必须逐帧拿当帧相机前向核对，
  // 不能用「起点相机朝向」去套 600ms 的总位移（那样会把正常的跟随反馈误判成斜着走）。
  const moveDir = async (action, label) => {
    const start = await ev(`(function(){
      const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
      const f=g.camera.position.clone(); g.camera.getWorldDirection(f); f.y=0; f.normalize();
      const code=b.input.bindings['${action}'];
      b.input.codes.add(code);
      window.__samples=[]; window.__sampling=true;
      const tick=()=>{
        if(!window.__sampling) return;
        const v=g.camera.position.clone(); g.camera.getWorldDirection(v); v.y=0; v.normalize();
        window.__samples.push({x:me.footPos.x,z:me.footPos.z,fx:v.x,fz:v.z,th:b.input.throttle,st:b.input.steer});
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return {x:me.footPos.x,z:me.footPos.z,fx:f.x,fz:f.z,frozen:b.input.frozen,code};
    })()`);
    await nap(600);
    const snapshot = await ev(`(function(){
      window.__sampling=false;
      const b=window.__game.bossMode;
      const c=b.input.bindings['${action}'];
      b.input.codes.delete(c);
      const me=b.players.get(b.myId), r=b.charRigs.get(b.myId);
      return {samples:window.__samples.slice(-40), pose:r?.currentKey, base:r?.basePose,
        speed:r?.speed, ts:r?.current?.timeScale,
        sync:Math.abs(me.boat.pos.x-me.footPos.x)<0.01 && Math.abs(me.boat.pos.z-me.footPos.z)<0.01};
    })()`);
    const samples = snapshot.samples;
    ok(snapshot.sync, '赛艇隐藏后逻辑位置同步到角色（BOSS 不再打原船位）', snapshot.sync);
    ok(snapshot.base === 'run' && snapshot.speed > 2, '奔跑步频按实速匹配（不再滑步）', {base:snapshot.base, speed:snapshot.speed, pose:snapshot.pose});
    const dots = [];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1], b = samples[i];
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      if (len < 0.01 || (Math.abs(b.th) < 0.01 && Math.abs(b.st) < 0.01)) continue;
      // 与 driveBoat() 同一公式：mx = fx*throttle + fz*steer, mz = fz*throttle - fx*steer
      const ex = a.fx * b.th + a.fz * b.st;
      const ez = a.fz * b.th - a.fx * b.st;
      const el = Math.hypot(ex, ez) || 1;
      dots.push((dx * ex + dz * ez) / (len * el));
    }
    const avg = dots.length ? dots.reduce((s, v) => s + v, 0) / dots.length : 0;
    const end = samples[samples.length - 1] || start;
    const total = Math.hypot(end.x - start.x, end.z - start.z);
    ok(total > 0.4, label + ' 角色独立移动（绑定键 ' + start.code + '）', {start, end, total});
    ok(dots.length >= 2 && avg > 0.9, label + ' 每帧位移方向同赛艇（相机水平前向映射）', {avg, n: dots.length});
    return {start, end, total, avg};
  };
  await moveDir('throttle', 'W');
  await moveDir('left', 'A');
  // 空格跳跃仍走固定功能键 keys；保持原注入方式。
  await ev('(function(){window.__game.bossMode.input.keys.add(" ");return 1})()');
  const jumpY = await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId).footY > 0.35', '跳跃', 5000)
    .then(() => ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).footY')).catch(() => 0);
  ok(jumpY > 0.35, '空格触发跳跃', jumpY);
  await ev('(function(){window.__game.bossMode.input.keys.delete(" ");return 1})()');

  // 按 K 用大招打 BOSS
  const hpBeforeSkill = await ev('window.__game.bossMode.boss.hp');
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    b.boss.pos.x=me.footPos.x+2; b.boss.pos.z=me.footPos.z+2;
    b.input.keys.add('k');
    return 1;
  })()`);
  await nap(1300);
  const hpAfterSkill = await ev('window.__game.bossMode.boss.hp');
  const skillCd = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).footSkillCd');
  ok(hpAfterSkill < hpBeforeSkill && skillCd > 0, 'K 键技能造成伤害与冷却', {hpBeforeSkill,hpAfterSkill,skillCd});
  await ev('(function(){window.__game.bossMode.input.keys.delete("k");return 1})()');

  // 按 J 用人物普攻打 BOSS
  const hpBefore = await ev('window.__game.bossMode.boss.hp');
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    b.boss.pos.x=me.footPos.x+2; b.boss.pos.z=me.footPos.z+2;
    b.input.keys.add('j');
    return 1;
  })()`);
  // 伤害在动作中段结算；无头降帧时固定 700ms 可能还没到，等实际掉血。
  let hpAfter = hpBefore;
  try {
    await waitFor(`window.__game.bossMode.boss.hp < ${hpBefore}`, 'J 攻击结算', 6000);
    hpAfter = await ev('window.__game.bossMode.boss.hp');
  } catch {}
  const jAfter = await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    return {alive:me.alive,footCd:b.footCd,pending:me.pendingAttack?.dmg||0,
      dist:Math.hypot(me.footPos.x-b.boss.pos.x,me.footPos.z-b.boss.pos.z)};
  })()`);
  ok(hpAfter < hpBefore, '下车后 J 键人物攻击造成伤害', { hpBefore, hpAfter, jAfter });
  await ev('window.__game.bossMode.input.keys.delete("j")');

  // ---- ④ 下车六招技能：剑尖/身前起点、骨骼动作、冷却、无敌、跃起躲技能 ----
  step = 'hero-skills';
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    // 复活兜底：前序测试若被 BOSS 补刀致死，这里恢复存活并清掉 death 的 hold 动作。
    // 技能测试期间锁无敌：BOSS 自带技能会随机打断挥剑动画（受击优先是正确行为）。
    me.alive=true; me.hp=100; me.invuln=30; me.respawn=0; me.deathHit=null;
    me.footJumpCd=0; me.footY=0.28; me.footVy=0;
    me.boat.sinkTimer=0; me.boat.stunTimer=0;
    const r=b.charRigs.get(b.myId);
    if(r){ r.onceAction=null; r.onceHold=false; r.play('walk',{fade:0.1}); }
    // 清掉切换前注入的持续 AoE：受击动画会合法覆盖挥剑动作，干扰骨骼断言。
    b.hazards.length = 0;
    for(const s of b.heroSkills) s.cdLeft=0;
    b.input.skillMode=true;
    return 1;
  })()`);
  const skillInit = await ev(`(function(){const b=window.__game.bossMode;return {n:b.heroSkills.length,keys:b.heroSkills.map(s=>s.key),cds:b.heroSkills.map(s=>s.cdLeft)}})()`);
  ok(skillInit.n===6 && skillInit.keys.join('')==='123456', '六招技能已注册 1-6', skillInit);

  // ---- 施法站定：整段骨骼动作期间按方向键不位移，动作结束后恢复 ----
  // 旧口径 castLock 只到「最后一刀+0.18s」，Blender 片段尾部 1~2s 还能 WASD 滑步。
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), r=b.charRigs.get(b.myId);
    b.hazards.length=0;
    me.alive=true; me.hp=100; me.invuln=30; me.footY=0.28; me.footVy=0;
    if(r){ r.onceAction=null; r.onceHold=false; }
    // 2 键 range=18 且 frontOnly：BOSS 必须放在 18m 内、正前方，否则技能直接放空不进锁。
    // 同时每帧把 BOSS 钉在 8m 外，避免阻挡圈把角色合法推开误判成「锁失败」。
    b.boss.pos.x=me.footPos.x+8; b.boss.pos.z=me.footPos.z;
    me.footHeading=Math.atan2(8,0);
    b.heroSkills.find(s=>s.key==='2').cdLeft=0;
    window.__lockStart={x:me.footPos.x,z:me.footPos.z};
    window.__lockSamples=[]; window.__lockOn=true; window.__lockHoldBoss=true;
    const tick=()=>{
      if(!window.__lockOn)return;
      if(window.__lockHoldBoss){ b.boss.pos.x=window.__lockStart.x+8; b.boss.pos.z=window.__lockStart.z; }
      window.__lockSamples.push({x:me.footPos.x,z:me.footPos.z,
        lock:+(me.castLockT||0).toFixed(3), once:!!r?.onceAction});
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    b.input.keys.add('2');
    b.input.codes.add(b.input.bindings['throttle']);
    return 1;
  })()`);
  await nap(160);
  await ev(`window.__game.bossMode.input.keys.delete('2')`);
  await waitFor('(window.__game.bossMode.players.get(window.__game.bossMode.myId).castLockT||0) <= 0', '施法动作结束', 10000);
  // 解除锁定后把 BOSS / 障碍挪开，单独验证「W 恢复移动」不被阻挡圈误判。
  await ev(`(function(){
    window.__lockHoldBoss=false;
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    b.boss.pos.x=me.footPos.x+40; b.boss.pos.z=me.footPos.z+40;
    if(b.arena){ b.arena.rocks.length=0; if(b.arena.solidProps) b.arena.solidProps.length=0; }
    return 1;
  })()`);
  await nap(500);
  const lockCheck = await ev(`(function(){
    window.__lockOn=false;
    window.__game.bossMode.input.codes.delete(window.__game.bossMode.input.bindings['throttle']);
    const S=window.__lockSamples||[], s=window.__lockStart||{x:0,z:0};
    const locked=S.filter(v=>v.lock>0);
    let maxLocked=0;
    for(const v of locked) maxLocked=Math.max(maxLocked, Math.hypot(v.x-s.x,v.z-s.z));
    const tail=S.slice(-8);
    let tailMove=0;
    if(tail.length) tailMove=Math.hypot(tail[tail.length-1].x-tail[0].x, tail[tail.length-1].z-tail[0].z);
    return {frames:S.length, lockedFrames:locked.length, maxLocked:+maxLocked.toFixed(3),
      tailMove:+tailMove.toFixed(3), onceFrames:S.filter(v=>v.once).length};
  })()`);
  ok(lockCheck.lockedFrames > 10 && lockCheck.onceFrames > 10, '技能进入骨骼动作 + 移动锁窗口', lockCheck);
  ok(lockCheck.maxLocked < 0.05, '骨骼动作期间按住 W 不位移', lockCheck);
  ok(lockCheck.tailMove > 0.1, '动作结束后 W 恢复移动', lockCheck);

  const castSkill = async (key, settle = 220) => {
    await ev(`(function(){
      const b=window.__game.bossMode,me=b.players.get(b.myId);
      b.boss.pos.x=me.footPos.x+5; b.boss.pos.z=me.footPos.z+1;
      b.input.keys.add('${key}');
      return 1;
    })()`);
    await nap(settle);
    await ev(`window.__game.bossMode.input.keys.delete('${key}')`);
    return ev(`(function(){
      const b=window.__game.bossMode,r=b.charRigs.get(b.myId),me=b.players.get(b.myId),f=b.lastHeroFx;
      const tip=r?.getSwordTip?.(new (r.root.position.constructor)());
      return {fx:f, cd:b.heroSkills.find(s=>s.key==='${key}')?.cdLeft||0,
        once:r?.onceAction?.getClip?.()?.name||'', pose:r?.currentKey||'', sword:!!r?.sword,
        tip:tip?{x:tip.x,y:tip.y,z:tip.z}:null, footY:me.footY, invuln:me.invuln, hp:b.boss.hp};
    })()`);
  };

  const s1 = await castSkill('1');
  ok(s1.fx?.id==='moonSlash' && s1.fx.type==='melee', '1 键月牙斩触发', s1.fx);
  ok(s1.cd > 0, '1 键冷却已启动', s1.cd);
  ok(s1.once==='attack_hand_sword' || s1.pose==='attackSword', '近战播放挥剑骨骼动作', {once:s1.once,pose:s1.pose});
  ok(s1.sword, '黑曜石剑已挂到右手骨骼');
  const tipD = (s1.fx?.tipAtCast) ? Math.hypot(s1.fx.origin.x-s1.fx.tipAtCast.x, s1.fx.origin.y-s1.fx.tipAtCast.y, s1.fx.origin.z-s1.fx.tipAtCast.z) : 999;
  ok(tipD < 0.001, '近战特效起点=释放瞬间剑尖世界坐标', {origin:s1.fx?.origin, tipAtCast:s1.fx?.tipAtCast, d:tipD});
  const handD = (s1.fx?.tipAtCast && s1.fx?.handAtCast)
    ? Math.hypot(s1.fx.tipAtCast.x-s1.fx.handAtCast.x, s1.fx.tipAtCast.y-s1.fx.handAtCast.y, s1.fx.tipAtCast.z-s1.fx.handAtCast.z) : 0;
  ok(handD > 0.3, '特效取自剑尖而非右手骨骼（确认剑真的参与）', handD);
  ok(s1.fx?.jump === true, '技能释放自动跃起', {jump:s1.fx?.jump, footY:s1.footY});
  await shot('character_skill_moon.png');

  const s3 = await castSkill('3');
  ok(s3.fx?.id==='fireBall' && s3.fx.type==='ranged', '3 键炎火球触发', s3.fx);
  const expX = s3.fx.me.x + Math.sin(s3.fx.me.heading) * 0.9;
  const expZ = s3.fx.me.z + Math.cos(s3.fx.me.heading) * 0.9;
  const frontD = Math.hypot(s3.fx.origin.x-expX, s3.fx.origin.z-expZ);
  ok(frontD < 0.05, '远程特效起点=角色身前 0.9m', {origin:s3.fx.origin, expected:{x:expX,z:expZ}, d:frontD});
  ok(Math.abs(s3.fx.origin.y-(s3.fx.me.y+1.2)) < 0.05, '远程特效起点=胸高', s3.fx.origin.y);
  ok(Math.hypot(s3.fx.hit.x-s3.fx.boss.x, s3.fx.hit.z-s3.fx.boss.z) < 0.01, '远程命中点落在 BOSS 身上', s3.fx.hit);

  const s5 = await castSkill('5');
  // invuln 每帧按 dt 递减，220ms 后读到的是剩余值（1.2→约 0.98）。
  ok(s5.fx?.invuln >= 1.2 && s5.invuln > 0.6, '5 号技能释放时无敌', {invuln:s5.invuln, cfg:s5.fx?.invuln});
  const s6 = await castSkill('6');
  ok(s6.fx?.invuln >= 0.8 && s6.invuln > 0.4, '6 号技能释放时无敌', {invuln:s6.invuln, cfg:s6.fx?.invuln});

  const bar = await ev(`(function(){const b=document.querySelector('#hero-skill-bar');return {hidden:b?.classList.contains('hidden'),slots:b?.querySelectorAll('.hs-slot').length,icons:b?.querySelectorAll('.hs-ico img').length}})()`);
  // 2026-12-14：格数从 6 变 8（6 招 + Shift 闪避 + 第七格大招），图标现在优先用
  // /icons/skills/** 真图、缺素材才回落程序化 canvas，所以只校验「每格都有图」。
  ok(!bar.hidden && bar.slots === 8 && bar.icons === 8, '技能栏 8 格（6 招 + 闪避 + 大招）都有图标', bar);
  const slotState = await ev(`(function(){
    const h=document.querySelector('#hud'),s=document.querySelector('#item-slots');
    return {cls:h?.classList.contains('hero-on-foot'), display:s?getComputedStyle(s).display:'none'};
  })()`);
  ok(slotState.cls && slotState.display==='none', '下车后道具槽让位给技能槽', slotState);

  // 用这个 cone 的 hitCd 精确判定是否命中角色：BOSS 自己的激光/追踪弹本就
  // 躲不掉，拿 hp 判断会被别的技能误伤干扰。空中 footY>0.83 时 cone 应跳过角色。
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    me.hp=100; me.invuln=0; me.footY=2.0; me.footVy=0;
    b.hazards.push({skill:{kind:'cone',damage:20,range:34,angle:70,visual:'fire'},
      info:{x:me.footPos.x,z:me.footPos.z,heading:0},t:0,next:0,hitCd:new Map(),_probe:1});
    return 1;
  })()`);
  await nap(260);
  const air = await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    const hz=b.hazards.find(h=>h._probe);
    const hit=!!(hz&&hz.hitCd.has(me.id));
    const footY=me.footY;
    if(hz) hz._done=1;
    return {hit, footY};
  })()`);
  await ev('(function(){const b=window.__game.bossMode;const i=b.hazards.findIndex(h=>h._probe);if(i>=0)b.hazards.splice(i,1);return 1})()');
  ok(!air.hit, '跃起后躲掉 BOSS 贴地技能（cone 未命中）', air);

  // ---- BOSS 受击状态条：冰封 / 中毒 / 虚弱 / 沉默 / 重伤 / 挑飞（血条下方 chip）----
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.alive=true; me.invuln=99; b.hazards.length=0;
    b.bossStatus.frozen=2; b.bossStatus.poison=3;
    b.bossStatus.vulnerable=4; b.bossStatus.silence=3;
    b.bossStatus.heavyWound=3; b.bossStatus.launch=1.4;
    b.boss.freeze(2); b.boss.heavyWound(3); b.boss.launch(1.4, 5);
    return 1;
  })()`);
  await nap(140);
  const bossChip = await ev(`(function(){
    const b=window.__game.bossMode;
    const d=(b.hudData().boss.debuffs)||[];
    const el=document.querySelector('#boss-debuffs');
    return {keys:d.map(x=>x.key), labels:d.map(x=>x.label),
      dom:el?.querySelectorAll('.boss-debuff').length||0,
      hidden:!!el?.classList.contains('hidden'), frozenT:+(b.boss.frozenT||0).toFixed(2),
      woundT:+(b.boss.heavyWoundT||0).toFixed(2), launchT:+(b.boss.launchT||0).toFixed(2),
      launchH:+(b.boss.launchHeight||0).toFixed(2),
      clips:['fd_heavy_wound','fd_launch'].filter(k=>!!(b.boss.actions||{})[k]),
      tilt:+(b.boss.model?.rotation?.x||0).toFixed(2),
      text:(el?.textContent||'').slice(0,80)};
  })()`);
  ok(['frozen','poison','vulnerable','silence','heavyWound','launch']
    .every(k=>bossChip.keys.includes(k)),
    '六种受击状态都进入 BOSS 状态条数据', bossChip);
  ok(bossChip.dom >= 6 && !bossChip.hidden, '血条下方渲染 6 个状态 chip', bossChip);
  ok(bossChip.clips.length === 2, '火龙已合并重伤/挑飞两条新骨骼 clip', bossChip);
  ok(bossChip.frozenT > 1.5, 'Boss.freeze 冰壳计时生效', bossChip);
  ok(bossChip.woundT > 2.5 && bossChip.launchT > 1.1 && bossChip.launchH >= 5,
    '重伤新形态与挑飞离地计时生效', bossChip);
  ok(bossChip.tilt < -0.08, '挑飞时机体确实后仰，不只是整体上升', bossChip);

  ok(errors.length === 0, '无未捕获页面异常', errors.slice(0, 3));
} catch (err) {
  failures++;
  console.error('PROBE ERROR @' + step, err?.message || err);
  console.error('page errors:', errors.slice(0, 5));
} finally {
  console.log(`${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
  try { ws?.close(); } catch {}
  try { child?.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
  process.exitCode = failures ? 1 : 0;
}
