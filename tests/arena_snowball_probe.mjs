// E1 雪球（Mark/Dash）验收（2026-12-15）：
//   ① F 键丢直线雪球（17m / 26m/s / 35 魔法伤害）→ 穿透小兵只命中英雄，命中挂 3s 标记，CD 12s
//   ② 命中后 HUD 独立雪球格进入 mark 态（不占 #hero-skill-bar 槽位），hudData.snowball 有值
//   ③ 远端 arenaSkill(skillId:'snowball') 回放：生成本地 visualOnly 雪球弹体，不二次扣血
//   ④ 标记期间再按 F → 冲脸到目标身前 1.2m，清标记/无冲撞伤害，CD 不重置
//   ⑤ D 键不再触发雪球（恢复纯右移）；CD 中按 F 不产生新雪球；无新消息类型（走既有 arenaSkill）
// 用法：node tests/arena_snowball_probe.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { ARENA_SNOWBALL } from '../src/data/arenaAbilities.js';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const shotDir = 'D:/d3game-tmp';
const profile = path.resolve(shotDir + '/browser/arena-snowball-' + Date.now());
const port = 9649, httpPort = 5194;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};

// 静态：键位与数据口径
ok(ARENA_SNOWBALL.key === 'f', '雪球绑定 F 键（避开 WASD 的 D）', ARENA_SNOWBALL.key);
ok(ARENA_SNOWBALL.cd === 12 && ARENA_SNOWBALL.markTime === 3 && ARENA_SNOWBALL.dashGap === 1.2, 'CD 12s / 标记 3s / 冲脸停在 1.2m');
ok(ARENA_SNOWBALL.hit.championOnly === true && ARENA_SNOWBALL.hit.pierce === false, '只命英雄、命中即收束');
ok(ARENA_SNOWBALL.hit.dmg === 35 && ARENA_SNOWBALL.hit.dmgType === 'magic' && ARENA_SNOWBALL.aim.range === 17, '35 魔法伤害 / 射程 17m');

