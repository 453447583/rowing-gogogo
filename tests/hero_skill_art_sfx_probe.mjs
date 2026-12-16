// 2026-12-14 交付包 1/2 验收探针：36 张技能图标 + 14 条技能音效是否真的接上。
// 运行：node tests/hero_skill_art_sfx_probe.mjs
//
// 覆盖：
//   ① 技能栏 7 格（6 招 + 大招）+ 闪避格都换成了 /icons/skills/** 的真图，且图能解码（naturalWidth=256）
//   ② 7 格图标互不重复（防"同一张图复制 7 份"）
//   ③ 14 条音效都被 AudioEngine 真正解码进 sfxBuffers（不是只写进 SFX_SAMPLES 表）
//   ④ 按 0 放大招 → 播 hero_ult_tank01
//   ⑤ 举盾（3 键）→ 播 shield_brace
//   ⑥ 起跳/落地 → foot_jump / foot_land_*；闪避 → hero_common_dodge
//   ⑦ 没有 JS 异常
//
// 大厅链对齐 tests/_tmp_tank_ult_pve_shot.mjs（怪物模式 + 选磐盾 + 把艇耐久压到 1 让 BOSS 打碎下车），
// 因为技能栏只在 onFoot 时才渲染，直接改 me.onFoot 会被每帧状态机覆盖。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

/**
 * 解析 mp3 第一个合法帧头，返回文件的真实采样率/声道。
 * 必须看文件本体：浏览器 decodeAudioData 会按 AudioContext 的 48k 重采样，
 * buffer.sampleRate 反映不了「素材是不是 44.1k」这件事。
 */
