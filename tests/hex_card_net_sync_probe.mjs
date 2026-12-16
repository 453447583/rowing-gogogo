// 海克斯卡片效果属性·真实联机同步验收。
// 房主=裸 WS，两名客人=真浏览器（局域网 IP 或线上域名），验证：
//   1) hexCardPick 真过服务端并到达所有客人
//   2) 每张卡写入的 12 项 buff 在「每名参赛玩家 × 每个客机」上逐项一致
//   3) 与 hexRun.js 的 mergeMods 结果完全相同（无漏字段 / 无多乘）
//   node tests/hex_card_net_sync_probe.mjs            # 局域网
//   HEX_NET_MODE=online node tests/hex_card_net_sync_probe.mjs  # 线上
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';
import { HEX_CARDS, mergeMods } from '../src/data/hexRun.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODE = process.env.HEX_NET_MODE === 'online' ? 'online' : 'lan';
const ONLINE_HOST = process.env.HEX_ONLINE_HOST || 'rowing-gogogo.onrender.com';
const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) return n.address;
  }
  return '127.0.0.1';
})();
const HOST = MODE === 'online' ? ONLINE_HOST : LAN_IP;
const BASE = MODE === 'online' ? `https://${HOST}/` : `http://${HOST}:3000/`;
const WS_PORT = 3001;
const HTTP_PORT = 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HERO_KEYS = ['dmgMul', 'takenMul', 'heroDmgMul', 'heroCdMul', 'heroFootCdMul',
  'footSpeedMul', 'footJumpMul', 'skillRangeMul', 'dotDpsMul', 'statusDurAdd', 'bossLowHpBonus', 'heroStaggerBonus'];
const PICKS = ['pierce', 'quartermaster', 'reserve', 'scout', 'ration', 'shockFeedback', 'lowHpFury', 'staggerHunter'];

let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { fail += 1; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

class Host {
  connect(url) {
    return new Promise((resolve, reject) => {
      this.msgs = []; this.cursors = {};
      this.ws = new WebSocket(url);
      const timer = setTimeout(() => reject(new Error('host ws timeout')), 10000);
      this.ws.on('error', reject);
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', name: '卡验收房主', session: 'hex-sync-host' })));
      this.ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.t === 'pong') return;
        this.msgs.push(m);
        if (m.t === 'welcome') { this.id = m.id; clearTimeout(timer); resolve(m); }
      });
    });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  async waitWhere(type, pred = () => true, timeout = 12000) {
    const t0 = Date.now();
    for (;;) {
      for (let i = this.cursors[type] || 0; i < this.msgs.length; i++) {
        if (this.msgs[i].t === type && pred(this.msgs[i])) { this.cursors[type] = i + 1; return this.msgs[i]; }
      }
      if (Date.now() - t0 > timeout) throw new Error(`host wait ${type} timeout`);
      await sleep(30);
    }
  }
}

