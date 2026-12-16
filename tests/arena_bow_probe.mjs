// 竞技场新口径技能验收（M2 银凛）
//   ① 技能槽 1~4 = 蓄力箭 / 三连散射 / 回身跃射 / 霜缚陷阱（5/6 删除）
//   ② 蓄力箭：按住蓄力时进度圈亮、光带随蓄力变长；松开后按蓄力结算伤害
//   ③ 三连散射：瞄准时 3 条光带；松开后 3 支箭各自飞行
//   ④ 回身跃射：后跃位移 + 落点符文圈
//   ⑤ 霜缚陷阱：落点圈先亮，0.5s 后才结算
//   ⑥ 普攻弹道化：前摇 0.25s → 真箭矢飞行 → 命中帧才掉血
// 用法：node tests/arena_bow_probe.mjs（需先 npm run build）
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-bow-' + Date.now());
const port = 9689;
const httpPort = 5194;
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else { throw new Error(label); } };

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=960,560',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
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
      if (msg.includes('texImage2D') || msg.includes('effekseer')) return;
      if (msg.includes('null function or function signature mismatch')) return;
      if (msg.includes('getParameter')) return;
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
  const waitFor = async (expr, timeout, label) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('localStorage.setItem("rr-character-id","boy01")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-format=\\"team\\"]")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-format=\\"team\\"].selected")', 20000, 'team-format');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode', 60000, 'game boot');
  await waitFor('window.__game.bossMode.players.size >= 4', 20000, 'players');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');

  // ---------- ① 技能槽 ----------
  const slots = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    return JSON.stringify({
      cid: me.characterId,
      ids: me.skills.map((s)=>s.id),
      ab: me.skills.map((s)=>!!s.ability),
      cd: me.skills.map((s)=>s.cd),
    });
  })()`));
  console.log('① 技能槽：', JSON.stringify(slots));
  ok(slots.cid === 'boy01', '本机角色是银凛');
  ok(slots.ids.join(',') === 'chargeShot,fanShot,backLeap,snareTrap', '银凛只剩 4 格，全部来自竞技场表');
  ok(slots.ab.every(Boolean), '4 格都带 ability 标记');
  ok(slots.cd.join(',') === '6,7,10,11', 'CD 为 6/7/10/11');

  await waitFor(`!!window.__game.bossMode.players.get(window.__game.bossMode.myId)?.rig?.loaded`, 45000, 'rig loaded');
  const rig = JSON.parse(await ev(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    const has=(k)=>!!(me.rig && me.rig.actions && me.rig.actions.get(k));
    return JSON.stringify({ ready:has('ready'), a3:has('attack3'), a1:has('attack'), a2:has('attack2'), back:has('backshoot'), a4:has('attack4'), a5:has('attack5') });
  })()`));
  console.log('① 动作槽：', JSON.stringify(rig));
  ok(rig.ready && rig.a3 && rig.a1 && rig.a2 && rig.back && rig.a4 && rig.a5, '4 招引用的弓手动作都在模型里');

  await wait(1600);
  const fxState = JSON.parse(await ev(`(function(){
    const fx=window.__game.bossMode.fx;
    const keys=['charArrow1','charLance3','charSpear2','fxPartsHit1','fxIceMist','fxIceShards','fxSonicBoom'];
    const items={};
    for(const k of keys) items[k]=fx.effects[k]?'loaded':(k in fx.effects?'FAILED':'absent');
    return JSON.stringify(items);
  })()`));
  console.log('诊断 fx：', JSON.stringify(fxState));

  // ---------- 学会 1~4，并把一个敌人钉在面前 ----------
  const foeId = await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.level=6; me.skillPoints=8;
    for (const n of [1,2,3,4]) {
      window.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit'+n,ctrlKey:true,bubbles:true}));
    }
    me.footPos.set(12, 0.55, 0); me.footY=0.55;
    me.footHeading=0; b.camYaw=0; b.mouse=null;
    b.lockId=null; b.lockKind=null;
    const foe=[...b.players.values()].find((q)=>q!==me && q.team!==me.team);
    foe.footPos.set(12, 0.55, 6);
    foe.footY=0.55; foe.hp=foe.maxHp; foe.invuln=0; foe.spawnProtect=false; foe.noTarget=0;
    foe.knockT=99; // 钉住不动，保证方向判定可复现
    if (foe.lastHitters) foe.lastHitters.clear();
    return foe.id;
  })()`);
  const ranks = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).skills.map((s)=>s.rank).join(",")');
  const foe2Id = await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    const f=[...b.players.values()].find((q)=>q!==me && q.team!==me.team && q.id!=='${foeId}');
    return f?f.id:null;
  })()`);
  console.log('   加点后 rank =', ranks, '｜ foe =', foeId, '/', foe2Id);
  ok(ranks === '1,1,1,1', '1~4 招各 1 级');
  ok(!!foe2Id, '队伍模式里存在第二个敌方单位（用来验 AoE）');

  const foeHp = () => ev(`window.__game.bossMode.players.get('${foeId}').hp`);
  const resetFoe = (z) => ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    me.mana=me.maxMana; me.hp=me.maxHp;
    me.skills.forEach((s)=>{s.cdLeft=0;});
    f.footPos.set(12, 0.55, ${z}); f.footY=0.55; f.hp=f.maxHp; f.knockT=99;
    f.invuln=0; f.spawnProtect=false; f.noTarget=0;
    if (f.lastHitters) f.lastHitters.clear();
    return 1;
  })()`);

  // ---------- ② 蓄力箭：进度圈 + 光带随蓄力变长 + 松开结算 ----------
  await resetFoe(6);
  // 拦截 arenaBolts.push：统计「真的生成了几支飞行弹道」（低帧率也不会漏采）
  await ev(`(function(){
    const b=window.__game.bossMode, arr=b.arenaBolts;
    if (!arr.__patched) {
      b.__bolts = [];
      const orig = arr.push.bind(arr);
      arr.push = (z) => { b.__bolts.push(z); return orig(z); };
      arr.__patched = true;
    }
    b.__bolts = [];
    return 1;
  })()`);
  const hp0 = await foeHp();
  await ev('window.__game.opts.input.keys.add("1")');
  // 无头环境 rAF 帧率不稳，按「瞄准累计时间」而不是墙钟等蓄力
  await waitFor('(window.__game.bossMode.players.get(window.__game.bossMode.myId).arenaAim?.t||0) > 0.08', 8000, 'charge start');
  const aimEarly = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    return JSON.stringify({
      line:+ (b.aimFx?.line?.scale.z || 0).toFixed(2),
      charge:!!b.aimFx?.charge?.group?.visible,
      range:+ (b.aimFx?.range?.scale.x || 0).toFixed(2),
      cd:+ (b.players.get(b.myId).skills[0].cdLeft||0).toFixed(2),
      t:+((b.players.get(b.myId).arenaAim?.t)||0).toFixed(2),
    });
  })()`));
  await waitFor('(window.__game.bossMode.players.get(window.__game.bossMode.myId).arenaAim?.t||0) >= 0.98', 15000, 'charge full');
  const lineLate = await ev('+(window.__game.bossMode.aimFx?.line?.scale.z||0).toFixed(2)');
  console.log('② 蓄力指示：', JSON.stringify(aimEarly), '｜ 蓄满光带', lineLate);
  ok(aimEarly.charge, '按住 1 键显示蓄力进度圈');
  ok(aimEarly.cd === 0, '蓄力期间还没进 CD');
  ok(lineLate >= 13.5, `光带随蓄力从 ${aimEarly.line}m 拉长到 ${lineLate}m（上限 14m）`);
  ok(aimEarly.range >= 13.9, `射程边界显示满蓄力 14m（实际 ${aimEarly.range}）`);
  const hpMid = await foeHp();
  await ev('window.__game.opts.input.keys.delete("1")');
  await waitFor(`window.__game.bossMode.__bolts.length >= 1`, 8000, 'charge bolt');
  await waitFor(`window.__game.bossMode.players.get('${foeId}').hp < ${hp0}`, 8000, 'charge hit');
  const hp1 = await foeHp();
  const chargeBolts = await ev('window.__game.bossMode.__bolts.length');
  console.log('② 蓄力箭：hp', hp0, '→', hp1, '｜ 弹道数', chargeBolts);
  ok(Math.abs(hpMid - hp0) < 1, '蓄力期间目标没掉血（不是按住就结算）');
  ok(hp0 - hp1 >= 90, `满蓄力伤害接近 110（实际 ${hp0 - hp1}）`);
  ok(chargeBolts >= 1, '松手后生成真箭矢弹道');

  // ---------- ③ 三连散射：3 条光带 + 3 支箭 + 扇区内全部敌人吃伤害（AoE） ----------
  await resetFoe(6);
  // 第二个敌人放在扇形内（偏左 1m、远 1m），验证不是只打最近一个
  const hp2b = await ev(`(function(){
    const b=window.__game.bossMode, f=b.players.get('${foe2Id}');
    f.footPos.set(11, 0.55, 7); f.footY=0.55; f.hp=f.maxHp; f.knockT=99;
    f.invuln=0; f.spawnProtect=false; f.noTarget=0;
    if (f.lastHitters) f.lastHitters.clear();
    return f.hp;
  })()`);
  await ev('window.__game.opts.input.keys.add("2")');
  await wait(200);
  const fanAim = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    return JSON.stringify({
      line:!!b.aimFx?.line?.visible,
      fan:(b.aimFx?.fan||[]).filter((m)=>m.visible).length,
    });
  })()`));
  const hp2 = await foeHp();
  await ev(`(function(){
    const b=window.__game.bossMode, arr=b.arenaBolts;
    if (!arr.__patched) {
      b.__bolts = [];
      const orig = arr.push.bind(arr);
      arr.push = (z) => { b.__bolts.push(z); return orig(z); };
      arr.__patched = true;
    }
    b.__bolts = [];
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.delete("2")');
  await waitFor('window.__game.bossMode.__bolts.length >= 3', 8000, 'fan 3 bolts');
  await waitFor(`window.__game.bossMode.players.get('${foeId}').hp < ${hp2}`, 8000, 'fan hit');
  await waitFor(`window.__game.bossMode.players.get('${foe2Id}').hp < ${hp2b}`, 8000, 'fan aoe second target');
  await wait(300);
  const fanBolts = await ev('window.__game.bossMode.__bolts.length');
  const hp3 = await foeHp();
  const hp3b = await ev(`window.__game.bossMode.players.get('${foe2Id}').hp`);
  console.log('③ 散射：', JSON.stringify(fanAim), '｜ hp', hp2, '→', hp3, '｜ 第二目标', hp2b, '→', hp3b, '｜ 弹道数', fanBolts);
  ok(fanAim.line && fanAim.fan === 2, '按住 2 键铺 3 条光带（主线 + 2 条扇形）');
  ok(fanBolts >= 3, `松开后一次发出 3 支箭（实际 ${fanBolts}）`);
  ok(hp2 - hp3 >= 70, `首个目标被多支箭命中（实际伤害 ${hp2 - hp3}）`);
  ok(hp2b - hp3b >= 30, `扇形内第二个敌人同样吃伤害（AoE，实际 ${hp2b - hp3b}）`);

  // ---------- ④ 回身跃射：位移 + 落点符文圈 ----------
  await resetFoe(6);
  const z0 = await ev('+window.__game.bossMode.players.get(window.__game.bossMode.myId).footPos.z.toFixed(2)');
  // 拦截地面圈工厂：低帧率下也能确定「确实生成过落地圈」及其延迟/半径
  await ev(`(function(){
    const b=window.__game.bossMode, arr=b.arenaZones;
    if (!arr.__patched) {
      b.__zones=[];
      const orig=arr.push.bind(arr);
      arr.push=(z)=>{ b.__zones.push({ delay:z.delay, radius:z.radius }); return orig(z); };
      arr.__patched=true;
    }
    b.__zones=[];
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("3")');
  await wait(160);
  const leapAim = await ev('!!window.__game.bossMode.aimFx?.circle?.visible');
  await ev('window.__game.opts.input.keys.delete("3")');
  await waitFor('window.__game.bossMode.__zones.length >= 1', 8000, 'leap zone');
  await wait(300);
  const leap = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    return JSON.stringify({ z:+me.footPos.z.toFixed(2), zones:b.__zones.length, cfg:b.__zones[0]||null });
  })()`));
  console.log('④ 后跃：落点圈=', leapAim, '｜', JSON.stringify(leap), '（起跳前 z=', z0, '）');
  ok(leapAim, '按住 3 键显示落点符文圈');
  ok(z0 - leap.z >= 3, `向后退了 ${Math.round((z0 - leap.z) * 10) / 10}m`);
  ok(leap.zones >= 1 && Math.abs(leap.cfg.delay - 0.18) < 0.02, '落地生成 0.18s 读条范围圈');

  // ---------- ⑤ 霜缚陷阱：圈先亮，0.5s 后结算 ----------
  const trapStart = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    me.footPos.set(12, 0.55, 0); me.footY=0.55; me.footHeading=0; b.camYaw=0;
    me.mana=me.maxMana; me.skills.forEach((s)=>{s.cdLeft=0;});
    f.footPos.set(12, 0.55, 11); f.footY=0.55; f.hp=f.maxHp; f.knockT=99;
    f.invuln=0; f.spawnProtect=false; f.noTarget=0;
    if (f.lastHitters) f.lastHitters.clear();
    b.__zones=[];
    b.__hitAt=0;
    const iv=setInterval(()=>{ if(!b.__hitAt && f.hp<f.maxHp){ b.__hitAt=performance.now(); clearInterval(iv); } },25);
    return JSON.stringify({hp0:f.hp});
  })()`));
  await wait(150);
  await ev('window.__game.opts.input.keys.add("4")');
  await wait(200);
  const trapAim = await ev('!!window.__game.bossMode.aimFx?.circle?.visible');
  await ev('window.__game.opts.input.keys.delete("4")');
  await waitFor('window.__game.bossMode.__zones.length >= 1', 10000, 'trap zone');
  const trapCfg = JSON.parse(await ev('JSON.stringify(window.__game.bossMode.__zones[0])'));
  await waitFor(`window.__game.bossMode.players.get('${foeId}').hp < ${trapStart.hp0}`, 12000, 'trap hit');
  console.log('⑤ 陷阱：落点圈=', trapAim, '｜', JSON.stringify(trapCfg));
  ok(trapAim, '按住 4 键显示落点圆');
  ok(Math.abs(trapCfg.delay - 0.5) < 0.02 && Math.abs(trapCfg.radius - 2.6) < 0.05,
    `落点圈 0.5s 延迟 / 2.6m 半径（实际 ${trapCfg.delay}s / ${trapCfg.radius}m）`);
  ok(trapStart.hp0 > 0, '陷阱目标初始满血');

  // ---------- ⑥ 普攻弹道化：前摇 0.25s → 箭矢飞行 ----------
  await resetFoe(6);
  await ev('(function(){const b=window.__game.bossMode, me=b.players.get(b.myId);me.footPos.set(12,0.55,0);me.footHeading=0;b.camYaw=0;me.atkCd=0;b.lockId=null;return 1})()');
  const hpB0 = await foeHp();
  await ev('window.__game.opts.input.keys.add("j")');
  await wait(120);
  const wind = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    return JSON.stringify({ shot:!!me.basicShot, lock:+me.castLockT.toFixed(2), hpMid:f.hp });
  })()`));
  await waitFor(`window.__game.bossMode.players.get('${foeId}').hp < ${hpB0}`, 10000, 'basic hit');
  await ev('window.__game.opts.input.keys.delete("j")');
  const hpB1 = await foeHp();
  console.log('⑥ 普攻：', JSON.stringify(wind), '｜ hp', hpB0, '→', hpB1);
  ok(wind.shot, '按下 J 先进入 0.25s 前摇（basicShot 挂起）');
  ok(wind.lock > 0 && wind.lock <= 0.3, `前摇只锁移动 ${wind.lock}s`);
  ok(Math.abs(wind.hpMid - hpB0) < 1, '前摇期间还没有伤害（不是瞬时命中）');
  ok(hpB1 < hpB0, '箭矢抵达后目标掉血');

  // ---------- 收尾 ----------
  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   '));
    throw new Error('页面有未捕获异常');
  }
  console.log('\n竞技场新口径技能（银凛 M2）：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
