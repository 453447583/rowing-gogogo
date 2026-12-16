// 云端天梯 · 联机同步回归探针（双客户端无头）
//   node tests/sky_tower_sync_regression_probe.mjs
//
// 只覆盖用户点名过的联机一致性：
//   ① 强制带层后两端楼层数一致（含 towerLand 丢包场景）
//   ② 竞技场看台比分牌两端一致
//   ③ 吃道具箱 / 道具使用跨端
//   ④ 第 8 层射击馆两端都进第一人称、目标同步、射击上报
//   ⑤ 房主结算后客机拿到同一份分数
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const HTTP_PORT = 3631;
const WS_PORT = 3632;
const BASE = `http://127.0.0.1:${HTTP_PORT}/?ws=${WS_PORT}&towerCinema=0`;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = Date.now();
const CDP_HOST = 9870 + (stamp % 20);
const CDP_GUEST = 9894 + (stamp % 20);
const DECK = [0.4, 18.3, 36.3, 54.3, 72.3, 90.3, 108.3, 126.3, 144.3, 162.3];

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
  cdp(method, params = {}, timeout = 120000) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return Promise.race([
      new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej })),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`${this.label} cdp timeout: ${method}`)), timeout).unref()),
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
    LEADERBOARD_FILE: path.resolve('.tmp_build/skytower_sync_' + stamp + '.json'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) console.error('[server]', s); });

const host = new Client('房主', CDP_HOST, path.resolve(`D:/3dgame-tmp/browser/tower-sync-host-${stamp}`), BASE);
const guest = new Client('客机', CDP_GUEST, path.resolve(`D:/3dgame-tmp/browser/tower-sync-guest-${stamp}`), BASE);

let hostId = null, guestId = null;
const run = async (label, fn) => {
  try { await fn(); } catch (e) { failures += 1; console.error('  ✗ ' + label + '：探针异常', e?.stack || String(e)); }
};

// 直接给本端塞一条“房主权威层状态”，跳过漫长的开场动画/电梯
const forceLayer = (c, layer, ph = 'round') => c.ev(`(()=>{const g=window.__game,b=g.bossMode;
  b.phase='fight'; b.finished=false; b.endTimer=0; b.timeLeft=900;
  b.handleNet({t:'towerLayer',layer:${layer},ph:${JSON.stringify(ph)},left:60,wait:5});
  if(${JSON.stringify(ph)}==='round'){
    b.layerPhase='round'; b.layerIndex=${layer}; b.layerTimeLeft=60;
    for(const [id,p] of b.players){p.layer=${layer};p.alive=true;p.invuln=0;
      const bt=b.boats.get(id);if(!bt)continue;bt.skyLayer=${layer};bt.liftRide=null;bt.towerFall=null;
      bt.diveTargetY=${DECK[layer]};bt.vy=0;bt.speed=0;bt.vel.set(0,0);}
    const me=g.localBoat;me.vel.set(0,0);me.speed=0;me.vy=0;me.liftRide=null;
    me.skyLayer=${layer};me.diveTargetY=${DECK[layer]};
    // 第 8/9 层是人物层：站位由 #placeFootSpawns 排好，别再把本地船按回塔心，
    // 否则会离台过远触发坠落（探针自己制造 aimLock / 角色可见假象）。
    if(${layer} < 7){ me.pos.set(0,${DECK[layer]},0); }
  }
  return 1;})()`);

const park = (c, x, z, y) => c.ev(`(()=>{const b=window.__game.localBoat;
  b.pos.set(${x},${y},${z}); b.vel.set(0,0); b.speed=0; b.vy=0; b.liftRide=null; return 1;})()`);

async function installProbe(c) {
  await c.ev(`(()=>{const g=window.__game;window.__np={rx:{}};
    const ws=g.net.ws;
    if(ws){const prev=ws.onmessage;ws.onmessage=(e)=>{try{const m=JSON.parse(e.data);
      window.__np.rx[m.t]=(window.__np.rx[m.t]||0)+1;}catch(_){}
      if(prev)return prev(e);};}
    return 1;})()`);
}
const rxOf = (c, type) => c.ev(`window.__np?.rx?.[${JSON.stringify(type)}] || 0`);

