// 局域网双开互见探针：验证房主↔客机在赛艇形态与角色战斗形态下都能看到对方
//   node tests/lan_visibility_probe.mjs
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
  constructor(label, cdpPort, profile, url) {
    Object.assign(this, { label, cdpPort, profile, url, seq: 0, pending: new Map() });
  }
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
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || '';
        // 无头 WebGL 的 Effekseer 重载噪声与联机同步无关，不放进验收输出。
        if (!/texImage2D|Effekseer/i.test(d)) console.error(`[${this.label}异常]`, d);
      }
    });
    await this.cdp('Page.enable'); await this.cdp('Runtime.enable');
  }
  cdp(method, params = {}) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return Promise.race([
      new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej })),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`${this.label} cdp timeout ${method}`)), 120000)),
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
  close() { try { this.ws?.close(); } catch { /* */ } try { this.child?.kill(); } catch { /* */ } }
}

const server = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT),
    LEADERBOARD_FILE: path.resolve('.tmp_build/lan_visibility.json') },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) console.error('[server]', s); });
process.on('exit', () => { try { server.kill(); } catch { /* */ } });

const BASE = (host) => `http://${host}:${HTTP_PORT}/?ws=${WS_PORT}&towerCinema=0&raceIntro=0`;
const host = new Client('房主', 9910 + (stamp % 30), path.resolve(`D:/3dgame-tmp/browser/vis-host-${stamp}`), BASE('localhost'));
const guest = new Client('客机', 9950 + (stamp % 30), path.resolve(`D:/3dgame-tmp/browser/vis-guest-${stamp}`), BASE('127.0.0.1'));

// 采集一端的互见快照
const SNAP = `(() => {
  const g = window.__game;
  if (!g) return { err: 'no game' };
  const me = g.myId;
  const boats = {};
  for (const [id, b] of g.boats) {
    boats[id] = {
      pos: { x: +(b.pos?.x ?? 0).toFixed(2), z: +(b.pos?.z ?? 0).toFixed(2) },
      visible: b.group ? b.group.visible : null,
      isLocal: b.isLocal === true,
      isAi: b.isAi === true,
      remoteT: b.remoteTimeline ? b.remoteTimeline.length : (b._replay?.length ?? null),
    };
  }
  const bm = g.bossMode;
  let party = null;
  if (bm) {
    party = {};
    for (const [id, p] of bm.players) {
      party[id] = {
        onFoot: !!p.onFoot, alive: p.alive,
        pos: p.footPos ? { x: +(p.footPos.x ?? 0).toFixed(2), z: +(p.footPos.z ?? 0).toFixed(2) } : null,
        netTarget: p.footNetTarget ? { x: +p.footNetTarget.x.toFixed(2), z: +p.footNetTarget.z.toFixed(2) } : null,
        hp: Math.round(p.hp || 0),
        remoteCast: p.remoteCast ? { id: p.remoteCast.id, clip: p.remoteCast.clip } : null,
      };
    }
  }
  const rigs = {};
  for (const [id, r] of g.characterRigs || []) {
    rigs[id] = { loaded: !!r.loaded, visible: r.root ? r.root.visible : null,
      slot: r.slot || null, key: r.currentKey || null };
  }
  return { me, isHost: g.isHost, phase: g.phase, bossPhase: bm?.phase || null,
    boatKeys: [...g.boats.keys()], boats, party, rigs,
    bossHp: bm?.boss ? Math.round(bm.boss.hp) : null,
    teamUlt: bm ? { armed: !!bm.teamUltArmed, fired: !!bm.teamUltFired,
      cd: +(bm.teamUltCd || 0).toFixed(1), combo: Math.round(bm.comboCharge || 0) } : null };
})()`;

