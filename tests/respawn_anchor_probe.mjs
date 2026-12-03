// QQ 飞车 / 跑跑卡丁车式复位验收：8 张地图，弹射飞远后复位不得超前。
//
// 跑法：
//   node tests/respawn_anchor_probe.mjs
//   WB_URL=http://127.0.0.1:5210/ node tests/respawn_anchor_probe.mjs
//
// 前置：静态服务在 5210（node .tmp_build/_static_dist.mjs，serve dist），
//      账号服务在 3000（探针账号门，见 tests/_account.mjs）。
//
// 断言（每张图）：
//   1. 正常行驶时 trackAnchor 会被写入
//   2. 腾空飞行期间锚点不被覆盖（停在起跳前最后一帧）
//   3. R 键复位回到锚点，不是落点的 2D 最近点
//   4. 飞行途中偷跑的门号 / 圈数一起退回锚点值（不吞进度、不往前送）
//   5. 复位后速度 0，位置仍在赛道走廊内
//   6. openTrack 地图的掉落复位走同一套锚点
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
// 无头配置目录一律写在项目外：写进项目会残留几十 GB 并拖死文件监听
const profile = path.resolve(`D:/3dgame-tmp/browser/respawn-anchor-${stamp}`);
const port = 10000 + (Number(stamp.slice(-4)) % 2000);
const url = process.env.WB_URL || 'http://127.0.0.1:5210/';
const authBase = process.env.WB_AUTH || 'http://127.0.0.1:3000/';
const MAPS = (process.env.MAPS || 'canyon,lake,ocean,palace,tide,strait,baked,magma')
  .split(',').map((s) => s.trim()).filter(Boolean);

const child = spawn(edge, [
  '--headless', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1280x720', url,
], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map();
function cdp(method, params = {}, timeout = 120000) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`cdp timeout: ${method}`)); }, timeout);
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = (expression) => cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
const val = (out) => out.result?.value;

async function waitForJson(u, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* 还没起来 */ }
    await sleep(150);
  }
  throw new Error(`timeout ${u}`);
}

async function waitEntry() {
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    if (val(await evaluate('!!window.__audio && !!document.querySelector("#btn-solo")')) === true) return;
    await sleep(250);
  }
  throw new Error('入口一直没就绪');
}

async function enterMap(mapId) {
  await cdp('Page.reload');
  await waitEntry();
  await evaluate('document.querySelector("#btn-solo")?.click(); 1');
  await sleep(700);
  let cards = false;
  for (let i = 0; i < 12 && !cards; i++) {
    await evaluate('document.querySelector("#btn-lobby-map")?.click(); 1');
    await sleep(500);
    cards = val(await evaluate('!!document.querySelector(".lp-card[data-map]")')) === true;
  }
  if (!cards) throw new Error('地图抽屉没打开');
  const picked = val(await evaluate(`(() => {
    const c = [...document.querySelectorAll('.lp-card[data-map]')]
      .find((x) => x.dataset.map === ${JSON.stringify(mapId)});
    if (!c) return 'missing:' + [...document.querySelectorAll('.lp-card[data-map]')]
      .map((x) => x.dataset.map).join(',');
    c.click(); return 'ok';
  })()`));
  if (picked !== 'ok') throw new Error(`选不到地图 ${mapId}: ${picked}`);
  await evaluate('document.querySelector("#btn-start-race")?.click(); 1');

  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    if (val(await evaluate('!!(window.__game && window.__game.track && window.__game.localBoat)')) === true) break;
    await sleep(200);
  }
  // 无头软渲染帧率低，倒计时不必真等：直接把阶段推到 racing
  await evaluate(`(() => {
    const g = window.__game;
    if (!g) return 0;
    g.raceIntro = null; g.countdownLeft = 0; g.phase = 'racing';
    if (g.opts) { g.opts.onFinish = () => {}; g.opts.onQuit = () => {}; }
    return 1;
  })()`);
  await sleep(300);
}

