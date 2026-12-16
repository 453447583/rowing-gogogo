// 天梯三件混元3D 道具实机验收：浮空岛礁 ×26 / 浮空石台 / 水晶塔冠
//   WB_URL=http://127.0.0.1:5199/ node tests/sky_tower_glb_props_probe.mjs
// 截图：shots/verify/sky-tower-glb-*.jpg
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/glbprops-${stamp}`);
const port = 9960 + (Number(stamp.slice(-2)) % 8);
const url = process.env.WB_URL || 'http://127.0.0.1:5199/';
const shots = path.resolve('shots/verify');
await fs.mkdir(shots, { recursive: true });

const child = spawn(edge, [
  '--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map(); const errors = [];
const cdp = (m, p = {}, timeout = 90000) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + m)); }, timeout);
    pending.set(id, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = (expression) => cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
const val = (r) => r?.result?.value ?? r?.exceptionDetails?.exception?.description;
const fails = [];
const safeParse = (raw, tag) => { try { return JSON.parse(raw); } catch { console.log('  RAW[' + tag + '] ' + String(raw).slice(0, 260)); return {}; } };
const ok = (cond, label, extra) => {
  if (cond) console.log('  ✓ ' + label);
  else { fails.push(label); console.log('  ✗ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
};

async function waitJson(u, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('timeout ' + u);
}
async function waitFor(expr, timeout = 45000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    last = val(await evaluate(expr));
    if (last) return last;
    await sleep(250);
  }
  throw new Error('timeout waiting ' + expr + ' (last=' + JSON.stringify(last) + ')');
}
async function shotCam(file, camExpr) {
  // 天梯每层有倒计时，探针连拍几张时层超时会回大厅（window.__game 变 null）。
  // 每次截图前刷新本层计时，避免"拍到一半游戏没了"。
  await evaluate(`(()=>{const b=window.__game?.bossMode; if(b){b.phase='fight';b.layerTimeLeft=180;b.layerIndex=1;} return 1;})()`);
  const has = val(await evaluate(`typeof window.__game + '/' + !!(window.__game&&window.__game.renderer) + '/' + !!(window.__game&&window.__game.camera)`));
  const dataUrl = val(await evaluate(`(() => { const g=window.__game;
    if(!g) return 'NO_GAME(' + (document.body?.innerText||'').replace(/\\s+/g,' ').slice(0,60) + ')';
    ${camExpr}
    g.renderer.render(g.scene, g.camera);
    return g.renderer.domElement.toDataURL('image/jpeg', 0.9);
  })()`));
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) {
    ok(false, '截图 ' + file, { has, err: String(dataUrl).slice(0, 200) }); return;
  }
  const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  await fs.writeFile(path.join(shots, file), buf);
  ok(true, '截图 ' + file + ` (${Math.round(buf.length / 1024)}KB)`);
}

try {
  const info = await waitJson(`http://127.0.0.1:${port}/json/list`);
  const page = info.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    }
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__errs=[];window.addEventListener('error',e=>window.__errs.push(e.message+' @ '+e.filename+':'+e.lineno));
      try{
        const rm = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function(k){ if(k==='rr-account-token') return; return rm.call(this,k); };
        localStorage.setItem('rr-account-token','probe-token');
      }catch(e){}`,
  });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

  console.log('\n[1] 进入天梯 · 单人 + 1 AI');
  await cdp('Page.navigate', { url });
  await sleep(3000);
  try {
    await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 12000);
  } catch {
    await cdp('Page.reload', { ignoreCache: true });
    await sleep(3000);
    await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 30000);
  }
  await evaluate(`document.querySelector('#btn-solo').click(); 1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 30000);
  await evaluate(`document.querySelector('#btn-lobby-mode').click(); 1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="skytower"]')`, 20000);
  await evaluate(`document.querySelector('#lobby-pick-body [data-mode="skytower"]').click(); 1`);
  await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click(); 1`);
  await evaluate(`(()=>{const s=document.querySelector('#sel-ai');if(s){s.value='1';if(s.onchange)s.onchange();}return 1;})()`);
  // 开始比赛：大厅到开局有竞态（AI 加入 / 房主状态刷新），点一次没进就再点一次
  let started = false;
  for (let act = 0; act < 6 && !started; act++) {
    await evaluate(`document.querySelector('#btn-start-race')?.click(); 1`);
    try {
      await waitFor(`!!window.__game?.localBoat`, 12000);
      started = true;
    } catch { await sleep(1200); }
  }
  if (!started) {
    const dump = val(await evaluate(`JSON.stringify({
      body:(document.body?.innerText||'').replace(/\\s+/g,' ').slice(0,200),
      errs:(window.__errs||[]).slice(0,4),
      lobby:document.querySelector('#lobby')?.className,
      pick:document.querySelector('#lobby-pick')?.className,
      start:document.querySelector('#btn-start-race')?.className,
      ai:document.querySelector('#sel-ai')?.value,
    })`));
    throw new Error('没能进入比赛: ' + dump);
  }

  // 跳过入场、切到第 2 层（石台在这层）
  await evaluate(`(()=>{const b=window.__game.bossMode;b.intro=0;b.cinema=0;b.countdown=0;b.phase='fight';
    b.layerIndex=1;b.layerPhase='round';b.layerTimeLeft=60;b.layerWaitLeft=0;b.upliftOpen=false;
    document.getElementById('tower-intro')?.remove();document.body.classList.remove('intro-on');return 1;})()`);
  await sleep(400);
  await evaluate(`(()=>{const b=window.__game.bossMode;
    for(const [id,p] of b.players){p.layer=1;const bt=b.boats.get(id);if(!bt)continue;
      bt.skyLayer=1;bt.pos.y=18.4;bt.diveTargetY=18.4;bt.vel.set(0,0,0);bt.heading=0;}
    const me=window.__game.localBoat; me.pos.set(0,18.4,-14); me.vel.set(0,0); return 1;})()`);

  console.log('\n[2] 三件 GLB 是否替代了程序化几何');
  // 索引：26 块岛礁 + 1 座塔冠（塔冠挂在 tipWrap 里，也属于 scenery.group）
  let loaded = false;
  try {
    await waitFor(`(()=>{const s=window.__game.bossMode.scenery;
      const n=s.group.children.filter(o=>o.userData?.glb==='skytower_floating_rock').length;
      const tip=!!s.tip && s.tip.children.some(o=>o.userData?.glb==='skytower_crystal_tip');
      const d=window.__game.bossMode.deliver;
      const ped=!!d && !!d.group.children.find(o=>o.name==='pedestal-model');
      return n >= 26 && tip && ped;})()`, 30000);
    loaded = true;
  } catch { loaded = false; }

  const scRaw = val(await evaluate(`(()=>{const g=window.__game,b=g.bossMode,s=b.scenery,d=b.deliver;
    const glbs=s.group.children.filter(o=>o.userData?.glb).map(o=>o.userData.glb);
    const count=(k)=>glbs.filter(x=>x===k).length;
    const rock=s.group.children.find(o=>o.userData?.glb==='skytower_floating_rock');
    const tipWrap=s.tip;
    const tip=tipWrap?.children.find(o=>o.userData?.glb==='skytower_crystal_tip');
    const ped=d.group.children.find(o=>o.name==='pedestal-model');
    return JSON.stringify({
      glbTotal:glbs.length, rockN:count('skytower_floating_rock'), tipN:tip?1:0,
      rockVisible: rock?rock.visible:null,
      rockProgHidden: (()=>{const hidden=s.group.children.filter(o=>o.isMesh&&!o.visible).length;return hidden;})(),
      tipWrapY: tipWrap? +tipWrap.position.y.toFixed(2):null,
      tipChildY: tip? +tip.position.y.toFixed(2):null,
      tipScaleY: tip? +tip.scale.y.toFixed(3):null,
      pedY: ped? +ped.position.y.toFixed(3):null,
      pedZ: ped? +ped.position.z.toFixed(3):null,
      pedMesh: ped? ped.children.length:null,
      slabHidden: (()=>{const sl=d.group.children.filter(o=>o.isMesh&&!o.visible).length;return sl;})(),
      layer: b.layerIndex, mode: g.mode,
    });})()`));
  const sc = safeParse(scRaw, 'sc');
  console.log('  ' + JSON.stringify(sc));

  ok(sc.mode === 'skytower', '模式 skytower', sc.mode);
  ok(loaded, '场景/石台 GLB 全部加载完成', { glbTotal: sc.glbTotal, pedY: sc.pedY });
  ok(sc.rockN === 26, '26 块浮空岛礁全部换成 GLB', sc.rockN);
  ok(sc.tipN === 1, '水晶塔冠挂到塔顶 wrap 里', sc.tipN);
  ok(Math.abs(sc.tipChildY + 11) < 0.05, '塔冠下移 11m 让榫头插进塔身', sc.tipChildY);
  ok(sc.tipWrapY > 180 && sc.tipWrapY < 200, '塔冠 wrap 仍在塔顶高度（#update 的浮动基准没变）', sc.tipWrapY);
  ok(sc.pedMesh >= 1, '石台 GLB 已加入第 2 层 group', sc.pedMesh);
  ok(Math.abs(sc.pedZ - 15) < 0.3, '石台仍在 z=PEDESTAL_Z(15)', sc.pedZ);
  ok(sc.rockProgHidden >= 26, '程序化碎石已隐藏（不是删掉，留作兜底）', sc.rockProgHidden);
  ok(sc.slabHidden >= 1, '程序化薄板已隐藏（留作兜底）', sc.slabHidden);

  // 石台尺寸（世界盒）：直径应 ≈9.8m，厚度压回 0.36m
  const dims = safeParse(val(await evaluate(`(()=>{const d=window.__game.bossMode.deliver;
    const ped=d.group.children.find(o=>o.name==='pedestal-model');
    if(!ped) return JSON.stringify({});
    ped.updateMatrixWorld(true);
    const min=[1e9,1e9,1e9], max=[-1e9,-1e9,-1e9];
    const v = new ped.position.constructor();
    ped.traverse(o=>{ if(!o.isMesh) return; const g=o.geometry; if(!g.boundingBox) g.computeBoundingBox();
      const b=g.boundingBox;
      for(const x of [b.min.x,b.max.x]) for(const y of [b.min.y,b.max.y]) for(const z of [b.min.z,b.max.z]){
        v.set(x,y,z); o.localToWorld(v);
        min[0]=Math.min(min[0],v.x);min[1]=Math.min(min[1],v.y);min[2]=Math.min(min[2],v.z);
        max[0]=Math.max(max[0],v.x);max[1]=Math.max(max[1],v.y);max[2]=Math.max(max[2],v.z); } });
    return JSON.stringify({w:+(max[0]-min[0]).toFixed(2),h:+(max[1]-min[1]).toFixed(2),
      dp:+(max[2]-min[2]).toFixed(2),bottom:+min[1].toFixed(2),top:+max[1].toFixed(2)});})()`)));
  console.log('  石台世界盒 ' + JSON.stringify(dims));
  ok(dims.w >= 9.2 && dims.w <= 10.4, '石台直径 ≈9.8m（与 CylinderGeometry 4.4~4.9 同宽）', dims.w);
  ok(dims.h >= 0.3 && dims.h <= 0.45, '石台厚度压回 ≈0.36m（薄台读感保住）', dims.h);

  // 诊断：石台材质是否被 GLTFLoader 判成透明 / 是否有透明层压在它上方
  const matDump = val(await evaluate(`(()=>{const d=window.__game.bossMode.deliver;
    const ped=d.group.children.find(o=>o.name==='pedestal-model');
    const V=ped.position.constructor; const out=[];
    ped.traverse(o=>{ if(!o.isMesh) return; const mt=o.material;
      out.push({type:mt.type, transparent:mt.transparent, opacity:mt.opacity, depthWrite:mt.depthWrite,
        side:mt.side, alphaTest:mt.alphaTest, hasMap:!!mt.map, blending:mt.blending,
        worldY:+o.getWorldPosition(new V()).y.toFixed(2)}); });
    const s=window.__game.bossMode.scenery; const above=[];
    s.group.traverse(o=>{ if(!o.isMesh||!o.material||!o.material.transparent) return;
      const y=o.getWorldPosition(new V()).y;
      if(y>18.3&&y<19.5) above.push({name:o.name||'(anon)', y:+y.toFixed(2), op:o.material.opacity,
        dw:o.material.depthWrite, ro:o.renderOrder}); });
    return JSON.stringify({meshes:out.slice(0,4), transparentAbove:above.slice(0,6)});})()`));
  console.log('  石台材质/上方透明层: ' + matDump);

  console.log('\n[3] 截图');
  await shotCam('sky-tower-glb-tip.jpg', `
    g.camera.position.set(58, 168, 58);
    g.camera.lookAt(0, 190, 0);
    g.camera.updateMatrixWorld();`);
  await shotCam('sky-tower-glb-platform.jpg', `
    g.camera.position.set(7.5, 24.5, 23.5);
    g.camera.lookAt(0, 18.4, 15);
    g.camera.updateMatrixWorld();`);
  await shotCam('sky-tower-glb-platform2.jpg', `
    const d=g.bossMode.deliver;
    if(d.beacon) d.beacon.visible=false;
    g.camera.position.set(9.5, 21.2, 26.5);
    g.camera.lookAt(0, 18.55, 15);
    g.camera.updateMatrixWorld();`);
  await shotCam('sky-tower-glb-rocks.jpg', `
    const s=g.bossMode.scenery;
    const r=s.group.children.find(o=>o.userData?.glb==='skytower_floating_rock');
    const p=r.getWorldPosition(new r.position.constructor());
    g.camera.position.set(p.x*0.72, p.y+28, p.z*0.72);
    g.camera.lookAt(p.x, p.y, p.z);
    g.camera.updateMatrixWorld();`);

  console.log('\n[4] 运行时异常');
  const errsRaw = val(await evaluate(`JSON.stringify((window.__errs||[]).concat(${JSON.stringify(errors)}))`));
  // Effekseer 的 wasm 在无头 Edge 里偶发 "null function or function signature mismatch" /
  // "getParameter of null"，与本次换模型无关（BOSS/技能特效在用），单列出来不计失败。
  const all = JSON.parse(errsRaw || '[]');
  const fxErrs = all.filter((e) => /effekseer|wasm|getParameter|signature mismatch/i.test(String(e)));
  const mine = all.filter((e) => !/effekseer|wasm|getParameter|signature mismatch/i.test(String(e)));
  if (fxErrs.length) console.log(`  · 忽略 Effekseer wasm 环境告警 ${fxErrs.length} 条（无头渲染器固有）`);
  ok(mine.length === 0, '0 与本次改动相关的运行时异常', mine);
} catch (e) {
  fails.push('探针异常: ' + e.message);
  console.log('  ✗ ' + e.message);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
}

console.log(`\n结果：${fails.length ? `${fails.length} 项失败` : '全 PASS'}`);
if (fails.length) { console.log('失败项：' + fails.join(' | ')); process.exit(1); }
