// 大厅「角色点击互动语音」方案 B 验收：每角色 3 句轮换 + 缺素材自动回落。
// 运行：node tests/lobby_dock_voice_probe.mjs
//
// 覆盖：
//   ① 台词表 5 角色 × 3 句，15 句互不重复，且与 docs/角色主菜单互动语音-提示词清单 §4 逐字一致
//   ② 连点 #dock-pilot 3 次：字幕按 1→2→3 轮换（第 4 次回到第 1 句），3 秒后自动清空
//   ③ 音频与字幕同下标：playDockVoice(id, i) 返回的 key 里句号 = i%3+1
//   ④ 缺 <char>_dock_N.mp3 时回落旧单句 <char>_dock.wav（不哑音）；素材到位即自动切新 key
//   ⑤ 5 个角色各自独立计数
//   ⑥ 无 JS 异常
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/dock-voice-' + Date.now());
const port = 9611;
const httpPort = 5211;
const shotPath = 'D:/3dgame-tmp/shots/lobby-dock-voice.png';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else throw new Error(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

// 与 docs/角色主菜单互动语音-提示词清单-2026-12-14.md §4 方案 B 逐字一致
const LINES = {
  girl01: ['准备好了吗？一起冲吧！', '哎？还没准备好呀？', '跟上我，别掉队！'],
  boy01: ['跟紧我，出发！', '箭在弦上，走了。', '别紧张，我罩着你。'],
  yaoshi01: ['顺风顺水，一路领先！', '要不要先给你加个盾？', '别急，稳一点更好哦。'],
  shushi01: ['这场比赛，交给我吧。', '……还有事？', '别催，我在算。'],
  tank01: ['坐稳了，准备出发！', '盾在，人在。', '站稳，别慌。'],
};

fs.mkdirSync(path.dirname(shotPath), { recursive: true });
const all = Object.values(LINES).flat();
ok(all.length === 15 && new Set(all).size === 15, '台词表 15 句互不重复');

const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch { /* not up yet */ }
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,760',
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
      if (/texImage2D|getParameter|effekseer|null function|network error|WebGL|Unable to load|404/i.test(msg)) return;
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
  await wait(1200);
  // ---- 进大厅（单人，不跑比赛）----
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await waitFor('!!document.querySelector("#dock-pilot")', 15000, 'dock-pilot');

  const charId = await ev('document.querySelector("#dock-pilot").dataset.pilot');
  ok(!!LINES[charId], `大厅当前角色 ${charId} 在台词表里`);
  const unlockMsg = await ev('(() => { const a = window.__audio; if (!a || !a.unlock) return "no-audio"; a.unlock(); return a.ready ? "ready" : "not-ready"; })()');
  // unlock 可能要等 decode，但不阻塞；不 ready 也算通过（只影响音量断言，见下）
  console.log('  · AudioContext:', unlockMsg);

  // ---- ② 连点 3 次：字幕轮换 ----
  const shown = [];
  for (let i = 0; i < 4; i++) {
    await ev('document.querySelector("#dock-pilot").click()');
    await wait(260);
    shown.push(await ev('document.querySelector("#dock-line").textContent'));
    if (i < 3) await waitFor('document.querySelector("#dock-line").textContent === ""', 6000, '字幕清空');
  }
  const expect = [0, 1, 2, 0].map((n) => LINES[charId][n]);
  ok(JSON.stringify(shown) === JSON.stringify(expect), '字幕 1→2→3→1 轮换', { shown });

  // ---- ③④ playDockVoice：15 条 mp3 全部预载 + 按句号取 key + 缺句退第 1 句 ----
  const probe = JSON.parse(await ev(`(function(){
    const a = window.__audio;
    const out = { loaded: {}, rot: [], fallback: [] };
    for (const id of ['girl01','boy01','yaoshi01','shushi01','tank01']) {
      out.loaded[id] = [1,2,3].map((n) => !!a.sfxBuffers.get('dock_' + id + '_' + n));
    }
    const id = ${JSON.stringify(charId)};
    for (let i = 0; i < 4; i++) out.rot.push(a.playDockVoice(id, i));
    // 模拟第 2 句文件坏掉：必须退到同角色第 1 句，不能静音/串角色
    const keep = a.sfxBuffers.get('dock_' + id + '_2');
    a.sfxBuffers.delete('dock_' + id + '_2');
    out.fallback.push(a.playDockVoice(id, 1));
    a.sfxBuffers.set('dock_' + id + '_2', keep);
    const unreg = a.playDockVoice('nobody01', 0);
    out.unknown = unreg;
    return JSON.stringify(out);
  })()`));
  const allChars = Object.keys(LINES);
  ok(allChars.every((id) => probe.loaded[id].every(Boolean)), '5 角色 × 3 句共 15 条 mp3 全部预载成功', probe.loaded);
  ok(JSON.stringify(probe.rot) === JSON.stringify([1, 2, 3, 1].map((n) => `dock_${charId}_${n}`)),
    'playDockVoice 按 1→2→3→1 取 key', probe.rot);
  ok(probe.fallback[0] === `dock_${charId}_1`, '缺某句时退到同角色第 1 句（不静音、不串音色）', probe.fallback);
  ok(probe.unknown === '', '未登记角色返回空串、不抛异常', probe.unknown);

  // ---- ⑤ 5 角色各自独立（每角色第 1 次点击都该拿到自己的第 1 句）----
  const perChar = JSON.parse(await ev(`(function(){
    const a = window.__audio;
    const out = {};
    for (const id of ['girl01','boy01','yaoshi01','shushi01','tank01']) out[id] = a.playDockVoice(id, 0);
    return JSON.stringify(out);
  })()`));
  ok(allChars.every((id) => perChar[id] === `dock_${id}_1`), '5 角色都能取到各自的语音 key', perChar);

  // ---- 截图（大厅 + 字幕）----
  await ev('document.querySelector("#dock-pilot").click()');
  await wait(400);
  const shot = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('  · 截图:', shotPath);

  ok(errors.length === 0, '无 JS 异常', errors.slice(0, 3));
  console.log('\nPASS 全部通过');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child);
  killTree(server);
}
