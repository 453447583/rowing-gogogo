// 竞技场远程兵 6 个 GLB → 单个多 clip 模型（walk/attack/attack2/death）。
//   node scripts/character/merge_caster_minion.mjs
// 6 个文件同 100 骨、同 371,442 面，与角色同骨架；用无动画的 yuanchengbing.glb 作基底。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { prune, compressTexture, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SRC = 'D:/下载';
const OUT = path.join(ROOT, 'public/models/props/pvp_minion_caster.glb');
const CLIPS = [
  ['walk', 'yuanchenbingwalk.glb'],
  ['attack', 'yuanchenbingattack.glb'],
  ['attack2', 'yuanchengbinattack.glb'],
  ['attack3', 'yuanchengbinattack2.glb'],
  ['death', 'yuanchengbingdeath.glb'],
];

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const t0 = Date.now();
const load = async (f) => {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) throw new Error('缺少源文件: ' + p);
  return { path: p, doc: await io.read(p) };
};

console.log('[1/4] 读取基底 yuanchengbing.glb…');
const base = await load('yuanchengbing.glb');
const doc = base.doc, root = doc.getRoot();
const countTris = () => root.listMeshes().flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + Math.floor((p.getIndices()?.getCount() || 0) / 3), 0);
console.log(`  ${(fs.statSync(base.path).size / 1048576).toFixed(1)}MB / ${countTris().toLocaleString()} 面`);

const cloneAccessor = (acc) => {
  const arr = acc.getArray();
  return doc.createAccessor().setType(acc.getType()).setArray(new arr.constructor(arr));
};
function copyAnimation(name, anim) {
  const nodesByName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  const out = doc.createAnimation(name);
  let missing = 0;
  for (const ch of anim.listChannels()) {
    let nn = ch.getTargetNode()?.getName() || '';
    let node = nodesByName.get(nn) || nodesByName.get(nn.replace(/\.\d+$/, ''));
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
  return { anim: out, missing };
}

console.log('[2/4] 合并 5 段动作…');
for (const [name, file] of CLIPS) {
  const { doc: src } = await load(file);
  const anim = src.getRoot().listAnimations()[0];
  if (!anim) { console.warn('  跳过（无动画）:', file); continue; }
  for (const old of root.listAnimations().filter((a) => a.getName() === name)) old.dispose();
  const { missing } = copyAnimation(name, anim);
  console.log(`  ${name.padEnd(8)} ${file.padEnd(28)} missing=${missing}`);
}

console.log('[3/4] 压缩贴图…');
const materials = root.listMaterials();
const compress = async (tex, size, quality) => {
  if (!tex) return;
  await compressTexture(tex, { encoder: sharp, targetFormat: 'webp', resize: [size, size], quality });
};
for (const t of new Set(materials.map((m) => m.getBaseColorTexture()).filter(Boolean))) await compress(t, 1024, 90);
for (const t of new Set(materials.map((m) => m.getMetallicRoughnessTexture()).filter(Boolean))) await compress(t, 512, 90);
for (const t of new Set(materials.map((m) => m.getNormalTexture()).filter(Boolean))) await compress(t, 1024, 92);

console.log('[4/4] Meshopt 压缩并写出…');
doc.createExtension(EXTTextureWebP).setRequired(true);
await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
await io.write(OUT, doc);
console.log(`输出：${OUT}`);
console.log(`  ${(fs.statSync(OUT).size / 1048576).toFixed(2)}MB，${countTris().toLocaleString()} 面，${root.listAnimations().length} 段动作`);
console.log(`  动画：${root.listAnimations().map((a) => a.getName()).join(', ')}`);
console.log(`  耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