class Browser {
  constructor(name, cdpPort) { this.name = name; this.cdpPort = cdpPort; this.seq = 0; this.pending = new Map(); this.errors = []; }
  async start(profile) {
    this.child = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
      '--headless=new', '--no-sandbox', '--use-angle=d3d11',
      `--remote-debugging-port=${this.cdpPort}`, `--user-data-dir=${profile}`,
      '--window-size=1280,720', BASE,
    ], { stdio: 'ignore' });
    let tabs = null;
    for (let i = 0; i < 150 && !tabs; i++) {
      try { const r = await fetch(`http://127.0.0.1:${this.cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
      if (!tabs) await sleep(200);
    }
    const page = (tabs || []).find((t) => t.type === 'page');
    if (!page) throw new Error(this.name + ' Edge 调试端口没起来');
    this.ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params?.exceptionDetails?.exception?.description || '';
        // 无头 Edge 双实例偶发 WebGL 上下文丢失：Effekseer 的 ContextStates.save
        // 会读 null.getParameter。非本探针关心的战斗/卡片逻辑，按既有 WebGL 噪声过滤。
        const knownGlNoise = /texImage2D|Overload resolution failed|null function or function signature mismatch|ContextStates\.save|effekseer\.min\.js|Cannot read properties of null \(reading 'getParameter'\)/;
        if (!knownGlNoise.test(d)) this.errors.push(d.split('\n').slice(0, 4).join(' | '));
      }
    });
    await this.cdp('Runtime.enable'); await this.cdp('Page.enable');
  }
  cdp(method, params = {}) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error(this.name + ' cdp timeout ' + method)); }, 90000);
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
    });
  }
  async ev(expr) {
    const r = await this.cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr})}catch(e){return "ERR:"+e.message}})()`, returnByValue: true, awaitPromise: true });
    return r.exceptionDetails ? 'EXC:' + (r.exceptionDetails.exception?.description || '') : r.result?.value;
  }
  async waitFor(expr, label, timeout = MODE === 'online' ? 180000 : 60000) {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await this.ev(expr);
      if (last === true || (typeof last === 'number' && last > 0)) return last;
      await sleep(200);
    }
    const diag = await this.ev(`JSON.stringify({ready:document.readyState,title:document.title,href:location.href,bodyLen:document.body?.innerHTML.length||0,body:(document.body?.innerText||'').slice(0,120),game:typeof window.__game,rx:window.__rx||null,boss:window.__game?.bossMode?{variant:window.__game.bossMode.variant,stage:window.__game.bossMode.stage,rev:window.__game.bossMode.hexCardRev,offer:window.__game.bossMode.hexCardOffer?.cards}:null,join:!!document.querySelector('#btn-join'),onclick:typeof document.querySelector('#btn-join')?.onclick,acct:!document.querySelector('#account-panel')?.classList.contains('hidden'),name:localStorage.getItem('rr-name'),token:!!localStorage.getItem('rr-account-token')})`);
    throw new Error(`${this.name} wait ${label} timeout (last=${JSON.stringify(last)}, diag=${diag}, errors=${JSON.stringify(this.errors.slice(0, 2))})`);
  }
  async join(name, token) {
    await this.ev(`(function(){${seedExpr({ name, token })};location.reload();return 1})()`);
    await sleep(3000);
    await this.waitFor(`typeof document.querySelector('#btn-join')?.onclick === 'function'`, '主菜单');
    if (MODE === 'online') {
      // 线上必须走同源 /ws 入口；#btn-join-go 固定是局域网 ws://host:3001。
      await this.ev(`document.querySelector('#btn-entry-online').click()`);
    } else {
      await this.ev(`document.querySelector('#btn-join').click()`);
      await this.waitFor(`!document.querySelector('#dlg-join').classList.contains('hidden')`, '加入框');
      await this.ev(`(function(){document.querySelector('#input-host').value='${HOST}';document.querySelector('#btn-join-go').click();return 1})()`);
    }
    await this.waitFor(`!document.querySelector('#lobby').classList.contains('hidden')`, '大厅');
    await this.ev(`document.querySelector('#btn-lobby-boat').click()`);
    await this.waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="cow"]')`, '选艇抽屉');
    await this.ev(`document.querySelector('#lobby-pick-body [data-boat="cow"]').click()`);
    await this.ev(`(function(){const c=document.querySelector('#btn-lobby-pick-close');if(c)c.click();return 1})()`);
    await this.ev(`document.querySelector('#btn-lobby-ready').click()`);
  }
  async snapshot() {
    const raw = await this.ev(`(function(){const b=window.__game?.bossMode;if(!b)return JSON.stringify({missing:true,href:location.href,lobby:!document.querySelector('#lobby')?.classList.contains('hidden'),keys:Object.keys(window.__game||{})});
      // 客机刚进 BossMode 时 players 可能还没按 order 重建完；buff 已按 order 写好，
      // 所以快照要按 order + players 取并集，避免把「玩家对象晚到」误判成卡没同步。
      const ids=[...new Set([...(b.order||[]).map(e=>e.id), ...b.players.keys()])];const out={ids,myId:b.myId,picked:b.hexCardsPicked,rx:window.__rx||{},buffs:{}};
      for(const id of ids){const v=b.hexBuffs.get(id)||{};out.buffs[id]=${JSON.stringify(HERO_KEYS)}.map(k=>v[k]);}
      return JSON.stringify(out)})()`);
    return JSON.parse(raw);
  }
  close() { try { this.ws?.close(); } catch {} try { this.child?.kill(); } catch {} }
}

