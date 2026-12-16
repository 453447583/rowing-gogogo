// 团队大招运行时验收：真进 BOSS 模式 → 下车 → 攒满协同 → 按 F → 验证演出/结算/击退
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { seedExpr } from './_account.mjs';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/team-ult-rt-' + Date.now());
const port = 9990 + Math.floor(Math.random() * 9);
const base = process.env.BASE || 'http://localhost:5199/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', '--force-device-scale-factor=1', base], { stdio: 'ignore' });
let ws; let seq = 0; const pending = new Map();
const cdp = (m, p = {}, t = 90000) => {
  const id = ++seq; ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const to = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + m)); }, t);
    pending.set(id, { resolve: (v) => { clearTimeout(to); res(v); }, reject: (e) => { clearTimeout(to); rej(e); } });
  });
};
const ev = async (e) => {
  const r = await cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || '').slice(0, 800));
  return r?.result?.value;
};
async function waitJson(u, ms = 25000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const r = await fetch(u); if (r.ok) return r.json(); } catch {} await sleep(150); } throw new Error('t'); }
async function waitFor(e, ms = 30000) { const t0 = Date.now(); let l; while (Date.now() - t0 < ms) { l = await ev(e); if (l) return l; await sleep(250); } throw new Error('timeout ' + e + ' last=' + JSON.stringify(l)); }
async function shot(file) {
  const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.from(r.data, 'base64'));
  console.log('→', file);
}
let okCount = 0; let failCount = 0;
const ok = (c, n, d = '') => { if (c) { okCount++; console.log('PASS', n, d); } else { failCount++; console.log('FAIL', n, d); } };

