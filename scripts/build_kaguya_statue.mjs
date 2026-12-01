/**
 * 辉夜镇关神像：把原始高模 GLB 减面 + 贴图压缩后导出到项目资源目录。
 *   源：D:/下载/20261201203435_466f3365.glb（147 万三角面 / 59MB，静态无骨骼）
 *   出：public/models/props/kaguya_statue.glb（约 5 万面，贴图 2K）
 *
 *   node scripts/build_kaguya_statue.mjs
 *
 * 用 gltf-transform + meshoptimizer（项目已装），不走 Blender —— 一条命令完成
 * 减面/贴图缩放/重新打包，且不会引入骨骼（源模型本来也没有）。
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { simplify, dedup, prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const SRC = process.env.KAGUYA_SRC || 'D:/下载/20261201203435_466f3365.glb';
const OUT = path.resolve('public/models/props/kaguya_statue.glb');
const TARGET_FACES = 50000;
const TEX_SIZE = 2048;
const JPEG_QUALITY = 84;

await fs.mkdir(path.dirname(OUT), { recursive: true });

const io = new NodeIO();
console.log('读取源模型:', SRC);
const doc = await io.read(SRC);

const before = inspect(doc);
console.log('减面前:', JSON.stringify(before));

// 1) 减面：meshopt 保留 UV / 法线，比例按目标面数换算
const ratio = Math.min(1, TARGET_FACES / Math.max(1, before.faces));
console.log(`simplify ratio=${ratio.toFixed(5)}（目标 ${TARGET_FACES} 面）`);
await doc.transform(
  dedup(),
  // error 默认 0.0001 太保守，会在远没到 ratio 时就停手；放宽到 0.02 才压得下去
  simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.02 }),
  prune(),
);

// 2) 贴图：保持 JPEG（源贴图是 jpeg，无 alpha），缩到 2K
for (const tex of doc.getRoot().listTextures()) {
  const src = tex.getImage();
  const mime = tex.getMimeType();
  if (!src || !/^image\/(jpeg|png)$/.test(mime)) continue;
  const out = await sharp(src)
    .resize(TEX_SIZE, TEX_SIZE, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: JPEG_QUALITY, chromaSubsampling: '4:4:4' })
    .toBuffer();
  tex.setImage(out, 'image/jpeg');
  console.log(`  贴图 ${tex.getName() || tex.getURI() || '(无名)'}: ${src.byteLength} → ${out.byteLength} 字节`);
}

const after = inspect(doc);
await io.write(OUT, doc);
const bytes = (await fs.stat(OUT)).size;
console.log('减面后:', JSON.stringify(after));
console.log(`导出: ${OUT}  (${(bytes / 1048576).toFixed(2)} MB)`);

function inspect(document) {
  let verts = 0, faces = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      verts += pos ? pos.getCount() : 0;
      faces += idx ? idx.getCount() / 3 : (pos ? pos.getCount() / 3 : 0);
    }
  }
  return { verts, faces: Math.round(faces), textures: document.getRoot().listTextures().length };
}
