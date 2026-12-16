#!/usr/bin/env node
// 音效素材体检：在无头 Edge 里用和游戏完全相同的 decodeAudioData 解码，
// 逐条量「规格 / 峰值 / 削波 / 直流 / 头尾静音 / 8–17kHz 高频电平 / 谱心」，
// 专门抓两类问题：
//   ① 滋滋声 = 高频段电平贴近主体（8–17k 只比最强箱低 <12dB）或谱心被抬到 6kHz 以上；
//   ② 规格错 = 采样率不是 44.1k / 双声道 / 码率过低 / 削波 / 直流偏移 / 头尾没剪干净。
//
// 用法：
//   node scripts/audio_asset_qa.mjs                        # 默认扫 public/audio/sfx/{hero,foot}
//   node scripts/audio_asset_qa.mjs --dir <目录> [...]      # 扫指定目录（可多个）
//   node scripts/audio_asset_qa.mjs --dir X --max-hf -18 --max-centroid 4000
//   node scripts/audio_asset_qa.mjs --json out.json
//
// 判定：单条超阈值 → ⚠；整批中位数超阈值 → 整批 FAIL（exit 1），用于「拍完再接入」的门禁。
// 参照：已验收的第一批 175 条 —— 8–17k 中位 -35dB、谱心中位 1.1kHz。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import WebSocket from 'ws';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const dirs = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === '--dir' && argv[i + 1]) dirs.push(path.resolve(argv[i + 1]));
if (!dirs.length) {
  const base = path.resolve('public/audio/sfx');
  for (const d of ['hero', 'foot']) if (fs.existsSync(path.join(base, d))) dirs.push(path.join(base, d));
}
const MAX_HF = Number(arg('--max-hf', -12));
const MAX_CENT = Number(arg('--max-centroid', 6000));
const BATCH_MAX_HF = Number(arg('--batch-max-hf', -18));
const BATCH_MAX_CENT = Number(arg('--batch-max-centroid', 4000));
const JSON_OUT = arg('--json', '');
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(arg('--port', 5193));

if (!dirs.length) { console.error('没有找到要体检的目录（--dir 或 public/audio/sfx/{hero,foot}）'); process.exit(2); }
const files = [];
for (const d of dirs) {
  for (const f of fs.readdirSync(d).filter((x) => /\.(mp3|wav|m4a|ogg)$/i.test(x)).sort()) files.push({ dir: d, name: f });
}
if (!files.length) { console.error('目录里没有音频文件'); process.exit(2); }
console.log(`体检 ${files.length} 条：${dirs.map((d) => path.relative(process.cwd(), d) || d).join(', ')}`);

// ---- 静态服务（只服务体检目录里的音频）----
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  // 首页给一张真页面：页面本身必须是同源 HTML，否则 CDP 可能停在 about:blank / 错误页，
  // 页面内 fetch 相对地址就会直接 "Failed to fetch"。
  if (u === '/' || u === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><title>audio-qa</title><body>audio-qa</body>');
    return;
  }
  const m = u.match(/^\/(\d+)\/(.+)$/);
  if (!m) { res.writeHead(404); res.end(); return; }
  const d = dirs[Number(m[1])];
  const p = d && path.join(d, path.basename(m[2]));
  if (!p || !fs.existsSync(p)) { res.writeHead(404); res.end(); return; }
  const buf = fs.readFileSync(p);
  res.writeHead(200, {
    'content-type': /\.wav$/i.test(p) ? 'audio/wav' : 'audio/mpeg',
    'content-length': buf.length,
  });
  res.end(buf);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

// ---- mp3 头解析（采样率/声道/码率，独立于解码，防止「解码器帮我们修好了」）----
const BR = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
function mp3Head(file) {
  const b = fs.readFileSync(file);
  // WAV（本地合成的命中音/环境 loop）：读 RIFF fmt chunk，别拿 MP3 帧头去猜，
  // 否则 44.1k/16bit 单声道会被误报成 8k/双声道。
  if (b.length >= 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WAVE') {
    for (let p = 12; p + 16 <= b.length; ) {
      const size = b.readUInt32LE(p + 4);
      if (b.subarray(p, p + 4).toString() === 'fmt ') {
        const ch = b.readUInt16LE(p + 10);
        const sr = b.readUInt32LE(p + 12);
        const bits = b.readUInt16LE(p + 22);
        return { sr, ch: ch === 1 ? 'mono' : 'stereo', kbps: Math.round(sr * ch * bits / 1000) };
      }
      p += 8 + size + (size & 1);
    }
    return { sr: 0, ch: '?', kbps: 0 };
  }
  for (let i = 0; i < Math.min(b.length - 4, 60000); i++) {
    if (b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) continue;
    const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3;
    const bi = (b[i + 2] >> 4) & 15, sri = (b[i + 2] >> 2) & 3, ch = (b[i + 3] >> 6) & 3;
    if (ver === 1 || layer !== 1 || !bi || bi === 15 || sri === 3 || !SR[ver]) continue;
    return { sr: SR[ver][sri], ch: ch === 3 ? 'mono' : 'stereo', kbps: BR[ver === 3 ? 1 : 2][bi] };
  }
  return { sr: 0, ch: '?', kbps: 0 };
}

