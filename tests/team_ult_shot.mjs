// 团队大招过场动画实测截图：直接调用 UI.showTeamUltCutscene，验证黑底左刷入渲染
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/team-ult-' + Date.now());
const port = 9970 + Math.floor(Math.random() * 20);
const base = 'http://localhost:5199/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
let ws; let seq = 0; const pending = new Map();
const cdp = (m, p = {}, t = 60000) => {
  const id = ++seq; ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const to = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + m)); }, t);
    pending.set(id, { resolve: (v) => { clearTimeout(to); res(v); }, reject: (e) => { clearTimeout(to); rej(e); } });
  });
};
const ev = async (e) => {
  const r = await cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || '').slice(0, 600));
  return r?.result?.value;
};
async function waitJson(u, ms = 25000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const r = await fetch(u); if (r.ok) return r.json(); } catch {} await sleep(150); } throw new Error('t'); }
async function waitFor(e, ms = 30000) { const t0 = Date.now(); let l; while (Date.now() - t0 < ms) { l = await ev(e); if (l) return l; await sleep(200); } throw new Error('timeout ' + e + ' last=' + JSON.stringify(l)); }
async function shot(file) {
  const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.from(r.data, 'base64'));
  console.log('→', file);
}

let okCount = 0;
let failCount = 0;
const ok = (c, n) => { if (c) { okCount++; console.log('PASS', n); } else { failCount++; console.log('FAIL', n); } };

try {
  const tabs = await waitJson(`http://127.0.0.1:${port}/json`);
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: base });
  await waitFor(`typeof window.UI?.showTeamUltCutscene === 'function' || typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 60000);

  // UI 是否挂到 window：main.js 通常挂 window.UI，若无则用动态 import
  const hasUI = await ev(`typeof window.UI?.showTeamUltCutscene === 'function'`);
  if (!hasUI) {
    await ev(`import('/src/ui/ui.js').then(m => { window.__UI = m; }).catch(e => console.error(e)); 1`);
    await sleep(1200);
  }
  const invoke = hasUI ? `window.UI.showTeamUltCutscene` : `window.__UI.showTeamUltCutscene`;

  // 触发过场（1.6s），在 0.6s 左右截图（横条已刷入、文字已出现）
  await ev(`${invoke}({ names: ['我', '绯鲨AI', '玲珑', '暴风'], dur: 1.6 }); 1`);
  await sleep(560);
  const state = await ev(`(() => {
    const r = document.getElementById('team-ult-cutscene');
    if (!r) return { exists: false };
    const bar = r.querySelector('.tu-bar');
    const title = r.querySelector('.tu-title');
    const chips = r.querySelectorAll('.tu-chip');
    const cs = getComputedStyle(bar);
    return {
      exists: true,
      bg: getComputedStyle(r).backgroundColor,
      barTransformOrigin: cs.transformOrigin,
      barAnim: cs.animationName,
      title: title?.textContent,
      chips: [...chips].map(c => c.textContent),
      z: getComputedStyle(r).zIndex,
    };
  })()`);
  console.log('state =', JSON.stringify(state));
  ok(state.exists, '过场 DOM 已挂载');
  ok(state.bg === 'rgb(3, 6, 12)', '背景为黑底 #03060c');
  ok(state.title === '协同 · 终焉裁决', '标题正确');
  ok(state.chips?.length === 4, '4 名参与者卡片');
  ok(state.barAnim === 'tuSweep', '横条刷入动画生效');
  ok(state.z === '60', '过场在最上层');
  await shot('D:/3dgame-tmp/team_ult_cutscene.jpg');

  // 1.9s 后应自动消失
  await sleep(1500);
  const gone = await ev(`!document.getElementById('team-ult-cutscene')`);
  ok(gone, '1.6s 后过场自动移除');

  console.log(`\n结果：${okCount} PASS / ${failCount} FAIL`);
} catch (e) {
  console.error('ERR', e.message);
  failCount++;
} finally {
  try { ws?.close(); } catch {}
  child.kill();
}
process.exit(failCount ? 1 : 0);
