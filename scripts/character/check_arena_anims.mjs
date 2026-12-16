// 竞技场动作验收探针：读 GLB，打印每段动画的时长 / 通道数 / 根骨水平位移 / 缩放通道。
//
//   node scripts/character/check_arena_anims.mjs public/models/character_girl01.glb
//
// 验收口径（需求单 §8）：
// - clip 时长误差 ±0.05s；
// - 根节点水平位移 = 0（抽查首尾帧 root x/z）；
// - 无缩放动画（scale 恒 1）。
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
});

const EXPECT = {
  arenaSlash1: 0.55, arenaTripleSlash1: 0.4, arenaTripleSlash2: 0.4, arenaTripleSlash3: 0.5,
  arenaWindDash: 0.5, arenaGuard: 0.6, arenaBladeStorm: 0.6, arenaUltWanJian: 2.4,
  arenaChargeHold: 1.0, arenaChargeRelease: 0.2, arenaFanShot: 0.55, arenaBackLeap: 0.45,
  arenaSnareTrap: 0.55, arenaUltMeteor: 2.4,
  arenaSpiritBolt: 0.45, arenaVerdantHalo: 0.45, arenaGuardianShield: 0.5, arenaHolyBind: 0.55,
  arenaTankAttack: 0.5, arenaShieldBash: 0.46, arenaShieldCharge: 0.48,
  arenaIronBulwark: 0.5, arenaEarthShatter: 0.5,
};

const dur = (anim) => {
  let d = 0;
  for (const s of anim.listSamplers()) {
    const t = s.getInput()?.getArray();
    if (t?.length) d = Math.max(d, t[t.length - 1]);
  }
  return d;
};

let bad = 0;
for (const rel of process.argv.slice(2)) {
  const file = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  const doc = await io.read(file);
  const root = doc.getRoot();
  const names = root.listAnimations().map((a) => a.getName());
  console.log('\n== ' + path.basename(file) + ' · ' + names.length + ' 段动作');
  const single = names.length === 1 ? path.basename(file, '.glb') : null;
  for (const anim of root.listAnimations()) {
    const name = single || anim.getName();
    const d = dur(anim);
    const chans = anim.listChannels();
    // 根骨（Hip）水平位移 + 缩放通道检查
    let maxXZ = 0;
    let scaleAnimated = false;
    for (const ch of chans) {
      const node = ch.getTargetNode();
      const p = ch.getTargetPath();
      if (p === 'scale') {
        const arr = ch.getSampler().getOutput().getArray();
        for (let i = 0; i < arr.length; i++) {
          if (Math.abs(arr[i] - 1) > 1e-4) { scaleAnimated = true; break; }
        }
      }
      if (p !== 'translation' || !node) continue;
      if (node.getName() !== 'Hip') continue;
      const arr = ch.getSampler().getOutput().getArray();
      for (let i = 0; i < arr.length; i += 3) {
        maxXZ = Math.max(maxXZ, Math.abs(arr[i]), Math.abs(arr[i + 2]));
      }
    }
    const exp = EXPECT[name];
    const durOk = exp === undefined || Math.abs(d - exp) <= 0.05;
    const flag = (!durOk || maxXZ > 1e-3 || scaleAnimated) ? '  <-- 注意' : '';
    if (flag) bad++;
    console.log(
      `  ${name.padEnd(20)} 时长 ${d.toFixed(3)}s${exp ? ` (期望 ${exp})` : ''} ` +
      `通道 ${chans.length} 根骨水平位移 ${maxXZ.toFixed(4)}` +
      `${scaleAnimated ? ' 有缩放通道' : ''}${flag}`,
    );
  }
}
console.log(bad ? `\n有 ${bad} 段需要复核` : '\n全部通过');
