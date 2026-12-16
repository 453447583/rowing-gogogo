// 大乱斗草丛隐身联机 E2E：两个真实无头浏览器（房主 + 客人），验证双向视野。
// 不新增任何服务器消息：两端用共享草丛区 + 已同步的 state 位置各自推导。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const HTTP_PORT = 3445, WS_PORT = 3446;
const BASE = `http://127.0.0.1:${HTTP_PORT}/?ws=${WS_PORT}&arenaCinema=0`;
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => { if (c) console.log('  ✓ ' + label); else fail(label + (extra ? ' ' + JSON.stringify(extra) : '')); };

const server = spawn(process.execPath, ['server/server.js'], {
  env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT),
    LEADERBOARD_FILE: path.resolve('.tmp_build/arena_brush_net.json') },
  stdio: 'ignore',
});

class Client {
  constructor(label, cdpPort) {
    this.label = label;
    this.profile = path.resolve(`D:/3dgame-tmp/browser/brush-net-${label}-${Date.now()}`);
    this.cdpPort = cdpPort;
    this.seq = 0; this.pending = new Map(); this.errors = [];
  }
  async open() {
    this.child = spawn(edge, ['--headless=new', '--no-sandbox', `--remote-debugging-port=${this.cdpPort}`,
      `--user-data-dir=${this.profile}`, '--window-size=1280,720', BASE], { stdio: 'ignore' });
    let tabs = null;
    for (let i = 0; i < 120 && !tabs; i++) {
      try { const r = await fetch(`http://127.0.0.1:${this.cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
      if (!tabs) await sleep(200);
    }
    this.ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id && this.pending.has(m.id)) {
        const q = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? q.rej(new Error(m.error.message)) : q.res(m.result);
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params?.exceptionDetails?.exception?.description || 'exception';
        if (!/texImage2D|getParameter|effekseer/.test(d)) this.errors.push(d);
      }
    });
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    await this.cdp('Runtime.enable'); await this.cdp('Page.enable');
  }
  cdp(method, params = {}) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error(this.label + ' cdp timeout ' + method)); }, 60000);
      this.pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  }
  async ev(expr) {
    const r = await this.cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    return r.result?.value;
  }
  async waitFor(expr, label, timeout = 90000) {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await this.ev(expr); if (last) return last; await sleep(250); }
    throw new Error(this.label + ' timeout [' + label + '] ' + JSON.stringify(last));
  }
  close() { try { this.ws?.close(); } catch {} try { this.child?.kill('SIGKILL'); } catch {} }
}

const host = new Client('host', 9521);
const guest = new Client('guest', 9522);
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${HTTP_PORT}/`)).ok) break; } catch {} await sleep(200); }
  await Promise.all([host.open(), guest.open()]);

  const hostToken = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '草丛房主');
  const guestToken = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '草丛客人');
  await host.ev(`(function(){localStorage.setItem('rr-name','草丛房主');localStorage.setItem('rr-account-token','${hostToken}');location.reload();return 1})()`);
  await guest.ev(`(function(){localStorage.setItem('rr-name','草丛客人');localStorage.setItem('rr-account-token','${guestToken}');location.reload();return 1})()`);
  await sleep(2800);
  await Promise.all([
    host.waitFor(`typeof document.querySelector('#btn-host')?.onclick === 'function'`, 'host menu'),
    guest.waitFor(`typeof document.querySelector('#btn-join')?.onclick === 'function'`, 'guest menu'),
  ]);

  await host.ev(`document.querySelector('#btn-host').click()`);
  await host.waitFor(`!document.querySelector('#lobby').classList.contains('hidden')`, 'host lobby');
  await guest.ev(`(function(){document.querySelector('#btn-join').click();document.querySelector('#input-host').value='127.0.0.1:${WS_PORT}';document.querySelector('#btn-join-go').click();return 1})()`);
  await guest.waitFor(`!document.querySelector('#lobby').classList.contains('hidden')`, 'guest lobby');

  await host.ev(`document.querySelector('#btn-lobby-boat').click()`);
  await host.waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="titan"]')`, 'host boats');
  await host.ev(`document.querySelector('#lobby-pick-body [data-boat="titan"]').click()`);
  await host.ev(`(document.querySelector('#btn-lobby-pick-close')||{}).click?.()`);
  await guest.ev(`document.querySelector('#btn-lobby-boat').click()`);
  await guest.waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="rower"]')`, 'guest boats');
  await guest.ev(`document.querySelector('#lobby-pick-body [data-boat="rower"]').click()`);
  await guest.ev(`(document.querySelector('#btn-lobby-pick-close')||{}).click?.()`);

  await host.ev(`document.querySelector('#btn-lobby-mode').click()`);
  await host.waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="arena"]')`, 'mode picker');
  await host.ev(`document.querySelector('#lobby-pick-body [data-mode="arena"]').click()`);
  await host.ev(`(document.querySelector('#btn-lobby-pick-close')||{}).click?.()`);
  await guest.ev(`document.querySelector('#btn-lobby-ready').click()`);
  await sleep(700);
  await host.ev(`document.querySelector('#btn-start-race').click()`);

  await Promise.all([
    host.waitFor(`!!window.__game && window.__game.mode==='arena' && !!window.__game.bossMode?.lane`, 'host arena'),
    guest.waitFor(`!!window.__game && window.__game.mode==='arena' && !!window.__game.bossMode?.lane`, 'guest arena'),
  ]);
  await Promise.all([
    host.waitFor(`window.__game.bossMode.phase==='fight'`, 'host fight'),
    guest.waitFor(`window.__game.bossMode.phase==='fight'`, 'guest fight'),
  ]);
  const hostId = await host.ev(`window.__game.myId`);
  const guestId = await guest.ev(`window.__game.myId`);
  ok(!!hostId && !!guestId && hostId !== guestId, '两端拿到不同玩家 id', { hostId, guestId });

  const placeGuest = (zone) => guest.ev(`(function(){const b=window.__game.bossMode,p=b.players.get(b.myId);p.invuln=999;const t=${zone?JSON.stringify(zone):'{x:0,z:0}'};p.footPos.set(t.x,0.55,t.z);if(p.boat){p.boat.pos.x=t.x;p.boat.pos.z=t.z;}return 1})()`);
  const guestZone = JSON.parse(await guest.ev(`(function(){const z=window.__game.bossMode.arena.brushZones.find(q=>q.team==='blue');return JSON.stringify({x:z.x,z:z.z})})()`));
  const readHostView = async () => JSON.parse(await host.ev(`(function(){const b=window.__game.bossMode,p=b.players.get('${guestId}');return JSON.stringify({inBrush:!!p?.inBrush,hidden:!!p?.hiddenFromMe,visible:p?.rig?.root?.visible,bar:!!b.hpBars.get('${guestId}')?.spr.visible,pos:p?[+p.footPos.x.toFixed(1),+p.footPos.z.toFixed(1)]:null})})()`));

  // ① 客人进草 → 房主端看不到客人（反复推位置，等快照稳定）
  let hostView;
  for (let i = 0; i < 50; i++) {
    await placeGuest(guestZone);
    await sleep(200);
    hostView = await readHostView();
    if (hostView.hidden && !hostView.visible) break;
  }
  console.log('① 房主看客人：', JSON.stringify(hostView));
  ok(hostView.inBrush && hostView.hidden && !hostView.visible && !hostView.bar, '客人进草 → 房主端完全不可见');

  // ② 客人出草 → 房主端恢复
  let hostBack;
  for (let i = 0; i < 50; i++) {
    await placeGuest(null);
    await sleep(200);
    hostBack = await readHostView();
    if (!hostBack.hidden && hostBack.visible) break;
  }
  const guestOwn = await guest.ev(`(function(){const p=window.__game.bossMode.players.get(window.__game.myId);return [+p.footPos.x.toFixed(1),+p.footPos.z.toFixed(1)]})()`);
  console.log('   客人自身位置：', JSON.stringify(guestOwn));
  console.log('② 客人出草：', JSON.stringify(hostBack));
  ok(!hostBack.hidden && hostBack.visible && hostBack.bar, '客人出草 → 房主端恢复可见');

  // ③ 房主进草 → 客人端同样看不到房主（反向验证状态快照）
  const hostZone = JSON.parse(await host.ev(`(function(){const z=window.__game.bossMode.arena.brushZones.find(q=>q.team==='red');return JSON.stringify({x:z.x,z:z.z})})()`));
  let guestView;
  for (let i = 0; i < 50; i++) {
    await host.ev(`(function(){const p=window.__game.bossMode.players.get(window.__game.myId);p.invuln=999;p.footPos.set(${hostZone.x},0.55,${hostZone.z});if(p.boat){p.boat.pos.x=${hostZone.x};p.boat.pos.z=${hostZone.z};}return 1})()`);
    await sleep(200);
    guestView = JSON.parse(await guest.ev(`(function(){const b=window.__game.bossMode,p=b.players.get('${hostId}');return JSON.stringify({inBrush:!!p?.inBrush,hidden:!!p?.hiddenFromMe,visible:p?.rig?.root?.visible,bar:!!b.hpBars.get('${hostId}')?.spr.visible})})()`));
    if (guestView.hidden && !guestView.visible) break;
  }
  console.log('③ 客人看房主：', JSON.stringify(guestView));
  ok(guestView.inBrush && guestView.hidden && !guestView.visible && !guestView.bar, '房主进草 → 客人端完全不可见');

  if (host.errors.length || guest.errors.length) {
    fail('页面异常：' + [...host.errors, ...guest.errors].slice(0, 4).join(' | '));
  }
  console.log('\n大乱斗草丛联机 E2E：PASS（无新增服务器消息）');
} catch (e) {
  console.log('!! 失败：', e.message);
  throw e;
} finally {
  host.close(); guest.close(); server.kill('SIGKILL');
}
