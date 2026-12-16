// 生成「每招专属命中音」清单：只登记已落盘的 <角色>_<技能id>_hit.mp3，
// 缺文件就继续用 6 条通用元素音（bossSkillSfx），不会 404、不改玩法。
// 用法：node scripts/gen-hit-sfx-manifest.mjs（prebuild 自动跑）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = path.join(ROOT, 'src', 'audio', 'hitSfxManifest.js');
// 第二批命中音是本地合成的 44.1k/16bit 单声道 WAV，清单同时认 mp3 / wav
const pick = (url) => {
  for (const u of [url, url.replace(/\.mp3$/, '.wav')]) {
    if (fs.existsSync(path.join(ROOT, 'public', u.replace(/^\//, '')))) return u;
  }
  return '';
};

// 技能 id 全局唯一，所以清单按 id 索引即可，不必在命中点再传角色 id。
const SKILLS = {
  girl01: ['moonSlash', 'earthCleave', 'sweepStorm', 'thunderRush', 'starFall', 'bladeDance'],
  boy01: ['swiftShot', 'pierceShot', 'flameArrow', 'frostArrow', 'starfall', 'shadowArrow'],
  yaoshi01: ['selfHeal', 'partyHeal', 'arcaneBolt', 'fireball', 'holyNova', 'judgmentBeam'],
  shushi01: ['shadowBolt', 'soulBurn', 'curseField', 'staffCleave', 'emberSweep', 'shadowNova'],
  tank01: ['tankShieldBash', 'tankCleave', 'tankBulwark', 'tankCharge', 'tankQuake', 'tankCommand'],
};

const found = [];
for (const [char, skills] of Object.entries(SKILLS)) {
  for (const id of skills) {
    const url = pick(`/audio/sfx/hero/${char}_${id}_hit.mp3`);
    if (url) found.push(`  ['${id}', '${url}'], // ${char}_${id}`);
  }
}
const src = `// 本文件由 scripts/gen-hit-sfx-manifest.mjs 自动生成，请勿手改。\n`
  + `// 重新生成：node scripts/gen-hit-sfx-manifest.mjs（prebuild 自动跑）\n`
  + `// 只含已落盘文件；缺图继续走通用元素音，不会破音。\n`
  + `export const HIT_SAMPLES = new Map([\n${found.join('\n')}\n]);\n\n`
  + `export function skillHitSfx(id) { return HIT_SAMPLES.get(id) || ''; }\n`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, src, 'utf8');
console.log(`hit sfx: ${found.length}/30 落盘 -> ${path.relative(ROOT, OUT)}`);
