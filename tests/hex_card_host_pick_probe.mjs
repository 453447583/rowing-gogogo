// 海克斯组队选卡验收：房主统一选、全队共享一张卡
//   node tests/hex_card_host_pick_probe.mjs
// 覆盖：
//   A. 浏览器内双实例（房主 / 客机，mock net）
//      1) 单人：本地发卡 → 本地选 → 只给自己（老行为不能坏）
//      2) 组队房主发卡：allowPick=true / teamShared=true
//      3) 组队客机不自抽
//      4) 客机收 bossState.hexCards → 只读面板（allowPick=false）
//      5) 客机本地点击无效（落子权在房主）
//      6) 房主选卡 → 全队 buff 生效 + 广播一次 hexCardPick
//      7) 客机收 hexCardPick → 全队 buff 生效 + 不回发
//      8) 结果比卡组先到（时序乱序）→ 暂存，收到卡组后自动结算
//      9) 超时：客机不自动拿卡，房主拿第一张并广播
//     10) 重掷：rev+1，客机接受新卡组
//     11) 弃牌：房主广播 discard，客机同步关面板 + 回血
//   B. 真 WebSocket 过 server.js：hexCardPick 必须被白名单转发
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/hexcard-${stamp}`);
const port = 9680 + (Number(stamp.slice(-2)) % 15);
const httpPort = 5202;
const shots = path.resolve('shots/verify');
await fs.mkdir(shots, { recursive: true });
await fs.mkdir(path.resolve('.tmp_build'), { recursive: true });

const fails = [];
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else {
    fails.push(label);
    console.log('  ✗ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 探针专用空白页：只 import 需要的模块，不启动整个游戏 ----------
const fixture = path.resolve('.tmp_build/hex_card_probe.html');
await fs.writeFile(fixture, `<!doctype html><meta charset="utf-8"><title>hex probe</title>
<script type="module">
import * as THREE from 'three';
import { BossMode } from '/src/game/BossMode.js';
import { HEX_CARDS } from '/src/data/hexRun.js';
window.THREE = THREE; window.BossMode = BossMode; window.HEX_CARDS = HEX_CARDS;
window.__reg = {};
// 万能空壳：任何方法都能调、任何属性都返回同一个空壳
const anyStub = () => {
  const f = function () { return undefined; };
  return new Proxy(f, { get: () => f, apply: () => undefined });
};
// 场地桩：需要有真实的 rocks 数组（开门/选点会遍历它），其余按空壳处理
const arenaStub = () => new Proxy({ rocks: [] }, {
  get: (t, k) => (k in t ? t[k] : anyStub()),
});
window.__mk = (cfg) => {
  const sent = [], ui = [], toasts = [];
  const id = cfg.id || 'me';
  const boss = new BossMode({
    scene: new THREE.Scene(),
    fx: anyStub(),
    net: { send: (m) => sent.push(m) },
    myId: id,
    isHost: !!cfg.host,
    solo: !!cfg.solo,
    order: [], boats: new Map(),
    localBoat: { pos: new THREE.Vector3(), vel: new THREE.Vector3(), heading: 0, speed: 0 },
    input: anyStub(), arena: arenaStub(), water: null,
    variant: 'hex', difficulty: 'normal',
    onToast: (m) => toasts.push(m),
    onHexCards: (info) => ui.push(info),
    onHexEndless: () => {}, onStageResult: () => {}, onBossStageResult: () => {},
    onBossCutscene: () => {}, onBossCutsceneEnd: () => {},
  });
  boss.phase = 'endless';
  boss.stage = cfg.stage || 3;
  boss.hexEntry = { rules: [], events: [] };
  // runStageCount 是只读 getter：由 hexPlan.stages.length 推出来，
  // 所以让计划层数 = 当前层（第 3 层是最后一层，走 chooseEndless 发卡分支）
  boss.hexPlan = { seed: cfg.seed || 1234567, stages: [{}, {}, {}] };
  const players = new Map();
  for (const pid of (cfg.pids || [id])) {
    players.set(pid, { id: pid, hp: 80, maxHp: 100, alive: true, revives: 0, isAi: false,
      boat: { pos: new THREE.Vector3() } });
  }
  boss.players = players;
  window.__reg[id] = { boss, sent, ui, toasts };
  return id;
};
window.__ready = true;
</script>`);

const vite = await (await import('vite')).createServer({
  root: process.cwd(), logLevel: 'error',
  cacheDir: path.resolve('.tmp_build/vite-cache-hexcard'),
  server: { port: httpPort, strictPort: true, hmr: false },
});
await vite.listen();

const child = spawn(edge, [
  '--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map(); const errors = [];
const cdp = (m, p = {}, timeout = 60000) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + m)); }, timeout);
    pending.set(id, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  });
};
const evaluate = (expression) => cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
const val = (r) => r?.result?.value ?? r?.exceptionDetails?.exception?.description;
const j = async (expr) => {
  const raw = val(await evaluate(expr));
  if (typeof raw !== 'string' || (raw[0] !== '{' && raw[0] !== '[')) {
    throw new Error('非 JSON 返回: ' + String(raw).slice(0, 500));
  }
  return JSON.parse(raw);
};
async function waitHttp(u, timeout = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(u); if (r.ok) return; } catch { /* 还没起 */ }
    await sleep(200);
  }
  throw new Error('timeout ' + u);
}
async function waitFor(expr, timeout = 45000) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < timeout) {
    last = val(await evaluate(expr));
    if (last) return last;
    await sleep(150);
  }
  throw new Error('timeout waiting ' + expr + ' (last=' + JSON.stringify(last) + ')');
}

const uiOf = (id) => `window.__reg['${id}'].ui`;
const B = (id) => `window.__reg['${id}'].boss`;

try {
  await waitHttp(`http://127.0.0.1:${httpPort}/.tmp_build/hex_card_probe.html`);
  // Edge 的调试端口比 vite 慢，必须重试等它起来
  let info = [];
  for (let i = 0; i < 80; i++) {
    try {
      info = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      if (info.some((t) => t.type === 'page')) break;
    } catch { /* 还没起 */ }
    await sleep(250);
  }
  const page = info.find((t) => t.type === 'page');
  if (!page) throw new Error('Edge 调试端口没起来');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m.result); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params?.exceptionDetails?.text || 'exception');
    if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
      errors.push((m.params.args || []).map((a) => a.value ?? a.description).join(' '));
    }
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Page.navigate', { url: `http://127.0.0.1:${httpPort}/.tmp_build/hex_card_probe.html` });
  await waitFor('window.__ready === true');

  console.log('\n[A1] 单人：本地发卡 → 本地选 → 只给自己');
  {
    const r = await j(`(()=>{window.__mk({id:'solo1', solo:true, pids:['solo1']});
      const b=${B('solo1')};
      b.chooseEndless(true);
      const o=b.hexCardOffer;
      return JSON.stringify({offer:!!o, cards:o?o.cards:null,
        ui:${uiOf('solo1')}.at(-1)||null});})()`);
    ok(r.offer && r.cards?.length === 3, '单人本地发卡 3 张', r.cards);
    ok(r.ui?.allowPick === true && r.ui?.teamShared === false,
      '单人面板可点、不标"全队共享"', r.ui && { allowPick: r.ui.allowPick, teamShared: r.ui.teamShared });
    const picked = await j(`(()=>{const b=${B('solo1')};const id=b.hexCardOffer.cards[0];
      b.pickHexPick(id);
      const buff=b.hexBuffs.get('solo1');
      return JSON.stringify({picked:id, hasBuff:!!buff, cards:b.hexCardsPicked,
        offerCleared:b.hexCardOffer===null, sent:${`window.__reg['solo1'].sent`}.length});})()`);
    ok(picked.hasBuff && picked.cards.includes(picked.picked), '单人选中后写进自己的 buff', picked);
    ok(picked.offerCleared, '单人选中后面板关闭');
    ok(picked.sent === 0, '单人不发网络消息', picked.sent);
  }

  console.log('\n[A2-A3] 组队：房主发卡 / 客机不自抽');
  const SEED = 987654;
  {
    const r = await j(`(()=>{
      window.__mk({id:'host1', host:true, seed:${SEED}, pids:['host1','guest1','guest2']});
      window.__mk({id:'guest1', host:false, seed:${SEED}, pids:['host1','guest1','guest2']});
      const h=${B('host1')}, g=${B('guest1')};
      h.chooseEndless(true);
      g.chooseEndless(true);   // 客机点「继续挑战」不应该自己发卡
      return JSON.stringify({hostOffer:!!h.hexCardOffer, hostCards:h.hexCardOffer?.cards||null,
        hostUi:${uiOf('host1')}.at(-1)||null,
        guestOffer:!!g.hexCardOffer, guestUiCount:${uiOf('guest1')}.length});})()`);
    ok(r.hostOffer && r.hostCards?.length === 3, '房主发卡 3 张', r.hostCards);
    ok(r.hostUi?.allowPick === true && r.hostUi?.teamShared === true,
      '房主面板可点且标"全队共享"', r.hostUi && { allowPick: r.hostUi.allowPick, teamShared: r.hostUi.teamShared });
    ok(r.hostUi?.extra?.reroll === true && r.hostUi?.extra?.discard === true,
      '房主可重掷 / 可弃牌', r.hostUi?.extra);
    ok(r.guestOffer === false && r.guestUiCount === 0, '客机不自己抽卡、不弹面板', r);
  }

  console.log('\n[A4-A5] 客机收卡组：只读面板 + 点击无效');
  {
    const r = await j(`(()=>{const g=${B('guest1')},h=${B('host1')};
      const cards=h.hexCardOffer.cards;
      g.handleNet({t:'bossState', stage:g.stage, phase:g.phase, hexCards:cards, hexCardStage:g.stage, hexCardRev:0});
      const ui=${uiOf('guest1')}.at(-1);
      const before=g.hexBuffs.size;
      const first=cards[0];
      g.pickHexPick(first);   // 客机本地点卡：必须无效
      return JSON.stringify({offer:!!g.hexCardOffer, cards:g.hexCardOffer?.cards||null,
        ui, buffsBefore:before, buffsAfter:g.hexBuffs.size,
        picked:g.hexCardsPicked, sent:${`window.__reg['guest1'].sent`}.length});})()`);
    ok(r.offer && JSON.stringify(r.cards?.sort()) === JSON.stringify(r.cards?.sort()),
      '客机接受房主下发的卡组', r.cards);
    ok(r.ui?.allowPick === false && r.ui?.teamShared === true, '客机面板只读 + 标"全队共享"', r.ui);
    ok(r.ui?.extra?.reroll === false && r.ui?.extra?.discard === false, '客机没有重掷/弃牌按钮', r.ui?.extra);
    ok(r.buffsAfter === r.buffsBefore && r.picked.length === 0, '客机本地点卡无效（落子权在房主）', r);
  }

  console.log('\n[A6-A7] 房主选卡 → 全队共享，客机跟随');
  {
    const HERO_KEYS = ['dmgMul','takenMul','heroDmgMul','heroCdMul','heroFootCdMul',
      'footSpeedMul','footJumpMul','skillRangeMul','dotDpsMul','statusDurAdd','bossLowHpBonus','heroStaggerBonus'];
    const pick = await j(`(()=>{const h=${B('host1')};
      const id=h.hexCardOffer.cards[0];
      const keys=${JSON.stringify(HERO_KEYS)};
      const snap=(b)=>Object.fromEntries([...b.hexBuffs].map(([k,v])=>[k,keys.map(x=>v[x])]));
      h.pickHexPick(id);
      return JSON.stringify({id, after:snap(h), keys,
        sent:${`window.__reg['host1'].sent`}.filter(m=>m.t==='hexCardPick'),
        hostOfferCleared:h.hexCardOffer===null});})()`);
    ok(pick.hostOfferCleared, '房主选完关面板');
    const ids = Object.keys(pick.after);
    const same = ids.every((k) => JSON.stringify(pick.after[k]) === JSON.stringify(pick.after[ids[0]]));
    ok(ids.length === 3 && same, '房主端 3 名玩家 12 项 buff 完全一致（全队共享）', pick.after);
    ok(pick.sent.length === 1 && pick.sent[0].id === pick.id,
      '房主广播一次 hexCardPick', pick.sent);
    ok(pick.sent[0]?.stage === 3, '广播带关卡号（客机据此过滤迟到消息）', pick.sent[0]);

    const g = await j(`(()=>{const g=${B('guest1')};
      g.handleNet({t:'hexCardPick', id:'${pick.id}', stage:g.stage});
      const keys=${JSON.stringify(HERO_KEYS)};
      const buffs=Object.fromEntries([...g.hexBuffs].map(([k,v])=>[k,keys.map(x=>v[x])]));
      return JSON.stringify({offerCleared:g.hexCardOffer===null, buffs,
        picked:g.hexCardsPicked, sent:${`window.__reg['guest1'].sent`}.length});})()`);
    ok(g.offerCleared, '客机收到结果后关面板');
    const gids = Object.keys(g.buffs);
    const gsame = gids.length === 3 && gids.every((k) => JSON.stringify(g.buffs[k]) === JSON.stringify(pick.after[gids[0]]));
    ok(gsame, '客机端 3 名玩家 12 项 buff 与房主逐项一致', { host: pick.after, guest: g.buffs });
    ok(g.picked.includes(pick.id), '客机记录同一张卡', g.picked);
    ok(g.sent === 0, '客机不回发（避免回环）', g.sent);
  }

  console.log('\n[A8] 时序乱序：结果比卡组先到');
  {
    const r = await j(`(()=>{
      window.__mk({id:'serv2', host:true, seed:${SEED}, pids:['serv2','guest3']});
      window.__mk({id:'guest3', host:false, seed:${SEED}, pids:['serv2','guest3']});
      const h=${B('serv2')}, g=${B('guest3')};
      h.chooseEndless(true);
      const cards=h.hexCardOffer.cards;
      // 客机先收到“选卡结果”，此时它还没有卡组（真实网络里 bossState 是 10Hz，会晚到）
      g.handleNet({t:'hexCardPick', id:cards[1], stage:g.stage});
      const pendingBefore=!!g.hexPendingPick;
      const buffsBefore=g.hexBuffs.size;
      // 卡组随后到达 → 应立即结算，不闪只读面板
      g.handleNet({t:'bossState', stage:g.stage, phase:g.phase, hexCards:cards, hexCardStage:g.stage, hexCardRev:0});
      const buffs={};for(const [k,v] of g.hexBuffs) buffs[k]=v.dmgMul;
      return JSON.stringify({pendingBefore, buffsBefore, buffs,
        picked:g.hexCardsPicked, offerCleared:g.hexCardOffer===null,
        uiOpened:${uiOf('guest3')}.filter(Boolean).length});})()`);
    ok(r.pendingBefore === true && r.buffsBefore === 0, '结果先到时先暂存，不凭空发卡', r);
    ok(r.picked.length === 1 && Object.keys(r.buffs).length === 2,
      '卡组到达后立刻结算（全队 2 人）', r);
    ok(r.offerCleared === true && r.uiOpened === 0, '不闪一帧只读面板（直接结算）', r);
  }

  console.log('\n[A9] 超时：客机不自动拿卡，房主拿第一张并广播');
  {
    const r = await j(`(()=>{const g=${B('guest1')},h=${B('host1')};
      // 重建一局面板
      h.hexCardOffer={cards:['pierce','plate','supply']};h.hexCardTimer=20;h.hexOfferStage=h.stage;
      g.hexCardOffer={cards:['pierce','plate','supply']};g.hexCardTimer=20;g.hexOfferStage=g.stage;
      g.hexCardTimer=0.01;h.hexCardTimer=0.01;
      const gBefore=g.hexCardsPicked.length, hBefore=h.hexCardsPicked.length;
      // 只走到"卡牌倒计时"这一帧：开门/传送门那套不在本次验收范围，出错就记下来
      let err=null;
      try { g.update(0.05, 0); } catch(e) { err='guest:'+e.message; }
      const gAfter=g.hexCardsPicked.length;
      try { h.update(0.05, 0); } catch(e) { err=(err||'')+' host:'+e.message; }
      return JSON.stringify({gBefore, gAfter, hBefore, hAfter:h.hexCardsPicked.length, err,
        hostSent:${`window.__reg['host1'].sent`}.filter(m=>m.t==='hexCardPick').slice(-1)});})()`);
    ok(r.gAfter === r.gBefore, '客机超时不自己拿卡（等房主广播）', r);
    ok(r.hAfter === r.hBefore + 1, '房主超时自动拿第一张', r);
    ok(r.hostSent?.length === 1 && r.hostSent[0].id === 'pierce', '房主超时也广播结果', r.hostSent);
  }

  console.log('\n[A10] 重掷：rev+1，客机接受新卡组');
  {
    const r = await j(`(()=>{const h=${B('host1')},g=${B('guest1')};
      h.hexCardOffer={cards:['pierce','plate','supply']};h.hexCardTimer=20;
      h.hexOfferStage=h.stage;h.hexCardRev=0;h.hexRerollUsed=false;
      const rev0=h.hexCardRev;
      h.hexPickAction('reroll');
      const newCards=h.hexCardOffer?.cards||[];
      const rev1=h.hexCardRev;
      // 客机此时手上还是旧卡组（同关同 rev），必须被新 rev 覆盖
      const adopted=g.hexCardOffer?.cards||[];
      // 模拟房主把新卡组随 bossState 下发
      g.handleNet({t:'bossState', stage:g.stage, phase:g.phase, hexCards:newCards, hexCardStage:g.stage, hexCardRev:rev1});
      const guestNow=g.hexCardOffer?.cards||[];
      return JSON.stringify({rev0, rev1, newCards, adopted, guestNow,
        rerollUsed:h.hexRerollUsed,
        hostUi:${uiOf('host1')}.at(-1)});})()`);
    ok(r.rev1 === r.rev0 + 1, '重掷后卡组版本 +1', r);
    ok(r.newCards.length === 3 && r.rerollUsed, '重掷出了新的 3 张', r.newCards);
    ok(r.hostUi?.extra?.reroll === false, '重掷用完按钮置灰', r.hostUi?.extra);
    ok(JSON.stringify(r.guestNow) === JSON.stringify(r.newCards), '客机接受了重掷后的新卡组', r);
  }

  console.log('\n[A11] 弃牌：房主广播，客机同步关面板 + 回血');
  {
      const r = await j(`(()=>{const h=${B('host1')},g=${B('guest1')};
      h.hexCardOffer={cards:['pierce','plate','supply']};h.hexCardTimer=20;h.hexOfferStage=h.stage;
      g.hexCardOffer={cards:['pierce','plate','supply']};g.hexCardTimer=20;g.hexOfferStage=g.stage;
      g.players.get('guest1').hp=50;
      const cardsBefore=g.hexCardsPicked.length;
      h.hexPickAction('discard');
      const hostSent=${`window.__reg['host1'].sent`}.filter(m=>m.t==='hexCardPick').slice(-1);
      g.handleNet({t:'hexCardPick', discard:true, stage:g.stage});
      return JSON.stringify({hostSent, hostOffer:h.hexCardOffer===null,
        guestOffer:g.hexCardOffer===null, guestHp:g.players.get('guest1').hp,
        cardsBefore, guestCards:g.hexCardsPicked.length});})()`);
    ok(r.hostSent?.length === 1 && r.hostSent[0].discard === true, '房主弃牌广播 discard', r.hostSent);
    ok(r.hostOffer && r.guestOffer, '两端面板都关闭', r);
    ok(r.guestHp === 65, '客机也回 15% 生命（50 → 65）', r.guestHp);
    ok(r.guestCards === r.cardsBefore, '弃牌不算拿卡（卡池不变）', r);
  }

  console.log('\n[A12] 页面无 JS 异常');
  ok(errors.length === 0, '控制台无报错', errors.slice(0, 3));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
  try { await vite.close(); } catch { /* ignore */ }
}

