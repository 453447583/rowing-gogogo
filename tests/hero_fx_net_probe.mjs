// 下车技能 / 究极大招 / F 协同：全端演出同步验收。
//   node tests/hero_fx_net_probe.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const boss = read('src/game/BossMode.js');
const game = read('src/game/Game.js');
const server = read('server/server.js');
const assets = fs.readdirSync(path.join(root, 'dist/assets'));
const bundleName = assets.find((f) => /^index-.*\.js$/.test(f));
const bundle = bundleName ? read(path.join('dist/assets', bundleName)) : '';

let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { fail++; console.error('  FAIL ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};
const has = (src, re, label) => ok(re.test(src), label);

console.log('Hero FX network wiring:');
ok((boss.match(/#sendHeroCast\(/g) || []).length >= 6, 'J/K/1-6/大招全部走同一条演出广播');
has(boss, /msg\.fp && !p\.remoteCast && !p\.pendingHeroCast/, '10Hz 快照不再打断远端施法');
has(boss, /p\.pendingHeroCast = msg/, 'rig/下车状态晚到时排队施法事件');
has(boss, /< 3000\)/, '过期施法事件 3s 后丢弃');
has(boss, /const msg = p\.pendingHeroCast;[\s\S]{0,120}this\.#handleHeroCast\(msg, true\)/, 'rig 就绪后只补播施法表现');
has(boss, /离场后不再补播[\s\S]{0,80}p\.pendingHeroCast = null/, '下场清掉待播事件');
has(boss, /ultName: skill\.ult \?/, 'heroCast 带大招横幅名字');
has(boss, /ultCharacterId: skill\.ult \?/, 'heroCast 带大招角色 id');
has(boss, /characterId: msg\.ultCharacterId \|\| ''/, '远端也弹究极大招横幅');
has(boss, /windupAt: CAST_AT, rigPlayedIds: new Set\(\)/, 'F 协同记录起手骨骼播放状态');
has(boss, /if \(late\.length\) this\.#playTeamUltCast\(late, tc\)/, 'F 协同 rig 晚加载补播起手');

console.log('\nDouble whitelist (server + client):');
has(server, /'heroCast',/, 'server RELAY_TYPES 含 heroCast');
has(server, /'bossTeamUlt',/, 'server RELAY_TYPES 含 bossTeamUlt');
has(game, /'heroCast',/, 'Game bossNetTypes 含 heroCast');
has(game, /'bossTeamUlt',/, 'Game bossNetTypes 含 bossTeamUlt');
ok(!/'(heroFxAll|ultFxBroadcast|teamUltFxAll)'/.test(server + game), '未新增消息类型（零白名单风险）');

console.log('\nProduction bundle:');
ok(!!bundleName, 'dist 里存在 JS bundle', bundleName);
has(bundle, /pendingHeroCast/, 'bundle 含晚到补播逻辑');
has(bundle, /ultName/, 'bundle 含大招横幅广播字段');
has(bundle, /rigPlayedIds/, 'bundle 含 F 协同补播逻辑');

console.log(fail === 0 ? '\nHero FX net probe: ALL PASS' : `\nHero FX net probe: ${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