const SIMULATE = `(async () => {
  const g = window.__game, t = g.track, b = g.localBoat;
  const N = t.gates.length;
  const pm = g.progressMap.get(g.myId);
  if (!pm || !b || N < 8) return { err: 'no game state' };
  pm.finished = false; pm.finishTime = null;

  const frames = (n) => new Promise((res) => {
    let k = 0;
    const f = () => { if (++k >= n) res(); else requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  const dist = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
  const loop = [...t.gates, t.gates[0]];
  const corridor = (p) => {
    let best = Infinity;
    for (let i = 0; i < N; i++) {
      const u = loop[i], v = loop[i + 1];
      const sx = v[0] - u[0], sz = v[1] - u[1];
      const L2 = sx * sx + sz * sz || 1;
      let k = ((p.x - u[0]) * sx + (p.z - u[1]) * sz) / L2;
      k = Math.max(0, Math.min(1, k));
      best = Math.min(best, Math.hypot(p.x - (u[0] + sx * k), p.z - (u[1] + sz * k)));
    }
    return best;
  };

  const gi = Math.floor(N * 0.35);
  const a = t.gates[gi], c = t.gates[(gi + 1) % N];
  const tx = c[0] - a[0], tz = c[1] - a[1];
  const L = Math.hypot(tx, tz) || 1;
  const fx = tx / L, fz = tz / L;
  const A = { x: a[0] + tx * 0.5, z: a[1] + tz * 0.5 };
  const hd = Math.atan2(fx, fz);
  // 弹射飞远：沿切线 30m + 法线 180m（就是用户说的「飞出赛道很远」）
  const B = { x: A.x + (-fz) * 180 + fx * 30, z: A.z + fx * 180 + fz * 30 };
  const limit = (t.gateWidth || 20) * 1.8;

  const place = () => {
    b.resetTo(A.x, A.z, hd, { keepNitro: true });
    b.airborne = false; b.onCoaster = null; b.rampRide = null; b.waveJump = false;
    b.fallTimer = 0; b.faultFall = 0; b.overEdge = 0; b.voidTimer = 0;
    pm.gate = (gi + 1) % N; pm.lap = 1; pm.finished = false;
    b.gateHint = pm.gate;
  };
  const steal = () => {
    // 飞行途中门号继续推进 / 甚至多算一圈：复位必须一起撤销
    pm.gate = (gi + 9) % N; pm.lap = 2;
  };

  // ---------- ① R 键复位 ----------
  place();
  await frames(4);
  const anchor = b.trackAnchor ? { ...b.trackAnchor } : null;
  if (!anchor) return { err: '锚点没写入' };

  // 真实弹射是腾空飞行：必须给高度，否则 Boat 下一帧就判落地，
  // 锚点会被正常刷新成落点（那就不是在测「飞出赛道」了）。
  b.resetTo(B.x, B.z, hd, { keepNitro: true });
  b.pos.y = 30;
  b.airborne = true; b.vy = 0; b.waveJump = false; b.airTime = 0;
  b.surfaceLandingY = 0;
  steal();
  await frames(3);
  const anchorStable = !!b.trackAnchor && dist(b.trackAnchor, anchor) < 0.5;

  b.airborne = false; b.vy = 0; b.fallTimer = 0; b.pos.set(B.x, 0, B.z);
  g.respawnLocal();
  const R = {
    backToAnchor: dist(b.pos, anchor) < 0.8,
    notAtLanding: dist(b.pos, B) > 80,
    gateRestored: pm.gate === anchor.gate && pm.lap === anchor.lap,
    speedZero: Math.abs(b.speed) < 0.01,
    inCorridor: corridor(b.pos) <= limit,
  };
  const detail = {
    anchor: { x: +anchor.x.toFixed(1), z: +anchor.z.toFixed(1), gate: anchor.gate, lap: anchor.lap },
    after: { x: +b.pos.x.toFixed(1), z: +b.pos.z.toFixed(1), gate: pm.gate, lap: pm.lap },
    landingGap: +dist(b.pos, B).toFixed(1),
    corridor: +corridor(b.pos).toFixed(1),
  };

  // ---------- ② 掉落复位（只有 openTrack 走这条路径） ----------
  let FALL = { skipped: !t.openTrack };
  if (t.openTrack) {
    place();
    await frames(4);
    const anchor2 = b.trackAnchor ? { ...b.trackAnchor } : null;
    b.resetTo(B.x, B.z, hd, { keepNitro: true });
    b.airborne = true; b.vy = -8; b.fallTimer = 0.01; b.pos.y = -20;
    steal();
    await frames(6);
    FALL = anchor2 ? {
      backToAnchor: dist(b.pos, anchor2) < 0.8,
      notAtLanding: dist(b.pos, B) > 80,
      gateRestored: pm.gate === anchor2.gate && pm.lap === anchor2.lap,
      fallCleared: b.fallTimer <= 0 && !b.airborne,
      inCorridor: corridor(b.pos) <= limit,
    } : { err: '掉落前锚点丢失' };
  }

  return {
    map: g.mapDef.id, gates: N, openTrack: !!t.openTrack,
    anchorStable, R, FALL, detail,
  };
})()`;

