// 生成「程序化音替代采样」清单：只登记**已经落盘**的 mp3，缺文件就继续用 SFX 合成兜底，
// 这样交付过程中不会出现几十条 404（项目硬规则：SFX_SAMPLES 只登记真实文件）。
// 用法：node scripts/gen-audio-replacement-manifest.mjs（prebuild 自动跑）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = path.join(ROOT, 'src', 'audio', 'replacementSamples.js');

// key 必须和 src/audio/AudioEngine.js 的 SFX 合成 key 同名 —— play() 查得到 buffer 就播采样，
// 没 buffer 就自然回落到同名合成函数，不需要改任何调用点。
const EXPECTED = {
  gridIgnition: '/audio/sfx/grid_ignition.mp3',
  lap: '/audio/sfx/lap_chime.mp3',
  incoming_alert: '/audio/sfx/incoming_alert.mp3',
  uiOpen: '/audio/sfx/ui_open.mp3',
  uiClose: '/audio/sfx/ui_close.mp3',
  win: '/audio/sfx/win_fanfare.mp3',
  lose: '/audio/sfx/lose_sting.mp3',
  countdown: '/audio/sfx/countdown.mp3',
  countdownGo: '/audio/sfx/countdown_go.mp3',
};

// 环境层真 loop：到位后引擎/水声播采样，仍用原有滤波器随速度调音高/亮度
const AMBIENCE_LOOPS = {
  amb_engine_loop: '/audio/sfx/engine_loop.mp3',
  amb_water_loop: '/audio/sfx/water_loop.mp3',
};

// 环境 loop 本地合成的是 44.1k/16bit 单声道 WAV，清单同时认 mp3 / wav
const has = (url) => fs.existsSync(path.join(ROOT, 'public', url.replace(/^\//, '')));
const pickLoop = (url) => (has(url) ? url : (has(url.replace(/\.mp3$/, '.wav')) ? url.replace(/\.mp3$/, '.wav') : ''));
const found = Object.entries(EXPECTED).filter(([, url]) => has(url));
const loops = Object.entries(AMBIENCE_LOOPS).map(([key, url]) => [key, pickLoop(url)]).filter(([, u]) => !!u);
const lines = found.map(([key, url]) => `  ${key}: '${url}',`);
const loopLines = loops.map(([key, u]) => `  ${key}: '${u}',`);
const src = `// 本文件由 scripts/gen-audio-replacement-manifest.mjs 自动生成，请勿手改。\n`
  + `// 重新生成：node scripts/gen-audio-replacement-manifest.mjs（prebuild 自动跑）\n`
  + `// 只含已落盘文件；缺一个就少一行，AudioEngine 继续用同名 SFX 合成兜底。\n`
  + `export const REPLACEMENT_SAMPLES = {\n${lines.join('\n')}\n};\n\n`
  + `export const AMBIENCE_SAMPLES = {\n${loopLines.join('\n')}\n};\n`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, src, 'utf8');
console.log(`replacement samples: ${found.length}/${Object.keys(EXPECTED).length} 落盘, ambience loops: ${loops.length}/2 -> ${path.relative(ROOT, OUT)}`);
for (const [key, url] of found) console.log('  ', key, url);
