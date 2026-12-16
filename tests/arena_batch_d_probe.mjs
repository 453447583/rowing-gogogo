// 批次 D 验收（2026-12-15）：
//   D1 技能签名特效：5 角色 20 技能 + 3 大招都有 fx.element/cast/impact/residue/trail/tint；
//      普攻命中播元素爆点（不再统一 fxPartsHit1/fxMagic2Holy）；arenaDmg 受击端同口径。
//   D2 团战预算：PVP_FX_BUDGET 8/140，frame 低时回落 5/96；SkillFx 命中形状上限 36 且会过期回收。
//   D3 击杀慢动作（纯视觉不打断）：本机击杀时 rig.mixer.timeScale<=0.35、0.18s 后恢复 1、
//      hitStop 恒 0、世界 dt 照常；低血量红边 opacity/active 随 hp<25% 起落。
// 用法：node tests/arena_batch_d_probe.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { ARENA_ABILITY_SETS } from '../src/data/arenaAbilities.js';
import { PVP_FX_BUDGET } from '../src/data/arenaFeedback.js';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const shotDir = 'D:/d3game-tmp';
const profile = path.resolve(shotDir + '/browser/arena-batch-d-' + Date.now());
const port = 9647, httpPort = 5197;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};

// ---------- D1 静态：技能表签名完整性 ----------
{
  const allowed = new Set(['shadow', 'frost', 'blade', 'holy', 'gold']);
  const sets = Object.values(ARENA_ABILITY_SETS);
  ok(sets.length === 5, '5 个角色都有竞技场技能集');
  let n = 0, ults = 0;
  for (const set of sets) {
    for (const s of set.skills) {
      const fx = s.fx;
      ok(fx && typeof fx === 'object', `${set.characterId}/${s.id} fx 为签名对象`);
      for (const k of ['element', 'cast', 'impact', 'residue', 'trail', 'tint']) {
        ok(fx[k] !== undefined && fx[k] !== null && fx[k] !== '', `${set.characterId}/${s.id} fx.${k} 已定义`);
      }
      ok(allowed.has(fx.element), `${set.characterId}/${s.id} 元素在 5 元素表内`, fx.element);
      n++;
    }
    if (set.ult) {
      const u = set.ult, fx = u.fx;
      const hasAll = (fx && typeof fx === 'object')
        ? ['element', 'trail', 'residue', 'tint'].every((k) => fx[k] !== undefined)
        : (u.element && u.trail && u.residue && u.tint !== undefined && u.tint !== null);
      ok(!!hasAll, `${set.characterId} 大招 ${u.id} 带元素签名`);
      ults++;
    }
  }
  ok(n === 20, '20 个角色技能均有元素签名特效', n);
  ok(ults === 4, '4 个显式竞技场大招均有元素签名', ults);
  const girl = ARENA_ABILITY_SETS.girl01;
  ok(girl.skills.every((s) => s.color === 0xffb45a), '樱桃技能主色统一赤金 0xffb45a');
  const boy = ARENA_ABILITY_SETS.boy01;
  ok(boy.skills.every((s) => s.color === 0x9fe8ff), '银凛技能主色统一冰蓝 0x9fe8ff');
  ok(PVP_FX_BUDGET.hitFxMax === 8 && PVP_FX_BUDGET.sparkTotalMax === 140, 'D2 预算 8/140 已扩容',
    { hitFxMax: PVP_FX_BUDGET.hitFxMax, sparkTotalMax: PVP_FX_BUDGET.sparkTotalMax });
}

