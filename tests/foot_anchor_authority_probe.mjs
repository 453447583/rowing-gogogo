// 下车锚点权威验收：客机艇毁自然下车时，房主端角色起点必须等于客机上铺的位置，
// 而不是房主本地看到的客机船位（旧 bug：各端用各自船位算锚点 → 位置不同步）。
//   node tests/foot_anchor_authority_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const HTTP_PORT = 3611, WS_PORT = 3612;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { failures += 1; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

class Client {
  constructor(label, cdpPort, profile, url) { Object.assign(this, { label, cdpPort, profile, url, seq: 0, pending: new Map() }); }
  async launch() {
    this.child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11', `--remote-debugging-port=${this.cdpPort}`,
      `--user-data-dir=${this.profile}`, '--window-size=1280,760', this.url], { stdio: 'ignore' });
    let tabs = null;
    for (let i = 0; i < 150 && !tabs; i++) {
      try { const r = await fetch(`http://127.0.0.1:${this.cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch { /* */ }
      if (!tabs) await sleep(200);
    }
    if (!tabs) throw new Error(this.label + ' CDP 未启动');
    this.ws = new WebSocket((tabs.find((x) => x.type === 'page') || tabs[0]).webSocketDebuggerUrl, { perMessageDeflate: false });
    await new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); });
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    });
    await this.cdp('Page.enable'); await this.cdp('Runtime.enable');
  }
  cdp(method, params = {}) {
    const id = ++this.seq; this.ws.send(JSON.stringify({ id, method, params }));
    return Promise.race([
      new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej })),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`${this.label} cdp timeout ${method}`)), 120000)),
    ]);
  }
  async ev(expr) { const r = await this.cdp('Runtime.evaluate', { expression: expr, returnByValue: true }); if (r.exceptionDetails) console.error(`[${this.label} eval异常]`, r.exceptionDetails.exception?.description?.split('\n')[0]); return r.result?.value; }
  async j(expr) { const v = await this.ev(expr); return typeof v === 'string' ? JSON.parse(v) : v; }
  async waitFor(expr, label, tries = 200) {
    let last; for (let i = 0; i < tries; i++) { try { last = await this.ev(expr); } catch (e) { last = e.message; } if (last === true) return true; await sleep(200); }
    throw new Error(`${this.label} timeout: ${label} (last=${JSON.stringify(last)})`);
  }
  close() { try { this.ws?.close(); } catch { /* */ } try { this.child?.kill(); } catch { /* */ } }
}

const server = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(), env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT),
    LEADERBOARD_FILE: path.resolve('.tmp_build/foot_anchor_lb.json') }, stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', () => {});
process.on('exit', () => { try { server.kill(); } catch { /* */ } });

const BASE = (host) => `http://${host}:${HTTP_PORT}/?ws=${WS_PORT}&towerCinema=0&raceIntro=0`;
const host = new Client('房主', 9970 + (stamp % 25), path.resolve(`D:/3dgame-tmp/browser/anchor-host-${stamp}`), BASE('localhost'));
const guest = new Client('客机', 9995 + (stamp % 25), path.resolve(`D:/3dgame-tmp/browser/anchor-guest-${stamp}`), BASE('127.0.0.1'));

try {
  console.log('\n===== 下车锚点权威探针 =====');
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`http://127.0.0.1:${HTTP_PORT}/`)).ok) break; } catch { /* */ } await sleep(200); }
  await Promise.all([host.launch(), guest.launch()]);
  const tag = String(stamp).slice(-4);
  const nameH = `锚房${tag}`, nameG = `锚客${tag}`;
  const tH = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, nameH);
  const tG = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, nameG);
  if (!tH || !tG) throw new Error('测试账号失败');
  for (const [c, token, name] of [[host, tH, nameH], [guest, tG, nameG]]) {
    await c.ev(`localStorage.setItem('rr-name',${JSON.stringify(name)});localStorage.setItem('rr-account-token',${JSON.stringify(token)});localStorage.setItem('rr-character-id','girl01');1`);
    await c.ev(`location.reload();1`); await sleep(2400);
    await c.waitFor(`!!document.querySelector('#btn-host')`, '主菜单');
  }
  console.log('  入口诊断', JSON.stringify({
    host: await host.j(`({host:!!document.querySelector('#btn-host'),join:!!document.querySelector('#btn-join'),solo:!!document.querySelector('#btn-solo'),screen:document.querySelector('#main-menu')?.className||document.querySelector('#menu')?.className||''})`),
    guest: await guest.j(`({host:!!document.querySelector('#btn-host'),join:!!document.querySelector('#btn-join'),solo:!!document.querySelector('#btn-solo'),screen:document.querySelector('#main-menu')?.className||document.querySelector('#menu')?.className||''})`),
  }));
  let entered = false;
  for (let attempt = 0; attempt < 3 && !entered; attempt++) {
    try {
      await host.ev(`document.querySelector('#btn-host')?.click();1`);
      await guest.ev(`document.querySelector('#btn-join')?.click();1`);
      await guest.waitFor(`!document.querySelector('#dlg-join')?.classList.contains('hidden')`, '加入框', 30);
      entered = true;
    } catch {
      for (const c of [host, guest]) await c.ev(`location.reload();1`);
      await sleep(2200);
      for (const c of [host, guest]) await c.waitFor(`!!document.querySelector('#btn-host')`, '重载主菜单', 60);
    }
  }
  if (!entered) throw new Error('无法打开加入框');
  await guest.ev(`(()=>{document.querySelector('#input-host').value='127.0.0.1';document.querySelector('#btn-join-go').click();return 1;})()`);
  await host.waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, '房主大厅');
  await guest.waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, '客机大厅');
  // BOSS 模式
  await host.ev(`document.querySelector('#btn-lobby-mode').click();1`);
  const modeSel = '#lobby-pick-body .lp-boss-card[data-mode="boss"]:not([data-variant])';
  await host.waitFor(`!!document.querySelector('${modeSel}')`, '模式抽屉');
  await host.ev(`document.querySelector('${modeSel}').click();1`);
  await host.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  for (const [c, boat] of [[host, 'titan'], [guest, 'rower']]) {
    await c.ev(`document.querySelector('#btn-lobby-boat')?.click();1`);
    await sleep(300);
    await c.ev(`document.querySelector('#lobby-pick-body [data-boat="${boat}"]')?.click();1`);
    await sleep(200);
    await c.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
    await sleep(200);
  }
  await guest.ev(`document.querySelector('#btn-lobby-ready').click();1`);
  await sleep(500);
  await host.ev(`document.querySelector('#btn-start-race').click();1`);
  await host.waitFor(`!!window.__game?.bossMode`, '房主进 BOSS', 220);
  await guest.waitFor(`!!window.__game?.bossMode`, '客机进 BOSS', 220);
  await sleep(2000);

  const hostId = await host.ev(`window.__game.myId`);
  const guestId = await guest.ev(`window.__game.myId`);
  console.log('  hostId =', hostId, ' guestId =', guestId);

  // 记录房主端看到的客机船位 + 客机本地船位（应几乎一致，但用不同来源）
  const before = {
    hostViewGuestBoat: await host.j(`(()=>{const b=window.__game.boats.get('${guestId}');return b?{x:+b.pos.x.toFixed(2),z:+b.pos.z.toFixed(2),h:+(b.heading||0).toFixed(3)}:null})()`),
    guestLocalBoat: await guest.j(`(()=>{const b=window.__game.localBoat;return {x:+b.pos.x.toFixed(2),z:+b.pos.z.toFixed(2),h:+(b.heading||0).toFixed(3)}})()`),
  };
  console.log('  下车前船位', JSON.stringify(before));

  // 让客机进入下车态，并把脚位刻意设到远离本地船位的地方。
  // 这样房主端首次收到 bossFootState 时：
  //   修复后 → 房主端脚位 ≈ 这个刻意位置（权威上报）
  //   修复前 → 房主端脚位 ≈ 房主所见船位 + 右前偏移 3.4m（本地船位锚点）
  const trigger = await guest.ev(`(()=>{const g=window.__game,bm=g.bossMode,p=bm.players.get(g.myId);
    bm.phase='fight';
    p.onFoot=true; p.footY=0; p.footVy=0; p.footHeading=0.7;
    p.footPos={x:p.boat.pos.x+30, y:0, z:p.boat.pos.z+18};
    return { onFoot: !!p.onFoot, foot:{x:+p.footPos.x.toFixed(2),z:+p.footPos.z.toFixed(2)},
      boat:{x:+p.boat.pos.x.toFixed(2),z:+p.boat.pos.z.toFixed(2)} }; })()`);
  console.log('  客机下车注入', JSON.stringify(trigger));
  await sleep(900); // 等待 10Hz 上报到房主

  const guestFoot = await guest.j(`(()=>{const bm=window.__game.bossMode,p=bm.players.get(window.__game.myId);
    return p?.footPos?{x:+p.footPos.x.toFixed(2),z:+p.footPos.z.toFixed(2),h:+p.footHeading.toFixed(3)}:null})()`);
  const hostViewGuest = await host.j(`(()=>{const bm=window.__game.bossMode,p=bm.players.get('${guestId}');
    return {onFoot:!!p?.onFoot, pos:p?.footPos?{x:+p.footPos.x.toFixed(2),z:+p.footPos.z.toFixed(2)}:null,
      target:p?.footNetTarget?{x:+p.footNetTarget.x.toFixed(2),z:+p.footNetTarget.z.toFixed(2),h:+p.footNetTarget.h.toFixed(3)}:null}})()`);
  console.log('  客机本地脚位', JSON.stringify(guestFoot));
  console.log('  房主端看到客机', JSON.stringify(hostViewGuest));
  ok(hostViewGuest.onFoot === true, '房主端看到客机已下车');
  ok(!!hostViewGuest.pos || !!hostViewGuest.target, '房主端有客机脚位数据', hostViewGuest);
  const hv = hostViewGuest.pos || hostViewGuest.target;
  if (hv && guestFoot) {
    // 修复后：房主端锚点用客机上报的位置，应与客机本地脚位吻合（<1.5m）
    const d = Math.hypot(hv.x - guestFoot.x, hv.z - guestFoot.z);
    ok(d < 1.5, '房主端客机起点与客机本地起点一致（权威锚点）', { guestFoot, hostView: hv, d });
    // 旧 bug：房主用本地船位算锚点 = 船位 + 右前偏移(3.4,1.2)，与本端脚位差约 3.6m
    const boat = before.hostViewGuestBoat;
    if (boat) {
      const rx = Math.cos(boat.h), rz = -Math.sin(boat.h), fx = Math.sin(boat.h), fz = Math.cos(boat.h);
      const oldAnchor = { x: boat.x + rx * 3.4 + fx * 1.2, z: boat.z + rz * 3.4 + fz * 1.2 };
      const dOld = Math.hypot(oldAnchor.x - guestFoot.x, oldAnchor.z - guestFoot.z);
      console.log('  旧口径锚点（船位+偏移）', JSON.stringify({ oldAnchor, dOld }));
      ok(d < dOld, '新锚点比旧船位锚点更贴近真实起点', { d, dOld });
    }
  }

  console.log(`\n结果：${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
} catch (e) {
  console.error('ERR', e.stack || e.message);
  failures++;
} finally { host.close(); guest.close(); }
process.exit(failures ? 1 : 0);
