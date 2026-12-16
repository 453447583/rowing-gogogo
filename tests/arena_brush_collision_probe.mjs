// 大乱斗草丛隐身 + 单位碰撞 + 场景 GLB 替换验收（组队 3v3 最容易覆盖队友/敌人关系）
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-brush-' + Date.now());
const port = 9510, httpPort = 5173;
const shot = 'D:/3dgame-tmp/arena_brush_collision.jpg';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {} await wait(200); }
const child = spawn(edge, ['--headless=new', '--no-sandbox', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1280,720', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
let ws; const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {} await wait(200); }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (/texImage2D|getParameter|effekseer|null function/.test(msg)) return; errors.push(msg); }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => { const t = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } }); }); };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || ''); return r.result?.value; };
  const waitFor = async (expr, to = 60000, label = '') => { const t0 = Date.now(); let last; while (Date.now() - t0 < to) { last = await ev(expr); if (last) return last; await wait(200); } throw new Error('timeout [' + label + '] ' + JSON.stringify(last)); };
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, 'mode');
  await ev('document.querySelector("#lobby-pick-body [data-format=\\"team\\"]")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-format=\\"team\\"].selected")', 20000, 'team-format');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="5";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 90000, 'boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(1280,720);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  // lighthouse GLB 5.6MB + 26 冰块 + 42 海草 + 10 烽火台异步克隆，留足加载时间
  await wait(3500);

  // ① 草丛数据与 GLB 替换
  const scene = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, a=b.arena;
    const tags={}; a.group.traverse(o=>{const t=o.userData?.__arenaDecor;if(t)tags[t]=(tags[t]||0)+1;});
    const zones=a.brushZones||[];
    return JSON.stringify({zones:zones.length, blue:zones.filter(z=>z.team==='blue').length,
      red:zones.filter(z=>z.team==='red').length, tags, braziers:a.braziers?.length||0,
      mmBrush:b.hudData().arenaMinimap?.brush?.length||0});
  })()`));
  console.log('① 场景/草丛：', JSON.stringify(scene));
  ok(scene.zones === 6 && scene.blue === 3 && scene.red === 3, '我方/敌方各 3 坨草丛');
  // 2026-12-10 新规格：4 块大冰山散落路两侧 / 10 座带火灯塔 / 6 坨×20=120 株密草
  ok(scene.tags.ice >= 3 && scene.tags.ice <= 4 && scene.tags.torch === 10 && scene.tags.brushKelp >= 110,
    '4 块大冰山 + 10 座带火烽火台 + 120 株密集海草');
  ok(scene.mmBrush === 6, '小地图包含 6 个草丛区域');

  // ② 草丛隐身：自己/队友淡出，敌人完全不可见
  const set = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, ps=[...b.players.values()];
    const me=b.players.get(b.myId);
    const mate=ps.find(p=>p!==me && p.team===me.team);
    const foe=ps.find(p=>p.team!==me.team);
    const z=b.arena.brushZones.find(q=>q.team==='blue');
    // 先冻结并挪走其余玩家，避免他们挤进草丛影响碰撞判定
    for (const p of ps) {
      p.ai=false; p.invuln=999; p.castLockT=0; p.lockAction=null; p.dodgeT=0;
      const away=p.team==='blue'?-39:39;
      p.footPos.set(0,0.55,away);
      if(p.boat){p.boat.pos.x=0;p.boat.pos.z=away;}
    }
    for (const [i,p] of [me,mate,foe].entries()) {
      // 关掉 AI 位移并同步隐藏船位置，否则远端/AI 下一帧会把脚点拉回原位
      p.ai=false; p.invuln=999; p.castLockT=0; p.lockAction=null; p.dodgeT=0;
      const x=z.x+(i-1)*1.2;
      p.footPos.set(x, 0.55, z.z);
      if (p.boat) { p.boat.pos.x=x; p.boat.pos.z=z.z; }
    }
    b.lockId=foe.id; b.lockKind='player';
    return JSON.stringify({me:me.id,mate:mate?.id,foe:foe.id,z:{x:z.x,z:z.z}});
  })()`));
  await wait(700);
  const brush = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, ps=[...b.players.values()];
    const me=b.players.get(b.myId);
    const mate=ps.find(p=>p!==me && p.team===me.team);
    const foe=ps.find(p=>p.team!==me.team);
    const opacity=(p)=>{let o=1;p.rig?.root?.traverse?.(m=>{if(m.isMesh&&m.material){const ms=Array.isArray(m.material)?m.material:[m.material];for(const q of ms)if(q.transparent&&q.opacity<o)o=q.opacity;}});return o;};
    return JSON.stringify({
      me:{inBrush:!!me.inBrush,mix:+(me.brushMix||0).toFixed(2),visible:me.rig?.root?.visible,op:+opacity(me).toFixed(2),
        hasSet:typeof me.rig?.setStealth, loaded:!!me.rig?.loaded, stealthOn:!!me.rig?._stealthOn, mats:me.rig?._stealthMats?.length||0},
      mate:{inBrush:!!mate?.inBrush,mix:+(mate?.brushMix||0).toFixed(2),visible:mate?.rig?.root?.visible,op:+opacity(mate).toFixed(2)},
      foe:{inBrush:!!foe.inBrush,hidden:!!foe.hiddenFromMe,visible:foe.rig?.root?.visible,
        bar:!!b.hpBars.get(foe.id)?.spr.visible, lock:b.lockId===foe.id,
        mm:b.hudData().arenaMinimap.players.some(p=>p.id===foe.id),
        pos:[+foe.footPos.x.toFixed(2),+foe.footPos.z.toFixed(2)], team:foe.team, myTeam:me.team}
    });
  })()`));
  console.log('② 草丛隐身：', JSON.stringify(brush));
  ok(brush.me.inBrush && brush.me.op < 0.8 && brush.me.visible, '自己进草后淡出但可见');
  ok(brush.mate.inBrush && brush.mate.op < 0.8 && brush.mate.visible, '队友同样淡出但可见');
  ok(brush.foe.hidden && !brush.foe.visible && !brush.foe.bar && !brush.foe.lock,
    '敌方进草后完全不可见、血条隐藏、锁定被清');

  // ③ 敌人出草后恢复可见
  await ev(`(function(){const b=window.__game.bossMode;const f=[...b.players.values()].find(p=>p.team!==b.players.get(b.myId).team);f.footPos.set(0,0.55,0);return 1})()`);
  await wait(500);
  const out = JSON.parse(await ev(`(function(){const b=window.__game.bossMode;const f=[...b.players.values()].find(p=>p.team!==b.players.get(b.myId).team);return JSON.stringify({hidden:!!f.hiddenFromMe,visible:f.rig?.root?.visible,bar:!!b.hpBars.get(f.id)?.spr.visible})})()`));
  console.log('③ 出草恢复：', JSON.stringify(out));
  ok(!out.hidden && out.visible && out.bar, '敌人出草后模型/血条恢复');

  // ④ 防御塔 / 水晶 / 英雄碰撞
  const col = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), lane=b.lane;
    const test=(x,z)=>{me.footPos.set(x,0.55,z);return 1;};
    return JSON.stringify({tower:{x:lane.towers[0].x,z:lane.towers[0].z},nexus:{x:lane.nexus.red.x,z:lane.nexus.red.z}});
  })()`));
  await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId),t=b.lane.towers[0];me.footPos.set(t.x,0.55,t.z);return 1})()`);
  await wait(120);
  const towerD = await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId),t=b.lane.towers[0];return +Math.hypot(me.footPos.x-t.x,me.footPos.z-t.z).toFixed(2)})()`);
  await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId),n=b.lane.nexus.red;me.footPos.set(n.x,0.55,n.z);return 1})()`);
  await wait(120);
  const nexusD = await ev(`(function(){const b=window.__game.bossMode,me=b.players.get(b.myId),n=b.lane.nexus.red;return +Math.hypot(me.footPos.x-n.x,me.footPos.z-n.z).toFixed(2)})()`);
  console.log('④ 碰撞距离：', JSON.stringify({tower:towerD, nexus:nexusD}));
  ok(towerD >= 2.0, '不能穿进防御塔');
  ok(nexusD >= 3.0, '不能穿进基地水晶');

  const png = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
  fs.writeFileSync('D:/3dgame-tmp/arena_brush_collision.jpg', Buffer.from(png.data, 'base64'));
  if (errors.length) { console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   ')); throw new Error('页面有未捕获异常'); }
  console.log('\n大乱斗草丛/碰撞/场景验收：PASS');
} catch (e) { console.log('!! 失败：', e.message); if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   ')); throw e; }
finally { try { ws?.close(); } catch {} child.kill('SIGKILL'); server.kill('SIGKILL'); }