const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1100,620',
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
      await wait(150);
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

  // ---------- 布置：本机 (12,0) 朝 +z，敌人 (12,4)，中间放一只假小兵拦截 ----------
  const setup = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    const foe=[...b.players.values()].find(q=>q!==me);
    if(!foe) return JSON.stringify({err:'NO_FOE'});
    if (me.team === foe.team) foe.team = me.team === 'blue' ? 'red' : 'blue';
    if (b.lane) { b.lane.minions.forEach(m=>{m.alive=false;}); b.lane.minions.clear(); b.lane.waveT = 999; }
    me.alive=true; me.hp=me.maxHp; me.mana=me.maxMana; me.team=me.team||'blue';
    me.footPos.set(12,0.55,0); me.footY=0.55; me.footHeading=0;
    me.castLockT=0; me.arenaCast=null; me.basicShot=null; me.dodgeT=0; me.atkCd=999;
    me.snowballCd=0; me.snowMark=null; me.snowDash=null; me.snowDashT=0; me._snowHeld=false;
    b.freeze=0; b.shake=0; b.camYaw=0; b.mouse=null; b.lockId=null; b.lockKind=null;
    b.arenaBolts.length=0;
    foe.alive=true; foe.hp=5000; foe.maxHp=Math.max(foe.maxHp,5000);
    foe.aiT=999; foe.knockT=0; foe.dodgeT=0; foe.invuln=0; foe.spawnProtect=false;
    foe.arenaShield=0; foe.guardT=0; foe.footPos.set(12,0.55,4); foe.footY=0.55; foe.footHeading=Math.PI;
    foe.atkCd=999; foe.mana=0; foe.energy=0; foe.castLockT=0; foe.arenaCast=null; foe.basicShot=null;
    foe.marks = Object.create(null);
    if (foe.rig?.mixer) foe.rig.mixer.timeScale=1;
    window.__fakeMinion = {
      id:'snowMinion1', team:foe.team, kind:'minion', isNpc:true, alive:true, hp:500, maxHp:500, shielded:false,
      npc:{ id:'snowMinion1', team:foe.team, alive:true, hp:500, maxHp:500 },
      footPos:{ x:12, y:0.55, z:2 },
    };
    if (!b.lane.__probeOrigRange) {
      b.lane.__probeOrigRange = b.lane.enemiesInRange.bind(b.lane);
      b.lane.enemiesInRange = function(team, x, z, range, arcDeg, heading){
        const list = b.lane.__probeOrigRange(team, x, z, range, arcDeg, heading);
        if (team === me.team && !window.__fakeMinionUsed
          && Math.hypot(x - 12, z - 2) < 2.8) list.push(window.__fakeMinion);
        return list;
      };
    }
    window.__fakeMinionUsed = false;
    window.__game.opts.input.keys.clear();
    // rAF 钉住敌人站位（ai1 的 AI 逻辑可能带位移；每帧钉回靶位，保证弹道确定性）
    window.__foePin = { id: foe.id, x: 12, z: 4 };
    window.__pinStop = false;
    (function pin(){
      const bb=window.__game?.bossMode;
      if (bb && window.__foePin) {
        const f = bb.players.get(window.__foePin.id);
        if (f && f.alive) { f.footPos.x = window.__foePin.x; f.footPos.z = window.__foePin.z;
          if (f.footVel) { f.footVel.x = 0; f.footVel.z = 0; } }
      }
      if (!window.__pinStop) requestAnimationFrame(pin);
    })();
    return JSON.stringify({myId:b.myId, foeId:foe.id, myChar:me.characterId, foeTeam:foe.team, meTeam:me.team});
  })()`));
  console.log('② 布置：', JSON.stringify(setup));
  ok(!setup.err && setup.foeId, '本机与敌人就位（中距 4m，中间有非英雄拦截目标）');

  // ---------- 第一段：按 F 丢雪球 ----------
  // 无头慢帧：雪球 4m 弹道 0.15s 内就到人，瞬时读 items 可能已过期 → 挂钩记录峰值
  await ev(`(function(){
    const b=window.__game.bossMode;
    window.__snowPeak = { bolts:0, items:0 };
    const arr=b.arenaBolts;
    if(!arr.__spHooked){ const op=arr.push; arr.push=function(x){ if(x?.item?.snowball){ window.__snowPeak.bolts++; window.__snowPeak.items++; } return op.apply(this, arguments); }; arr.__spHooked=true; }
    const fx=b.skillProjectileFx;
    if(fx && !fx.__spHooked){ const of=fx.fire.bind(fx); fx.fire=function(o){ if(o?.kind==='snowball') window.__snowPeak.items++; return of(o); }; fx.__spHooked=true; }
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("f")');
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId).snowballCd > 0 && window.__snowPeak.bolts >= 1', 25000, '雪球出手');
  await ev('window.__game.opts.input.keys.delete("f")');
  const flying = JSON.parse(await ev(`JSON.stringify({bolts: window.__snowPeak.bolts, snowItems: window.__snowPeak.items})`));
  console.log('③ 出手瞬间：', JSON.stringify(flying));
  ok(flying.bolts >= 1 && flying.snowItems >= 1, '生成本地雪球弹道（snowball 特效项）');
  try {
    const png = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    saveShot(png.data, 'arena_snowball_throw.jpg');
  } catch (e) { console.log('  · 截图跳过：' + e.message); }

  await waitFor('!!window.__game.bossMode.players.get(window.__game.bossMode.myId).snowMark', 25000, '雪球命中挂标');
  await ev('window.__game.opts.input.keys.delete("f")');
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId)._snowHeld === false', 12000, '松开 F');
  await wait(260);
  const st1 = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=b.players.get('${setup.foeId}');
    const hudEl=document.getElementById('arena-snowball-hud');
    return JSON.stringify({
      cd:+me.snowballCd.toFixed(2), mark: me.snowMark,
      foeHp: foe.hp, fakeHp: window.__fakeMinion.hp, fakeAlive: window.__fakeMinion.alive,
      foeMark: foe.marks?.snowball || 0,
      hud: b.hudData().snowball,
      hudDom: hudEl ? {mode: hudEl.dataset.mode, text: hudEl.textContent.trim(), display: hudEl.style.display} : null,
      skillBarSlots: document.querySelectorAll('#hero-skill-bar .hsb-slot').length,
    });
  })()`));
  console.log('④ 命中后状态：', JSON.stringify(st1));
  ok(st1.foeHp === 5000 - 35, '雪球命中敌方英雄造成 35 伤害', st1.foeHp);
  ok(st1.fakeHp === 500 && st1.fakeAlive, '路径上的小兵不掉血（championOnly 穿兵只打英雄）', st1.fakeHp);
  ok(st1.mark && st1.mark.id === setup.foeId && st1.mark.t > 1.5 && st1.mark.t <= 3.0, '命中挂雪球标记（剩余 ~3s）', st1.mark);
  ok(st1.foeMark > 0, '目标权威端雪球标记同步挂上');
  ok(st1.cd > 10 && st1.cd <= 12, '雪球进入 12s 冷却', st1.cd);
  ok(st1.hud && st1.hud.markId === setup.foeId && st1.hud.markLeft > 1.5 && st1.hud.maxCd === 12, 'hudData.snowball 带标记/冷却', st1.hud);
  ok(st1.hudDom && st1.hudDom.mode === 'mark' && st1.hudDom.display !== 'none' && /再按 F 突进/.test(st1.hudDom.text),
    '独立雪球 HUD 进入 mark 态，提示再按 F');
  try {
    const png = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    saveShot(png.data, 'arena_snowball_mark.jpg');
  } catch (e) { console.log('  · 截图跳过：' + e.message); }

  // ---------- 远端 arenaSkill 回放：只飞不结算 ----------
  const remote = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=b.players.get('${setup.foeId}');
    const hpBefore=[me.hp, foe.hp];
    window.__fakeMinionUsed = true;
    b.handleNet({t:'arenaSkill', kind:'pvp', skillId:'snowball', from:foe.id, clip:'attack2',
      dirX:0, dirZ:1, len:17, ax:12, az:17});
    window.__fakeMinionUsed = false;
    return JSON.stringify({
      bolts: b.arenaBolts.filter(x=>x.item?.snowball).length,
      items: (b.skillProjectileFx?.items||[]).filter(it=>it.snowball).length,
      hpBefore, hpAfter:[me.hp, foe.hp],
    });
  })()`));
  console.log('⑤ 远端雪球回放：', JSON.stringify(remote));
  ok(remote.bolts >= 1 && remote.items >= 1, '远端 arenaSkill(snowball) 回放本地雪球弹体');
  ok(remote.hpAfter[0] === remote.hpBefore[0] && remote.hpAfter[1] === remote.hpBefore[1], '远端回放不二次结算伤害');

  // ---------- 第二段：标记期间再按 F → 冲脸 1.2m ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    window.__sb = { seen:false, done:false, maxDashT:0, dash:null };
    window.__sbStop = false;
    (function tick(){
      const bb=window.__game?.bossMode;
      if(bb){ const m=bb.players.get(bb.myId), d=m.snowDash;
        if(d){ const s=window.__sb; s.seen=true; s.maxDashT=Math.max(s.maxDashT, m.snowDashT||0);
          s.dash={fromX:d.fromX, fromZ:d.fromZ, toX:d.toX, toZ:d.toZ, dur:d.dur}; }
        else if(window.__sb.seen) window.__sb.done=true;
      }
      if(!window.__sbStop) requestAnimationFrame(tick);
    })();
    // 确保按 F 前是松开状态
    me._snowHeld=false;
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("f")');
  await waitFor('window.__sb && window.__sb.seen', 20000, '雪球冲刺触发');
  await ev('window.__game.opts.input.keys.delete("f")');
  await waitFor(`window.__sb.done && window.__game.bossMode.players.get(window.__game.bossMode.myId).snowDash === null
    && window.__game.bossMode.players.get(window.__game.bossMode.myId)._snowHeld === false`, 20000, '冲刺结束');
  await wait(260);
  const st2 = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=b.players.get('${setup.foeId}');
    const hudEl=document.getElementById('arena-snowball-hud');
    return JSON.stringify({
      sb: window.__sb,
      me:{x:+me.footPos.x.toFixed(2), z:+me.footPos.z.toFixed(2)},
      foe:{x:+foe.footPos.x.toFixed(2), z:+foe.footPos.z.toFixed(2)},
      gap:+Math.hypot(foe.footPos.x-me.footPos.x, foe.footPos.z-me.footPos.z).toFixed(2),
      mark: me.snowMark, dash: me.snowDash, dashT: me.snowDashT,
      cd:+me.snowballCd.toFixed(2), foeHp: foe.hp, foeMark: foe.marks?.snowball || 0,
      hud: b.hudData().snowball, hudMode: hudEl?.dataset.mode, hudText: hudEl?.textContent.trim(),
    });
  })()`));
  await ev('window.__sbStop = true');
  console.log('⑥ 冲刺后：', JSON.stringify(st2));
  ok(st2.sb.seen && st2.sb.maxDashT > 0.05 && st2.sb.dash && st2.sb.dash.dur === 0.16, '第二次按 F 触发雪球冲刺（0.16s）', st2.sb);
  ok(st2.gap >= 0.9 && st2.gap <= 1.45 && Math.abs(st2.me.z - (st2.foe.z - 1.2)) <= 0.3,
    '停在目标己侧约 1.2m 处', { me: st2.me, foe: st2.foe, gap: st2.gap });
  ok(st2.mark === null && st2.dash === null && st2.dashT === 0, '冲刺结束清空标记与冲刺态');
  ok(!st2.foeMark, '目标身上的雪球标记被清除');
  ok(st2.foeHp === 5000 - 35, '冲刺本身不造成额外伤害', st2.foeHp);
  ok(st2.cd > 5 && st2.cd <= 12, '冲刺不重置 CD', st2.cd);
  ok(st2.hud && st2.hud.markId === null && st2.hudMode !== 'mark', 'HUD 退出 mark 态', { mode: st2.hudMode, text: st2.hudText });
  try {
    const png = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    saveShot(png.data, 'arena_snowball_dash.jpg');
  } catch (e) { console.log('  · 截图跳过：' + e.message); }

  // ---------- D 键不再触发雪球 ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=b.players.get('${setup.foeId}');
    me.snowballCd=0; me.snowMark=null; me.snowDash=null; me.snowDashT=0; me._snowHeld=false;
    me.footPos.set(12,0.55,0); me.footY=0.55; foe.footPos.set(12,0.55,4); foe.hp=5000;
    b.arenaBolts.length=0; window.__game.opts.input.keys.clear();
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("d")');
  await wait(1500);
  const dKey = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    return JSON.stringify({cd: me.snowballCd, mark: !!me.snowMark, dash: !!me.snowDash, bolts: b.arenaBolts.length, held: me._snowHeld});
  })()`));
  await ev('window.__game.opts.input.keys.delete("d")');
  console.log('⑦ 按 D 键：', JSON.stringify(dKey));
  ok(dKey.cd === 0 && !dKey.mark && !dKey.dash, 'D 键不再触发雪球（恢复纯右移）');

  // ---------- CD 中按 F 不出第二颗 ----------
  await ev(`(function(){ const b=window.__game.bossMode, me=b.players.get(b.myId);
    me._snowHeld=false; me.snowballCd=12; b.arenaBolts.length=0; return 1; })()`);
  await ev('window.__game.opts.input.keys.add("f")');
  await wait(1500);
  await ev('window.__game.opts.input.keys.delete("f")');
  const cdSt = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=b.players.get('${setup.foeId}');
    return JSON.stringify({cd: me.snowballCd, mark: !!me.snowMark, dash: !!me.snowDash, bolts: b.arenaBolts.length, foeHp: foe.hp});
  })()`));
  console.log('⑧ 冷却中按 F：', JSON.stringify(cdSt));
  ok(cdSt.bolts === 0 && !cdSt.mark && !cdSt.dash && cdSt.foeHp === 5000, '冷却中按 F 不产生新雪球/不扣体');

  // 收尾：还原兵线查询与站位钉
  await ev(`(function(){ const l=window.__game.bossMode.lane;
    if(l.__probeOrigRange) l.enemiesInRange = l.__probeOrigRange; window.__pinStop = true; return 1; })()`);

  ok(errors.length === 0, '页面无新增异常', errors.slice(0, 3));
  console.log('\n=== arena_snowball_probe ALL PASS ===');
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
  await wait(400);
}
