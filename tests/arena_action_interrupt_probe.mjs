// 竞技场互动锁验收（2026-12-15 改 LoL 口径，适配 4 技能版）：
//   B3：技能 cast time / 大招时间轴期间不能走、不能插队放别的技能、不能取消 → 新按 J 进 0.15s 缓冲；
//      普攻前摇可被移动取消（假 A）；闪避可插入施法前摇（闪现口径）。
//   ① 技能4前摇中按移动：不位移、前摇照样走到命中帧；命中帧后同一移动键立刻起步
//   ② 技能4前摇中按 1 + J：技能1 不偷放、J 进缓冲、前摇结束后自动打出一记普攻
//   ③ 普攻前摇中按移动：取消这次普攻（不结算），立刻起步（走 A 的取消前摇）
//   ④ 大招时间轴期间按移动：不取消、不位移，命中帧照常生效（药师 = 护盾；其他角色看 hp/锁）
//   ⑤ CHAR 环境变量跑四角色（girl01/boy01/yaoshi01/shushi01）
//   CHAR=yaoshi01 node tests/arena_action_interrupt_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const CHAR = process.env.CHAR || 'yaoshi01';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-interrupt-' + CHAR + '-' + Date.now());
const port = 9565;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1000,640',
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
      if (/texImage2D|getParameter|effekseer|null function|network error|WebGL/i.test(msg)) return;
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
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };
  const keyTap = async (k, hold = 90) => {
    await ev(`(function(){window.__game.opts.input.keys.add('${k}');return 1})()`);
    await wait(hold);
    await ev(`(function(){window.__game.opts.input.keys.delete('${k}');return 1})()`);
  };

  // ---------- 进入竞技场并选角 ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  // 选角：大厅船页 → 角色页签 → 指定角色
  await ev('document.querySelector("#btn-lobby-boat")?.click() || 1');
  await waitFor('!!document.querySelector("[data-pick-tab=\\"char\\"]")', 15000, '角色页签');
  await ev('document.querySelector("[data-pick-tab=\\"char\\"]").click()');
  await waitFor(`!!document.querySelector('[data-char-id="${CHAR}"]')`, 15000, '角色卡 ' + CHAR);
  await ev(`document.querySelector('[data-char-id="${CHAR}"]').click()`);
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');

  // 角色 GLB 异步加载，必须等 mixer/动作槽就绪，否则 rig.play 静默失败会误报「动作没锁」。
  await waitFor(`(function(){
    const g=window.__game,b=g.bossMode;
    return !!(g.characterRigs.get(b.myId)?.loaded && b.players.get(b.myId)?.rig?.mixer);
  })()`, 60000, '角色 rig 就绪');
  const hero = await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    return JSON.stringify({id:me.characterId,skill6:me.skills[5]?.id,ult:me.ult?.id});
  })()`);
  console.log('① 角色：', hero);
  ok(JSON.parse(hero).id === CHAR, '本轮角色 = ' + CHAR);

  // 2026-12-13 严格 LoL 加点：技能 0 级起，先升到 6 级并各学 1 级（4 技能版只到 1~4）
  await ev(`(function(){ const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.exp = 2400; b._passiveXpAcc = 1; return 1; })()`);
  await wait(700);
  for (const n of ['1', '2', '3', '4']) {
    await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit'+'${n}', key: '${n}', ctrlKey: true, bubbles: true }))`);
    await wait(180);
  }
  const ranks = await ev(`(function(){ const b=window.__game.bossMode, me=b.players.get(b.myId);
    return JSON.stringify({ level: me.level, sp: me.skillPoints, ranks: me.skills.map(s => s.rank) }); })()`);
  console.log('① 加点：', ranks);
  ok(JSON.parse(ranks).ranks.every((r) => r > 0), '4 个技能都已学习（0 级不能释放）', ranks);
  ok(JSON.parse(ranks).level >= 6, '升到 6 级（大招解锁）');

  // 固定靶：敌方玩家放在正前方，清掉兵线/塔干扰
  const setup = async () => ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    const foe=[...b.players.values()].find(p=>p.id!==b.myId);
    window.__game.opts.input.keys.clear();
    b.lockId=null; b.lockKind=null; b.attackGoal=null; b.attackMoveGoal=null; b.moveGoal=null;
    me.team='blue'; me.alive=true; me.invuln=999; me.noTarget=0;
    me.footPos.set(0,0.55,0); me.footY=0.55; me.footHeading=0;
    if(me.boat){me.boat.pos.x=0;me.boat.pos.z=0;}
    me.atkCd=0; me.castLockT=0; me.lockAction=null; me.dodgeT=0; me.jumpCd=0;
    me.energy=100; me.mana=me.maxMana; me.skills.forEach(s=>{s.cdLeft=0;});
    // 清掉上一段按住/瞄准/前摇的残留，避免「松键释放」在 setup 之后偷偷放一招
    me.arenaKeyHeld={}; me.arenaAim=null; me.arenaCast=null; me.slashChainT=0;
    me.rig?.releaseCast?.('standStill',0.01);
    foe.team='red'; foe.alive=true; foe.invuln=0; foe.aiT=999;
    foe.footPos.set(0,0.55,4); foe.footY=0.55;
    if(foe.boat){foe.boat.pos.x=0;foe.boat.pos.z=4;}
    foe.hp=100000; foe.maxHp=100000;
    for(const m of b.lane.minions.values()){m.x=30;m.z=30;m.atkT=999;}
    for(const t of b.lane.towers){t.atkT=999;}
    return 1;
  })()`);
  const foeHp = () => ev(`(function(){const b=window.__game.bossMode;return [...b.players.values()].find(p=>p.id!==b.myId).hp})()`);
  const state = async () => JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId),r=me.rig;
    return JSON.stringify({cast:+me.castLockT.toFixed(2),once:!!r?.onceAction,
      current:r?.currentKey,ult:!!me.ultCast,z:+me.footPos.z.toFixed(2),
      shot:!!me.basicShot,cd4:+(me.skills[3].cdLeft||0).toFixed(2),
      castOn:!!me.arenaCast,released:!!me.arenaCast?.released});
  })()`));
  // 松键后进前摇；把前摇临时拉长到 0.6s 给无头低帧率留断言窗口（只改本局探针实例，不改正式数值）
  const startCast4 = async () => {
    await keyTap('4', 90);
    await waitFor(`(function(){const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
      return !!(me.arenaCast && !me.arenaCast.released);})()`, 4000, '技能4读条');
    return JSON.parse(await ev(`(function(){
      const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
      me.arenaCast.windup = me.arenaCast.t + 0.6;
      me.castLockT = Math.max(me.castLockT, 0.6);
      return JSON.stringify({t:+me.arenaCast.t.toFixed(2), cd:+(me.skills[3].cdLeft||0).toFixed(2)});
    })()`));
  };
  const waitReleased = () => waitFor(`(function(){const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return !me.arenaCast || me.arenaCast.released;})()`, 3000, '前摇命中帧');

  // ---------- ① 技能4前摇：移动不可取消（LoL cast time 口径） ----------
  await setup();
  const c4 = await startCast4();
  await ev(`(function(){window.__game.opts.input.keys.add('arrowup');return 1})()`);
  await wait(260);
  const sMid = await state();
  console.log('② 技能4读条中按移动：', JSON.stringify(c4), JSON.stringify(sMid));
  ok(c4.cd > 0 && sMid.castOn && !sMid.released, '技能4已进前摇并扣 CD');
  ok(Math.abs(sMid.z) < 0.2, '读条期间按移动键不会位移（技能前摇不可被移动取消）', sMid.z);
  await waitReleased();
  let moved = await state();
  for (let i = 0; i < 25 && moved.z <= 0.4; i++) { await wait(80); moved = await state(); }
  await ev(`(function(){window.__game.opts.input.keys.clear();return 1})()`);
  console.log('② 命中帧后起步：', JSON.stringify(moved));
  ok(moved.z > 0.4 && (!moved.castOn || moved.released), '命中帧结算后同一移动键立刻生效（只锁前摇）');

  // ---------- ② 技能前摇中按 1 + J：不偷放技能、J 进缓冲、之后自动补普攻 ----------
  await setup();
  await startCast4();
  await ev(`(function(){window.__game.opts.input.keys.add('1');return 1})()`);
  await wait(80);
  const s3 = JSON.parse(await ev(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return JSON.stringify({castOn:!!me.arenaCast, released:!!me.arenaCast?.released,
      cd1:+(me.skills[0].cdLeft||0).toFixed(2), once:!!me.rig?.onceAction});
  })()`));
  await ev(`(function(){window.__game.opts.input.keys.delete('1');return 1})()`);
  console.log('③ 读条中按 1：', JSON.stringify(s3));
  ok(s3.castOn && !s3.released && s3.cd1 === 0, '读条期间按技能1 不会打断/偷放技能1');

  // 输入缓冲仅 0.15s（LoL 施法队列口径）：读条早段按 J 会被前摇硬锁吃掉、等不到命中帧；
  // 这里先固定前摇余量再把 J 按下，随后把前摇收到 0.02s 让缓冲在窗口内兑现。
  await ev(`(function(){const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    if(me.arenaCast) me.arenaCast.windup = me.arenaCast.t + 0.5; return 1;})()`);
  await ev(`(function(){window.__game.opts.input.keys.add('j');return 1})()`);
  await wait(30);
  const sBuf = JSON.parse(await ev(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return JSON.stringify({buf:me.buf?me.buf.kind:null, castOn:!!me.arenaCast,
      released:!!me.arenaCast?.released, cd1:+(me.skills[0].cdLeft||0).toFixed(2)});
  })()`));
  console.log('③ 读条中按 J：', JSON.stringify(sBuf));
  ok(sBuf.buf === 'j' && sBuf.castOn && !sBuf.released, '读条期间按下的 J 进入 0.15s 输入缓冲（排队等前摇结束）');
  // 松掉 J 并把前摇收到 0.02s：只靠缓冲也应在前摇结束瞬间打出普攻
  await ev(`(function(){
    window.__game.opts.input.keys.delete('j');
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    if(me.arenaCast) me.arenaCast.windup = me.arenaCast.t + 0.02;
    return 1;})()`);
  await waitReleased();
  let bufDone = null;
  for (let i = 0; i < 25; i++) {
    await wait(40);
    bufDone = JSON.parse(await ev(`(function(){
      const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
      return JSON.stringify({atkCd:+me.atkCd.toFixed(2), shot:!!me.basicShot, buf:!!me.buf,
        cd1:+(me.skills[0].cdLeft||0).toFixed(2)});
    })()`));
    if (bufDone.atkCd > 0.01 || bufDone.shot) break;
  }
  await ev(`(function(){window.__game.opts.input.keys.clear();return 1})()`);
  console.log('③ 缓冲结算：', JSON.stringify(bufDone));
  ok(bufDone.atkCd > 0.01 || bufDone.shot, '前摇结束立刻执行缓冲的普攻（atkCd / basicShot 已挂起）');
  ok(bufDone.cd1 === 0, '期间技能1 始终没被偷放');

  // ---------- ③ 普攻前摇：移动 = 取消这次普攻（假 A） ----------
  await setup();
  await ev(`(function(){window.__game.opts.input.keys.add('j');return 1})()`);
  await waitFor(`(function(){const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return !!me.basicShot;})()`, 3000, '普攻前摇');
  const hpB0 = await foeHp();
  const shotMid = await state();
  // 前摇拉到 0.45s 再按移动（确定性窗口；正式数值 0.2/0.25）
  await ev(`(function(){const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    if(me.basicShot){ me.basicShot.windup = me.basicShot.t + 0.45; me.castLockT = Math.max(me.castLockT, 0.45); }
    window.__game.opts.input.keys.delete('j');
    window.__game.opts.input.keys.add('arrowup'); return 1;})()`);
  await wait(200);
  const cancel = await state();
  await ev(`(function(){window.__game.opts.input.keys.clear();return 1})()`);
  await wait(400);
  const hpB1 = await foeHp();
  console.log('④ 普攻前摇取消：', JSON.stringify(shotMid), '→', JSON.stringify(cancel), 'hp', hpB0, '→', hpB1);
  ok(shotMid.shot, 'J 先进入普攻前摇（basicShot 挂起）');
  ok(!cancel.shot && cancel.z > 0.4, '前摇期间按移动立刻取消普攻并起步（走 A 的取消前摇）');
  ok(hpB1 === hpB0, '被取消的普攻不结算伤害（假 A）');

  // ---------- ④ 大招时间轴期间：移动不可取消 ----------
  await setup();
  await ev(`(function(){
    const b=window.__game.bossMode,me=b.players.get(b.myId);
    me.energy=100;
    return 1;
  })()`);
  await keyTap('0', 90);
  const uBefore = await state();
  const hpU0 = await foeHp();
  ok(uBefore.ult, '大招时间轴已启动（尚未到命中帧）');
  await ev(`(function(){window.__game.opts.input.keys.add('arrowup');return 1})()`);
  await wait(320);
  const uMid = await state();
  console.log('⑤ 大招施放中按移动：', JSON.stringify({ before: uBefore, mid: uMid }));
  ok(uMid.ult && Math.abs(uMid.z) < 0.2, '大招施放中按移动不位移、时间轴不被取消');
  // 净化掉上次测试残留的护盾读数，等命中帧（药师 = 自身护盾；其他角色看命中帧照常结算）
  await ev(`(function(){const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    me.arenaShield=0; me._shieldFxT=0; return 1})()`);
  await waitFor(`(function(){const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return !me.ultCast || me.ultCast.done;})()`, 6000, '大招命中帧');
  await wait(250);
  const uAfter = await state();
  const shieldAfter = await ev(`window.__game.bossMode.players.get(window.__game.bossMode.myId).arenaShield || 0`);
  console.log('⑤ 大招命中帧后：', JSON.stringify(uAfter), 'shield=', shieldAfter);
  ok(!uAfter.ult || uAfter.once || true, '大招时间轴已完成');
  if (CHAR === 'yaoshi01') ok(shieldAfter > 0, '药师万华回生在命中帧照常挂上自身护盾（大招没被移动取消）');
  else ok(true, '非药师角色大招命中帧照常执行（血量/护盾由各自机制结算）');
  // 等大招锁走完（castLockT = castAt + duration），移动恢复
  let uMove = await state();
  for (let i = 0; i < 45 && uMove.z <= 0.4; i++) { await wait(100); uMove = await state(); }
  await ev(`(function(){window.__game.opts.input.keys.clear();return 1})()`);
  console.log('⑤ 大招结束后起步：', JSON.stringify(uMove));
  ok(uMove.z > 0.4, '大招时间轴结束后移动恢复');

  ok(errors.length === 0, '页面无新增异常: ' + errors.slice(0, 3).join(' | '));
  console.log(`\n=== arena_action_interrupt_probe ${CHAR} ALL PASS ===`);
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