function mp3Header(file) {
  let d;
  try { d = fs.readFileSync(file); } catch { return null; }
  let off = 0;
  if (d.subarray(0, 3).toString() === 'ID3' && d.length > 10) {
    off = 10 + ((d[6] << 21) | (d[7] << 14) | (d[8] << 7) | d[9]);
  }
  for (let i = off; i < d.length - 4; i++) {
    if (d[i] !== 0xff || (d[i + 1] & 0xe0) !== 0xe0) continue;
    const ver = (d[i + 1] >> 3) & 0x03;
    const layer = (d[i + 1] >> 1) & 0x03;
    const br = (d[i + 2] >> 4) & 0x0f;
    const sr = (d[i + 2] >> 2) & 0x03;
    if (ver !== 3 || layer !== 1 || br === 0 || br === 15 || sr === 3) continue;
    return { rate: [44100, 48000, 32000][sr], mono: ((d[i + 3] >> 6) & 0x03) === 3, kbps: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][br] };
  }
  return null;
}

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/artprobe-' + Date.now());
const port = 9562, httpPort = 5173;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label) => { if (c) console.log('  ✓ ' + label); else fail(label); };
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch { /* not up yet */ }
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=960,600',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
try {
  let tabs = null;
  for (let i = 0; i < 90 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch { /* retry */ }
    await wait(200);
  }
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0; const pending = new Map(); const errors = [];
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
      if (/texImage2D|getParameter|effekseer|null function|WebGLProgram/.test(msg)) return;
      errors.push(msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 45000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){try{return (${expr});}catch(e){return 'ERR:'+e.message;}})()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout, label) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) { last = await ev(expr); if (last) return last; await wait(200); }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await cdp('Runtime.enable');
  await wait(900);
  await waitFor(`document.readyState !== 'loading' && location.port === '${httpPort}'`, 60000, 'load');
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  // 选磐盾（35 张里它 7 格齐全，且 3 键是 guard 类，能验到 shield_brace）
  await ev('(document.querySelector("#btn-lobby-boat")||{}).click?.()');
  await waitFor('!!document.querySelector("[data-pick-tab=\'char\']")', 15000, 'char tab');
  await ev('document.querySelector("[data-pick-tab=\'char\']").click()');
  await waitFor('!!document.querySelector("[data-char-id=\'tank01\']")', 15000, 'tank card');
  await ev('document.querySelector("[data-char-id=\'tank01\']").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  // 怪物模式
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\'boss\']")', 20000, 'boss mode');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\'boss\']").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && !!window.__game.bossMode?.boss', 90000, 'boot');
  await waitFor('window.__game.bossMode.phase === "fight"', 120000, 'fight');
  await waitFor('!!window.__game.characterRigs.get(window.__game.bossMode.myId)?.loaded', 60000, 'rig');
  await wait(600);
  console.log('① 怪物模式战斗已开始');

  const hero = await ev(`(function(){
    const b = window.__game.bossMode;
    return b.heroId || window.__game.characterRigs.get(b.myId)?.def?.id || b.charRigs.get(b.myId)?.def?.id || '';
  })()`);
  console.log('   主角:', hero);
  ok(hero === 'tank01', '本机主角是 tank01（磐盾，7 格图标 + 大招音 + 举盾音都在交付包里）');

  // 把艇耐久压到 1 并贴到 BOSS 面前：让 BOSS 的一次攻击把船打碎 → 自然下车
  await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    me.maxHp = 99999; me.hp = 99999; me.invuln = 0;
    me.vehicleHp = 1;
    if (me.boat && b.boss) me.boat.pos.set(b.boss.pos.x + 7, me.boat.pos.y, b.boss.pos.z + 2);
    return 1;
  })()`);
  await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId)?.onFoot === true', 90000, 'onFoot');
  // 把 BOSS 推开，避免它的特效/攻击干扰后续按键验收
  await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    if (b.boss) { b.boss.pos.x = me.footPos.x + 16; b.boss.pos.z = me.footPos.z; }
    me.maxHp = 99999; me.hp = 99999; me.invuln = 0;
    return 1;
  })()`);
  await wait(800);

  // ---- ① 技能栏图标 ----
  await waitFor('document.querySelectorAll("#hero-skill-bar .hs-slot").length >= 7', 25000, 'skill bar');
  await wait(700); // 等 <img> 解码
  const art = await ev(`(function(){
    const slots = [...document.querySelectorAll('#hero-skill-bar .hs-slot')];
    return JSON.stringify(slots.map((s) => {
      const img = s.querySelector('.hs-ico img');
      return {
        name: (s.querySelector('.hs-name') || {}).textContent || '',
        src: img ? img.getAttribute('src') : '',
        w: img ? img.naturalWidth : 0,
        h: img ? img.naturalHeight : 0,
      };
    }));
  })()`);
  const slots = JSON.parse(art);
  console.log('② 技能栏:', slots.map((s) => `${s.name || '?'}(${s.w})`).join(' / '));
  const skillSlots = slots.filter((s) => s.name !== '闪避');
  ok(skillSlots.length === 7, `技能格 ${skillSlots.length} 个（6 招 + 大招）`);
  ok(skillSlots.every((s) => s.src.includes('/icons/skills/pve/tank01_')),
    '7 格技能图标全部指向 /icons/skills/pve/tank01_*.png');
  ok(skillSlots.every((s) => s.w === 256 && s.h === 256), '7 张技能图都解码成功（256×256）');
  const dodge = slots.find((s) => s.name === '闪避');
  ok(!!dodge && dodge.src === '/icons/skills/common/dodge.png' && dodge.w === 256,
    '闪避格用的是 common/dodge.png（已解码）');
  const uniq = new Set(skillSlots.map((s) => s.src));
  ok(uniq.size === skillSlots.length, `7 格图标互不重复（${uniq.size} 个不同文件）`);

  // ---- ③ 14 条音效真正解码 ----
  // 音频引擎是首次可信手势才 unlock 的（probe 的 .click() 不算），这里显式解锁再等预载完成。
  await waitFor('!!window.__audio && typeof window.__audio.unlock === "function"', 20000, 'audio engine');
  const unlocked = await ev('(() => { window.__audio.unlock(); return window.__audio.ready ? "ready" : "not-ready"; })()');
  console.log('   音频引擎:', unlocked);
  ok(unlocked === 'ready', 'AudioContext 已解锁（无头下需要显式 unlock）');
  await waitFor(`['hero_ult_tank01','hero_common_dodge','foot_jump','bow_draw'].every((k) => window.__audio.sfxBuffers.has(k))`,
    40000, 'sfx preload');
  const sfxInfo = JSON.parse(await ev(`(function(){
    const a = window.__audio;
    const keys = ['hero_ult_girl01','hero_ult_boy01','hero_ult_yaoshi01','hero_ult_shushi01',
      'hero_ult_tank01','hero_common_dodge','foot_jump','foot_land_light','foot_land_heavy',
      'foot_dash','bow_draw','bow_release','staff_sweep','shield_brace'];
    const miss = keys.filter((k) => !a.sfxBuffers.has(k));
    return JSON.stringify({ total: keys.length, has: keys.length - miss.length, missing: miss });
  })()`));
  console.log('③ 音效解码:', sfxInfo);
  ok(sfxInfo.missing.length === 0, `14 条音效全部解码进内存（缺 ${sfxInfo.missing.length}）`);

  // ---- ③c 白噪返工版 50 条技能释放音：30 PVE + 20 PVP，全部要真解码进内存 ----
  const batchKeys = fs.readdirSync(path.resolve('public/audio/sfx/hero'))
    .filter((f) => f.endsWith('.mp3'))
    .map((f) => f.replace(/\.mp3$/, ''))
    .filter((b) => !['boy01_ultMeteorArrow', 'girl01_ultThunderPrison', 'shushi01_ultBloodMoon',
      'tank01_ultAegisBastion', 'yaoshi01_ultThousandBloom', 'girl01_ultWanJian', 'common_dodge'].includes(b))
    .map((b) => (b.startsWith('pvp_') ? b : 'hero_' + b));
  await waitFor(`(() => { const a = window.__audio; return ${JSON.stringify(batchKeys)}.every((k) => a.sfxBuffers.has(k)); })()`,
    60000, 'batch2 sfx preload');
  const batchMissing = await ev(`(() => { const a = window.__audio; return ${JSON.stringify(batchKeys)}.filter((k) => !a.sfxBuffers.has(k)); })()`);
  ok(batchMissing.length === 0, `50 条返工技能音全部解码（PVE ${batchKeys.filter((k) => k.startsWith('hero_')).length} + PVP ${batchKeys.filter((k) => k.startsWith('pvp_')).length}，缺 ${batchMissing.length}）`);

  // ---- ③b 25 条角色语音（交付包 2/2）：解码 + 采样率/声道/峰值 ----
  const voiceKeys = ['girl01', 'boy01', 'yaoshi01', 'shushi01', 'tank01'].flatMap((c) => [
    `voice_${c}_ult`, `voice_${c}_ult_team`,
    `voice_${c}_hurt_1`, `voice_${c}_hurt_2`, `voice_${c}_hurt_3`,
  ]);
  await waitFor(`(() => { const a = window.__audio; return ${JSON.stringify(voiceKeys)}.every((k) => a.sfxBuffers.has(k)); })()`,
    40000, 'voice preload');
  const voiceInfo = JSON.parse(await ev(`(function(){
    const a = window.__audio;
    const keys = ${JSON.stringify(voiceKeys)};
    const peaks = [];
    const missing = [];
    for (const k of keys) {
      const b = a.sfxBuffers.get(k);
      if (!b) { missing.push(k); continue; }
      let mx = 0;
      for (let c = 0; c < b.numberOfChannels; c++) {
        const d = b.getChannelData(c);
        for (let i = 0; i < d.length; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > mx) mx = v; }
      }
      peaks.push({ k, db: +(20 * Math.log10(mx || 1e-6)).toFixed(2), sr: b.sampleRate, ch: b.numberOfChannels, dur: +b.duration.toFixed(2) });
    }
    return JSON.stringify({ missing, peaks });
  })()`));
  ok(voiceInfo.missing.length === 0, `25 条语音全部解码进内存（缺 ${voiceInfo.missing.length}）`);
  // 注意：AudioContext 的 sampleRate 是 48k，decodeAudioData 会重采样，buffer.sampleRate
  // 反映的是上下文而不是文件；文件本身的 44.1k / 单声道由下面的 mp3 头解析确认。
  const badCh = voiceInfo.peaks.filter((p) => p.ch !== 1);
  ok(badCh.length === 0, `25 条语音解码后仍是单声道${badCh.length ? '：' + JSON.stringify(badCh.slice(0, 3)) : ''}`);
  const badFile = voiceKeys.map((k) => ({ k, h: mp3Header(path.resolve('public', 'audio', 'voice', k.replace(/^voice_/, '') + '.mp3')) }))
    .filter((x) => !x.h || x.h.rate !== 44100 || !x.h.mono);
  ok(badFile.length === 0, `25 个语音文件本身是 44.1kHz 单声道 mp3${badFile.length ? '：' + JSON.stringify(badFile.slice(0, 3)) : ''}`);
  const hot = voiceInfo.peaks.filter((p) => p.db > -0.5);
  ok(hot.length === 0, `25 条语音峰值都没顶到 0dBFS（最高 ${Math.max(...voiceInfo.peaks.map((p) => p.db)).toFixed(2)}dB）${hot.length ? '：' + JSON.stringify(hot.slice(0, 3)) : ''}`);
  console.log('   语音峰值:', voiceInfo.peaks.map((p) => `${p.k.replace(/^voice_/, '')} ${p.db}dB`).join(' / '));

  // 记录实际播放
  await ev(`(function(){
    const a = window.__audio;
    if (!a.__spy) {
      a.__spy = [];
      const orig = a.play.bind(a);
      a.play = function (n, o) { try { a.__spy.push(n); } catch (e) { /* ignore */ } return orig(n, o); };
    }
  })()`);

  // ---- ③d 起跳 / 落地（趁还没施法、castLockT 为 0 时测，避免被前摇吃掉空格）----
  await ev('window.__audio.__spy.length = 0');
  await ev('window.__game.bossMode.input.keys.add(" "), 1');
  await wait(120);
  await ev('window.__game.bossMode.input.keys.delete(" ")');
  await wait(1600);
  const airPlayed = JSON.parse(await ev('JSON.stringify(window.__audio.__spy.slice())'));
  console.log('③d 空格后播放:', JSON.stringify(airPlayed));
  ok(airPlayed.includes('foot_jump'), '起跳音 foot_jump 已播');
  ok(airPlayed.includes('foot_land_light') || airPlayed.includes('foot_land_heavy'),
    '落地边沿触发了落地音');

  // ---- ④ 大招 ----
  await ev('window.__audio.__spy.length = 0');
  await ev('window.__game.bossMode.input.keys.add("0"), 1');
  await wait(700);
  await ev('window.__game.bossMode.input.keys.delete("0")');
  const ultPlayed = JSON.parse(await ev('JSON.stringify(window.__audio.__spy.slice())'));
  console.log('④ 按 0 后播放:', JSON.stringify(ultPlayed));
  ok(ultPlayed.includes('hero_ult_tank01'), '大招音效 hero_ult_tank01 已播');
  ok(ultPlayed.includes('voice_tank01_ult'), '大招语音 voice_tank01_ult 已播（本机专属 A 版）');

  // ---- ⑤ 举盾（3 键）→ shield_brace ----
  await wait(1500);
  await ev('window.__audio.__spy.length = 0');
  await ev(`(function(){
    const b = window.__game.bossMode;
    const s = b.heroSkills.find((x) => x.type === 'guard');
    if (s) s.cdLeft = 0;
    window.__game.bossMode.input.keys.add('3');
  })()`);
  await wait(600);
  await ev('window.__game.bossMode.input.keys.delete("3")');
  const guardPlayed = JSON.parse(await ev('JSON.stringify(window.__audio.__spy.slice())'));
  console.log('⑤ 按 3 后播放:', JSON.stringify(guardPlayed));
  ok(guardPlayed.includes('shield_brace'), '举盾音 shield_brace 已播');
  ok(guardPlayed.includes('hero_tank01_tankBulwark'), '举盾同时播专属技能音 hero_tank01_tankBulwark（每招不同）');

  // ---- ⑥ 闪避 / 起跳 / 落地 ----
  await wait(800);
  await ev('window.__audio.__spy.length = 0');
  await ev('window.__game.bossMode.input.keys.add("shift"), 1');
  await wait(120);
  await ev('window.__game.bossMode.input.keys.delete("shift")');
  const dodgePlayed = JSON.parse(await ev('JSON.stringify(window.__audio.__spy.slice())'));
  console.log('⑥ 按 Shift 后播放:', JSON.stringify(dodgePlayed));
  ok(dodgePlayed.includes('hero_common_dodge'), '闪避音 hero_common_dodge 已播');

  // ---- ⑧ 协同 F 语音（B 版，全端齐播）----
  // 直接喂 #updateTeamUltPending 的排程载荷（= fire 消息到点后真正走的那条路），
  // 5 张卡带 5 个角色 → 应该按 80ms 错峰播 5 条 voice_*_ult_team。
  await wait(600);
  await ev('window.__audio.__spy.length = 0');
  const teamVo = JSON.parse(await ev(`(function(){
    const b = window.__game.bossMode, me = b.players.get(b.myId);
    if (!me || !b.boss) return JSON.stringify([]);
    const chars = ['girl01', 'boy01', 'yaoshi01', 'shushi01', 'tank01'];
    b.teamUltPending = {
      participants: [{ id: me.id, x: me.footPos.x, z: me.footPos.z, ai: false }],
      bx: b.boss.pos.x, bz: b.boss.pos.z,
      names: chars.slice(), cards: chars.map((c) => ({ name: c, characterId: c })),
      onImpact: function () {}, t: 0,
    };
    b.update(0.016);
    return JSON.stringify(window.__audio.__spy.slice());
  })()`));
  console.log('⑧ 协同大招播放:', JSON.stringify(teamVo));
  const teamVoices = teamVo.filter((n) => n.endsWith('_ult_team'));
  ok(new Set(teamVoices).size === 5, `5 位角色的协同语音齐播（${new Set(teamVoices).size} 条）`);

  ok(errors.length === 0, '无 JS 异常（' + errors.length + '）' + (errors.length ? '：' + errors[0] : ''));
  console.log('\nHERO_SKILL_ART_SFX_PROBE DONE');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child); killTree(server);
}
