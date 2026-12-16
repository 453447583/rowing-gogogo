// 怪物模式技能音实测：释放音有没有响、命中音用的哪条、音量系数多大。
// 运行：node tests/boss_skill_sfx_audit.mjs
//
// 做法：进 boss 单人局 → 解锁音频 → 把 __audio.play 包一层记录 (name, opts) →
// 强制下车 → BOSS 摆到面前 → 按 1 施法 → 打印这 1.5 秒内所有音效调用。
// 再放大招对照，算清楚"为什么感觉不到"。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/boss-sfx-audit-' + Date.now());
const port = 9623, httpPort = 5223;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch { /* not up */ }
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1280,760', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch { /* retry */ }
    if (!tabs) await wait(200);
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
      if (/texImage2D|getParameter|effekseer|network error|WebGL/i.test(msg)) return;
      errors.push(msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 60000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await ev(expr); if (last) return last; await wait(200); }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await cdp('Runtime.enable');
  await wait(900);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('(document.querySelector("#btn-lobby-boat")||{}).click?.()');
  await waitFor('!!document.querySelector("[data-pick-tab=\'char\']")', 15000, 'char tab');
  await ev('document.querySelector("[data-pick-tab=\'char\']").click()');
  await waitFor('!!document.querySelector("[data-char-id=\'tank01\']")', 15000, 'tank card');
  await ev('document.querySelector("[data-char-id=\'tank01\']").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\'boss\']")', 20000, 'boss mode');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\'boss\']").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && !!window.__game.bossMode?.boss', 90000, 'boot');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await waitFor('!!window.__game.characterRigs.get(window.__game.bossMode.myId)?.loaded', 60000, 'rig');

  await waitFor('!!window.__audio && typeof window.__audio.unlock === "function"', 20000, 'audio');
  await ev('window.__audio.unlock()');
  await waitFor('window.__audio.ready', 30000, 'audio ready');

  // ---- ① 30 条 PVE 技能释放音静态全查（登记 + 已解码）----
  const coverage = JSON.parse(await ev(`(function(){
    const a = window.__audio;
    const chars = ['girl01','boy01','yaoshi01','shushi01','tank01'];
    const skills = ['moonSlash','earthCleave','sweepStorm','thunderRush','starFall','bladeDance',
      'swiftShot','pierceShot','flameArrow','frostArrow','starfall','shadowArrow',
      'arcaneBolt','fireball','holyNova','judgmentBeam','partyHeal','selfHeal',
      'curseField','emberSweep','shadowBolt','shadowNova','soulBurn','staffCleave',
      'tankBulwark','tankCharge','tankCleave','tankCommand','tankQuake','tankShieldBash'];
    const out = { reg: [], buf: [], all: 0 };
    // 每角色只查该角色实际拥有的 6 招，用 hasSfx 口径（登记即真）
    for (const c of chars) for (const s of skills) {
      const k = 'hero_' + c + '_' + s;
      if (a.hasSfx(k)) { out.reg.push(k); if (a.sfxBuffers.has(k)) out.buf.push(k); }
    }
    out.all = chars.length * skills.length;
    return JSON.stringify(out);
  })()`));
  console.log('① 释放音登记/解码抽查（解锁瞬间）：', coverage.reg.length, '条登记，', coverage.buf.length, '条已解码');
  await waitFor('window.__audio.sfxBuffers.has("hero_tank01_tankShieldBash") && window.__audio.sfxBuffers.has("hero_ult_tank01")',
    40000, 'skill sfx decode');
  const afterLoad = JSON.parse(await ev(`(function(){
    const a = window.__audio;
    return JSON.stringify({ total: a.sfxBuffers.size, skill: a.sfxBuffers.has('hero_tank01_tankShieldBash') });
  })()`));
  console.log('   等待解码后：总缓冲', afterLoad.total, '技能音在库', afterLoad.skill);

  // ---- ② 强制下车 + BOSS 摆到面前 ----
  await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.maxHp = 99999; me.hp = 99999; me.invuln = 0; me.vehicleHp = 1;
    if (me.boat && b.boss) me.boat.pos.set(b.boss.pos.x + 7, me.boat.pos.y, b.boss.pos.z + 2);
    return 1;
  })()`);
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId)?.onFoot === true', 90000, 'onFoot');
  await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.maxHp = 99999; me.hp = 99999; me.invuln = 0; me.silenceT = 0; me.castLockT = 0;
    me.teamUltLockT = 0; b.teamUltPending = null; b.teamUltCast = null;
    for (const s of b.heroSkills || []) s.cdLeft = 0;
    if (b.boss) {
      b.boss.pos.x = me.footPos.x + 2.5; b.boss.pos.z = me.footPos.z;
      b.boss.freeze = 99; b.boss.root = 99;
    }
    return 1;
  })()`);
  await wait(500);

  // ---- ③ 包一层 play，录下 1 键释放 + 命中 ----
  const state = await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    return JSON.stringify({ phase: b.phase, dead: !!b.boss?.dead, onFoot: !!me?.onFoot,
      lock: +(me?.castLockT || 0).toFixed(2), silence: +(me?.silenceT || 0).toFixed(2),
      cds: (b.heroSkills||[]).map((s)=>s.id+':'+(+(s.cdLeft||0).toFixed(1))).join(','),
      dist: b.boss ? +Math.hypot(me.footPos.x-b.boss.pos.x, me.footPos.z-b.boss.pos.z).toFixed(1) : -1 });
  })()`);
  console.log('   施法前状态:', state);
  await ev(`(function(){
    const a = window.__audio;
    window.__probePlays = [];
    if (!a.__origPlay) a.__origPlay = a.play.bind(a);
    a.play = (name, opts) => { window.__probePlays.push({ name, vol: opts?.vol ?? 1, gap: opts?.gap ?? 0, at: opts?.at ?? 0 }); return a.__origPlay(name, opts); };
    return 1;
  })()`);
  await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    for (const s of b.heroSkills || []) s.cdLeft = 0;
    if (b.boss) { b.boss.pos.x = me.footPos.x + 1.2; b.boss.pos.z = me.footPos.z; }
    b.input.keys.add('2');
    return 1;
  })()`);
  const cond = await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    return JSON.stringify({ has1: b.input.keys.has('1'), alive: !!me.alive,
      teamUltHeld: !!((me.teamUltLockT||0)>0 || b.teamUltPending || b.teamUltCast),
      casting: (me.castLockT||0)>0, cd0: +(b.heroSkills[0]?.cdLeft||0).toFixed(2),
      silence: +(me.silenceT||0).toFixed(2) });
  })()`);
  console.log('   按下 1 的瞬时条件:', cond);
  await wait(260);
  await ev('window.__game.bossMode.input.keys.delete("2"), 1');
  await wait(1600);
  const skillPlays = JSON.parse(await ev('JSON.stringify(window.__probePlays)'));
  console.log('② 按 1 后 1.9s 内的音效调用：');
  for (const p of skillPlays) console.log('   ', p.name, 'vol=', p.vol, 'gap=', p.gap, 'at=', p.at);

  // ---- ④ 大招对照 ----
  await ev('window.__probePlays = []');
  await ev('window.__game.bossMode.input.keys.add("0"), 1');
  await wait(260);
  await ev('window.__game.bossMode.input.keys.delete("0"), 1');
  await wait(2200);
  const ultPlays = JSON.parse(await ev('JSON.stringify(window.__probePlays)'));
  console.log('③ 按 0（大招）后的音效调用：');
  for (const p of ultPlays) console.log('   ', p.name, 'vol=', p.vol, 'gap=', p.gap, 'at=', p.at);

  const release = skillPlays.filter((p) => /^hero_tank01_/.test(p.name));
  const hits = skillPlays.filter((p) => /^(boss_|weak_crit|boss_damage)/.test(p.name));
  console.log('\n=== 判定 ===');
  console.log('释放音调用:', release.length ? release.map((p) => p.name).join(', ') : '**没有**');
  console.log('命中音调用:', hits.length ? hits.map((p) => p.name).join(', ') : '**没有**');
  console.log('释放音 opts.vol:', release.map((p) => p.vol).join(','), '（表内 SAMPLE_VOL 也是 0.8 → 有效 0.64）');
  console.log('JS 异常:', errors.length ? errors.slice(0, 3).join(' | ') : '无');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child);
  killTree(server);
}
