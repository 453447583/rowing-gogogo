// 海克斯 / 怪物模式 · 加入方（客机）队伍状态同步探针
//   node tests/hex_party_sync_probe.mjs
//
// 复现用户反馈（2026-12-01）：
//   ① 客机明明已经出局，界面不显示出局、还能开船、没有"等待队友通关"；
//   ② 房主那边 AI 已经没血出局，客机血条还是满的（AI 血量从来没同步过）。
//
// 做法：脚本扮演房主（裸 WS），真浏览器当客机。房主按真实协议下发 bossState.party，
//       断言客机的玩家表、阵亡面板、操控权、AI 血条都跟着房主的权威状态走。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const HTTP_PORT = 3594;
const WS_PORT = 3595;
const BASE = `http://127.0.0.1:${HTTP_PORT}/?ws=${WS_PORT}`;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = Date.now();
const cdpPort = 9980 + (stamp % 15);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { failures += 1; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

const server = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT), LEADERBOARD_FILE: path.resolve('.tmp_build/hex_party_sync.json') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => { const s = d.toString().trim(); if (s) console.log('[server]', s); });
server.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) console.error('[server]', s); });

class Host {
  constructor() { this.msgs = []; this.cursors = {}; }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${WS_PORT}`);
      const timer = setTimeout(() => reject(new Error('房主连接超时')), 6000);
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', name: '房主', session: 'host-hex' })));
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.t === 'pong') return;
        this.msgs.push(msg);
        if (msg.t === 'welcome') { this.id = msg.id; clearTimeout(timer); resolve(msg); }
      });
    });
  }
  send(m) { try { this.ws.send(JSON.stringify(m)); } catch { /* 已关 */ } }
  async waitWhere(type, pred = () => true, timeout = 12000) {
    const start = Date.now();
    for (;;) {
      const from = this.cursors[type] || 0;
      for (let i = from; i < this.msgs.length; i++) {
        if (this.msgs[i].t === type && pred(this.msgs[i])) {
          this.cursors[type] = i + 1;
          return this.msgs[i];
        }
      }
      if (Date.now() - start > timeout) throw new Error(`房主等 ${type} 超时`);
      await sleep(25);
    }
  }
  countRx(type) { return this.msgs.filter((m) => m.t === type).length; }
}

let ws; let seq = 0;
const pending = new Map();
const pageErrors = [];
const cdp = (m, p = {}) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return Promise.race([
    new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej })),
    new Promise((_, rej) => setTimeout(() => rej(new Error('cdp timeout: ' + m)), 120000)),
  ]);
};
const ev = async (expr) => {
  const r = await cdp('Runtime.evaluate', {
    expression: '(function(){ try { return (' + expr + '); } catch (e) { return "ERR:" + e.message; } })()',
    returnByValue: true, awaitPromise: true,
  });
  if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
  return r.result?.value;
};
const waitFor = async (expr, label, tries = 200) => {
  let last;
  for (let i = 0; i < tries; i++) {
    last = await ev(expr);
    if (last === true || (typeof last === 'number' && last > 0)) return last;
    await sleep(200);
  }
  throw new Error('timeout: ' + label + ' (last=' + JSON.stringify(last) + ')');
};

const host = new Host();
let child = null;
let guestId = null;
const evJson = async (expr) => {
  const s = await ev(expr);
  try { return JSON.parse(s); } catch { throw new Error('页面取值失败: ' + String(s).slice(0, 200)); }
};
const playerIds = () => evJson(`JSON.stringify([...window.__game.bossMode.players.keys()])`);
// ⚠ 不能带 stage：`#adoptHostState` 看到 stage 不一致就会 startStage()，
//   把客机的玩家表整份重置回初始血量，断言读到的永远是 100/1。
const sendState = (party, phase = 'fight') => host.send({
  t: 'bossState', phase, hp: 0.8, x: 0, z: 12, h: 0, dead: false, party,
});

try {
  console.log('\n===== 海克斯客机队伍状态同步探针 =====');
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch { /* 等 */ }
    await sleep(200);
  }

  await host.connect();
  host.send({ t: 'pick', boatId: 'titan' });
  host.send({ t: 'mode', modeId: 'boss' });
  host.send({ t: 'settings', settings: { variant: 'hex', aiCount: 2, difficulty: 'normal' } });
  await host.waitWhere('roster', (r) => r.mode === 'boss' && r.settings?.variant === 'hex');

