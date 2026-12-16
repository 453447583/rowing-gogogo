// BOSS 全状态跨端同步验收（2026-12-06）
//   node tests/boss_fullsync_probe.mjs
// 覆盖：状态快照全字段 / 冰箭毒箭状态上报 / 远端附着特效重建 /
//       药师光束附层同步 / 远端 rig 延迟加载后补挂武器。
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/boss-fullsync-' + Date.now());
const cdpPort = 9990 + Math.floor(Math.random() * 10);
const httpPort = 18000 + Math.floor(Math.random() * 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  env: { ...process.env, PORT: String(httpPort) }, stdio: 'ignore',
});
let child, ws;
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra ?? ''); }
};

try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch(`http://127.0.0.1:${httpPort}/`)).ok; } catch {}
    if (!ready) await sleep(200);
  }
  if (!ready) throw new Error('静态服务未就绪');

  const src = fs.readFileSync(path.resolve('src/game/BossMode.js'), 'utf8');

  // ① 状态快照必须带齐全部权威字段
  const syncIdx = src.indexOf('#sendSync(dt) {');
  const sendSyncSrc = src.slice(syncIdx, syncIdx + 4000);
  const statusBlock = sendSyncSrc.match(/status: \{([\s\S]*?)\r?\n      \},/)?.[1] || '';
  for (const key of ['slow', 'blind', 'confuse', 'silence', 'reverse', 'vulnerable',
    'frozen', 'poison', 'heavyWound', 'launch', 'root', 'bubble']) {
    ok(statusBlock.includes(`${key}:`), `bossState.status 下发 ${key}`);
  }
  ok(/hitStatus\.freeze\s*=\s*(?:skill\.freeze|freezeDur)/.test(src)
    && /if \(skill\.dotDps\) hitStatus\.poison/.test(src),
    '冰箭/毒箭状态随 bossHit 上报房主');
  ok(/const hitFreeze = Math\.max\(hit\.freeze[\s\S]{0,120}this\.#freezeBoss\(hitFreeze\)/.test(src),
    '房主收到上报后重播冰壳');

  // ② 远端附着特效 / 武器 / 附层特效
  ok(/#replayBossStatusFx\(msg\.bossFx\)/.test(src), '远端箭矢命中重建冰柱毒雾');
  ok(/fxExtras: opts\.fxExtras \|\| null/.test(src)
    && /msg\.fxExtras\[1\]/.test(src), '药师光束三层附层特效随 heroCast 同步');
  ok(/this\.#ensureFootRig\(p, this\.charRigs\.get\(p\.id\)\)/.test(src)
    && /#attachHeroWeapon\(p, rig\)/.test(src), '远端 rig 延迟加载后幂等补挂武器');
  ok(!/status: 'poison'/.test(src), 'DoT 状态字段不再是字符串');

  // ③ 赛艇阶段瞬时命中演出同步
  const serverSrc = fs.readFileSync(path.resolve('server/server.js'), 'utf8');
  const gameSrc = fs.readFileSync(path.resolve('src/game/Game.js'), 'utf8');
  ok(/\n\s*'bossHitFx',/.test(serverSrc) && /\n\s*'bossHitFx',/.test(gameSrc),
    'bossHitFx 同时进入服务端与客户端白名单');
  ok(/#broadcastHitFx\(/.test(src) && /#handleHitFx\(msg\)/.test(src)
    && /msg\.t === 'bossHitFx'/.test(src), '命中演出收发链路完整');
  ok(/this\.#broadcastHitFx\(\{\s*\r?\n\s*x, y: 1\.5, z,[\s\S]{0,400}dmg: dealt/.test(src),
    '主炮命中广播火星与飘字');
  ok(/fx: hitFx, fxScale,[\s\S]{0,300}shake, stop,[\s\S]{0,120}dmg: dealt/.test(src),
    '道具命中广播命中特效/震屏/顿帧/飘字');

  const token = await ensureTestAccount('http://127.0.0.1:3000', '全同步探针', 'sail123456');
  if (!token) throw new Error('拿不到测试账号 token');

  child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--window-size=1280,720', '--force-device-scale-factor=1',
    `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await sleep(200);
  }
  if (!tabs) throw new Error('CDP 未就绪');
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      m.error ? q.rej(new Error(m.error.message)) : q.res(m.result);
    }
  });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => pending.set(id, { res, rej }));
  };
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(async()=>{try{return (${expr});}catch(e){return {err:e.message}}})()`,
      awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || '').slice(0, 600));
    return r.result?.value;
  };
  const waitFor = async (expr, label, ms = 60000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) {
      last = await ev(expr);
      if (last === true || last === 'true') return true;
      await sleep(250);
    }
    throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
  };

  await waitFor(`typeof document.querySelector('#btn-entry-solo')?.onclick === 'function' || typeof document.querySelector('#btn-solo')?.onclick === 'function'`, '主菜单');
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '全同步探针', token }) });
  await cdp('Page.reload', { ignoreCache: true });
  await sleep(1500);
  await waitFor(`typeof document.querySelector('#btn-entry-solo')?.onclick === 'function' || typeof document.querySelector('#btn-solo')?.onclick === 'function'`, '主菜单(重载)');
  await ev(`(() => { (document.querySelector('#btn-entry-solo') || document.querySelector('#btn-solo'))?.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('#lobby') && !document.querySelector('#lobby').classList.contains('hidden')`, '大厅');
  await ev(`(() => { document.querySelector('#btn-lobby-mode')?.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="boss"]')`, '模式抽屉');
  await ev(`(() => { const c = document.querySelector('#lobby-pick-body [data-mode="boss"]:not([data-variant])') || document.querySelector('#lobby-pick-body [data-mode="boss"]'); if (c) c.click(); return 1; })()`);
  await ev(`(() => { document.querySelector('#btn-lobby-pick-close')?.click(); return 1; })()`);
  await sleep(200);
  await ev(`(() => { document.querySelector('#btn-start-race')?.click(); return 1; })()`);
  await waitFor(`!!window.__game?.bossMode?.boss?.ready`, 'BOSS 模型加载');
  ok(true, 'BOSS 模式启动');

  // 运行时：客机收到 bossState.status 后，全部字段写入权威表
  const stateApply = await ev(`(() => {
    const bm = window.__game.bossMode;
    const b = bm.boss;
    const keepHost = bm.isHost, keep = { ...bm.bossStatus };
    try {
      bm.isHost = false;
      bm.handleNet({ t:'bossState', stage:1, phase:'fight', hp:1,
        x:b.pos.x, z:b.pos.z, h:0, dead:false,
        status:{ slow:1.5, blind:1.1, confuse:0.8, silence:1.2, reverse:0.6,
          vulnerable:2, frozen:2.4, poison:3, heavyWound:2.8, launch:1.4, root:2.2, bubble:1.9 } });
      return { ...bm.bossStatus };
    } finally {
      bm.isHost = keepHost;
      Object.assign(bm.bossStatus, keep);
    }
  })()`);
  ok(!stateApply.err && ['slow', 'blind', 'confuse', 'silence', 'reverse',
    'vulnerable', 'frozen', 'poison', 'heavyWound', 'launch', 'root', 'bubble']
    .every((k) => (stateApply[k] || 0) > 0), '客机应用全部 12 项 BOSS 状态', stateApply?.err || stateApply);

  // 运行时：房主收到客机上报的冰箭状态后本体也进冰壳
  const freezeApply = await ev(`(() => {
    const bm = window.__game.bossMode;
    const b = bm.boss;
    const keep = { host: bm.isHost, frozenT: b.frozenT, root: bm.bossStatus.root,
      silence: bm.bossStatus.silence, frozen: bm.bossStatus.frozen };
    try {
      bm.isHost = true; b.frozenT = 0; b.dead = false;
      bm.handleNet({ t:'bossHit', from:'p2', hits:[{ id:'boss', dmg:1,
        status:{ freeze:2.4, frozen:2.4, root:2.4, silence:2.4 } }] });
      return { frozenT:+b.frozenT.toFixed(2), root:bm.bossStatus.root,
        silence:bm.bossStatus.silence, frozen:bm.bossStatus.frozen };
    } finally {
      bm.isHost = keep.host; b.frozenT = keep.frozenT;
      bm.bossStatus.root = keep.root; bm.bossStatus.silence = keep.silence;
      bm.bossStatus.frozen = keep.frozen;
    }
  })()`);
  ok(!freezeApply.err && freezeApply.frozenT > 0 && freezeApply.root >= 2.4
    && freezeApply.silence >= 2.4 && freezeApply.frozen >= 2.4,
    '房主重播客机冰箭：冰壳 + 定身 + 沉默 + 冰封状态', freezeApply?.err || freezeApply);

  // 运行时：命中演出消息在所有端重建，发送者自己的回显不再重复播
  const hitFxApply = await ev(`(() => {
    const bm = window.__game.bossMode;
    const calls = { fx: [], burst: 0, dmg: [] };
    const oldFx = bm.fx.play, oldSparks = bm.skillFx.sparks, oldDmg = bm.dmgFx;
    try {
      bm.fx.play = (name) => { calls.fx.push(name); };
      bm.skillFx.sparks = () => { calls.burst++; };
      bm.dmgFx = { spawn: (o) => { calls.dmg.push(o.value); } };
      bm.shake = 0; bm.hitStop = 0;
      bm.handleNet({ t:'bossHitFx', by:'other', x:1, y:2, z:3,
        fx:'explosion', fxScale:1.2,
        extras:[{ fx:'fxWaterImpact', dy:-0.4, scale:0.9 }],
        bursts:[{ color:0xff0000, scale:1 }],
        shake:0.5, stop:0.06, dmg:123, crit:true, dmgY:4 });
      const beforeMine = calls.fx.length;
      bm.handleNet({ t:'bossHitFx', by:bm.myId, x:1, y:2, z:3, fx:'hit' });
      return { ...calls, shake:bm.shake, stop:bm.hitStop,
        afterMine:calls.fx.length - beforeMine };
    } finally {
      bm.fx.play = oldFx; bm.skillFx.sparks = oldSparks; bm.dmgFx = oldDmg;
    }
  })()`);
  ok(!hitFxApply.err && hitFxApply.fx.includes('explosion')
    && hitFxApply.fx.includes('fxWaterImpact') && hitFxApply.burst === 1
    && hitFxApply.shake >= 0.5 && hitFxApply.stop >= 0.06
    && hitFxApply.dmg.includes(123) && hitFxApply.afterMine === 0,
    '命中演出全端重建且发送者回显不重复', hitFxApply?.err || hitFxApply);

  console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
} catch (err) {
  failures++;
  console.error('ERROR', err?.stack || err);
} finally {
  try { ws?.close(); } catch {}
  try { child?.kill(); } catch {}
  try { server?.kill(); } catch {}
}
process.exit(failures ? 1 : 0);
