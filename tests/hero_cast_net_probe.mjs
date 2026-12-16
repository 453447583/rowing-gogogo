// 双联机验收 heroCast：裸 WS 房主广播「下车施法」，真浏览器客机必须看到骨骼动作。
//   node tests/hero_cast_net_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const ROOT = process.cwd();
const HTTP_PORT = 3575, WS_PORT = 3576;
const cdpPort = 9740 + Math.floor(Math.random() * 20);
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve(`D:/3dgame-tmp/browser/hero-cast-net-${Date.now()}`);
const BASE = `http://127.0.0.1:${HTTP_PORT}/?ws=${WS_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};
// REUSE_SERVER=1 时复用外部已启动的同端口服务，便于排查启动时序问题。
const server = process.env.REUSE_SERVER === '1' ? null : spawn(process.execPath, ['server/server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT),
    LEADERBOARD_FILE: path.resolve(ROOT, '.tmp_build/hero_cast_net.json') },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server?.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) console.error('[server]', s); });

class Host {
  constructor() { this.msgs = []; }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${WS_PORT}`);
      const timer = setTimeout(() => reject(new Error('房主连接超时')), 6000);
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', name: '房主', session: 'hero-cast-host' })));
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.t === 'pong') return;
        this.msgs.push(m);
        if (m.t === 'welcome') { this.id = m.id; clearTimeout(timer); resolve(m); }
      });
    });
  }
  send(m) { try { this.ws.send(JSON.stringify(m)); } catch {} }
  async waitWhere(type, pred = () => true, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const m = [...this.msgs].reverse().find((x) => x.t === type && pred(x));
      if (m) return m;
      await sleep(80);
    }
    return null;
  }
}

