// 把 Blender 导出的「五职业协同终结」五段动作分别合并进对应角色的副本 GLB。
//
//   node scripts/character/merge_team_finish.mjs
//
// 口径：
// - 源文件 public/models/character_*.glb 只读，绝不回写；
// - 输出 = 源角色网格/骨架/材质/绑定姿势原样 + 仅一段新动作；
// - 该副本里原有动作全部移除（游戏用原文件，副本只给协同终结演出用）。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { prune, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SRC = path.join(ROOT, 'public/models');
const OUT = path.join(ROOT, 'assets_src/team-finish');
const TMP = 'D:/3dgame-tmp/team_finish/';

const PAIRS = [
  ['character_girl01.glb', 'teamFinishGirl'],
  ['character_boy01.glb', 'teamFinishBoy'],
  ['character_yaoshi.glb', 'teamFinishYaoShi'],
  ['character_shushi.glb', 'teamFinishShushi'],
  ['character_tank.glb', 'teamFinishTank'],
];

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});

fs.mkdirSync(OUT, { recursive: true });

for (const [file, animName] of PAIRS) {
  const doc = await io.read(path.join(SRC, file));
  const root = doc.getRoot();

  for (const a of root.listAnimations()) a.dispose();

  const src = await io.read(TMP + animName + '_anim.glb');
  const srcAnim = src.getRoot().listAnimations()[0];
  if (!srcAnim) throw new Error('动画文件里没有动作: ' + animName);

  const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  const cloneAcc = (acc) => {
    const arr = acc.getArray();
    return doc.createAccessor().setType(acc.getType()).setArray(new arr.constructor(arr));
  };

  const out = doc.createAnimation(animName);
  let missing = [];
  for (const ch of srcAnim.listChannels()) {
    const nodeName = ch.getTargetNode()?.getName() || '';
    const node = byName.get(nodeName);
    if (!node) { missing.push(nodeName); continue; }
    const s = ch.getSampler();
    const sampler = doc.createAnimationSampler()
      .setInput(cloneAcc(s.getInput()))
      .setOutput(cloneAcc(s.getOutput()))
      .setInterpolation(s.getInterpolation());
    out.addSampler(sampler);
    out.addChannel(doc.createAnimationChannel()
      .setTargetNode(node).setTargetPath(ch.getTargetPath()).setSampler(sampler));
  }

  doc.createExtension(EXTTextureWebP).setRequired(true);
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const target = path.join(OUT, animName + '.glb');
  await io.write(target, doc);

  const dur = out.listSamplers()
    .map((s) => s.getInput().getArray())
    .filter(Boolean)
    .reduce((m, t) => Math.max(m, t[t.length - 1] || 0), 0);
  console.log(
    `${animName.padEnd(16)} ${file.padEnd(24)} ` +
    `通道 ${String(out.listChannels().length).padStart(3)} 缺节点 ${missing.length} ` +
    `时长 ${dur.toFixed(3)}s 大小 ${(fs.statSync(target).size / 1048576).toFixed(2)}MB`,
  );
  if (missing.length) console.log('   缺失节点样例:', missing.slice(0, 8).join(', '));
}

console.log('输出目录:', OUT);
