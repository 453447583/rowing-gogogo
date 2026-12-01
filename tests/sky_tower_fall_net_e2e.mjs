// 天梯落水演出 · 真双客户端端到端验收
//   MODE=lan   node tests/sky_tower_fall_net_e2e.mjs
//   MODE=online node tests/sky_tower_fall_net_e2e.mjs
//
// 覆盖：客机出界 → 两端同一 payload 逐相位位姿一致 → 房主 End 落到同一点；
//       房主自己出界 → 客机看到同样动画；无重复触发、无穿模残留、无异常。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const MODE = (process.env.MODE || 'lan').toLowerCase() === 'online' ? 'online' : 'lan';
const TEAM = process.env.TEAM === '1';
const HTTP_PORT = MODE === 'online' ? 3623 : 3621;
const WS_PORT = MODE === 'online' ? 3624 : 3622;
const FAKE_HOST = 'tower-fall.onrender.com';
const BASE = MODE === 'online'
  ? `http://${FAKE_HOST}:${HTTP_PORT}/?towerCinema=0`
  : `http://127.0.0.1:${HTTP_PORT}/?ws=${WS_PORT}&towerCinema=0`;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { failures += 1; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

class Client {
  constructor(label, cdpPort, profile, url) {
    Object.assign(this, { label, cdpPort, profile, url, seq: 0, pending: new Map(), errors: [] });
    this.child = null; this.ws = null;
  }
  async launch() {
    const args = [
      '--headless=new', '--no-sandbox', `--remote-debugging-port=${this.cdpPort}`,
      `--user-data-dir=${this.profile}`, '--window-size=1280,760',
    ];
    if (MODE === 'online') args.push(`--host-resolver-rules=MAP ${FAKE_HOST} 127.0.0.1`);
    args.push(this.url);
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
        if (!/texImage2D|Overload resolution failed|null function or function signature mismatch/.test(d)) {
          this.errors.push(d.split('\n').slice(0, 4).join(' | '));
        }
      }
    });
    await this.cdp('Page.enable'); await this.cdp('Runtime.enable');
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
  async j(expr) { const v = await this.ev(expr); return typeof v === 'string' ? JSON.parse(v) : v; }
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
  env: {
    ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT),
    LEADERBOARD_FILE: path.resolve(`.tmp_build/tower_fall_${MODE}_${stamp}.json`),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) console.error('[server]', s); });

const host = new Client('房主', 9910 + (stamp % 30), `D:/3dgame-tmp/browser/tf-host-${stamp}`, BASE);
const guest = new Client('客机', 9950 + (stamp % 30), `D:/3dgame-tmp/browser/tf-guest-${stamp}`, BASE);

const scoreOf = (c, id) => c.j(`(()=>{const p=window.__game.bossMode.players.get(${JSON.stringify(id)});
  return JSON.stringify({s:p?.score,team:p?.team||'',falls:p?.falls||0,lp:Object.fromEntries(p?.layerPts||[])});})()`);
const teamTotals = (c) => c.j(`(()=>{const out={};for(const p of window.__game.bossMode.players.values()){
  const t=p.team||'none';out[t]=(out[t]||0)+(p.score||0);}return JSON.stringify(out);})()`);

const snapshot = (c, id) => c.j(`(()=>{const b=window.__game?.bossMode;if(!b)return '{}';
  const boat=b.boats.get(${JSON.stringify(id)});const st=b.fall.states.get(${JSON.stringify(id)});
  return JSON.stringify({fall:!!boat?.towerFall, state:st?+st.t.toFixed(3):null,
    f:st?.f||null, x:+boat?.pos.x.toFixed(3), y:+boat?.pos.y.toFixed(3), z:+boat?.pos.z.toFixed(3),
    layer:b.players.get(${JSON.stringify(id)})?.layer, invuln:+(b.players.get(${JSON.stringify(id)})?.invuln||0).toFixed(2),
    states:b.fall.states.size});})()`);

