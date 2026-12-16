// 从合并好的 character_tank.glb 提取 victory 段 → podium_tank01.glb（≤3MB / 2.5 万面）。
//
//   node scripts/character/build_tank_podium.mjs
//
// 2026-12-14 修：上一版把动画 accessor 的原始 int16 值直接写进 Float32 新 accessor，
// 四元数没归一化（模长 1.22），THREE 的 slerp 不做归一化 → 每条骨骼被放大 1.5 倍，
// 一路乘到手指就是「人整个塌成一张饼 + 长刺」的乱码。这里改成：
//   ① 读 accessor 时按 normalized / 分量上限还原成真值；
//   ② 旋转通道逐个归一化；
//   ③ 只保留 5 秒、每 2 帧取 1 帧（和旧版一致），输出统一 Float32（normalized=false）。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compressTexture, dedup, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SRC = path.join(ROOT, 'public/models/character_tank.glb');
const OUT = path.join(ROOT, 'public/models/podium_tank01.glb');
const TARGET_TRIS = 25000;
const CLIP_SECONDS = 5;
const STEP = 2;

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});

const COMP_MAX = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535, 5125: 4294967295 };
/** accessor → 真实浮点值（KHR_mesh_quantization / normalized 都要还原）。 */
function realValues(acc) {
  const arr = acc.getArray();
  const max = COMP_MAX[acc.getComponentType()] || 1;
  if (!acc.getNormalized() || acc.getComponentType() === 5126) {
    return arr instanceof Float32Array ? Array.from(arr) : Float32Array.from(arr);
  }
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = arr[i] / max;
  return out;
}

const doc = await io.read(SRC);
const root = doc.getRoot();
const triCount = () => root.listMeshes().flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + Math.floor((p.getIndices()?.getCount() || 0) / 3), 0);
console.log(`源 ${triCount().toLocaleString()} 面 / ${(fs.statSync(SRC).size / 1048576).toFixed(2)}MB`);

// 只留 victory clip，其它动画删掉
for (const a of root.listAnimations()) {
  if (a.getName() !== 'victory') a.dispose();
  else a.setName('dance');
}
console.log('保留动画:', root.listAnimations().map((a) => a.getName()).join(','));

let maxQuatErr = 0;
for (const anim of root.listAnimations()) {
  for (const ch of anim.listChannels()) {
    const s = ch.getSampler();
    const times = realValues(s.getInput());
    const values = realValues(s.getOutput());
    const comps = Math.max(1, Math.round(values.length / times.length));
    const isQuat = ch.getTargetPath() === 'rotation' && comps === 4;
    const keep = [];
    for (let i = 0; i < times.length; i++) {
      if (times[i] > CLIP_SECONDS) break;
      if (i % STEP === 0) keep.push(i);
    }
    if (keep.length < 2) continue;
    const nt = new Float32Array(keep.length);
    const nv = new Float32Array(keep.length * comps);
    keep.forEach((src, dst) => {
      nt[dst] = times[src];
      for (let c = 0; c < comps; c++) nv[dst * comps + c] = values[src * comps + c];
      if (isQuat) {
        const o = dst * 4;
        const len = Math.hypot(nv[o], nv[o + 1], nv[o + 2], nv[o + 3]);
        if (len > 1e-6) {
          for (let c = 0; c < 4; c++) nv[o + c] /= len;
          maxQuatErr = Math.max(maxQuatErr, Math.abs(len - 1));
        }
      }
    });
    s.setInput(doc.createAccessor().setType('SCALAR').setArray(nt).setNormalized(false))
      .setOutput(doc.createAccessor().setType(s.getOutput().getType()).setArray(nv).setNormalized(false));
  }
}
console.log(`动画裁到 ${CLIP_SECONDS}s / 每 ${STEP} 帧取 1，四元数已归一化（最大偏差 ${maxQuatErr.toFixed(3)}）`);

await doc.transform(dedup(), weld(), prune());
for (let pass = 0; pass < 6; pass++) {
  const cur = triCount();
  if (cur <= TARGET_TRIS) break;
  await doc.transform(simplify({
    simplifier: MeshoptSimplifier,
    ratio: Math.max(0.05, TARGET_TRIS / cur),
    error: 0.02,
    lockBorder: false,
  }));
  await doc.transform(prune());
}
console.log(`减面后 ${triCount().toLocaleString()} 面`);

// 贴图压到 512
const roles = new Map();
for (const mat of root.listMaterials()) {
  const put = (tex, role) => { if (tex && !roles.has(tex)) roles.set(tex, role); };
  put(mat.getBaseColorTexture(), 'base');
  put(mat.getNormalTexture(), 'normal');
  put(mat.getMetallicRoughnessTexture(), 'mr');
}
for (const [tex, role] of roles) {
  await compressTexture(tex, role === 'base'
    ? { encoder: sharp, targetFormat: 'jpeg', resize: [512, 512], quality: 78 }
    : { encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82 });
}
await doc.transform(meshopt({
  encoder: MeshoptEncoder, level: 'high',
  quantizePosition: 12, quantizeNormal: 10, quantizeTexcoord: 12,
}));
await io.write(OUT, doc);
console.log(`→ podium_tank01.glb ${(fs.statSync(OUT).size / 1048576).toFixed(2)}MB / ${triCount().toLocaleString()} 面`);
