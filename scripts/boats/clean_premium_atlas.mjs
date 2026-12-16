// ⚠ 已废弃：宏色场平滑会在船壳上造出红黑碎斑（用户 2026-12-05 反馈确认）。
// 精致版正确流程：slim_boats_premium.py 导出源贴图 2048 + 焊点，然后只把
// normalTexture.scale 设为 0，绝不要用本脚本的区域替换/模糊。勿再对新艇调用。
// 清理精致版赛艇源 GLB 自带的"粉尘"贴图区域（赤焰号同款问题，通用版）。
// 基础色贴图顶部/右侧是 tripo 源图的高频噪点，缩到 2048 后会在船身炸成白点；
// 这里用超低分辨率宏色场平滑替换这两个区域，法线贴图同区域压平。
//   node scripts/boats/clean_premium_atlas.mjs <glb> [顶部比例=0.20] [右侧起点比例=0.86]
import fs from 'node:fs';
import sharp from 'sharp';

const path = process.argv[2] || 'D:/3Dgame - 副本/public/models/boat_speedboat.glb';
const TOP_FRAC = Number(process.argv[3] || 0.20);
const RIGHT_FRAC = Number(process.argv[4] || 0.86);
const NORMAL_SCALE = Number(process.argv[5] ?? 0); // 0=完全压平（旧口径）；0.6~1=保留凹凸细节
const BLUR = Number(process.argv[6] || 1.6);       // 全局轻模糊半径，4096 图用 0.6 更锐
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
if (doc.materials[0].normalTexture) doc.materials[0].normalTexture.scale = NORMAL_SCALE;
const bin = Buffer.from(binChunk.data);

function imageBuffer(idx) {
  const view = doc.bufferViews[doc.images[idx].bufferView];
  const start = view.byteOffset || 0;
  let len = view.byteLength;
  const d = bin.subarray(start, start + len);
  // JPEG 真实长度按 EOI 标记算，尾部可能补零
  if (doc.images[idx].mimeType === 'image/jpeg') {
    let e = len - 1;
    while (e > 0 && !(d[e - 1] === 0xFF && d[e] === 0xD9)) e--;
    return d.subarray(0, e + 1);
  }
  return d;
}
function writeImage(idx, data) {
  const view = doc.bufferViews[doc.images[idx].bufferView];
  const start = view.byteOffset || 0;
  if (data.length > view.byteLength) throw new Error(`image ${idx} too big ${data.length}>${view.byteLength}`);
  data.copy(bin, start);
  bin.fill(0, start + data.length, start + view.byteLength);
}

const mat = doc.materials[0];
const baseIdx = doc.textures[mat.pbrMetallicRoughness.baseColorTexture.index].source;
const normalIdx = doc.textures[mat.normalTexture.index].source;

const { data: baseRaw, info } = await sharp(imageBuffer(baseIdx)).raw().toBuffer({ resolveWithObject: true });
const W = info.width; const H = info.height; const C = info.channels;
// 顶部/右侧的源图噪点区域（按比例取，2048 图约顶部 0..410 / 右侧 x>1760）。
const TOP = Math.round(H * TOP_FRAC);
const RIGHT = Math.round(W * RIGHT_FRAC);
const FEATHER = 16;
// 用 64x64 宏色场替代噪点：保留大块红/黑分布，去掉全部白点。
// 注意 sharp 流水线里两次 resize 只有最后一次生效，必须分成两个 pipeline。
const small = await sharp(imageBuffer(baseIdx)).resize(64, 64, { fit: 'fill' }).raw().toBuffer();
const { data: macro } = await sharp(small, { raw: { width: 64, height: 64, channels: 3 } })
  .resize(W, H, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const inTop = y < TOP + FEATHER && (y < TOP - FEATHER ? 1 : (TOP + FEATHER - y) / (2 * FEATHER));
    const inRight = x > RIGHT - FEATHER && (x > RIGHT + FEATHER ? 1 : (x - RIGHT + FEATHER) / (2 * FEATHER));
    const a = Math.max(0, Math.min(1, Math.max(inTop, inRight)));
    if (a <= 0) continue;
    const i = (y * W + x) * C;
    for (let c = 0; c < 3; c++) baseRaw[i + c] = Math.round(baseRaw[i + c] * (1 - a) + macro[i + c] * a);
  }
}
const { data: baseSoft } = await sharp(baseRaw, { raw: { width: W, height: H, channels: C } }).blur(BLUR).raw().toBuffer({ resolveWithObject: true });
let baseJpeg = await sharp(baseSoft, { raw: { width: W, height: H, channels: C } })
  .jpeg({ quality: 92, mozjpeg: true }).toBuffer();
