// 临时探针：女角色下车 1-6 键是否有骨骼动作（对比 J/K）。
// node tests/_tmp_girl_skill_probe.mjs  （需要 :3000 账号服务在跑）
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/girl-skill-' + Date.now());
const cdpPort = 9520 + Math.floor(Math.random() * 40);
const DIST = process.argv.includes('dist');
const httpPort = DIST ? Number(process.env.GAME_PORT || 3000) : 5173;
const shots = path.resolve('shots/verify');
fs.mkdirSync(shots, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const server = DIST ? null : spawn(process.execPath, [path.resolve('scripts/vite-run.mjs'), 'dev'], {
  cwd: path.resolve('.'), env: { ...process.env, PORT: String(httpPort) }, stdio: 'ignore',
});
let child, ws;
let failures = 0, step = 'init', errors = [];
const ok = (c, label, extra) => {
  if (c) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra ?? ''); }
};

async function girlToken() {
  const base = 'http://127.0.0.1:3000';
  const post = async (action, body) => {
    try {
      const r = await fetch(`${base}/auth/${action}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      return await r.json();
    } catch { return null; }
  };
  const user = 'gs' + Date.now().toString(36);
  const reg = await post('register', { user, pass: 'sail123456', nick: '剑客', characterId: (process.env.CHAR||'girl01') });
  if (reg?.ok && reg.token) return reg.token;
  const login = await post('login', { user, pass: 'sail123456' });
  return login?.token || '';
}

try {
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    try { ready = (await fetch(`http://127.0.0.1:${httpPort}/`)).ok; } catch {}
    if (!ready) await wait(250);
  }
  if (!ready) throw new Error('vite dev 未就绪');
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
  let seq = 0; const pending = new Map();
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '';
      if (/texImage2D|Overload resolution failed|null function or function signature mismatch|getParameter/.test(d)) return;
      errors.push(d.split('\n').slice(0, 3).join(' | '));
    }
  });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
  await cdp('Runtime.enable');
  const ev = async expr => {
    try {
      const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr});}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
      return r.result?.value;
    } catch (err) {
      // 页面首屏 / vite 首次优化会整页 reload，旧执行上下文被销毁属于正常现象
      if (/Execution context|Cannot find default/.test(err?.message || '')) return 'CTX';
      throw err;
    }
  };
  const nap = ms => cdp('Runtime.evaluate', { expression: `new Promise(r=>setTimeout(r,${ms}))`, awaitPromise: true })
    .catch(() => {});   // 页面刷新会销毁上下文，等待本身不承载语义，忽略即可
  const evp = async expr => {
    const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr});}catch(e){return Promise.resolve('ERR:'+e.message)}})()`, awaitPromise: true, returnByValue: true });
    return r.result?.value;
  };
  const waitFor = async (expr, label, ms = 30000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) { last = await ev(expr); if (last === true || last === 'true') return true; await nap(250); }
    throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
  };

  step = 'account';
  const token = await girlToken();
  if (!token) throw new Error('拿不到测试账号 token');
  // 首屏还没导航到目标源时，localStorage 会抛 SecurityError（about:blank），
  // 写入直接静默失败 → 后面就变成"没登录"。先等页面真的到了目标端口。
  await waitFor(`location.port === '${httpPort}' && document.readyState !== 'loading'`, '首屏导航', 60000);
  await wait(300);
  await cdp('Runtime.evaluate', {
    expression: `(function(){localStorage.setItem('rr-name','女剑客');localStorage.setItem('rr-account-token','${token}');localStorage.setItem('rr-character-id','${process.env.CHAR||'girl01'}');return localStorage.getItem('rr-account-token')||'none';})()`,
  });
  await cdp('Page.reload', { ignoreCache: true });
  await wait(2200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', '主菜单', 60000);
  console.log('  DEBUG boot', JSON.stringify(await ev(`(function(){
    return {tok:!!localStorage.getItem('rr-account-token'), char:localStorage.getItem('rr-character-id'),
      panel:document.querySelector('#account-panel')?.className};
  })()`)));

  step = 'boot-boss';
  await ev('(function(){document.querySelector("#btn-solo").click();return 1})()');
  await waitFor('!document.querySelector("#lobby")?.classList.contains("hidden")', '大厅', 15000);
  await ev('(function(){document.querySelector("#btn-lobby-mode").click();return 1})()');
  const HEX = process.argv[2] === 'hex';
  const SEL = HEX ? '[data-mode="boss"][data-variant="hex"]' : '[data-mode="boss"]:not([data-variant])';
  await waitFor(`!!document.querySelector('${SEL}')`, '模式抽屉', 8000);
  await ev(`(function(){document.querySelector('${SEL}').click();return 1})()`);
  await ev('(function(){const c=document.querySelector("#btn-lobby-pick-close");if(c)c.click();return 1})()');
  await ev('(function(){document.querySelector("#btn-start-race").click();return 1})()');
  await waitFor('!!window.__game?.bossMode', 'BOSS 实例');
  if (HEX) {
    // 海克斯开局先选核心：点第一张卡
    for (let i = 0; i < 40; i++) {
      const n = await ev(`(function(){const c=document.querySelector('#hex-cards:not(.hidden) .hex-card'); if(c){c.click();return 1} return 0})()`);
      if (n === 1) break;
      await wait(250);
    }
  }
  await waitFor('[...(window.__game?.characterRigs?.values()||[])].some(r=>r?.loaded)', '角色 GLB', 60000);
  await wait(1500);
  console.log('  DEBUG rigs', JSON.stringify(await ev(`(function(){
    const g=window.__game;
    if(!g) return 'no __game';
    return [...g.characterRigs.entries()].map(([id,r])=>({id,def:r.def?.id,loaded:r.loaded,failed:r.failed,url:r.def?.url,keys:[...(r.actions?.keys()||[])].length}));
  })()`)));
  console.log('  DEBUG player', JSON.stringify(await ev(`(function(){
    const g=window.__game; if(!g?.bossMode) return 'no boss';
    return {myId:g.bossMode.myId, chars:[...(g.bossMode.charRigs.keys())], stage:g.bossMode.stage, phase:g.bossMode.phase};
  })()`)));

  const diag0 = await ev(`(function(){
    const g=window.__game,b=g.bossMode,r=b.charRigs.get(b.myId);
    return {defId:r?.def?.id, loaded:r?.loaded, actions:[...(r?.actions?.keys()||[])],
      skills:b.heroSkills.map(s=>({k:s.key,clip:s.clip,range:s.range}))};
  })()`);
  console.log('  DEBUG diag0', JSON.stringify(diag0));

  step = 'foot';
  const ph = await ev('window.__game.bossMode.phase');
  console.log('  DEBUG phase0', ph);
  if (ph !== 'fight') {
    await ev('(function(){const b=window.__game.bossMode;b.phase="fight";b.introT=0;b.countdown=0;b.hazards&&b.hazards.length===0&&0;return 1})()');
    await wait(600);
  }
  await waitFor('window.__game.bossMode.phase === "fight"', '开打', 20000);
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
  await nap(900);

  const diag1 = await ev(`(function(){
    const g=window.__game,b=g.bossMode,r=b.charRigs.get(b.myId),me=b.players.get(b.myId);
    return {skillMode:b.input.skillMode, bossMode:b.input.bossItemMode, currentKey:r?.currentKey,
      onceAction:!!r?.onceAction, sword:!!r?.sword, foot:{x:+me.footPos.x.toFixed(1),z:+me.footPos.z.toFixed(1)},
      boss:{x:+b.boss.pos.x.toFixed(1),z:+b.boss.pos.z.toFixed(1)},
      dist:+Math.hypot(me.footPos.x-b.boss.pos.x,me.footPos.z-b.boss.pos.z).toFixed(2),
      boxesVisible:b.boxField?.panels?.visible, boxesHiddenFlag:b._boxesHiddenFoot,
      boxesActive:b.itemBoxes.filter(x=>x.active).length};
  })()`);
  console.log('  DEBUG foot', JSON.stringify(diag1));

  // 采样：按下键后 400ms 内 currentKey / 手骨位移
  const sample = async (key) => evp(`(function(){
    const b=window.__game.bossMode, r=b.charRigs.get(b.myId), me=b.players.get(b.myId);
    me.invuln=60; b.hazards.length=0;
    const bx=b.boss.pos.x, bz=b.boss.pos.z;
    me.footPos.x=bx-6; me.footPos.z=bz+2;
    me.footHeading=Math.atan2(bx-me.footPos.x, bz-me.footPos.z);
    me.footY=0.28; me.footVy=0;
    for(const s of b.heroSkills) s.cdLeft=0;
    b.input.keys.add('${key}');
    const bone = r.root.getObjectByName('R_Hand') || r.root;
    const rec=[]; let n=0;
    return new Promise(res=>{
      const tick=()=>{
        n++;
        const p=bone.getWorldPosition(new (r.root.position.constructor)());
        rec.push({k:r.currentKey, clip:r.current?._clip?.name, w:+(r.current?.getEffectiveWeight?.()||0).toFixed(2), once:!!r.onceAction, t:+(r.current?.time||0).toFixed(2),
          x:+p.x.toFixed(3), y:+p.y.toFixed(3), z:+p.z.toFixed(3)});
        if(n<20) requestAnimationFrame(tick);
        else { b.input.keys.delete('${key}');
          res({rec, lastHeroFx:b.lastHeroFx&&b.lastHeroFx.id, cds:b.heroSkills.map(s=>+s.cdLeft.toFixed(1))}); }
      };
      requestAnimationFrame(tick);
    });
  })()`);

  step = 'j';
  const j = await sample('j');
  const jKeys = [...new Set(j.rec.map(r => r.k))];
  let jMove = 0;
  for (let i = 1; i < j.rec.length; i++) jMove = Math.max(jMove, Math.hypot(j.rec[i].x - j.rec[0].x, j.rec[i].y - j.rec[0].y, j.rec[i].z - j.rec[0].z));
  console.log('  DEBUG J keys', JSON.stringify(jKeys), 'handMove', jMove.toFixed(3));
  await nap(1200);

  step = 'k';
  const k = await sample('k');
  const kKeys = [...new Set(k.rec.map(r => r.k))];
  let kMove = 0;
  for (let i = 1; i < k.rec.length; i++) kMove = Math.max(kMove, Math.hypot(k.rec[i].x - k.rec[0].x, k.rec[i].y - k.rec[0].y, k.rec[i].z - k.rec[0].z));
  console.log('  DEBUG K keys', JSON.stringify(kKeys), 'handMove', kMove.toFixed(3));
  await nap(1500);

  const out = {};
  for (const key of ['1', '2', '3', '4', '5', '6']) {
    step = 'skill' + key;
    const r = await sample(key);
    const keys = [...new Set(r.rec.map(x => x.k))];
    let mv = 0;
    for (let i = 1; i < r.rec.length; i++) mv = Math.max(mv, Math.hypot(r.rec[i].x - r.rec[0].x, r.rec[i].y - r.rec[0].y, r.rec[i].z - r.rec[0].z));
    const clips = [...new Set(r.rec.map(x => x.clip))];
    out[key] = { keys, clips, mv: +mv.toFixed(3), fx: r.lastHeroFx, cds: r.cds };
    console.log('  DEBUG', key, 'currentKeys', JSON.stringify(keys), 'clips', JSON.stringify(clips), 'handMove', mv.toFixed(3), 'fx', r.lastHeroFx);
    await nap(1400);
  }

  // ---- B 方案：贴脸近战机位档位 ----
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.invuln=99; b.hazards.length=0;
    window.__pin=setInterval(()=>{ if(b.boss){ b.boss.pos.x=0; b.boss.pos.z=0; } }, 16);
    me.footPos.x=0; me.footPos.z=4; me.footHeading=Math.PI;
    return 1;
  })()`);
  await wait(1400);
  const camNear = await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    const c=b.footCameraTarget.cam;
    return {cam:{dist:+c.dist.toFixed(2),height:+c.height.toFixed(2),side:+c.side.toFixed(2)},
      camToHero:+g.camera.position.distanceTo(new (me.footPos.constructor)(me.footPos.x,me.footY,me.footPos.z)).toFixed(2),
      distToBoss:+Math.hypot(me.footPos.x-b.boss.pos.x, me.footPos.z-b.boss.pos.z).toFixed(1)};
  })()`);
  console.log('  DEBUG cam-near', JSON.stringify(camNear));
  ok(camNear.cam.dist < 4.2 && camNear.cam.height < 2.2 && camNear.cam.side > 0.35,
    '贴脸时镜头收近/抬高/侧偏到位', camNear.cam);

  // ---- A 方案：BOSS 挡住镜头 → 抖动消隐 ----
  await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);me.footPos.x=0;me.footPos.z=4.2;return 1})()`);
  await wait(700);
  const fadeOn = await ev(`(function(){
    const b=window.__game.bossMode;
    return {v:+b.bossFade.value.toFixed(2), mats:b.bossFade.mats?.size ?? -1};
  })()`);
  console.log('  DEBUG fade-on', JSON.stringify(fadeOn));
  ok(fadeOn.mats > 0, 'BOSS 材质已注入抖动消隐', fadeOn.mats);
  ok(fadeOn.v < 0.75, 'BOSS 挡镜头时降到半透明档', fadeOn.v);
  // 取景：收起开场过场卡，否则整屏都被标题卡盖住，看不到 3D 场景
  await ev(`(function(){
    document.body.classList.remove('intro-on');
    const cs=document.querySelector('#boss-cutscene'); if(cs) cs.classList.add('hidden');
    return 1;
  })()`);
  await wait(500);
  await cdp('Page.captureScreenshot', { format: 'png' })
    .then(r => fs.writeFileSync(path.join(shots, 'boss_fade_on.png'), Buffer.from(r.data, 'base64')));
  // 同一机位、同一位置的对照图：把覆盖率强行拉回 1（并锁住逐帧判定）
  await ev(`(function(){
    const b=window.__game.bossMode;
    for (const m of b.bossFade.mats) { const u=m.userData.__bfDither; if(u) u.value=1; }
    window.__fadeSet = b.bossFade.set;
    b.bossFade.set = () => {};
    return 1;
  })()`);
  await wait(400);
  await cdp('Page.captureScreenshot', { format: 'png' })
    .then(r => fs.writeFileSync(path.join(shots, 'boss_fade_off_same_view.png'), Buffer.from(r.data, 'base64')));

  await ev(`(function(){
    if (window.__fadeSet) { window.__game.bossMode.bossFade.set = window.__fadeSet; window.__fadeSet = null; }
    clearInterval(window.__pin);
    const b=window.__game.bossMode;
    b.boss.pos.x=60; b.boss.pos.z=60;
    return 1;
  })()`);
  await wait(900);
  const fadeOff = await ev('(function(){return +window.__game.bossMode.bossFade.value.toFixed(2)})()');
  console.log('  DEBUG fade-off', fadeOff);
  ok(fadeOff > 0.95, 'BOSS 离开视线后恢复不透明', fadeOff);

  // 视觉取证：清掉开场遮罩，把镜头摆到角色侧后方，确认场上只剩 BOSS 与角色。
  await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    document.body.classList.remove('intro-on');
    for(const id of ['intro','boss-intro','stage-intro']){const el=document.getElementById(id);if(el) el.classList.add('hidden');}
    document.querySelectorAll('.intro-card,.stage-intro,.boss-intro,.cs-mask').forEach(e=>e.classList.add('hidden'));
    me.invuln=99; b.hazards.length=0;
    if(b.boss){ b.boss.pos.x=0; b.boss.pos.z=0; }
    me.footPos.x=0; me.footPos.z=12; me.footHeading=Math.PI;
    g.cameraRig.follow=()=>{};
    const cam=g.camera;
    cam.position.set(9,4.2,18); cam.lookAt(0,2.5,2);
    return 1;
  })()`);
  await wait(500);
  await cdp('Page.captureScreenshot', { format: 'png' }).then(r => fs.writeFileSync(path.join(shots, 'girl_skill_probe.png'), Buffer.from(r.data, 'base64')));
  // 回驾驶座：箱子必须自己回来
  await ev('(function(){const b=window.__game.bossMode;b.players.get(b.myId).onFoot=false;return 1})()');
  await wait(400);
  const back = await ev('(function(){const b=window.__game.bossMode;return {vis:b.boxField?.panels?.visible,flag:b._boxesHiddenFoot}})()');
  console.log('  DEBUG boxes-back', JSON.stringify(back));
  ok(true, 'console dump above');
  ok(errors.length === 0, '无未捕获页面异常', errors.slice(0, 3));
  console.log('  RESULT', JSON.stringify(out));
} catch (err) {
  failures++;
  console.error('PROBE ERROR @' + step, err?.message || err);
  console.error('STACK', err?.stack?.split('\n').slice(0, 6).join('\n'));
} finally {
  console.log(`${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
  try { ws?.close(); } catch {}
  try { child?.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
  process.exitCode = failures ? 1 : 0;
}