const profile = path.resolve(process.env.TEMP || 'D:/3dgame-tmp', 'audioqa-' + Date.now());
const child = spawn(EDGE, ['--headless=new', '--no-sandbox', '--use-angle=d3d11', '--no-proxy-server',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT + 1}`, `--user-data-dir=${profile}`, '--window-size=800,600',
  `http://127.0.0.1:${PORT}/`], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const killTree = (p) => {
  if (!p?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }
};

let ws;
let exitCode = 0;
try {
  let tabs = null;
  for (let i = 0; i < 100 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT + 1}/json`); if (r.ok) tabs = await r.json(); } catch { /* 还没起来 */ }
    await wait(200);
  }
  if (!tabs) throw new Error('无头浏览器没起来（EDGE_PATH 指对了吗）');
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      if (m.error) q.rej(new Error(m.error.message)); else q.res(m.result);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 300000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval error');
    return r.result?.value;
  };

  const jobs = files.map((f, i) => ({ url: `/${dirs.indexOf(f.dir)}/${encodeURIComponent(f.name)}`, name: f.name, dir: f.dir }));
  // 显式导航到同源首页，避免拿到 about:blank / chrome-error:// 之类的目标（那些页面里 fetch 一律失败）
  const pageUrl = `http://127.0.0.1:${PORT}/index.html`;
  await cdp('Page.enable');
  await cdp('Page.navigate', { url: pageUrl });
  let onPage = false;
  for (let i = 0; i < 60 && !onPage; i++) {
    await wait(150);
    onPage = await ev(`location.href === ${JSON.stringify(pageUrl)} && document.readyState === 'complete'`);
  }
  if (!onPage) throw new Error('页面没能导航到体检首页（' + (await ev('location.href')) + '）');
  await ev(`window.__jobs = ${JSON.stringify(jobs)}; 1`);
  const rows = await ev(`(async () => {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    await ctx.resume().catch(() => {});
    const N = 4096;
    function fft(re, im) {
      const n = re.length;
      for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
          let cr = 1, ci = 0;
          for (let k = 0; k < len / 2; k++) {
            const ur = re[i + k], ui = im[i + k];
            const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
            const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
            re[i + k] = ur + vr; im[i + k] = ui + vi;
            re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
            const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
          }
        }
      }
    }
    const out = [];
    for (const job of window.__jobs) {
      const ab = await ctx.decodeAudioData(await (await fetch(job.url)).arrayBuffer());
      const d = ab.getChannelData(0), sr = ab.sampleRate, n = d.length;
      let peak = 0, sum2 = 0, dc = 0, clip = 0, head = -1, tail = -1;
      for (let i = 0; i < n; i++) {
        const v = d[i], a = Math.abs(v);
        if (a > peak) peak = a;
        sum2 += v * v; dc += v;
        if (a >= 0.995) clip++;
      }
      for (let i = 0; i < n; i++) if (Math.abs(d[i]) > 0.01) { head = i; break; }
      for (let i = n - 1; i >= 0; i--) if (Math.abs(d[i]) > 0.01) { tail = i; break; }
      const acc = new Float64Array(N / 2);
      let frames = 0;
      for (let off = 0; off + N <= n; off += N / 2) {
        const re = new Float64Array(N), im = new Float64Array(N);
        for (let i = 0; i < N; i++) re[i] = d[off + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
        fft(re, im);
        for (let k = 0; k < N / 2; k++) acc[k] += Math.hypot(re[k], im[k]) ** 2;
        frames++;
      }
      const binHz = sr / N;
      const band = (f0, f1) => {
        let e = 0, c = 0;
        const k0 = Math.max(1, Math.round(f0 / binHz)), k1 = Math.min(N / 2 - 1, Math.round(f1 / binHz));
        for (let k = k0; k <= k1; k++) { e += acc[k]; c++; }
        return e / Math.max(1, c * Math.max(1, frames));
      };
      const bins = [];
      for (let f0 = 0; f0 < 22000; f0 += 1000) bins.push(band(f0, f0 + 1000));
      const mx = Math.max(...bins);
      const binDb = bins.map((e) => 10 * Math.log10(e / mx + 1e-12));
      const hfDb = binDb.slice(8, 17).reduce((a, b) => a + b, 0) / 9;
      const cen = bins.reduce((a, e, i) => a + e * (i * 1000 + 500), 0) / (bins.reduce((a, e) => a + e, 0) || 1);
      out.push({
        name: job.name,
        sr, dur: +(n / sr).toFixed(2),
        peakDb: +(20 * Math.log10(peak + 1e-12)).toFixed(2),
        rmsDb: +(20 * Math.log10(Math.sqrt(sum2 / n) + 1e-12)).toFixed(1),
        clipPct: +(clip / n * 100).toFixed(3),
        dc: +(dc / n).toFixed(4),
        headMs: head < 0 ? 999 : +(head * 1000 / sr).toFixed(1),
        tailMs: tail < 0 ? 999 : +((n - 1 - tail) * 1000 / sr).toFixed(1),
        hfDb: +hfDb.toFixed(1),
        centroid: Math.round(cen),
        binDb: binDb.map((v) => Math.round(v)),
      });
    }
    return out;
  })()`);

  // ---- 汇总 ----
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] || 0; };
  for (const r of rows) Object.assign(r, mp3Head(path.join(dirs.find((d) => fs.existsSync(path.join(d, r.name))) || dirs[0], r.name)));

  const bad = [];
  console.log('\n文件'.padEnd(34) + '规格'.padEnd(18) + '时长  峰值   削波%  直流    头/尾ms      8-17k   谱心    判定');
  for (const r of rows) {
    const spec = `${(r.sr / 1000).toFixed(1)}k/${r.ch === 'mono' ? '单' : '双'}/${r.kbps}k`;
    const issues = [];
    if (r.sr !== 44100) issues.push('采样率非44.1k');
    if (r.ch !== 'mono') issues.push('双声道');
    if (r.kbps && r.kbps < 128) issues.push('码率<128k');
    if (r.peakDb > -0.5) issues.push('峰值过高');
    if (r.clipPct > 0.01) issues.push('削波');
    if (Math.abs(r.dc) > 0.01) issues.push('直流偏移');
    if (r.headMs > 50) issues.push('头部静音');
    if (r.tailMs > 80) issues.push('尾部静音');
    if (r.hfDb > MAX_HF) issues.push('高频嘶声');
    if (r.centroid > MAX_CENT) issues.push('过亮(谱心)');
    console.log(r.name.padEnd(34) + spec.padEnd(18)
      + String(r.dur).padStart(5) + String(r.peakDb).padStart(7) + String(r.clipPct).padStart(7)
      + String(r.dc).padStart(8) + `${r.headMs}/${r.tailMs}`.padStart(13)
      + String(r.hfDb).padStart(8) + String(r.centroid).padStart(7) + '   '
      + (issues.length ? '⚠ ' + issues.join('/') : '✅'));
    if (issues.length) bad.push({ ...r, issues });
  }

  const mHf = med(rows.map((r) => r.hfDb));
  const mCen = med(rows.map((r) => r.centroid));
  console.log(`\n整批中位：8–17k ${mHf.toFixed(1)}dB（阈值 ${BATCH_MAX_HF}） · 谱心 ${mCen}Hz（阈值 ${BATCH_MAX_CENT}）`);
  console.log(`单条不合格 ${bad.length}/${rows.length}`);
  const batchFail = mHf > BATCH_MAX_HF || mCen > BATCH_MAX_CENT;
  if (batchFail) {
    console.log('❌ 整批 FAIL：高频段被抬平/谱心过亮 → 听感就是「滋滋滋」，建议整批重做（不是解码问题）。');
    exitCode = 1;
  } else if (bad.length) {
    console.log('⚠ 有个别条目超阈值，逐条看上面标 ⚠ 的行。');
  } else {
    console.log('✅ 全部通过：规格、峰值、削波、直流、头尾、高频、谱心都在游戏音效的合理区间。');
  }

  if (JSON_OUT) {
    fs.writeFileSync(JSON_OUT, JSON.stringify({ dirs, thresholds: { MAX_HF, MAX_CENT, BATCH_MAX_HF, BATCH_MAX_CENT }, median: { hfDb: mHf, centroid: mCen }, rows, bad: bad.map((b) => ({ name: b.name, issues: b.issues })) }, null, 1));
    console.log('明细已写入', JSON_OUT);
  }
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  killTree(child);
  server.close();
  process.exitCode = exitCode;
}
