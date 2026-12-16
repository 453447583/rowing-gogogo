// 大乱斗组队赛验收：node tests/arena_team_probe.mjs 3|5
// 3 AI = 2v2，5 AI = 3v3；同时截一张含左上角小地图的实机图。
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const ai = Number(process.argv[2] || 5);
const expect = ai === 3 ? 2 : 3;
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-team-' + ai + '-' + Date.now());
const port = 9500 + ai, httpPort = 5173;
const shot = `D:/3dgame-tmp/arena_team_${ai}ai.jpg`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {} await wait(200); }
const child = spawn(edge, ['--headless=new', '--no-sandbox', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1280,720', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
let ws; const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {} await wait(200); }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (/texImage2D|getParameter|effekseer|null function/.test(msg)) return; errors.push(msg); }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => { const t = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } }); }); };
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || ''); return r.result?.value; };
  const waitFor = async (expr, to = 60000, label = '') => { const t0 = Date.now(); let last; while (Date.now() - t0 < to) { last = await ev(expr); if (last) return last; await wait(200); } throw new Error('timeout [' + label + '] ' + JSON.stringify(last)); };
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, 'mode');
  await ev('document.querySelector("#lobby-pick-body [data-format=\\"team\\"]")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-format=\\"team\\"].selected")', 20000, 'team-format');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev(`(function(){const s=document.querySelector("#sel-ai");if(s){s.value="${ai}";if(s.onchange)s.onchange();}return 1})()`);
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 90000, 'boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(1280,720);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await wait(700);

  const info = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    const ps=[...b.players.values()].map(p=>({id:p.id,team:p.team,z:+p.footPos.z.toFixed(1)}));
    return JSON.stringify({format:b.format,count:ps.length,blue:ps.filter(p=>p.team==='blue').length,
      red:ps.filter(p=>p.team==='red').length,negBlue:ps.filter(p=>p.team==='blue').every(p=>p.z<0),
      posRed:ps.filter(p=>p.team==='red').every(p=>p.z>0),mm:!!b.hudData().arenaMinimap,
      myTeam:b.hudData().arenaMinimap?.myTeam});
  })()`));
  console.log(`组队 ${expect}v${expect}（${ai} AI）：`, JSON.stringify(info));
  ok(info.format === 'team' && info.count === expect * 2, `组队赛制生成 ${expect}v${expect}`);
  ok(info.blue === expect && info.red === expect, '蓝红人数相等');
  ok(info.negBlue && info.posRed, '蓝方 -z / 红方 +z，按半场对称出生');
  ok(info.mm, '小地图数据可用');

  const mmPx = JSON.parse(await ev(`(function(){
    const cv=document.querySelector('#minimap'); if(!cv) return JSON.stringify({has:false});
    const ctx=cv.getContext('2d'); const s=cv.width; const px=Math.round(s*0.25);
    // 避开中路和单位点，只取左半场底色
    const top=ctx.getImageData(px, Math.round(s*0.22), 1, 1).data;
    const bot=ctx.getImageData(px, Math.round(s*0.78), 1, 1).data;
    const wrap=document.querySelector('#minimap-wrap');
    return JSON.stringify({has:true, visible:wrap?getComputedStyle(wrap).display!=='none':false,
      top:[...top].slice(0,3), bot:[...bot].slice(0,3)});
  })()`));
  console.log('小地图像素：', JSON.stringify(mmPx));
  ok(mmPx.has && mmPx.visible, '左上角小地图可见');
  ok(mmPx.top[0] > mmPx.top[2] && mmPx.bot[2] > mmPx.bot[0], '小地图上半红 / 下半蓝');

  const png = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
  fs.writeFileSync(shot, Buffer.from(png.data, 'base64'));
  console.log('截图：' + shot);
  if (errors.length) { console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   ')); fail('页面有未捕获异常'); }
  console.log(`大乱斗组队 ${expect}v${expect} 验收：PASS`);
} catch (e) { console.log('!! 失败：', e.message); if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 8).join('\n   ')); throw e; }
finally { try { ws?.close(); } catch {} child.kill('SIGKILL'); server.kill('SIGKILL'); }
