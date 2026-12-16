// 赤焰号（rower）精制版模型轻量化：朝向对齐 → 焊接 → 减面 → 贴图分级 → 写入 GLB。
//
//   node scripts/boats/optimize_speedboat_glb.mjs <输入.glb> <输出.glb> [targetTris]
//
// 为什么要这么保守（踩过的坑）：
//   · 之前把 4096 基础色降采样到 2048 + JPEG 重编码，源贴图上少量的 1px 白色高光
//     被放大成成千上万个孤立白点，实机看起来就是"满船粉尘/斑点"。
//     所以这里**基础色贴图原字节保留 4096 JPEG**，不缩放、不重编码。
//   · 三角面片汤 + 自定义法线在减面后会炸出白色小点。这里只做 bitwise 焊接
//     （不会跨 UV 缝合并），减面锁边界、限制误差，保留源法线。
//   · 法线贴图/金属粗糙度可以降一档分辨率（2K / 1K）转 WebP，不会产生粉尘，
//     但能省显存；法线用 q95 减少压缩振铃。
//
// 源模型：长轴 X、船头在 -X。绕 Y 轴 +90° 烘进几何，使船头对齐 +Z，
// 与其它赛艇（去旋转后统一 +Z 朝前）保持同一套加载逻辑。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup, weld, prune, simplify, compressTexture, meshopt, transformPrimitive,
} from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import { Matrix4 } from 'three';
import sharp from 'sharp';

const args = process.argv.slice(2);
if (args.length < 2) {
  console.error('用法: node scripts/boats/optimize_speedboat_glb.mjs <输入.glb> <输出.glb> [targetTris]');
  process.exit(1);
}
const [input, output] = args;
const targetTris = Number(args[2]) || 280000;

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});

const doc = await io.read(input);
const root = doc.getRoot();
const countTris = () => root.listMeshes()
  .flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + Math.floor((p.getIndices()?.getCount() || 0) / 3), 0);
const sizeMB = (file) => (fs.statSync(file).size / 1048576).toFixed(1);

console.log(`源模型：${sizeMB(input)}MB，${countTris().toLocaleString('en-US')} 三角面`);

// 1) 朝向：源模型长轴 X、船头 -X，绕 Y +90° 把 -X 转到 +Z
const pos = root.listMeshes()[0].listPrimitives()[0].getAttribute('POSITION');
const min = pos.getMin([]);
const max = pos.getMax([]);
const dims = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
if (dims[0] > dims[2] * 1.5) {
  const m = new Matrix4().makeRotationY(Math.PI / 2).toArray();
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) transformPrimitive(prim, m);
  }
  console.log('朝向：长轴 X → 绕 Y +90°，船头对齐 +Z');
}

// 2) 焊接（只合并完全相同的顶点，不跨 UV 缝）→ 温和减面
await doc.transform(dedup(), weld(), prune());
const before = countTris();
await doc.transform(simplify({
  simplifier: MeshoptSimplifier,
  ratio: Math.min(1, targetTris / Math.max(1, before)),
  error: 0.001,
  lockBorder: true,
}));
await doc.transform(prune());
const after = countTris();

// 3) 贴图：基础色原样保留（避免降采样粉尘），法线 2K / 金属粗糙度 1K 转 WebP
const materials = root.listMaterials();
const normalTextures = new Set(materials.map((m) => m.getNormalTexture()).filter(Boolean));
const mrTextures = new Set(materials.map((m) => m.getMetallicRoughnessTexture()).filter(Boolean));
for (const t of normalTextures) {
  await compressTexture(t, { encoder: sharp, targetFormat: 'webp', resize: [2048, 2048], quality: 95 });
}
for (const t of mrTextures) {
  await compressTexture(t, { encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 92 });
}

// 4) Meshopt 压缩；法线量化提到 12bit，避免平滑面出现明暗台阶
await doc.transform(prune(), meshopt({
  encoder: MeshoptEncoder,
  level: 'high',
  quantizePosition: 14,
  quantizeNormal: 12,
  quantizeTexcoord: 14,
}));

fs.mkdirSync(path.dirname(output), { recursive: true });
await io.write(output, doc);

const texSizes = root.listTextures().map((t) => t.getSize()?.join('x')).join(' / ');
console.log(`输出：${sizeMB(output)}MB，${after.toLocaleString('en-US')} 三角面（保留 ${(after / before * 100).toFixed(1)}%）`);
console.log(`贴图：${texSizes}（基础色保持源 JPEG，法线 WebP q95，MR WebP q92）`);
