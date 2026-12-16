// 修复赤焰号源 GLB 自带的"粉尘"贴图区域。
// 源 4096 基础色贴图顶部 y<~520 和右侧 x>~3600 是大片红黑白青高频噪点，
// 缩小到 2048 后变成白点炸满船；法线贴图同区域也有高频扰动。
// 这里只修这两个区域：基础色用超低分辨率宏色场平滑替换，法线压成平面。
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
doc.materials[0].normalTexture.scale = 0;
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
// 2048 图坐标：顶部 0..270、右侧 x>1810 是源模型坏掉的 UV 区域。
const TOP = Math.round(H * 0.156);
const RIGHT = Math.round(W * 0.86);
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
const { data: baseSoft } = await sharp(baseRaw, { raw: { width: W, height: H, channels: C } }).blur(1.6).raw().toBuffer({ resolveWithObject: true });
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

const out = Buffer.alloc(buf.length);
buf.copy(out, 0, 0, 12);
let p = 12;
for (const c of chunks) {
  let payload = c.data;
  if (c.type === 0x004E4942) payload = bin;
  else if (c.type === 0x4E4F534A) {
    const jb = Buffer.from(JSON.stringify(doc));
    const pad = (4 - (jb.length % 4)) % 4;
    payload = Buffer.concat([jb, Buffer.alloc(pad, 0x20)]);
  }
  out.writeUInt32LE(payload.length, p);
  out.writeUInt32LE(c.type, p + 4);
  payload.copy(out, p + 8);
  p += 8 + payload.length;
}
out.writeUInt32LE(out.length, 8);
fs.writeFileSync(path, out);
console.log(JSON.stringify({ path, top: TOP, right: RIGHT, base: baseJpeg.length, normal: normalJpeg.length, glb: out.length }));
