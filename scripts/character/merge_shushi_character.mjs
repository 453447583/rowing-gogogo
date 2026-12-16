// 术士 16 段动作 → 合并成一个多 clip 角色 GLB（保留原骨骼/贴图，重压 4096 PNG）。
//
//   node scripts/character/merge_shushi_character.mjs
//
// 输入：微信接收目录 F/0..F/16 的 shushi_*.glb（每个文件带同一套 100 骨网格 + 1 段动作）
// 输出：public/models/character_shushi.glb
//
// 关键点：
// - 16 个文件的 100 根骨骼名、绑定矩阵、节点 rest 变换完全一致（已校验哈希），可按名合并。
// - 源网格被拆成 7919 个 primitive（同一 POSITION accessor + 不同 indices），
//   必须先 join 成 2 个材质 primitive，否则运行时 draw call 爆炸。
// - 6 张 4096×4096 PNG 共约 66MB，压成 WebP（底色/法线 2048、金属粗糙 1024）。
// - attack3 等长动作尾部有静止收势，按「最后一次明显变化 + 0.25s」裁掉，保留真动作。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { prune, compressTexture, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = 'D:/3Dgame - 副本';
const SRC = 'D:/xwechat_files/wxid_qw5fabo46vqf21_f680/msg/attach/15185118517a2baffeced2a242e074fe/2026-12/Rec/20334081dd038db1/F';
const OUT = path.join(ROOT, 'public/models/character_shushi.glb');

// 文件夹 -> [目标 clip 名, 是否裁掉尾部静止]
const CLIPS = {
  0: ['attack1', true],
  1: ['attack2', true],
  2: ['attack3', true],
  3: ['attack4', true],
  4: ['attack5', true],
  5: ['attack6', true],
  6: ['hit', true],
  7: ['hit2', true],
  8: ['victory', false],
  9: ['death', true],
  10: ['fly', false],
  11: ['idle', false],
  12: ['jump', true],
  13: ['walk', false],
  14: ['run', false],
  15: ['run2', false],
  16: ['sit', false],
};

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});

const t0 = Date.now();
const loadFile = async (folder) => {
  const dir = path.join(SRC, String(folder));
  const file = fs.readdirSync(dir).find((f) => f.endsWith('.glb'));
  if (!file) throw new Error('missing glb in ' + dir);
  return { path: path.join(dir, file), doc: await io.read(path.join(dir, file)) };
};

console.log('[1/6] 读取基础文件（attack1）…');
const base = await loadFile(0);
const doc = base.doc;
const root = doc.getRoot();
const countTris = () => root.listMeshes()
  .flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + Math.floor((p.getIndices()?.getCount() || 0) / 3), 0);
const countPrims = () => root.listMeshes().flatMap((m) => m.listPrimitives()).length;
console.log(`  源文件 ${(fs.statSync(base.path).size / 1048576).toFixed(1)}MB，` +
  `${countPrims()} primitives，${countTris().toLocaleString('en-US')} 三角面`);

// 基础文件自带的动作改名
base.doc.getRoot().listAnimations()[0].setName(CLIPS[0][0]);

const cloneAccessor = (acc) => {
  const arr = acc.getArray();
  return doc.createAccessor().setType(acc.getType()).setArray(new arr.constructor(arr));
};

/** 把一个源动画按骨骼名搬进目标 doc。 */
function copyAnimation(targetDoc, anim, name) {
  const nodesByName = new Map(targetDoc.getRoot().listNodes().map((n) => [n.getName(), n]));
  const out = targetDoc.createAnimation(name);
  let missing = 0;
  for (const ch of anim.listChannels()) {
    let nodeName = ch.getTargetNode()?.getName() || '';
    let node = nodesByName.get(nodeName);
    if (!node && nodeName) node = nodesByName.get(nodeName.replace(/\.\d+$/, ''));
    if (!node) { missing++; continue; }
    const s = ch.getSampler();
    const sampler = targetDoc.createAnimationSampler()
      .setInput(cloneAccessor(s.getInput()))
      .setOutput(cloneAccessor(s.getOutput()))
      .setInterpolation(s.getInterpolation());
    out.addSampler(sampler);
    out.addChannel(targetDoc.createAnimationChannel()
      .setTargetNode(node).setTargetPath(ch.getTargetPath()).setSampler(sampler));
  }
  return { anim: out, missing };
}

