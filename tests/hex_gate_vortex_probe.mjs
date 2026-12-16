// 海克斯第 5 层召唤门是否复用石拱门+红色漩涡（和经典第二关同一套 #openGateVisual）。
// node tests/hex_gate_vortex_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/hexgate-' + Date.now());
const port = 9571;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, m) => console.log((c ? '  ✓ ' : '  ✗ ') + m);
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=960,600',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
let ws;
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
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + method)); }, 30000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await ev(expr); if (last) return last; await wait(200); }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await wait(1000);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="boss"][data-variant="hex"]')`, 20000, 'hex card');
  await ev(`document.querySelector('#lobby-pick-body [data-mode="boss"][data-variant="hex"]').click()`);
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "boss" && window.__game.bossMode.variant === "hex"', 60000, 'hex boot');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  console.log('  海克斯 fight 进入');

  // 强制第 5 层技能池只留 gate 技能，让它必放召唤门
  const setup = await ev(`(function(){
    const b=window.__game.bossMode;
    const gateIds=Object.keys((window.__game.bossMode.constructor && {})||{});
    b.hexPlan.stages[4] = { ...b.hexPlan.stages[4], bossId: 'dragon_inferno',
      skills: ['summonGate'] };
    b.startStage(5);
    const info = b.hexEntry;
    return JSON.stringify({stage:b.stage, variant:b.variant, skills:info?.skills,
      planned:b.hexPlan?.stages?.[4]?.skills, boss:b.bossDef?.id});
  })()`);
  console.log('  第5层配置：', setup);
  const cfg = JSON.parse(setup);
  ok(cfg.variant === 'hex' && cfg.stage === 5, '海克斯第 5 层');
  ok((cfg.skills || []).includes('summonGate') || (cfg.planned || []).includes('summonGate'),
    '技能池含召唤门（运行时 hexEntry 或计划）');

  // 等 gate 出现（life 3.5s，轮询窗口内应能撞上）
  let snap = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 75000) {
    snap = JSON.parse(await ev(`(function(){
      const b=window.__game.bossMode;
      return JSON.stringify((b.gateVisuals||[]).map(v=>({
        arch:!!v.arch, vortex:!!v.vortex, oldRing:!!v.ring||!!v.face||!!v.column,
        mats:(v.archMats||[]).length
      })));
    })()`));
    if (snap.length && snap.some((v) => v.arch && v.vortex)) break;
    await wait(400);
  }
  console.log('  门视觉快照：', JSON.stringify(snap));
  ok(!!snap && snap.some((v) => v.arch && v.vortex && !v.oldRing),
    '海克斯召唤门复用石拱门 GLB + 红色漩涡（无旧程序化火环）');
} finally {
  try { ws?.close(); } catch {}
  child.kill();
  server.kill();
}
console.log('HEX_GATE_PROBE DONE');
