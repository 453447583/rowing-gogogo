// 武器光圈 + 持剑朝向验收（2026-12-05）：
// ① 剑尖斜向左下（折中角度，不插水面下），握柄仍贴右手
// ② 剑身蓝紫包剑 fxSwordLightning×4 / 法杖翠绿雾光 fxCosmicMist×4，均带 22 颗 three.js 轻粒子
// ③ 卸武器时 Effekseer 实例全部停止，three.js 粒子几何体释放
//   node tests/weapon_aura_probe.mjs
// 依赖：先启动 dev server  npx vite --port 5199 --strictPort
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/weapon-aura-' + Date.now());
const cdpPort = 9800 + Math.floor(Math.random() * 60);
const devPort = 5199;
const shots = path.resolve('shots/verify');
fs.mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

let child, ws;
try {
  console.log('\n===== 武器光圈 + 持剑朝向探针 =====');
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`http://127.0.0.1:${devPort}/`)).ok) break; } catch { /* */ } await wait(200); }
  child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--window-size=1280,760', `http://127.0.0.1:${devPort}/`], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch { /* */ }
    if (!tabs) await wait(200);
  }
  if (!tabs) throw new Error('CDP 未就绪');
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); }
  });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
  const ev = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    return r.result?.value;
  };
  await cdp('Runtime.enable');

  // 在页面里构造一个离屏 THREE 场景，直接实例化真实 CharacterRig + 假 FX 记录器
  const res = await ev(`(async () => {
    // vite 预构建产物路径带 hash，从模块源码里读出真实 URL
    const rigSrc = await (await fetch('/src/game/CharacterRig.js')).text();
    const m = rigSrc.match(/three\.js\?v=[a-f0-9]+/);
    const THREE = await import('/node_modules/.vite/deps/' + (m ? m[0] : 'three.js'));
    const { CharacterRig } = await import('/src/game/CharacterRig.js');
    const { ArrowFx } = await import('/src/game/ArrowFx.js');
    const scene = new THREE.Scene();
    const { DEFAULT_CHARACTER_ID } = await import('/src/data/characters.js');
    const rig = new CharacterRig({ scene, characterId: 'girl01', slot: 'bossFoot', autoAdd: false });
    await rig.load();
    // 用最小的假 fx 捕获 playAttached 调用（颜色 / 素材 / 挂点）
    const calls = [];
    const fakeFx = {
      playAttached: (key, name, follow, opts) => calls.push({
        key, name, color: opts.color, scale: opts.scale,
        loop: opts.loop === true, pool: opts.pool, loopEvery: opts.loopEvery || 0, p: follow(),
      }),
      stopAttached: (key) => calls.push({ stop: key }),
    };
    const arrowFx = new ArrowFx(scene, fakeFx);
    const okSword = await rig.attachSword();
    arrowFx.attachSwordAura(rig.sword);
    const swordCalls = calls.filter(c => c.name).map(c => ({ name: c.name, color: c.color, scale: c.scale, loop: c.loop, pool: c.pool, loopEvery: c.loopEvery }));
    // 握柄→剑尖方向（角色局部）
    rig.root.updateWorldMatrix(true, true);
    const rootQ = new THREE.Quaternion(); rig.root.getWorldQuaternion(rootQ);
    const dirWorld = rig.getSwordDirection(new THREE.Vector3());
    const dirLocal = dirWorld.clone().applyQuaternion(rootQ.clone().invert());
    const grip = rig.getSwordGrip(new THREE.Vector3());
    const hand = rig.root.getObjectByName('R_Hand');
    const handPos = hand ? hand.getWorldPosition(new THREE.Vector3()) : null;
    const handToGrip = handPos ? grip.distanceTo(handPos) : -1;
    // 法杖（玲珑）
    const staffRig = new CharacterRig({ scene, characterId: 'yaoshi01', slot: 'bossFoot', autoAdd: false });
    await staffRig.load();
    await staffRig.attachStaff();
    calls.length = 0;
    arrowFx.attachStaffAura(staffRig.staff);
    const staffCalls = calls.filter(c => c.name).map(c => ({ name: c.name, color: c.color, scale: c.scale, loop: c.loop, pool: c.pool, loopEvery: c.loopEvery }));
    // 清场前先记录光圈与粒子层已挂上
    const swordAura = !!rig.sword?.userData.swordAura;
    const staffAura = !!staffRig.staff?.userData.staffAura;
    const swordParticles = rig.sword?.userData.swordAura?.particles?.meta?.length || 0;
    const staffParticles = staffRig.staff?.userData.staffAura?.particles?.meta?.length || 0;
    const swordStreak = !!rig.sword?.userData.swordAura?.particles?.streak;
    const staffStreak = !!staffRig.staff?.userData.staffAura?.particles?.streak;
    const swordFlame = rig.sword?.userData.swordAura?.billboards?.length === 2;
    const swordCore = !!rig.sword?.userData.swordAura?.coreMesh;
    const swordHalo = !!rig.sword?.userData.swordAura?.halo;
    const auraCountsBefore = { sword: arrowFx.swordAuras.length, staff: arrowFx.staffAuras.length };
    // 攻击轨迹：沿剑尖撒短命 three.js 粒子，且 clear() 要一并清掉
    arrowFx.playWeaponTrail(rig, 'sword', 0x9fe8ff, 0.2);
    arrowFx.update(0.1);
    const weaponTrailActive = arrowFx.weaponTrails.length;
    const trailParticles = arrowFx.trails.length;
    // 清场：应 stop 所有 key
    calls.length = 0;
    arrowFx.clear();
    const weaponTrailAfter = arrowFx.weaponTrails.length;
    const trailParticlesAfter = arrowFx.trails.length;
    const stops = calls.filter(c => c.stop).map(c => c.stop);
    return {
      swordAura, staffAura, swordParticles, staffParticles, swordStreak, staffStreak,
      swordFlame, swordCore, swordHalo, auraCountsBefore,
      weaponTrailActive, trailParticles, weaponTrailAfter, trailParticlesAfter,
      swordCalls, staffCalls, stops,
      dirLocal: { x: +dirLocal.x.toFixed(3), y: +dirLocal.y.toFixed(3), z: +dirLocal.z.toFixed(3) },
      handToGrip: +handToGrip.toFixed(4),
      swordAuraCount: arrowFx.swordAuras.length, staffAuraCount: arrowFx.staffAuras.length,
    };
  })()`);
  console.log('  实测', JSON.stringify(res));
  ok(res.swordAura === true, '剑身光圈已创建', res.swordAura);
  ok(res.staffAura === true, '法杖光圈已创建', res.staffAura);
  ok(res.swordCalls.length === 0,
    '剑身外圈为纯 three.js 火焰，不再挂 Effekseer', res.swordCalls);
  ok(res.swordFlame && res.swordCore && res.swordHalo,
    '两层焰片 / 剑脊热芯 / 外圈光晕已创建', { flame: res.swordFlame, core: res.swordCore, halo: res.swordHalo });
  ok(res.staffCalls.length === 4,
    '法杖挂 4 段翠绿雾光', res.staffCalls);
  ok(res.staffCalls.every((c) => c.name === 'fxCosmicMist' && c.color === 0x4ed69a),
    '法杖 P2_CosmicMist 压暗为柔绿', res.staffCalls);
  ok(res.staffCalls.some((c) => c.scale?.y === 0.28),
    '法杖体积已缩小', res.staffCalls);
  ok(res.staffCalls.every((c) => c.pool === 2 && c.loopEvery === 0.30),
    '法杖两发交叠持续常亮，周期 0.30 不闪', res.staffCalls);
  ok(res.swordParticles === 34, `剑身挂 34 颗 three.js 火星 (${res.swordParticles})`, res.swordParticles);
  ok(res.staffParticles === 30, `法杖挂 30 颗 three.js 翠绿粒子 (${res.staffParticles})`, res.staffParticles);
  ok(res.swordStreak === false && res.staffStreak === true,
    '剑身改用外圈光晕，法杖保留 three.js 底光条', { sword: res.swordStreak, staff: res.staffStreak });
  ok(res.dirLocal.y < -0.6, '剑尖方向朝下（不再朝天）', res.dirLocal);
  ok(res.dirLocal.x < -0.2, '剑尖朝身体反方向（左侧）', res.dirLocal);
  ok(res.handToGrip >= 0 && res.handToGrip < 0.05, '握柄仍贴右手（<0.05m）', res.handToGrip);
  ok(res.weaponTrailActive === 1 && res.trailParticles > 0,
    `攻击轨迹沿剑尖撒粒子 (${res.trailParticles} 颗)`, res);
  ok(res.weaponTrailAfter === 0 && res.trailParticlesAfter === 0,
    'clear() 清空攻击轨迹粒子', res);
  ok(res.stops.length >= res.swordCalls.length + res.staffCalls.length,
    'clear() 停止全部光圈实例', { stops: res.stops.length, spawned: res.swordCalls.length + res.staffCalls.length });
  ok(res.swordAuraCount === 0 && res.staffAuraCount === 0, 'clear() 清空光圈数组', res);

  console.log(`\n结果：${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
} catch (e) {
  console.error('ERR', e.stack || e.message);
  failures++;
} finally {
  try { ws?.close(); } catch { /* */ }
  try { child?.kill(); } catch { /* */ }
}
process.exit(failures ? 1 : 0);
