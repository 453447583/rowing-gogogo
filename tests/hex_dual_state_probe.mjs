// 海克斯「一卡双态」全量静态验收：数据字段 + 战斗链路 + 卡面渲染 + 组队同步兜底。
//   node tests/hex_dual_state_probe.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEX_CORES, HEX_CARDS, mergeMods } from '../src/data/hexRun.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0; let fail = 0;
const ok = (name, cond) => { if (cond) { pass += 1; } else { fail += 1; console.error('FAIL ' + name); } };

const all = [...HEX_CORES, ...HEX_CARDS];
ok('9 个核心全部双态', HEX_CORES.length === 9 && HEX_CORES.every((d) => !!d.descFoot));
ok('24 张卡牌全部双态', HEX_CARDS.length === 24 && HEX_CARDS.every((d) => !!d.descFoot));
const expect = {
  pow: { core: true, foot: '下车：全队技能伤害 +15%', mod: ['heroDmgMul', 1.15] },
  rich: { core: true, foot: '下车：全队技能 CD -10%', mod: ['heroCdMul', 0.9] },
  steel: { core: true, foot: '下车：移速 +12%、跳跃 +10%', mod: ['footSpeedMul', 1.12] },
  quartermaster: { foot: '下车：1~6 技能 CD -12%', mod: ['heroCdMul', 0.88] },
  reserve: { foot: '下车：J/K 冷却 -15%', mod: ['heroFootCdMul', 0.85] },
  scout: { foot: '下车：移速 +10%、技能范围 +8%', mod: ['skillRangeMul', 1.08] },
  veteran: { foot: '下车：技能伤害 +10%、跳跃 +8%', mod: ['heroDmgMul', 1.1] },
  shockFeedback: { foot: '下车：冰封 +0.8s、毒 DoT +50%', mod: ['statusDurAdd', 0.8] },
  lowHpFury: { foot: '下车：BOSS <30% 血时技能 +50%', mod: ['bossLowHpBonus', 0.5] },
};
for (const [id, e] of Object.entries(expect)) {
  const d = all.find((x) => x.id === id);
  ok(id + ' 存在', !!d);
  if (!d) continue;
  ok(id + ' descFoot', d.descFoot === e.foot);
  ok(id + ' mods.' + e.mod[0], d.mods?.[e.mod[0]] === e.mod[1]);
}

const coreMods = mergeMods(['pow', 'rich', 'steel'], HEX_CORES);
ok('核心倍率合并 dmg', coreMods.heroDmgMul === 1.15);
ok('核心倍率合并 cd', coreMods.heroCdMul === 0.9);
ok('核心倍率合并 speed', coreMods.footSpeedMul === 1.12);
const cardMods = mergeMods(['veteran', 'lowHpFury', 'shockFeedback'], HEX_CARDS);
ok('卡牌倍率合并 dmg', cardMods.heroDmgMul === 1.1);
ok('卡牌加算合并 lowHp', cardMods.bossLowHpBonus === 0.5);
ok('卡牌加算合并 status', cardMods.statusDurAdd === 0.8);

const boss = await fs.readFile(path.join(root, 'src/game/BossMode.js'), 'utf8');
ok('BossMode 有 #hexHeroMul', boss.includes('#hexHeroMul('));
ok('BossMode 有 #dealHeroDamage', boss.includes('#dealHeroDamage('));
ok('下车命中 5 处已接入包装', (boss.match(/#dealHeroDamage\(/g) || []).length >= 6);
ok('CD 接入 heroCdMul', boss.includes('skill.cd * this.#hexHeroMul(this.myId).cd'));
ok('J/K CD 接入 heroFootCdMul', boss.includes('FOOT_ATTACK_CD * this.#hexHeroMul(this.myId).footCd'));
ok('移速接入 footSpeedMul', boss.includes('FOOT_SPEED * this.#hexHeroMul(this.myId).speed'));
ok('跳跃接入 footJumpMul', boss.includes('FOOT_JUMP_VY * this.#hexHeroMul(this.myId).jump'));
ok('状态时长/DoT 接入', boss.includes('hero.statusDur') && boss.includes('hero.dotDps'));
ok('破韧/连击接入下车命中', boss.includes('h.staggerBonus') && boss.includes('this.hexMods.comboStackPct && b?.comboStack > 0'));
ok('组队选卡按 order 兜底给全队写 buff', boss.includes('new Set(this.players.keys())') && boss.includes('for (const entry of this.order || []) ids.add(entry.id)'));
ok('无已废弃 dashDistAdd', !boss.includes('dashDistAdd'));

const ui = await fs.readFile(path.join(root, 'src/ui/ui.js'), 'utf8');
ok('卡面渲染 descFoot', ui.includes('d.descFoot ? `<br>${escHtml(d.descFoot)}` :'));
ok('未双态卡标「仅赛艇」', ui.includes("d.descFoot ? '' : ' · 仅赛艇'"));

console.log(`hex_dual_state_probe: ${pass} PASS / ${fail} FAIL`);
if (fail) process.exitCode = 1;
