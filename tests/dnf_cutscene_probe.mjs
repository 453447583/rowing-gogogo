// 竞速/道具「未完赛过场」验收：源码接线 + 可单测的镜头/船体姿态逻辑。
//   node tests/dnf_cutscene_probe.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { Boat } from '../src/game/Boat.js';
import { CameraRig } from '../src/game/CameraRig.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const gameSrc = read('src/game/Game.js');
const boatSrc = read('src/game/Boat.js');
const camSrc = read('src/game/CameraRig.js');
const mainSrc = read('src/main.js');
const uiSrc = read('src/ui/ui.js');
const htmlSrc = read('index.html');
const serverSrc = read('server/server.js');

let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { fail++; console.error('  FAIL ' + label, extra === undefined ? '' : JSON.stringify(extra)); }
};
const has = (src, re, label) => ok(re.test(src), label);

console.log('DNF cutscene source wiring:');
has(gameSrc, /dnfCutscene\s*=\s*false/, 'Game 有 dnfCutscene 状态');
has(gameSrc, /startDnfCutscene\(duration = 4\.5/, 'Game 有 4.5s 默认入口');
has(gameSrc, /this\.cameraRig\.focusDnf\(followBoat, dt, this\.dnfT\)/, 'Game 相机切到 focusDnf 分支');
has(gameSrc, /this\.opts\.onDnfCutscene\?\.\(this\.dnfT, this\.dnfDuration/, 'Game 每帧回调 DNF UI');
has(gameSrc, /!this\.dnfCutscene\s*&&\s*\(!this\.bossMode/, 'DNF 期间锁输入');
has(gameSrc, /this\.finished \|\| this\.dnfCutscene \|\| !this\.items/, 'DNF 期间锁道具');
has(boatSrc, /startDnfPose\(duration = 4\.5\)/, 'Boat 有 DNF 姿态入口');
has(boatSrc, /if \(this\.dnfPose\) \{[\s\S]{0,260}this\.group\.position\.y -= sag/, 'DNF 姿态叠在最终位姿上');
has(camSrc, /focusDnf\(boat, dt, t = 0\)/, 'CameraRig 有独立 DNF 镜头');
has(mainSrc, /const DNF_CUTSCENE_SECONDS = 4\.5;/, 'main 有统一 4.5s 常量');
has(mainSrc, /function queuePostRace\(rawMsg, mode\)/, 'main 有统一赛后入口');
has(mainSrc, /queuePostRace\(payload, payload\.final/, 'solo 计时器走统一入口');
has(mainSrc, /queuePostRace\(msg, 'round'\)/, 'roundEnd 走统一入口');
has(mainSrc, /queuePostRace\(msg, 'final'\)/, 'raceEnd 走统一入口');
has(mainSrc, /onDnfCutscene: \(t, duration, info\) => UI\.updateDnfCutscene/, 'UI 进度回调已接');
has(uiSrc, /export function showDnfCutscene/, 'ui 导出 showDnfCutscene');
has(uiSrc, /export function updateDnfCutscene/, 'ui 导出 updateDnfCutscene');
has(htmlSrc, /id="dnf-cutscene"/, 'index.html 有 DNF 小卡 DOM');
has(htmlSrc, /\.dnf-card\s*\{/, 'index.html 有 DNF 小卡样式');
ok(!/dnfCutscene|dnfPose/.test(serverSrc), '服务端零改动（无新消息/白名单）');

console.log('\nCameraRig.focusDnf runtime:');
const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2000);
const rig = new CameraRig(cam);
const boat = { heading: 0.6, pos: new THREE.Vector3(12, 0.3, -8) };
const settle = (t) => {
  for (let i = 0; i < 90; i++) rig.focusDnf(boat, 1 / 60, t);
};
settle(0);
const d0 = cam.position.distanceTo(boat.pos);
settle(4.5);
const d1 = cam.position.distanceTo(boat.pos);
ok(Number.isFinite(d0) && d0 > 4 && d0 < 9, '起始机位在低机位侧后（约 6.6m）', d0);
ok(Number.isFinite(d1) && d1 > d0 + 1 && d1 < 10.5, '尾段轻微拉远（约 9m）', { d0, d1 });
ok(Number.isFinite(cam.position.y) && cam.position.y > boat.pos.y + 0.8, '机位高于船体，不钻水', cam.position.y);

console.log('\nBoat.startDnfPose runtime:');
let cancelled = 0;
const fakeBoat = { boostTimer: 9, cancelDriftForCollision() { cancelled++; } };
Boat.prototype.startDnfPose.call(fakeBoat, 4.5);
ok(fakeBoat.dnfPose?.dur === 4.5 && fakeBoat.dnfPose?.t === 0, '姿态计时初始化 4.5s');
ok(fakeBoat.boostTimer === 0 && cancelled === 1, '起手清氮气/漂移，只影响视觉');
Boat.prototype.clearDnfPose.call(fakeBoat);
ok(fakeBoat.dnfPose === null, 'clearDnfPose 复位');

console.log(fail === 0 ? '\nDNF cutscene probe: ALL PASS' : `\nDNF cutscene probe: ${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