try {
  console.log('\n===== 局域网双开互见探针 =====');
  for (let i = 0; i < 120; i++) { try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch { /* */ } await sleep(200); }
  await Promise.all([host.launch(), guest.launch()]);
  const tag = String(stamp).slice(-4);
  const nameH = `能房${tag}`, nameG = `能客${tag}`;
  const tH = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, nameH);
  const tG = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, nameG);
  if (!tH || !tG) throw new Error('测试账号失败');
  for (const [c, token, name] of [[host, tH, nameH], [guest, tG, nameG]]) {
    await c.ev(`localStorage.setItem('rr-name',${JSON.stringify(name)});localStorage.setItem('rr-account-token',${JSON.stringify(token)});1`);
    await c.ev(`location.reload();1`); await sleep(2400);
    await c.waitFor(`!!document.querySelector('#btn-host')`, '主菜单');
  }
  let entered = false;
  for (let attempt = 0; attempt < 3 && !entered; attempt++) {
    try {
      await host.ev(`document.querySelector('#btn-host')?.click();1`);
      await guest.ev(`document.querySelector('#btn-join')?.click();1`);
      await guest.waitFor(`!document.querySelector('#dlg-join')?.classList.contains('hidden')`, '加入框', 25);
      entered = true;
    } catch {
      for (const c of [host, guest]) { await c.ev(`location.reload();1`); }
      await sleep(2200);
      for (const c of [host, guest]) await c.waitFor(`!!document.querySelector('#btn-host')`, '重载主菜单', 60);
    }
  }
  await guest.ev(`(()=>{document.querySelector('#input-host').value='127.0.0.1';document.querySelector('#btn-join-go').click();return 1;})()`);
  await host.waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, '房主大厅');
  await guest.waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, '客机大厅');

  // 选 BOSS 模式
  await host.ev(`document.querySelector('#btn-lobby-mode').click();1`);
  const modeSel = '#lobby-pick-body .lp-boss-card[data-mode="boss"]:not([data-variant])';
  await host.waitFor(`!!document.querySelector('${modeSel}')`, '模式抽屉');
  await host.ev(`document.querySelector('${modeSel}').click();1`);
  await host.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await sleep(300);
  // 两端各选一艘不同的赛艇（否则房主开赛被"对方没选艇"拦下）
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
  const started = await host.ev(`(()=>{const b=document.querySelector('#btn-start-race');if(!b||b.disabled)return 'blocked';b.click();return 'ok';})()`);
  ok(started === 'ok', '房主开赛', started);
  try {
    await host.waitFor(`!!window.__game?.localBoat`, '房主进入比赛', 220);
  } catch (e) {
    console.log('房主诊断', JSON.stringify(await host.j(`({ hasGame: !!window.__game, phase: window.__game?.phase, screen: document.querySelector('#hud')?.classList.contains('hidden'), toast: document.querySelector('#toast')?.textContent, raceMsg: document.querySelector('#race-msg')?.textContent })`)));
    throw e;
  }
  await guest.waitFor(`!!window.__game?.localBoat`, '客机进入比赛', 220);
  await sleep(2500);

  const hostId = await host.ev(`window.__game.myId`);
  const guestId = await guest.ev(`window.__game.myId`);
  console.log('hostId =', hostId, ' guestId =', guestId);

  // ---- 赛艇形态互见 ----
  const hs = await host.j(SNAP);
  const gs = await guest.j(SNAP);
  console.log('房主 boats =', JSON.stringify(hs.boats));
  console.log('客机 boats =', JSON.stringify(gs.boats));

  ok(hs.boatKeys.includes(guestId), '房主 boats 含客机', hs.boatKeys);
  ok(gs.boatKeys.includes(hostId), '客机 boats 含房主', gs.boatKeys);
  const hb = hs.boats[guestId];
  const gb = gs.boats[hostId];
  ok(hb && hb.visible !== false, '房主端客机船可见', hb);
  ok(gb && gb.visible !== false, '客机端房主船可见', gb);
  // 位置应非出生点相同（各自动过）：两头看到对方位置应一致
  if (hb && gb) {
    const guestLocal = gs.boats?.[guestId]?.pos;
    const d = Math.hypot(hb.pos.x - guestLocal.x, hb.pos.z - guestLocal.z);
    ok(d < 3, '两端看到的客机赛艇位置一致', { hostView: hb.pos, guestView: guestLocal, d });
  }

  // ---- 角色战斗形态：两端都下车 ----
  // 这里直接把本地 player 置成 onFoot，让 #updateOnFoot 的真实 10Hz 上报链路运行；
  // 房主端收到 bossFootState 后会建出客机角色并隐藏客机赛艇。
  for (const [c, id] of [[host, hostId], [guest, guestId]]) {
    await c.ev(`(()=>{ const g=window.__game,bm=g.bossMode; bm.phase='fight';
      const p=bm.players.get('${id}'); p.onFoot=true;
      p.footPos={x:g.localBoat.pos.x+3,y:0,z:g.localBoat.pos.z+3}; p.footY=0;
      p.footHeading=0; p.footVy=0;
      return 1; })()`);
  }
  await sleep(2200);
  const hs2 = await host.j(SNAP);
  const gs2 = await guest.j(SNAP);
  console.log('房主 party(下车后) =', JSON.stringify(hs2.party));
  console.log('客机 party(下车后) =', JSON.stringify(gs2.party));
  const hp = hs2.party?.[guestId];
  const gp = gs2.party?.[hostId];
  ok(hp && hp.onFoot === true, '房主端看到客机已下车', hp);
  ok(gp && gp.onFoot === true, '客机端看到房主已下车', gp);
  ok(hs2.rigs?.[guestId]?.loaded === true, '房主端客机角色 rig 已加载', hs2.rigs?.[guestId]);
  ok(gs2.rigs?.[hostId]?.loaded === true, '客机端房主角色 rig 已加载', gs2.rigs?.[hostId]);
  ok(hs2.boats?.[guestId]?.visible === false, '房主端隐藏客机赛艇', hs2.boats?.[guestId]);
  ok(gs2.boats?.[hostId]?.visible === false, '客机端隐藏房主赛艇', gs2.boats?.[hostId]);
  if (hp && gp) {
    const guestLocal = gs2.party?.[guestId]?.pos;
    const d = Math.hypot(hp.netTarget.x - guestLocal.x, hp.netTarget.z - guestLocal.z);
    ok(d < 3, '两端看到的客机角色位置一致', { hostView: hp.netTarget, guestView: guestLocal, d });
  }

  // ---- 技能动作双向同步：heroCast 必须能穿过服务端白名单 ----
  for (const c of [host, guest]) {
    await c.ev(`(()=>{const bm=window.__game.bossMode,orig=bm.handleNet.bind(bm);
      window.__heroApplied=[];bm.handleNet=(m)=>{orig(m);if(m.t==='heroCast'&&m.by!==window.__game.myId){
        window.__heroApplied.push({by:m.by,clip:m.clip,key:bm.charRigs.get(m.by)?.currentKey||null,cast:!!bm.players.get(m.by)?.remoteCast});}};return 1;})()`);
  }
  await guest.ev(`(()=>{const g=window.__game,bm=g.bossMode,p=bm.players.get(g.myId);
    bm.net.send({t:'heroCast',by:g.myId,id:'footJ',clip:'attack2',style:'melee',kind:'sword',
      multi:1,color:0x9fe8ff,dx:1,dz:0,dist:5,bx:bm.boss?.pos?.x||0,bz:bm.boss?.pos?.z||0,
      hx:p.footPos.x,hy:p.footY||0,hz:p.footPos.z,hh:p.footHeading||0,plain:1});return 1;})()`);
  await host.ev(`(()=>{const g=window.__game,bm=g.bossMode,p=bm.players.get(g.myId);
    bm.net.send({t:'heroCast',by:g.myId,id:'footK',clip:'attack3',style:'melee',kind:'sword',
      multi:1,color:0xffd166,dx:1,dz:0,dist:6,bx:bm.boss?.pos?.x||0,bz:bm.boss?.pos?.z||0,
      hx:p.footPos.x,hy:p.footY||0,hz:p.footPos.z,hh:p.footHeading||0,plain:1});return 1;})()`);
  await sleep(500);
  const hsApplied = await host.j(`window.__heroApplied||[]`);
  const gsApplied = await guest.j(`window.__heroApplied||[]`);
  const hsCast = await host.j(SNAP);
  const gsCast = await guest.j(SNAP);
  ok(hsApplied.some((e) => e.by === guestId && e.clip === 'attack2' && (e.key === 'attack2' || e.cast)),
    '房主端播放客机技能动作', { applied: hsApplied, rig: hsCast.rigs?.[guestId] });
  ok(gsApplied.some((e) => e.by === hostId && e.clip === 'attack3' && (e.key === 'attack3' || e.cast)),
    '客机端播放房主技能动作', { applied: gsApplied, rig: gsCast.rigs?.[hostId] });

  // ---- 协同闸门：客机满、房主不满 → 房主拒绝，任何端都不 fire ----
  await host.ev(`(()=>{const bm=window.__game.bossMode,p=bm.players.get(window.__game.myId);
    bm.comboPinT=0;bm.comboCharge=0;p.footPos.x=500;p.footPos.z=500;return 1;})()`);
  await guest.ev(`(()=>{const bm=window.__game.bossMode;bm.comboPinT=30;bm.comboCharge=100;return 1;})()`);
  await sleep(1300);
  const hpBefore = (await host.j(SNAP)).bossHp;
  await guest.ev(`(()=>{const bm=window.__game.bossMode;bm.net.send({t:'bossTeamUlt',op:'request',by:window.__game.myId});return 1;})()`);
  await sleep(600);
  const hNeg = await host.j(SNAP);
  const gNeg = await guest.j(SNAP);
  ok(hNeg.teamUlt?.fired === false && hNeg.teamUlt?.armed === false, '房主未满时不启动窗口', hNeg.teamUlt);
  ok(gNeg.teamUlt?.fired === false, '房主未满时客机不能自行 fire', gNeg.teamUlt);
  ok(hNeg.bossHp === hpBefore, '拒绝后 BOSS 不掉血', { before: hpBefore, after: hNeg.bossHp });

  // ---- 协同闸门：全队满 → 房主统一 fire，两端同步演出并只扣一次血 ----
  await host.ev(`(()=>{const bm=window.__game.bossMode;bm.comboPinT=30;bm.comboCharge=100;return 1;})()`);
  await sleep(1200);
  const hpBeforeFire = (await host.j(SNAP)).bossHp;
  await guest.ev(`(()=>{const bm=window.__game.bossMode;bm.net.send({t:'bossTeamUlt',op:'request',by:window.__game.myId});return 1;})()`);
  await host.waitFor(`window.__game.bossMode.teamUltFired===true`, '房主统一 fire', 40);
  await guest.waitFor(`window.__game.bossMode.teamUltFired===true`, '客机收到 fire', 40);
  const hFire = await host.j(SNAP);
  const gFire = await guest.j(SNAP);
  ok(hFire.teamUlt?.fired === true, '全队满后房主 fire', hFire.teamUlt);
  ok(gFire.teamUlt?.fired === true, '客机收到 fire 并进入演出', gFire.teamUlt);
  ok(hFire.bossHp < hpBeforeFire, '房主权威结算一次 BOSS 掉血', { before: hpBeforeFire, after: hFire.bossHp });

  // ---- 重点切换：房主回赛艇、客机仍在角色形态 ----
  await host.ev(`(()=>{const g=window.__game,bm=g.bossMode,p=bm.players.get(g.myId);
    p.onFoot=false;p.footNetTarget=null;p.boat.setVisible(true);return 1;})()`);
  await sleep(1600);
  const hs3 = await host.j(SNAP);
  const gs3 = await guest.j(SNAP);
  ok(hs3.party?.[guestId]?.onFoot === true, '房主仍能看到客机角色（一侧船一侧人）', hs3.party?.[guestId]);
  ok(hs3.boats?.[guestId]?.visible === false, '房主端客机赛艇仍隐藏', hs3.boats?.[guestId]);
  ok(gs3.party?.[hostId]?.onFoot === false, '客机看到房主已回赛艇', gs3.party?.[hostId]);
  ok(gs3.boats?.[hostId]?.visible === true, '客机端房主赛艇已恢复可见', gs3.boats?.[hostId]);
  const gLocal = gs3.party?.[guestId]?.pos;
  const hGuest = hs3.party?.[guestId]?.netTarget;
  if (gLocal && hGuest) {
    const d = Math.hypot(gLocal.x - hGuest.x, gLocal.z - hGuest.z);
    ok(d < 3, '一侧船一侧人时客机角色位置仍实时一致', { guestView: gLocal, hostView: hGuest, d });
  }

  console.log(`\n结果：${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
} catch (e) {
  console.error('ERR', e.message);
  failures++;
} finally {
  host.close(); guest.close();
}
process.exit(failures ? 1 : 0);