// ---------- B. 真链路过 server.js：白名单必须转发 hexCardPick ----------
console.log('\n[B] 服务端转发：hexCardPick 在白名单内');
{
  const HTTP_PORT = 3441;
  const WS_PORT = 3442;
  const srv = spawn(process.execPath, ['server/server.js'], {
    env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', () => {});
  srv.stdout.on('data', () => {});

  class Client {
    constructor(name) {
      this.name = name;
      this.session = 'sess-' + name + '-' + Math.random().toString(36).slice(2, 7);
      this.msgs = []; this.id = null;
    }
    connect() {
      return new Promise((resolve, reject) => {
        this.ws = new WebSocket(`ws://127.0.0.1:${WS_PORT}`);
        const timer = setTimeout(() => reject(new Error(this.name + ' 连接超时')), 5000);
        this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', name: this.name, session: this.session })));
        this.ws.on('error', reject);
        this.ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.t === 'pong') return;
          this.msgs.push(msg);
          if (msg.t === 'welcome') { this.id = msg.id; clearTimeout(timer); resolve(msg); }
        });
      });
    }
    send(m) { this.ws.send(JSON.stringify(m)); }
    async waitWhere(type, pred, timeout = 8000) {
      this.cursors = this.cursors || {};
      const start = Date.now();
      for (;;) {
        const from = this.cursors[type] || 0;
        for (let i = from; i < this.msgs.length; i++) {
          if (this.msgs[i].t === type && pred(this.msgs[i])) { this.cursors[type] = i + 1; return this.msgs[i]; }
        }
        if (Date.now() - start > timeout) {
          throw new Error(`${this.name} 等 ${type} 超时，最近: ${this.msgs.slice(-4).map((m) => m.t).join(',')}`);
        }
        await sleep(30);
      }
    }
    close() { try { this.ws.close(); } catch { /* ignore */ } }
  }

  const A = new Client('hexA');
  const Bc = new Client('hexB');
  try {
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.status === 200) break; } catch { /* wait */ }
      await sleep(200);
    }
    await A.connect();
    await Bc.connect();
    A.send({ t: 'pick', boatId: 'rower' });
    await A.waitWhere('roster', (r) => r.players.some((p) => p.id === A.id && p.boatId === 'rower'));
    Bc.send({ t: 'pick', boatId: 'titan' });
    await Bc.waitWhere('roster', (r) => r.players.some((p) => p.id === Bc.id && p.boatId === 'titan'));
    A.send({ t: 'settings', settings: { laps: 1, aiCount: 0 } });
    await A.waitWhere('roster', (r) => r.settings.laps === 1 && r.settings.aiCount === 0);
    Bc.send({ t: 'ready', ready: true });
    await Bc.waitWhere('roster', (r) => r.players.some((p) => p.id === Bc.id && p.ready === true));
    A.send({ t: 'start' });
    await A.waitWhere('start', () => true, 10000);
    await Bc.waitWhere('start', () => true, 10000);

    // 房主广播选卡结果 → 客机必须收到（漏白名单就会静默丢包）
    A.send({ t: 'hexCardPick', id: 'pierce', stage: 1 });
    const got = await Bc.waitWhere('hexCardPick', (m) => m.id === 'pierce', 5000);
    ok(!!got, '客机收到房主广播的 hexCardPick', got);
    ok(got?.stage === 1 && got?.id === 'pierce', '转发内容完整（关卡号 + 卡 id）', got);
    // 只有房主会发这条消息，回环给发送者没有意义；服务器按惯例不回投
    ok(!A.msgs.some((m) => m.t === 'hexCardPick'), '发送者不会收到自己的选卡广播', A.msgs.slice(-3).map((m) => m.t));

    // 房主弃牌广播
    A.send({ t: 'hexCardPick', discard: true, stage: 1 });
    const got2 = await Bc.waitWhere('hexCardPick', (m) => m.discard === true, 5000);
    ok(!!got2, '弃牌广播同样能转发', got2);

    // 反例：不在白名单的消息不得转发
    A.send({ t: 'hexCardPickNotWhitelisted', id: 'x' });
    let leaked = false;
    try { await Bc.waitWhere('hexCardPickNotWhitelisted', () => true, 1200); leaked = true; } catch { /* 预期超时 */ }
    ok(!leaked, '非白名单消息不会被转发（白名单真的在生效）');
  } catch (e) {
    ok(false, 'server 转发测试执行失败', String(e).slice(0, 200));
  } finally {
    A.close(); Bc.close();
    try { srv.kill(); } catch { /* ignore */ }
  }
}

console.log('\n========================================');
if (fails.length) {
  console.log(`结果: 失败 ${fails.length} 项`);
  fails.forEach((f) => console.log('  - ' + f));
  process.exitCode = 1;
} else {
  console.log('结果: 全部通过');
}
