// 生成「字形图标 → 真图」清单：只登记已落盘文件，缺图就继续显示原来的字符图标，
// 避免交付过程中破图 / 404。用法：node scripts/gen-glyph-icon-manifest.mjs（prebuild 自动跑）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = path.join(ROOT, 'src', 'ui', 'glyphIconManifest.js');
// 第一批实际交付的是 64×64 PNG（体积仅 6~8KB），清单同时认 PNG / WebP，避免无谓转码
const pick = (url) => {
  for (const ext of ['.webp', '.png']) {
    const u = ext === '.webp' ? url : url.replace(/\.webp$/, '.png');
    if (fs.existsSync(path.join(ROOT, 'public', u.replace(/^\//, '')))) return u;
  }
  return '';
};

// 竞技场商店分类按钮（glyph 只是兜底）
const FILTERS = {
  all: ['全', '/icons/arena/filter_all.webp'],
  ad: ['⚔', '/icons/arena/filter_ad.webp'],
  as: ['➶', '/icons/arena/filter_as.webp'],
  ap: ['✦', '/icons/arena/filter_ap.webp'],
  hp: ['♥', '/icons/arena/filter_hp.webp'],
  mp: ['◈', '/icons/arena/filter_mp.webp'],
  tank: ['⛨', '/icons/arena/filter_tank.webp'],
  ms: ['⇢', '/icons/arena/filter_ms.webp'],
  passive: ['◎', '/icons/arena/filter_passive.webp'],
};
// 海克斯变异分类：同时用于 toast 前缀替换（glyph → PNG）
const HEX_CATEGORIES = {
  trajectory: ['➶', '/icons/hex/category_trajectory.webp'],
  burst: ['✹', '/icons/hex/category_burst.webp'],
  survival: ['✚', '/icons/hex/category_survival.webp'],
  tempo: ['♪', '/icons/hex/category_tempo.webp'],
};
const BADGE_PLACEHOLDER = '/icons/ui/badge_placeholder.webp';

const filterEntries = Object.entries(FILTERS).map(([id, [glyph, url]]) => [id, glyph, pick(url)])
  .filter(([, , u]) => !!u)
  .map(([id, glyph, u]) => `  ['${id}', ['${glyph}', '${u}']],`);
const hexEntries = Object.entries(HEX_CATEGORIES).map(([id, [glyph, url]]) => [id, glyph, pick(url)])
  .filter(([, , u]) => !!u)
  .map(([id, glyph, u]) => `  ['${id}', ['${glyph}', '${u}']],`);
const glyphEntries = Object.entries(HEX_CATEGORIES).map(([, [glyph, url]]) => [glyph, pick(url)])
  .filter(([, u]) => !!u)
  .map(([glyph, u]) => `  ['${glyph}', '${u}'],`);
const badgeUrl = pick(BADGE_PLACEHOLDER);
const badge = badgeUrl ? `'${badgeUrl}'` : "''";

const src = `// 本文件由 scripts/gen-glyph-icon-manifest.mjs 自动生成，请勿手改。\n`
  + `// 重新生成：node scripts/gen-glyph-icon-manifest.mjs（prebuild 自动跑）\n`
  + `// 只含已落盘真图；缺图时 UI 继续显示原字符，绝不出现破图。\n\n`
  + `export const ARENA_FILTER_ICONS = new Map([\n${filterEntries.join('\n')}\n]);\n\n`
  + `export const HEX_CATEGORY_ICONS = new Map([\n${hexEntries.join('\n')}\n]);\n\n`
  + `export const GLYPH_ICONS = new Map([\n${glyphEntries.join('\n')}\n]);\n\n`
  + `export const BADGE_PLACEHOLDER = ${badge};\n`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, src, 'utf8');
console.log(`glyph icons: arena ${filterEntries.length}/9, hex ${hexEntries.length}/4, badge ${badgeUrl ? 'yes' : 'no'} -> ${path.relative(ROOT, OUT)}`);
