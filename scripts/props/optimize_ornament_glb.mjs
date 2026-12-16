// 船头挂件 GLB 压缩：保留 Tripo 源模型的高密度 UV 贴图品质，只做温和减面。
//
//   node scripts/props/optimize_ornament_glb.mjs <输入.glb> <输出.glb> [--ratio 0.08] [--base 2048] [--mr 2048] [--normal 2048]
//
// 和之前 512px 的压缩不同：Tripo 的 UV 是大量小岛拼图，512px 会把相邻岛的颜色糊在一起，
// 底座的金色金属度也会变成深色碎斑；这里底色/金属粗糙度保持 2048，法线保持 2048。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, prune, simplify, compressTexture, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const args = process.argv.slice(2);
if (args.length < 2) {
  console.error('用法: node scripts/props/optimize_ornament_glb.mjs <输入.glb> <输出.glb> [--ratio 0.08] [--base 2048] [--mr 2048] [--normal 2048]');
  process.exit(1);
}
const [input, output] = args;
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const ratio = opt('ratio', 0.08);
const error = opt('error', 0.0002);
const baseSize = opt('base', 2048);
const mrSize = opt('mr', 2048);
const normalSize = opt('normal', 2048);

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
const before = countTris();
console.log(`源模型：${(fs.statSync(input).size / 1048576).toFixed(1)}MB，${before.toLocaleString('en-US')} 三角面`);

// 只合并完全相同的顶点，不碰 UV / 法线；然后温和减面，锁住边界避免裂缝。
await doc.transform(dedup(), weld(), prune());
await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: true }));
await doc.transform(prune());

const materials = root.listMaterials();
const baseTextures = new Set(materials.map((m) => m.getBaseColorTexture()).filter(Boolean));
const mrTextures = new Set(materials.map((m) => m.getMetallicRoughnessTexture()).filter(Boolean));
const normalTextures = new Set(materials.map((m) => m.getNormalTexture()).filter(Boolean));

const compress = async (texture, size, quality) => {
  if (!texture) return;
  await compressTexture(texture, {
    encoder: sharp,
    targetFormat: 'webp',
    resize: [size, size],
    quality,
  });
};

for (const t of baseTextures) await compress(t, baseSize, 92);
for (const t of mrTextures) await compress(t, mrSize, 92);
for (const t of normalTextures) await compress(t, normalSize, 95);

await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
fs.mkdirSync(path.dirname(output), { recursive: true });
await io.write(output, doc);

const after = countTris();
const size = fs.statSync(output).size;
console.log(`输出：${(size / 1048576).toFixed(2)}MB，${after.toLocaleString('en-US')} 三角面（保留 ${(after / before * 100).toFixed(1)}%）`);
console.log(`贴图：底色 ${baseSize} / 金属粗糙度 ${mrSize} / 法线 ${normalSize}，WebP q92-95`);