/** 求「最后一次明显变化」的时间：用于裁掉动作尾部静止收势。 */
function lastMotionTime(anim) {
  let last = 0;
  for (const s of anim.listSamplers()) {
    const input = s.getInput();
    const output = s.getOutput();
    const times = input.getArray();
    const vals = output.getArray();
    const n = input.getCount();
    const stride = output.getElementSize();
    if (n < 2 || !times || !vals) continue;
    const lastIdx = (n - 1) * stride;
    for (let k = n - 2; k >= 0; k--) {
      let diff = 0;
      for (let c = 0; c < stride; c++) {
        diff = Math.max(diff, Math.abs(vals[k * stride + c] - vals[lastIdx + c]));
      }
      if (diff > 2e-3) {
        last = Math.max(last, times[k + 1]);
        break;
      }
    }
  }
  return last;
}

function clipDuration(anim) {
  let dur = 0;
  for (const s of anim.listSamplers()) {
    const t = s.getInput().getArray();
    if (t?.length) dur = Math.max(dur, t[t.length - 1]);
  }
  return dur;
}

/** 裁掉尾部静止段；返回裁后时长。 */
function trimTail(anim, keep = 0.25) {
  const dur = clipDuration(anim);
  const last = lastMotionTime(anim);
  const newDur = Math.max(0.5, Math.min(dur, last + keep));
  if (dur - newDur < 0.08) return dur;
  for (const s of anim.listSamplers()) {
    const input = s.getInput();
    const output = s.getOutput();
    const times = input.getArray();
    const vals = output.getArray();
    const stride = output.getElementSize();
    let n = 0;
    while (n < times.length && times[n] <= newDur + 1e-4) n++;
    if (n < 2) n = Math.min(2, times.length);
    const t2 = doc.createAccessor()
      .setType(input.getType())
      .setArray(times.slice(0, n));
    const v2 = doc.createAccessor()
      .setType(output.getType())
      .setArray(vals.slice(0, n * stride));
    s.setInput(t2).setOutput(v2);
  }
  return newDur;
}

console.log('[2/6] 合并其余 16 段动作…');
for (const [folder, [name, doTrim]] of Object.entries(CLIPS)) {
  if (Number(folder) === 0) {
    if (doTrim) {
      const before = clipDuration(root.listAnimations()[0]);
      const after = trimTail(root.listAnimations()[0]);
      console.log(`  attack1 ${before.toFixed(2)}s -> ${after.toFixed(2)}s`);
    }
    continue;
  }
  const { doc: src, path: srcPath } = await loadFile(Number(folder));
  const anim = src.getRoot().listAnimations()[0];
  if (!anim) { console.warn('  跳过（无动画）:', srcPath); continue; }
  for (const old of root.listAnimations().filter((a) => a.getName() === name)) old.dispose();
  const { anim: copied, missing } = copyAnimation(doc, anim, name);
  const d0 = clipDuration(copied);
  const d1 = doTrim ? trimTail(copied) : d0;
  console.log(`  ${name.padEnd(8)} ${path.basename(path.dirname(srcPath))}  ` +
    `${d0.toFixed(2)}s${doTrim ? ` -> ${d1.toFixed(2)}s` : ''}  channels=${copied.listChannels().length} missing=${missing}`);
}

// standStill：从 idle 第 0 帧生成「零位移静止姿态」，避免下车原地踏步。
console.log('[3/6] 生成 standStill（idle 首帧冻结）…');
{
  const idle = root.listAnimations().find((a) => a.getName() === 'idle');
  if (idle) {
    const stat = doc.createAnimation('standStill');
    for (const ch of idle.listChannels()) {
      const s = ch.getSampler();
      const out = s.getOutput();
      const arr = out.getArray();
      const stride = out.getElementSize();
      const first = arr.slice(0, stride);
      const two = new Float32Array(stride * 2);
      two.set(first, 0);
      two.set(first, stride);
      const input = doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 1 / 30]));
      const output = doc.createAccessor().setType(out.getType()).setArray(two);
      const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
      stat.addSampler(sampler);
      stat.addChannel(doc.createAnimationChannel()
        .setTargetNode(ch.getTargetNode()).setTargetPath(ch.getTargetPath()).setSampler(sampler));
    }
    console.log('  standStill channels =', stat.listChannels().length);
  }
}

console.log('[4/6] 合并 primitive / 焊接顶点…');
/**
 * gltf-transform 的 join() 会跳过带 skin 的节点（源码：if (node.getSkin()) continue），
 * 所以 7919 个 primitive 必须自己按材质合并。
 *
 * 源文件里所有 primitive 共用同一组顶点访问器（POSITION/JOINTS/WEIGHTS/TEXCOORD
 * 各只有 1 个 accessor，284,122 顶点），只是各自的 indices 不同。
 * 因此这里只拼接索引、直接复用共享顶点访问器，不逐顶点重写（否则会 OOM）。
 */
