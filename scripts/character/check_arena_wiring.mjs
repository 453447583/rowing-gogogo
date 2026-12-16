// 竞技场动作接线自检（纯静态 + 读 GLB，不开浏览器）：
// 1. arenaAbilities.js 里每个技能引用的 clip 语义槽，能否在 characters.js 里解析到真实动画名；
// 2. 该动画名是否真的存在于对应角色的 GLB 里；
// 3. 顺带打印该 clip 的时长，方便和技能前摇/后摇对表。
//
//   node scripts/character/check_arena_wiring.mjs
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { ARENA_ABILITY_SETS } from '../../src/data/arenaAbilities.js';
import { CHARACTERS } from '../../src/data/characters.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

const dur = (anim) => {
  let d = 0;
  for (const s of anim.listSamplers()) {
    const t = s.getInput()?.getArray();
    if (t?.length) d = Math.max(d, t[t.length - 1]);
  }
  return d;
};

let problems = 0;
for (const [charId, set] of Object.entries(ARENA_ABILITY_SETS)) {
  const def = CHARACTERS[charId];
  if (!def) { console.log(`✗ ${charId} 在 characters.js 里没有定义`); problems++; continue; }
  const doc = await io.read(path.join(ROOT, 'public' + def.url));
  const anims = new Map(doc.getRoot().listAnimations().map((a) => [a.getName(), dur(a)]));
  const want = [];
  for (const sk of set.skills || []) {
    const c = sk.clip || {};
    for (const k of ['windup', 'release', 'recover']) if (c[k]) want.push([sk.name, k, c[k], c.speed]);
    for (const st of sk.combo?.stages || []) if (st.clip) want.push([`${sk.name} 第${st.mul}段`, 'stage', st.clip, st.speed]);
  }
  if (set.ult?.clip) want.push([`大招 ${set.ult.name}`, 'ult', set.ult.clip, set.ult.clipSpeed]);

  console.log(`\n== ${def.name} (${charId})`);
  for (const [owner, slot, key, speed] of want) {
    const real = def.clips?.[key] || key;
    const d = anims.get(real);
    const ok = d !== undefined;
    if (!ok) problems++;
    console.log(
      `  ${ok ? '✓' : '✗'} ${owner.padEnd(14)} ${slot.padEnd(7)} ${key.padEnd(20)}→ ${real.padEnd(20)} ` +
      `${ok ? d.toFixed(2) + 's' : '缺失'}${speed ? ` ×${speed}` : ''}`,
    );
  }
}
console.log(problems ? `\n有 ${problems} 处接线问题` : '\n接线全部通过');
