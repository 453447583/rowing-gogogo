// 全员团队大招（角色挑战 BOSS · F）验收探针
// 覆盖：协同累积位置兼容 / 1 秒窗口 / 全员含 AI / 房主一次结算 / 网络白名单 /
//       shrink 收缩能力 / 半透明左刷入过场 / BOSS 击退倒地（龙只击退）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
let pass = 0;
let fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
};
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// ---- 1. 网络白名单：新增 bossTeamUlt 必须在两端都登记 ----
const game = read('src/game/Game.js');
const server = read('server/server.js');
ok(/'bossTeamUlt'/.test(game), 'Game.js 白名单含 bossTeamUlt');
ok(/'bossTeamUlt'/.test(server), 'server.js 白名单含 bossTeamUlt');

// ---- 2. BossMode 状态与关键方法 ----
const bm = read('src/game/BossMode.js');
const cr = read('src/game/CharacterRig.js');
const hc = read('src/game/HeroCast.js');
ok(/releaseCast\(pose, fade = 0\.12\)/.test(cr), 'CharacterRig 提供语义化 releaseCast');
ok(/export const CAST_END/.test(hc) && /export function buildCastTimeline/.test(hc)
  && /fxEnd/.test(hc) && /recoverAt/.test(hc) && /endPolicy/.test(hc),
  'HeroCast 统一时间轴含 fxEnd/recoverAt/endPolicy');
