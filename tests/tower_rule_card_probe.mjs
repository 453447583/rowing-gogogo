// 云端天梯 · 十层规则卡「文字出框」检测探针
//   node tests/tower_rule_card_probe.mjs
//
// 单人开天梯 → 点左上规则入口进"重看规则" → 用 › 逐层翻 10 张卡：
//   ① 量每个 .rcell .tx 的文字框是否落在格子内（±1px 容差）
//   ② 量格子是否落在卡片内
//   ③ 顺手把每张卡截图存到 .tmp_build/tower_cards/ 便于肉眼复核
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const HTTP_PORT = 3593;
const BASE = `http://127.0.0.1:${HTTP_PORT}/?towerCinema=0`;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = Date.now();
const CDP = 9970 + (stamp % 20);
const OUT = path.resolve('.tmp_build/tower_cards');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { failures += 1; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

class Client {
  constructor(label, cdpPort, profile, url) {
    this.label = label; this.cdpPort = cdpPort; this.profile = profile; this.url = url;
    this.seq = 0; this.pending = new Map(); this.errors = []; this.child = null; this.ws = null;
  }
  async launch() {
    const args = [
      '--headless=new', '--no-sandbox', `--remote-debugging-port=${this.cdpPort}`,
      `--user-data-dir=${this.profile}`, '--window-size=1280,760', this.url,
    ];
    this.child = spawn(edge, args, { stdio: 'ignore' });
    let tabs = null;
    for (let i = 0; i < 150 && !tabs; i++) {
      try { const r = await fetch(`http://127.0.0.1:${this.cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch { /* 等 */ }
      if (!tabs) await sleep(200);
    }
    if (!tabs) throw new Error(this.label + ' CDP 未启动');
    const page = tabs.find((x) => x.type === 'page') || tabs[0];
    this.ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
    await new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); });
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params?.exceptionDetails?.exception?.description || 'exception';
        if (!/texImage2D|Overload resolution failed|Cannot read properties of null \(reading 'getParameter'\)|null function or function signature mismatch/.test(d)) {
          this.errors.push(d.split('\n').slice(0, 5).join(' | '));
        }
      }
    });
    await this.cdp('Page.enable');
    await this.cdp('Runtime.enable');
  }
  cdp(method, params = {}, timeout = 120000) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return Promise.race([
      new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej })),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`${this.label} cdp timeout: ${method}`)), timeout)),
    ]);
  }
  async ev(expr) {
    const r = await this.cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    return r.result?.value;
  }
  async j(expr) { const raw = await this.ev(expr); return typeof raw === 'string' ? JSON.parse(raw) : raw; }
  async waitFor(expr, label, tries = 160) {
    let last;
    for (let i = 0; i < tries; i++) {
      try { last = await this.ev(expr); } catch (e) { last = e.message; }
      if (last === true || (typeof last === 'number' && last > 0)) return last;
      await sleep(200);
    }
    throw new Error(`${this.label} timeout: ${label} (last=${JSON.stringify(last)})`);
  }
  close() { try { this.ws?.close(); } catch { /* 关了 */ } try { this.child?.kill(); } catch { /* 关了 */ } }
}

const server = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(HTTP_PORT + 1), LEADERBOARD_FILE: path.resolve('.tmp_build/tower_cards_lb.json') },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', () => {});

const c = new Client('单人', CDP, path.resolve(`D:/3dgame-tmp/browser/cards-${stamp}`), BASE);
const shot = async (file) => {
  const r = await c.cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64'));
};

try {
  fs.mkdirSync(OUT, { recursive: true });
  console.log('\n===== 天梯十层规则卡出框检测 =====');
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch { /* 等 */ }
    await sleep(200);
  }
  await c.launch();
  const token = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '规则卡测试');
  await c.ev(`localStorage.setItem('rr-name','规则卡测试');localStorage.setItem('rr-account-token',${JSON.stringify(token)});1`);
  await c.ev(`location.reload();1`);
  await sleep(2400);
  await c.waitFor(`!!document.querySelector('#btn-solo')`, '主菜单就绪', 120);
  await c.ev(`document.querySelector('#btn-solo').click();1`);
  await c.waitFor(`!!document.querySelector('#btn-lobby-mode')`, '大厅就绪');
  await c.ev(`document.querySelector('#btn-lobby-mode').click();1`);
  await c.waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, '模式抽屉');
  await c.ev(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click();1`);
  await c.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await sleep(300);
  await c.ev(`(()=>{const s=document.querySelector('#sel-ai');if(s){s.value='0';if(s.onchange)s.onchange();}return 1;})()`);
  await c.ev(`document.querySelector('#btn-start-race').click();1`);
  await c.waitFor(`!!window.__game?.bossMode`, '天梯控制器');
  await c.ev(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0;b.phase='fight';return 1;})()`);
  await c.waitFor(`!!document.querySelector('#tower-rule-btn') && !document.querySelector('#tower-rule-btn').classList.contains('hidden')`, '规则入口出现', 120);
  await sleep(600);
  // 进「重看规则」
  await c.ev(`document.querySelector('#tower-rule-btn').click();1`);
  await sleep(700);
  ok(await c.ev(`document.querySelector('#tower-layer-card')?.classList.contains('show') === true`), '规则卡已打开（重看模式）');

  const names = ['水球赛', '泡泡送包子', '道具箱大乱斗', '雷霆龙骑士', '棋盘落雷', '塔防竞速', '缩圈里程', '水晶攻防', '涂地竞速', '加冕仪式'];
  for (let layer = 0; layer < 10; layer++) {
    await sleep(420);
    const box = await c.j(`(()=>{const card=document.querySelector('#tower-layer-card .candy-in');
      if(!card) return 'null';
      const cr=card.getBoundingClientRect();
      const rules=card.querySelector('.rules');
      const cells=[...card.querySelectorAll('.rcell')].map((cell)=>{
        const r=cell.getBoundingClientRect();
        const tx=cell.querySelector('.tx');
        const t=tx.getBoundingClientRect();
        return {cell:[+r.left.toFixed(1),+r.top.toFixed(1),+r.right.toFixed(1),+r.bottom.toFixed(1)],
          tx:[+t.left.toFixed(1),+t.top.toFixed(1),+t.right.toFixed(1),+t.bottom.toFixed(1)],
          text:tx.textContent, stacked:!!rules.classList.contains('stacked')};
      });
      return JSON.stringify({card:[+cr.left.toFixed(1),+cr.top.toFixed(1),+cr.right.toFixed(1),+cr.bottom.toFixed(1)],cells,
        title:card.querySelector('.title')?.textContent, layer:document.querySelector('#tower-layer-card').dataset.layer});})()`);
    if (!box || box === 'null') { ok(false, `第 ${layer + 1} 层规则卡未渲染`); break; }
    ok(box.layer === String(layer), `第 ${layer + 1} 层：${names[layer]}（卡片对层号）`, box.layer);
    ok(box.title === names[layer], `第 ${layer + 1} 层标题正确：${box.title}`, box.title);
    for (const [i, cell] of box.cells.entries()) {
      const [cl, ct, crr, cb] = cell.cell;
      const [tl, tt, tr, tb] = cell.tx;
      const inside = tl >= cl - 1 && tr <= crr + 1 && tt >= ct - 2 && tb <= cb + 2;
      ok(inside, `第 ${layer + 1} 层第 ${i + 1} 格文字不出格：${cell.text}`,
        { cell: cell.cell, tx: cell.tx });
      const cardInside = cl >= box.card[0] - 1 && crr <= box.card[2] + 1 && ct >= box.card[1] - 2 && cb <= box.card[3] + 2;
      ok(cardInside, `第 ${layer + 1} 层第 ${i + 1} 格整体在卡片内`, { cell: cell.cell, card: box.card });
    }
    await shot(`layer${layer + 1}.png`);
    if (layer < 9) {
      await c.ev(`document.querySelector('#tower-layer-card .nav-btn.r')?.click();1`);
    }
  }
  console.log('  截图目录:', OUT);
  console.log('  页面异常:', c.errors.length ? JSON.stringify(c.errors.slice(0, 3)) : '无');
} catch (e) {
  failures += 1;
  console.error('\n探针异常:', e?.stack || String(e));
} finally {
  c.close();
  try { server.kill(); } catch { /* 关了 */ }
  console.log(failures ? `\n===== 失败 ${failures} 项 =====\n` : '\n===== 全部通过 =====\n');
  process.exit(failures ? 1 : 0);
}