let child, ws;
try {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch {}
    await sleep(150);
  }
  const host = new Host();
  await host.connect();
  host.send({ t: 'pick', boatId: 'titan' });
  host.send({ t: 'mode', modeId: 'boss' });
  await host.waitWhere('roster', (r) => r.mode === 'boss');

  child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--window-size=960,560', BASE], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await sleep(200);
  }
  if (!tabs) throw new Error('CDP 未就绪');
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const pageErrors = [];
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params?.exceptionDetails?.exception?.description || '';
      if (!/texImage2D|Overload resolution failed|null function or function signature mismatch|Cannot read properties of null \(reading 'getParameter'\)/.test(d)) pageErrors.push(d.split('\n')[0]);
    }
  });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => pending.set(id, { res, rej }));
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(()=>{try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    return r.result?.value;
  };
  const nap = (ms) => cdp('Runtime.evaluate', { expression: `new Promise(r=>setTimeout(r,${ms}))`, awaitPromise: true });
  const waitFor = async (expr, label, ms = 30000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) {
      last = await ev(expr); if (last === true || last === 'true') return true;
      await nap(250);
    }
    throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
  };

  // 用户名必须 3~16 位（中文/字母/数字/下划线），且每次换名避免跨存储残留导致 login 密码不符。
  const guestName = 'hc' + String(Date.now()).slice(-6);   // 8 位，合法
  const token = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, guestName);
  ok(!!token, '客机拿到真实账号 token', token ? 'ok' : 'empty');
  await ev(`(function(){localStorage.setItem('rr-name','客机');localStorage.setItem('rr-account-token','${token}');return 1})()`);
  await ev('location.reload(); 1');
  await sleep(3000);
  await waitFor(`typeof document.querySelector('#btn-join')?.onclick === 'function'`, '主菜单');
  await ev(`(function(){window.__sent=[];const orig=WebSocket.prototype.send;
    WebSocket.prototype.send=function(d){try{window.__sent.push(JSON.parse(d))}catch(_){}return orig.call(this,d)};return 1})()`);
  await ev(`document.querySelector('#btn-join').click()`);
  await waitFor(`!document.querySelector('#dlg-join').classList.contains('hidden')`, '加入框');
  await ev(`(function(){document.querySelector('#input-host').value='127.0.0.1';document.querySelector('#btn-join-go').click();return 1})()`);
  try {
    await waitFor(`!document.querySelector('#lobby').classList.contains('hidden')`, '客机大厅');
  } catch (e) {
    console.error('  diag', await ev(`({url:location.href,hasLobby:!!document.querySelector('#lobby'),
      hidden:document.querySelector('#lobby')?.classList.contains('hidden'),
      hasJoin:!!document.querySelector('#dlg-join'),
      joinHidden:document.querySelector('#dlg-join')?.classList.contains('hidden'),
      toast:document.querySelector('#toast')?.textContent,
      login:!!document.querySelector('#dlg-login'),sent:window.__sent,
      ws:!!window.__game?.net?.connected,hostInput:document.querySelector('#input-host')?.value})`));
    throw e;
  }
  await ev(`document.querySelector('#btn-lobby-boat').click()`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="cow"]')`, '选艇抽屉');
  await ev(`document.querySelector('#lobby-pick-body [data-boat="cow"]').click()`);
  await ev(`(function(){const c=document.querySelector('#btn-lobby-pick-close');if(c)c.click();return 1})()`);
  await ev(`document.querySelector('#btn-lobby-ready').click()`);
  await host.waitWhere('roster', (r) => r.players.some((p) => p.name === '客机' && p.ready), 15000);

  host.send({ t: 'start' });
  await waitFor('!!window.__game?.bossMode', '客机 BossMode', 30000);
  const base = await ev(`(()=>{const g=window.__game,b=g.bossMode;return {
    isHost:g.isHost,players:b.players.size,hostId:'${host.id}',
    hasHostRig:b.charRigs.has('${host.id}'),hostOnFoot:b.players.get('${host.id}')?.onFoot}})()`);
  ok(base.isHost === false && base.players === 2 && base.hasHostRig,
    '客机场景含房主角色 rig', base);

  // 客机侧把房主标成下车态（裸 WS 房主不会真的艇毁），然后收真实的 heroCast 转发。
  // 客机侧房主 rig 是异步加载的，必须等 loaded 才有动作表可播。
  try {
    await waitFor(`window.__game.bossMode.charRigs.get('${host.id}')?.loaded === true`, '房主 rig 加载', 40000);
  } catch (e) {
    console.error('  rig diag', await ev(`(()=>{const b=window.__game.bossMode,r=b.charRigs.get('${host.id}');
      return {id:r?.def?.id,url:r?.def?.url,locked:!!r?.def?.locked,failed:r?.failed,
        hasPromise:!!r?._loadPromise,actions:r?.actions?.size,
        entries:[...b.players.entries()].map(([k,p])=>[k,p.characterId,p.name])}})()`));
    throw e;
  }
  // 不碰 ws.onmessage —— NetClient 用 addEventListener 分发，覆盖 onmessage 会吞掉消息。
  await ev(`(()=>{const b=window.__game.bossMode,m=b.players.get('${host.id}');
    if(m){m.onFoot=true;m.footPos={x:0,y:0.28,z:0};m.footY=0.28;m.footHeading=0;}
    window.__rx={};const prev=b.handleNet.bind(b);
    b.handleNet=(msg)=>{window.__rx[msg.t]=(window.__rx[msg.t]||0)+1;return prev(msg)};
    return {rigLoaded:b.charRigs.get('${host.id}')?.loaded}})()`);

  host.send({ t: 'heroCast', by: host.id, id: 'moonSlash', clip: 'slashDouble', style: 'melee', kind: 'sword',
    fx: 'fxSword1', hitFx: 'fxIceShards', multi: 2, color: 0xffcf6b,
    bx: 0, bz: 0, dx: 0, dz: 1, dist: 10 });
  await nap(900);
  const got = await ev(`(()=>{const g=window.__game,b=g.bossMode,r=b.charRigs.get('${host.id}'),p=b.players.get('${host.id}');
    return {rx:window.__rx?.heroCast||0,rigLoaded:r?.loaded,key:r?.currentKey,once:!!r?.onceAction,
      cast:!!p?.remoteCast,beats:p?.remoteCast?.beats?.length,onFoot:p?.onFoot}})()`);
  ok(got.rx >= 1, '服务端确实转发了 heroCast（白名单 + 客户端订阅都通）', got);
  ok(got.once === true && got.cast === true && got.key !== 'standStill',
    '客机看到房主的骨骼动作与特效事件账', got);
  ok(pageErrors.length === 0, '客机无 JS 异常', pageErrors.slice(0, 2));
} catch (err) {
  failures++;
  console.error('  FAIL ' + (err.stack || err.message));
} finally {
  if (ws) ws.close();
  if (child) child.kill();
  server?.kill();
}
console.log(failures ? `\nFAILED (${failures})` : '\nALL PASS');
process.exit(failures ? 1 : 0);