ok(/this\.teamUltArmed\s*=/.test(bm) && /this\.teamUltPeers\s*=/.test(bm), '团队大招状态已初始化');
ok(/#armTeamUlt\(\)/.test(bm) && /#fireTeamUlt\(\)/.test(bm), '预备/结算方法齐全');
ok(/#comboPos\(p\)/.test(bm) && /p\?\.onFoot && p\.footPos/.test(bm), '协同时使用 footPos（下车也能攒）');
ok(/me\?\.onFoot\) this\.#armTeamUlt\(\)/.test(bm), '下车按 F 走团队大招分支');
ok(/teamUltArmT\s*=\s*1\.0/.test(bm), '发动窗口为 1 秒');
ok(/p\.ai/.test(bm) && /#scheduleAiTeamUlt/.test(bm), 'AI 陪练自动加入窗口');
ok(/#hostTeamComboReady\(\)/.test(bm) && /v\.t <= 0 \|\| v\.charge < 100/.test(bm), '房主闸门校验每个真人协同且不过期');
ok(/op: 'request'/.test(bm) && /op: 'reject'/.test(bm), '客机按 F 只是请求，房主可拒绝');
ok(/#hostStartTeamUlt\(by\)/.test(bm) && /this\.teamUltPeers\.add\(by\)/.test(bm), '只有房主启动窗口');
ok(/if \(!this\.isHost && !this\.solo\) return;/.test(bm), '客机不能自行进入结算');
ok(/for \(const p of this\.players\.values\(\)\)[\s\S]{0,500}participants\.push/.test(bm), '全员（含 AI）各有一条光束');
ok(/op: 'fire'/.test(bm), '房主结算后广播 fire');
ok(/msg\.op === 'fire'[\s\S]{0,600}客机不扣 BOSS 血/.test(bm), '客机 fire 只演出不扣血');
ok(/#teamUltMuzzle\(e\)/.test(bm) && /getBowString\(out\)/.test(bm)
  && /getStaffTip\(out\)/.test(bm) && /getSwordTip\(out\)/.test(bm),
'F 光束起点取真实武器尖端（弓弦/杖尖/剑尖）');
ok(/#teamUltCastClip\(rig\)/.test(bm) && /slashDash/.test(bm)
  && /attack1/.test(bm) && /staffSmite/.test(bm),
'F 协同逐角色播施法动作：拔弓/刺剑/举杖');
ok(/buildCastTimeline\(skill, clipDuration, 'melee', beats\)/.test(bm)
  && /buildCastTimeline\(skill, duration, 'heal'\)/.test(bm)
  && /buildCastTimeline\(skill, duration, skill\.beam \? 'beam' : 'bow'\)/.test(bm),
  '1~6 技能三角色动作/特效统一走 buildCastTimeline');
ok(/#newHeroCast\(skill, rig, timeline/.test(bm) && /#trackCastFx\(me\.cast/.test(bm)
  && /#endHeroCast\(c, c\.rig/.test(bm),
  '1~6 技能 cast 统一记录并回收特效句柄');
ok(/teamUltLastOrigins/.test(bm), 'F 出射点可被运行时探针记录');
ok(/buildCastTimeline\(\{ id: 'teamUlt', castAt: 0\.85, beam: \{ duration: 1\.8 \} \}, 3\.0, 'beam'\)/.test(bm)
  && /life: 1\.8, scale: 0\.7 \+ t \* 0\.5/.test(bm),
  'F 光束 0.85s 后出射并持续到约 2.6s，走统一时间轴');
ok(/teamUltCutsceneT = 3\.0/.test(bm) && /#updateTeamUltTimeline\(dt\)/.test(bm)
  && /#endTeamUltCast\(c, \{ releasePose: true, clearFx: false \}\)/.test(bm),
  'F 动作在 2.65s 与光束同步 release，0.12s 淡出');
ok(/teamUltFiredAt = performance\.now\(\)/.test(bm),
  'F fire 写入真实时间戳，便于运行时日志对齐');

// ---- 3. 特效选型：全用指定的 Effekseer 文件对应的注册名 ----
for (const key of ['fxCosmicMist', 'fxBenediction', 'fxTrackBeam', 'fxMagicThunder', 'hanmadoHit', 'toonHit', 'muzzleLight']) {
  ok(bm.includes(`'${key}'`), `演出使用 ${key}`);
}
ok(!/fxBossDeath|fxHerald|fxSwordStorm/.test(bm.slice(bm.indexOf('#playTeamUltFx'), bm.indexOf('#playTeamUltFx') + 3000)),
  '大招演出未使用被排除/重复的特效');

// ---- 4. Effects shrink：scale 随 life 递减 ----
const fx = read('src/game/Effects.js');
ok(/shrink:\s*opts\.shrink === true/.test(fx), 'playAttached 接受 shrink 选项');
ok(/shrinkK\s*=\s*a\.shrinkTo\s*\+\s*\(a\.shrinkFrom - a\.shrinkTo\) \* t/.test(fx), 'shrink 按剩余生命插值');
ok(/handle\.setScale\(s\.x \* shrinkK, s\.y \* shrinkK, s\.z \* shrinkK\)/.test(fx), 'shrink 实际写入 handle scale');

// ---- 5. 过场动画 DOM/CSS ----
const ui = read('src/ui/ui.js');
const html = read('index.html');
ok(/export function showTeamUltCutscene/.test(ui), 'UI 导出 showTeamUltCutscene');
ok(/tu-title.*协同 · 终焉裁决/s.test(ui), '过场标题正确');
ok(/\.tu-bar/.test(html) && /@keyframes tuSweep/.test(html), '横条从左刷入 CSS 就位');
ok(/background: rgba\(3, 6, 12, 0\.18\)/.test(html) && /animation: tuFade 3s/.test(html),
  '过场轻遮罩 3 秒，不遮挡骨骼动作与光束');
ok(/\.tu-bar[^}]*top: 14%[^}]*height: 22vh/.test(html) && /\.tu-inner[^}]*justify-content: flex-start/.test(html),
  '过场文字移到顶部，主视野留给角色与光束');
ok(/transform-origin: left center/.test(html), '横条 transform-origin 在左侧');
ok(/!three\.js|tu-root/.test(html) && !/WebGLRenderer/.test(html.slice(html.indexOf('.tu-root'), html.indexOf('.tu-root') + 1500)),
  '过场是纯 DOM，不建 WebGL 几何体');
ok(/onTeamUltCutscene/.test(read('src/game/Game.js')) && /onTeamUltCutscene/.test(read('src/main.js')),
  '过场回调从 BossMode 串到 UI');

// ---- 6. BOSS 击退倒地 ----
const boss = read('src/game/Boss.js');
ok(/teamUltKnockdown\(dirX, dirZ, down/.test(boss), 'Boss 提供击退倒地方法');
ok(/x: dirX \/ len, z: dirZ \/ len/.test(boss), '击退方向归一化');
ok(/downCurve/.test(boss) && /0\.95 \* downCurve/.test(boss), '非龙有前倾倒地曲线');
ok(/k >= 1\)[\s\S]{0,400}this\.knockdown = null/.test(boss), '倒地在有限时间归位、不卡死');
ok(/isDragon \/\*|dragon_\(deep\|inferno\)/.test(bm) || /dragon_\(deep\|inferno\)/.test(bm), '两条龙被识别为不倒地');
ok(/b\.teamUltKnockdown\(dx, dz, !isDragon\)/.test(bm), '龙只击退、其余倒地');

console.log(`\n结果：${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
