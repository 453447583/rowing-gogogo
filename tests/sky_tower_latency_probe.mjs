// 云端天梯 · 联机时序 / 交互延迟专项探针（真实双客户端 + 可注入网络延迟）
//   node tests/sky_tower_latency_probe.mjs            # 局域网直连
//   LAG=300 node tests/sky_tower_latency_probe.mjs    # 上下行各加 300ms，模拟线上高 RTT
//
// 覆盖两类用户反馈：
//   A. 加入方（客机）在第一层刚开始就能看到/使用上升梯（应为本层 1 分钟打完后才出现）
//   B. 加入方碰球后要等约 1 秒球才动（房主端即时），需逐次测量并连续 10 轮对比
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const LAG = Math.max(0, Number(process.env.LAG || 0));
const HTTP_PORT = 3591;
const WS_PORT = 3592;
const BASE = `http://127.0.0.1:${HTTP_PORT}/?ws=${WS_PORT}&towerCinema=0`;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = Date.now();
const CDP_HOST = 9860 + (stamp % 20);
const CDP_GUEST = 9890 + (stamp % 20);
const DECK0 = 0.4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { failures += 1; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

class Client {
  constructor(label, cdpPort, profile, url) {
    this.label = label;
    this.cdpPort = cdpPort;
    this.profile = profile;
    this.url = url;
    this.seq = 0;
    this.pending = new Map();
    this.errors = [];
    this.child = null;
    this.ws = null;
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
  cdp(method, params = {}, timeout = 60000) {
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
  async j(expr) {
    const raw = await this.ev(expr);
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  }
  async waitFor(expr, label, tries = 200) {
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
    LEADERBOARD_FILE: path.resolve('.tmp_build/skytower_latency.json'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) console.error('[server]', s); });

const host = new Client('房主', CDP_HOST, path.resolve(`D:/3dgame-tmp/browser/tower-lat-host-${stamp}`), BASE);
const guest = new Client('客机', CDP_GUEST, path.resolve(`D:/3dgame-tmp/browser/tower-lat-guest-${stamp}`), BASE);

let hostId = null, guestId = null;

/** 记录每次 towerLayer 广播与处理后的本地阶段（只装一次） */
const TL_HOOK = `(()=>{const b=window.__game.bossMode;
  if(b.__tlHooked) return 1; b.__tlHooked=1; window.__tl=[];
  const prev=b.handleNet.bind(b);
  b.handleNet=(e)=>{const r=prev(e);
    if(e&&e.t==='towerLayer'){window.__tl.push({t:+performance.now().toFixed(1),ph:e.ph,l:e.layer,left:e.left,
      lp:b.layerPhase,li:b.layerIndex,up:b.upliftOpen,ar:(b.arena.upliftOpenAt||[]).map(x=>x?1:0).join(''),
      rt:+(b.football?.resetTimer||0).toFixed(2)});
      if(window.__tl.length>400) window.__tl.shift();}
    return r;};
  return 1;})()`;

/** 页面内 10ms 采样器：层状态 / 升降梯开关 / 球 / 本地船 */
const RECORDER = `(()=>{const g=window.__game,b=g.bossMode;
  window.__tr=[];window.__trStop=0;
  const tick=()=>{ if(window.__trStop) return;
    const f=b.football;
    window.__tr.push({
      t:+performance.now().toFixed(1),
      ph:b.phase, lp:b.layerPhase, li:b.layerIndex,
      left:+b.layerTimeLeft.toFixed(2),
      up:!!b.upliftOpen,
      ar:(b.arena.upliftOpenAt||[]).map(x=>x?1:0).join(''),
      sc:(b.scenery.upliftOpenAt||[]).map(x=>x?1:0).join(''),
      bx:+((f?.ball.x)||0).toFixed(3), bz:+((f?.ball.z)||0).toFixed(3),
      bv:+Math.hypot(f?.ball.vx||0,f?.ball.vz||0).toFixed(2),
      dead:f?.ball?.dead?1:0, rt:+(f?.resetTimer||0).toFixed(2),
      hold:+(f?.pred?.hold||0).toFixed(2),
      meX:+g.localBoat.pos.x.toFixed(2), meZ:+g.localBoat.pos.z.toFixed(2),
      meV:+Math.hypot(g.localBoat.vel.x,g.localBoat.vel.y).toFixed(2),
      oz:(()=>{for(const [id,bt] of b.boats){if(id!==g.myId)return +bt.pos.z.toFixed(2);}return 0;})(),
      dist:+Math.hypot((f?.ball.x||0)-g.localBoat.pos.x,(f?.ball.z||0)-g.localBoat.pos.z).toFixed(2),
    });
    setTimeout(tick,10);
  };
  tick();
  return 1;})()`;

/** 房主足球：统计客机补报（footBall hit）被权威受理 / 拒绝的次数 */
const HIT_HOOK = `(()=>{const f=window.__game?.bossMode?.football;
  if(!f||f.__hitHooked) return 0; f.__hitHooked=1; window.__hitOk=0; window.__hitRej=0; window.__hitWhy=[];
  const prev=f.applyHitRequest.bind(f);
  f.applyHitRequest=(e,b)=>{
    const snap={dead:f.ball.dead?1:0,rt:+f.resetTimer.toFixed(2),
      supp:+((f.hitSuppress.get(e.id)||0)-f.elapsed).toFixed(2),
      bd:+Math.hypot((e.bx||0)-f.ball.x,(e.bz||0)-f.ball.z).toFixed(2),
      d:+Math.hypot((e.bx||0)-(e.x||0),(e.bz||0)-(e.z||0)).toFixed(2),
      vx:e.vx,vz:e.vz};
    const r=prev(e,b);
    if(r) window.__hitOk+=1; else { window.__hitRej+=1; if(window.__hitWhy.length<40) window.__hitWhy.push({...snap,why:f.hitRejectWhy}); }
    return r;
  };
  return 1;})()`;

/** 给客机注入上下行延迟（模拟线上高 RTT），必须在开局前装好 */
const LAG_WRAP = (ms) => `(()=>{const g=window.__game,n=g.net;
  if(n.__lagWrapped) return 1;n.__lagWrapped=1;
  const send=n.send.bind(n);
  n.send=(m)=>{setTimeout(()=>send(m),${ms});return true;};
  const ws=n.ws;
  if(ws){const prev=ws.onmessage;
    ws.onmessage=(e)=>{setTimeout(()=>prev&&prev(e),${ms});};}
  window.__lagMs=${ms};
  return 1;})()`;

const snap = (c) => c.j(`(()=>{const g=window.__game,b=g.bossMode,f=b.football;
  return JSON.stringify({myId:g.myId,isHost:g.isHost,rtt:+(g.net?.rtt||0).toFixed(1),
    ph:b.phase,lp:b.layerPhase,li:b.layerIndex,left:+b.layerTimeLeft.toFixed(2),
    up:!!b.upliftOpen,ar:(b.arena.upliftOpenAt||[]).map(x=>x?1:0).join(''),
    sc:(b.scenery.upliftOpenAt||[]).map(x=>x?1:0).join(''),
    auth:f?.authority, hold:+(f?.pred?.hold||0).toFixed(2),
    scores:[...b.players].map(([id,p])=>id+':'+p.score),
    goals:f?[...f.goals].map(([id,n])=>id+':'+n):[]});})()`);

async function installRecorder(c) { await c.ev(RECORDER); }
async function readRec(c) { return c.j(`JSON.stringify(window.__tr||[])`); }
async function stopRec(c) { await c.ev(`window.__trStop=1;1`); }

async function park(c, x, z, heading = 0) {
  return c.ev(`(()=>{const b=window.__game.localBoat;
    b.pos.set(${x},${DECK0},${z});b.heading=${heading};b.vel.set(0,0);b.speed=0;b.vy=0;b.liftRide=null;
    b.skyLayer=0;b.diveTargetY=${DECK0};return 1;})()`);
}

async function resetBallOnHost() {
  return host.ev(`(()=>{const f=window.__game.bossMode.football;
    f.resetTimer=0;f.kickoffLock=0;f.ball.dead=false;f.ball.x=0;f.ball.z=0;f.ball.vx=0;f.ball.vz=0;
    f.ball.hop=0;f.ball.vy=0;f.ball.lastTouch=null;f.pred.hold=0;f.pred.next=0;return 1;})()`);
}

async function ensureLayer0Round(c) {
  return c.ev(`(()=>{const g=window.__game,b=g.bossMode;
    if(b.phase!=='fight'){b.phase='fight';}
    b.layerIndex=0;b.layerPhase='round';b.layerTimeLeft=60;b.upliftOpen=false;
    b.arena.setUpliftOpen(false);b.scenery.setUpliftOpen(false);
    const me=b.players.get(g.myId); if(me){me.layer=0;me.alive=true;}
    // 本层重开：足球恢复中圈活球（否则上一轮结束时的清场会让预判失效）
    b.football?.startRound?.();
    return 1;})()`);
}

try {
  console.log(`\n===== 天梯联机时序/延迟专项探针（网络注入延迟 ${LAG}ms × 上下行）=====`);
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch { /* 等 */ }
    await sleep(200);
  }
  await Promise.all([host.launch(), guest.launch()]);

  const tokenHost = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, `天梯延迟房主${stamp % 1000}`);
  const tokenGuest = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, `天梯延迟客机${stamp % 1000}`);
  ok(!!tokenHost && !!tokenGuest, '两端都拿到真实账号 token');
  for (const [c, token, name] of [[host, tokenHost, '房主A'], [guest, tokenGuest, '客机B']]) {
    await c.ev(`localStorage.setItem('rr-name',${JSON.stringify(name)});localStorage.setItem('rr-account-token',${JSON.stringify(token)});1`);
    await c.ev(`location.reload();1`);
    await sleep(2400);
    await c.waitFor(`!!document.querySelector('#btn-host')||!!document.querySelector('#btn-join')`, '主菜单', 60);
    await sleep(400);
  }

  console.log('\n[1] 入场 → 天梯对局');
  await host.ev(`document.querySelector('#btn-host').click();1`);
  await sleep(500);
  await guest.ev(`document.querySelector('#btn-join')?.click();1`);
  await sleep(500);
  const joinDlg = await guest.ev(`!document.querySelector('#dlg-join')?.classList.contains('hidden')`);
  if (joinDlg) {
    await guest.ev(`(()=>{document.querySelector('#input-host').value='127.0.0.1';
      document.querySelector('#btn-join-go').click();return 1;})()`);
  }
  console.log(`  · 客机加入方式：${joinDlg ? 'IP 对话框' : '默认房主（无对话框）'}`);
  const inLobby = `!document.querySelector('#lobby')?.classList.contains('hidden')`;
  await host.waitFor(inLobby, '房主进大厅');
  await guest.waitFor(inLobby, '客机进大厅');

  await host.ev(`document.querySelector('#btn-lobby-mode').click();1`);
  await host.waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, '模式抽屉');
  await host.ev(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click();1`);
  await host.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await sleep(400);
  for (const [c, boat] of [[host, 'titan'], [guest, 'rower']]) {
    await c.ev(`document.querySelector('#btn-lobby-boat').click();1`);
    await c.waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="${boat}"]')`, '选艇抽屉');
    await c.ev(`document.querySelector('#lobby-pick-body [data-boat="${boat}"]').click();1`);
    await c.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  }
  await guest.ev(`document.querySelector('#btn-lobby-ready').click();1`);
  await sleep(500);
  const started = await host.ev(`(()=>{const b=document.querySelector('#btn-start-race');if(!b||b.disabled)return 'blocked';b.click();return 'ok';})()`);
  ok(started === 'ok', '房主开始天梯对局', started);
  try {
    await host.waitFor(`!!window.__game?.bossMode`, '房主天梯控制器');
    await guest.waitFor(`!!window.__game?.bossMode`, '客机天梯控制器');
  } catch (e) {
    const diag = await host.ev(`JSON.stringify({href:location.href,phase:window.__game?.phase,mode:window.__game?.mode,
      boss:!!window.__game?.bossMode,body:document.body?.innerText?.slice(0,200),
      errs:(window.__errs||[]).slice(0,3)})`).catch(() => 'diag-failed');
    throw new Error(e.message + ' | host diag=' + diag + ' | cdpErrors=' + JSON.stringify(host.errors.slice(0, 3)));
  }
  hostId = await host.ev(`window.__game.myId`);
  guestId = await guest.ev(`window.__game.myId`);
  ok(!!hostId && !!guestId && hostId !== guestId, '两端玩家 id 不同', { hostId, guestId });

  if (LAG > 0) {
    // 等 welcome 完成再包 send/onmessage
    await host.waitFor(`window.__game.net.connected === true`, '房主网络就绪');
    await guest.waitFor(`window.__game.net.connected === true`, '客机网络就绪');
    await guest.ev(LAG_WRAP(LAG));
    console.log(`  · 已给客机注入上下行各 ${LAG}ms 延迟`);
  }

  await Promise.all([installRecorder(host), installRecorder(guest),
    host.ev(TL_HOOK), guest.ev(TL_HOOK)]);

  console.log('\n[2] 自然开局：第一层升降梯出现时机');
  // 两端都跳过开场演出，但保留逐层状态机（不手动改 layerPhase / uplift）
  await Promise.all([host.ev(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0.05;b.phase='countdown';
    document.getElementById('tower-intro')?.remove();document.body.classList.remove('intro-on');return 1;})()`),
  guest.ev(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0.05;b.phase='countdown';
    document.getElementById('tower-intro')?.remove();document.body.classList.remove('intro-on');return 1;})()`)]);
  await host.waitFor(`window.__game.bossMode.layerPhase==='round'`, '房主第一层开赛');
  await guest.waitFor(`window.__game.bossMode.layerPhase==='round'`, '客机同步第一层开赛');
  const roundAtG = await guest.ev(`window.__game.bossMode.layerTimeLeft`);
  await sleep(3500);
  const hRec = await readRec(host);
  const gRec = await readRec(guest);
  const roundG = gRec.filter((r) => r.lp === 'round');
  const roundH = hRec.filter((r) => r.lp === 'round');
  const earlyLiftG = roundG.filter((r) => r.left > 5 && (r.ar.includes('1') || r.sc.includes('1') || r.up));
  const earlyLiftH = roundH.filter((r) => r.left > 5 && (r.ar.includes('1') || r.sc.includes('1') || r.up));
  ok(earlyLiftG.length === 0, `客机第一层开赛期间（剩 ${roundAtG?.toFixed?.(1)}s 起）升降梯保持关闭`,
    earlyLiftG.slice(0, 4));
  ok(earlyLiftH.length === 0, '房主第一层开赛期间升降梯保持关闭', earlyLiftH.slice(0, 4));
  // 报告客机第一个“开梯”样本，若不是本轮结束后的则直接判失败线索
  const firstOpenG = gRec.find((r) => r.ar.includes('1') || r.sc.includes('1'));
  console.log('  · 客机首个开梯样本:', JSON.stringify(firstOpenG || null));
  console.log('  · 客机首帧状态:', JSON.stringify(gRec[0] || null));
  const collapse = (arr) => {
    const out = [];
    let key = '';
    for (const r of arr) {
      const k = `${r.lp}/${r.li}/left${r.left}/ar${r.ar}/sc${r.sc}/up${r.up ? 1 : 0}/rt${r.rt}`;
      if (k !== key) { out.push(r); key = k; }
    }
    return out;
  };
  const collapseTl = (arr) => {
    const out = [];
    let key = '';
    for (const r of arr) {
      const k = `${r.ph}/${r.l}/${r.lp}/left${r.left}/ar${r.ar}/rt${r.rt}`;
      if (k !== key) { out.push(r); key = k; }
    }
    return out;
  };
  const tlH = await host.j(`JSON.stringify(window.__tl||[])`);
  const tlG = await guest.j(`JSON.stringify(window.__tl||[])`);
  console.log('  · 房主 towerLayer 状态变化:', JSON.stringify(collapseTl(tlH).slice(0, 12)));
  console.log('  · 客机 towerLayer 状态变化:', JSON.stringify(collapseTl(tlG).slice(0, 14)));
  console.log('  · 房主本地状态变化:', JSON.stringify(collapse(hRec).slice(0, 10)));
  console.log('  · 客机本地状态变化:', JSON.stringify(collapse(gRec).slice(0, 14)));

  if (process.env.ROUND_END === '1') {
    console.log('\n[2b] 第一层打满 1 分钟：升降梯才允许打开');
    const until = Date.now() + 180000;
    let preOpened = null, hostOpenAt = null, guestOpenAt = null;
    while (Date.now() < until) {
      const hs = await host.j(`(()=>{const b=window.__game.bossMode;return JSON.stringify({lp:b.layerPhase,left:+b.layerTimeLeft.toFixed(2),ar:(b.arena.upliftOpenAt||[]).map(x=>x?1:0).join('')});})()`);
      const gs = await guest.j(`(()=>{const b=window.__game.bossMode;return JSON.stringify({lp:b.layerPhase,left:+b.layerTimeLeft.toFixed(2),ar:(b.arena.upliftOpenAt||[]).map(x=>x?1:0).join('')});})()`);
      if (!preOpened && (hs.ar[0] === '1' || gs.ar[0] === '1')
        && (hs.left > 2.5 || gs.left > 2.5)) preOpened = { hs, gs };
      if (!hostOpenAt && hs.ar[0] === '1') hostOpenAt = Date.now();
      if (!guestOpenAt && gs.ar[0] === '1') guestOpenAt = Date.now();
      if (hostOpenAt && guestOpenAt) break;
      await sleep(200);
    }
    ok(preOpened === null, '倒计时结束前两端都没有提前开梯', preOpened);
    ok(!!hostOpenAt && !!guestOpenAt, '本层结束后两端都打开升降梯', { hostOpenAt, guestOpenAt });
    const openGap = hostOpenAt && guestOpenAt ? Math.abs(hostOpenAt - guestOpenAt) : null;
    ok(openGap != null && openGap < 1500, `两端开梯时刻基本一致（差 ${openGap}ms）`, { openGap });
  } else {
    console.log('\n[2b] 跳过整轮等待（ROUND_END=1 可开启）');
  }

  console.log('\n[3] 客机碰球瞬时反馈（连续 10 轮）');
  await host.ev(HIT_HOOK);
  const TRIALS = Math.max(1, Number(process.env.TRIALS || 10));
  const trials = [];
  const settle = async (ms, tries = 40) => {
    // 等客机本地看到的球真正回到中圈并静止（有网络延迟时需要多等）
    for (let k = 0; k < tries; k++) {
      const st = await guest.j(`(()=>{const f=window.__game.bossMode.football;
        return JSON.stringify({d:Math.hypot(f.ball.x,f.ball.z),v:Math.hypot(f.ball.vx,f.ball.vz),dead:f.ball.dead?1:0});})()`);
      if (st.d < 1.2 && st.v < 0.6 && !st.dead) return true;
      await sleep(ms);
    }
    return false;
  };
  for (let i = 0; i < TRIALS; i++) {
    // 先把两端船挪开，等房主看到客机已经离开中圈，再重置球 ——
    // 否则房主还拿着上一轮的旧船位，会在中圈再"幽灵"撞一脚。
    await Promise.all([park(host, 40, 25, 0), park(guest, 0, -18, 0)]);
    await guest.ev(`(()=>{const b=window.__game.localBoat;b.vel.set(0,0);b.speed=0;return 1;})()`);
    await sleep(500 + LAG * 2);
    await Promise.all([ensureLayer0Round(host), ensureLayer0Round(guest)]);
    await resetBallOnHost();
    const settled = await settle(120);
    const hitOk0 = await host.ev(`window.__hitOk||0`);
    const hitRej0 = await host.ev(`window.__hitRej||0`);
    // 清空采样器后，客机沿 +Z 全速撞向中圈球
    await Promise.all([host.ev(`window.__tr=[];1`), guest.ev(`window.__tr=[];1`)]);
    await guest.ev(`(()=>{const b=window.__game.localBoat;b.vel.set(0,22);return 1;})()`);
    // 只踢一下：客机本地球一旦起速就松油门，避免船继续顶着球连踢，影响两端对比
    for (let k = 0; k < 80; k++) {
      const v = await guest.ev(`(()=>{const f=window.__game.bossMode.football;return Math.hypot(f.ball.vx,f.ball.vz);})()`);
      if (v > 2) break;
      await sleep(15);
    }
    await guest.ev(`(()=>{const b=window.__game.localBoat;b.vel.set(0,0);b.speed=0;return 1;})()`);
    // 等补报走完：房主权威球应该也是同一脚；再把这一段留作“同一脚”对比
    await sleep(LAG + 300);
    const hNow = JSON.parse(await host.ev(`(()=>{const f=window.__game.bossMode.football;
      return JSON.stringify({x:+f.ball.x.toFixed(2),z:+f.ball.z.toFixed(2),v:+Math.hypot(f.ball.vx,f.ball.vz).toFixed(2)});})()`));
    const gNow = await guest.ev(`(()=>{const f=window.__game.bossMode.football;
      return +Math.hypot(f.ball.vx,f.ball.vz).toFixed(2);})()`);
    await sleep(500);
    await Promise.all([stopRec(host), stopRec(guest)]);
    const gg = await readRec(guest);
    const contactG = gg.find((r) => r.dist <= 4.6 && r.meV > 4);
    const ballFastG = contactG && gg.find((r) => r.t >= contactG.t && r.bv > 2);
    const holdMaxG = Math.max(...gg.map((r) => r.hold || 0), 0);
    const hitOk1 = await host.ev(`window.__hitOk||0`);
    const hitRej1 = await host.ev(`window.__hitRej||0`);
    const kick = {
      i,
      settled,
      guestDelay: contactG && ballFastG ? +(ballFastG.t - contactG.t).toFixed(0) : null,
      holdMax: +holdMaxG.toFixed(2),
      accepted: hitOk1 - hitOk0,
      rejected: hitRej1 - hitRej0,
      guestBallV: gNow,
      hostBallV: hNow.v,
      hostMoved: Math.abs(hNow.x) > 0.5 || Math.abs(hNow.z) > 0.5,
      guestBall: ballFastG ? { x: ballFastG.bx, z: ballFastG.bz, v: ballFastG.bv } : null,
    };
    trials.push(kick);
    console.log(`  · 第 ${i + 1} 轮：客机碰球→球动 ${kick.guestDelay}ms（hold ${kick.holdMax}s）`
      + `｜房主受理 ${kick.accepted >= 1 ? '✓' : '✗'} 客机球速 ${kick.guestBallV} / 房主球速 ${kick.hostBallV}`);
    // 让球停下再进入下一轮
    await host.ev(`(()=>{const f=window.__game.bossMode.football;f.ball.vx=0;f.ball.vz=0;return 1;})()`);
    await guest.ev(`(()=>{const b=window.__game.localBoat;b.vel.set(0,0);b.speed=0;return 1;})()`);
    await Promise.all([host.ev(`window.__trStop=0;1`), guest.ev(`window.__trStop=0;1`)]);
    await Promise.all([installRecorder(host), installRecorder(guest)]);
  }
  const badGuest = trials.filter((t) => t.guestDelay == null || t.guestDelay > 120);
  ok(badGuest.length === 0,
    `客机 ${trials.length} 轮碰球都在 120ms 内起脚（最差 ${Math.max(...trials.map((t) => t.guestDelay ?? 9999))}ms）`,
    badGuest);
  const rejected = trials.filter((t) => t.accepted < 1 || !t.hostMoved || !(t.hostBallV > 2));
  ok(rejected.length === 0,
    `客机 ${trials.length} 轮踢球都被房主权威受理并真的推动球（没有丢脚）`,
    rejected);
  const speedGap = trials.filter((t) => Math.abs((t.hostBallV || 0) - (t.guestBallV || 0)) > 2.0);
  ok(speedGap.length === 0,
    '客机预判与房主权威是同一脚（球速差 ≤2m/s）', speedGap);
  const why = await host.j(`JSON.stringify(window.__hitWhy||[])`);
  if (why.length) console.log('  · 房主拒绝补报的诊断:', JSON.stringify(why));

  console.log('\n[4] 积分 / 进球统计一致性');
  const hs = await snap(host), gs = await snap(guest);
  ok(JSON.stringify(hs.scores) === JSON.stringify(gs.scores), '两端玩家总分一致', { host: hs.scores, guest: gs.scores });
  ok(JSON.stringify(hs.goals) === JSON.stringify(gs.goals), '两端进球统计一致', { host: hs.goals, guest: gs.goals });
  ok(hs.lp === 'round' && gs.lp === 'round', '两端层阶段一致', { host: hs.lp, guest: gs.lp });
  ok(hs.left >= 0 && gs.left >= 0 && Math.abs(hs.left - gs.left) < 2.5, '两端本层倒计时同步（差 <2.5s）',
    { host: hs.left, guest: gs.left });

  await Promise.all([stopRec(host), stopRec(guest)]);
  ok(host.errors.length === 0 && guest.errors.length === 0, '两端无未捕获异常',
    { host: host.errors.slice(0, 3), guest: guest.errors.slice(0, 3) });
  console.log('\n结果: ' + (failures ? `失败 ${failures} 项` : '全部通过'));
} catch (e) {
  console.error('探针异常: ' + (e?.stack || e));
  failures += 1;
} finally {
  host.close(); guest.close();
  try { server.kill(); } catch { /* 关了 */ }
  process.exitCode = failures ? 1 : 0;
}