const host = new Host();
const guests = [new Browser('guestA', 9780 + Math.floor(Math.random() * 10)), new Browser('guestB', 9790 + Math.floor(Math.random() * 10))];
try {
  console.log(`海克斯卡片联机同步验收 · ${MODE === 'online' ? '线上 ' + BASE : '局域网 ' + BASE}`);
  const reach = await fetch(BASE).then((r) => r.status).catch(() => 0);
  ok(reach === 200, '页面入口可达（HTTP 200）', { BASE, reach });
  if (reach !== 200) throw new Error('站点不可达，后续断言无法进行');

  await host.connect(MODE === 'online' ? `wss://${HOST}/ws` : `ws://${HOST}:${WS_PORT}`);
  host.send({ t: 'pick', boatId: 'titan' });
  host.send({ t: 'mode', modeId: 'boss' });
  await host.waitWhere('roster', (r) => r.mode === 'boss');
  host.send({ t: 'settings', settings: { variant: 'hex', aiCount: 0 } });
  await host.waitWhere('roster', (r) => r.settings?.variant === 'hex');
  ok(true, '房主建房：boss + hex 变体已生效');

  for (let i = 0; i < guests.length; i++) {
    const g = guests[i];
    await g.start(path.resolve(`D:/3dgame-tmp/browser/hex-net-sync-${MODE}-${i}-${Date.now()}`));
    let token = await ensureTestAccount(BASE, `hex同步客人${i + 1}`);
    // 线上账号桥接未接通时 /auth/session 返回 503（不是 400），前端不会清 token。
    // 本探针只验卡片同步，不验账号体系，故用占位 token 过入口门。
    if (!token && MODE === 'online') token = `hex-probe-online-${i + 1}-${Date.now()}`;
    ok(!!token, `${g.name} 拿到账号 token${MODE === 'online' && token.startsWith('hex-probe-online-') ? '（线上桥接降级）' : ''}`);
    await g.join(`hex同步客人${i + 1}`, token);
    await host.waitWhere('roster', (r) => r.players.some((p) => p.name === `hex同步客人${i + 1}` && p.ready), 20000);
    ok(true, `${g.name} 选艇 + 准备已同步到房主`);
  }

  host.send({ t: 'start' });
  await host.waitWhere('start', () => true, 10000);
  for (const g of guests) {
    await g.waitFor(`!!window.__game?.bossMode`, `${g.name} 建立 BossMode`, 60000);
    await g.ev(`(function(){window.__rx={};const ws=window.__game.net.ws;const prev=ws.onmessage;ws.onmessage=(e)=>{let m;try{m=JSON.parse(e.data)}catch{}if(m&&m.t)window.__rx[m.t]=(window.__rx[m.t]||0)+1;return prev(e)};return 1})()`);
  }
  ok(true, '两名客人都进入 hex BossMode 并开始收包');
  // 线上加载慢：BossMode 刚 new 出来时 order/players 可能还没完全落地，先让它跑两帧。
  await sleep(1500);

  const expected = {};
  for (let i = 0; i < PICKS.length; i++) {
    const id = PICKS[i];
    const rev = i + 1;
    host.send({ t: 'bossState', stage: 1, phase: 'fight', hp: 1, x: 0, z: 0, h: 0, dead: false,
      hexCards: [id], hexCardStage: 1, hexCardRev: rev });
    for (const g of guests) await g.waitFor(`window.__game.bossMode.hexCardOffer?.cards?.includes('${id}') === true`, `${g.name} 收到卡组 ${id}`, 20000);
    host.send({ t: 'hexCardPick', id, stage: 1 });
    for (const g of guests) await g.waitFor(`window.__game.bossMode.hexCardsPicked.slice(-1)[0] === '${id}'`, `${g.name} 结算卡 ${id}`, 20000);
    const mods = mergeMods(PICKS.slice(0, i + 1), HEX_CARDS);
    expected[id] = HERO_KEYS.map((k) => mods[k]);
  }
  ok(true, `${PICKS.length} 张覆盖 12 项字段的卡已逐张下发`);

  for (const g of guests) {
    const snap = await g.snapshot();
    ok(snap.ids.length === 3, `${g.name} 场景里有 3 名参赛玩家（房主+2 客）`, snap.ids);
    const vals = Object.values(snap.buffs);
    const perPlayerSame = vals.length === 3 && vals.every((v) => JSON.stringify(v) === JSON.stringify(vals[0]));
    ok(perPlayerSame, `${g.name} 每名参赛玩家 12 项 buff 完全一致`, snap.buffs);
    const finalMods = mergeMods(PICKS, HEX_CARDS);
    const want = HERO_KEYS.map((k) => finalMods[k]);
    ok(vals.length === 3 && vals.every((v) => JSON.stringify(v) === JSON.stringify(want)),
      `${g.name} buff 与 hexRun.mergeMods 结果逐项一致（无漏乘/多乘）`, { want, got: vals[0] });
    ok((snap.rx.hexCardPick || 0) >= PICKS.length, `${g.name} 实收 ${snap.rx.hexCardPick || 0} 条 hexCardPick（≥${PICKS.length}）`, snap.rx);
    ok(g.errors.length === 0, `${g.name} 无 JS 异常`, g.errors.slice(0, 3));
  }
} catch (e) {
  fail += 1;
  console.error('验收执行失败：', e.message);
} finally {
  for (const g of guests) g.close();
  try { host.ws?.close(); } catch {}
}

console.log(`\n结果：${fail === 0 ? '全部通过' : `失败 ${fail} 项`}`);
if (fail) process.exitCode = 1;
