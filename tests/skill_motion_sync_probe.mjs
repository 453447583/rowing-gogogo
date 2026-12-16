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
  // ===== 技能期间站定施法 + 动画事件帧同源 =====
  const sampleCast = async (key, holdKey) => evp(`(function(){
    const b=window.__game.bossMode, r=b.charRigs.get(b.myId), me=b.players.get(b.myId);
    me.invuln=60; b.hazards.length=0; me.castLockT=0; me.cast=null;
    me.footPos.x=b.boss.pos.x-6; me.footPos.z=b.boss.pos.z+0.5;
    me.footHeading=Math.atan2(b.boss.pos.x-me.footPos.x, b.boss.pos.z-me.footPos.z);
    me.footY=0.28; me.footVy=0;
    for(const s of b.heroSkills) s.cdLeft=0;
    b.lastHeroBeat=null; b.lastHeroFx=null;
    const p0={x:me.footPos.x,z:me.footPos.z,h:me.footHeading};
    b.input.keys.add('${holdKey}'); b.input.keys.add('${key}');
    const rec=[]; let n=0;
    return new Promise(res=>{
      const tick=()=>{
        n++;
        const tip=new (r.root.position.constructor)();
        if (r.bow) r.getBowString?.(tip);
        else if (r.staff) r.getStaffTip?.(tip);
        else r.getSwordTip?.(tip);
        rec.push({px:+me.footPos.x.toFixed(3), pz:+me.footPos.z.toFixed(3),
          h:+me.footHeading.toFixed(4), lock:+((me.castLockT||0)).toFixed(3),
          th:b.input.throttle, st:b.input.steer, on:me.onFoot,
          k:r.currentKey, at:+(r.current?.time||0).toFixed(3),
          tip:{x:+tip.x.toFixed(3),y:+tip.y.toFixed(3),z:+tip.z.toFixed(3)},
          beat:b.lastHeroBeat?{id:b.lastHeroBeat.id,i:b.lastHeroBeat.index,at:b.lastHeroBeat.at,
            t:+b.lastHeroBeat.t.toFixed(3),o:b.lastHeroBeat.origin}:null});
        if(n<48) requestAnimationFrame(tick);
        else { b.input.keys.delete('${key}'); b.input.keys.delete('${holdKey}');
          res({p0,rec,fx:b.lastHeroFx?.id||null}); }
      };
      requestAnimationFrame(tick);
    });
  })()`);

  const checkLocked = (r, label, dash = false) => {
    // 按「连续锁定段」分组：按住 J 会连发，两招之间的空档本来就能走位，
    // 不能跨段比较（否则把正常连斩间隙误判成漂移）。
    const segs = [];
    let cur = [];
    for (const x of r.rec) {
      if (x.lock > 0.02) cur.push(x);
      else if (cur.length) { segs.push(cur); cur = []; }
    }
    if (cur.length) segs.push(cur);
    const locked = segs.flat();
    ok(locked.length >= 5, label + '·锁定窗口生效', locked.length);
    if (!locked.length) return;
    const mv = Math.max(...segs.map(seg => Math.max(
      ...seg.map(x => Math.hypot(x.px - seg[0].px, x.pz - seg[0].pz)),
    )));
    const dh = Math.max(...segs.map(seg => Math.max(
      ...seg.map(x => Math.abs(x.h - seg[0].h)),
    )));
    if (!dash) ok(mv < 0.05, label + '·施法期间不漂移', mv.toFixed(3) + 'm');
    else console.log('  DEBUG dash 位移(设计内)', mv.toFixed(3) + 'm');
    ok(dh < 0.02, label + '·朝向锁定面向 BOSS', dh.toFixed(4) + 'rad');
    const beats = r.rec.map(x => x.beat).filter(Boolean).filter((b, i, a) => a.findIndex(y => y.i === b.i) === i);
    ok(beats.length > 0, label + '·动画事件帧已触发', beats.length);
    if (beats.length) {
      const ordered = beats.every((b, i) => i === 0 || b.t >= beats[i - 1].t - 0.02);
      ok(ordered, label + '·事件帧按动画时间顺序', beats.map(b => b.t));
      const onTime = beats.every(b => b.t >= b.at - 0.05);
      ok(onTime, label + '·事件帧不早于动作时间', beats.map(b => [b.at, b.t]));
      const beat = beats[beats.length - 1];
      const frame = r.rec.find(x => x.beat && x.beat.i === beat.i);
      const gap = frame ? Math.hypot(frame.beat.o.x - frame.tip.x, frame.beat.o.y - frame.tip.y, frame.beat.o.z - frame.tip.z) : 99;
      ok(gap < 0.8, label + '·刀光从当前剑尖发出', gap.toFixed(3) + 'm');
    }
  };

  step = 'lock-1';
  const s1 = await sampleCast('1', 'arrowup');
  checkLocked(s1, '1 键');
  console.log('  DEBUG cast1', JSON.stringify({ p0: s1.p0, frames: s1.rec.length, fx: s1.fx,
    beats: [...new Set(s1.rec.map(x => x.beat?.i).filter(v => v !== undefined))] }));

  await nap(1200);
  step = 'lock-6';
  const s6 = await sampleCast('6', 'arrowleft');
  checkLocked(s6, '6 键', true); // 瞬移招：dashToBoss 位移是技能设计，不算漂移
  console.log('  DEBUG cast6', JSON.stringify({ p0: s6.p0, frames: s6.rec.length, fx: s6.fx,
    beats: [...new Set(s6.rec.map(x => x.beat?.i).filter(v => v !== undefined))] }));

  await nap(1600);
  step = 'lock-j';
  // J 键普攻没有动画事件帧，但仍必须站定；這裡只验位移/朝向。
  const sj = await sampleCast('j', 'arrowdown');
  const jl = sj.rec.filter(x => x.lock > 0.02);
  ok(jl.length >= 5, 'J 键·锁定窗口生效', jl.length);
  if (jl.length) {
    const segs = [];
    let cur = [];
    for (const x of sj.rec) {
      if (x.lock > 0.02) cur.push(x);
      else if (cur.length) { segs.push(cur); cur = []; }
    }
    if (cur.length) segs.push(cur);
    const mv = Math.max(...segs.map(seg => Math.max(
      ...seg.map(x => Math.hypot(x.px - seg[0].px, x.pz - seg[0].pz)),
    )));
    ok(mv < 0.05, 'J 键·施法期间不漂移', mv.toFixed(3) + 'm');
  }

  step = 'unlock';
  const after = await evp(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.castLockT=0; me.cast=null;
    const p0={x:me.footPos.x,z:me.footPos.z};
    b.input.keys.add('arrowup');
    return new Promise(res=>{
      let n=0;
      const tick=()=>{ if(++n<24) return requestAnimationFrame(tick);
        b.input.keys.delete('arrowup');
        res({mv:+Math.hypot(me.footPos.x-p0.x,me.footPos.z-p0.z).toFixed(3)}); };
      requestAnimationFrame(tick);
    });
  })()`);
  console.log('  DEBUG unlock', JSON.stringify(after));
  ok(after.mv > 0.2, '技能结束后方向键恢复移动', after.mv + 'm');

  ok(true, 'console dump above');
  ok(errors.length === 0, '无未捕获页面异常', errors.slice(0, 3));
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
