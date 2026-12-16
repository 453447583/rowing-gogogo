// 把「五职业协同终结」动作并入各角色主 GLB，游戏里直接由现有 CharacterRig 播放。
//
//   node scripts/character/merge_team_finish_game.mjs
//
// 和 assets_src/team-finish/*.glb 的分工：
// - assets_src 里是「只含一段动作的完整模型副本」，作交付留档 / 单独预览用；
// - 游戏运行时用的是「一份模型 + 全部动作」，所以这里把同一段动作追加进
//   public/models/character_*.glb，原有 20+ 段动作全部保留，只加不减。
// 原文件先备份到 D:/3dgame-tmp/team_finish/backup/，出问题可直接回滚。
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { prune, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MODELS = path.join(ROOT, 'public/models');
const ANIM_DIR = path.join(ROOT, 'assets_src/team-finish');
const BACKUP = 'D:/3dgame-tmp/team_finish/backup';

// [目标角色 GLB, 协同终结 GLB（内含同名动作）]
const PAIRS = [
  ['character_girl01.glb', 'teamFinishGirl'],
  ['character_boy01.glb', 'teamFinishBoy'],
  ['character_yaoshi.glb', 'teamFinishYaoShi'],
  ['character_shushi.glb', 'teamFinishShushi'],
  ['character_tank.glb', 'teamFinishTank'],
];

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});

fs.mkdirSync(BACKUP, { recursive: true });

const duration = (anim) => {
  let dur = 0;
  for (const s of anim.listSamplers()) {
    const t = s.getInput().getArray();
    if (t?.length) dur = Math.max(dur, t[t.length - 1] || 0);
  }
  return dur;
};

for (const [file, animName] of PAIRS) {
  const target = path.join(MODELS, file);
  const backup = path.join(BACKUP, file);
  if (!fs.existsSync(backup)) fs.copyFileSync(target, backup);

  const doc = await io.read(target);
  const root = doc.getRoot();
  const before = root.listAnimations().map((a) => a.getName());

  const src = await io.read(path.join(ANIM_DIR, animName + '.glb'));
  const anim = src.getRoot().listAnimations()[0];
  if (!anim) throw new Error('协同终结文件里没有动作: ' + animName);

  // 覆盖式写入：重复执行脚本时替换同名动作，不会堆出两份。
  for (const old of root.listAnimations().filter((a) => a.getName() === animName)) old.dispose();

  const nodesByName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  // 2026-12-15 修复：旧版只复制数组、不复制 normalized 标志，导致旋转轨道
  // （SHORT 归一化）在目标文件里被当成非归一化整数，角色播放协同终结时整个人躺倒。
  // 这里把 normalized 一起带过去，并保留 componentType 语义。
  const cloneAccessor = (acc) => {
    const arr = acc.getArray();
    const copy = doc.createAccessor()
      .setType(acc.getType())
      .setArray(arr.slice());
    if (acc.getNormalized()) copy.setNormalized(true);
    return copy;
  };
  const out = doc.createAnimation(animName);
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

  doc.createExtension(EXTTextureWebP).setRequired(true);
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  await io.write(target, doc);

  const after = root.listAnimations().map((a) => a.getName());
  console.log(
    `${file.padEnd(24)} 动作 ${before.length} -> ${after.length} ` +
    `新增 ${animName} 通道 ${out.listChannels().length} 缺节点 ${missing.length} ` +
    `时长 ${duration(out).toFixed(3)}s 大小 ${(fs.statSync(target).size / 1048576).toFixed(2)}MB`,
  );
  if (missing.length) console.log('   缺失节点样例:', missing.slice(0, 6).join(', '));
}

console.log('备份目录:', BACKUP);
