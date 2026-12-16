// 一次性验收：银凛竞技场大招 arenaUltMeteor 运行时是否真的播放并结算。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = 'D:/3dgame-tmp/browser/arena-boyult-' + Date.now();
const port = 9691;
const httpPort = 5196;
const server = spawn(process.execPath, [path.join(ROOT, 'tests/serve-dist.mjs')], {
  cwd: ROOT, stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else throw new Error(label); };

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
      await wait(150);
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
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await waitFor('!!window.__game.bossMode.players.get(window.__game.bossMode.myId)?.rig?.loaded', 45000, 'rig loaded');

  const info = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    const has=(k)=>!!me.rig.actions.get(k);
    const slots=['arenaChargeHold','arenaChargeRelease','arenaFanShot','arenaBackLeap','arenaSnareTrap','arenaUltMeteor'];
    const foe=[...b.players.values()].find((q)=>q.id!==me.id && q.team!==me.team);
    return JSON.stringify({
      ult: { id:me.ult.id, name:me.ult.name, clip:me.ult.clip, castAt:me.ult.castAt, hitDelay:me.ult.hitDelay, radius:me.ult.radius },
      actions: Object.fromEntries(slots.map((k)=>[k,has(k)])),
      clipDur: +me.rig.actions.get('arenaUltMeteor')?.getClip()?.duration?.toFixed(3),
      foeId: foe?.id,
    });
  })()`));
  console.log('银凛动作槽：', JSON.stringify(info.actions), '｜ ult=', JSON.stringify(info.ult));
  ok(Object.values(info.actions).every(Boolean), '6 段 arena 动作槽全部挂进 rig');
  ok(info.ult.id === 'ultMeteorArrow' && info.ult.clip === 'arenaUltMeteor', '大招换成 arenaUltMeteor');
  ok(Math.abs(info.clipDur - 2.4) < 0.05, `arenaUltMeteor 时长 ${info.clipDur}s`);
  ok(info.foeId, '存在敌方目标');

  // 把目标拉近到 8m 内并触发大招
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${info.foeId}');
    me.ultRank=1; me.energy=999; me.mana=me.maxMana; me.castLockT=0; me.arenaCast=null;
    // 隔离：其余玩家（含队友）挪远，避免 1.2s 读条期间别人补伤害污染大招单次结算读数
    for (const q of b.players.values()) {
      if (q.id === me.id || q.id === f.id) continue;
      q.footPos.set(me.footPos.x + (q.team === me.team ? -40 : 40), 0.55, me.footPos.z + 40);
      q.footY = 0.55; q.castLockT = 99; q.arenaCast = null; q.aiT = 9999; q.atkCd = 9999;
    }
    f.footPos.set(me.footPos.x+3, 0.55, me.footPos.z); f.footY=0.55; f.hp=f.maxHp; f.invuln=0; f.knockT=99; f.alive=true; f.aiT=9999; f.atkCd=9999;
    me.atkCd = 9999;
    b.__ultHp0=f.hp; b.__ultHpFar=f.maxHp;
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("0")');
  const cast = await waitFor(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    if(!me.ultCast) return null;
    return JSON.stringify({ radius:me.ultCast.radius, dmg:me.ultCast.dmg, hitAt:+me.ultCast.hitAt.toFixed(2) });
  })()`, 4000, 'ult cast');
  console.log('大招起手：', cast);
  const playing = await waitFor(`(function(){
    const me=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return me.rig?.currentKey === 'arenaUltMeteor' ? 'arenaUltMeteor' : null;
  })()`, 3000, 'ult clip playing');
  ok(playing === 'arenaUltMeteor', '施放时骨骼 rig 实际播放 arenaUltMeteor');
  // 命中帧前持续记录目标血量（headless 单帧 dt 可能较大，不能卡死某个 t 窗口）
  for (let i = 0; i < 120; i++) {
    const st = await ev(`(function(){
      const b=window.__game.bossMode, me=b.players.get(b.myId), f=b.players.get('${info.foeId}');
      if(!me.ultCast) return 'done';
      b.__preHp=f.hp;
      return 'wait';
    })()`);
    if (st === 'done' || st === true) break;
    await wait(35);
  }
  await ev('window.__game.opts.input.keys.delete("0")');
  const res = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, f=b.players.get('${info.foeId}');
    const me=b.players.get(b.myId);
    return JSON.stringify({ dmg:b.__preHp - f.hp, total:b.__ultHp0 - f.hp, cc:+(f.slowT||0).toFixed(2), pct:+(f.slowPct||0).toFixed(2), lock:+(me.castLockT||0).toFixed(2), ultId:me.ult.id });
  })()`));
  console.log('大招结算：', JSON.stringify(res));
  ok(res.dmg >= 120 && res.dmg <= 200, `命中帧单次结算 240×PVP 系数伤害（实际 ${res.dmg}）`);
  ok(res.cc > 0 && res.pct >= 1, `命中定身生效（slowT=${res.cc} pct=${res.pct}）`);
  if (errors.length) throw new Error('页面异常：' + errors.slice(0, 4).join(' | '));
  console.log('\n银凛 arenaUltMeteor 运行时接线：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   '));
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
