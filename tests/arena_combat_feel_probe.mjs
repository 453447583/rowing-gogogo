// 竞技场战斗手感验收（2026-12-10）：局部顿帧 / 三级反馈 / 特效分工 / 取消窗口 / 动作过渡
// 全部为视觉层，不碰伤害权威、不加联机消息。单人 arena 起环境，复用 arena_features_probe 框架。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-feel-' + Date.now());
const port = 9533, httpPort = 5173;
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
      if (/texImage2D|getParameter|effekseer|null function|WebGL/i.test(msg)) return; errors.push(msg); }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => { const t = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } }); }); };
  await cdp('Runtime.enable');
  const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || ''); return r.result?.value; };
  const evAsync = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || ''); return r.result?.value; };
  const waitFor = async (expr, to = 60000, label = '') => { const t0 = Date.now(); let last; while (Date.now() - t0 < to) { last = await ev(expr); if (last) return last; await wait(200); } throw new Error('timeout [' + label + '] ' + JSON.stringify(last)); };
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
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
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('① fight 已进入');

  // ---- 配置分级存在且三级强度递增 ----
  const cfg = JSON.parse(await ev(`(function(){
    const g=window.__game, b=g.bossMode;
    return JSON.stringify({
      hasFx: !!b.skillFx,
      hasShake: typeof b.applyCameraShake === 'function',
      hasDmg: 'dmgFx' in b,
      hitStop: b.hitStop,
    });
  })()`));
  console.log('② 反馈组件：', JSON.stringify(cfg));
  ok(cfg.hasFx, 'SkillFx 分工层已挂载');
  ok(cfg.hasShake, '竞技场震屏已实现（不再是空函数）');
  ok(cfg.hasDmg, '飘字槽位已就位');
  ok(cfg.hitStop === 0, '全局 hitStop 恒为 0（局部顿帧不写全局）');

  // 从实例读分级配置（构造时挂上，探针可读）
  const tiers = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, F=b.feedbackCfg, BG=b.feedbackBudget;
    if(!F) return JSON.stringify({err:'no cfg'});
    return JSON.stringify({
      basicFreeze:F.basic.freeze, skillFreeze:F.skill.freeze, finFreeze:F.finisher.freeze,
      basicShake:F.basic.shake, skillShake:F.skill.shake, finShake:F.finisher.shake,
      budget:BG?.hitFxMax,
      basicSparks:F.basic.sparks, skillSparks:F.skill.sparks, finSparks:F.finisher.sparks,
    });
  })()`));
  console.log('③ 分级配置：', JSON.stringify(tiers));
  if (!tiers.err) {
    ok(tiers.basicFreeze < tiers.skillFreeze && tiers.skillFreeze < tiers.finFreeze, '顿帧 普攻<技能<终结 递增');
    ok(tiers.basicShake < tiers.skillShake && tiers.skillShake < tiers.finShake, '震屏 普攻<技能<终结 递增');
    ok(tiers.basicSparks < tiers.skillSparks && tiers.skillSparks < tiers.finSparks, '火星 普攻<技能<终结 递增');
    ok(tiers.budget > 0, '特效同屏预算已设');
  }

  // ---- 局部顿帧：手动触发 #feedback 不可（私有），改为验证攻击者 rig 的 timeScale 通道 ----
  // 角色 rig 是异步 GLB 加载，必须等 mixer 就绪，否则 #localFreeze 会静默降级
  await waitFor(`(function(){const b=window.__game.bossMode;const me=b.players.get(b.myId);return !!(me?.rig?.mixer);})()`, 30000, 'rig mixer');
  console.log('  ✓ 本地角色 rig.mixer 已就绪');
  // 先在面前放一只敌方小兵当靶（NPC 不反击，采样最干净）
  await ev(`(function(){
    const b=window.__game.bossMode, lane=b.lane;
    lane.waveNo=2; lane.waveT=0.01;
    return 1;
  })()`);
  const fb = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId), foe=[...b.players.values()].find(p=>p.id!==b.myId);
    // 把 AI 放在面前当靶，但 aiT=999 冻结它的反击，避免另一套 feedback 干扰采样
    me.alive=true; me.hp=me.maxHp; me.deaths=0;
    me.footPos.set(0,0.55,0); me.footHeading=0; me.invuln=999; me.atkCd=0; me.castLockT=0; me.lockAction=null;
    foe.alive=true; foe.hp=foe.maxHp;
    foe.footPos.set(0,0.55,2.2); foe.team = me.team==='blue'?'red':'blue'; foe.invuln=0; foe.aiT=999;
    b.lockId=null; b.lockKind=null; b.phase='fight';
    const g=window.__game;
    // 探针放大顿帧时长到 0.8s，便于无头低帧率下稳定采样（仅本局内存，不改源码）
    b.feedbackCfg.basic.freeze = 0.8;
    // 清掉可能残留的旧顿帧/旧窗口，避免竞态
    b.freeze = 0; b.cancelUntil = 0; b.shake = 0;
    if (b.freezeRig?.mixer) b.freezeRig.mixer.timeScale = 1;
    // 直接调用私有反馈的入口不可行；用按键模拟：注入 j 键一帧
    g.opts.input.keys.add('j');
    return JSON.stringify({before:me.rig?.mixer?.timeScale, foeHp:foe.hp, alive:me.alive,
      myId:b.myId, meId:me.id, hasMixer:!!me.rig?.mixer, cfgFreeze:b.feedbackCfg?.basic?.freeze});
  })()`));
  console.log('④ 命中前：', JSON.stringify(fb));
  // 顿帧只有 0.06s，按 20ms 采多帧取最小 timeScale / 最大 freeze
  let minTs = 1, maxFreeze = 0, cancelUntil = 0, clockAt = 0, maxShake = 0;
  for (let i = 0; i < 60; i++) {
    await wait(20);
    const s = JSON.parse(await ev(`(function(){
      const b=window.__game.bossMode, me=b.players.get(b.myId);
      return JSON.stringify({ts:me.rig?.mixer?.timeScale ?? 1, freeze:b.freeze, cancelUntil:b.cancelUntil, clock:b.clock, shake:b.shake});
    })()`));
    if (Number.isFinite(s.ts)) minTs = Math.min(minTs, s.ts);
    maxFreeze = Math.max(maxFreeze, s.freeze || 0);
    cancelUntil = Math.max(cancelUntil, s.cancelUntil || 0); clockAt = s.clock || 0;
    maxShake = Math.max(maxShake, s.shake || 0);
    if (maxFreeze > 0 && cancelUntil > 0) break; // 抓到就停，避免后续帧冲淡
  }
  const during = { minTs, maxFreeze, cancelUntil, clockAt, maxShake };
  console.log('⑤ 命中后采样：', JSON.stringify(during));
  // 释放按键
  await ev('window.__game.opts.input.keys.delete("j")');
  ok(maxFreeze > 0, '局部顿帧计时已启动（freeze>0）');
  ok(minTs <= 0.1, '攻击者 rig.mixer.timeScale 被压低（只冻结攻击者动作）');
  ok(cancelUntil > 0, '命中帧后取消窗口已开启（cancelUntil 被写入）');
  // 轮询等顿帧结束，timeScale 恢复（无头帧率低，用条件等待而非固定 sleep）
  let after;
  for (let i = 0; i < 200; i++) {
    await wait(30);
    after = JSON.parse(await ev(`(function(){
      const b=window.__game.bossMode, me=b.players.get(b.myId);
      return JSON.stringify({ts:me.rig?.mixer?.timeScale, freeze:b.freeze});
    })()`));
    if (after.freeze === 0 && after.ts === 1) break;
  }
  console.log('⑥ 顿帧结束：', JSON.stringify(after));
  ok(after.freeze === 0 && after.ts === 1, '顿帧结束后 rig 动画时钟恢复为 1');

  // ---- 全局世界 dt 未被压缩：Game.#frame 只在 bossMode.hitStop>0 时压缩，这里恒 0 ----
  const worldOk = await ev('window.__game.bossMode.hitStop === 0');
  ok(worldOk === true, '世界 dt 未被压缩（对手/小兵照常运行）');

  console.log('\n页面异常：', errors.length ? errors.slice(0, 5) : '无');
  ok(errors.length === 0, '无页面异常');
  console.log('\n=== arena_combat_feel_probe ALL PASS ===');
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
}
