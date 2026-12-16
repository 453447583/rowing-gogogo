// T-POSE 竞态回归：CharacterRig 的异步 load 与 dispose 竞态。
// 复现：预览台快速切角色 / 客机账号角色与默认不一致时，旧 rig 在 dispose 后
// 异步加载完成，把模型（绑定姿势 T-POSE）重新挂回场景，形成无人驱动的残影。
//   node tests/preview_tpose_race_probe.mjs
// 依赖：先启动 dev server  npx vite --port 5199 --strictPort
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/tpose-race-' + Date.now());
const cdpPort = 9700 + Math.floor(Math.random() * 60);
const devPort = 5199;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};

let child, ws;
try {
  console.log('\n===== 预览台 T-POSE 竞态探针 =====');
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
  await cdp('Runtime.enable');

  const race = await cdp('Runtime.evaluate', {
    expression: `(async () => {
      const THREE = await import('/node_modules/.vite/deps/three.js');
      const { CharacterRig } = await import('/src/game/CharacterRig.js');
      const scene = new THREE.Scene();
      // A：创建后立刻 dispose（模拟快速切角），等异步 load 落地
      const a = new CharacterRig({ scene, characterId: 'girl01', slot: 'charPreview', autoAdd: true });
      a.dispose();
      await new Promise(r => setTimeout(r, 2200));
      const afterDispose = scene.children.length;
      // B：正常加载，应挂 1 个根并播放动作
      const b = new CharacterRig({ scene, characterId: 'boy01', slot: 'charPreview', autoAdd: true });
      await b.load();
      await new Promise(r => setTimeout(r, 200));
      return { afterDispose, afterLoad: scene.children.length,
        loaded: b.loaded, key: b.currentKey || null, names: scene.children.map(o => o.name) };
    })()`,
    returnByValue: true, awaitPromise: true,
  });
  const r = race.result?.value;
  console.log('  竞态单测', JSON.stringify(r));
  ok(r?.afterDispose === 0, 'dispose 后异步 load 完成不再把 T-POSE 模型挂回场景', r);
  ok(r?.afterLoad === 1 && r?.loaded, '正常加载只挂 1 个角色且 loaded', r);
  ok(!!r?.key, '正常角色在播放动作（非绑定姿势）', r?.key);

  console.log(`\n结果：${failures === 0 ? 'ALL PASS' : failures + ' FAIL'}`);
} catch (e) {
  console.error('ERR', e.stack || e.message);
  failures++;
} finally {
  try { ws?.close(); } catch { /* */ }
  try { child?.kill(); } catch { /* */ }
}
process.exit(failures ? 1 : 0);