async function main() {
  // 静态兜底断言：防止「落点太远就全段搜」那段回退被悄悄加回来
  const fs = await import('node:fs');
  const tSrc = fs.readFileSync(path.resolve('src/game/Track.js'), 'utf8');
  if (/loc\.d\s*>\s*150/.test(tSrc)) {
    throw new Error('Track.respawnPoint 又出现了 >150m 全段搜回退');
  }
  const gSrc = fs.readFileSync(path.resolve('src/game/Game.js'), 'utf8');
  const uses = (gSrc.match(/#respawnToAnchor\(/g) || []).length;
  if (uses < 4) throw new Error(`Game 里 #respawnToAnchor 调用不足（定义+3 处复位，实测 ${uses}）`);

  const token = await ensureTestAccount(authBase);
  if (!token) throw new Error('拿不到测试账号 token，检查 server:3000');

  const info = await waitForJson(`http://127.0.0.1:${port}/json/list`);
  const page = info.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      console.log('EXC', d.exception?.description?.slice(0, 220) || d.text);
    }
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await waitEntry();
  // 账号门：真 token 必须在页面加载后先写进去，下一次 reload 才生效
  await evaluate(seedExpr({ name: 'e2e探针', token }));
  await cdp('Page.reload');
  await waitEntry();

  const rows = [];
  for (const mapId of MAPS) {
    await enterMap(mapId);
    const out = await evaluate(SIMULATE);
    const r = out.result?.value;
    if (!r || r.err) {
      const ex = out.exceptionDetails?.exception?.description || out.exceptionDetails?.text;
      console.log(`FAIL ${mapId} ${r?.err || '无返回'}`, ex ? String(ex).split('\n')[0] : '');
      rows.push({ map: mapId, err: r?.err || 'no result' });
      continue;
    }
    const checks = { anchorStable: r.anchorStable, ...r.R, ...r.FALL };
    const bad = Object.entries(checks).filter(([, v]) => v !== true && v !== undefined).map(([k]) => k);
    rows.push({ map: mapId, ok: bad.length === 0, bad, ...r });
    console.log(
      `${bad.length ? 'FAIL' : ' ok '} ${mapId.padEnd(8)} 门=${String(r.gates).padStart(3)}`
      + ` 锚点=${JSON.stringify(r.detail.anchor)} 复位=${JSON.stringify(r.detail.after)}`
      + ` 离落点=${r.detail.landingGap}m 走廊=${r.detail.corridor}m`
      + (bad.length ? ` 失败项=${bad.join(',')}` : ''),
    );
  }
  const failed = rows.filter((r) => !r.ok);
  console.log(`\n${rows.length - failed.length}/${rows.length} 地图通过`);
  console.log(failed.length ? `FAIL ${failed.map((r) => r.map).join(',')}` : `PASS ${rows.length} 张地图复位不超前`);
  if (failed.length) process.exitCode = 2;
}

main().catch((e) => { console.error('FAIL', e.message); process.exitCode = 1; }).finally(async () => {
  try { ws?.close(); } catch { /* 已断 */ }
  try { child.kill(); } catch { /* 已退 */ }
});
