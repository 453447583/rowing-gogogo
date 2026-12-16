// 去掉赤焰号基础色贴图里被降采样放大的孤立白点（"粉尘"）。
//   node scripts/boats/clean_speedboat_speckles.mjs [glb路径]
//
// 源 4096 贴图上本就有少量 1px 白色高光，缩到 2048 + JPEG 重编码后
// 变成成千上万个孤立白点（实测 1848 个，另外两艘只有 200 左右），
// 在展示台/追尾视角就被读成满船粉尘。这里只做 3x3 中值修补，
// 不动几何、UV、其它贴图、材质和游戏配置。
import fs from 'node:fs';
import sharp from 'sharp';

const path = process.argv[2] || 'D:/3Dgame - 副本/public/models/boat_speedboat.glb';
const buf = fs.readFileSync(path);
if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a GLB');

let off = 12;
const chunks = [];
while (off + 8 <= buf.length) {
  const size = buf.readUInt32LE(off);
  const type = buf.readUInt32LE(off + 4);
  chunks.push({ type, data: buf.subarray(off + 8, off + 8 + size) });
  off += 8 + size;
}
const jsonChunk = chunks.find((c) => c.type === 0x4E4F534A);
const binChunk = chunks.find((c) => c.type === 0x004E4942);
if (!jsonChunk || !binChunk) throw new Error('missing JSON/BIN chunk');
const doc = JSON.parse(jsonChunk.data.toString('utf8').trim());
const baseTex = doc.materials[0].pbrMetallicRoughness.baseColorTexture.index;
const imageIdx = doc.textures[baseTex].source;
const viewIdx = doc.images[imageIdx].bufferView;
const view = doc.bufferViews[viewIdx];
const start = view.byteOffset || 0;
const len = view.byteLength;
const bin = Buffer.from(binChunk.data);
const jpeg = bin.subarray(start, start + len);

// 先 5x5 中值：源 4096 上的 1px 白色高光降采样后会放大成成片孤立白点，
// 单纯修补孤立点会被 JPEG 振铃重新造出来，必须先整体中值压掉振铃源。
const { data: med, info } = await sharp(jpeg).median(7).raw().toBuffer({ resolveWithObject: true });
const { data } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
const W = info.width; const H = info.height; const C = info.channels;
// 判据用「比局部中值亮 30 以上」而不是绝对白，灰玻璃上的亮点也能抓到；
// 大块高光（灯带/镀铬）因为是连通大块，不会被当粉尘清掉。
const bright = new Uint8Array(W * H);
for (let i = 0, p = 0; i < W * H; i++, p += C) {
  const lum = (data[p] + data[p + 1] + data[p + 2]) / 3;
  const base = (med[p] + med[p + 1] + med[p + 2]) / 3;
  if (lum > base + 30 && lum > 110) bright[i] = 1;
}
const seen = new Uint8Array(W * H);
const queue = new Int32Array(4096);
const small = [];
let fixed = 0;
for (let y = 1; y < H - 1; y++) {
  for (let x = 1; x < W - 1; x++) {
    const s = y * W + x;
    if (!bright[s] || seen[s]) continue;
    let head = 0; let tail = 0; queue[tail++] = s; seen[s] = 1;
    const comp = [];
    while (head < tail) {
      const cur = queue[head++]; comp.push(cur);
      const cx = cur % W; const cy = (cur / W) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx; const ny = cy + dy;
          if (nx < 1 || ny < 1 || nx >= W - 1 || ny >= H - 1) continue;
          const n = ny * W + nx;
          if (bright[n] && !seen[n]) { seen[n] = 1; queue[tail++] = n; }
        }
      }
    }
    // 只清掉小亮斑（粉尘）；保留大块高光（灯带 / 镀铬 / 字）
    if (comp.length > 60) continue;
    for (const s2 of comp) {
      const px = s2 % W; const py = (s2 / W) | 0;
      for (let ch = 0; ch < 3; ch++) data[s2 * C + ch] = med[s2 * C + ch];
      fixed++;
    }
  }
}
let cleaned = await sharp(data, { raw: { width: W, height: H, channels: C } })
  .jpeg({ quality: 94, mozjpeg: true }).toBuffer();
if (cleaned.length > len) {
  cleaned = await sharp(data, { raw: { width: W, height: H, channels: C } })
    .jpeg({ quality: 92, mozjpeg: true }).toBuffer();
}
if (cleaned.length > len) throw new Error(`cleaned jpeg ${cleaned.length} > original ${len}`);
cleaned.copy(bin, start);
bin.fill(0, start + cleaned.length, start + len); // JPEG 解码在 EOI 停止，尾部补零不影响

const out = Buffer.alloc(buf.length);
buf.copy(out, 0, 0, 12);
let p = 12;
for (const c of chunks) {
  const payload = c.type === 0x004E4942 ? bin : c.data;
  out.writeUInt32LE(payload.length, p);
  out.writeUInt32LE(c.type, p + 4);
  payload.copy(out, p + 8);
  p += 8 + payload.length;
}
out.writeUInt32LE(out.length, 8);
fs.writeFileSync(path, out);
console.log(JSON.stringify({ path, fixed, originalJpeg: len, cleanedJpeg: cleaned.length, glb: out.length }));