const layerView = (c, id) => c.j(`(()=>{const g=window.__game,b=g.bossMode;
  const p=b.players.get(${JSON.stringify(id)});
  const h=b.hudData();
  const row=(h.towerPlayers||[]).find(x=>x.id===${JSON.stringify(id)});
  return JSON.stringify({my:b.myId,host:b.isHost,layer:b.layerIndex,phase:b.layerPhase,
    pLayer:p?.layer,rowLayer:row?.layer,hudLayer:h.towerLayerNo});})()`);

try {
  console.log('\n===== 天梯联机同步回归探针 =====');
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch { /* 等 */ }
    await sleep(200);
  }
  await Promise.all([host.launch(), guest.launch()]);

  const tokenHost = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '同步房主A');
  const tokenGuest = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '同步客机B');
  ok(!!tokenHost && !!tokenGuest, '两端都拿到真实账号 token');
  for (const [c, token, name] of [[host, tokenHost, '同步房主A'], [guest, tokenGuest, '同步客机B']]) {
    await c.ev(`localStorage.setItem('rr-name',${JSON.stringify(name)});localStorage.setItem('rr-account-token',${JSON.stringify(token)});1`);
    await c.ev(`location.reload();1`);
    await sleep(2400);
    await c.waitFor(`!!document.querySelector('#btn-host') || !!document.querySelector('#btn-join')`, '主菜单', 60);
    await sleep(800);
  }

  const clickUntil = async (c, sel, cond, tries = 8) => {
    for (let i = 0; i < tries; i++) {
      if (await c.ev(cond)) return true;
      await c.ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(b&&!b.disabled)b.click();return 1;})()`);
      await sleep(700);
    }
    return !!(await c.ev(cond));
  };
  const inLobby = `!document.querySelector('#lobby')?.classList.contains('hidden')`;
  ok(await clickUntil(host, '#btn-host', inLobby), '房主进大厅');
  ok(await clickUntil(guest, '#btn-join', `!document.querySelector('#dlg-join')?.classList.contains('hidden')`), '客机打开加入对话框');
  await guest.ev(`(()=>{document.querySelector('#input-host').value='127.0.0.1';document.querySelector('#btn-join-go').click();return 1;})()`);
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
  const bootOf = async (c) => {
    for (let i = 0; i < 200; i++) {
      const st = await c.j(`JSON.stringify({g:!!window.__game,b:!!window.__game?.bossMode,
        body:(document.body?.innerText||'').slice(0,140)})`);
      if (st.b) return st;
      await sleep(200);
    }
    return null;
  };
  const bootH = await bootOf(host);
  const bootG = await bootOf(guest);
  ok(!!bootH?.b && !!bootG?.b, '两端天梯控制器就绪', {
    bootH, bootG, hostErr: host.errors.slice(0, 2), guestErr: guest.errors.slice(0, 2),
  });
  if (!bootH?.b || !bootG?.b) throw new Error('天梯对局未进入：' + JSON.stringify({ bootH, bootG }));
  hostId = await host.ev(`window.__game.myId`);
  guestId = await guest.ev(`window.__game.myId`);
  ok(!!hostId && !!guestId && hostId !== guestId, '两端玩家 id 不同', { hostId, guestId });
  await Promise.all([installProbe(host), installProbe(guest)]);

  // 跳过开场，进入第 1 层
  await host.ev(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0.05;b.phase='countdown';
    document.getElementById('tower-intro')?.remove();document.body.classList.remove('intro-on');return 1;})()`);
  await host.waitFor(`window.__game.bossMode.layerPhase==='round'`, '第 1 层开赛');
  await guest.waitFor(`window.__game.bossMode.layerPhase==='round'`, '客机同步第 1 层开赛');

  if (process.argv.includes('--presentation')) {
    await run('第 4 层结算和第 5 层开赛', async () => {
      await forceLayer(host, 3);
      await host.ev(`(()=>{const b=window.__game.bossMode;
        b.players.get(b.myId).layerPts.set(3,72); b.layerTimeLeft=.12; return 1;})()`);
      for (const client of [host, guest]) {
        await client.waitFor(`window.__game.bossMode.layerIndex===3
          && window.__game.bossMode.layerPhase==='travel'`, '第 4 层打开升降门');
        ok(await client.ev(`window.__game.bossMode.hudData().towerLayerReceipt?.layer===3`),
          `${client.label}收到第 4 层计分提示`);
      }
      const scores = (client) => client.j(`JSON.stringify(window.__game.bossMode.hudData()
        .towerPlayers.map(p=>[p.id,p.score]).sort())`);
      ok(JSON.stringify(await scores(host)) === JSON.stringify(await scores(guest)), '第 4 层累计积分一致');
      await host.ev(`(()=>{const b=window.__game.bossMode;b.layerWaitLeft=.04;return 1;})()`);
      await guest.waitFor(`(()=>{const b=window.__game.bossMode;return b.layerIndex===4
        && b.layerPhase==='cutscene' && !b.canControl();})()`, '第 5 层预览锁住客机操作');
      for (const client of [host, guest]) {
        await client.waitFor(`(()=>{const b=window.__game.bossMode;return b.layerIndex===4
          && b.layerPhase==='round' && b.canControl() && !b.thunderFestival.demo.visible;})()`, '第 5 层正式开赛');
      }
      ok(host.errors.length === 0 && guest.errors.length === 0, '演出与开赛期间无未捕获异常',
        { host: host.errors, guest: guest.errors });
    });
  } else {

  console.log('\n[1] 强制带层 · 两端楼层数一致');
  await run('正常强拉', async () => {
    await Promise.all([forceLayer(host, 0), forceLayer(guest, 0)]);
    await sleep(300);
    // 房主刚打完第 1 层，开梯等客机上楼；客机原地不动 → 超时强拉
    await host.ev(`(()=>{const b=window.__game.bossMode;
      b.layerIndex=0;b.layerPhase='travel';b.layerWaitLeft=0.15;b.hostLayer=0;b.hostLayerPhase='travel';return 1;})()`);
    let h = null, g = null;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      h = await layerView(host, guestId);
      g = await layerView(guest, guestId);
      if (h.layer >= 1 && h.pLayer === 1 && g.layer >= 1 && g.pLayer === 1) break;
    }
    ok(h.layer >= 1 && h.pLayer === 1, `房主把客机带上第 2 层（层 ${h.layer} / 客机记录 ${h.pLayer}）`, h);
    ok(g.layer === h.layer && g.pLayer === h.pLayer, '客机自己的层号与房主一致', { h, g });
    // towerPlayers.layer 是 1 基（UI 直接显示"X层"），逻辑 p.layer 是 0 基
    ok(h.rowLayer === h.pLayer + 1 && g.rowLayer === g.pLayer + 1, 'HUD 榜单层号与逻辑层一致', { h, g });
  });

  await run('towerLand 丢失后的强拉', async () => {
    await Promise.all([forceLayer(host, 2), forceLayer(guest, 2)]);
    await sleep(250);
    // 客机已经站在第 3 层，但房主没收到 towerLand（记录还停在第 2 层）
    await guest.ev(`(()=>{const b=window.__game.bossMode;b.players.get(window.__game.myId).layer=2;
      b.layerIndex=2;b.layerPhase='cutscene';return 1;})()`);
    await host.ev(`(()=>{const b=window.__game.bossMode;b.players.get(${JSON.stringify(guestId)}).layer=2;
      b.layerIndex=2;b.layerPhase='travel';b.layerWaitLeft=0.15;b.hostLayer=2;b.hostLayerPhase='travel';return 1;})()`);
    // 让客机真正处在第 3 层（逻辑层=2 的下一层）
    await guest.ev(`(()=>{const g=window.__game,b=g.bossMode,p=b.players.get(g.myId),bt=g.localBoat;
      p.layer=3;bt.skyLayer=3;bt.pos.set(0,${DECK[3]},0);bt.liftRide=null;b.layerIndex=3;return 1;})()`);
    let h = null;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      h = await layerView(host, guestId);
      if (h.pLayer === 3) break;
    }
    ok(h.pLayer === 3, '房主补收到客机的落地确认（客机记录=3）', h);
  });

  console.log('\n[2] 竞技场看台比分牌两端一致');
  await run('个人赛队伍口径', async () => {
    const teamNull = await host.ev(`(()=>{const b=window.__game.bossMode,id=window.__game.myId;
      return b.drop.teamOf(id)===null && b.itemRush.teamOf(id)===null
        && (b.bridge ? b.bridge.teamOf(id)===null : true);})()`);
    ok(teamNull === true, '个人赛各层 teamOf 返回 null（不会把所有人并成一队）', { teamNull });
  });
  await run('比分牌', async () => {
    await Promise.all([forceLayer(host, 0), forceLayer(guest, 0)]);
    // 房主是分数权威：本地直接改，再按游戏里的方式下发绝对值；net.send 不会回环到自己
    await host.ev(`(()=>{const b=window.__game.bossMode;
      b.players.get(${JSON.stringify(hostId)}).score=17;
      b.players.get(${JSON.stringify(guestId)}).score=23;
      window.__game.net.send({t:'towerScore',id:${JSON.stringify(hostId)},s:17});
      window.__game.net.send({t:'towerScore',id:${JSON.stringify(guestId)},s:23});return 1;})()`);
    await sleep(700);
    const hs = await host.j(`JSON.stringify(window.__game.bossMode.getScoreboard())`);
    const gs = await guest.j(`JSON.stringify(window.__game.bossMode.getScoreboard())`);
    ok(hs.myScore === 17 && gs.myScore === 23, '各自累计分正确', { hs, gs });
    ok(hs.foeScore === 23 && gs.foeScore === 17, '看台大屏对手分两端一致', { hs, gs });
  });

  console.log('\n[3] 第 3 层：客机吃箱 / 用道具跨端');
  await run('道具箱', async () => {
    await Promise.all([forceLayer(host, 2), forceLayer(guest, 2)]);
    await sleep(400);
    const box = await guest.j(`(()=>{const it=window.__game.bossMode.itemRush.items;
      const b=(it.boxes||[]).find(x=>x.active);return b?JSON.stringify({i:b.idx,x:b.x,z:b.z}):'null';})()`);
    ok(!!box, '第 3 层存在可拾取箱子', box);
    if (!box) return;
    await park(guest, box.x, box.z, DECK[2]);
    let mine = 0, hostBoxOff = false;
    for (let i = 0; i < 20; i++) {
      await sleep(150);
      mine = await guest.ev(`window.__game.bossMode.itemRush.items.myItems.filter(Boolean).length`);
      hostBoxOff = await host.ev(`!window.__game.bossMode.itemRush.items.boxes[${box.i}].active`);
      if (mine > 0 && hostBoxOff) break;
    }
    ok(mine > 0, `客机本地吃到道具（${mine} 格）`, { mine });
    ok(hostBoxOff === true, '房主侧同一箱子同步消失', { hostBoxOff });
    const held = await guest.j(`JSON.stringify(window.__game.bossMode.itemRush.items.myItems)`);
    ok(Array.isArray(held) && held.some(Boolean), '客机道具栏有内容', held);
    // 随机道具可能是墨鱼（走 itemHit 而非 itemUse/itemFx），统一统计三类效果消息
    const fxTypes = ['itemUse', 'itemFx', 'itemHit'];
    const countFx = async (c) => {
      let n = 0;
      for (const t of fxTypes) n += await rxOf(c, t);
      return n;
    };
    const use0 = await countFx(host);
    const used = await guest.ev(`(()=>{const b=window.__game.bossMode.itemRush;b.running=true;
      return b.useSlot(0)?1:0;})()`);
    if (Array.isArray(held) && held.includes('nitro')) {
      // 加速是纯本地手感道具（位移靠船位快照同步），本来就不发跨端消息
      ok(used === 1, '客机释放加速（本地生效，无跨端消息）', { held });
    } else {
      let use1 = use0;
      for (let i = 0; i < 20; i++) {
        await sleep(150);
        use1 = await countFx(host);
        if (use1 > use0) break;
      }
      ok(used === 1 && use1 > use0, `客机放随机道具跨端到达房主（${use0}→${use1}）`, { used, use0, use1, held });
    }
    // 定向回归：天使一定会发 itemFx 给"被保护的人"，房主端会拿判定视图去 applyFx。
    // 旧代码在 Object.create 出来的伪 Boat 上调用私有方法，会抛 Cannot access private method。
    const err0 = host.errors.length;
    await guest.ev(`(()=>{const it=window.__game.bossMode.itemRush.items;
      it.myItems=[ 'angel', null, null ];it.syncHeld?.(window.__game.myId);
      it.net?.send?.({t:'itemHeld',id:window.__game.myId,items:it.myItems.slice(),fired:0});return 1;})()`);
    const fx0 = await rxOf(host, 'itemFx');
    const angel = await guest.ev(`(()=>{const b=window.__game.bossMode.itemRush;
      b.running=true;b.itemRushCd=0;return b.useSlot(0)?1:0;})()`);
    let fx1 = fx0;
    for (let i = 0; i < 20; i++) {
      await sleep(150);
      fx1 = await rxOf(host, 'itemFx');
      if (fx1 > fx0) break;
    }
    await sleep(300);
    ok(angel === 1 && fx1 > fx0, `客机天使特效跨端到达房主（${fx0}→${fx1}）`, { angel, fx0, fx1 });
    ok(host.errors.length === err0, '房主端施加客机道具特效不再抛异常', host.errors.slice(err0));
  });

  console.log('\n[4] 第 8 层：两端同一界面 / 目标同步 / 射击上报');
  await run('射击馆', async () => {
    await Promise.all([forceLayer(host, 7), forceLayer(guest, 7)]);
    // 让房主模块真正跑起来：spawn/广播目标
    await host.ev(`(()=>{const b=window.__game.bossMode,d=b.drop;
      b.phase='fight';b.layerIndex=7;b.layerPhase='round';b.layerTimeLeft=60;b.timeLeft=900;
      d.running=true;d.started=true;d.clockOn=true;d.timeLeft=60;return 1;})()`);
    await guest.ev(`(()=>{const b=window.__game.bossMode,d=b.drop;
      b.phase='fight';b.layerIndex=7;b.layerPhase='round';b.layerTimeLeft=60;b.timeLeft=900;
      d.running=true;d.started=true;d.timeLeft=60;return 1;})()`);
    await sleep(1200);
    // 房主每帧最多生一个目标，再按 12Hz 广播，给客机多留几秒接收窗口
    let gTargets = 0;
    for (let i = 0; i < 25; i++) {
      gTargets = await guest.ev(`window.__game.bossMode.drop?.targets?.size || 0`);
      if (gTargets > 0) break;
      await sleep(200);
    }
    const hv = await host.j(`(()=>{const g=window.__game,b=g.bossMode,d=b.drop;
      return JSON.stringify({foot:b.footLayer,footOn:b.players.get(g.myId)?.footOn,
        detached:b.players.get(g.myId)?.footDetached,
        isHost:g.isHost,stations:d?.stations?.size||0,targets:d?.targets?.size||0,
        reticle:!!document.querySelector('#tower-drop-reticle'),
        selfRig:g.characterRigs?.get(g.myId)?.root?.visible});})()`);
    const gv = await guest.j(`(()=>{const g=window.__game,b=g.bossMode,d=b.drop;
      return JSON.stringify({foot:b.footLayer,footOn:b.players.get(g.myId)?.footOn,
        detached:b.players.get(g.myId)?.footDetached,
        isHost:g.isHost,stations:d?.stations?.size||0,targets:d?.targets?.size||0,
        reticle:!!document.querySelector('#tower-drop-reticle'),
        selfRig:g.characterRigs?.get(g.myId)?.root?.visible});})()`);
    ok(hv.foot === 7 && gv.foot === 7, '两端都切进第 8 层人物模式', { hv, gv });
    ok(hv.footOn && gv.footOn, '两端本地玩家都在人物状态', { hv, gv });
    ok(hv.stations === 2 && gv.stations === 2, '两端射击台数量一致', { hv, gv });
    ok(hv.reticle && gv.reticle, '两端都有第一人称准星', { hv, gv });
    ok(hv.selfRig === false && gv.selfRig === false, '两端都隐藏自己的角色（第一人称）', { hv, gv });
    ok(gv.targets > 0, `客机收到房主生成的目标（${gv.targets} 个）`, gv);
    // 客机射击 → 房主收到 towerDropSwing 并模拟判定弹
    const shots0 = await host.ev(`window.__game.bossMode.drop?.shotsOf(${JSON.stringify(guestId)}) || 0`);
    const fireRes = await guest.ev(`(()=>{const g=window.__game,d=g.bossMode.drop;
      d.fireCd.delete(g.myId);d.aim.set(0,0);
      const before=d.shotsOf(g.myId);d.fire(g.myId);
      return JSON.stringify({before,after:d.shotsOf(g.myId),aimLock:d.aimLock,run:d.running,started:d.started,left:d.timeLeft});})()`);
    let shots1 = shots0;
    for (let i = 0; i < 20; i++) {
      await sleep(150);
      shots1 = await host.ev(`window.__game.bossMode.drop?.shotsOf(${JSON.stringify(guestId)}) || 0`);
      if (shots1 > shots0) break;
    }
    ok(shots1 > shots0, `客机射击在房主侧记录（${shots0}→${shots1}）`, { shots0, shots1, fireRes });
  });

  console.log('\n[5] 结算：客机拿到同一份分数');
  await run('结算', async () => {
    await Promise.all([forceLayer(host, 9), forceLayer(guest, 9)]);
    await host.ev(`(()=>{const b=window.__game.bossMode;
      b.players.get(${JSON.stringify(hostId)}).score=88;
      b.players.get(${JSON.stringify(guestId)}).score=66;
      window.__game.net.send({t:'towerScore',id:${JSON.stringify(hostId)},s:88});
      window.__game.net.send({t:'towerScore',id:${JSON.stringify(guestId)},s:66});return 1;})()`);
    await sleep(500);
    await guest.ev(`(()=>{const b=window.__game.bossMode;b.finished=false;const prev=b.onEnd;
      window.__endData=null;b.onEnd=(d)=>{window.__endData=d;prev(d);};return 1;})()`);
    await host.ev(`(()=>{const b=window.__game.bossMode;b.finished=false;const prev=b.onEnd;
      window.__endData=null;b.onEnd=(d)=>{window.__endData=d;prev(d);};
      b.phase='end';b.layerIndex=9;b.layerPhase='done';b.endTimer=0.02;
      b.timeLeft=0;b.fightTime=321;return 1;})()`);
    let hd = null, gd = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      hd = await host.j(`JSON.stringify(window.__endData||null)`);
      gd = await guest.j(`JSON.stringify(window.__endData||null)`);
      if (hd && gd) break;
    }
    ok(!!hd && !!gd, '两端都弹出结算数据', { hd: !!hd, gd: !!gd });
    if (hd && gd) {
      const hs = (hd.scores || []).map((s) => [s.id, s.score]).sort();
      const gs = (gd.scores || []).map((s) => [s.id, s.score]).sort();
      ok(JSON.stringify(hs) === JSON.stringify(gs), '结算页两端每人分数一致', { hs, gs });
      ok(gd.score === 66 && hd.score === 88, '结算页自己的分数按本端玩家取', { h: hd.score, g: gd.score });
      ok(hd.winner === gd.winner, '两端冠军一致', { hw: hd.winner, gw: gd.winner });
      ok(hd.elapsed === gd.elapsed && hd.elapsed === 321, '两端用时一致', { he: hd.elapsed, ge: gd.elapsed });
    }
  });

  ok(host.errors.length === 0 && guest.errors.length === 0, '两端无未捕获异常',
    { host: host.errors.slice(0, 3), guest: guest.errors.slice(0, 3) });
  }
  console.log('\n结果: ' + (failures ? `失败 ${failures} 项` : '全部通过'));
} catch (e) {
  console.error('探针异常: ' + (e?.stack || e));
  failures += 1;
} finally {
  host.close(); guest.close();
  try { server.kill(); } catch { /* 关了 */ }
  process.exitCode = failures ? 1 : 0;
}