try {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch { /* 等 */ }
    await sleep(200);
  }
  await Promise.all([host.launch(), guest.launch()]);
  console.log(`\n=== ${MODE} 入口 · 天梯落水真双开 ===`);

  const tokenHost = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '落水房主');
  const tokenGuest = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '落水客机');
  ok(!!tokenHost && !!tokenGuest, '两端拿到真实账号 token');
  for (const c of [host, guest]) {
    await c.waitFor(`location.href.includes('${HTTP_PORT}')`, '页面加载完成', 100);
  }
  for (const [c, token, name] of [[host, tokenHost, '落水房主'], [guest, tokenGuest, '落水客机']]) {
    await c.ev(`localStorage.setItem('rr-name',${JSON.stringify(name)});localStorage.setItem('rr-account-token',${JSON.stringify(token)});1`);
    await c.ev(`location.reload();1`);
    await sleep(2400);
    // 必须等 onclick 挂上：无头双开偶发只渲染了按钮、主菜单脚本还没跑完
    const ready = `typeof document.querySelector('#btn-host')?.onclick === 'function'
      || typeof document.querySelector('#btn-join')?.onclick === 'function'
      || typeof document.querySelector('#btn-entry-online')?.onclick === 'function'`;
    let okReady = false;
    for (let attempt = 0; attempt < 3 && !okReady; attempt++) {
      try { await c.waitFor(ready, '主菜单', 50); okReady = true; }
      catch { await c.ev(`location.reload();1`); await sleep(1800); }
    }
    if (!okReady) throw new Error(c.label + ' 初始化失败');
  }

  const inLobby = `!document.querySelector('#lobby')?.classList.contains('hidden')`;
  if (MODE === 'lan') {
    await host.waitFor(`typeof document.querySelector('#btn-host')?.onclick === 'function'`, '建房按钮就绪');
    await guest.waitFor(`typeof document.querySelector('#btn-join')?.onclick === 'function'`, '加入按钮就绪');
    await host.ev(`document.querySelector('#btn-host').click();1`);
    await guest.ev(`document.querySelector('#btn-join').click();1`);
    await guest.waitFor(`!document.querySelector('#dlg-join')?.classList.contains('hidden')`, '加入对话框');
    await guest.ev(`(()=>{document.querySelector('#input-host').value='127.0.0.1';document.querySelector('#btn-join-go').click();return 1;})()`);
  } else {
    await host.waitFor(`typeof document.querySelector('#btn-entry-online')?.onclick === 'function'`, '线上入口就绪');
    await guest.waitFor(`typeof document.querySelector('#btn-entry-online')?.onclick === 'function'`, '线上入口就绪');
    await host.ev(`document.querySelector('#btn-entry-online').click();1`);
    await host.waitFor(inLobby, '房主线上进大厅', 100);
    await guest.ev(`document.querySelector('#btn-entry-online').click();1`);
    await guest.waitFor(inLobby, '客机线上进大厅', 100);
  }
  await host.waitFor(inLobby, '房主进大厅'); await guest.waitFor(inLobby, '客机进大厅');

  await host.ev(`document.querySelector('#btn-lobby-mode').click();1`);
  await host.waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, '模式抽屉');
  await host.ev(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click();1`);
  if (TEAM) {
    const fmt = await host.ev(`(()=>{const b=document.querySelector('#lobby-pick-body [data-format="team"]');
      if(!b||b.disabled)return 'blocked';b.click();return 'ok';})()`);
    ok(fmt === 'ok', '切换到组队赛制', fmt);
  }
  await host.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await sleep(700);
  for (const [c, boat] of [[host, 'titan'], [guest, 'rower']]) {
    await c.ev(`document.querySelector('#btn-lobby-boat').click();1`);
    await c.waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="${boat}"]')`, '选艇抽屉');
    await c.ev(`document.querySelector('#lobby-pick-body [data-boat="${boat}"]').click();1`);
    await c.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  }
  await guest.ev(`document.querySelector('#btn-lobby-ready').click();1`);
  await sleep(700);
  const started = await host.ev(`(()=>{const b=document.querySelector('#btn-start-race');if(!b||b.disabled)return 'blocked';b.click();return 'ok';})()`);
  ok(started === 'ok', '天梯开局', started);
  await host.waitFor(`!!window.__game?.bossMode`, '房主天梯控制器');
  await guest.waitFor(`!!window.__game?.bossMode`, '客机天梯控制器');
  const hostId = await host.ev(`window.__game.myId`);
  const guestId = await guest.ev(`window.__game.myId`);

  await host.ev(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0.05;b.phase='countdown';
    document.getElementById('tower-intro')?.remove();document.body.classList.remove('intro-on');return 1;})()`);
  await host.waitFor(`window.__game.bossMode.layerPhase==='round'`, '房主第 1 层开赛');
  await guest.waitFor(`window.__game.bossMode.layerPhase==='round'`, '客机第 1 层开赛');
  // 保持比赛态，避免探针期间 60s 自然切层
  for (const c of [host, guest]) {
    await c.ev(`(()=>{window.__fallHold=setInterval(()=>{const g=window.__game,b=g?.bossMode;
      if(b&&b.phase==='fight'){b.layerTimeLeft=Math.max(b.layerTimeLeft,40);b.timeLeft=Math.max(b.timeLeft,600);}
      return 1;},500);return 1;})()`);
    await c.ev(`(()=>{const g=window.__game,b=g.bossMode;window.__fallProbe={in:[],out:[],samples:{}};
      const send=g.net.send.bind(g.net);g.net.send=(m)=>{if(String(m.t).startsWith('towerFall'))window.__fallProbe.out.push({...m,at:performance.now()});return send(m);};
      const hn=b.handleNet.bind(b);b.handleNet=(e)=>{if(e&&String(e.t).startsWith('towerFall'))window.__fallProbe.in.push({...e,at:performance.now()});return hn(e);};
      window.__fallProbe.endInv={};
      const ae=b.fall.applyEnd.bind(b.fall);b.fall.applyEnd=(e)=>{const r=ae(e);
        const p=b.players.get(e?.id);if(p)window.__fallProbe.endInv[e.id]=+p.invuln.toFixed(2);return r;};
      const tick=()=>{for(const [id,st] of b.fall.states){const bt=b.boats.get(id);if(!bt)continue;
        const a=(window.__fallProbe.samples[id] ||= []);if(a.length<600)a.push([+st.t.toFixed(3),+bt.pos.x.toFixed(3),+bt.pos.y.toFixed(3),+bt.pos.z.toFixed(3)]);}
        requestAnimationFrame(tick);};requestAnimationFrame(tick);return 1;})()`);
  }

  // 给每人一个整齐的起始分，方便验证"入水 -10"的绝对值同步
  for (const c of [host, guest]) {
    await c.ev(`(()=>{for(const p of window.__game.bossMode.players.values()){
      p.score=50;p.layerPts=new Map();}return 1;})()`);
  }
  const teamBefore = await teamTotals(host);

  console.log('\n[1] 客机出界 → 两端都进入落水演出');
  await guest.ev(`(()=>{const g=window.__game,b=g.localBoat;b.pos.set(86,0.4,0);b.vel.set(14,0);b.speed=14;return 1;})()`);
  await host.waitFor(`!!window.__game.bossMode.fall.states.has(${JSON.stringify(guestId)})`, '房主看到客机落水');
  await guest.waitFor(`!!window.__game.bossMode.fall.states.has(${JSON.stringify(guestId)})`, '客机本地落水');
  const early = await Promise.all([host.j(`JSON.stringify(window.__fallProbe.out)`), guest.j(`JSON.stringify(window.__fallProbe.in)`)]);
  ok(early[0].some((m) => m.t === 'towerFallStart'), '房主广播 towerFallStart');
  ok(early[1].some((m) => m.t === 'towerFallStart'), '客机收到 towerFallStart');

  await sleep(3200);
  const msgs = await Promise.all([host.j(`JSON.stringify(window.__fallProbe.out)`), guest.j(`JSON.stringify(window.__fallProbe.in)`)]);
  ok(msgs[0].some((m) => m.t === 'towerFallEnd'), '房主广播 towerFallEnd');
  ok(msgs[1].some((m) => m.t === 'towerFallEnd'), '客机收到 towerFallEnd');
  const hs = await snapshot(host, guestId);
  const gs = await snapshot(guest, guestId);
  ok(!hs.fall && !gs.fall, '两端都已结束落水', { host: hs, guest: gs });
  const dist = Math.hypot(hs.x - gs.x, hs.z - gs.z);
  ok(dist < 0.35, '两端回到同一个安全点', { dist, host: hs, guest: gs });
  ok(Math.abs(hs.y - gs.y) < 0.05, '两端回场高度一致', { h: hs.y, g: gs.y });
  // End 到达时刻两端相差一个 RTT，直接比"当前剩余秒数"会被网络抖动误判。
  // applyEnd 那一刻统一重置成 F.INVULN(1.5s) 已由单测 [4] 断言；这里只要求差值在抖动范围。
  ok(Math.abs(hs.invuln - gs.invuln) < 0.6, '当前剩余无敌差在 RTT 抖动范围内',
    { h: hs.invuln, g: gs.invuln });

  const scoreH = await scoreOf(host, guestId);
  const scoreG = await scoreOf(guest, guestId);
  ok(scoreH.s === 40 && scoreG.s === 40, '入水扣分两端一致（房主权威 -10）', { host: scoreH.s, guest: scoreG.s });
  ok(scoreH.lp['0'] === -10, '本层得分明细记到 -10', scoreH.lp);
  if (TEAM) {
    const teamAfter = await teamTotals(host);
    ok(teamAfter[scoreH.team] === teamBefore[scoreH.team] - 10,
      '组队：队伍总分正好 -10', { before: teamBefore, after: teamAfter, team: scoreH.team });
  }

  // 同一相位（state.t）下逐点比对，容差覆盖无头双开的采样时机差
  const samples = await Promise.all([
    host.j(`JSON.stringify(window.__fallProbe.samples[${JSON.stringify(guestId)}]||[])`),
    guest.j(`JSON.stringify(window.__fallProbe.samples[${JSON.stringify(guestId)}]||[])`),
  ]);
  // 两端采样时刻不会完全对齐：按 t 线性插值再比，避免把"半帧时间差"误判成动画分叉
  function poseAt(list, t) {
    if (!list?.length) return null;
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i], b = list[i + 1];
      if (a[0] <= t && t <= b[0]) {
        const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
        return [t, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
      }
    }
    return Math.abs(list[0][0] - t) < Math.abs(list[list.length - 1][0] - t) ? list[0] : list[list.length - 1];
  }
  let maxDiff = 0; let compared = 0; let worst = null;
  for (const s of samples[1]) {
    if (s[0] > 0.5 && s[0] < 1.2) {
      const h = poseAt(samples[0], s[0]);
      if (!h || Math.abs(h[0] - s[0]) > 0.08) continue;
      compared++;
      const d = Math.hypot(h[1] - s[1], h[2] - s[2], h[3] - s[3]);
      if (d > maxDiff) { maxDiff = d; worst = [s, h]; }
    }
  }
  if (worst) console.error('  [diag] worst', JSON.stringify(worst));
  ok(compared >= 3, '采到足够多的同相位样本', { compared });
  if (maxDiff >= 0.9) {
    console.error('  [diag] host samples', samples[0].slice(0, 6), '...', samples[0].slice(-4));
    console.error('  [diag] guest samples', samples[1].slice(0, 6), '...', samples[1].slice(-4));
    for (const s of samples[1].filter((x) => x[0] > 0.5 && x[0] < 1.2).slice(0, 5)) {
      console.error('  [diag] pair', s, poseAt(samples[0], s[0]));
    }
  }
  ok(maxDiff < 0.9, '同相位下两端船位差 < 0.9m', { maxDiff });

  console.log('\n[2] 房主自己出界 → 客机看同一段落水');
  await host.ev(`(()=>{const b=window.__game.localBoat;b.pos.set(-86,0.4,0);b.vel.set(-14,0);b.speed=14;return 1;})()`);
  await host.waitFor(`!!window.__game.bossMode.fall.states.has(${JSON.stringify(hostId)})`, '房主自己落水');
  await guest.waitFor(`!!window.__game.bossMode.fall.states.has(${JSON.stringify(hostId)})`, '客机看到房主落水');
  await sleep(3200);
  const h2 = await snapshot(host, hostId);
  const g2 = await snapshot(guest, hostId);
  ok(!h2.fall && !g2.fall, '房主落水结束（两端一致）', { h2, g2 });
  ok(Math.hypot(h2.x - g2.x, h2.z - g2.z) < 0.6, '房主回场点两端一致', { h2, g2 });
  const sh2 = await scoreOf(host, hostId);
  const sg2 = await scoreOf(guest, hostId);
  ok(sh2.s === 40 && sg2.s === 40, '房主自己落水也只扣一次，两端一致', { host: sh2.s, guest: sg2.s });

  console.log('\n[3] 看台回弹：高速撞墙两端事件串一致、不瞬移');
  for (const c of [host, guest]) {
    await c.ev(`window.__fallProbe.samples[${JSON.stringify(guestId)}]=[];1`);
  }
  await host.ev(`(()=>{const f=window.__game.bossMode.fall;const d=f.constructor.duration(0);
    const s={id:${JSON.stringify(guestId)},f:'probe-wall-'+Date.now(),layer:0,
      x:94,y:0.4,z:0,vx:30,vz:0,h:0,safe:{x:0,z:0,h:0},duration:d};
    f.announceStart(f.start(s,false));return 1;})()`);
  await guest.waitFor(`(window.__game.bossMode.fall.states.get(${JSON.stringify(guestId)})?.bounces?.length||0)>0`,
    '客机收到撞墙回弹');
  const bounceOf = (c) => c.j(`JSON.stringify((window.__game.bossMode.fall.states.get(${JSON.stringify(guestId)})?.bounces||[])
    .map(e=>({t:+e.t.toFixed(3),x:+e.x.toFixed(3),z:+e.z.toFixed(3),dx:+e.dx.toFixed(4),dz:+e.dz.toFixed(4),s:+e.speed.toFixed(3)})))`);
  const [hb, gb] = await Promise.all([bounceOf(host), bounceOf(guest)]);
  ok(hb.length > 0 && JSON.stringify(hb) === JSON.stringify(gb), '两端回弹事件串完全一致', { hb, gb });
  await sleep(3200);
  const maxStep = (c) => c.j(`(()=>{const a=window.__fallProbe.samples[${JSON.stringify(guestId)}]||[];
    let m=0;for(let i=1;i<a.length;i++)m=Math.max(m,Math.hypot(a[i][1]-a[i-1][1],a[i][3]-a[i-1][3]));
    return +m.toFixed(3);})()`);
  const [hStep, gStep] = await Promise.all([maxStep(host), maxStep(guest)]);
  ok(hStep < 3 && gStep < 3, '撞墙期间没有横向瞬移', { host: hStep, guest: gStep });

  console.log('\n[4] 重复触发 / 异常');
  const counts = await Promise.all([host.j(`JSON.stringify(window.__fallProbe.out.filter(m=>m.t==='towerFallStart').map(m=>m.id))`),
    guest.j(`JSON.stringify(window.__fallProbe.in.filter(m=>m.t==='towerFallStart').map(m=>m.id))`)]);
  ok(counts[0].filter((x) => x === guestId).length <= 2, '同一次客机落水 Start 不刷屏', counts[0]);
  ok(host.errors.length === 0 && guest.errors.length === 0, '两端无未捕获异常',
    { host: host.errors.slice(0, 3), guest: guest.errors.slice(0, 3) });
  console.log(failures === 0 ? '\nALL PASS' : `\nFAILED: ${failures}`);
} catch (e) {
  failures += 1;
  console.error('\nPROBE ERROR', e?.stack || e);
  console.error('host errors', host.errors.slice(0, 3));
  console.error('guest errors', guest.errors.slice(0, 3));
  for (const c of [host, guest]) {
    try {
      console.error(c.label, 'diag', await c.ev(`JSON.stringify({href:location.href,
        text:document.body?.innerText?.slice(0,500),
        game:!!window.__game, mode:window.__game?.mode,
        lobby:!document.querySelector('#lobby')?.classList.contains('hidden'),
        toast:[...document.querySelectorAll('.toast')].map(x=>x.textContent).slice(0,5)})`));
    } catch { /* 页面可能已关 */ }
  }
} finally {
  host.close(); guest.close(); server.kill();
}
process.exit(failures === 0 ? 0 : 1);
