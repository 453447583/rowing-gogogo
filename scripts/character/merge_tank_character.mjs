// 坦克「磐盾」24 段动作 → 单个多 clip 角色 GLB。
//
//   node scripts/character/merge_tank_character.mjs
//
// 复用 merge_shushi_character.mjs 管线：同 100 骨（hash 0d4aa108c3，与现有四角色一致），
// 源网格已是 1 个 skinned primitive，无需 join；贴图 4096 PNG → WebP，Meshopt 压缩。
//
// 动作映射（语义槽 -> 源文件）：
//   sit=tanke sit / idle=tanke silence / walk=tankewalk / run=tankerun
//   run2=tanke walk2 / jump=tankejump / fly=tankE fly / attack1~6=tank attack1~6
//   guard=tank gedang(盾挡) / hit=tank behitted / death=tanke death
//   victory=tanke be choose success / dance 同上 / preview=tankewalk
//   standStill 从 idle 首帧冻结生成。
// 用户明确不加：dodge / hitLight / ult（留给后续 AI 补）。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { prune, compressTexture, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SRC = 'D:/下载';
const OUT = path.join(ROOT, 'public/models/character_tank.glb');

// [语义 clip 名, 源文件名, 是否裁尾部静止]
const CLIPS = [
  ['sit', 'tankesit.glb', false],
  ['idle', 'tanke silence.glb', true],
  ['walk', 'tankewalk.glb', false],
  ['run', 'tankerun.glb', false],
  ['run2', 'tanke walk2.glb', false],
  ['jump', 'tankejump.glb', true],
  ['fly', 'tankE fly.glb', false],
  ['attack', 'tank attack1.glb', true],
  ['attack2', 'tank attack2.glb', true],
  ['attack3', 'tank attack3.glb', true],
  ['attack4', 'tank attack4.glb', true],
  ['attack5', 'tank attack5.glb', true],
  ['attack6', 'tank attack6.glb', true],
  ['attackSword', 'tank attack4.glb', true],
  ['guard', 'tank gedang.glb', false],
  ['hit', 'tank behitted.glb', true],
  ['death', 'tanke death.glb', true],
  ['victory', 'tanke be choose success.glb', true],
  ['dance', 'tanke be choose success.glb', true],
  ['preview', 'tankewalk.glb', false],
  ['crouch', 'tank xiadun.glb', false],
];

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});

const t0 = Date.now();
const load = async (file) => {
  const p = path.join(SRC, file);
  if (!fs.existsSync(p)) throw new Error('缺少源文件: ' + p);
  return { path: p, doc: await io.read(p) };
};

const countTris = () => root.listMeshes()
  .flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + Math.floor((p.getIndices()?.getCount() || 0) / 3), 0);

console.log('[1/5] 读取基础文件（tankewalk）…');
const base = await load('tankewalk.glb');
const doc = base.doc;
const root = doc.getRoot();
console.log(`  源文件 ${(fs.statSync(base.path).size / 1048576).toFixed(1)}MB，${countTris().toLocaleString()} 面`);
base.doc.getRoot().listAnimations()[0]?.setName('walk');

const cloneAccessor = (acc) => {
  const arr = acc.getArray();
  return doc.createAccessor().setType(acc.getType()).setArray(new arr.constructor(arr));
};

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

function clipDuration(anim) {
  let dur = 0;
  for (const s of anim.listSamplers()) {
    const t = s.getInput().getArray();
    if (t?.length) dur = Math.max(dur, t[t.length - 1]);
  }
  return dur;
}

function lastMotionTime(anim) {
  let last = 0;
  for (const s of anim.listSamplers()) {
    const input = s.getInput(), output = s.getOutput();
    const times = input.getArray(), vals = output.getArray();
    const n = input.getCount(), stride = output.getElementSize();
    if (n < 2 || !times || !vals) continue;
    const lastIdx = (n - 1) * stride;
    for (let k = n - 2; k >= 0; k--) {
      let diff = 0;
      for (let c = 0; c < stride; c++) diff = Math.max(diff, Math.abs(vals[k * stride + c] - vals[lastIdx + c]));
      if (diff > 2e-3) { last = Math.max(last, times[k + 1]); break; }
    }
  }
  return last;
}

