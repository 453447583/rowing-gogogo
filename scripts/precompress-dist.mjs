// 构建后预压缩：为 dist 里的文本和 GLB 生成 .br 旁文件。
//
// 目的：线上（Render 单核）不再在请求路径里现场 Brotli，省 CPU、缩短首字节；
// 浏览器拿到的字节数也更小。源 GLB 本身不变，只是多一份压缩副本。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 支持传入目标目录（相对项目根目录或绝对路径）；不传时默认处理 dist。
const dist = path.resolve(root, process.argv[2] || 'dist');

// 文本用 q9（压缩率高、体积小），GLB/BIN 用 q5（Meshopt 已是二进制，q11 收益极小且很慢）。
const TEXT_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.xml', '.txt', '.map']);
const BIN_EXT = new Set(['.glb', '.gltf', '.bin', '.wasm']);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.isFile()) out.push(p);
  }
}

if (!fs.existsSync(dist)) {
  console.log('[precompress] dist 不存在，跳过');
  process.exit(0);
}

const files = [];
walk(dist, files);
let done = 0;
let srcBytes = 0;
let outBytes = 0;
const started = Date.now();

for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  const isText = TEXT_EXT.has(ext);
  const isBin = BIN_EXT.has(ext);
  if (!isText && !isBin) continue;

  const st = fs.statSync(file);
  if (st.size <= 1024) continue;

  const brFile = `${file}.br`;
  if (fs.existsSync(brFile)) {
    try {
      if (fs.statSync(brFile).mtimeMs >= st.mtimeMs) continue;
    } catch { /* 读不到就重压 */ }
  }

  try {
    const src = fs.readFileSync(file);
    const out = zlib.brotliCompressSync(src, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: isText ? 9 : 5,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: src.length,
      },
    });
    fs.writeFileSync(brFile, out);
    done++;
    srcBytes += src.length;
    outBytes += out.length;
  } catch (err) {
    console.warn(`[precompress] 跳过 ${path.relative(dist, file)}: ${err?.message || err}`);
  }
}

const save = srcBytes ? Math.round((1 - outBytes / srcBytes) * 100) : 0;
console.log(
  `[precompress] ${done} 个文件，${(srcBytes / 1048576).toFixed(1)}MB -> ` +
  `${(outBytes / 1048576).toFixed(1)}MB（省 ${save}%），耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`,
);
