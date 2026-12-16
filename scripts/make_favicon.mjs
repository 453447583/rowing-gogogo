// 生成网页标签页图标（圆形透明底），来自用户提供的方形插画。
//   node scripts/make_favicon.mjs <源图.png>   → public/ui/favicon-*.png + app-icon.png
import fs from 'node:fs/promises';
import sharp from 'sharp';

const src = process.argv[2];
if (!src) {
  console.error('用法: node scripts/make_favicon.mjs <源图.png>');
  process.exit(1);
}

// 圆形遮罩：去掉方形白底，同时裁掉右下角的水印
const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
  <circle cx="512" cy="512" r="505" fill="#fff"/>
</svg>`);

const base = await sharp(src)
  .resize(1024, 1024, { fit: 'cover' })
  .composite([{ input: mask, blend: 'dest-in' }])
  .png({ compressionLevel: 9 })
  .toBuffer();

await fs.mkdir('public/ui', { recursive: true });
await sharp(base).toFile('public/ui/app-icon.png');
for (const [name, px] of [
  ['favicon-32.png', 32],
  ['favicon-180.png', 180],
  ['favicon-192.png', 192],
  ['favicon-512.png', 512],
]) {
  await sharp(base).resize(px, px).png({ compressionLevel: 9 }).toFile(`public/ui/${name}`);
}
console.log('favicon -> public/ui/favicon-32/180/192/512.png + app-icon.png');
