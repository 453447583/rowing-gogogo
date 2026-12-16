// F 协同击倒后的起身验收：混合方案（transform 倒地 + 骨骼 getUp + 无 clip 程序化兜底 + 龙只后仰）。
//   node tests/boss_getup_probe.mjs
// 依赖：dist 已构建；本地 3000 账号服务在跑（拿测试 token）。
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/boss-getup-' + Date.now());
const cdpPort = 9970 + Math.floor(Math.random() * 20);
const httpPort = 5187;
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

  // 静态：四个非龙 BOSS 的语义槽、clip 包路径、GLB 内片段名
  const bossSrc = fs.readFileSync(path.resolve('src/data/bosses.js'), 'utf8');
  const defs = [
    ['knight_thunder', 'dk_getup', 'dk_getup.glb'],
    ['blood_nightmare', 'bd_getup', 'bd_getup.glb'],
    ['abyss_herald', 'ab_getup', 'ab_getup.glb'],
    ['seraph_ascendant', 'sr_getup', 'seraph_getup.glb'],
  ];
  for (const [, clip, file] of defs) {
    ok(bossSrc.includes(`getUp: '${clip}'`) && bossSrc.includes(`'/monsters/${file}'`),
      `${clip} 已注册到语义槽与 clipModels`);
    const buf = fs.readFileSync(path.resolve(`public/monsters/${file}`));
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
    const names = (gltf.animations || []).map((a) => a.name);
    ok(names.includes(clip) && !(gltf.meshes || []).length,
      `${file} 是纯骨骼片段包且含 ${clip}`, names);
  }

  // 静态：女近战专属受击状态必须随 bossHit 上报，房主/快照两端都要重播且防回显
  const bmSrc = fs.readFileSync(path.resolve('src/game/BossMode.js'), 'utf8');
  const bossJsSrc = fs.readFileSync(path.resolve('src/game/Boss.js'), 'utf8');
  ok(/beatStatus\.heavyWound\s*=\s*skill\.heavyWound/.test(bmSrc)
    && /beatStatus\.launch\s*=\s*liftTime/.test(bmSrc), '命中事件写入 launch/heavyWound 上报字段');
  ok(/status: Object\.keys\(beatStatus\)\.length \? beatStatus : null/.test(bmSrc),
    '近战伤害把专属状态随 bossHit 上报房主');
  ok(/hit\.status\.heavyWound[\s\S]{0,200}boss\?\.heavyWound\?\./.test(bmSrc)
    && /hit\.status\.launch[\s\S]{0,200}boss\?\.launch\?\./.test(bmSrc),
    '房主收到上报后重播专属动作');
  ok(/msg\.status\.heavyWound[\s\S]{0,220}boss\?\.heavyWound\?\./.test(bmSrc)
    && /msg\.status\.launch[\s\S]{0,220}boss\?\.launch\?\./.test(bmSrc),
    '客机从 bossState 快照重播专属动作');
  ok(/heavyWoundT >= duration - 0\.25/.test(bossJsSrc)
    && /launchT >= duration - 0\.25/.test(bossJsSrc), '重复回显不把 clip 重置到首帧');

  const token = await ensureTestAccount('http://127.0.0.1:3000', '起身探针', 'sail123456');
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
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '起身探针', token }) });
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
  ok(true, 'BOSS 模式启动且模型就绪');

  // 静态：两条龙没配 getUp；四个非龙 BOSS 的 clip 包已在 bundle 注册（由 GLB 校验另行覆盖）
  const defClip = await ev(`(() => {
    const b = window.__game.bossMode.boss;
    return { id: b.def.id, hasGetUp: !!b.def.anims?.getUp, clips: Object.keys(b.actions || {}).length };
  })()`);
  ok(defClip.id.startsWith('dragon_') && !defClip.hasGetUp, '龙 BOSS 不配 getUp 片段', defClip);
  ok(defClip.clips > 4, '动画片段已合并进 mixer', defClip);

  // 公共测试驱动：手动按固定 dt 推 update，避开浏览器 rAF 节流与 AI 干扰
  const drive = `async (params) => {
    const b = window.__game.bossMode.boss;
    const backup = b.def.anims.getUp;
    const old = { dead: b.dead, hp: b.hp, animHold: b.animHold, state: b.state };
    try {
      b.dead = false; b.hp = 1e9; b.state = 'chase'; b.animHold = 0;
      b.frozenT = 0; b.launchT = 0; b.heavyWoundT = 0; b.staggerTimer = 0;
      Object.keys(b.cooldowns || {}).forEach(k => { b.cooldowns[k] = 1e6; });
      if (params.clip === null) delete b.def.anims.getUp;
      else b.def.anims.getUp = params.clip;
      b.teamUltKnockdown(1, 0, params.down);
      const samples = [];
      for (let i = 0; i < 42; i++) {
        b.update(0.05, 0);
        if ([4, 8, 10, 20, 28, 36, 41].includes(i)) samples.push({
          t: +((i + 1) * 0.05).toFixed(2),
          rx: +((b.model?.rotation?.x) || 0).toFixed(3),
          usedClip: !!(b.knockdown?.usedClip),
          fired: !!(b.knockdown?.getUpFired),
          anim: b.animName,
          kd: !!b.knockdown,
        });
      }
      return { samples, animHold: +b.animHold.toFixed(2) };
    } finally {
      if (backup === undefined) delete b.def.anims.getUp; else b.def.anims.getUp = backup;
      b.dead = old.dead; b.hp = old.hp; b.state = old.state; b.animHold = old.animHold;
      b.knockdown = null;
      if (b.model) { b.model.rotation.x = 0; b.model.position.y = b.modelBaseY || 0; }
      b.group.position.x = b.pos.x; b.group.position.z = b.pos.z;
    }
  }`;

  const at = (list, t) => (list || []).find((s) => s.t === t);

  // ① 有 clip：倒地 transform 保留，k≈0.52 切骨骼动作，结束后姿态归零
  const withClip = await ev(`(${drive})({ clip: window.__game.bossMode.boss.def.anims.death, down: true })`);
  ok(!withClip.err, '有 clip 场景执行成功', withClip);
  const wc = withClip.samples || [];
  ok(at(wc, 0.55)?.rx <= -0.9, '倒地阶段 transform 仍把 BOSS 压低', at(wc, 0.55));
  ok(at(wc, 1.05)?.fired === true && at(wc, 1.05)?.usedClip === true,
    'k≈0.52 触发骨骼 getUp clip', at(wc, 1.05));
  ok(at(wc, 1.05)?.anim === 'fd_death', 'getUp clip 已进入 mixer 当前动作', at(wc, 1.05));
  ok(at(wc, 2.10)?.kd === false && Math.abs(at(wc, 2.10)?.rx ?? 1) < 0.03,
    '起身结束后 transform 归零', at(wc, 2.10));

  // ② 无 clip：程序化兜底，起身更缓（t=1.45 仍有倾角，t=2.05 归零），且没有切动作
  const fallback = await ev(`(${drive})({ clip: null, down: true })`);
  ok(!fallback.err, '无 clip 场景执行成功', fallback);
  const fb = fallback.samples || [];
  ok(at(fb, 1.05)?.fired === true && at(fb, 1.05)?.usedClip === false,
    '无 clip 时不切骨骼动作', at(fb, 1.05));
  const mid = at(fb, 1.45);
  ok(mid && mid.rx < -0.1 && mid.rx > -0.9, '程序化兜底缓动起身（中段仍在起）', mid);
  ok(at(fb, 2.10)?.kd === false && Math.abs(at(fb, 2.10)?.rx ?? 1) < 0.03,
    '兜底结束后姿态归零', at(fb, 2.10));

  // ③ 两条龙：即使误传 down=true 也不播 getUp；正常路径 down=false 只后仰
  const dragon = await ev(`(${drive})({ clip: 'fd_death', down: false })`);
  ok(!dragon.err, '龙分支执行成功', dragon);
  const dg = dragon.samples || [];
  ok(dg.every(s => s.fired === false && s.usedClip === false), '龙分支不触发 getUp', dg);
  ok(at(dg, 0.25)?.rx < -0.35 && dg.every(s => s.rx > -0.5),
    '龙只后仰、不真正倒地', dg);
  ok(at(dg, 2.10)?.kd === false && Math.abs(at(dg, 2.10)?.rx ?? 1) < 0.03,
    '龙后仰结束姿态归零', at(dg, 2.10));

  // ④ 回显保护：房主确认包晚到 0.15s 时，不把正在播的 clip 重置回第 0 帧
  const echo = await ev(`(() => {
    const b = window.__game.bossMode.boss;
    const keep = { launchT: b.launchT, launchDur: b.launchDur, heavyWoundT: b.heavyWoundT,
      animHold: b.animHold, anim: b.animName };
    b.dead = false; b.launchT = 0; b.launchDur = 0; b.heavyWoundT = 0; b.animHold = 0;
    b.launch(1.4, 5);
    const l1 = b.launchT;
    b.launchT = Math.max(0, l1 - 0.15);   // 模拟网络延迟后到达的房主回包
    b.launch(1.4, 5);
    const l2 = b.launchT;
    b.heavyWound(3);
    const w1 = b.heavyWoundT;
    b.heavyWoundT = Math.max(0, w1 - 0.15);
    b.heavyWound(3);
    const w2 = b.heavyWoundT;
    b.launchT = keep.launchT; b.launchDur = keep.launchDur;
    b.heavyWoundT = keep.heavyWoundT; b.animHold = keep.animHold;
    return { l1, l2, w1, w2 };
  })()`);
  ok(!echo.err && echo.l2 < echo.l1 && echo.w2 < echo.w1,
    '房主回显不重置正在播放的挑飞/重伤动作', echo);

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
