// 去除基础色贴图里的孤立椒盐噪点（赤焰号锈斑、灰/黄艇上的碎屑点）。
//   node scripts/boats/despeckle_atlas.mjs <glb> [中值滤波尺寸=5]
// 只改基础色贴图，材质/法线强度/几何不动；输出按新 chunk 长度精确分配。
import fs from 'node:fs';
import sharp from 'sharp';

const path = process.argv[2];
const MEDIAN = Number(process.argv[3] || 5);
const buf = fs.readFileSync(path);
if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a GLB');
let off = 12; const chunks = [];
while (off + 8 <= buf.length) {
  const size = buf.readUInt32LE(off); const type = buf.readUInt32LE(off + 4);
  chunks.push({ type, data: buf.subarray(off + 8, off + 8 + size) }); off += 8 + size;
}
const jsonChunk = chunks.find((c) => c.type === 0x4E4F534A);
const binChunk = chunks.find((c) => c.type === 0x004E4942);
if (!jsonChunk || !binChunk) throw new Error('missing JSON/BIN chunk');
const doc = JSON.parse(jsonChunk.data.toString('utf8').trim());
const bin = Buffer.from(binChunk.data);

function imageBytes(idx) {
  const v = doc.bufferViews[doc.images[idx].bufferView];
  const d = bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
  if (doc.images[idx].mimeType === 'image/jpeg') {
    let e = d.length - 1;
    while (e > 0 && !(d[e - 1] === 0xFF && d[e] === 0xD9)) e--;
    return d.subarray(0, e + 1);
  }
  return d;
}
function writeImage(idx, data) {
  const v = doc.bufferViews[doc.images[idx].bufferView];
  const start = v.byteOffset || 0;
  if (data.length > v.byteLength) throw new Error(`image ${idx} too big ${data.length}>${v.byteLength}`);
  data.copy(bin, start);
  bin.fill(0, start + data.length, start + v.byteLength);
}
const mat = doc.materials[0];
const baseIdx = doc.textures[mat.pbrMetallicRoughness.baseColorTexture.index].source;
const { data, info } = await sharp(imageBytes(baseIdx)).raw().toBuffer({ resolveWithObject: true });
const clean = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
  .median(MEDIAN).png().toBuffer();
let jpeg = await sharp(clean).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
if (jpeg.length > doc.bufferViews[doc.images[baseIdx].bufferView].byteLength) {
  jpeg = await sharp(clean).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}
writeImage(baseIdx, jpeg);

const jb = Buffer.from(JSON.stringify(doc));
const pad = (4 - (jb.length % 4)) % 4;
const payload = Buffer.concat([jb, Buffer.alloc(pad, 0x20)]);
const payloads = chunks.map((c) => c.type === 0x004E4942 ? bin : c.type === 0x4E4F534A ? payload : c.data);
const outLen = 12 + payloads.reduce((s, p) => s + 8 + p.length, 0);
const out = Buffer.alloc(outLen); buf.copy(out, 0, 0, 12);
let p = 12;
for (const [i, c] of chunks.entries()) {
  out.writeUInt32LE(payloads[i].length, p); out.writeUInt32LE(c.type, p + 4);
  payloads[i].copy(out, p + 8); p += 8 + payloads[i].length;
}
out.writeUInt32LE(outLen, 8);
fs.writeFileSync(path, out);
console.log(JSON.stringify({ path, median: MEDIAN, base: jpeg.length, glb: outLen }));