try {
  const tabs = await waitJson(`http://127.0.0.1:${port}/json`);
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await waitFor(`typeof document.querySelector('#btn-entry-solo')?.onclick === 'function' || typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 90000);

  // 账号门：先写测试 token
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '团队大招探针', token: 'team-ult-probe-token' }) });
  await ev(`document.querySelector('#btn-entry-solo')?.click(); 1`);
  await waitFor(`!!document.querySelector('#lobby') && !document.querySelector('#lobby').classList.contains('hidden')`, 20000);
  await ev(`document.querySelector('#btn-lobby-mode')?.click(); 1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="boss"]')`, 12000);
  // 选 boss 经典（无 variant）
  const picked = await ev(`(() => {
    const c = document.querySelector('#lobby-pick-body [data-mode="boss"]:not([data-variant])');
    if (!c) return false; c.click(); return true;
  })()`);
  ok(picked, '选中 BOSS 经典模式');
  await ev(`document.querySelector('#btn-lobby-pick-close')?.click(); 1`);
  await sleep(300);
  await ev(`document.querySelector('#btn-start-race')?.click(); 1`);
  await waitFor(`!!window.__game?.bossMode`, 90000);
  ok(true, 'BOSS 模式已启动');

  // 跳过过场/倒计时进 fight
  await ev(`(() => { const m = window.__game.bossMode; m.phase='fight'; m.introT=m.introLen; m.countdown=0; })()`);
  await sleep(400);

  // 下车：直接调私有不方便，用 damage player 触发艇毁下车？改为直接设 onFoot（用公开路径太绕）
  // BossMode 的 #enterFootMode 是私有，但 party 快照会应用 onFoot —— 这里用内部状态注入做验收
  const setup = await ev(`(() => {
    const m = window.__game.bossMode;
    const id = m.myId;
    const p = m.players.get(id);
    if (!p) return { err: 'no player' };
    // 找到当前 rig 并手动切 onFoot（验收演出，不验下车触发本身）
    p.onFoot = true;
    p.footPos = { x: m.localBoat?.pos?.x || 0, y: 0, z: m.localBoat?.pos?.z || 0 };
    p.footY = 0; p.footHeading = 0; p.footVy = 0;
    m.comboCharge = 100;
    m.comboReady = true;
    return { id, comboCharge: m.comboCharge };
  })()`);
  console.log('setup =', JSON.stringify(setup));
  ok(setup.comboCharge === 100, '协同值已置满');
  // 这里跳过艇毁按钮，但必须走真下车同样的 detachToWorld，
  // 否则 rig 还挂在船体层级下，剑尖世界坐标会被船体父变换带偏到 BOSS 附近。
  await waitFor(`window.__game.bossMode.charRigs.get(window.__game.bossMode.myId)?.loaded`, 30000);
  await ev(`window.__game.bossMode.charRigs.get(window.__game.bossMode.myId)?.attachSword?.(); 1`);
  await waitFor(`!!window.__game.bossMode.charRigs.get(window.__game.bossMode.myId)?.sword`, 30000);
  await ev(`(() => {
    const m = window.__game.bossMode;
    const p = m.players.get(m.myId);
    const rig = m.charRigs.get(m.myId);
    rig?.detachToWorld?.(p.footPos.x, p.footY, p.footPos.z, p.footHeading, 2.1);
    if (rig) {
      rig.basePose = 'standStill';
      rig.setSpeed(1);
      rig.play('standStill', { fade: 0.1 });
    }
    m.input.keys.add('f');
    m.comboHeld = false;
    return 1;
  })()`);

  // 等 #updateCombo 处理 F 按下 → 进入 1 秒窗口 → fire。
  // 无头标签页 rAF 会被节流，不能写死 sleep：按状态轮询，CDP evaluate 也会把帧推过去。
  await waitFor(`window.__game.bossMode.teamUltFired===true`, 30000);
  const after = await ev(`(() => {
    const m = window.__game.bossMode;
    return {
      diag: {
        phase: m.phase, comboCharge: m.comboCharge, comboReady: m.comboReady,
        teamUltArmed: m.teamUltArmed, teamUltArmT: m.teamUltArmT,
        onFoot: m.players.get(m.myId)?.onFoot, alive: m.players.get(m.myId)?.alive,
        frozen: m.input?.frozen, comboHeld: m.comboHeld,
        keyF: m.input?.keys?.has?.('f'), bossDead: m.boss?.dead,
      },
      fired: m.teamUltFired,
      cd: m.teamUltCd,
      cutsceneT: m.teamUltCutsceneT,
      bossKnockdown: !!m.boss?.knockdown,
      bossHp: m.boss?.hp,
      bossMax: m.boss?.maxHp,
      cutsceneDom: !!document.getElementById('team-ult-cutscene'),
      fxAttached: m.fx ? [...m.fx.attached.keys()].filter(k => k.startsWith('teamUlt')).length : 0,
    };
  })()`);
  console.log('after =', JSON.stringify(after));
  ok(after.fired === true, 'F 触发后大招已结算');
  ok(after.cd === 0, '大招无额外冷却，集满即可再放');
  ok(after.bossKnockdown === true || after.bossMax === undefined, 'BOSS 进入击退/倒地状态');
  ok(after.bossHp < after.bossMax, 'BOSS 血量被扣除', `hp=${after.bossHp}/${after.bossMax}`);
  ok(after.fxAttached > 0, 'Effekseer 光束/蓄力实例已挂载', `count=${after.fxAttached}`);
  await waitFor(`window.__game.bossMode.teamUltLastOrigins?.length > 0`, 30000);
  const origin = await ev(`(() => {
    const m = window.__game.bossMode;
    const o = m.teamUltLastOrigins?.[0];
    const p = m.players.get(m.myId);
    const rig = m.charRigs.get(m.myId);
    return {
      origin: o,
      foot: { x: +p.footPos.x.toFixed(2), z: +p.footPos.z.toFixed(2) },
      dist: o ? +Math.hypot(o.x - p.footPos.x, o.z - p.footPos.z).toFixed(2) : null,
      clip: rig?.currentKey,
      castLog: m.teamUltLastClips,
      onceAction: !!rig?.onceAction,
    };
  })()`);
  console.log('origin =', JSON.stringify(origin));
  ok(!!origin.origin && origin.dist > 0.2,
    'F 光束从武器尖端而非脚位出发', JSON.stringify(origin));
  ok(origin.dist !== null && origin.dist < 8,
    'F 光束起点贴近角色，没有被船体父变换带偏', JSON.stringify(origin));
  ok(origin.clip === 'teamFinish',
    'F 释放时播放五职业协同终结骨骼动作', `clip=${origin.clip}`);
  // 2 秒后仍应保持施法姿态与半透明过场，不能 1 秒就消失。
  // 无头浏览器 rAF 会节流：墙钟 3 秒时游戏可能只走了 0.9 秒，因此用 cutsceneT 计游戏时间。
  // 一次动作播完后 onceAction 会清空，但 onceHold=true 表示停在最后一帧，这才是想要的“保持”。
  await waitFor(`(() => {
    const m = window.__game.bossMode;
    return m.teamUltFiredAt > 0 && m.teamUltCutsceneT > 0 && (3 - m.teamUltCutsceneT) >= 2;
  })()`, 30000);
  const held = await ev(`(() => {
    const m = window.__game.bossMode;
    const rig = m.charRigs.get(m.myId);
    return {
      clip: rig?.currentKey,
      onceHold: !!rig?.onceHold,
      gameElapsed: +(3 - m.teamUltCutsceneT).toFixed(2),
      wallElapsed: +((performance.now() - (m.teamUltFiredAt || performance.now())) / 1000).toFixed(2),
      cutsceneT: +m.teamUltCutsceneT.toFixed(2),
    };
  })()`);
  console.log('held =', JSON.stringify(held));
  ok(held.clip === 'teamFinish' && held.onceHold && held.gameElapsed >= 2 && held.gameElapsed <= 2.8 && held.cutsceneT > 0,
    '施法动作与大招时间轴保持超过 2 秒（按游戏时间轴）', JSON.stringify(held));
  await shot('D:/3dgame-tmp/team_ult_runtime.jpg');

  // 光束约 2.65s 结束：cast 时间轴必须把动作 release 回基础姿态，不再定格施法。
  await waitFor(`window.__game.bossMode.teamUltCast === null`, 30000);
  const released = await ev(`(() => {
    const m = window.__game.bossMode;
    const rig = m.charRigs.get(m.myId);
    return {
      castNull: m.teamUltCast === null,
      clip: rig?.currentKey,
      base: rig?.basePose || 'standStill',
      onceHold: !!rig?.onceHold,
      gameElapsed: +(3 - m.teamUltCutsceneT).toFixed(2),
    };
  })()`);
  console.log('released =', JSON.stringify(released));
  ok(released.castNull && !released.onceHold
    && (released.clip === released.base || released.clip === 'standStill'),
  '光束结束后动作同步回基础姿态，不再定格', JSON.stringify(released));
  await shot('D:/3dgame-tmp/team_ult_released.jpg');

  // 第二次：重新集满即可再放，验证没有「只能放一次」的隐藏次数/冷却闸门。
  await ev(`(() => {
    const m = window.__game.bossMode;
    m.comboCharge = 100;
    m.comboReady = true;
    m.input.keys.add('f');
    m.comboHeld = false;
    return 1;
  })()`);
  await waitFor(`window.__game.bossMode.teamUltFired===false`, 30000);
  await waitFor(`window.__game.bossMode.teamUltFired===true`, 30000);
  const second = await ev(`(() => {
    const m = window.__game.bossMode;
    return { hp: m.boss?.hp, cd: m.teamUltCd, charge: m.comboCharge, fired: m.teamUltFired };
  })()`);
  console.log('second =', JSON.stringify(second));
  ok(second.fired === true && second.hp < after.bossHp,
    '第二次集满后仍能释放并再次扣血', `hp ${after.bossHp} -> ${second.hp}`);
  ok(second.cd === 0, '第二次释放仍不进入冷却');

  console.log(`\n结果：${okCount} PASS / ${failCount} FAIL`);
} catch (e) {
  console.error('ERR', e.message);
  failCount++;
} finally {
  try { ws?.close(); } catch {}
  child.kill();
}
process.exit(failCount ? 1 : 0);
