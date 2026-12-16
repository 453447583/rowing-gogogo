// 第三批验收（2026-12-14）：竞技场 25 张技能图标 + 竞技场 BGM 池 + 万剑归宗音效。
// 运行：node tests/arena_ult_art_bgm_probe.mjs
//
// 覆盖：
//   ① 竞技场技能栏 4 招 + 闪避 + 大招全部换成 /icons/skills/pvp/girl01_*.png（256×256，互不重复）
//   ② 樱桃竞技场大招 0 键：hero_ult_girl01_wanjian（万剑归宗）+ voice_girl01_ult（A 版语音）
//   ③ BGM 池：竞技场进局是采样曲（不是程序化），解码成功、时长 ~113~119s、立体声
//   ④ 交叉淡化循环生效：在播 buffer 比原始解码短 ~1.2s（#loopifyBuffer）
//   ⑤ 随机不重复：连续重开 6 次，至少抽到 3 首不同，且没有连着两次同一首
//   ⑥ 竞速池同样能放（切过去解码成功）
//   ⑦ 无 JS 异常
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-b3-' + Date.now());
const port = 9595;
const httpPort = 5195;
const shotPath = 'D:/3dgame-tmp/shots/arena-batch3.png';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

fs.mkdirSync(path.dirname(shotPath), { recursive: true });
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch { /* not up yet */ }
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,760',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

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
      if (/texImage2D|getParameter|effekseer|null function|network error|WebGL/i.test(msg)) return;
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
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  await cdp('Runtime.enable');
  // ---- 进竞技场，选樱桃（girl01：竞技场大招是万剑归宗，能验到新图 + 新音效） ----
  await wait(1200);
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 25000, 'btn-solo');
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode")?.click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-lobby-boat")?.click() || 1');
  await waitFor('!!document.querySelector("[data-pick-tab=\\"char\\"]")', 15000, '角色页签');
  await ev('document.querySelector("[data-pick-tab=\\"char\\"]").click()');
  await waitFor('!!document.querySelector("[data-char-id=\\"girl01\\"]")', 15000, '角色卡');
  await ev('document.querySelector("[data-char-id=\\"girl01\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('(function(){const s=document.querySelector("#sel-ai");if(s){s.value="1";if(s.onchange)s.onchange();}return 1})()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev('(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = "fight"; const el = document.getElementById("arena-intro"); if (el) el.remove(); document.body.classList.remove("intro-on"); return 1; })()');
  await wait(500);
  const me = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId)?.characterId || ""');
  ok(me === 'girl01', `本机角色是樱桃 girl01（实际 ${me}）`);

  // ---- 音频解锁 ----
  await waitFor('!!window.__audio && typeof window.__audio.unlock === "function"', 20000, 'audio');
  const unlocked = await ev('(() => { window.__audio.unlock(); return window.__audio.ready ? "ready" : "not-ready"; })()');
  ok(unlocked === 'ready', 'AudioContext 已解锁');

  // ---- ③④⑤ BGM 池 ----
  // 进局时 AudioContext 还没解锁，startMusic 会 early-return；解锁后游戏自己会补调一次
  // （main.js 的 unlockAudio → startMusic(audioMusicMode())），这里显式补同一句。
  await ev('(() => { window.__audio.stopMusic(0.01); window.__audio.startMusic("arena"); return 1; })()');
  await waitFor('window.__audio.music && window.__audio.music.sample === true', 30000, 'arena bgm sample');
  const bgm = JSON.parse(await ev(`(function(){
    const a = window.__audio;
    const m = a.music || {};
    const url = a.lastPoolPick.arena || '';
    const raw = a.sampleBuffers.get(url);
    const live = m.src && m.src.buffer;
    return JSON.stringify({
      mode: m.mode, sample: !!m.sample, url,
      rawDur: raw ? +raw.duration.toFixed(2) : 0,
      rawCh: raw ? raw.numberOfChannels : 0,
      rawSr: raw ? raw.sampleRate : 0,
      liveDur: live ? +live.duration.toFixed(2) : 0,
      loop: m.src ? !!m.src.loop : false,
      loopStart: m.src ? +(m.src.loopStart || 0).toFixed(2) : -1,
    });
  })()`));
  console.log('③ 竞技场 BGM:', JSON.stringify(bgm));
  ok(bgm.mode === 'arena' && bgm.sample === true, '竞技场走的是采样 BGM（不再是程序化）');
  ok(/\/audio\/bgm\/bgm_arena_0[1-5]\.mp3$/.test(bgm.url), `抽到的是竞技场池里的曲：${bgm.url}`);
  ok(bgm.rawCh === 2 && bgm.rawSr >= 48000, `解码后是立体声 ${bgm.rawSr}Hz（48k 素材）`);
  ok(bgm.rawDur >= 110 && bgm.rawDur <= 120, `时长 ${bgm.rawDur}s（口径 112~119s）`);
  ok(bgm.loop === true, 'BGM 是整段循环');
  ok(Math.abs(bgm.rawDur - bgm.liveDur - 1.2) < 0.15,
    `交叉淡化循环生效：在播 ${bgm.liveDur}s = 原始 ${bgm.rawDur}s − 1.2s`);

  // 连续重开 6 次：抽到的曲不能老是同一首
  const picks = [];
  for (let i = 0; i < 6; i++) {
    await ev('(() => { const a = window.__audio; a.stopMusic(0.01); a.startMusic("arena"); return 1; })()');
    await waitFor('window.__audio.music && window.__audio.music.sample === true && !!window.__audio.lastPoolPick.arena', 15000, 're-pick ' + i);
    picks.push(await ev('window.__audio.lastPoolPick.arena'));
    await wait(120);
  }
  const last = picks[picks.length - 1];
  const uniq = new Set(picks);
  console.log('⑤ 连续 6 次抽曲:', picks.map((u) => (u || '').replace('/audio/bgm/', '')).join(' → '));
  ok(uniq.size >= 3, `6 次抽到 ${uniq.size} 首不同（至少 3 首）`);
  const repeat = picks.some((u, i) => i > 0 && u === picks[i - 1]);
  ok(!repeat, '没有连着两次抽到同一首（避开了 current）');
  ok(/bgm_arena_/.test(last), '抽到的都在竞技场池内');

  // ---- ① 技能栏图标 ----
  await waitFor('document.querySelectorAll("#hero-skill-bar .hs-slot").length >= 5', 25000, 'skill bar');
  await wait(700);
  const slots = JSON.parse(await ev(`(function(){
    const list = [...document.querySelectorAll('#hero-skill-bar .hs-slot')];
    return JSON.stringify(list.map((s) => {
      const img = s.querySelector('.hs-ico img');
      return {
        name: (s.querySelector('.hs-name') || {}).textContent || '',
        src: img ? img.getAttribute('src') : '',
        w: img ? img.naturalWidth : 0,
      };
    }));
  })()`));
  console.log('① 技能栏:', slots.map((s) => `${s.name || '?'}(${s.w})`).join(' / '));
  const dodge = slots.find((s) => s.name === '闪避');
  const skills = slots.filter((s) => s.name !== '闪避');
  ok(skills.length >= 4, `技能格 ${skills.length} 个（竞技场 4 招 + 大招）`);
  ok(skills.every((s) => /^\/icons\/skills\/pvp\/girl01_/.test(s.src)), '全部指向 /icons/skills/pvp/girl01_*.png');
  ok(skills.every((s) => s.w === 256), '都解码成功（256×256）');
  ok(new Set(skills.map((s) => s.src)).size === skills.length, `图标互不重复（${new Set(skills.map((s) => s.src)).size} 个）`);
  ok(!!dodge && dodge.src === '/icons/skills/common/dodge.png', '闪避格仍是 common/dodge.png');
  const ultSlot = skills.find((s) => /wanjian/i.test(s.src));
  ok(!!ultSlot, '大招格用的是万剑归宗新图 girl01_ultWanJian.png（不是 PVE 雷狱一闪）');

  // ---- ② 大招音效 + 语音 ----
  await ev(`(function(){
    const a = window.__audio;
    if (!a.__spy) {
      a.__spy = [];
      const orig = a.play.bind(a);
      a.play = function (n, o) { try { a.__spy.push(n); } catch (e) { /* ignore */ } return orig(n, o); };
    }
    const b = window.__game.bossMode, p = b.players.get(b.myId);
    p.ultRank = 1; p.energy = 999; p.mana = 99999; p.cdUlt = 0;
    a.__spy.length = 0;
    b.input.keys.add('0');
    return 1;
  })()`);
  await wait(900);
  await ev('window.__game.bossMode.input.keys.delete("0")');
  const played = JSON.parse(await ev('JSON.stringify(window.__audio.__spy.slice())'));
  console.log('② 按 0 后播放:', JSON.stringify(played));
  ok(played.includes('hero_ult_girl01_wanjian'), '万剑归宗音效已播（hero_ult_girl01_wanjian）');
  ok(played.includes('voice_girl01_ult'), '大招语音 voice_girl01_ult 已播');

  // ---- ②b 竞技场 20 条专属技能音：按 1 放三段斩 → pvp_girl01_tripleSlash ----
  await ev(`(function(){
    const b = window.__game.bossMode, p = b.players.get(b.myId);
    p.mana = 99999;
    const s = p.skills?.find((x) => x.id === 'tripleSlash');
    if (s) { s.rank = 1; s.cdLeft = 0; }
    window.__audio.__spy.length = 0;
    b.input.keys.add('1');
    return 1;
  })()`);
  await wait(700);
  await ev('window.__game.bossMode.input.keys.delete("1")');
  await wait(500);
  const skillPlayed = JSON.parse(await ev('JSON.stringify(window.__audio.__spy.slice())'));
  console.log('②b 按 1 后播放:', JSON.stringify(skillPlayed));
  ok(skillPlayed.includes('pvp_girl01_tripleSlash'), '竞技场专属技能音 pvp_girl01_tripleSlash 已播');

  // 截图留档（技能栏 + 竞技场画面）
  await wait(600);
  const shot = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('  截图:', shotPath);

  // ---- ⑥ 竞速池 ----
  await ev('(() => { const a = window.__audio; a.stopMusic(0.01); a.startMusic("race"); return 1; })()');
  await waitFor('window.__audio.music && window.__audio.music.sample === true && /bgm_race_/.test(window.__audio.lastPoolPick.race || "")', 20000, 'race pool');
  const race = JSON.parse(await ev(`(function(){
    const a = window.__audio, url = a.lastPoolPick.race || '';
    const raw = a.sampleBuffers.get(url), live = a.music.src?.buffer;
    return JSON.stringify({ url, mode: a.music.mode, rawDur: raw ? +raw.duration.toFixed(2) : 0, liveDur: live ? +live.duration.toFixed(2) : 0 });
  })()`));
  console.log('⑥ 竞速池:', JSON.stringify(race));
  ok(/bgm_race_0[1-5]\.mp3$/.test(race.url) && race.mode === 'race', '竞速/道具池抽曲成功');
  ok(race.rawDur >= 110 && Math.abs(race.rawDur - race.liveDur - 1.2) < 0.15, `竞速曲同样做了交叉淡化循环（${race.liveDur}s）`);

  ok(errors.length === 0, '无 JS 异常（' + errors.length + '）' + (errors.length ? '：' + errors[0] : ''));
  console.log('\nARENA_ULT_ART_BGM_PROBE DONE');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child); killTree(server);
}
