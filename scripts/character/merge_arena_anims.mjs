// 把 Blender 生成的竞技场动作逐段追加进角色主 GLB。
//
//   node scripts/character/merge_arena_anims.mjs
//
// 为什么单独合而不是直接 Blender 重导整模型：
// 重导会重新压缩网格 / 重新编码贴图 / 丢节点名，需求单明确要求「不改骨骼层级、
// 绑定姿势、权重、材质、节点名」。这里只把新动画的通道按骨骼名接到原文件上，
// 原模型数据一个字节都不动（不跑 meshopt / prune 重压）。
// 原文件备份在 backup/arena_anim_2026-12-15/，出问题直接拷回即可回滚。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MODELS = path.join(ROOT, 'public/models');
const ANIM = path.join(ROOT, 'assets_src/arena');

// [角色 GLB, 新动作目录]
const PAIRS = [
  ['character_girl01.glb', 'girl01'],
  ['character_boy01.glb', 'boy01'],
  ['character_yaoshi.glb', 'yaoshi01'],
  ['character_tank.glb', 'tank01'],
];

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  // 目标文件本身是 meshopt 压缩的，写回时必须能重新编码，否则 write 会报 encoder undefined。
  'meshopt.encoder': MeshoptEncoder,
});

const dur = (anim) => {
  let d = 0;
  for (const s of anim.listSamplers()) {
    const t = s.getInput()?.getArray();
    if (t?.length) d = Math.max(d, t[t.length - 1]);
  }
  return d;
};

for (const [file, dir] of PAIRS) {
  const target = path.join(MODELS, file);
  const doc = await io.read(target);
  const root = doc.getRoot();
  const nodesByName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  const before = root.listAnimations().length;
  const clips = fs.readdirSync(path.join(ANIM, dir)).filter((f) => f.endsWith('.glb'));

  const added = [];
  for (const clip of clips) {
    const clipName = path.basename(clip, '.glb');
    const src = await io.read(path.join(ANIM, dir, clip));
    const anim = src.getRoot().listAnimations()[0];
    if (!anim) continue;
    // 重复执行时覆盖同名动作，不会堆两份
    for (const old of root.listAnimations().filter((a) => a.getName() === clipName)) old.dispose();

    const cloneAccessor = (acc) => {
      const copy = doc.createAccessor().setType(acc.getType()).setArray(acc.getArray().slice());
      if (acc.getNormalized()) copy.setNormalized(true);
      return copy;
    };
    const out = doc.createAnimation(clipName);
    const missing = [];
    for (const ch of anim.listChannels()) {
      const nodeName = ch.getTargetNode()?.getName() || '';
      const node = nodesByName.get(nodeName) || nodesByName.get(nodeName.replace(/\.\d+$/, ''));
      if (!node) { missing.push(nodeName); continue; }
      const s = ch.getSampler();
      const sampler = doc.createAnimationSampler()
        .setInput(cloneAccessor(s.getInput()))
        .setOutput(cloneAccessor(s.getOutput()))
        .setInterpolation(s.getInterpolation());
      out.addSampler(sampler);
      out.addChannel(doc.createAnimationChannel()
        .setTargetNode(node).setTargetPath(ch.getTargetPath()).setSampler(sampler));
    }
    added.push(`${clipName}(${dur(out).toFixed(2)}s/${out.listChannels().length}ch${missing.length ? ` 缺${missing.length}节点` : ''})`);
  }

  await io.write(target, doc);
  console.log(`${file.padEnd(22)} 动作 ${before} -> ${root.listAnimations().length}`);
  console.log('   新增: ' + added.join(', '));
}