const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
const saveShot = (b64, name) => {
  fs.mkdirSync(shotDir, { recursive: true });
  fs.writeFileSync(path.join(shotDir, name), Buffer.from(b64, 'base64'));
  console.log('  · 截图 ' + path.join(shotDir, name));
};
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
      if (/texImage2D|getParameter|effekseer|null function|network error|WebGL/i.test(msg)) return;
      errors.push(msg);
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
      await wait(180);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  // ---------- 进入竞技场 ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 40000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, 'mode');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 90000, 'boot');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await waitFor(`(function(){const b=window.__game.bossMode;const me=b.players.get(b.myId);return !!(me?.rig?.mixer);})()`, 60000, 'rig mixer');
  console.log('① 已进入 fight');

  // ---------- D2 预算 / 形状上限 / 过期回收 ----------
  const budget = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, BG=b.feedbackBudget;
    return JSON.stringify({hitFxMax:BG?.hitFxMax, hitFxWindow:BG?.hitFxWindow, sparkTotalMax:BG?.sparkTotalMax,
      maxShapes:b.skillFx?.maxShapes, hasHitShape:typeof b.skillFx?.hitShape==='function',
      hasTrail:typeof b.skillFx?.trail==='function', hasResidue:typeof b.skillFx?.residue==='function'});
  })()`));
  console.log('② 反馈预算：', JSON.stringify(budget));
  ok(budget.hitFxMax === 8 && budget.hitFxWindow === 0.1 && budget.sparkTotalMax === 140, '实例预算 8 / 0.1 / 140 已下发');
  ok(budget.maxShapes === 36 && budget.hasHitShape && budget.hasTrail && budget.hasResidue, 'SkillFx 形状层接口与上限 36 就绪');
  const nTrail = Number(await ev(`(function(){const sf=window.__game.bossMode.skillFx; if(typeof sf.clear==='function') sf.clear();
    const p0=sf.particles.length; sf.trail('frostTrail',{x:0,y:1.2,z:0}); sf.residue('shadowMist',{x:0,z:0});
    return sf.particles.length - p0; })()`));
  ok(nTrail >= 5, 'trail/residue 生成低量元素粒子', nTrail);
  const cap = Number(await ev(`(function(){const b=window.__game.bossMode, sf=b.skillFx, me=b.players.get(b.myId);
    if(typeof sf.clear==='function') sf.clear();
    for(let i=0;i<60;i++) sf.hitShape(i%3===0?'slash':i%3===1?'shatter':'star',{x:me.footPos.x+0.2*(i%5),y:1.2,z:me.footPos.z+0.2*(i%3)});
    return sf.shapes.length; })()`));
  ok(cap === 36, '命中形状达到 36 上限即停止叠加（不糊屏）', cap);
  const aged = Number(await ev(`(function(){const b=window.__game.bossMode, sf=b.skillFx;
    for(let i=0;i<24;i++) sf.update(0.08, b.camera); return sf.shapes.length; })()`));
  ok(aged === 0, '命中形状过期后全部回收', aged);

  // ---------- 准备靶子 + 记录特效调用 ----------
  const foeId = await ev(`(function(){const b=window.__game.bossMode, me=b.players.get(b.myId);
    const foe=[...b.players.values()].find((q)=>q!==me);
    if(!foe) return 'NO_FOE';
    me.alive=true; me.hp=me.maxHp; me.mana=me.maxMana; me.invuln=999; me.team=me.team||'blue';
    me.footPos.set(12,0.55,0); me.footY=0.55; me.footHeading=0; me.atkCd=0; me.castLockT=0;
    me.arenaCast=null; me.ultCast=null; me.basicShot=null; me.snowDash=null; me.snowDashT=0;
    b.freeze=0; b.shake=0; b.lockId=null; b.lockKind=null; b.camYaw=0; b.mouse=null;
    if(me.rig?.mixer) me.rig.mixer.timeScale=1;
    foe.alive=true; foe.hp=100000; foe.maxHp=Math.max(foe.maxHp, 100000); foe.mana=0; foe.energy=0;
    foe.invuln=0; foe.spawnProtect=false; foe.knockT=999; foe.aiT=999; foe.dodgeT=0; foe.arenaShield=0;
    foe.guardT=0; foe.footPos.set(12,0.55,2.2); foe.footY=0.55; foe.footHeading=Math.PI;
    if(foe.rig?.mixer) foe.rig.mixer.timeScale=1;
    for(const q of [me,foe]) { q.arenaCast=null; q.basicShot=null; q.slowT=0; q.slowPct=0; }
    if (b.lane) { b.lane.minions.forEach(m=>{m.alive=false;}); b.lane.minions.clear(); b.lane.waveT = 999; }
    b.lockId = foe.id; b.lockKind = 'champion';
    if(!b.fx.__probeWrapped){ b.fx.__origPlay = b.fx.play.bind(b.fx);
      b.fx.play = function(...args){ if(window.__fxRec) window.__fxRec.push(String(args[0])); return b.fx.__origPlay(...args); };
      b.fx.__probeWrapped = true; }
    window.__fxRec = [];
    return JSON.stringify({foeId:foe.id, myId:b.myId, myChar:me.characterId, foeChar:foe.characterId});
  })()`);
  const setup = JSON.parse(foeId);
  console.log('③ 靶子就绪：', JSON.stringify(setup));
  ok(setup.foeId && setup.foeId !== 'NO_FOE', '双人靶就绪');
  const ELEMENT_IMPACT = {
    shadow: 'fxDark2', frost: 'fxIceShards', blade: 'charSlash12', holy: 'charCure3', gold: 'charMagicHeal',
  };
  const chars = JSON.parse(await ev(`(function(){
    return JSON.stringify([...window.__game.bossMode.players.values()].map(p=>({id:p.id, char:p.characterId, kind:p.kind||''})));
  })()`));
  const foeChar = (chars.find((c) => c.id === setup.foeId) || {}).char;
  const elementOf = (char) => ({ shushi01: 'shadow', boy01: 'frost', girl01: 'blade', yaoshi01: 'holy', tank01: 'gold' }[char] || 'blade');
  const myElement = elementOf(setup.myChar);

  // ---------- D1 普攻命中：元素爆点替代统一 fxPartsHit1/fxMagic2Holy ----------
  await ev(`(function(){const b=window.__game.bossMode, foe=b.players.get('${setup.foeId}');
    window.__fxRec = []; foe.alive=true; foe.hp=100000; foe.maxHp=Math.max(foe.maxHp,100000); foe.invuln=0;
    foe.footPos.set(12,0.55,2.0); b.lockId=foe.id; b.lockKind='champion';
    b.players.get(b.myId).atkCd=0; b.players.get(b.myId).castLockT=0;
    window.__game.lockId=foe.id;
    window.__game.opts.input.keys.add("j"); return 1; })()`);
  await waitFor(`window.__game.bossMode.players.get('${setup.foeId}').hp < 100000`, 25000, '普攻命中');
  await ev('window.__game.opts.input.keys.delete("j")');
  const basicRec = await ev(`JSON.stringify({rec: window.__fxRec, hitTimes: (window.__game.bossMode.hitFxTimes||[]).length, shapes: window.__game.bossMode.skillFx.shapes.length})`);
  console.log('④ 普攻命中特效：', basicRec);
  {
    const r = JSON.parse(basicRec);
    const exp = ELEMENT_IMPACT[myElement];
    ok(r.rec.includes(exp), `普攻命中播元素签名爆点 ${exp}（角色 ${setup.myChar}/${myElement}）`);
    ok(!r.rec.includes('fxPartsHit1') && !r.rec.includes('fxMagic2Holy'), '不再统一播 fxPartsHit1 / fxMagic2Holy');
  }
  // 顺手截一张受击后的画面
  try {
    const png = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    saveShot(png.data, 'arena_d1_hit_fx.jpg');
  } catch (e) { console.log('  · 截图跳过：' + e.message); }

  // ---------- D1 受击端 arenaDmg：按攻击者元素播签名爆点 ----------
  const dmgRes = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=b.players.get('${setup.foeId}');
    window.__fxRec = []; me.invuln=0; me.hp=me.maxHp;
    b.handleNet({t:'arenaDmg', to:me.id, dmg:1, from:foe.id, dt:'magic'});
    return JSON.stringify({rec: window.__fxRec, hp: me.hp, maxHp: me.maxHp});
  })()`));
  console.log('⑤ arenaDmg 受击端特效：', JSON.stringify(dmgRes));
  {
    const exp = ELEMENT_IMPACT[elementOf(foeChar)];
    ok(dmgRes.rec.includes(exp), `受击端按攻击者元素播 ${exp}（${foeChar}）`);
    ok(!dmgRes.rec.includes('fxPartsHit1') && !dmgRes.rec.includes('fxMagic2Holy'), '受击端不再播统一旧爆点');
    ok(dmgRes.hp < dmgRes.maxHp, '受击端伤害照常结算（非纯视觉）');
  }

  // ---------- D3 低血量红边 ----------
  const low1 = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.invuln=999; me.hp=Math.round(me.maxHp*0.2);
    return JSON.stringify({hp: me.hp, max: me.maxHp});
  })()`));
  await waitFor(`document.getElementById('arena-lowhp-vignette')?.dataset.active === '1'`, 12000, '红边亮起');
  await wait(450);
  const lowState = JSON.parse(await ev(`(function(){
    const el=document.getElementById('arena-lowhp-vignette');
    return JSON.stringify({active:el?.dataset.active, ratio:el?.dataset.ratio,
      inline:el?.style.opacity, computed:el?getComputedStyle(el).opacity:null,
      styleTag:!!document.getElementById('arena-lowhp-style'),
      anim: el?getComputedStyle(el,'::after').animationName:null});
  })()`));
  console.log('⑥ 低血量红边：', JSON.stringify({ hp: low1.hp, ...lowState }));
  ok(lowState.active === '1' && lowState.ratio === '0.200', 'hp=20% 时红边激活且 ratio=0.200');
  ok(Number(lowState.inline) > 0.3 && Number(lowState.computed) > 0.15, '红边内联与计算 opacity 均可见');
  ok(lowState.styleTag && /arena-lowhp-pulse/.test(lowState.anim || ''), '红边呼吸动画走 aria/pseudo opacity 层（非整屏 filter）');
  try {
    const png = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    saveShot(png.data, 'arena_d3_lowhp.jpg');
  } catch (e) { console.log('  · 截图跳过：' + e.message); }
  await ev(`(function(){ const b=window.__game.bossMode, me=b.players.get(b.myId); me.hp=me.maxHp; return 1; })()`);
  await waitFor(`document.getElementById('arena-lowhp-vignette')?.dataset.active === '0'`, 12000, '红边熄灭');
  await wait(450);
  const hpOk = JSON.parse(await ev(`(function(){ const el=document.getElementById('arena-lowhp-vignette');
    return JSON.stringify({active:el?.dataset.active, ratio:el?.dataset.ratio, inline:el?.style.opacity, computed:getComputedStyle(el).opacity}); })()`));
  console.log('⑥ 回满血红边：', JSON.stringify(hpOk));
  ok(hpOk.active === '0' && Number(hpOk.inline) === 0 && Number(hpOk.computed) <= 0.05, 'hp 回满后红边归零');

  // ---------- D3 击杀慢动作（纯视觉不打断） ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=b.players.get('${setup.foeId}');
    me.alive=true; me.hp=me.maxHp; me.invuln=999; me.atkCd=0; me.castLockT=0; me.arenaCast=null; me.basicShot=null;
    me.footPos.set(12,0.55,0); me.footY=0.55; me.footHeading=0; b.freeze=0; b.camYaw=0; b.mouse=null;
    if(me.rig?.mixer) me.rig.mixer.timeScale=1;
    foe.alive=true; foe.hp=25; foe.shield=0; foe.arenaShield=0; foe.guardT=0; foe.invuln=0;
    foe.spawnProtect=false; foe.knockT=999; foe.aiT=999; foe.footPos.set(12,0.55,2.0); foe.footY=0.55;
    if(foe.rig?.mixer) foe.rig.mixer.timeScale=1;
    window.__ks = { seen:false, done:false, maxSlow:0, minTs:1, hitStopMax:0, dtMax:0, samples:[], afterTs:1 };
    window.__ksStop = false;
    (function tick(){
      const bb=window.__game?.bossMode;
      if(bb){ const m=bb.players?.get(bb.myId); const ks=bb.killSlowT||0; const ts=m?.rig?.mixer?.timeScale ?? 1;
        const s=window.__ks;
        if(ks>0){ s.seen=true; s.maxSlow=Math.max(s.maxSlow,ks); s.minTs=Math.min(s.minTs,ts);
          s.hitStopMax=Math.max(s.hitStopMax, bb.hitStop||0); s.dtMax=Math.max(s.dtMax, bb.__dt||0);
          if(s.samples.length<8) s.samples.push({ks:+ks.toFixed(3), ts:+ts.toFixed(2), hitStop:bb.hitStop||0, dt:+(bb.__dt||0).toFixed(3)});
          if(ts>0.9) s.tsFullDuring=true;
        } else if(s.seen && !s.done){ s.done=true; s.afterTs=ts; }
      }
      if(!window.__ksStop) requestAnimationFrame(tick);
    })();
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("j")');
  await waitFor(`window.__ks && window.__ks.seen`, 30000, '击杀慢动作触发');
  await ev('window.__game.opts.input.keys.delete("j")');
  await waitFor(`window.__ks && window.__ks.done`, 20000, '击杀慢动作结束');
  const ks = JSON.parse(await ev(`JSON.stringify({ks: window.__ks, hitStop: window.__game.bossMode.hitStop||0,
    phase: window.__game.bossMode.phase, foeAlive: window.__game.bossMode.players.get('${setup.foeId}').alive,
    ts: window.__game.bossMode.players.get(window.__game.bossMode.myId).rig?.mixer?.timeScale ?? 1})`));
  await ev('window.__ksStop = true');
  console.log('⑦ 击杀慢动作采样：', JSON.stringify(ks));
  ok(ks.ks.minTs <= 0.36 && ks.ks.maxSlow > 0, '本机击杀时 rig.mixer.timeScale 降到 0.35（≤0.36）', ks.ks.minTs);
  ok(ks.ks.done && Math.abs(ks.ts - 1) < 0.01, '0.18s 后 timeScale 恢复 1', ks.ts);
  ok(ks.ks.hitStopMax === 0 && ks.hitStop === 0, 'hitStop 全程恒为 0（不打断世界/不锁输入）');
  ok(ks.ks.dtMax > 0.001, '慢动作期间世界 dt 照常推进（未压全局时间）', ks.ks.dtMax);
  ok(ks.foeAlive === false, '击杀结算照常生效');

  // ---------- 收尾 ----------
  ok(errors.length === 0, '页面无新增异常', errors.slice(0, 3));
  console.log('\n=== arena_batch_d_probe ALL PASS ===');
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
  await wait(400);
}
