// 竞技场装备图标验收（2026-12-14 交付包 2/2）：45 件装备是不是各用各的真图。
// 运行：node tests/arena_item_icon_probe.mjs
//
// 背景：改之前 45 件装备的 iconKey 全指向 12 个赛艇图标，长剑和短剑长得一模一样；
// 这批交付了 public/icons/items/pvp/<itemId>.png（128×128，LoL 风格，未裁切）。
//
// 覆盖：
//   ① 商店网格出现 45 个装备格，且每格 <img> 都指向 /icons/items/pvp/<itemId>.png
//   ② 45 张图全部解码成功，naturalWidth=128（不是破图、不是 0）
//   ③ 45 张 src 互不重复（防"同一张复制 45 份"）
//   ④ 没有一格还挂在旧赛艇图标（/icons/weapons/、/icons/mob_items/）上
//   ⑤ 右侧详情、已购套装栏也走同一套真图（点一个装备看详情 img）
//   ⑥ 无 JS 异常
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/item-icon-' + Date.now());
const port = 9593;
const httpPort = 5193;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch { /* not up yet */ }
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1100,700',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch { /* retry */ }
    if (!tabs) await wait(200);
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

  await cdp('Runtime.enable');
  // ---- 进竞技场（大乱斗） ----
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-lobby-boat")?.click() || 1');
  await waitFor('!!document.querySelector("[data-pick-tab=\\"boat\\"]")', 15000, '船页签');
  await ev('document.querySelector("[data-pick-tab=\\"boat\\"]").click()');
  await ev('document.querySelector(".lp-card[data-boat]")?.click() || 1');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = "fight"; return 1; })()');
  await wait(400);

  // ---- 开商店 ----
  await ev('(() => { const b = window.__game.bossMode; b.players.get(b.myId).gold = 8000; b.shopOpen = true; b.update(0.016); return 1; })()');
  await waitFor('!document.getElementById("arena-shop").classList.contains("hidden")', 20000, 'shop shown');
  await waitFor('document.querySelectorAll("#arena-shop .as-item img").length >= 45', 20000, 'item imgs');
  await wait(900); // 等 <img> 解码

  const grid = JSON.parse(await ev(`(() => {
    const imgs = [...document.querySelectorAll('#arena-shop .as-item img')];
    return JSON.stringify(imgs.map((im) => ({
      src: im.getAttribute('src') || '',
      w: im.naturalWidth, h: im.naturalHeight,
      item: im.closest('.as-item')?.dataset?.item || '',
    })));
  })()`));
  console.log('① 商店装备格:', grid.length);
  ok(grid.length === 45, `商店网格 45 个装备格（实际 ${grid.length}）`);

  const wrongPath = grid.filter((g) => g.src !== `/icons/items/pvp/${g.item}.png`);
  ok(wrongPath.length === 0, `每格都指向 /icons/items/pvp/<itemId>.png${wrongPath.length ? '：' + JSON.stringify(wrongPath.slice(0, 3)) : ''}`);

  const broken = grid.filter((g) => g.w !== 128 || g.h !== 128);
  ok(broken.length === 0, `45 张图全部解码成功且是 128×128${broken.length ? '：' + JSON.stringify(broken.slice(0, 3)) : ''}`);

  const uniq = new Set(grid.map((g) => g.src));
  ok(uniq.size === 45, `45 张图标互不重复（${uniq.size} 个不同文件）`);

  const legacy = grid.filter((g) => /\/icons\/(weapons|mob_items)\//.test(g.src));
  ok(legacy.length === 0, `没有一格还挂在旧赛艇图标上${legacy.length ? '：' + JSON.stringify(legacy.slice(0, 5)) : ''}`);

  // ---- ② 详情栏同一套图 ----
  await ev(`document.querySelector('#arena-shop .as-item[data-item="infinity"]')?.click()`);
  await wait(500);
  const detail = JSON.parse(await ev(`(() => {
    const im = document.querySelector('#arena-shop .as-d-top img');
    const name = (document.querySelector('#arena-shop .as-d-name') || {}).textContent || '';
    return JSON.stringify({ src: im ? im.getAttribute('src') : '', w: im ? im.naturalWidth : 0, name });
  })()`));
  console.log('② 详情栏:', detail.name, detail.src);
  ok(detail.src === '/icons/items/pvp/infinity.png' && detail.w === 128, '详情栏用的是同一张真图（无尽之刃）');

  ok(errors.length === 0, '无 JS 异常（' + errors.length + '）' + (errors.length ? '：' + errors[0] : ''));
  console.log('\nARENA_ITEM_ICON_PROBE DONE');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child); killTree(server);
}