if (baseJpeg.length > doc.bufferViews[doc.images[baseIdx].bufferView].byteLength) {
  baseJpeg = await sharp(baseSoft, { raw: { width: W, height: H, channels: C } })
    .jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}
writeImage(baseIdx, baseJpeg);

// 法线贴图同区域压平，避免点光下剩余星星点点的高光。
const { data: nRaw, info: nInfo } = await sharp(imageBuffer(normalIdx)).raw().toBuffer({ resolveWithObject: true });
const NW = nInfo.width; const NH = nInfo.height; const NC = nInfo.channels;
for (let y = 0; y < NH; y++) {
  for (let x = 0; x < NW; x++) {
    const inTop = y < NH * 0.156 + FEATHER && (y < NH * 0.156 - FEATHER ? 1 : (NH * 0.156 + FEATHER - y) / (2 * FEATHER));
    const inRight = x > NW * 0.86 - FEATHER && (x > NW * 0.86 + FEATHER ? 1 : (x - NW * 0.86 + FEATHER) / (2 * FEATHER));
    const a = Math.max(0, Math.min(1, Math.max(inTop, inRight)));
    if (a <= 0) continue;
    const i = (y * NW + x) * NC;
    for (let c = 0; c < 3; c++) nRaw[i + c] = Math.round(nRaw[i + c] * (1 - a) + [128, 128, 255][c] * a);
  }
}
let normalJpeg = await sharp(nRaw, { raw: { width: NW, height: NH, channels: NC } })
  .jpeg({ quality: 92, mozjpeg: true }).toBuffer();
if (normalJpeg.length > doc.bufferViews[doc.images[normalIdx].bufferView].byteLength) {
  normalJpeg = await sharp(nRaw, { raw: { width: NW, height: NH, channels: NC } })
    .jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}
writeImage(normalIdx, normalJpeg);

// 坑：doc 里新增字段会让 JSON chunk 变长，输出缓冲必须按新长度分配，
// 否则 BIN chunk 尾部被截断（浏览器容错能加载，Blender 严格校验会报 Bad GLB）。
const payloads = chunks.map((c) => {
  if (c.type === 0x004E4942) return bin;
  if (c.type !== 0x4E4F534A) return c.data;
  const jb = Buffer.from(JSON.stringify(doc));
  const pad = (4 - (jb.length % 4)) % 4;
  return Buffer.concat([jb, Buffer.alloc(pad, 0x20)]);
});
const outLen = 12 + payloads.reduce((s, p) => s + 8 + p.length, 0);
const out = Buffer.alloc(outLen);
buf.copy(out, 0, 0, 12);
let p = 12;
for (const [i, c] of chunks.entries()) {
  const payload = payloads[i];
  out.writeUInt32LE(payload.length, p);
  out.writeUInt32LE(c.type, p + 4);
  payload.copy(out, p + 8);
  p += 8 + payload.length;
}
out.writeUInt32LE(outLen, 8);
fs.writeFileSync(path, out);
console.log(JSON.stringify({ path, top: TOP, right: RIGHT, base: baseJpeg.length, normal: normalJpeg.length, glb: out.length }));
