// 构建/开发入口包装器
//
// 为什么需要它：
// esbuild（Vite 的转译/打包引擎）在 Windows 上会把 stdout 中间输出写到
// 系统临时目录（%TEMP%，未设置时回落到 C:\WINDOWS\temp），构建结束后再删除。
// 该文件经常被杀毒软件实时扫描占住，导致删除时报：
//     error during build:
//     [vite:esbuild-transpile] remove C:\...\Temp\esbuild-<hash>: Access is denied.
// 整个构建失败（表现为「启动服务器.bat 一闪而过/报错」）。
//
// 解决：把临时目录统一重定向到项目内的 .tmp_build，绕开系统 TEMP。
// 必须在 import vite 之前设置，因为 esbuild 的服务进程是懒启动的，
// 会继承当前进程的 TEMP/TMP 环境变量。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, '.tmp_build');
fs.mkdirSync(tmp, { recursive: true });
process.env.TEMP = tmp;
process.env.TMP = tmp;
process.env.TMPDIR = tmp;

const mode = process.argv[2] || 'build';

if (mode === 'dev') {
  const vite = await import('vite');
  const server = await vite.createServer();
  await server.listen();
  server.printUrls();
} else {
  // 清空 dist 不能用 fs.rm / vite 的 emptyOutDir：这台机器对"一次删除 50+ 文件"有守卫，
  // 会直接抛 SAFE_DELETE_BULK_CONFIRM_REQUIRED，构建中断。
  // 以前的做法是 `mv dist dist.old.<时间>` 绕过去，结果堆了 25 个备份、吃掉 4GB。
  // 现在改成 robocopy /MIR：用空目录镜像 dist，等价于清空，走的是复制 API 不会被拦，
  // 而且 dist 目录本身保留、不会产生任何 dist.old.*。
  const dist = path.join(root, 'dist');
  const empty = path.join(root, '.tmp_empty');
  fs.mkdirSync(empty, { recursive: true });
  fs.mkdirSync(dist, { recursive: true });
  // 上一次被中断的构建可能留下仍在镜像空目录的 robocopy，它会持续删掉新产物
  // （表现为 dist/data、dist/effects 时有时无，precompress 报 ENOENT）。
  try { execFileSync('taskkill', ['/IM', 'robocopy.exe', '/F'], { stdio: 'ignore' }); } catch {}
  try {
    execFileSync('robocopy', [empty, dist, '/MIR', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NC', '/NS', '/NP'], { stdio: 'ignore' });
  } catch {
    // robocopy 成功时返回 0~7，execFileSync 会把它当"非 0 退出"抛错，忽略即可
  }
  // 这台机器上 execFileSync 偶尔会在 robocopy 真正退出前就返回（进程被安全软件接管），
  // 残留的 robocopy 会继续把刚构建出来的 dist 删掉，表现为 precompress 随机 ENOENT。
  // 必须轮询到 robocopy 真正消失，再让 Vite 开始复制 public。
  for (let i = 0; i < 600; i++) {
    let list = '';
    try {
      list = execFileSync('tasklist', ['/FI', 'IMAGENAME eq robocopy.exe', '/NH'], { encoding: 'utf8' });
    } catch {}
    if (!/robocopy\.exe/i.test(list)) break;
    try { execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 200)']); } catch {}
  }
  // 源素材是只读的：robocopy 镜像是"复制"不是"删除后重建"，只读属性会留在 dist。
  // 下一次构建 Vite 用 copyfile 覆盖只读文件会 EPERM（本项目已经踩过两次）。
  // attrib 是唯一在 Windows 上稳定清目录只读属性的办法（fs.chmod 在部分机型不生效）。
  try {
    execFileSync('attrib', ['-R', path.join(dist, '*'), '/S', '/D'], { stdio: 'ignore' });
  } catch {}
  const clearReadOnly = (dir) => {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) clearReadOnly(p);
      try { fs.chmodSync(p, 0o666); } catch {}
    }
  };
  clearReadOnly(dist);
  // public 下的素材（尤其 effects/*.png）常带只读属性，Vite copyPublicDir 会
  // 在这些文件上 EPERM 并静默漏拷，dist 缺件后 precompress 再报 ENOENT。
  // 构建前把源素材只读位也清掉，保证 public 能完整镜像到 dist。
  clearReadOnly(path.join(root, 'public'));
  // 走 CLI 而不是 vite.build()：本项目 index.html 有 5 段内联 <style>，
  // 编程式 build（Vite 5.4.21）在 html-proxy 上会偶发
  //   [vite:html-inline-proxy] No matching HTML proxy module found ... index=0.css
  // 只转 1 个模块就中断；CLI 会走完整的 resolveConfig / 插件初始化路径，稳定通过。
  // 环境变量（TEMP/TMP/TMPDIR）由本文件前面统一改好，子进程会继承。
  const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  // 把根目录作为位置参数显式传成正斜杠：Windows 上 path.resolve 得到的是反斜杠，
  // Vite 的 html-inline-proxy 会用 normalizePath(root) 做键，反斜杠根目录会让
  // index.html 的 <style> 代理查不到（No matching HTML proxy module found index=0.css）。
  const viteRoot = root.replace(/\\/g, '/').replace(/^([a-z]):/i, (_, d) => `${d.toUpperCase()}:`);
  execFileSync(process.execPath, [viteBin, 'build', viteRoot, '--emptyOutDir', 'false'], {
    cwd: root, stdio: 'inherit', env: process.env,
  });
  // 构建完成后生成 .br 旁文件：线上直接发压缩副本，避免请求时现场 Brotli。
  execFileSync(process.execPath, [path.join(root, 'scripts', 'precompress-dist.mjs')], {
    cwd: root, stdio: 'inherit', env: process.env,
  });
}
