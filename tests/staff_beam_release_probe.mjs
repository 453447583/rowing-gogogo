// 玲珑「圣光裁决」骨骼动作释放验收：onceHold 光束招必须在 recoverAt 回基础姿态，不能停在末帧。
//   node tests/staff_beam_release_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/staff-release-' + Date.now());
const cdpPort = 9960 + Math.floor(Math.random() * 10);
const httpPort = 5188;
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
  const token = await ensureTestAccount('http://127.0.0.1:3000', '圣光裁决探针', 'sail123456');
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
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '圣光裁决探针', token }) });
  await cdp('Page.reload', { ignoreCache: true });
  await sleep(1500);
  await waitFor(`typeof document.querySelector('#btn-entry-solo')?.onclick === 'function' || typeof document.querySelector('#btn-solo')?.onclick === 'function'`, '主菜单(重载)');
  await ev(`(() => { (document.querySelector('#btn-entry-solo') || document.querySelector('#btn-solo'))?.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('#lobby') && !document.querySelector('#lobby').classList.contains('hidden')`, '大厅');

  // 选玲珑：赛艇抽屉 → 角色页签 → yaoshi01
  await ev(`(() => { document.querySelector('#btn-lobby-boat')?.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('#lobby-pick-tabs [data-pick-tab="char"]')`, '选择抽屉');
  await ev(`(() => { document.querySelector('#lobby-pick-tabs [data-pick-tab="char"]').click(); return 1; })()`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-char-id="yaoshi01"]')`, '角色列表');
  const picked = await ev(`(() => { const c=document.querySelector('#lobby-pick-body [data-char-id="yaoshi01"]'); if(c?.disabled) return false; c?.click(); return !!c; })()`);
  ok(picked, '大厅选到玲珑');
  await ev(`(() => { document.querySelector('#btn-lobby-pick-close')?.click(); return 1; })()`);

  await ev(`(() => { document.querySelector('#btn-lobby-mode')?.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="boss"]')`, '模式抽屉');
  await ev(`(() => { const c=document.querySelector('#lobby-pick-body [data-mode="boss"]:not([data-variant])') || document.querySelector('#lobby-pick-body [data-mode="boss"]'); c?.click(); return 1; })()`);
  await ev(`(() => { document.querySelector('#btn-lobby-pick-close')?.click(); return 1; })()`);
  await sleep(200);
  await ev(`(() => { document.querySelector('#btn-start-race')?.click(); return 1; })()`);
  await waitFor(`!!window.__game?.bossMode?.boss?.ready`, 'BOSS 模型加载');
  await waitFor(`!!window.__game?.bossMode?.charRigs?.get(window.__game.bossMode.myId)?.loaded`, '角色模型加载');
  // 必须挂上法杖：#castHeroSkill 只有 rig.staff 存在才走圣光光束分支（否则退回近战通用播法）
  await ev(`(() => { window.__game.bossMode.charRigs.get(window.__game.bossMode.myId)?.attachStaff?.(); return 1; })()`);
  await waitFor(`!!window.__game?.bossMode?.charRigs?.get(window.__game.bossMode.myId)?.staff`, '法杖挂点');

  const setup = await ev(`(() => {
    const b = window.__game.bossMode;
    const id = b.myId, me = b.players.get(id), rig = b.charRigs.get(id);
    b.phase = 'fight'; b.countdown = 0; b.introT = b.introLen;
    b.hazards.length = 0; me.invuln = 60; me.alive = true;
    b.boss.pos.x = 0; b.boss.pos.z = 0; b.boss.dead = false;
    me.onFoot = true;
    me.footPos = { x: 0, y: 0, z: 8 };
    me.footY = 0.28; me.footVy = 0; me.footHeading = Math.PI;
    for (const s of b.heroSkills) s.cdLeft = 0;
    const skill = b.heroSkills.find(s => s.key === '6');
    return { char: b.players.get(id)?.characterId, base: rig?.basePose, skill: skill?.id, clip: skill?.clip };
  })()`);
  ok(setup.skill === 'judgmentBeam' && setup.clip === 'staffSmite', '当前角色是玲珑且 6 键为圣光裁决', setup);

  const trace = await ev(`(() => {
    const b = window.__game.bossMode, rig = b.charRigs.get(b.myId);
    const out = [];
    const t0 = performance.now();
    b.input.keys.add('6');
    setTimeout(() => b.input.keys.delete('6'), 120);
    return new Promise(res => {
      const timer = setInterval(() => {
        out.push({
          t: +((performance.now() - t0) / 1000).toFixed(2),
          key: rig.currentKey,
          clip: rig.current?._clip?.name || null,
          hold: !!rig.onceHold,
          once: !!rig.onceAction,
          at: +(rig.current?.time || 0).toFixed(2),
          ct: +(b.players.get(b.myId)?.cast?.t || 0).toFixed(2),
          rec: +(b.players.get(b.myId)?.cast?.timeline?.recoverAt || 0).toFixed(2),
        });
        if (out.length >= 38) { clearInterval(timer); res(out); }
      }, 100);
    });
  })()`);
  console.log('  DEBUG trace', JSON.stringify(trace.map((s) => [s.t, s.key, s.hold ? 1 : 0, s.once ? 1 : 0, s.at, s.ct, s.rec])));
  const castFrames = trace.filter((s) => s.key === 'staffSmite');
  const firstCast = trace.findIndex((s) => s.key === 'staffSmite');
  const releaseFrame = firstCast < 0 ? null : trace.find((s, i) => i > firstCast && s.key === 'standStill');
  ok(castFrames.length > 0, '按 6 后进入 staffSmite 骨骼动作', castFrames.slice(0, 3));
  ok(castFrames.some((s) => s.hold === true), '光束招用 onceHold 保持施法姿态', castFrames.slice(0, 3));
  ok(!!releaseFrame, '动作播完后回到基础姿态（没有卡在末帧）', releaseFrame);
  // 无头浏览器 rAF 会节流，必须用动画时钟而不是墙钟判断释放点
  const lastCast = castFrames[castFrames.length - 1];
  ok(lastCast && lastCast.ct >= 0.95 && lastCast.ct <= 1.2,
    `按动画时钟及时释放（recoverAt=${lastCast?.rec}s，最后一帧施法 ct=${lastCast?.ct}s）`,
    { ct: lastCast?.ct, rec: lastCast?.rec });
  ok(trace[trace.length - 1].hold === false && trace[trace.length - 1].key === 'standStill',
    '末帧 hold 已清除', trace[trace.length - 1]);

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