function mergeSkinnedPrimitives(document) {
  const r = document.getRoot();
  const mesh = r.listMeshes()[0];
  if (!mesh) return;
  const materials = r.listMaterials();
  const prims = mesh.listPrimitives();
  if (!prims.length) return;
  // 克隆共享顶点访问器：removePrimitive() 会释放旧 primitive 的引用，
  // 直接复用同一个 Accessor 会被 prune 当成「只被旧 primitive 使用」删掉，
  // 最后 meshopt 报 Missing POSITION。这里每个属性只克隆一次，内存可控。
  // glTF 顶点属性语义固定为这四项；listAttributes() 返回的是 Accessor 对象而非名字，
  // 所以用 getAttribute(semantic) 逐个取。
  const attrNames = ['POSITION', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']
    .filter((name) => prims[0].getAttribute(name));
  const attrs = attrNames.map((name) => {
    const acc = prims[0].getAttribute(name);
    const arr = acc.getArray();
    const copy = document.createAccessor()
      .setType(acc.getType())
      .setNormalized(acc.getNormalized())
      .setArray(new arr.constructor(arr));
    return [name, copy];
  });
  const groups = new Map();
  let totalVerts = 0;
  for (const prim of prims) {
    const mat = prim.getMaterial();
    const key = mat ? materials.indexOf(mat) : -1;
    let g = groups.get(key);
    if (!g) {
      g = { mat, idxs: [] };
      groups.set(key, g);
    }
    const iAcc = prim.getIndices();
    if (iAcc) g.idxs.push(iAcc.getArray());
    else {
      const count = prim.getAttribute('POSITION').getCount();
      const seq = new Uint32Array(count);
      for (let i = 0; i < count; i++) seq[i] = i;
      g.idxs.push(seq);
    }
    totalVerts = Math.max(totalVerts, prim.getAttribute('POSITION').getCount());
  }
  const merged = [];
  for (const g of groups.values()) {
    const total = g.idxs.reduce((n, a) => n + a.length, 0);
    if (!total) continue;
    const indices = new Uint32Array(total);
    let offset = 0;
    for (const a of g.idxs) { indices.set(a, offset); offset += a.length; }
    const prim = document.createPrimitive();
    for (const [name, acc] of attrs) prim.setAttribute(name, acc);
    prim.setIndices(document.createAccessor().setType('SCALAR').setArray(indices));
    if (g.mat) prim.setMaterial(g.mat);
    merged.push(prim);
  }
  for (const p of prims) mesh.removePrimitive(p);
  for (const p of merged) mesh.addPrimitive(p);
  console.log(`  merge: 共享 ${totalVerts.toLocaleString('en-US')} 顶点 -> ${merged.length} primitives`);
}
mergeSkinnedPrimitives(doc);
await doc.transform(prune());
console.log(`  -> ${countPrims()} primitives，${countTris().toLocaleString('en-US')} 三角面`);

console.log('[5/6] 压缩贴图（4096 PNG → WebP）…');
const materials = root.listMaterials();
const baseTextures = new Set(materials.map((m) => m.getBaseColorTexture()).filter(Boolean));
const mrTextures = new Set(materials.map((m) => m.getMetallicRoughnessTexture()).filter(Boolean));
const normalTextures = new Set(materials.map((m) => m.getNormalTexture()).filter(Boolean));
const compress = async (texture, size, quality) => {
  if (!texture) return;
  await compressTexture(texture, { encoder: sharp, targetFormat: 'webp', resize: [size, size], quality });
};
for (const t of baseTextures) await compress(t, 2048, 92);
for (const t of mrTextures) await compress(t, 1024, 92);
for (const t of normalTextures) await compress(t, 2048, 95);

console.log('[6/6] Meshopt 压缩并写出…');
// WebP 必须声明 EXT_texture_webp（glTF 规范要求；现有角色 GLB 同样带这个扩展）。
doc.createExtension(EXTTextureWebP).setRequired(true);
await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
await io.write(OUT, doc);
const size = fs.statSync(OUT).size;
console.log(`输出：${OUT}`);
console.log(`  ${(size / 1048576).toFixed(2)}MB，${countPrims()} primitives，` +
  `${countTris().toLocaleString('en-US')} 三角面，${root.listAnimations().length} 段动作`);
console.log(`  动画：${root.listAnimations().map((a) => a.getName()).join(', ')}`);
console.log(`  耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
