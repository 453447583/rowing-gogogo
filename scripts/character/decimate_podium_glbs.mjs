// 领奖台胜利姿势 GLB 轻量化：激进减面 + 贴图分级，保留骨骼与动画。
// 用法：node scripts/character/decimate_podium_glbs.mjs [目标面数]
//
// 为什么这么激进（2026-12-08 用户反馈「进领奖台卡、台上没人」）：
//   · 领奖台只有 10 秒窗口，角色在镜头里很小，8~12 万面 + 6 张 1024 贴图
//     三个角色同时加载要 36MB，解码/克隆/上传贴图直接把帧率打穿；
//   · 更致命的是 rig.load() 异步：加载没在 10 秒内完成，podiumRigs 已被清空，
//     回调里 `!this.podiumRigs.includes(rig)` 直接 return，台上就空了。
//   所以目标是单模型 ≤3MB，加载 1 秒内完成。
//
// 输出：public/models/podium_<角色>.glb（Meshopt 几何 + 512 贴图 + 1 段动画）。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compressTexture, dedup, joinPrimitives, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SRC = 'D:/xwechat_files/wxid_qw5fabo46vqf21_f680/msg/file/2026-12';
const OUT = path.join(ROOT, 'public/models');
const TARGET_TRIS = Number(process.argv[2]) || 25000;
const JOBS = [
  ['gongjianshou_successpose.glb', 'podium_boy01.glb'],
  ['nvjinzhan_successpose.glb', 'podium_girl01.glb'],
  ['yaoshi_successpose.glb', 'podium_yaoshi01.glb'],
  ['shushi_bochoosesuccess.glb', 'podium_shushi01.glb'],
];

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const triCount = (root) => root.listMeshes()
  .flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + Math.floor((p.getIndices()?.getCount() || 0) / 3), 0);
const mb = (file) => (fs.statSync(file).size / 1048576).toFixed(2);

for (const [srcName, outName] of JOBS) {
  const input = path.join(SRC, srcName);
  const output = path.join(OUT, outName);
  if (!fs.existsSync(input)) throw new Error(`缺少源文件: ${input}`);
  const doc = await io.read(input);
  const root = doc.getRoot();
  const before = triCount(root);
  console.log(`${srcName}: 源 ${mb(input)}MB / ${before.toLocaleString()} 面`);

  // 关键：源模型把角色拆成 4222~6320 个 primitive（每材质 2 组），JSON chunk
  // 高达 5~7MB，浏览器解析 + 几千 draw call 才是真卡源。先按材质合并到 2 个。
  for (const mesh of root.listMeshes()) {
    const groups = new Map();
    for (const prim of mesh.listPrimitives()) {
      const attrs = prim.listSemantics().sort().map((sem) => {
        const a = prim.getAttribute(sem);
        return `${sem}:${a.getElementSize()}:${a.getComponentType()}`;
      }).join('+');
      const key = `${root.listMaterials().indexOf(prim.getMaterial())}|${prim.getMode()}|${!!prim.getIndices()}|${attrs}|${prim.listTargets().length}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(prim);
    }
    for (const prims of groups.values()) {
      if (prims.length < 2) continue;
      const merged = joinPrimitives(prims);
      for (const p of prims) p.dispose();
      mesh.addPrimitive(merged);
    }
  }
  console.log(`  合并 primitive: ${root.listMeshes().reduce((n, m) => n + m.listPrimitives().length, 0)} 个`);

  await doc.transform(dedup(), weld(), prune());
  // simplify 单次有下限，分多轮逼近目标；error 放宽到 0.15（远景角色可接受）。
  for (let pass = 0; pass < 4; pass++) {
    const cur = triCount(root);
    if (cur <= TARGET_TRIS) break;
    await doc.transform(simplify({
      simplifier: MeshoptSimplifier,
      ratio: Math.max(0.08, TARGET_TRIS / cur),
      error: 0.15,
      lockBorder: false,
    }));
    await doc.transform(prune());
  }
  const afterSim = triCount(root);

  // 动画裁剪 + 降采样：源动画 12 秒 / 303 通道 / 10.9 万关键帧，是文件体积的真正大头。
  // 领奖台只站 10 秒且角色很小，留 5 秒 + 每 2 帧取 1 帧足够，关键帧降到 ~2 万。
  const CLIP_SECONDS = 5;
  const STEP = 2;
  for (const anim of root.listAnimations()) {
    for (const channel of anim.listChannels()) {
      const sampler = channel.getSampler();
      const inAcc = sampler.getInput();
      const outAcc = sampler.getOutput();
      const times = inAcc.getArray();
      const values = outAcc.getArray();
      if (!times || !values) continue;
      const comps = Math.max(1, Math.round(values.length / times.length));
      const keep = [];
      for (let i = 0; i < times.length; i++) {
        if (times[i] > CLIP_SECONDS) break;
        if (i % STEP === 0) keep.push(i);
      }
      if (keep.length < 2 || keep.length === times.length) continue;
      const newTimes = new Float32Array(keep.length);
      const newValues = new Float32Array(keep.length * comps);
      keep.forEach((src, dst) => {
        newTimes[dst] = times[src];
        for (let c = 0; c < comps; c++) newValues[dst * comps + c] = values[src * comps + c];
      });
      sampler
        .setInput(doc.createAccessor().setType(inAcc.getType()).setArray(newTimes))
        .setOutput(doc.createAccessor().setType(outAcc.getType()).setArray(newValues));
    }
  }
  await doc.transform(prune());

  // 贴图统一 512：领奖台上角色只占屏幕一小块，1024 纯属浪费显存和加载时间。
  const roles = new Map();
  for (const mat of root.listMaterials()) {
    const put = (tex, role) => { if (tex && !roles.has(tex)) roles.set(tex, role); };
    put(mat.getBaseColorTexture(), 'base');
    put(mat.getNormalTexture(), 'normal');
    put(mat.getMetallicRoughnessTexture(), 'mr');
    put(mat.getOcclusionTexture(), 'mr');
    put(mat.getEmissiveTexture(), 'mr');
  }
  for (const [tex, role] of roles) {
    await compressTexture(tex, role === 'base'
      ? { encoder: sharp, targetFormat: 'jpeg', resize: [512, 512], quality: 78 }
      : { encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: role === 'normal' ? 85 : 80 });
  }

  await doc.transform(meshopt({
    encoder: MeshoptEncoder,
    level: 'high',
    quantizePosition: 12,
    quantizeNormal: 10,
    quantizeTexcoord: 12,
  }));
  fs.mkdirSync(OUT, { recursive: true });
  await io.write(output, doc);
  const texSizes = root.listTextures().map((t) => t.getSize()?.join('x')).join('/');
  console.log(`→ ${outName}: ${mb(output)}MB / ${afterSim.toLocaleString()} 面 / 贴图 ${texSizes} / 动画 ${root.listAnimations().map((a) => a.getName()).join(',')}`);
}
console.log('完成：四份领奖台模型已写入 public/models/');
