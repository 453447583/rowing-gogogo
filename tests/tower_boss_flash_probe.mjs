// 云端天梯第 4 层 · 客机打龙骑士「受击闪现」专项探针
//   node tests/tower_boss_flash_probe.mjs
//
// 现象：加入房间的一方每次打中龙骑士，龙骑士模型会"消失一下又出现"。
// 做法：双客户端进天梯 → 双方都送到第 4 层 → 客机连开 6 炮（真实网络链路），
//       客机端用 rAF 逐帧记录 BOSS 的 group/model 位姿、可见性、动画名与相机，
//       事后扫描"单帧位移 > 0.4m / 可见性翻转 / 动画名突变"的帧，
//       把这些帧前后 3 帧的原始数据打出来定位到底哪一层在动。
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const HTTP_PORT = 3591;
const WS_PORT = 3592;
const BASE = `http://127.0.0.1:${HTTP_PORT}/?ws=${WS_PORT}&towerCinema=0`;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = Date.now();
const CDP_HOST = 9920 + (stamp % 20);
const CDP_GUEST = 9950 + (stamp % 20);
const DECK3 = 54.3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { failures += 1; console.error('  ✗ ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

class Client {
  constructor(label, cdpPort, profile, url) {
    this.label = label; this.cdpPort = cdpPort; this.profile = profile; this.url = url;
    this.seq = 0; this.pending = new Map(); this.errors = []; this.child = null; this.ws = null;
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
      new Promise((_, rej) => setTimeout(() => rej(new Error(`${this.label} cdp timeout: ${method}`)), timeout)),
    ]);
  }
  async ev(expr) {
    const r = await this.cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    return r.result?.value;
  }
  async j(expr) { const raw = await this.ev(expr); return typeof raw === 'string' ? JSON.parse(raw) : raw; }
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
    LEADERBOARD_FILE: path.resolve('.tmp_build/tower_boss_flash.json'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) console.error('[server]', s); });

const host = new Client('房主', CDP_HOST, path.resolve(`D:/3dgame-tmp/browser/flash-host-${stamp}`), BASE);
const guest = new Client('客机', CDP_GUEST, path.resolve(`D:/3dgame-tmp/browser/flash-guest-${stamp}`), BASE);

const setLayer = (c, layer) => c.ev(`(()=>{const g=window.__game,b=g.bossMode,y=${layer === 3 ? DECK3 : 0.4};
  b.phase='fight'; b.timeLeft=900; b.layerIndex=${layer}; b.layerPhase='round'; b.layerTimeLeft=120;
  for(const [id,p] of b.players){p.layer=${layer};p.alive=true;p.invuln=0;p.fallWater=null;
    const bt=b.boats.get(id); if(!bt) continue; bt.skyLayer=${layer}; bt.liftRide=null; bt.skyFall=false;
    bt.diveTargetY=y; bt.vy=0; bt.speed=0; bt.vel.set(0,0);}
  const me=g.localBoat; me.pos.set(0,y,0); me.vel.set(0,0); me.speed=0; me.vy=0; me.liftRide=null; me.skyLayer=${layer}; me.diveTargetY=y;
  return 1;})()`);

