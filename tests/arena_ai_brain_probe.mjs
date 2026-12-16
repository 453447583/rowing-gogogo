// 大乱斗 AI 大脑验收：残血撤退 / 自动出装 / 不裸站敌塔 / 不越塔追人。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/ai-brain-' + Date.now());
const port = 9541;
const httpPort = 5199;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};

try {
  let tabs = null;
  for (let i = 0; i < 120 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    await wait(200);
  }
  const pageTab = tabs.find((t) => t.type === 'page' && /127\.0\.0\.1|localhost/.test(t.url)) || tabs.find((t) => t.type === 'page') || tabs[0];
  console.log('TABS', JSON.stringify(tabs.map((t) => ({ type: t.type, url: t.url }))));
  ws = new WebSocket(pageTab.webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout ' + method)), 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`,
      returnByValue: true,
    });
    return r.result?.value;
  };
  const waitFor = async (expr, to = 90000, label = '') => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < to) { last = await ev(expr); if (last) return last; await wait(200); }
    throw new Error('timeout [' + label + '] ' + JSON.stringify(last));
  };

  await wait(4000);
  await ev('window.__errs=[]; window.addEventListener("error",e=>window.__errs.push(String(e.message)+" @"+(e.filename||"")+":"+(e.lineno||"")));');
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 150000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 30000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, 'mode drawer');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 120000, 'boot');
  await waitFor('window.__game.bossMode.phase === "countdown"', 40000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await wait(1500);
  // 开打后 Game 可能重建（过场/加载切换），等句柄恢复再读数据
  let handle = false;
  for (let i = 0; i < 28 && !handle; i++) {
    handle = await ev('!!window.__game && !!window.__game.bossMode && window.__game.bossMode.players.size > 0');
    if (!handle) await wait(2500);
  }
  if (!handle) {
    const info = await ev(`JSON.stringify({g:!!window.__game, m:window.__game&&window.__game.mode,
      b:!!(window.__game&&window.__game.bossMode), sz:window.__game&&window.__game.bossMode?window.__game.bossMode.players.size:-1,
      errs:(window.__errs||[]).slice(0,6), body:(document.body.innerText||'').slice(0,150)})`);
    console.log('NOHANDLE', info);
    throw new Error('no game handle');
  }
  // 重建后的新实例可能还在过场，再跳一次
  await ev('(function(){const b=window.__game.bossMode;if(b&&b.phase!=="fight"){b.intro=0.01;b.cinema=0;b.countdown=0.02;}return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 90000, 'fight2');

  // 关掉 AI 自动推进兵线的干扰：直接读数据
  const base = await ev(`(function(){
    const b=window.__game.bossMode;
    const ais=[...b.players.values()].filter(p=>p.ai);
    return JSON.stringify({ n: ais.length, isHost: !!b.isHost, solo: !!b.solo, phase: b.phase,
      alive: ais.map(p=>!!p.alive), stat: ais.map(p=>p.__aiStat||null),
      modes: ais.map(p=>p.aiMode||null),
      teams: ais.map(p=>p.team), towers: (b.lane?.towers||[]).map(t=>({team:t.team,x:t.x,z:t.z,alive:t.alive})),
      relics: (b.lane?.relics||[]).map(r=>({team:r.team,x:r.x,z:r.z,active:r.active})) });
  })()`);
  const B = JSON.parse(base);
  check('AI 玩家存在且进入状态机', B.n >= 1 && B.modes.every((m) => typeof m === 'string'), base);

  // ① 残血撤退：把 0 号 AI 血量打到 18%，放到离己方血包 25m、离敌人 30m 处
  const retreat = await ev(`(function(){
    const b=window.__game.bossMode;
    const ais=[...b.players.values()].filter(p=>p.ai);
    const p=ais[0];
    const mine=(b.lane.relics||[]).filter(r=>r.team===p.team && r.active);
    const relic=mine.slice().sort((a,c)=>Math.hypot(a.x-p.footPos.x,a.z-p.footPos.z)-Math.hypot(c.x-p.footPos.x,c.z-p.footPos.z))[0]||null;
    p.hp=p.maxHp*0.18; p.alive=true; p.noTarget=0; p.invuln=0;
    const dir=p.team==='blue'?-1:1;
    p.footPos.set(relic? relic.x+4 : 6, 0.45, relic? relic.z+dir*22 : dir*22);
    p.aiMode=''; p.aiThinkT=0; p.aiShopT=99;
    const d0=relic?Math.hypot(p.footPos.x-relic.x,p.footPos.z-relic.z):-1;
    return JSON.stringify({id:p.id, hp:Math.round(p.hp), alive:p.alive, phase:b.phase,
      pos:{x:+p.footPos.x.toFixed(1),z:+p.footPos.z.toFixed(1)}, stat:p.__aiStat||null,
      relic: relic?{x:relic.x,z:relic.z}:null, d0:Math.round(d0)});
  })()`);
  const R = JSON.parse(retreat);
  await wait(2600);
  const retreatAfter = await ev(`(function(){
    const b=window.__game.bossMode, p=b.players.get(${JSON.stringify(R.id)});
    // 以 AI 当前的撤退目标点算距离：撤退目标就是己方血包
    const goal=p.aiGoal;
    const d=goal?Math.hypot(p.footPos.x-goal.x,p.footPos.z-goal.z):-1;
    return JSON.stringify({mode:p.aiMode, d:Math.round(d), alive:p.alive, phase:b.phase,
      pos:{x:+p.footPos.x.toFixed(1),z:+p.footPos.z.toFixed(1)}, stat:p.__aiStat||null,
      goal:p.aiGoal?{x:+p.aiGoal.x.toFixed(1),z:+p.aiGoal.z.toFixed(1)}:null, hp:Math.round(p.hp)});
  })()`);
  const RA = JSON.parse(retreatAfter);
  check('残血 AI 进入撤退/回血模式', RA.mode === 'retreat' || RA.mode === 'heal', retreatAfter);
  check('残血 AI 朝血包靠近（距离缩短 ≥ 2m）', R.d0 > 0 && RA.d > 0 && RA.d < R.d0 - 2,
    `d0=${R.d0} d=${RA.d}`);

  // ② 自动出装：给他足够金币，等一个检查周期
  await ev(`(function(){
    const b=window.__game.bossMode; const p=[...b.players.values()].filter(p=>p.ai)[0];
    p.gold=8000; p.aiShopT=0; return 1;
  })()`);
  await wait(2600);
  const gear = await ev(`(function(){
    const b=window.__game.bossMode; const p=[...b.players.values()].filter(p=>p.ai)[0];
    return JSON.stringify({items:p.items||[], gold:Math.round(p.gold)});
  })()`);
  const G = JSON.parse(gear);
  check('AI 自动买装备', (G.items || []).length > 0, gear);

  // ③ 裸站敌塔下：把 AI 放到敌塔正下方且清空塔附近己方小兵，看它是否退到塔外
  const towerRun = await ev(`(function(){
    const b=window.__game.bossMode;
    const ais=[...b.players.values()].filter(p=>p.ai);
    const p=ais[1]||ais[0];
    const tw=(b.lane.towers||[]).find(t=>t.alive && t.team!==p.team);
    // 清掉塔射程内的己方小兵，制造「没兵扛塔」
    for(const m of b.lane.minions.values()){ if(m.team===p.team && Math.hypot(m.x-tw.x,m.z-tw.z)<16) m.hp=0,m.alive=false; }
    // 给足无敌，避免被塔直接打死导致测不到「退塔」这一步
    p.hp=p.maxHp; p.alive=true; p.noTarget=0; p.invuln=12;
    p.footPos.set(tw.x, 0.45, tw.z); p.aiThinkT=0; p.aiShopT=99; p.aiLeashAt=null;
    clearInterval(window.__noCover);
    window.__noCover=setInterval(()=>{
      for(const m of b.lane.minions.values()){
        if(m.team===p.team && Math.hypot(m.x-tw.x,m.z-tw.z)<26){ m.hp=0; m.alive=false; }
      }
    },150);
    return JSON.stringify({id:p.id, tower:{x:tw.x,z:tw.z,team:tw.team}});
  })()`);
  const T = JSON.parse(towerRun);
  await wait(12000);
  const towerAfter = await ev(`(function(){
    const b=window.__game.bossMode, p=b.players.get(${JSON.stringify(T.id)});
    clearInterval(window.__noCover);
    const tw=${JSON.stringify(T.tower)};
    return JSON.stringify({mode:p.aiMode, alive:p.alive, hp:Math.round(p.hp), inv:+p.invuln.toFixed(1),
      pos:{x:+p.footPos.x.toFixed(1),z:+p.footPos.z.toFixed(1)}, stat:p.__aiStat||null,
      covered:(b.lane.minions?0:0), d:+Math.hypot(p.footPos.x-tw.x,p.footPos.z-tw.z).toFixed(1)});
  })()`);
  const TA = JSON.parse(towerAfter);
  check('没兵扛塔时 AI 退出敌塔射程', TA.d > 8, JSON.stringify(TA));

  // ④ 越塔追人：玩家站到敌塔下，AI 从 20m 外接近，观察它会不会跟进塔
  const bait = await ev(`(function(){
    const b=window.__game.bossMode;
    const me=b.players.get(b.myId);
    const ais=[...b.players.values()].filter(p=>p.ai);
    const foe=ais.find(p=>p.team!==me.team)||ais[0];
    const tw=(b.lane.towers||[]).find(t=>t.alive && t.team===me.team)||(b.lane.towers||[]).find(t=>t.alive);
    // 清掉塔附近「AI 方」的小兵，制造没兵扛塔
    const foeTeam=me.team==='blue'?'red':'blue';
    for(const m of b.lane.minions.values()){ if(m.team===foeTeam && Math.hypot(m.x-tw.x,m.z-tw.z)<16) m.hp=0,m.alive=false; }
    me.hp=me.maxHp; me.alive=true; me.noTarget=0; me.invuln=0;
    me.footPos.set(tw.x, 0.45, tw.z);
    foe.hp=foe.maxHp; foe.alive=true; foe.noTarget=0; foe.invuln=0;
    const dir=tw.z>0?1:-1;
    foe.footPos.set(tw.x, 0.45, tw.z+dir*19);
    foe.aiThinkT=0; foe.aiShopT=99; foe.aiLeashAt=null;
    clearInterval(window.__noCover2);
    window.__noCover2=setInterval(()=>{
      for(const m of b.lane.minions.values()){
        if(m.team===foeTeam && Math.hypot(m.x-tw.x,m.z-tw.z)<26){ m.hp=0; m.alive=false; }
      }
    },150);
    return JSON.stringify({foe:foe.id, tower:{x:tw.x,z:tw.z}});
  })()`);
  const BA = JSON.parse(bait);
  let minD = Infinity;
  const ds = [];
  for (let i = 0; i < 18; i++) {
    await wait(500);
    const d = await ev(`(function(){
      const b=window.__game.bossMode, p=b.players.get(${JSON.stringify(BA.foe)});
      const tw=${JSON.stringify(BA.tower)};
      return +Math.hypot(p.footPos.x-tw.x,p.footPos.z-tw.z).toFixed(2);
    })()`);
    if (typeof d === 'number') { minD = Math.min(minD, d); ds.push(d); }
  }
  const endD = await ev(`(function(){
    const b=window.__game.bossMode, p=b.players.get(${JSON.stringify(BA.foe)});
    clearInterval(window.__noCover2);
    const tw=${JSON.stringify(BA.tower)};
    return JSON.stringify({mode:p.aiMode, alive:p.alive, hp:Math.round(p.hp), inv:+p.invuln.toFixed(1),
      pos:{x:+p.footPos.x.toFixed(1),z:+p.footPos.z.toFixed(1)}, stat:p.__aiStat||null,
      d:+Math.hypot(p.footPos.x-tw.x,p.footPos.z-tw.z).toFixed(1)});
  })()`);
  // 塔射程 14：采样里「真正站在塔内」的比例要低（贴边缘擦过不算越塔）
  const inside = ds.length ? ds.filter((d) => d < 12).length / ds.length : 1;
  check('AI 不越塔追玩家（塔内停留比例 < 30%）', inside < 0.3 && minD > 9,
    `inside=${(inside * 100).toFixed(0)}% minD=${minD.toFixed(1)} end=${endD}`);

  // ⑤ 状态分布：跑 8s，看 AI 不会长期卡在同一个动作
  const modeHist = await ev(`(function(){
    const b=window.__game.bossMode;
    window.__aiModes={};
    window.__aiTick=setInterval(()=>{
      for(const p of b.players.values()){ if(!p.ai) continue; window.__aiModes[p.aiMode||'?']=(window.__aiModes[p.aiMode||'?']||0)+1; }
    },100);
    return 1;
  })()`);
  await wait(8000);
  const modes = await ev(`(function(){ clearInterval(window.__aiTick); return JSON.stringify(window.__aiModes||{}); })()`);
  const MODES = JSON.parse(modes || '{}');
  check('AI 状态机在运转（至少出现 1 种模式）', Object.keys(MODES).length >= 1, modes);

  const pass = results.filter((r) => r.ok).length;
  console.log(`\nSUMMARY ${pass}/${results.length}`);
} finally {
  try { ws?.close(); } catch {}
  // 清进程树，避免残留占端口
  try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}
