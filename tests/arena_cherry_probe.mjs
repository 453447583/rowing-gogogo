// 竞技场新口径技能验收（M3 樱桃 · 剑意连斩）
//   ① 4 格 = 三段斩 / 踏风突刺 / 剑心守御 / 剑意风暴，大招换成万剑归宗
//   ② 三段斩：连按 1 出三段，伤害递增，第三段后回到 CD
//   ③ 剑意：命中叠层，满 3 层下一击 ×1.4 并回血、脚下亮环
//   ④ 踏风突刺：位移 6m + 路径 AoE 命中
//   ⑤ 剑心守御：挂 0.6s 格挡窗口
//   ⑥ 剑意风暴：自身 4.5m 圆形 AoE，0.18s 后结算
//   ⑦ 万剑归宗：鼠标落点 6m 剑阵，1.3s 后 200 伤害 + 减速
// 用法：node tests/arena_cherry_probe.mjs（需先 npm run build）
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-cherry-' + Date.now());
const port = 9691;
const httpPort = 5196;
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
  await ev('localStorage.setItem("rr-character-id","girl01")');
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
    });
  })()`));
  console.log('① 技能槽：', JSON.stringify(slots));
  ok(slots.cid === 'girl01', '本机角色是樱桃');
  ok(slots.ids.join(',') === 'tripleSlash,windDash,swordGuard,swordStorm', '只剩 4 个技能，全部来自竞技场表');
  ok(slots.cd.join(',') === '6,9,12,14', 'CD 为 6/9/12/14');
  ok(slots.ult === 'ultWanJian' && slots.ultGround && slots.ultRadius === 6, '大招换成万剑归宗（落点 6m）');

  await waitFor(`!!window.__game.bossMode.players.get(window.__game.bossMode.myId)?.rig?.loaded`, 45000, 'rig loaded');
  await wait(1400);

  // 加点 1~4，钉住一个敌人
  const foeId = await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.level=6; me.skillPoints=8;
    for (const n of [1,2,3,4]) {
      window.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit'+n,ctrlKey:true,bubbles:true}));
    }
    me.footPos.set(12, 0.55, 0); me.footY=0.55; me.footHeading=0;
    b.camYaw=0; b.mouse=null; b.lockId=null; b.lockKind=null;
    const foe=[...b.players.values()].find((q)=>q!==me && q.team!==me.team);
    foe.footPos.set(12, 0.55, 2.2);
    foe.footY=0.55; foe.hp=foe.maxHp; foe.invuln=0; foe.spawnProtect=false; foe.noTarget=0; foe.knockT=99;
    if (foe.lastHitters) foe.lastHitters.clear();
    return foe.id;
  })()`);
  const ranks = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).skills.map((s)=>s.rank).join(",")');
  console.log('   加点后 rank =', ranks, '｜ foe =', foeId);
  ok(ranks === '1,1,1,1', '1~4 招各 1 级');

  const foeHp = () => ev(`window.__game.bossMode.players.get('${foeId}').hp`);
  const reset = (foeZ) => ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    me.mana=me.maxMana; me.hp=me.maxHp; me.swordStacks=0; me.swordT=0; me.guardT=0; me.guardCfg=null;
    me.slashStage=0; me.slashChainT=0;
    me.skills.forEach((s)=>{s.cdLeft=0;});
    me.footPos.set(12,0.55,0); me.footY=0.55; me.footHeading=0; b.camYaw=0; b.mouse=null;
    f.footPos.set(12,0.55,${foeZ}); f.footY=0.55; f.hp=f.maxHp; f.knockT=99;
    f.invuln=0; f.spawnProtect=false; f.noTarget=0;
    if (f.lastHitters) f.lastHitters.clear();
    return 1;
  })()`);
  // 无头机 rAF 仅 ~3fps：改为手动驱动逻辑帧（b.update(0.05)），按键保持/判定期都在游戏时间里确定完成
  const tick = (n) => ev(`(function(){ const b=window.__game.bossMode; for(let i=0;i<${n};i++) b.update(0.05); return 1; })()`);
  const press = async (key, holdMs = 150, afterMs = 400) => {
    await ev(`window.__game.opts.input.keys.add("${key}")`);
    await tick(Math.max(2, Math.ceil(holdMs / 50)));
    await ev(`window.__game.opts.input.keys.delete("${key}")`);
    await tick(Math.max(2, Math.ceil(afterMs / 50)));
  };

  // ---------- ② 三段斩连段 ----------
  const slashSnap = () => ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    return JSON.stringify({ hp:f.hp, stage:me.slashStage, chain:+me.slashChainT.toFixed(2),
      cd:+me.skills[0].cdLeft.toFixed(1), stack:me.swordStacks });
  })()`);
  // 无头慢帧：按键后轮询到这一段的伤害真正落入血量再读状态（段位在松键帧先变，伤害帧可能晚一帧）
  const slashOnce = async (prevHp) => {
    await press('1', 100, 260);
    let st = JSON.parse(await slashSnap());
    for (let i = 0; i < 8 && !(st.hp < prevHp); i++) {
      await tick(2);
      st = JSON.parse(await slashSnap());
    }
    return st;
  };
  await reset(2.2);
  const hpA0 = await foeHp();
  const s1 = await slashOnce(hpA0);
  const s2 = await slashOnce(s1.hp);
  const s3 = await slashOnce(s2.hp);
  const d1 = hpA0 - s1.hp;
  const d2 = s1.hp - s2.hp;
  const d3 = s2.hp - s3.hp;
  console.log('② 三段斩：伤害', d1, d2, d3, '｜ 段数', s1.stage, s2.stage, s3.stage, '｜ 结束后 CD', s3.cd);
  ok(d1 >= 30 && d2 >= d1 && d3 > d1 * 1.2, `三段伤害递增（${d1}/${d2}/${d3}）`);
  ok(s1.stage === 1 && s2.stage === 2 && s3.stage === 0, '连段段数 1→2→3，第三段后清空');
  ok(s3.cd > 3, '第三段结束后真正进入 CD');
  ok(s3.stack >= 3, '三次命中叠满 3 层剑意');

  // ---------- ③ 剑意：满层 ×1.4 + 回血 + 脚下亮环 ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.swordStacks=3; me.swordT=4; me.hp=200; me.skills[3].cdLeft=0; me.mana=me.maxMana;
    const f=b.players.get('${foeId}'); f.hp=f.maxHp; f.footPos.set(12,0.55,2.5); f.invuln=0;
    return 1;
  })()`);
  await wait(150);
  const ringDiag = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    return JSON.stringify({
      ring:!!b.swordRing, vis:b.swordRing?b.swordRing.visible:null,
      stacks:me.swordStacks, t:+(me.swordT||0).toFixed(2), id:me.id, myId:b.myId, alive:me.alive,
    });
  })()`));
  console.log('③ 诊断：', JSON.stringify(ringDiag));
  const ringOn = !!ringDiag.vis;
  const hpB0 = await foeHp();
  await press('4', 120, 700);
  const buff = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    return JSON.stringify({ dmg:f.hp ? ${hpB0} - f.hp : 0, stacks:me.swordStacks, hp:Math.round(me.hp) });
  })()`));
  console.log('③ 剑意：满层亮环=', ringOn, '｜ 剑意风暴伤害', buff.dmg, '｜ 层数', buff.stacks, '｜ 自身 hp', buff.hp);
  ok(ringOn, '满 3 层时脚下显示剑意环');
  ok(buff.dmg >= 120, `满层这一击吃 ×1.4（90→${buff.dmg}）`);
  ok(buff.stacks === 0, '满层命中后清空剑意');
  ok(buff.hp >= 225, `满层命中回血 30（200→${buff.hp}）`);

  // ---------- ④ 踏风突刺：位移 + 路径 AoE ----------
  await reset(4);
  const z0 = await ev('+window.__game.bossMode.players.get(window.__game.bossMode.myId).footPos.z.toFixed(2)');
  const hpC0 = await foeHp();
  await press('2', 120, 800);
  const dash = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    return JSON.stringify({ z:+me.footPos.z.toFixed(2), dmg:${hpC0} - f.hp });
  })()`));
  console.log('④ 踏风突刺：z', z0, '→', dash.z, '｜ 路径伤害', dash.dmg);
  ok(dash.z - z0 >= 4.5, `沿瞄准方向突进 ${Math.round((dash.z - z0) * 10) / 10}m`);
  ok(dash.dmg >= 35, `路径上的敌人吃到 45 伤害（实际 ${dash.dmg}）`);

  // ---------- ⑤ 剑心守御：格挡窗口 ----------
  await reset(2.2);
  await press('3', 100, 150);
  const guardA = JSON.parse(await ev(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return JSON.stringify({ t:+ (me.guardT||0).toFixed(2), cfg:me.guardCfg });
  })()`));
  for (let i = 0; i < 40; i++) {
    const t = await ev('+ (window.__game.bossMode.players.get(window.__game.bossMode.myId).guardT||0).toFixed(2)');
    if (t === 0) break;
    await wait(150);
  }
  const guardB = await ev('+ (window.__game.bossMode.players.get(window.__game.bossMode.myId).guardT||0).toFixed(2)');
  console.log('⑤ 剑心守御：', JSON.stringify(guardA), '｜ 0.8s 后', guardB);
  ok(guardA.t > 0 && guardA.cfg?.heal === 35 && guardA.cfg?.reduction === 0.6, '格挡窗口挂上（减伤 60% / 回血 35）');
  ok(guardB === 0, '格挡窗口结束后自动清空');

  // ---------- ⑥ 剑意风暴：自身圆形 AoE ----------
  await reset(3.2);
  const zoneCfg = await ev(`(function(){
    const b=window.__game.bossMode;
    b.__zones=[];
    const arr=b.arenaZones;
    if(!arr.__patched){ const orig=arr.push.bind(arr); arr.push=(z)=>{ b.__zones.push({delay:z.delay,radius:z.radius}); return orig(z); }; arr.__patched=true; }
    return 1;
  })()`);
  const hpD0 = await foeHp();
  await press('4', 120, 700);
  const storm = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, f=b.players.get('${foeId}');
    return JSON.stringify({ zones:b.__zones.length, cfg:b.__zones[0]||null, dmg:${hpD0}-f.hp });
  })()`));
  console.log('⑥ 剑意风暴：', JSON.stringify(storm), '｜ 圆=', zoneCfg);
  ok(storm.zones >= 1, '释放后出现自身圆形指示圈');
  ok(Math.abs(storm.cfg.radius - 4.5) < 0.05 && storm.cfg.delay > 0.1, '4.5m 半径 + 短读条');
  ok(storm.dmg >= 80, `圈内敌人吃 90 伤害（实际 ${storm.dmg}）`);

  // ---------- ⑦ 万剑归宗：落点剑阵 ----------
  await reset(2.2);
  const ultId = await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${foeId}');
    me.ultRank=1; me.energy=999; me.mana=me.maxMana;
    f.footPos.set(12, 0.55, 7.2); f.footY=0.55; f.hp=f.maxHp; f.invuln=0; f.knockT=99;
    b.__ultHp0=f.hp;
    return me.ult.id;
  })()`);
  await ev('window.__game.opts.input.keys.add("0")');
  const ultCast = await waitFor(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    if(!me.ultCast) return null;
    return JSON.stringify({ radius:me.ultCast.radius, ax:+me.ultCast.ax.toFixed(1), az:+me.ultCast.az.toFixed(1), ring:!!me.ultCast.ring });
  })()`, 4000, 'ult cast');
  await waitFor('!window.__game.bossMode.players.get(window.__game.bossMode.myId).ultCast', 6000, 'ult hit');
  await ev('window.__game.opts.input.keys.delete("0")');
  const ultRes = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, f=b.players.get('${foeId}');
    return JSON.stringify({ dmg:b.__ultHp0 - f.hp, slow:+(f.slowT||0).toFixed(1) });
  })()`));
  console.log('⑦ 万剑归宗：', ultId, ultCast, '｜', JSON.stringify(ultRes));
  ok(JSON.parse(ultCast).radius === 6 && JSON.parse(ultCast).ring, '落点剑阵圈 6m（带读条圈）');
  ok(ultRes.dmg >= 60, `剑阵命中造成伤害（实际 ${ultRes.dmg}）`);
  ok(ultRes.slow > 0, '命中后挂减速');

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   '));
    throw new Error('页面有未捕获异常');
  }
  console.log('\n竞技场新口径技能（樱桃 M3）：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