function trimTail(anim, keep = 0.25) {
  const dur = clipDuration(anim);
  const newDur = Math.max(0.5, Math.min(dur, lastMotionTime(anim) + keep));
  if (dur - newDur < 0.08) return dur;
  for (const s of anim.listSamplers()) {
    const input = s.getInput(), output = s.getOutput();
    const times = input.getArray(), vals = output.getArray();
    const stride = output.getElementSize();
    let n = 0;
    while (n < times.length && times[n] <= newDur + 1e-4) n++;
    if (n < 2) n = Math.min(2, times.length);
    s.setInput(doc.createAccessor().setType(input.getType()).setArray(times.slice(0, n)))
      .setOutput(doc.createAccessor().setType(output.getType()).setArray(vals.slice(0, n * stride)));
  }
  return newDur;
}

console.log('[2/5] 合并其余动作…');
const seen = new Set(['walk']);
for (const [name, file, doTrim] of CLIPS) {
  if (seen.has(name)) continue;
  seen.add(name);
  const { doc: src, path: srcPath } = await load(file);
  const anim = src.getRoot().listAnimations()[0];
  if (!anim) { console.warn('  跳过（无动画）:', file); continue; }
  for (const old of root.listAnimations().filter((a) => a.getName() === name)) old.dispose();
  const { anim: copied, missing } = copyAnimation(doc, anim, name);
  const d0 = clipDuration(copied);
  const d1 = doTrim ? trimTail(copied) : d0;
  console.log(`  ${name.padEnd(12)} ${file.padEnd(30)} ${d0.toFixed(2)}s${doTrim ? ` -> ${d1.toFixed(2)}s` : ''} missing=${missing}`);
}

console.log('[3/5] 生成 standStill（idle 首帧冻结）…');
{
  const idle = root.listAnimations().find((a) => a.getName() === 'idle');
  if (idle) {
    const stat = doc.createAnimation('standStill');
    for (const ch of idle.listChannels()) {
      const s = ch.getSampler();
      const out = s.getOutput();
      const arr = out.getArray(), stride = out.getElementSize();
      const first = arr.slice(0, stride);
      const two = new Float32Array(stride * 2);
      two.set(first, 0); two.set(first, stride);
      stat.addSampler(doc.createAnimationSampler()
        .setInput(doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 1 / 30])))
        .setOutput(doc.createAccessor().setType(out.getType()).setArray(two))
        .setInterpolation('LINEAR'));
      stat.addChannel(doc.createAnimationChannel()
        .setTargetNode(ch.getTargetNode()).setTargetPath(ch.getTargetPath())
        .setSampler(stat.listSamplers()[stat.listSamplers().length - 1]));
    }
    console.log('  standStill channels =', stat.listChannels().length);
  }
}

console.log('[4/5] 压缩贴图…');
const materials = root.listMaterials();
const compress = async (tex, size, quality) => {
  if (!tex) return;
  await compressTexture(tex, { encoder: sharp, targetFormat: 'webp', resize: [size, size], quality });
};
for (const t of new Set(materials.map((m) => m.getBaseColorTexture()).filter(Boolean))) await compress(t, 2048, 92);
for (const t of new Set(materials.map((m) => m.getMetallicRoughnessTexture()).filter(Boolean))) await compress(t, 1024, 92);
for (const t of new Set(materials.map((m) => m.getNormalTexture()).filter(Boolean))) await compress(t, 2048, 95);

console.log('[5/5] Meshopt 压缩并写出…');
doc.createExtension(EXTTextureWebP).setRequired(true);
await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
await io.write(OUT, doc);
console.log(`输出：${OUT}`);
console.log(`  ${(fs.statSync(OUT).size / 1048576).toFixed(2)}MB，${countTris().toLocaleString()} 面，${root.listAnimations().length} 段动作`);
console.log(`  动画：${root.listAnimations().map((a) => a.getName()).join(', ')}`);
console.log(`  耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
