// 一次性 UI 容量实测：不改源码，直接按 showHexCards 的 DOM 结构注入双行描述，
// 量卡片/文字区是否溢出卡片羊皮纸区与视口，并出截图。
//   node tests/_hex_card_dual_desc_probe.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/hex-dual-desc-' + Date.now());
const port = 9760 + Math.floor(Math.random() * 40);
const base = process.env.HEX_BASE || 'http://127.0.0.1:3000/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map();
const cdp = (m, p = {}, t = 90000) => {
  const id = ++seq; ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const to = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + m)); }, t);
    pending.set(id, { resolve: (v) => { clearTimeout(to); res(v); }, reject: (e) => { clearTimeout(to); rej(e); } });
  });
};
const ev = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) throw new Error('page error: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r?.result?.value;
};
async function waitJson(u, ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('timeout ' + u);
}
async function shot(file) {
  const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 92 }, 60000);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.from(r.data, 'base64'));
  console.log('  → ' + file);
}

const cards = [
  ['穿甲弹头', '无视 BOSS 正面装甲的减伤', '船：主炮伤害 +15%，正面装甲减伤无效', '下车：技能伤害 +8%，破韧窗口 +40%'],
  ['军需官', '每关开局额外获得 2 个随机道具', '船：每关开局额外获得 2 件随机道具', '下车：全部技能冷却 -12%，第一次技能伤害 +30%'],
  ['逆流屏障', '本局第一次沉船时，原地免死并回 30% 血', '船：本局第一次沉船时原地免死并回 30% 血', '下车：瞬间 2 秒免击退，J/K 连斩伤害 +25%'],
];

try {
  const tabs = await waitJson(`http://127.0.0.1:${port}/json`);
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  });
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: base });
  await waitJson(`http://127.0.0.1:${port}/json`);
  const ready = await ev(`(async () => { for (let i=0;i<120;i++) { if (document.readyState==='complete' && document.getElementById('hex-cards')) return true; await new Promise(r=>setTimeout(r,200)); } return { state: document.readyState, href: location.href, hasRoot: !!document.getElementById('hex-cards'), body: document.body?.innerText?.slice(0,120) }; })()`);
  if (ready !== true) throw new Error('页面未就绪: ' + JSON.stringify(ready));

  const makeHtml = (dual) => cards.map(([name, base, a, b], i) => `
    <button class="hex-card ${['white','blue','gold'][i]}" type="button">
      <span class="hc-frame">
        <span class="hc-gem"></span>
        <span class="hc-art"><img src="/icons/hex/${['pierce','quartermaster','lastStand'][i]}.png" alt="" draggable="false"></span>
        <span class="hc-scroll">
          <b class="hc-name">${name}</b>
          <span class="hc-desc">${dual ? `${a}<br>${b}` : base}</span>
          <em class="hc-kind">海克斯 · 卡牌</em>
        </span>
        <span class="hc-seal hc-seal-l"><img src="/icons/hex/starRating.png" alt=""></span>
        <span class="hc-seal hc-seal-r"><img src="/icons/hex/starCompass.png" alt=""></span>
      </span>
    </button>`).join('');
  const inject = async (dual) => {
    const panel = `<div class="hex-cards-panel"><div class="hex-cards-head">${dual ? '双行描述容量实测' : '原版单行描述对照'}</div><div class="hex-cards-row">${makeHtml(dual)}</div></div>`;
    await ev(`(() => { const root=document.getElementById('hex-cards'); root.classList.remove('hidden'); root.innerHTML=${JSON.stringify(panel)}; return 1; })()`);
    await sleep(500);
  };
  const measure = () => ev(`(() => {
    const vw = innerWidth, vh = innerHeight;
    const panel = document.querySelector('#hex-cards .hex-cards-panel').getBoundingClientRect();
    const rows = [...document.querySelectorAll('#hex-cards .hex-card')].map((c) => {
      const cr = c.getBoundingClientRect();
      const s = c.querySelector('.hc-scroll');
      const sr = s.getBoundingClientRect();
      const desc = c.querySelector('.hc-desc').getBoundingClientRect();
      const name = c.querySelector('.hc-name').getBoundingClientRect();
      const kind = c.querySelector('.hc-kind').getBoundingClientRect();
      const line = parseFloat(getComputedStyle(c.querySelector('.hc-desc')).lineHeight);
      return {
        name: c.querySelector('.hc-name').textContent,
        card: [Math.round(cr.width), Math.round(cr.height)],
        scroll: [Math.round(sr.width), Math.round(sr.height)],
        descLines: Math.round(desc.height / line),
        scrollOverflowY: s.scrollHeight - s.clientHeight,
        topOverflow: Math.round(sr.top - name.top),
        bottomOverflow: Math.round(kind.bottom - sr.bottom),
        inViewport: cr.top >= 0 && cr.bottom <= vh,
      };
    });
    return { vw, vh, panel: [Math.round(panel.width), Math.round(panel.height)],
      panelFits: panel.top >= 0 && panel.bottom <= vh, rows };
  })()`);

  await inject(false);
  const fitBase = await measure();
  await inject(true);
  const fitDual = await measure();
  console.log('原版单行:', JSON.stringify(fitBase));
  console.log('双行描述:', JSON.stringify(fitDual));
  await shot('shots/verify/hex_dual_desc_fit.jpg');
} catch (e) {
  console.error('失败：', e.message);
} finally {
  try { ws?.close(); } catch {}
  child.kill();
}
