// 竞技场右键/浏览器后退守卫验收
//   ① 右键不会弹原生菜单（contextmenu 被 preventDefault）
//   ② 历史栈有 arenaGuard 哨兵；history.back() 后仍在竞技场
//   ③ 右键按住拖动不会改变镜头 yaw（只有左键拖镜头）
// 用法：node tests/arena_nav_guard_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-nav-' + Date.now());
const port = 9597;
const httpPort = 5197;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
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
  for (let i = 0; i < 180 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
  }
  if (!tabs?.length) throw new Error('Edge CDP 未就绪');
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
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 120000);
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
  const waitFor = async (expr, timeout = 90000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 90000);
  await waitFor('window.__game.bossMode.phase === "countdown"', 30000);
  await ev(`(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = 'fight'; return 1; })()`);
  await wait(300);

  // ① 右键菜单被拦
  const ctx = await ev(`(() => {
    const c = window.__game.renderer.domElement;
    const e = new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true });
    c.dispatchEvent(e);
    return e.defaultPrevented;
  })()`);
  ok(ctx === true, '右键不会弹浏览器原生菜单');

  // ② 历史哨兵 + back 拦截
  const st0 = await ev(`JSON.stringify({ guard: !!history.state?.arenaGuard, on: !!window.__game.bossMode._navGuardOn })`);
  const s0 = JSON.parse(st0);
  console.log('① 哨兵：', st0);
  ok(s0.guard && s0.on, '进入竞技场后历史栈压入 arenaGuard');
  await ev('history.back()');
  await wait(900);
  const after = JSON.parse(await ev(`JSON.stringify({
    mode: window.__game.mode, guard: !!history.state?.arenaGuard,
    on: !!window.__game.bossMode?._navGuardOn, navAt: window.__game.bossMode?._navGuardAt || 0,
    href: location.href })`));
  console.log('② history.back 后：', JSON.stringify(after));
  ok(after.mode === 'arena' && after.guard && after.on, 'history.back() 被拉回同一局，不会退出游戏');
  ok(after.navAt > 0, '拦截事件已触发（会 toast 提示关闭鼠标手势）');

  // ③ 右键拖拽不转镜头
  const yawTest = await ev(`(() => {
    const b = window.__game.bossMode, c = window.__game.renderer.domElement;
    const y0 = b.camYaw;
    c.dispatchEvent(new MouseEvent('mousedown', { button: 2, clientX: 500, clientY: 300, bubbles: true, cancelable: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { button: 2, clientX: 640, clientY: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { button: 2, clientX: 640, clientY: 300, bubbles: true }));
    return JSON.stringify({ y0: +y0.toFixed(3), y1: +b.camYaw.toFixed(3), moved: b.pointer.moved });
  })()`);
  const yt = JSON.parse(yawTest);
  console.log('③ 右键拖拽：', yawTest);
  ok(Math.abs(yt.y1 - yt.y0) < 0.01, '右键按住拖动不会旋转镜头（只有左键拖镜头）', yt);
  ok(errors.length === 0, '无运行时异常', errors);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
}
console.log('arena nav guard probe PASS');
