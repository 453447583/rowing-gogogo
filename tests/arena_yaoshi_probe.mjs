// 竞技场新口径技能验收（M4 玲珑 · 治疗护盾辅助）
//   ① 4 格 = 灵光弹 / 翠光环 / 守护之环 / 圣光束缚，大招换成万华回生
//   ② 灵光弹：非指向弹道，命中队友回血
//   ③ 灵光弹：命中敌人掉血（同一个弹体，先碰到谁算谁）
//   ④ 翠光环：自身圆形 AoE，队友回血 + 敌人掉血并减速
//   ⑤ 守护之环：6m 内友方上盾；护盾先吸收伤害，并显示 HeroShield 包围圈
//   ⑥ 圣光束缚：鼠标方向 10m 落点延迟，命中定身（slowPct = 1）
//   ⑦ 万华回生：全队大治疗 + 自身 260 护盾（无敌圈），不结算伤害
// 用法：node tests/arena_yaoshi_probe.mjs（需先 npm run build）
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-yaoshi-' + Date.now());
const port = 9692;
const httpPort = 5197;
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
  await ev('localStorage.setItem("rr-character-id","yaoshi01")');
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

  // ---------- ① 技能槽 + 大招 ----------
  const slots = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    return JSON.stringify({
      cid: me.characterId,
      ids: me.skills.map((s)=>s.id),
      cd: me.skills.map((s)=>s.cd),
      ult: me.ult?.id,
      ultRadius: me.ult?.radius,
      ultGround: !!me.ult?.ground,
      format: b.format,
      solo: b.solo,
      isHost: b.isHost,
      teams: [...b.players.values()].map((q)=>[q.id, q.team]),
    });
  })()`));
  console.log('① 技能槽：', JSON.stringify(slots));
  ok(slots.format === 'team', '竞技场按队伍模式开局（可测队友治疗/护盾）');
  ok(slots.cid === 'yaoshi01', '本机角色是玲珑');
  ok(slots.ids.join(',') === 'spiritBolt,verdantHalo,guardianShield,holyBind', '只剩 4 个技能，全部来自竞技场表');
  ok(slots.cd.join(',') === '5,8,11,12', 'CD 为 5/8/11/12');
  ok(slots.ult === 'ultThousandBloom' && !slots.ultGround && slots.ultRadius === 8, '大招换成万华回生（自身 8m）');

  await waitFor(`!!window.__game.bossMode.players.get(window.__game.bossMode.myId)?.rig?.loaded`, 45000, 'rig loaded');
  await wait(1400);

  // 加点 1~4；钉住队友和敌人（knockT 让 AI 不走位，atkCd/mana 禁掉它们的输出）
  const ids = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.level=18; me.exp=1e9; me.skillPoints=8;
    for (const n of [1,2,3,4]) {
      window.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit'+n,ctrlKey:true,bubbles:true}));
    }
    for (const q of b.players.values()) { q.level=18; q.exp=1e9; }
    b.camYaw=0; b.mouse=null; b.lockId=null; b.lockKind=null;
    const ally=[...b.players.values()].find((q)=>q!==me && q.team===me.team);
    const foes=[...b.players.values()].filter((q)=>q!==me && q.team!==me.team);
    for (const q of [ally, ...foes]) {
      q.knockT=9999; q.atkCd=999; q.mana=0; q.energy=0;
      q.arenaCast=null; q.basicShot=null; q.ultCast=null;
      q.hp=q.maxHp; q.invuln=0; q.spawnProtect=false; q.noTarget=0;
      if (q.lastHitters) q.lastHitters.clear();
    }
    me.atkCd=999; me.arenaCast=null; me.basicShot=null; me.ultCast=null;
    me.invuln=0; me.spawnProtect=false; me.noTarget=0;
    return JSON.stringify({ ally: ally?.id || null, foes: foes.map((q)=>q.id) });
  })()`));
  const allyId = ids.ally;
  const foeId = ids.foes[0];
  const foe2Id = ids.foes[1];
  console.log('   队友 =', allyId, '｜ 敌人 =', foeId, foe2Id);
  const ranks = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).skills.map((s)=>s.rank).join(",")');
  ok(ranks === '1,1,1,1', '1~4 招各 1 级');

  const hpOf = (id) => ev(`window.__game.bossMode.players.get('${id}').hp`);
  const reset = (allyZ, foeZ, foe2Z = -30) => ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.mana=me.maxMana; me.hp=me.maxHp; me.cdLock=0;
    me.invuln=0; me.spawnProtect=false; me.noTarget=0;
    me.arenaShield=0; me.arenaShieldT=0;
    if (me._shieldFx) { me._shieldFx.dispose(); me._shieldFx=null; }
    me.skills.forEach((s)=>{s.cdLeft=0;});
    me.footPos.set(12,0.55,0); me.footY=0.55; me.footHeading=0; b.camYaw=0; b.mouse=null;
    const a=b.players.get('${allyId}');
    a.footPos.set(12,0.55,${allyZ}); a.footY=0.55; a.hp=a.maxHp; a.invuln=0;
    a.arenaShield=0; a.arenaShieldT=0;
    if (a._shieldFx) { a._shieldFx.dispose(); a._shieldFx=null; }
    const f1=b.players.get('${foeId}');
    f1.footPos.set(12,0.55,${foeZ}); f1.footY=0.55; f1.hp=f1.maxHp; f1.invuln=0;
    f1.slowT=0; f1.slowPct=0; f1.knockT=9999;
    const f2=b.players.get('${foe2Id}');
    f2.footPos.set(12,0.55,${foe2Z}); f2.footY=0.55; f2.hp=f2.maxHp; f2.invuln=0; f2.knockT=9999;
    for (const q of [a,f1,f2]) { q.atkCd=999; q.mana=0; q.energy=0; q.arenaCast=null; q.basicShot=null; }
    // 清掉兵线小兵：避免灵光弹半路被小兵挡掉（探针只验英雄交互）
    if (b.lane) for (const m of b.lane.minions.values()) m.alive = false;
    return 1;
  })()`);
  const press = async (key, holdMs = 150, afterMs = 500) => {
    // 无头低帧率下按键保持要盖过至少 1~2 帧（否则边沿被整段跳过）；只放宽时序不改断言
    await ev(`window.__game.opts.input.keys.add("${key}")`);
    await wait(Math.max(holdMs, 800));
    await ev(`window.__game.opts.input.keys.delete("${key}")`);
    await wait(afterMs);
  };

  // ---------- ② 灵光弹：命中队友回血 ----------
  await reset(5, -30);
  await ev(`(function(){const a=window.__game.bossMode.players.get('${allyId}');a.hp=300;return 1})()`);
  const allyHp0 = await hpOf(allyId);
  await press('1', 800, 4500);
  const boltHeal = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, a=b.players.get('${allyId}');
    return JSON.stringify({ hp:Math.round(a.hp), cd:+(b.players.get(b.myId).skills[0].cdLeft||0).toFixed(1) });
  })()`));
  console.log('② 灵光弹治疗：队友', allyHp0, '→', boltHeal.hp, '｜ CD', boltHeal.cd);
  ok(boltHeal.hp - allyHp0 >= 80, `队友回复 90（实际 ${boltHeal.hp - allyHp0}）`);

  // ---------- ③ 灵光弹：命中敌人掉血 ----------
  await reset(-30, 5);
  const foeHp0 = await hpOf(foeId);
  await press('1', 800, 4500);
  const boltDmg = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, f=b.players.get('${foeId}');
    return JSON.stringify({ hp:Math.round(f.hp) });
  })()`));
  console.log('③ 灵光弹伤害：敌人', foeHp0, '→', boltDmg.hp, '｜ 掉血', foeHp0 - boltDmg.hp);
  ok(foeHp0 - boltDmg.hp >= 35, `敌人吃到 40 伤害（实际 ${foeHp0 - boltDmg.hp}）`);

  // ---------- ④ 翠光环：队友回血 + 敌人掉血减速 ----------
  await reset(3.4, -2.4);
  const haloBefore = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    b.players.get('${allyId}').hp=300;
    const f=b.players.get('${foeId}');
    b.__halo={ahp:Math.round(b.players.get('${allyId}').hp), fhp:Math.round(f.hp)};
    b.__zones=[];
    const arr=b.arenaZones;
    if(!arr.__patched){ const orig=arr.push.bind(arr); arr.push=(z)=>{ b.__zones.push({delay:z.delay,radius:z.radius,heal:z.heal}); return orig(z); }; arr.__patched=true; }
    return JSON.stringify(b.__halo);
  })()`));
  await ev('window.__game.opts.input.keys.add("2")');
  await wait(120);
  await ev('window.__game.opts.input.keys.delete("2")');
  await waitFor(`window.__game.bossMode.players.get('${foeId}').hp < ${haloBefore.fhp}`, 8000, 'halo hit');
  const halo = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, a=b.players.get('${allyId}'), f=b.players.get('${foeId}');
    return JSON.stringify({
      ahp:Math.round(a.hp), fhp:Math.round(f.hp), slow:+(f.slowT||0).toFixed(1),
      zone:b.__zones[b.__zones.length-1]||null, before:b.__halo,
    });
  })()`));
  console.log('④ 翠光环：', JSON.stringify(halo));
  ok(halo.zone && Math.abs(halo.zone.radius - 4.5) < 0.05 && halo.zone.heal >= 60, '自身 4.5m 圈 + 治疗量入表');
  ok(halo.ahp - halo.before.ahp >= 60, `队友回 70（实际 ${halo.ahp - halo.before.ahp}）`);
  ok(halo.before.fhp - halo.fhp >= 35, `圈内敌人吃 45 伤害（实际 ${halo.before.fhp - halo.fhp}）`);
  ok(halo.slow > 0, '圈内敌人被减速');

  // ---------- ⑤ 守护之环：悬停单体大盾 + 吸收 + 包围圈 ----------
  // 鼠标点空 → 瞄准方向 10m 处；把队友放在 z=10，按键即吸附到队友
  await reset(10, -8);
  await press('3', 800, 2200);
  const shieldA = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), a=b.players.get('${allyId}');
    return JSON.stringify({
      me:Math.round(me.arenaShield||0), ally:Math.round(a.arenaShield||0),
      meFx:!!me._shieldFx, allyFx:!!a._shieldFx, t:+(a.arenaShieldT||0).toFixed(1),
      r:+(a._shieldFx?.radius||0).toFixed(2),
    });
  })()`));
  console.log('⑤ 守护之环（指向队友）：', JSON.stringify(shieldA));
  ok(shieldA.ally >= 300 && shieldA.me === 0, '悬停指到的队友拿到 320 大盾，自己不再群盾');
  ok(shieldA.allyFx && shieldA.r >= 1.9, '大盾显示 HeroShield 包围圈（半径 2.0 包裹角色）');

  const allyShieldHp0 = await hpOf(allyId);
  await ev(`window.__game.bossMode.handleNet({t:'arenaDmg', to:'${allyId}', dmg:150, from:'${foeId}'})`);
  await wait(200);
  const shieldB = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, a=b.players.get('${allyId}');
    return JSON.stringify({ hp:Math.round(a.hp), shield:Math.round(a.arenaShield||0), fx:!!a._shieldFx });
  })()`));
  await ev(`window.__game.bossMode.handleNet({t:'arenaDmg', to:'${allyId}', dmg:200, from:'${foeId}'})`);
  await wait(200);
  const shieldC = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, a=b.players.get('${allyId}');
    return JSON.stringify({ hp:Math.round(a.hp), shield:Math.round(a.arenaShield||0), fx:!!a._shieldFx });
  })()`));
  console.log('   护盾吸收：', allyShieldHp0, '→', JSON.stringify(shieldB), '→', JSON.stringify(shieldC));
  ok(shieldB.hp === allyShieldHp0 && shieldB.shield === 170, '150 伤害全额被盾吸收（320→170），血量不掉');
  ok(shieldC.hp === allyShieldHp0 - 30 && shieldC.shield === 0 && !shieldC.fx, '盾破后溢出 30 伤害进血，包围圈收掉');

  // 未指到人 → 给自己上盾
  await reset(-30, -8);
  await press('3', 800, 2000);
  const selfShield = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    return JSON.stringify({ me:Math.round(me.arenaShield||0), fx:!!me._shieldFx, r:+(me._shieldFx?.radius||0).toFixed(2) });
  })()`));
  console.log('⑤ 守护之环（无目标回退自身）：', JSON.stringify(selfShield));
  ok(selfShield.me >= 300 && selfShield.fx && selfShield.r >= 1.9, '没指到人时给自己 320 大盾');

  // ---------- ⑥ 圣光束缚：落点延迟 + 定身 ----------
  await reset(-30, 10);
  await ev(`(function(){
    const b=window.__game.bossMode; b.__bindZones=[];
    const arr=b.arenaZones;
    if(!arr.__bindPatched){ const orig=arr.push.bind(arr); arr.push=(z)=>{ b.__bindZones.push({x:+z.x.toFixed(1),z:+z.z.toFixed(1),r:z.radius,d:z.delay}); return orig(z); }; arr.__bindPatched=true; }
    return 1;
  })()`);
  const bindHp0 = await hpOf(foeId);
  await ev('window.__game.opts.input.keys.add("4")');
  await wait(150);
  await ev('window.__game.opts.input.keys.delete("4")');
  // 定身只有 1.2s：命中瞬间读取，晚了会被计时器清掉
  await waitFor(`window.__game.bossMode.players.get('${foeId}').hp < ${bindHp0}`, 8000, 'bind hit');
  const bind = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    return JSON.stringify({
      hp:Math.round(f.hp), slow:+(f.slowT||0).toFixed(1), pct:f.slowPct||0,
      cd:+(me.skills[3].cdLeft||0).toFixed(1), zones:b.__bindZones,
      fx:+f.footPos.x.toFixed(1)+','+f.footPos.z.toFixed(1),
    });
  })()`));
  console.log('⑥ 圣光束缚：', bindHp0, '→', JSON.stringify(bind));
  ok(bindHp0 - bind.hp >= 35, `落点 2.4m 内吃 40 伤害（实际 ${bindHp0 - bind.hp}）`);
  ok(bind.pct === 1 && bind.slow > 0.5, '命中定身 1.2 秒（slowPct = 1）');

  // ---------- ⑦ 万华回生：全队治疗 + 自身护盾无敌圈 ----------
  await reset(3, 5);
  const ultPrep = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), a=b.players.get('${allyId}'), f=b.players.get('${foeId}');
    me.ultRank=1; me.energy=999; me.mana=me.maxMana; me.hp=200; me.arenaShield=0; me.arenaShieldT=0;
    if (me._shieldFx) { me._shieldFx.dispose(); me._shieldFx=null; }
    a.hp=200; f.hp=f.maxHp;
    b.__ult={mhp:Math.round(me.hp), ahp:Math.round(a.hp), fhp:Math.round(f.hp)};
    return JSON.stringify(b.__ult);
  })()`));
  await ev('window.__game.opts.input.keys.add("0")');
  const ultCast = await waitFor(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    if(!me.ultCast) return null;
    return JSON.stringify({ dmg:me.ultCast.dmg, heal:me.ultCast.heal, shield:me.ultCast.selfShield, radius:me.ultCast.radius });
  })()`, 12000, 'ult cast');
  await waitFor('!window.__game.bossMode.players.get(window.__game.bossMode.myId).ultCast', 30000, 'ult hit');
  await ev('window.__game.opts.input.keys.delete("0")');
  await wait(300);
  const ultRes = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), a=b.players.get('${allyId}'), f=b.players.get('${foeId}');
    return JSON.stringify({
      mhp:Math.round(me.hp), ahp:Math.round(a.hp), fhp:Math.round(f.hp),
      shield:Math.round(me.arenaShield||0), fx:!!me._shieldFx, inv:+(me.invuln||0).toFixed(1),
      before:b.__ult,
    });
  })()`));
  console.log('⑦ 万华回生：', ultCast, '｜', JSON.stringify(ultRes));
  ok(JSON.parse(ultCast).dmg === 0 && JSON.parse(ultCast).heal >= 300, '大招伤害为 0，治疗 320');
  ok(ultRes.mhp - ultRes.before.mhp >= 300 && ultRes.ahp - ultRes.before.ahp >= 300, '自己与队友都回 320');
  ok(ultRes.fhp === ultRes.before.fhp, '纯治疗大招不对敌人造成伤害');
  ok(ultRes.shield >= 240 && ultRes.fx, '自身获得 260 护盾，并有可见包围圈');
  ok(ultRes.inv > 0, '无敌与护盾同帧生效');

  // ---------- ⑧ 普攻弹体：玲珑必须是圣光弹 ----------
  await reset(-30, 5);
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    b.lockId=f.id; b.lockKind='player'; b.lockIdleT=-1e9;
    me.atkCd=0;
    b.__shots=[];
    const pf=b.skillProjectileFx;
    if(!pf) return 'no-pf';
    if(!pf.__shotRec){
      const orig=pf.fire.bind(pf);
      pf.fire=(o)=>{ b.__shots.push({ kind:o.kind, color:o.color, size:o.size }); return orig(o); };
      pf.__shotRec=true;
    }
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("j")');
  await wait(900);
  await ev('window.__game.opts.input.keys.delete("j")');
  await waitFor('window.__game.bossMode.__shots.length > 0', 12000, 'holy shot');
  const shots = JSON.parse(await ev('JSON.stringify(window.__game.bossMode.__shots)'));
  console.log('⑧ 普攻弹体：', JSON.stringify(shots));
  const holyShot = shots.find((s) => s.kind === 'holyBolt');
  ok(!!holyShot, '玲珑普攻走圣光能量弹（不再复用金色箭矢）');
  ok(holyShot.color === 0xffe2a6 && holyShot.size >= 0.5, '圣光弹颜色/体量独立配置');

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   '));
    throw new Error('页面有未捕获异常');
  }
  console.log('\n竞技场新口径技能（玲珑 M4）：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
