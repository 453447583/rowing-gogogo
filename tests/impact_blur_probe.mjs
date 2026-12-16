// 女剑士命中冲击（径向模糊 + 漩涡）验收：
//   ① 低画质也建了冲击 Pass（用户明确要求）
//   ② pulseImpact 的中心/峰值/线性衰减正确，且按真实时间推进（hit-stop 不拖慢）
//   ③ 怪物模式女剑士 1 键命中帧确实调用到 PostFx（含海克斯共用同一 BossMode）
//   ④ HUD 是 DOM 层，不参与 WebGL 后处理
//
//   node tests/impact_blur_probe.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
// 用户目录必须在项目外：写进 .tmp_build 会被 Vite 监听触发整页刷新，把 __game 刷掉
const profile = path.resolve('D:/3dgame-tmp/browser/impact-blur-' + Date.now());
const port = 9588;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, [
  '--headless=new', '--no-sandbox', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
  `http://127.0.0.1:${httpPort}/`,
], { stdio: 'ignore' });

let ws;
const errors = [];
let stage = 'boot';
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };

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
      if (/texImage2D|Overload resolution failed|effekseer|network error/i.test(msg)) return;
      errors.push(stage + ': ' + msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 60000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const sleep = (ms) => cdp('Runtime.evaluate', { expression: 'new Promise(r=>setTimeout(r,' + ms + '))', awaitPromise: true });
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await sleep(250);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };
  const json = async (expr) => JSON.parse(await ev(`(function(){ return JSON.stringify(${expr}); })()`));
  // 无头窗口没有焦点，CDP 真键盘事件不一定到 window；用页面内合成事件走同一个监听器
  const pressKey = async (key, code) => {
    await ev(`(function(){const i=window.__game.opts.input;i.frozen=false;i.skillMode=true;
      window.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},code:${JSON.stringify(code)},bubbles:true}));
      return JSON.stringify({held:i.keys.has(${JSON.stringify(key)}),skillMode:i.skillMode});})()`);
    await sleep(2500); // 无头只有 1~3fps，按住要跨过至少一帧
    await ev(`window.dispatchEvent(new KeyboardEvent('keyup',{key:${JSON.stringify(key)},code:${JSON.stringify(code)},bubbles:true}));1`);
  };

  // ---------- 进怪物模式 ----------
  await sleep(1200);
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 30000, 'btn-solo');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 30000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"boss\\"]")', 30000, 'mode drawer');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"boss\\"]:not([data-variant])").click()');
  await ev('(function(){const c=document.querySelector("#btn-lobby-pick-close");if(c)c.click();return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game?.bossMode && !!window.__game.post', 60000, 'game boot');
  await ev('(function(){const b=window.__game.bossMode;b.introT=99;return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 30000, 'countdown');
  await ev('(function(){window.__game.bossMode.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 60000, 'fight');
  console.log('① 怪物模式 fight 已进入');

  // ---------- ① 低画质也有冲击 Pass ----------
  stage = 'setQuality-low';
  const low = await json(`(function(){
    const p=window.__game.post; p.setQuality('low');
    return {quality:p.quality, composer:!!p.composer, impact:!!p.impactPass,
      enabled:p.impactPass?.enabled, passes:p.composer?.passes.length,
      spin:p.impactPass?.uniforms?.uSpin?.value};
  })()`);
  console.log('   低画质链:', JSON.stringify(low));
  ok(low.quality === 'low' && low.composer && low.impact && low.enabled === false, '低画质保留最小合成链且冲击默认关闭');
  ok(low.spin === 0, '漩涡扭曲已关闭，只保留径向模糊（不歪屏）');

  // ---------- ② 脉冲参数与衰减（真实 dt 推进） ----------
  stage = 'pulse';
  // 必须在一次 Runtime.evaluate 里同步做完：无头只有 1~3fps，拆成多次 CDP
  // 调用时主循环会插进来把 0.2s 的脉冲一次性推完，读到的是衰减后的假失败。
  const env = await json(`(function(){
    const p=window.__game.post;
    p.pulseImpact(0.7,{x:0,y:3.5,z:8});
    const peak={enabled:p.impactPass.enabled, strength:p.impactPass.uniforms.uStrength.value,
      center:[p.impactPass.uniforms.uCenter.value.x, p.impactPass.uniforms.uCenter.value.y],
      peak:p.impact.peak, dur:p.impact.dur};
    p.render(0.001,0.10);
    const mid={v:p.impactPass.uniforms.uStrength.value, t:p.impact?.t};
    p.render(0.001,0.60);
    const end={enabled:p.impactPass.enabled, impact:p.impact};
    return {peak,mid,end};
  })()`);
  const { peak, mid, end } = env;
  console.log('   脉冲包络:', JSON.stringify(env));
  ok(peak.enabled && Math.abs(peak.strength - 0.7) < 0.001 && peak.peak === 0.7, '峰值强度 = 0.7');
  ok(peak.center[0] >= 0 && peak.center[0] <= 1 && peak.center[1] >= 0 && peak.center[1] <= 1, '冲击点投影落在屏幕 UV 内');
  ok(mid.v > 0 && mid.v < 0.7 && Math.abs(mid.t - 0.1) < 0.02, '真实 dt=0.1 时线性衰减到中途（世界 dt 被压到 0.001 也不影响）');
  ok(end.enabled === false && end.impact === null, '夸张档 0.55s 后自动关闭 Pass，不留常驻开销');

  // ---------- ③ 技能命中帧接线 ----------
  stage = 'skill-hit';
  const wired = await ev('typeof window.__game.bossMode.opts.onImpactBlur === "function"');
  ok(wired === true, 'BossMode 收到 onImpactBlur 回调');

  const setup = await ev(`(function(){
    window.__impacts = [];
    const g = window.__game, b = g.bossMode;
    g.post.pulseImpact = function(s,w,d){
      window.__impacts.push({s, stop:+(b.hitStop||0).toFixed(3), d:d??null,
        w: w ? {x:+w.x.toFixed(2), y:+w.y.toFixed(2), z:+w.z.toFixed(2)} : null});
    };
    const me = b.players.get(b.myId);
    b.heroId = 'girl01';
    b.boss.dead = false; b.boss.hp = b.boss.maxHp || 1000;
    me.alive = true; me.castLockT = 0;
    // 让游戏自己走 #enterFootMode（手动塞 onFoot 不会初始化 footPos / skillMode）
    me.vehicleHp = 0;
    return 1;
  })()`);
  await waitFor('!!window.__game.bossMode.players.get(window.__game.bossMode.myId).footPos', 30000, '下车 footPos');
  const setup2 = await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.footPos.set(b.boss.pos.x, 0.55, b.boss.pos.z - 3);
    me.footHeading = 0; me.castLockT = 0; me.footSkillCd = 0;
    for (const s of b.heroSkills) s.cdLeft = 0;
    return JSON.stringify({skillMode:b.input.skillMode, heroId:b.heroId, foot:[+me.footPos.x.toFixed(1),+me.footPos.z.toFixed(1)]});
  })()`);
  console.log('   场景准备:', setup2);
  await pressKey('1', 'Digit1');
  await sleep(6000);
  const diag = await json(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    return {impacts:window.__impacts.length, phase:b.phase, heroId:b.heroId,
      onFoot:me.onFoot, alive:me.alive, silence:me.silenceT, castLock:me.castLockT,
      key1:g.opts.input.keys.has('1'), frozen:g.opts.input.frozen, skillMode:g.opts.input.skillMode,
      bossItemMode:g.opts.input.bossItemMode, cd:b.heroSkills[0]?.cdLeft,
      cast:me.cast?{t:me.cast.t,ended:me.cast.ended}:null,
      bossDead:b.boss.dead, bossPos:[b.boss.pos.x,b.boss.pos.z],
      lastFx:b.lastHeroFx?{id:b.lastHeroFx.id,whiffed:b.lastHeroFx.whiffed}:null};
  })()`);
  console.log('   诊断:', JSON.stringify(diag));
  await waitFor('window.__impacts.length > 0', 60000, '1 键命中冲击');
  const hits = await json('window.__impacts');
  console.log('   命中回调:', JSON.stringify(hits));
  ok(hits.length > 0 && hits[0].s >= 0.85 && hits[0].s <= 1.0, '女剑士 1 键命中帧触发夸张档冲击（0.85~1.0）');
  ok(hits.some((h) => h.stop >= 0.14), '命中帧顿帧已加长（≥0.14s，原默认 0.04s）');
  ok(hits[0].w && Number.isFinite(hits[0].w.x) && Number.isFinite(hits[0].w.y) && Number.isFinite(hits[0].w.z), '冲击中心取 BOSS 世界坐标');

  // 其他角色不应触发（girl01 专属）
  stage = 'other-hero';
  await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    window.__impacts=[]; b.heroId='boy01';
    me.onFoot=true; me.alive=true; me.castLockT=0; me.footSkillCd=0;
    me.footHeading=0;
    me.footPos.set(b.boss.pos.x,0.55,b.boss.pos.z-3);
    me.boat.pos.x=me.footPos.x; me.boat.pos.z=me.footPos.z;
    g.opts.input.skillMode=true;
    for(const s of b.heroSkills) s.cdLeft=0;
    return 1;
  })()`);
  await pressKey('1', 'Digit1');
  await sleep(3500);
  const other = await json('window.__impacts.length');
  ok(other === 0, '非白名单技能不触发（boy01 + moonSlash）');

  // ---------- ③b 另外三职业白名单 ----------
  stage = 'skill-whitelist';
  const checkSkill = async (heroId, skillId) => {
    await ev(`(function(){
      const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
      b.heroId=${JSON.stringify(heroId)};
      b.heroSkills[0].id=${JSON.stringify(skillId)};
      b.heroSkills[0].cdLeft=0;
      me.onFoot=true; me.alive=true; me.castLockT=0; me.footSkillCd=0;
      me.footHeading=0; me.footY=0.55;
      me.footPos.set(b.boss.pos.x,0.55,b.boss.pos.z-3);
      g.opts.input.skillMode=true;
      window.__impacts=[];
      return 1;
    })()`);
    await pressKey('1', 'Digit1');
    await sleep(3500);
    return await json('window.__impacts');
  };
  const w1 = await checkSkill('boy01', 'pierceShot');
  ok(w1.length > 0 && w1[0].s === 0.9, '男弓·贯穿箭 中档 0.9');
  const w2 = await checkSkill('boy01', 'starfall');
  ok(w2.length > 0 && w2[0].s === 1.2 && w2[0].stop >= 0.28, '男弓·星陨箭 强档 1.2');
  const w3 = await checkSkill('boy01', 'swiftShot');
  ok(w3.length === 0, '男弓·连珠箭 不触发（连射不加）');
  const w4 = await checkSkill('yaoshi01', 'judgmentBeam');
  ok(w4.length > 0 && w4[0].s === 1.2, '药师·圣光裁决 强档 1.2');
  const w5 = await checkSkill('shushi01', 'shadowNova');
  ok(w5.length > 0 && w5[0].s === 1.2, '术士·暗影新星 强档 1.2');
  const w6 = await checkSkill('shushi01', 'staffCleave');
  ok(w6.length > 0 && w6[0].s === 0.9, '术士·杖刃横扫 中档 0.9');
  // 磐盾（PVE / 海克斯共用）：只给三个重伤招式，短 CD/防御/治疗不加
  const w7 = await checkSkill('tank01', 'tankQuake');
  ok(w7.length > 0 && w7[0].s === 0.95, '磐盾·震地盾砸 0.95');
  const w8 = await checkSkill('tank01', 'tankCharge');
  ok(w8.length > 0 && w8[0].s === 0.9, '磐盾·破阵冲锋 0.9');
  const w9 = await checkSkill('tank01', 'tankCleave');
  ok(w9.length > 0 && w9[0].s === 0.85, '磐盾·裂甲横扫 0.85');
  const w10 = await checkSkill('tank01', 'tankShieldBash');
  ok(w10.length === 0, '磐盾·盾击（短 CD）不触发');

  // 四角色大招配置（静态核对 trigger 齐全；实机大招需解锁条件，不在这条探针里跑）
  const bossSrc = await fs.readFile(path.resolve('src/game/BossMode.js'), 'utf8');
  const ultKeys = (bossSrc.match(/const ULT_IMPACT = \{[\s\S]*?\n\};/) || [''])[0];
  ok(['girl:', 'boy:', 'healer:', 'warlock:', 'tank:'].every((k) => ultKeys.includes(k)), '五角色大招全部配置了冲击');

  // ---------- ③c BOSS 终结一击 ----------
  stage = 'boss-finish';
  await ev(`(function(){
    const g=window.__game,b=g.bossMode;
    window.__impacts=[];
    b.boss.applyDamage(1e9);
    return 1;
  })()`);
  const finish = await json(`(function(){
    const g=window.__game,b=g.bossMode;
    return {phase:b.phase, stop:+(b.hitStop||0).toFixed(3),
      steps:g.slowMoSteps?.map(s=>({scale:s.scale, left:+s.left.toFixed(2)}))||null,
      impacts:window.__impacts};
  })()`);
  console.log('   终结演出:', JSON.stringify(finish));
  // 实时 b.hitStop 会被主循环按 rawDt 递减，断言要读命中帧记下来的峰值
  ok(finish.phase === 'clear' && finish.impacts.some((h) => h.stop >= 0.3), '终结一击 0.3s 顿帧');
  ok(finish.steps && finish.steps.length === 2 && finish.steps[0].scale === 0.22 && finish.steps[1].scale === 0.6, '分段慢镜 0.22× → 0.6×');
  ok(finish.impacts.some((h) => h.s === 1.25 && h.d === 1.0), '终结冲击满档 1.25、时长 1.0s');
  await sleep(3200);
  ok((await ev('window.__game.slowMoSteps === null')) === true, '分段慢镜按真实时间走完并自动清空');

  // ---------- ④ HUD 不受影响 ----------
  const hud = await json(`(function(){
    const nodes=[...document.querySelectorAll('#hud,[id*="hud"],[class*="hud"]')];
    return {count:nodes.length, text:(document.body.innerText||'').length};
  })()`);
  ok(hud.count > 0 && hud.text > 20, 'HUD DOM 仍独立存在（WebGL 后处理不触碰 UI）');

  // boot 阶段的 Effekseer wasm / WebGL 探针噪音是无头环境固有的（既有 boss 探针也过滤）；
  // 只要求本次改动涉及的阶段（切画质/脉冲/命中/HUD）零异常。
  const knownNoise = /^boot: (RuntimeError: null function or function signature mismatch|TypeError: Cannot read properties of null \(reading 'getParameter'\))$/;
  const relevant = errors.filter((e) => !knownNoise.test(e));
  if (errors.length > relevant.length) console.log(`   （忽略 ${errors.length - relevant.length} 条无头环境噪音：Effekseer wasm / WebGL getParameter）`);
  ok(relevant.length === 0, '改动相关阶段无运行时异常' + (relevant.length ? '：' + relevant.slice(0, 3).join(' | ') : ''));
  console.log('\nPASS · 命中冲击径向模糊全部验收通过');
} catch (e) {
  console.error('FAIL', e.stack || e.message);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  child.kill();
  server.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 400));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}
