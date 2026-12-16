// 嚎哭深渊场景视觉截图：地面雪地石板 / 海草 / 火盆 / LOL 血条 / 蓝色魔法弹
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-shot-' + Date.now());
const port = 9499;
const httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,720',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
let ws;
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    await wait(200);
  }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); } });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + method)), 45000);
    pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } }); });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: `(function(){try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true }); return r.result?.value; };
  const waitFor = async (expr, to = 60000, label = '') => { const t0 = Date.now(); let last; while (Date.now() - t0 < to) { last = await ev(expr); if (last) return last; await wait(200); } throw new Error('timeout [' + label + '] ' + JSON.stringify(last)); };
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")',25000,'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")',20000,'mode drawer');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 90000, 'boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  // 催一波小兵
  await ev('(function(){const l=window.__game.bossMode.lane;l.waveNo=2;l.waveT=0.01;return 1})()');
  await wait(3500);
  const fs = await import('node:fs');
  fs.mkdirSync('D:/3dgame-tmp', { recursive: true });

  // 冻结相机：Game 每帧会调 bossMode.updateCamera 把相机拉回跟随视角，
  // 截图时临时替换为空函数，否则刚设的俯视镜头下一帧就被覆盖。
  await ev(`(function(){
    const b=window.__game.bossMode;
    b.__origUpdateCamera = b.updateCamera;
    b.updateCamera = function(){};
    return 1;
  })()`);

  // 场景全貌：中路俯视
  await ev(`(function(){
    const g=window.__game,b=g.bossMode,lane=b.lane;
    g.renderer.setSize(1280,720);
    g.camera.position.set(0, 34, 0); g.camera.lookAt(0,0,6); g.camera.updateMatrixWorld(true);
    g.post.render(1/60); return 1;
  })()`);
  let s = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
  fs.writeFileSync('D:/3dgame-tmp/howling_overview.jpg', Buffer.from(s.data, 'base64'));

  // 塔+血条+魔法弹特写：把英雄放进红塔射程，等塔开火
  await ev(`(function(){
    const b=window.__game.bossMode,lane=b.lane;
    const t=lane.towers.find(q=>q.team==='red'&&q.alive);
    for(const [id,m] of [...lane.minions]){m.alive=false;lane.minions.delete(id);}
    const me=b.players.get(b.myId); me.team='blue'; me.footPos.set(t.x,0.55,t.z+1.5); me.invuln=999; me.alive=true;
    t.atkT=0; return 1;
  })()`);
  // 等炮弹出现，抓一帧
  await wait(380);
  await ev(`(function(){
    const g=window.__game,b=g.bossMode,lane=b.lane;
    const t=lane.towers.find(q=>q.team==='red'&&q.alive);
    g.camera.position.set(t.x+8, 7, t.z+9); g.camera.lookAt(t.x,2,t.z); g.camera.updateMatrixWorld(true);
    g.post.render(1/60); return 1;
  })()`);
  s = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
  fs.writeFileSync('D:/3dgame-tmp/howling_tower_bar.jpg', Buffer.from(s.data, 'base64'));
  console.log('截图完成: D:/3dgame-tmp/howling_overview.jpg / howling_tower_bar.jpg');
} catch (e) { console.log('探针失败:', e.message); }
finally { try { ws?.close(); } catch {} child.kill('SIGKILL'); server.kill('SIGKILL'); }
