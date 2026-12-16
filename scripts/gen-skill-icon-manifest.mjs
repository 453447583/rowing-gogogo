#!/usr/bin/env node
// 技能图标清单生成器：扫 public/icons/skills/ 下的 pve / pvp / common，
// 以及 public/icons/items/pvp（竞技场装备），产出 src/ui/skillIconManifest.js。
// UI 只对清单内的文件出真图，其余继续走 HeroSkills.js#skillIconDataUrl 的程序化
// canvas / 原 iconKey 图标 —— 这样「素材没到齐」时不会满屏 404，也不会出现
// 半新半旧的空图标。
//
// 用法（素材更新后都要重跑）：
//   node scripts/gen-skill-icon-manifest.mjs
//
// 命名口径见 docs/新角色技能图标-音效-语音缺口清单-2026-12-14.md：
//   public/icons/skills/pve/<char>_<skillId>.png
//   public/icons/skills/pvp/<char>_<skillId>.png
//   public/icons/skills/common/<name>.png        （dodge 这类通用格）

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'public', 'icons', 'skills');
const ITEM_SRC = path.join(ROOT, 'public', 'icons', 'items', 'pvp');
// 成就图标：分批交付时同样只认清单里真实存在的文件，没交的继续用 achievements.js 里的旧占位。
const ACH_SRC = path.join(ROOT, 'public', 'icons', 'achievements');
const OUT = path.join(ROOT, 'src', 'ui', 'skillIconManifest.js');
const EXTS = new Set(['.png', '.webp', '.jpg', '.jpeg', '.avif']);
const MODES = ['pve', 'pvp', 'common'];

function scan(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && EXTS.has(path.extname(e.name).toLowerCase()))
    .map((e) => ({ key: path.basename(e.name, path.extname(e.name)), file: e.name }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

const found = {};
for (const mode of MODES) found[mode] = scan(path.join(SRC, mode));
// 2026-12-14 第二批：竞技场 45 件装备图标，文件名 = itemId（public/icons/items/pvp/<itemId>.png）。
// 同样走「清单里有才用真图」——没交的装备继续用 iconKey 的赛艇图标兜底，不会出现 404 破图。
const foundItems = scan(ITEM_SRC);
const foundAch = scan(ACH_SRC);

const lines = [];
lines.push('// 本文件由 scripts/gen-skill-icon-manifest.mjs 自动生成，请勿手改。');
lines.push('// 重新生成：node scripts/gen-skill-icon-manifest.mjs');
lines.push('//');
lines.push('// 作用：UI 只在清单里查到文件名时才用真 PNG，查不到继续用程序化 canvas，');
lines.push('// 这样分批交付素材的过程中不会出现空白图标或 404 请求。');
lines.push('');
lines.push('/** 模式 → Map(文件名主键 → 真实文件名)，形如 girl01_moonSlash → girl01_moonSlash.png。 */');
lines.push('export const SKILL_ICON_FILES = {');
for (const mode of MODES) {
  const arr = found[mode];
  lines.push(`  ${mode}: new Map([`);
  for (const n of arr) lines.push(`    ['${n.key}', '${n.file}'],`);
  lines.push('  ]),');
}
lines.push('};');
lines.push('');
lines.push('/** 查一张技能图标的 URL；没有素材返回空串（调用方回落到程序化图标）。 */');
lines.push('export function skillIconByKey(mode, key) {');
lines.push('  if (!key) return \'\';');
lines.push('  const map = SKILL_ICON_FILES[mode];');
lines.push('  const file = map && map.get(key);');
lines.push('  if (!file) return \'\';');
lines.push('  return `/icons/skills/${mode}/${file}`;');
lines.push('}');
lines.push('');
lines.push('/** 通用格（闪避等）：key 直接是文件名，如 dodge。 */');
lines.push('export function commonIcon(key) {');
lines.push('  return skillIconByKey(\'common\', key);');
lines.push('}');
lines.push('');
lines.push('/** 竞技场装备图标：itemId → 真实文件名（public/icons/items/pvp/ 下 128×128 PNG）。 */');
lines.push('export const ITEM_ICON_FILES = new Map([');
for (const n of foundItems) lines.push(`  ['${n.key}', '${n.file}'],`);
lines.push(']);');
lines.push('');
lines.push('/** 查一件装备的图标 URL；这批没交素材返回空串（调用方回落到 iconKey 的赛艇图标）。 */');
lines.push('export function itemIcon(itemId) {');
lines.push('  if (!itemId) return \'\';');
lines.push('  const file = ITEM_ICON_FILES.get(itemId);');
lines.push('  if (!file) return \'\';');
lines.push('  return `/icons/items/pvp/${file}`;');
lines.push('}');
lines.push('');
lines.push('/** 成就图标：achievementId → 真实文件名（public/icons/achievements/ 下 256×256）。 */');
lines.push('export const ACHIEVEMENT_ICON_FILES = new Map([');
for (const n of foundAch) lines.push(`  ['${n.key}', '${n.file}'],`);
lines.push(']);');
lines.push('');
lines.push('/** 查一张成就图标；未交付返回空串（调用方回落到 achievements.js 的旧占位图）。 */');
lines.push('export function achievementIcon(achievementId) {');
lines.push('  if (!achievementId) return \'\';');
lines.push('  const file = ACHIEVEMENT_ICON_FILES.get(achievementId);');
lines.push('  if (!file) return \'\';');
lines.push('  return `/icons/achievements/${file}`;');
lines.push('}');
lines.push('');

fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
const rel = path.relative(ROOT, OUT).replace(/\\/g, '/');
console.log(`[skill-icon-manifest] ${rel}  pve=${found.pve.length} pvp=${found.pvp.length} common=${found.common.length} items=${foundItems.length} achievements=${foundAch.length}`);
