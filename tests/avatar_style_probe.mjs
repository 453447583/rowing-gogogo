// 外观显示验收：头像框 / 称号 / 徽章在联机大厅、比赛名次栏、单人练习都要显示。
//   node tests/avatar_style_probe.mjs
// 截图：shots/verify/avatar-style-*.png
//
// 用独立端口 + 独立钱包文件，不碰正在跑的 3000/3001 服务。
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';

const ROOT = path.resolve('.');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/avatarcss-${stamp}`);
const port = 9950 + (Number(stamp.slice(-2)) % 20);
const HTTP_PORT = 3451;
const WS_PORT = 3452;
const walletFile = path.join(ROOT, '.tmp_build', 'avatar_style_server.json');
const devUrl = process.env.WB_URL || 'http://127.0.0.1:5199/';
const shots = path.resolve('shots/verify');
await fs.mkdir(path.dirname(walletFile), { recursive: true });
await fs.mkdir(shots, { recursive: true });

const UID = 'u_styletest01';
await fs.writeFile(walletFile, JSON.stringify({
  v: 3, boards: {}, accounts: {}, tokens: {},
  players: {
    [UID]: {
      n: '样式测试', pts: 0, earned: 0, spent: 0,
      inv: { frame_bronze: 1, title_rough: 1, badge_wave: 1 },
      equip: {
        frame: 'frame_bronze', title: 'title_rough', fx: '', paint: '', nitroFx: '',
        badges: ['badge_wave'],
      },
      log: [], at: 0,
    },
  },
}));

const server = spawn(process.execPath, ['server/server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(HTTP_PORT), WS_PORT: String(WS_PORT), LEADERBOARD_FILE: walletFile },
  stdio: ['ignore', 'ignore', 'pipe'],
});
const child = spawn(edge, [
  '--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1440,810', 'about:blank',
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
async function pageShot(file) {
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(path.join(shots, file), Buffer.from(r.data, 'base64'));
  ok(true, '截图 ' + file);
}
function seedBrowser() {
  return evaluate(`localStorage.setItem('rr-uid','${UID}');
    localStorage.setItem('rr-name','样式测试');
    localStorage.setItem('rr-account-token','probe-token');1`);
}

try {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${HTTP_PORT}/`); if (r.ok) break; } catch {}
    await sleep(150);
  }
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
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false });

  console.log('\n[1] 联机房间（局域网端口）左下玩家栏');
  await cdp('Page.navigate', { url: `${devUrl}?ws=${WS_PORT}` });
  await sleep(3000);
  await waitFor(`typeof document.querySelector('#btn-entry-lan')?.onclick === 'function'`, 30000);
  await seedBrowser();
  await evaluate(`document.querySelector('#btn-entry-lan').click();1`);
  await waitFor(`!!document.querySelector('#btn-host')?.offsetParent`, 10000);
  await evaluate(`document.querySelector('#btn-host').click();1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 30000);
  await waitFor(`!!document.querySelector('#lobby-players .p-title-img')`, 15000);
  await sleep(600);
  await pageShot('avatar-style-lobby-lan.png');
  const lobbyGeo = JSON.parse(val(await evaluate(`JSON.stringify((()=>{
    const row=document.querySelector('#lobby-players .player-row');
    const frame=row?.querySelector('.av-frame');
    const r=(e)=>{if(!e)return null;const b=e.getBoundingClientRect();return {w:Math.round(b.width),h:Math.round(b.height)};};
    return {frameSrc:frame?.getAttribute('src'),frameRect:r(frame),avRect:r(row?.querySelector('.pavatar')),
      titleSrc:row?.querySelector('.p-title-img')?.getAttribute('src'),
      badges:[...row?.querySelectorAll('.p-badge')||[]].map(e=>e.getAttribute('src')),
      style:JSON.stringify(window.__netStyle||{})};
  })())`)));
  console.log('  ' + JSON.stringify(lobbyGeo));
  ok((lobbyGeo.frameSrc || '').includes('frame_coral'), '联机房间玩家行显示珊瑚浪花框 PNG', lobbyGeo.frameSrc);
  ok(lobbyGeo.frameRect?.w > lobbyGeo.avRect?.w, '框按 hole 放大，罩在头像外侧', lobbyGeo);
  ok((lobbyGeo.titleSrc || '').includes('title_fantasy'), '称号字牌 PNG 显示', lobbyGeo.titleSrc);
  ok((lobbyGeo.badges || []).some((s) => (s || '').includes('badge_s_surf')), '徽章小图显示', lobbyGeo.badges);

  console.log('\n[1b] 背包里取消装备 / 重新装备');
  const openBag = async () => {
    await evaluate(`document.querySelector('#name-plate').click();1`);
    await waitFor(`!document.querySelector('#wallet-panel')?.classList.contains('hidden')`, 8000);
    await evaluate(`document.querySelector('#wallet-panel [data-ws-view="bag"]').click();1`);
    await sleep(300);
  };
  const bagState = async () => val(await evaluate(`JSON.stringify({
    frameBtn: !!document.querySelector('#wallet-panel [data-ws-unequip][data-ws-slot="frame"]'),
    badgeBtn: !!document.querySelector('#wallet-panel [data-ws-unequip][data-ws-slot="badge"]'),
    frameOnRow: !!document.querySelector('#lobby-players .av-frame'),
    badges: [...document.querySelectorAll('#lobby-players .p-badge')].length,
    equip: (()=>{try{return JSON.parse(localStorage.getItem('rr-wallet-cache')||'{}').equip||{};}catch{return {};}})(),
  })`));

  await openBag();
  let bs = JSON.parse(await bagState());
  ok(bs.frameBtn, '背包里已装备的框有「卸下」按钮');
  ok(bs.badgeBtn, '背包里已装备的徽章有「卸下」按钮');

  await evaluate(`document.querySelector('#wallet-panel [data-ws-unequip][data-ws-slot="frame"]').click();1`);
  await sleep(900);
  bs = JSON.parse(await bagState());
  ok(bs.equip?.frame === '', '点「卸下」后服务端钱包里的框槽清空', bs.equip);
  ok(bs.frameOnRow === false, '房间玩家行的头像框同步消失', bs.frameOnRow);

  await evaluate(`document.querySelector('#wallet-panel [data-ws-equip][data-ws-slot="frame"]').click();1`);
  await sleep(900);
  bs = JSON.parse(await bagState());
  ok(bs.equip?.frame === 'frame_bronze' && bs.frameOnRow === true, '点「装备」后框回到房间玩家行', bs);

  await evaluate(`document.querySelector('#wallet-panel [data-ws-unequip][data-ws-slot="badge"]').click();1`);
  await sleep(900);
  bs = JSON.parse(await bagState());
  ok((bs.equip?.badges || []).length === 0 && bs.badges === 0, '徽章「卸下」后房间里的徽章同步消失', bs);
  await evaluate(`document.querySelector('#wallet-panel [data-ws-equip][data-ws-slot="badge"]').click();1`);
  await sleep(900);
  await pageShot('avatar-style-bag-unequip.png');
  await evaluate(`document.querySelector('#wallet-panel [data-ws="close"]').click();1`);
  await sleep(300);

  console.log('\n[2] 比赛内名次栏 / 天梯 HUD');
  await evaluate(`document.querySelector('#btn-start-race').click();1`);
  await waitFor(`!!window.__game?.localBoat`, 60000);
  await waitFor(`!!document.querySelector('#hud-rank .rank-row')`, 20000);
  await sleep(600);
  await pageShot('avatar-style-race-lan.png');
  const raceGeo = JSON.parse(val(await evaluate(`JSON.stringify((()=>{
    const row=[...document.querySelectorAll('#hud-rank .rank-row')].find(e=>e.classList.contains('me'))
      || document.querySelector('#hud-rank .rank-row');
    return {frameSrc:row?.querySelector('.av-frame')?.getAttribute('src'),
      titleSrc:row?.querySelector('.rank-title-img')?.getAttribute('src'),
      badges:[...(row?.querySelectorAll('.p-badge')||[])].map(e=>e.getAttribute('src')),
      rankHtml:row?.outerHTML.slice(0,600)};
  })())`)));
  console.log('  ' + JSON.stringify(raceGeo));
  ok((raceGeo.frameSrc || '').includes('frame_coral'), '比赛名次栏显示头像框 PNG', raceGeo.frameSrc);
  ok((raceGeo.titleSrc || '').includes('title_fantasy'), '比赛名次栏显示称号 PNG', raceGeo.titleSrc);
  ok((raceGeo.badges || []).some((s) => (s || '').includes('badge_s_surf')), '比赛名次栏显示徽章', raceGeo.badges);

  console.log('\n[3] 单人练习（本机钱包缓存）');
  await cdp('Page.navigate', { url: devUrl });
  await sleep(3000);
  await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 30000);
  await seedBrowser();
  await evaluate(`localStorage.setItem('rr-wallet-cache',JSON.stringify({
    v:1, pts:0, inv:{frame_bronze:1,title_rough:1,badge_wave:1},
    equip:{frame:'frame_bronze',title:'title_rough',fx:'',paint:'',nitroFx:'',badges:['badge_wave']},log:[]
  }));location.reload();1`);
  await sleep(3500);
  await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 30000);
  await seedBrowser();
  await evaluate(`document.querySelector('#btn-solo').click();1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 30000);
  await waitFor(`!!document.querySelector('#lobby-players .p-title-img')`, 15000);
  await sleep(600);
  await pageShot('avatar-style-lobby-solo.png');
  const soloGeo = JSON.parse(val(await evaluate(`JSON.stringify((()=>{
    const row=document.querySelector('#lobby-players .player-row');
    return {frameSrc:row?.querySelector('.av-frame')?.getAttribute('src'),
      titleSrc:row?.querySelector('.p-title-img')?.getAttribute('src'),
      badges:[...row?.querySelectorAll('.p-badge')||[]].map(e=>e.getAttribute('src'))};
  })())`)));
  console.log('  ' + JSON.stringify(soloGeo));
  ok((soloGeo.frameSrc || '').includes('frame_coral'), '单人玩家行也显示已拥有的框', soloGeo.frameSrc);
  ok((soloGeo.titleSrc || '').includes('title_fantasy'), '单人玩家行显示称号', soloGeo.titleSrc);
  ok((soloGeo.badges || []).some((s) => (s || '').includes('badge_s_surf')), '单人玩家行显示徽章', soloGeo.badges);

  console.log('\n[4] 控制台错误');
  const real = errors.filter((e) => !/effekseer\.min\.js|wasm:\/\/wasm/.test(e));
  ok(real.length === 0, '无未捕获异常', real.slice(0, 3));
  console.log('\n结果: ' + (fails.length ? `失败 ${fails.length} 项` : '全部通过'));
  if (fails.length) console.log(fails.join('\n'));
} catch (e) {
  console.error('探针异常: ' + (e?.stack || e));
  fails.push('PROBE EXCEPTION: ' + e.message);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
  try { await fs.unlink(walletFile); } catch {}
}
process.exitCode = fails.length ? 1 : 0;
