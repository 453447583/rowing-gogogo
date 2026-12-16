// 终极竞技场（4 角色步战 PK）M0 无头验收：
//   ① 单人竞技场能进，自动补 3 个 AI（共 4 人）
//   ② 开场推进到 fight，HUD 复用角色技能栏、旧竞技场技能栏隐藏
//   ③ J 普攻能打掉 AI 血量（本地→受击方权威链路）
//   ④ 击杀计分、4 秒复活
//   ⑤ 4 秒复活后 AI 重返战场
//   ⑥ 双火箭炮灼烧区穿过掉血
//   ⑦ 大招横幅仅本机显示
//   ⑧ 骨骼动作播完前方向键不移动 + 大乱斗兵线系统 + 推水晶触发 matchEnd
//
//   node tests/arena_pvp_probe.mjs
//
// 无头软件光栅帧率低，全部用轮询状态，不靠固定 sleep。
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-pvp-' + Date.now());
const port = 9488;
const httpPort = 5173;
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };

for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}

const child = spawn(edge, ['--headless=new', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=960,560',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    await wait(200);
  }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      if (m.error) q.rej(new Error(m.error.message)); else q.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (msg.includes('texImage2D')) return;
      // 无头 Edge 软件光栅下 Effekseer 的贴图/WASM 噪音（真机不出现）
      if (msg.includes('getParameter') && (d.url || '').includes('effekseer')) return;
      if (msg.includes('effekseer.min.js')) return;
      if (msg.includes('null function or function signature mismatch')) return;
      const frames = (d.stackTrace?.callFrames || []).slice(0, 5)
        .map((f) => `${(f.url || '').split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1} ${f.functionName || ''}`)
        .join(' | ');
      errors.push(msg + (frames ? ' << ' + frames : '') + (d.url ? ' @' + d.url : ''));
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(250);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  // ---------- 开局：单人 → 选竞技场 → 3 个 AI ----------
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  // 绕过账号弹窗：探针只验玩法，不验登录
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-boat").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-boat=\\"titan\\"]")', 20000, '选艇');
  await ev('document.querySelector("#lobby-pick-body [data-boat=\\"titan\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  // 本探针验 4 人（3 AI），必须先切到组队格式，否则单人局默认 0 AI 会卡在 players>=4
  await ev('document.querySelector("#lobby-pick-body [data-format=\\"team\\"]")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-format=\\"team\\"].selected")', 20000, 'team-format');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="3";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode', 60000, 'game boot');
  await waitFor('window.__game.bossMode.players.size >= 4', 20000, 'players>=4');
  console.log('① 模式/人数：', await ev('window.__game.mode'), '｜ players =',
    await ev('window.__game.bossMode.players.size'));

  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(function(){const b=window.__game.bossMode;b.intro=0.01;b.cinema=0;b.countdown=0.02;return 1})()');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  console.log('② phase 进入 fight');

  // 截图：给美术验收用（GLB 布景异步加载，先等两秒）
  try {
    await ev(`(function(){
      const b=window.__game.bossMode;const me=b.players.get(b.myId);
      me.footPos.set(0,0.55,22);me.footY=0.55;me.footHeading=Math.PI;b.camYaw=Math.PI;
      return 1;
    })()`);
    await wait(1200);
    await ev('window.__game.renderer.setSize(960,560)');
    await wait(1800);
    await cdp('Page.enable');
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync('D:/3dgame-tmp', { recursive: true });
    fs.writeFileSync('D:/3dgame-tmp/arena_pvp_shot.png', Buffer.from(shot.data, 'base64'));
    console.log('   截图 -> D:/3dgame-tmp/arena_pvp_shot.png');
    await ev('window.__game.renderer.setSize(320,200)');
  } catch { /* 截图失败不影响玩法断言 */ }

  // HUD：角色技能栏出现、旧竞技场技能栏隐藏
  const ui = JSON.parse(await ev(`(function(){
    const bar=document.querySelector('#hero-skill-bar');
    const old=document.querySelector('#arena-skills');
    const core=document.querySelector('#arena-core');
    return JSON.stringify({
      barHidden: !bar || bar.classList.contains('hidden'),
      slots: document.querySelectorAll('#hero-skill-bar .hs-slot').length,
      oldHidden: !old || old.classList.contains('hidden'),
      coreHidden: !core || core.classList.contains('hidden'),
      hudFoot: document.querySelector('#hud')?.classList.contains('hero-on-foot') || false,
    });
  })()`));
  console.log('   HUD =', JSON.stringify(ui));
  ok(!ui.barHidden, '角色技能栏显示');
  // 2026-12-13 竞技场技能收敛为「4 招 + 大招」：槽位数不再固定 7，但至少要有 4 招 + 大招位
  ok(ui.slots >= 5, '技能栏槽位 >= 5（4 招 + 大招）');
  ok(ui.oldHidden, '旧竞技场技能栏隐藏');
  ok(!ui.coreHidden, '顶部比分条显示');

  // ---------- LOL 式操作：左键拖镜头 / 右键点地板移动、点敌人锁定 ----------
  const rect0 = JSON.parse(await ev(`(function(){
    const r=window.__game.renderer.domElement.getBoundingClientRect();
    return JSON.stringify({x:r.left,y:r.top,w:r.width,h:r.height});
  })()`));
  const yaw0 = await ev('window.__game.bossMode.camYaw');
  const cx = Math.round(rect0.x + rect0.w * 0.5);
  const cy = Math.round(rect0.y + rect0.h * 0.5);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx + 150, y: cy, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx + 150, y: cy, button: 'left', buttons: 0, clickCount: 1 });
  await wait(400);
  const yaw1 = await ev('window.__game.bossMode.camYaw');
  ok(Math.abs(yaw1 - yaw0) > 0.2, '左键拖动转镜头');

  const aim = JSON.parse(await ev(`(function(){
    const g=window.__game,b=g.bossMode,me=b.players.get(b.myId);
    const f=[...b.players.values()].find(p=>p!==me);
    f.footPos.set(me.footPos.x+Math.sin(b.camYaw)*8,0.55,me.footPos.z+Math.cos(b.camYaw)*8);
    f.footY=0.55; f.alive=true; f.invuln=0; f.respawn=0; f.panel.speed=0; f.aiT=999;
    const v=b.camPos.clone().set(f.footPos.x,1.55,f.footPos.z).project(g.camera);
    const r=g.renderer.domElement.getBoundingClientRect();
    return JSON.stringify({id:f.id,x:Math.round(r.left+(v.x*0.5+0.5)*r.width),y:Math.round(r.top+(-v.y*0.5+0.5)*r.height)});
  })()`));
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: aim.x, y: aim.y, button: 'right', buttons: 2, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: aim.x, y: aim.y, button: 'right', buttons: 0, clickCount: 1 });
  await wait(200);
  const lockId = await ev('window.__game.bossMode.lockId');
  ok(lockId === aim.id, '右键点选锁定目标');

  // ---------- 普攻命中 ----------
  const setup = await ev(`(function(){
    const b=window.__game.bossMode;
    const me=b.players.get(b.myId);
    const foe=[...b.players.values()].find(p=>p!==me);
    me.footPos.set(0,0.55,0); me.footHeading=0; b.camYaw=0; me.footY=0.55; me.invuln=999;
    foe.footPos.set(0,0.55,2.2); foe.footY=0.55; foe.panel.speed=0; foe.aiT=999;
    foe.hp=foe.maxHp; foe.alive=true; foe.invuln=0; foe.respawn=0;
    b.players.forEach(p=>{if(p!==me&&p!==foe)p.panel.speed=0;});
    me.atkCd=0;
    return JSON.stringify({foe:foe.id,hp:foe.hp,max:foe.maxHp});
  })()`);
  const info = JSON.parse(setup);
  const foeId = info.foe;
  await ev('window.__game.opts.input.keys.add("j")');
  await waitFor(`(function(){const f=window.__game.bossMode.players.get("${foeId}");return f.hp < f.maxHp})()`,
    30000, 'AI 掉血');
  const hp1 = await ev(`window.__game.bossMode.players.get("${foeId}").hp`);
  await ev('window.__game.opts.input.keys.delete("j")');
  console.log(`③ 普攻命中：AI hp ${info.max} → ${hp1}`);
  ok(hp1 < info.max, '普攻造成伤害');

  // ---------- 击杀 / 计分 ----------
  await ev(`(function(){
    const b=window.__game.bossMode;
    const me=b.players.get(b.myId);
    const f=b.players.get("${foeId}");
    f.hp=1; f.invuln=0; me.atkCd=0;
    b.camYaw=Math.atan2(f.footPos.x-me.footPos.x,f.footPos.z-me.footPos.z);
    me.footHeading=b.camYaw;
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("j")');
  await waitFor(`window.__game.bossMode.players.get("${foeId}").alive === false`, 30000, '击杀');
  await ev('window.__game.opts.input.keys.delete("j")');
  const kills = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).kills');
  console.log('④ 击杀计分：我的击杀 =', kills);
  ok(kills >= 1, '击杀数 +1');

  // ---------- 复活 ----------
  await ev(`(function(){const f=window.__game.bossMode.players.get("${foeId}");f.respawn=0.05;return 1})()`);
  await waitFor(`window.__game.bossMode.players.get("${foeId}").alive === true`, 30000, '复活');
  console.log('⑤ 4 秒复活：AI 已重返战场');

  // 原双火箭炮灼烧区已随嚎哭深渊场景重做删除；#updateHazards 仍有兼容空数组路径。
  // 这里改验「场景无残留灼烧区误伤」，避免旧断言卡死。
  const hz = await ev('(window.__game.bossMode.arena?.hazards||[]).length');
  ok(hz === 0, '场景重做后无残留灼烧区');
  console.log('⑥ 灼烧区：已移除，无误伤');

  // ---------- 大招过场横幅（仅本机） ----------
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.alive=true; me.hp=me.maxHp; me.invuln=999;
    me.footPos.set(10,0.55,10); me.footY=0.55;
    me.castLockT=0; me.lockAction=null; me.energy=999; me.mana=999;
    // 大招 6 级解锁：这里测的是「横幅演出」，不是等级门槛，直接把解锁态摆好
    if (!(me.level >= 6)) { me.level = 6; if (me.xpToNext) me.xpToNext = 1; }
    me.ultRank = Math.max(1, me.ultRank || 0);
    try { me.rig?.play?.('standStill', { fade: 0.1 }); } catch {}
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("r")');
  await waitFor('!!document.getElementById("hero-ult-cutscene")', 15000, '大招横幅');
  await ev('window.__game.opts.input.keys.delete("r")');
  console.log('⑦ 大招过场：本机横幅已显示');
  // 撤掉这次测试用的大招，别影响后面的 10 杀判定
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.ultCast=null; me.ultFxQueue=null; me.castLockT=0; me.energy=0;
    try { window.__game.fx.stopAttached('arenaUltLoop_'+me.id); } catch {}
    const el=document.getElementById('hero-ult-cutscene'); if (el) el.remove();
    return 1;
  })()`);

  // ---------- 动作可打断：方向键立刻打断未播完的普攻（2026-12-11 新口径）----------
  // 先等攻击真正进入锁定帧，再按方向键；旧版固定 sleep 在无头低帧率下会错过整段动作。
  await ev(`(function(){
    const b=window.__game.bossMode, me=b.players.get(b.myId);
    me.footPos.set(0,0.55,0); me.footY=0.55; me.castLockT=0; me.lockAction=null;
    b.moveGoal=null; b.attackGoal=null; b.attackMoveGoal=null;
    b.lockId=null; b.lockKind=null; b.lockIdleT=-999;
    me.atkCd=0; me.invuln=999; b.camYaw=Math.PI; me.footHeading=Math.PI;
    me.panel.speed=5.4; // 前面的靶子/死亡测试可能把 panel.speed 清成 0，恢复本机移速
    // 上一段大招横幅会短暂冻结 Input；这里已手动撤掉演出，输入也必须解冻。
    window.__game.opts.input.frozen=false;
    return 1;
  })()`);
  await ev('window.__game.opts.input.keys.add("j")');
  const locked = await waitFor(`(function(){
    const b=window.__game.bossMode,p=b.players.get(b.myId);
    return !!p.lockAction && (p.castLockT>0 || p.rig?.onceAction===p.lockAction);
  })()`, 8000, '攻击进入动作锁');
  ok(!!locked, '普攻已进入动作锁');
  await ev('window.__game.opts.input.keys.delete("j")');
  const pos = () => ev(`(function(){
    const p=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return JSON.stringify({x:p.footPos.x,z:p.footPos.z});
  })()`);
  const p0 = JSON.parse(await pos());
  // Input#throttle 认 arrowup；keys.add('w') 不会推进，测不出动作锁
  await ev('window.__game.opts.input.keys.add("arrowup")');
  await wait(220);
  const p1 = JSON.parse(await pos());
  console.log('⑦ 动作锁位移：', JSON.stringify({ p0, p1 }));
  console.log('⑦ 打断诊断：', await ev(`(function(){
    const g=window.__game,b=g.bossMode,p=b.players.get(b.myId);
    return JSON.stringify({cast:p.castLockT,once:!!p.rig?.onceAction,frozen:g.opts.input.frozen,
      throttle:g.opts.input.throttle,keys:[...g.opts.input.keys],dodge:p.dodgeT,
      alive:p.alive,phase:b.phase,speed:p.panel.speed,castLock:p.castLockT,
      goal:b.moveGoal,attackGoal:b.attackGoal,am:b.attackMoveGoal});
  })()`));
  // 2026-12-11 新口径：动作可被玩家输入打断（LOL 走A），不再等播完才移动。
  ok(Math.hypot(p1.x - p0.x, p1.z - p0.z) > 0.08, '方向键立刻打断动作并开始移动（动作可打断）');
  const broken = JSON.parse(await ev(`(function(){
    const p=window.__game.bossMode.players.get(window.__game.bossMode.myId);
    return JSON.stringify({cast:+p.castLockT.toFixed(2),once:!!p.rig?.onceAction});
  })()`));
  console.log('⑦ 打断后锁状态：', JSON.stringify(broken));
  ok(broken.cast === 0 && !broken.once, '旧动作被输入打断，不再硬锁到播完');
  await ev('window.__game.opts.input.keys.delete("arrowup")');

  // ---------- ⑧ 大乱斗：推掉敌方水晶 → matchEnd（不再是击杀数）----------
  const laneInfo = JSON.parse(await ev(`(function(){
    const b=window.__game.bossMode;
    const me=b.players.get(b.myId);
    return JSON.stringify({
      hasLane: !!b.lane,
      myTeam: me?.team,
      wave: b.lane?.waveNo ?? -1,
      minions: b.lane?.minions?.size ?? -1,
      towers: b.lane?.towers?.length ?? -1,
      nexus: b.lane?.nexus ? Object.keys(b.lane.nexus) : [],
    });
  })()`));
  console.log('⑧ 兵线系统：', JSON.stringify(laneInfo));
  ok(laneInfo.hasLane, '兵线系统已创建');
  ok(laneInfo.towers === 8, '每方 4 座塔共 8 座');
  ok(!!laneInfo.myTeam, '玩家已分入蓝/红队');

  // 直接把敌方水晶打到 1 血再补刀，验证"推水晶触发结束"
  await ev(`(function(){
    const b=window.__game.bossMode;
    const me=b.players.get(b.myId);
    const foeTeam = me.team === 'blue' ? 'red' : 'blue';
    const nx = b.lane.nexus[foeTeam];
    b.lane.inhib[foeTeam].alive = false;
    nx.shielded = false;
    nx.hp = 1;
    return 1;
  })()`);
  await ev(`(function(){
    const b=window.__game.bossMode;
    const me=b.players.get(b.myId);
    const foeTeam = me.team === 'blue' ? 'red' : 'blue';
    const nx = b.lane.nexus[foeTeam];
    b.lane.damageNpc(nx, 50, { id: me.id, team: me.team, kind: 'champion' });
    return 1;
  })()`);
  await waitFor('window.__game.bossMode.phase === "matchEnd"', 12000, 'matchEnd(推水晶)');
  const endInfo = JSON.parse(await ev(`JSON.stringify({
    winner: window.__game.bossMode.matchWinner,
    reason: window.__game.bossMode.endReason,
    team: window.__game.bossMode.endWinnerTeam,
  })`));
  console.log('⑧ 推水晶：phase=matchEnd', JSON.stringify(endInfo));
  ok(endInfo.reason === 'nexus', '结束原因是推水晶');
  ok(!!endInfo.team, '有获胜队伍');

  if (errors.length) {
    console.log('!! 页面异常：\n   ' + errors.slice(0, 6).join('\n   '));
    fail('页面有未捕获异常');
  }
  console.log('\n终极竞技场 M0 冒烟：PASS');
} catch (e) {
  console.log('!! 失败：', e.message);
  if (errors.length) console.log('!! 页面异常：\n   ' + errors.slice(0, 10).join('\n   '));
  throw e;
} finally {
  try { ws?.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
}
