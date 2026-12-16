// 竞技场新口径技能验收（M1 紫瞳）
//   ① 技能槽 1~4 来自 arenaAbilities，5/6 仍走旧表
//   ② 1 键前摇结束才挂标记（不是瞬发）
//   ③ 1→2 连招：命中带标记者吃加成并清标记
//   ④ 4 键地面延迟圈：先出圈、0.6s 后才结算
// 用法：node tests/arena_ability_probe.mjs（需先 npm run build）
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-ability-' + Date.now());
const port = 9688;
const httpPort = 5193;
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
  // 无头下避免后台节流把 rAF 停掉（否则标记不倒数、弹道不飞行，断言会假超时）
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
      // 无头 Edge 软件光栅下 Effekseer 的贴图/WASM 噪音（真机不出现），与官方探针同口径忽略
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
  await ev('localStorage.setItem("rr-character-id","shushi01")');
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
      keys: me.skills.map((s)=>s.key),
      ab: me.skills.map((s)=>!!s.ability),
      cd: me.skills.map((s)=>s.cd),
    });
  })()`));
  console.log('① 技能槽：', JSON.stringify(slots));
  ok(slots.cid === 'shushi01', '本机角色是紫瞳');
  ok(slots.ids.join(',') === 'soulBrand,shadowOverload,runePrison,doomField', '紫瞳只剩 4 格，全部来自竞技场表');
  ok(slots.ab.every(Boolean), '4 格都带 ability 标记');
  ok(slots.ids.length === 4, '5/6 格已删除（竞技场不影响 PVE / 怪物 / 海克斯）');
  ok(slots.cd.join(',') === '6,7,11,14', 'CD 为 6/7/11/14');

  // T9：确认新裁段动作真的加载进 CharacterRig（而不是缓存了旧 GLB）
  await waitFor(`!!window.__game.bossMode.players.get(window.__game.bossMode.myId)?.rig?.loaded`, 45000, 'rig loaded');
  const rig = JSON.parse(await ev(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    const has=(k)=>!!(me.rig && me.rig.actions && me.rig.actions.get(k));
    return JSON.stringify({ w:has('castSoulW'), r:has('castSoulR'), bolt:has('castBoltW'), doom:has('castDoomR') });
  })()`));
  ok(rig.w && rig.r && rig.bolt && rig.doom, 'T9 裁段动作已加载（castSoulW/R、castBoltW、castDoomR）');

  // 诊断：技能特效是否真的加载成功（不是名字写错/素材缺失），以及开局技能点
  await wait(1600);
  const fxState = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), fx=b.fx;
    const keys=['charDark1','charDarkAura','charMagicFire','charMagic2Fire','fxDark2','fxCosmicMist','charMagicOrbit2','fxMagicCircle','fxMagicDark','fxMagicArea'];
    const items={};
    for(const k of keys) items[k]=fx.effects[k]?'loaded':(k in fx.effects?'FAILED':'absent');
    return JSON.stringify({ctx:!!fx.ctx, level:me.level, sp:me.skillPoints, items});
  })()`));
  console.log('诊断 fx：', JSON.stringify(fxState));

  // ---------- 学会 1~4，并把一个敌人钉在面前 ----------
  const foeId = await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.level=6; me.skillPoints=8;
    for (const n of [1,2,3,4]) {
      window.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit'+n,ctrlKey:true,bubbles:true}));
    }
    // 挪到中线侧面：离双方塔和兵线都远，避免塔弹/小兵把血量断言搅乱
    me.footPos.set(12, 0.55, 0); me.footY=0.55;
    const foe=[...b.players.values()].find((q)=>q!==me && q.team!==me.team);
    foe.footPos.set(12, 0.55, 6);
    foe.footY=0.55; foe.hp=foe.maxHp; foe.invuln=0; foe.spawnProtect=false; foe.noTarget=0;
    foe.knockT=99; // 钉住不动，保证地面圈测试可复现
    if (foe.lastHitters) foe.lastHitters.clear();
    b.lockId=foe.id; b.lockKind='player'; b.lockIdleT=-1e9;
    return foe.id;
  })()`);
  const ranks = await ev(`window.__game.bossMode.players.get(window.__game.bossMode.myId).skills.map((s)=>s.rank).join(',')`);
  console.log('   加点后 rank =', ranks, '｜ foe =', foeId);
  ok(ranks === '1,1,1,1', '1~4 招各 1 级');

  const foeHp = () => ev(`window.__game.bossMode.players.get('${foeId}').hp`);
  const foeMark = () => ev(`(function(){const f=window.__game.bossMode.players.get('${foeId}');return +(f.marks&&f.marks.soul||0).toFixed(2);})()`);

  // ---------- ② 1 键：按住亮指示器，松开才进前摇 ----------
  await ev('(function(){const b=window.__game.bossMode,me=b.players.get(b.myId);me.mana=me.maxMana;return 1})()');
  const hp0 = await foeHp();
  await ev('window.__game.opts.input.keys.add("1")');
  await wait(800);
  const aimLock = await ev('!!(window.__game.bossMode.aimFx && window.__game.bossMode.aimFx.lock.visible)');
  const markEarly = await foeMark();
  const cdEarly = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).skills[0].cdLeft');
  ok(aimLock, '按住 1 键显示锁定指示器');
  ok(!markEarly, '按住期间不结算（松开才放）');
  ok(cdEarly === 0, '按住期间还没进 CD');
  await ev('window.__game.opts.input.keys.delete("1")');
  const markLate = await waitFor(`(function(){const f=window.__game.bossMode.players.get('${foeId}');return (f.marks&&f.marks.soul)>0;})()`, 8000, 'soul mark');
  const hp1 = await foeHp();
  console.log('② 烙印：aimLock=', aimLock, '｜ hp', hp0, '→', hp1);
  ok(!!markLate, '松开后前摇结束挂上 soul 标记');
  ok(hp1 < hp0, '灵魂烙印造成伤害');

  // ---------- ③ 1→2 连招：带标记吃加成并清标记 ----------
  const hp2 = await foeHp();
  await wait(120);
  await ev('window.__game.opts.input.keys.add("2")');
  await wait(800);
  const aimLine = await ev('!!(window.__game.bossMode.aimFx && window.__game.bossMode.aimFx.line.visible)');
  await ev('window.__game.opts.input.keys.delete("2")');
  await waitFor(`(function(){const f=window.__game.bossMode.players.get('${foeId}');return !(f.marks&&f.marks.soul>0);})()`, 8000, 'combo consume');
  await wait(200);
  const hp3 = await foeHp();
  const dealt = hp2 - hp3;
  console.log('③ 暗影过载：瞄准线=', aimLine, '｜ hp', hp2, '→', hp3, '｜ 伤害', dealt);
  ok(aimLine, '按住 2 键显示直线指示器');
  ok(dealt > 55 * 1.3, `带标记命中吃 1.4 倍加成（实际 ${dealt}）`);

  // ---------- ④ 4 键：先出圈，0.6s 后才结算 ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    me.mana=me.maxMana;
    // 排除自动普攻干扰：被测的是落点圈 0.6s 延迟，不是普攻伤害（否则 hp 先被自动普攻打掉会误判间隔 0ms）
    me.atkCd=999; b.lockId=null; b.lockKind=null;
    f.footPos.set(12, 0.55, 6); f.knockT=99; f.hp=f.maxHp;
    if (f.lastHitters) f.lastHitters.clear();
    // 页内计时：记录「圈第一次出现」和「第一次掉血」的间隔，避开无头低帧率的采样抖动
    const t0 = performance.now();
    window.__zoneProbe = { hp0: f.hp, zoneAt: 0, hitAt: 0 };
    // 无头慢帧/后台节流下 setInterval 会被饿到 ~1s，改用 rAF 逐帧采样（与游戏帧同步，分辨率=帧间隔）
    const tick = () => {
      const pr = window.__zoneProbe;
      if (!pr) return;
      if (!pr.zoneAt && b.arenaZones.length > 0) pr.zoneAt = performance.now() - t0;
      if (pr.zoneAt && f.hp < pr.hp0) { pr.hitAt = performance.now() - t0; return; }
      if (!pr.hitAt) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return 1;
  })()`);
  await wait(120);
  await ev('window.__game.opts.input.keys.add("4")');
  await wait(800);
  const aimCircle = await ev('!!(window.__game.bossMode.aimFx && window.__game.bossMode.aimFx.circle.visible)');
  await ev('window.__game.opts.input.keys.delete("4")');
  await waitFor('window.__zoneProbe && window.__zoneProbe.hitAt > 0', 25000, 'zone hit');
  const zp = JSON.parse(await ev('JSON.stringify(window.__zoneProbe)'));
  const hp5 = await foeHp();
  console.log('④ 厄运领域：圈指示=', aimCircle, '｜', JSON.stringify(zp), '｜ 落地后 hp', hp5);
  ok(aimCircle, '按住 4 键显示落点圆圈');
  ok(zp.zoneAt > 0, '松开后先出现落点提示圈');
  ok(zp.hitAt - zp.zoneAt >= 480, `圈亮起后才结算（间隔 ${Math.round(zp.hitAt - zp.zoneAt)}ms）`);
  ok(hp5 < zp.hp0, '圈内目标掉血');

  // ---------- ⑤ 无效目标：松开取消，不进 CD 不扣蓝 ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    b.lockId=null; b.lockKind=null;
    me.mana=me.maxMana;
    return 1;
  })()`);
  await wait(120);
  await ev('window.__game.opts.input.keys.add("3")');
  await wait(800);
  await ev('window.__game.opts.input.keys.delete("3")');
  await wait(400);
  const st = JSON.parse(await ev(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return JSON.stringify({ cd:+me.skills[2].cdLeft.toFixed(2), mana:me.mana, max:me.maxMana });
  })()`));
  console.log('⑤ 无效目标取消：', JSON.stringify(st));
  ok(st.cd === 0 && st.mana === st.max, '指向技无锁定目标时松开取消：不进 CD 不扣蓝');

  // ---------- ⑥ 普攻弹体：紫瞳必须是虚空弹，不能和药师共用金色箭 ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    b.lockId=f.id; b.lockKind='player'; b.lockIdleT=-1e9;
    me.atkCd=0; me.mana=me.maxMana;
    f.footPos.set(12,0.55,7); f.hp=f.maxHp; f.knockT=99;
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
  await wait(700);
  await ev('window.__game.opts.input.keys.delete("j")');
  const shotRec = await waitFor('window.__game.bossMode.__shots.length > 0', 8000, 'basic shot');
  const shots = JSON.parse(await ev('JSON.stringify(window.__game.bossMode.__shots)'));
  console.log('⑥ 普攻弹体：', JSON.stringify(shots));
  const voidShot = shots.find((s) => s.kind === 'voidBolt');
  ok(!!voidShot, '紫瞳普攻走虚空能量弹（不再复用金色箭矢）');
  ok(voidShot.color === 0x9b5cff && voidShot.size >= 0.5, '虚空弹颜色/体量独立配置');

  // ---------- 收尾 ----------
  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   '));
    throw new Error('页面有未捕获异常');
  }
  console.log('\n竞技场新口径技能（紫瞳 T2 / T3）：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
