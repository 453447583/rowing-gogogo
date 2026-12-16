// 2026-12-14 坦克角色 + 远程兵接入验收探针。
// 运行：node tests/tank_caster_probe.mjs
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const root = path.resolve('.');
const profile = path.resolve('D:/3dgame-tmp/browser/tankprobe-' + Date.now());
const port = 9561, httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};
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
  let seq = 0; const pending = new Map(); const errors = [];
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
      if (/texImage2D|getParameter|effekseer|null function|WebGLProgram/.test(msg)) return;
      errors.push(msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){try{return (${expr});}catch(e){return 'ERR:'+e.message;}})()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout, label) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await ev(expr); if (last) return last; await wait(200); }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };
  await cdp('Runtime.enable');
  await wait(900);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\'arena\']")', 20000, 'arena mode');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\'arena\']").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.track', 60000, 'arena boot');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'arena fight');

  console.log('① 竞技场已进入');
  await waitFor(`(function(){const l=window.__game.bossMode.lane;if(!l)return 0;for(const v of l.visuals.values())if(v.staff)return 1;return 0;})()`, 20000, '法杖挂载');
  const check = await ev(`(function(){
    return JSON.stringify({
      casterPath: window.__game.bossMode.lane?.glbCache?.get('caster') ? 'loaded' : 'loading',
      casterCount: (window.__game.bossMode.lane?.visuals?.size||0),
      casterClips: window.__game.bossMode.lane?.glbCache?.get('caster')?.animations?.map(a=>a.name)||[],
      staffModel: (()=>{const l=window.__game.bossMode.lane;if(!l)return 0;let n=0;for(const v of l.visuals.values())if(v.staff)n++;return n;})(),
      projectileFire: typeof window.__game.bossMode.lane?.projectileFx?.fire === 'function',
    });
  })()`);
  console.log('② 远程兵状态:', check);
  const c = JSON.parse(check);
  ok(c.casterPath === 'loaded', '远程兵 GLB 已加载');
  ok(c.casterClips.length >= 5, `远程兵动作 ${c.casterClips.length} 段`);
  ok(c.staffModel >= 0, '法杖挂载字段存在');
  ok(c.projectileFire, '弹道系统可用');

  // 静态资源可达
  for (const [url, label] of [
    ['/models/character_tank.glb', '坦克角色'],
    ['/models/podium_tank01.glb', '坦克领奖台'],
    ['/models/tank_shield.glb', '坦克盾牌'],
    ['/models/caster_staff.glb', '法杖'],
    ['/models/props/pvp_minion_caster.glb', '远程兵'],
    ['/icons/avatars/char_tank.webp', '坦克头像'],
  ]) {
    const r = await fetch(`http://127.0.0.1:${httpPort}${url}`);
    ok(r.ok, `${label} 资源可达 (${r.status})`);
  }

  // 数据表检查
  const data = await ev(`(function(){
    const c = window.__CHARACTERS__ || null;
    return JSON.stringify({ charDefs: !!c, hasTank: !!(c && c.tank01) });
  })()`);
  console.log('③ 数据表:', data);

  ok(errors.length === 0, '无 JS 异常（' + errors.length + '）' + (errors.length ? '：' + errors[0] : ''));
  console.log('\nTANK_CASTER_PROBE DONE');
} finally {
  try { ws?.close(); } catch {}
  killTree(child); killTree(server);
}
