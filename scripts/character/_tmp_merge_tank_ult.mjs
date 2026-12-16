// 临时脚本：把 Blender 导出的磐盾大招 ultTank 合并进 character_tank.glb。
// 只新增/替换 animation.ultTank，不改网格、材质与其它 clip。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { prune, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');
const TARGET = path.join(ROOT, 'public/models/character_tank.glb');
const ANIM_SRC = 'D:/3dgame-tmp/tank_ult_anim.glb';
const BACKUP = 'D:/3dgame-tmp/character_tank.before_ult.glb';

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});

if (!fs.existsSync(BACKUP)) fs.copyFileSync(TARGET, BACKUP);
console.log('读取目标角色…');
const doc = await io.read(TARGET);
const root = doc.getRoot();
console.log('读取大招动画…');
const src = await io.read(ANIM_SRC);
const anim = src.getRoot().listAnimations()[0];
if (!anim) throw new Error('源文件没有动画');
console.log('源动画', anim.getName(), 'channels', anim.listChannels().length);

for (const old of root.listAnimations().filter((a) => a.getName() === 'ultTank')) old.dispose();

const nodesByName = new Map(root.listNodes().map((n) => [n.getName(), n]));
const cloneAccessor = (acc) => {
  const arr = acc.getArray();
  return doc.createAccessor().setType(acc.getType()).setArray(new arr.constructor(arr));
};
const out = doc.createAnimation('ultTank');
let missing = 0;
for (const ch of anim.listChannels()) {
  const nodeName = ch.getTargetNode()?.getName() || '';
  const node = nodesByName.get(nodeName) || nodesByName.get(nodeName.replace(/\.\d+$/, ''));
  if (!node) { missing++; continue; }
  const s = ch.getSampler();
  const sampler = doc.createAnimationSampler()
    .setInput(cloneAccessor(s.getInput()))
    .setOutput(cloneAccessor(s.getOutput()))
    .setInterpolation(s.getInterpolation());
  out.addSampler(sampler);
  out.addChannel(doc.createAnimationChannel()
    .setTargetNode(node).setTargetPath(ch.getTargetPath()).setSampler(sampler));
}
console.log('写入 ultTank channels', out.listChannels().length, 'missing', missing);

doc.createExtension(EXTTextureWebP).setRequired(true);
await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
await io.write(TARGET, doc);
console.log('完成', TARGET, (fs.statSync(TARGET).size / 1048576).toFixed(2) + 'MB');
console.log('动作列表', root.listAnimations().map((a) => a.getName()).join(', '));
