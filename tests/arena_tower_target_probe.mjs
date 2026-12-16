// 竞技场塔目标优先级验收（用户口径）：
//   ① 范围内只有英雄 → 打英雄
//   ② 范围内只有小兵 → 打小兵
//   ③ 小兵 + 英雄共存 → 只打小兵，英雄排末位
//   ④ 共存时敌方英雄伤害我方英雄 → 塔强制转火该英雄
//
//   node tests/arena_tower_target_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-tower-target-' + Date.now());
const port = 9513;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, ['--headless=new', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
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
      if (/texImage2D|getParameter|effekseer|null function|network error/.test(msg)) return;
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
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  // ---------- 开局 ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.track', 60000, 'game boot');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  // 无头环境首波很慢，主动催波后拿到小兵原型
  await ev('(function(){window.__game.bossMode.lane.waveT=0.01;return 1})()');
  await waitFor('window.__game.bossMode.lane.minions.size >= 8', 30000, '第一波小兵');
  console.log('① fight + 第一波小兵已就绪');

  const r = await ev(`(function(){
    const g=window.__game,b=g.bossMode,l=b.lane;
    const t=l.towers.find(q=>q.team==='red'&&q.alive);
    const proto=l.minions.values().next().value;
    const me=b.players.get(b.myId);
    const foe=[...b.players.values()].find(p=>p!==me);
    if(!t||!proto||!me||!foe) return JSON.stringify({error:'setup'});

    // 冻结与本用例无关的角色，避免 AI 移动改变射程
    for(const p of b.players.values()){ p.aiT=999; p.boat.pos.x=0; p.boat.pos.z=-45; p.footPos.set(0,0.55,-45); }
    me.team='blue'; foe.team='red';
    const place=(p,x,z)=>{ p.footPos.set(x,0.55,z); p.boat.pos.x=x; p.boat.pos.z=z;
      p.alive=true; p.hp=p.maxHp; p.invuln=999; p.noTarget=0; p.respawn=0; };
    const mkMinion=(id,subKind,x,z)=>({...proto,id,team:'blue',subKind,x,z,
      hp:600,maxHp:600,alive:true,atkT:0,retargetT:0,targetId:null,
      callTarget:null,callT:0,lastHitter:null,lastHitT:0,sub:1});
    const tick=(label,keepCall=false)=>{
      if(!keepCall){ t.callT=0; t.callTarget=null; }
      t.atkT=0; t.targetId=null; t.warm=0;
      l.update(0.001,'fight');
      return {label,targetId:t.targetId,callTarget:t.callTarget||null};
    };

    // 防止 tickWave 在采样过程中插手
    l.waveT=9999;
    l.minions.clear();

    // ① 只有英雄：红塔旁只放蓝方英雄 me → 塔打英雄
    place(me,t.x+3,t.z); place(foe,0,-45);
    const onlyHero=tick('onlyHero');

    // ② 只有小兵：清掉英雄，只放一个蓝方小兵
    place(foe,0,-45); place(me,0,-45);
    l.minions.set('probeM',mkMinion('probeM','melee',t.x+2,t.z));
    const onlyMinion=tick('onlyMinion');

    // ③ 小兵 + 英雄共存：优先小兵（英雄 priority=4 排末位）
    l.minions.clear();
    place(me,t.x+3,t.z); place(foe,0,-45);
    l.minions.set('probeM',mkMinion('probeM','caster',t.x+2,t.z));
    const both=tick('both');

    // ④ 共存时蓝方英雄 me 攻击红方英雄 foe → 红塔强制转火 me
    place(me,t.x+4,t.z); place(foe,t.x+3,t.z);
    l.onChampionHit(me.id,'red',foe);
    const punish=tick('punish',true);

    return JSON.stringify({towerId:t.id,onlyHero,onlyMinion,both,punish,
      ids:{me:me.id,foe:foe.id,minion:'probeM'}});
  })()`);
  console.log('② 塔目标：', r);
  const d = JSON.parse(r);
  ok(d.onlyHero.targetId === d.ids.me, '范围内只有英雄 → 塔攻击英雄');
  ok(d.onlyMinion.targetId === d.ids.minion, '范围内只有小兵 → 塔攻击小兵');
  ok(d.both.targetId === d.ids.minion, '小兵 + 英雄共存 → 只打小兵');
  ok(d.punish.targetId === d.ids.me, '英雄伤害我方英雄 → 塔强制转火攻击者');

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n竞技场塔目标优先级验收：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