  // 先开空白页：账号 token 必须在**页面首次加载前**就写进 localStorage。
  // 以前是「加载完 → 写 localStorage → reload」，只要 reload 丢一次会话
  // （无头下偶发）入口就会弹登录，`#btn-join` 被 withAccount() 拦住，后面全废。
  child = spawn(edge, ['--headless', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${path.resolve(`D:/3dgame-tmp/browser/hex-party-${stamp}`)}`,
    '--window-size=1280,760', 'about:blank'], { stdio: 'ignore' });
  let tabs = null;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch { /* 等 */ }
    if (!tabs) await sleep(200);
  }
  if (!tabs) throw new Error('CDP 未启动');
  ws = new WebSocket((tabs.find((x) => x.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params?.exceptionDetails?.exception?.description || 'exception';
      if (!/texImage2D|Overload resolution failed|null function or function signature mismatch|Cannot read properties of null \(reading 'getParameter'\)/.test(d)) {
        pageErrors.push(d.split('\n')[0]);
      }
    }
  });
  await cdp('Page.enable'); await cdp('Runtime.enable');

  const token = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '海克斯客机');
  console.log('  token:', token ? token.slice(0, 8) + '…' : token);
  if (!token) throw new Error('探针账号注册/登录失败');
  // 每次新文档都先塞好账号，再导航进游戏：一条 addScript 顶十次 reload
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `try{localStorage.setItem('rr-name','海克斯客机');`
      + `localStorage.setItem('rr-account-token',${JSON.stringify(token)});}catch(e){}`,
  });
  await cdp('Page.navigate', { url: BASE });
  await sleep(3200);
  await waitFor(`typeof document.querySelector('#btn-join')?.onclick === 'function'`, '主菜单就绪');
  console.log('  会话自检:', await ev(`JSON.stringify({has:!!localStorage.getItem('rr-account-token'),
    nick:localStorage.getItem('rr-name')})`));
  // ⚠ 必须用 class extends 包，不能改写成普通 function：
  //   NetClient.#raw 判的是 `ws.readyState === WebSocket.OPEN`，
  //   普通函数没有 .OPEN/.CONNECTING 这些静态常量，hello 会静默发不出去。
  await ev(`(()=>{window.__wsLog=[];window.__wsRx=[];const OW=window.WebSocket;
    window.WebSocket=class extends OW{constructor(u,...a){super(u,...a);
      window.__wsLog.push('new '+u);
      this.addEventListener('open',()=>window.__wsLog.push('open '+u));
      this.addEventListener('error',()=>window.__wsLog.push('err '+u));
      this.addEventListener('close',(e)=>window.__wsLog.push('close '+u+' '+e.code));
      this.addEventListener('message',(e)=>{try{window.__wsRx.push(JSON.parse(e.data).t);}catch{window.__wsRx.push('?');}});}};
    return 1;})()`);
  await ev(`document.querySelector('#btn-join').click()`);
  await waitFor(`!document.querySelector('#dlg-join').classList.contains('hidden')`, '加入对话框');
  await ev(`(()=>{document.querySelector('#input-host').value='127.0.0.1';document.querySelector('#btn-join-go').click();return 1;})()`);
  await sleep(1200);
  console.log('  ws日志:', await ev(`JSON.stringify(window.__wsLog||[])`));
  console.log('  ws收到:', await ev(`JSON.stringify((window.__wsRx||[]).slice(0,12))`));
  console.log('  join后状态:', await ev(`JSON.stringify({lobby:document.querySelector('#lobby')?.className,
    joinMsg:document.querySelector('#join-msg')?.textContent,
    dlg:document.querySelector('#dlg-join')?.className,
    conn:document.querySelector('#chat')?.textContent?.slice(-40)})`));
  try {
    await waitFor(`!document.querySelector('#lobby').classList.contains('hidden')`, '客机进大厅');
  } catch (e) {
    const diag = await ev(`JSON.stringify({lobby:document.querySelector('#lobby')?.className,
      net:window.__game?.net?.mode, conn:window.__game?.net?.connected,
      rs:window.__game?.net?.ws?.readyState, url:window.__game?.net?.ws?.url,
      onopen:typeof window.__game?.net?.ws?.onopen,
      toasts:[...document.querySelectorAll('.toast,[class*=toast]')].map(x=>x.textContent).slice(0,5),
      dlg:document.querySelector('#dlg-join')?.className, err:window.__errs,
      txt:document.body.innerText.replace(/\s+/g,' ').slice(0,260),
      joinBtn:!!document.querySelector('#btn-join'), entry:document.querySelector('#btn-entry-online')?.className})`);
    console.error('  诊断:', diag);
    console.error('  裸 WS 测试:', await ev(`new Promise(res=>{try{
      const w=new WebSocket('ws://127.0.0.1:3595');
      w.onopen=()=>w.send(JSON.stringify({t:'hello',name:'裸客',session:'raw-'+Date.now()}));
      w.onmessage=(e2)=>res('RX '+String(e2.data).slice(0,80));
      w.onerror=()=>res('ERR socket');
      setTimeout(()=>res('TIMEOUT'),4000);}catch(err2){res('THROW '+err2.message);}})`));
    throw e;
  }
  await host.waitWhere('roster', (r) => r.players.some((p) => p.name === '海克斯客机'), 15000)
    .catch((err) => {
      console.error('  debug roster:', JSON.stringify([...host.msgs].reverse().find((m) => m.t === 'roster')?.players));
      throw err;
    });
  // 海克斯模式赛艇是开局随机分配的，大厅里不能选艇，直接按准备。
  // ⚠ 用 dispatchEvent 而不是 .click()：准备键在部分状态下带 disabled，
  //   `el.click()` 对 disabled 按钮不发事件（真实鼠标点击也不发），探针会假失败。
  await ev(`(()=>{const b=document.getElementById('btn-lobby-ready');
    b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
    return 1;})()`);
  await sleep(900);
  console.log('  ready后:', await ev(`JSON.stringify({drawer:document.querySelector('#lobby-pick-drawer')?.className,
    title:document.querySelector('#lobby-pick-title')?.textContent,
    boats:[...document.querySelectorAll('#lobby-pick-body [data-boat]')].map(x=>x.dataset.boat),
    toast:[...document.querySelectorAll('.toast')].map(x=>x.textContent).slice(-2)})`));
  await host.waitWhere('roster', (r) => r.players.some((p) => p.name === '海克斯客机' && p.ready), 8000)
    .catch((err) => {
      console.error('  debug roster:', JSON.stringify([...host.msgs].reverse().find((m) => m.t === 'roster')?.players));
      throw err;
    });
  ok(true, '客机进场并准备');

  host.send({ t: 'start' });
  await waitFor(`!!window.__game?.bossMode`, '客机怪物模式控制器', 250);
  ok(await ev(`window.__game.bossMode.variant === 'hex'`), '客机以海克斯变体开局');
  guestId = await ev(`window.__game.myId`);
  await waitFor(`window.__game.bossMode.players.size >= 2`, '客机玩家表就绪', 120);
  // 跳过开场过场/倒计时，停在稳定的 fight 阶段再断言
  await ev(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0;b.phase='fight';return 1;})()`);
  await waitFor(`window.__game.bossMode.phase === 'fight'`, '客机进入 fight', 60);
  const ids = await playerIds();
  ok(ids.length >= 4, `客机玩家表含房主/自己/2 AI（${ids.length} 人）`, ids);
  const aiIds = await ev(`JSON.stringify([...window.__game.bossMode.players].filter(([id,p])=>p.ai).map(([id])=>id))`);
  const ai = JSON.parse(aiIds);
  ok(ai.length === 2, '客机侧有 2 个 AI 队友', ai);
  const aiId = ai[0];
  const meAlive = () => ev(`window.__game.bossMode.players.get(window.__game.myId).alive`);
  const aiState = (id) => ev(`(()=>{const p=window.__game.bossMode.players.get(${JSON.stringify(id)});
    return JSON.stringify({hp:Math.round(p.hp),alive:p.alive,revives:p.revives});})()`).then((s) => JSON.parse(s));
  const hudParty = () => ev(`JSON.stringify(window.__game.bossMode.hudData().party)`).then((s) => JSON.parse(s));
  // 无头标签页里 rAF 被压到 5~10fps，快照要等下一帧才落地：
  // 断言必须轮询，不能用固定 sleep（否则测的是"上一帧的旧值"）。
  const poll = async (expr, timeout = 6000, step = 120) => {
    const end = Date.now() + timeout;
    for (;;) {
      const v = await ev(expr);
      if (v === true || (typeof v === 'number' && v > 0)) return true;
      if (Date.now() > end) return v;
      await sleep(step);
    }
  };

  // ---- ① AI 血量必须跟着房主 ----
  await sendState([{ i: aiId, h: 18, a: 1, r: 2, t: 0 }, { i: guestId, h: 70, a: 1, r: 1, t: 0 }]);
  const hpOk = await poll(`window.__game.bossMode.players.get(${JSON.stringify(aiId)})?.hp === 18`);
  const ai1 = await aiState(aiId);
  ok(hpOk === true, `客机 AI 血量跟随房主（18 / 实际 ${ai1.hp}）`, ai1);
  const hud1 = await hudParty();
  ok(hud1.find((p) => p.id === aiId)?.hp === 18, 'HUD 队伍血条读的是同步值', hud1.find((p) => p.id === aiId));

  // ---- ② AI 出局：客机也要标出局，不能还挂满血 ----
  await sendState([{ i: aiId, h: 0, a: 0, r: 0, t: 0 }, { i: guestId, h: 70, a: 1, r: 1, t: 0 }]);
  const deadOk = await poll(`window.__game.bossMode.players.get(${JSON.stringify(aiId)})?.alive === false`);
  const ai2 = await aiState(aiId);
  ok(deadOk === true && ai2.alive === false && ai2.hp === 0, '房主判定 AI 出局后客机同步为出局', ai2);
  const aiRow = await ev(`(()=>{const rows=[...document.querySelectorAll('#player-list .pl-row')];
    return JSON.stringify(rows.map(r=>({t:r.textContent.replace(/\\s+/g,' ').trim(),down:r.classList.contains('down')})));})()`)
    .then((s) => JSON.parse(s));
  ok(aiRow.some((r) => r.down && /出局/.test(r.t)), '客机玩家列表把出局 AI 标成「出局」', aiRow);

  // ---- ③ 客机自己出局：阵亡面板 + 禁止操控 ----
  await sendState([{ i: aiId, h: 0, a: 0, r: 0, t: 0 }, { i: guestId, h: 0, a: 0, r: 0, t: 0 }]);
  const selfDead = await poll(`window.__game.bossMode.players.get(window.__game.myId)?.alive === false`);
  ok(selfDead === true, '房主判定客机出局后，客机自己也进入出局状态');
  ok((await ev(`window.__game.bossMode.canControl()`)) === false, '出局后客机不能再开船（canControl=false）');
  ok((await poll(`!document.getElementById('death-panel').classList.contains('hidden')`)) === true, '客机显示阵亡/等待队友通关面板');
  const deathTitle = await ev(`document.getElementById('death-title').textContent.replace(/\\s+/g,' ').trim()`);
  ok(/出局|等待队友/.test(deathTitle), `阵亡面板文案正确：${deathTitle}`, deathTitle);
  ok((await poll(`!!document.querySelector('#player-list .pl-self.down')`)) === true, '客机自己的玩家条标成阵亡态');

  // ---- ④ 房主判定复活：客机跟着回场 ----
  await sendState([{ i: aiId, h: 50, a: 1, r: 1, t: 0 }, { i: guestId, h: 100, a: 1, r: 0, t: 0 }]);
  const backOk = await poll(`window.__game.bossMode.players.get(window.__game.myId)?.alive === true`);
  ok(backOk === true, '房主判定复活后客机回到场上');
  ok((await ev(`window.__game.bossMode.canControl()`)) === true, '复活后客机可以继续操控');
  ok((await poll(`document.getElementById('death-panel').classList.contains('hidden')`)) === true, '阵亡面板自动收起');
  ok((await ev(`window.__game.bossMode.players.get(window.__game.myId).hp`)) > 0, '复活后血量回到正值');

  // ---- ⑤ 客机本地回血要报给房主（否则被 party 快照抹掉）----
  const healSent = await ev(`(()=>{const n=window.__game.net;
    if(!n||typeof n.send!=='function') return 'no-net';
    n.send({t:'bossHeal',id:window.__game.myId,hp:88}); return 'ok';})()`);
  const healMsg = await (async () => {
    const end = Date.now() + 4000;
    for (;;) {
      const m = host.msgs.filter((x) => x.t === 'bossHeal').pop();
      if (m || Date.now() > end) return m;
      await sleep(120);
    }
  })();
  ok(!!healMsg && healMsg.hp === 88, '客机回血上报经服务器转发到房主', { healSent, healMsg: healMsg || null });

  // ---- ⑥ 客机 R 键复活要由房主裁决（本地不私自复活）----
  await sendState([{ i: aiId, h: 50, a: 1, r: 1, t: 0 }, { i: guestId, h: 0, a: 0, r: 1, t: 3 }]);
  await poll(`window.__game.bossMode.players.get(window.__game.myId)?.alive === false`);
  const rxBefore = host.countRx('bossRespawn');
  await ev(`(window.__game.bossMode.respawnLocal(), 1)`);
  const gotRespawn = await (async () => {
    const end = Date.now() + 4000;
    for (;;) {
      if (host.countRx('bossRespawn') > rxBefore) return true;
      if (Date.now() > end) return false;
      await sleep(120);
    }
  })();
  ok(gotRespawn, '客机按 R 只发复活请求，由房主结算');
  const meHp = await ev(`window.__game.bossMode.players.get(window.__game.myId).hp`);
  ok(meHp <= 0, `房主尚未批准时客机不会私自复活（当前 ${meHp}）`, meHp);

  console.log('  页面异常:', pageErrors.length ? JSON.stringify(pageErrors.slice(0, 3)) : '无');
  if (pageErrors.length) failures += 1;
} catch (e) {
  failures += 1;
  console.error('\n探针异常:', e?.stack || String(e));
} finally {
  try { ws?.close(); } catch { /* 关了 */ }
  try { host.ws?.close(); } catch { /* 关了 */ }
  try { child?.kill(); } catch { /* 关了 */ }
  try { server.kill(); } catch { /* 关了 */ }
  console.log(failures ? `\n===== 失败 ${failures} 项 =====\n` : '\n===== 全部通过 =====\n');
  process.exit(failures ? 1 : 0);
}