try {
  console.log('\n===== 天梯第 4 层 · 客机受击闪现探针 =====');
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch { /* 等 */ }
    await sleep(200);
  }
  await Promise.all([host.launch(), guest.launch()]);
  const tokenHost = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '闪现房主A');
  const tokenGuest = await ensureTestAccount(`http://127.0.0.1:${HTTP_PORT}`, '闪现客机B');
  for (const [c, token, name] of [[host, tokenHost, '闪现房主A'], [guest, tokenGuest, '闪现客机B']]) {
    await c.ev(`localStorage.setItem('rr-name',${JSON.stringify(name)});localStorage.setItem('rr-account-token',${JSON.stringify(token)});1`);
    await c.ev(`location.reload();1`);
    await sleep(2400);
  }

  for (const c of [host, guest]) {
    await c.waitFor(`!!document.querySelector('#btn-host') || !!document.querySelector('#btn-join')`, '主菜单就绪', 120);
  }
  await host.ev(`document.querySelector('#btn-host').click();1`);
  await guest.ev(`document.querySelector('#btn-join').click();1`);
  await guest.waitFor(`!document.querySelector('#dlg-join')?.classList.contains('hidden')`, '加入对话框');
  await guest.ev(`(()=>{document.querySelector('#input-host').value='127.0.0.1';document.querySelector('#btn-join-go').click();return 1;})()`);
  const inLobby = `!document.querySelector('#lobby')?.classList.contains('hidden')`;
  await host.waitFor(inLobby, '房主进大厅');
  await guest.waitFor(inLobby, '客机进大厅');

  await host.ev(`document.querySelector('#btn-lobby-mode').click();1`);
  await host.waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, '模式抽屉');
  await host.ev(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click();1`);
  await host.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  await sleep(300);
  for (const [c, boat] of [[host, 'titan'], [guest, 'rower']]) {
    await c.ev(`document.querySelector('#btn-lobby-boat').click();1`);
    await c.waitFor(`!!document.querySelector('#lobby-pick-body [data-boat="${boat}"]')`, '选艇抽屉');
    await c.ev(`document.querySelector('#lobby-pick-body [data-boat="${boat}"]').click();1`);
    await c.ev(`document.querySelector('#btn-lobby-pick-close')?.click();1`);
  }
  await guest.ev(`document.querySelector('#btn-lobby-ready').click();1`);
  await sleep(400);
  await host.ev(`document.querySelector('#btn-start-race').click();1`);
  await host.waitFor(`!!window.__game?.bossMode`, '房主天梯控制器');
  await guest.waitFor(`!!window.__game?.bossMode`, '客机天梯控制器');
  const hostId = await host.ev(`window.__game.myId`);
  const guestId = await guest.ev(`window.__game.myId`);
  console.log('  房主', hostId, '客机', guestId);

  await host.ev(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0.05;b.phase='countdown';
    document.getElementById('tower-intro')?.remove();document.body.classList.remove('intro-on');return 1;})()`);
  await host.waitFor(`window.__game.bossMode.layerPhase==='round'`, '第 1 层开赛');
  await guest.waitFor(`window.__game.bossMode.layerPhase==='round'`, '客机同步第 1 层');

  // 两端送到第 4 层
  await Promise.all([setLayer(host, 3), setLayer(guest, 3)]);
  await sleep(600);
  // 房主把 BOSS 拉出来；客机靠 entries 懒创建
  await host.ev(`(()=>{const b=window.__game.bossMode.bossRush;b.running=true;b.started=true;b.update(0.02,[
    ...[...window.__game.bossMode.boats].map(([id,bt])=>({id,boat:bt}))]);return !!b.boss;})()`);
  await sleep(900);
  const bossPos = await host.j(`(()=>{const b=window.__game.bossMode.bossRush.boss;
    return b?JSON.stringify({x:b.pos.x,z:b.pos.z,hp:b.hp,ready:b.ready}):'null';})()`);
  ok(!!bossPos, '房主侧龙骑士已生成', bossPos);
  if (!bossPos) throw new Error('BOSS 未生成');
  await guest.waitFor(`!!window.__game.bossMode.bossRush.boss`, '客机侧龙骑士已生成');
  ok(await guest.ev(`!!window.__game.bossMode.bossRush.boss.netTarget`), '客机开始跟随房主快照');

  // 客机停到 BOSS 前方 12m
  await guest.ev(`(()=>{const g=window.__game,b=g.bossMode.bossRush,bt=g.localBoat;
    bt.pos.set(${bossPos.x}+12,${DECK3},${bossPos.z}); bt.vel.set(0,0); bt.speed=0; bt.vy=0;
    b.running=true; b.started=true; return 1;})()`);
  await sleep(400);

  // 客机逐帧采样
  await guest.ev(`(()=>{
    window.__samples=[]; window.__sampleErr=null;
    const g=window.__game;
    const num=(v)=>typeof v==='number'?+v.toFixed(3):null;
    const tick=()=>{
      try{
        const b=g.bossMode?.bossRush?.boss;
        if(b&&b.group&&b.group.position){
          const p=b.group.position;
          const mp=b.model&&b.model.position?b.model.position:null;
          const ms=b.model&&b.model.scale?b.model.scale.x:null;
          const snaps=b.netSnaps||[];
          window.__samples.push({
            t:num(performance.now()),
            gx:num(p.x), gy:num(p.y), gz:num(p.z),
            px:num(b.pos.x), pz:num(b.pos.z),
            nc:num(b.netClock), sn:snaps.length,
            s0:snaps[0]?[num(snaps[0].t),num(snaps[0].x),num(snaps[0].z)]:null,
            s1:snaps[1]?[num(snaps[1].t),num(snaps[1].x),num(snaps[1].z)]:null,
            my:mp?num(mp.y):null, ms:num(ms),
            gv:b.group.visible?1:0, mv:(b.model&&b.model.visible)?1:0,
            hf:num(b.hitFlash), rdy:b.ready?1:0, st:String(b.state||''),
            an:String(b.animName||''), hop:num(b.hopY),
            camY:num(g.camera.position.y),
          });
        }
      }catch(e){ if(!window.__sampleErr) window.__sampleErr=String(e); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return 1;})()`);

  // 连开 6 炮，每炮间隔 700ms（客机只本地发特效 + 上报，受击表现由房主权威）
  const fires = [];
  for (let i = 0; i < 6; i++) {
    const fired = await guest.ev(`(()=>{const g=window.__game,b=g.bossMode.bossRush;
      b.cannonCd.set(g.myId,0); b.elapsed+=1;
      const bt=b.boats.get(g.myId);
      const d=bt&&b.boss?Math.hypot(b.boss.pos.x-bt.pos.x,b.boss.pos.z-bt.pos.z):-1;
      const r=b.fireCannon()?1:0;
      return JSON.stringify({r,d:+d.toFixed(1),el:+b.elapsed.toFixed(1)});})()`);
    fires.push(JSON.parse(fired));
    await sleep(700);
  }
  console.log('  开炮结果:', JSON.stringify(fires));
  await sleep(500);
  const hostDmg = await host.ev(`(window.__game.bossMode.bossRush.damageBy.get(${JSON.stringify(guestId)})||0)`);
  console.log('  房主侧客机累计伤害:', hostDmg);

  const samples = await guest.j(`JSON.stringify(window.__samples||[])`);
  console.log(`  采样 ${samples.length} 帧`);
  ok(samples.length > 60, `客机逐帧采样有效（${samples.length} 帧）`, samples.length);

  // 分析：单帧 group 位移、可见性翻转、动画名突变
  const jumps = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    const d = Math.hypot(b.gx - a.gx, b.gy - a.gy, b.gz - a.gz);
    if (d > 0.4) jumps.push({ i, kind: 'group-jump', d: +d.toFixed(2) });
    if (b.gv !== a.gv) jumps.push({ i, kind: 'group-visible', v: b.gv });
    if (b.mv !== a.mv) jumps.push({ i, kind: 'model-visible', v: b.mv });
    if (b.rdy !== a.rdy) jumps.push({ i, kind: 'ready', v: b.rdy });
  }
  const anims = [...new Set(samples.map((s) => s.an))];
  console.log('  出场动画序列:', anims.join(' → '));
  console.log('  异常帧:', jumps.length ? JSON.stringify(jumps.slice(0, 10)) : '无');
  for (const j of jumps.slice(0, 3)) {
    console.log(`  --- 异常帧 ${j.i} (${j.kind}) 前后 ---`);
    for (const s of samples.slice(Math.max(0, j.i - 2), j.i + 3)) console.log('   ', JSON.stringify(s));
  }
  ok(jumps.filter((j) => j.kind !== 'ready').length === 0,
    '客机端 BOSS 无单帧位移/可见性翻转', jumps.slice(0, 6));

  const hostAnims = await host.j(`(()=>{const b=window.__game.bossMode.bossRush.boss;
    return JSON.stringify({an:b.animName,hf:+b.hitFlash.toFixed(2),hp:b.hp,pos:[+b.pos.x.toFixed(2),+b.pos.z.toFixed(2)]});})()`);
  console.log('  房主侧 BOSS 状态:', JSON.stringify(hostAnims));
  const guestHp = await guest.ev(`window.__game.bossMode.bossRush.boss.hp`);
  console.log('  客机侧 BOSS 血量:', guestHp);
  console.log('  页面异常:', host.errors.length + guest.errors.length ? JSON.stringify([...host.errors, ...guest.errors].slice(0, 3)) : '无');
} catch (e) {
  failures += 1;
  console.error('\n探针异常:', e?.stack || String(e));
} finally {
  host.close(); guest.close();
  try { server.kill(); } catch { /* 关了 */ }
  console.log(failures ? `\n===== 失败 ${failures} 项 =====\n` : '\n===== 全部通过 =====\n');
  process.exit(failures ? 1 : 0);
}
