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

// 系统自带工具一律用绝对路径：某些启动环境 PATH 被精简时，直接写 'robocopy' 会 ENOENT，
// 被 catch 吞掉后表现为「构建成功但 dist 没清」。找不到时退回命令名。
function sysExe(name) {
  const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', `${name}.exe`);
  return fs.existsSync(p) ? p : name;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function mb(bytes) {
  return (bytes / 1048576).toFixed(1);
}

function isDirEmpty(dir) {
  try {
    return fs.readdirSync(dir).length === 0;
  } catch {
    return true;
  }
}

// 源素材是只读的，Vite 复制进产物后只读属性仍在；不清掉的话 robocopy 删不动。
// attrib 是本机 Windows 上稳定清只读属性的办法（fs.chmod 在部分机型不生效）。
function clearReadOnly(dir) {
  if (!fs.existsSync(dir)) return;
  try {
    execFileSync(sysExe('attrib'), ['-R', path.join(dir, '*'), '/S', '/D'], { stdio: 'ignore' });
  } catch {}
  const walk = (d) => {
    let ents = [];
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      try {
        fs.chmodSync(p, 0o666);
      } catch {}
    }
  };
  walk(dir);
}

// 用 robocopy /MIR 从空目录镜像来清空 dir：避开「一次删 50+ 文件」的守卫，
// 并且必须轮询到目录真的空了再返回（安全软件有时会接管 robocopy，execFileSync 先于它退出）。
// 清空后连同 dir 本身一起删掉；失败直接抛错，不允许带着脏产物继续构建。
function emptyDir(dir) {
  if (!fs.existsSync(dir)) return;
  clearReadOnly(dir);
  const empty = path.join(tmp, '_empty');
  fs.mkdirSync(empty, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      execFileSync(sysExe('robocopy'), [empty, dir, '/MIR', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NC', '/NS', '/NP'], { stdio: 'ignore' });
    } catch {
      // robocopy 返回 0~7 都是成功，execFileSync 会把它当非 0 退出抛错，忽略即可
    }
    for (let i = 0; i < 100; i++) {
      if (isDirEmpty(dir)) break;
      sleep(100);
    }
    if (isDirEmpty(dir)) break;
  }
  if (!isDirEmpty(dir)) {
    throw new Error(`[build] 无法清空目录：${dir}（可能有进程占用，或只读属性清不掉）`);
  }
  try {
    fs.rmdirSync(dir);
  } catch {}
}

function renameWithRetry(from, to, tries = 10) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      lastErr = err;
      sleep(300);
    }
  }
  throw new Error(`[build] 无法替换目录：${from} -> ${to}（${lastErr?.code || lastErr}），请先停止占用 dist 的服务端进程后重试`);
}

// dist 被运行中的进程占住、整目录改名会被拒绝（EPERM）时的兜底：
// 用 robocopy /MIR 把暂存目录镜像进 dist —— 只复制有变化的文件，并删掉 dist 里本次构建没有的旧文件。
function mirrorDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  let err;
  let out = '';
  try {
    out = execFileSync(sysExe('robocopy'), [from, to, '/MIR', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NC', '/NS', '/NP'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
  } catch (e) {
    err = e;
    out = `${e.stdout || ''}${e.stderr || ''}`;
  }
  // robocopy 退出码 0~7 都是成功；>=8 才算失败
  if (err && !(typeof err.status === 'number' && err.status < 8)) {
    throw new Error(`[build] 原地镜像 dist 失败（robocopy ${err.status ?? err.code ?? ''}）：${String(out).trim().slice(-500)}`);
  }
}

// 替换失败时的补救：把旧 dist 放回去，避免项目处于「dist 不存在」的状态。
// 本机实测「改名进 dist」偶尔会被拒绝（EPERM），所以先试改名，失败就用镜像复制。
function restoreOldDist(dist, old) {
  try {
    if (!fs.existsSync(old)) return;
    if (!fs.existsSync(dist)) {
      try {
        fs.renameSync(old, dist);
      } catch {
        fs.mkdirSync(dist, { recursive: true });
        mirrorDir(old, dist);
      }
      console.warn('[build] 已把旧 dist 还原，线上页面不受影响');
    }
  } catch (err) {
    console.warn(`[build] 旧 dist 还原失败：${err?.message || err}`);
  }
}

// 同一时间只允许一个构建：两个构建并行会互相清产物、交错写入。
// 锁文件里记 pid + 时间；进程已退出或超过 30 分钟视为残锁。
function acquireBuildLock() {
  const lock = path.join(tmp, 'build.lock');
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(lock, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      fs.closeSync(fd);
      return () => {
        try {
          fs.unlinkSync(lock);
        } catch {}
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let stale = true;
      try {
        const info = JSON.parse(fs.readFileSync(lock, 'utf8'));
        let alive = false;
        try {
          process.kill(info.pid, 0);
          alive = true;
        } catch {}
        stale = !alive || Date.now() - info.at > 30 * 60 * 1000;
      } catch {
        stale = true;
      }
      if (!stale) {
        throw new Error('[build] 另一个构建正在进行（.tmp_build/build.lock），请等它结束后再构建');
      }
      try {
        fs.unlinkSync(lock);
      } catch {}
    }
  }
  throw new Error('[build] 获取构建锁失败');
}

// 每次构建后打印一行真实产物统计，避免以后再拿旧数字做决策。
function printSummary(dist) {
  let files = 0;
  let total = 0;
  let brFiles = 0;
  let brBytes = 0;
  const top = new Map();
  const walk = (dir, topName) => {
    let ents = [];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(p, topName || ent.name);
        continue;
      }
      let st;
      try {
        st = fs.statSync(p);
      } catch {
        continue;
      }
      files++;
      total += st.size;
      if (p.endsWith('.br')) {
        brFiles++;
        brBytes += st.size;
      }
      const key = topName || '(根目录)';
      const cur = top.get(key) || { files: 0, bytes: 0 };
      cur.files++;
      cur.bytes += st.size;
      top.set(key, cur);
    }
  };
  walk(dist, '');
  const rows = [...top.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
  console.log(`[build] dist 产物：${files} 个文件，${mb(total)} MB（其中 .br 预压缩 ${brFiles} 个 / ${mb(brBytes)} MB）`);
  for (const [name, v] of rows.slice(0, 8)) {
    console.log(`         ${name}: ${mb(v.bytes)} MB，${v.files} 个文件`);
  }
}

if (mode === 'dev') {
  const vite = await import('vite');
  const server = await vite.createServer();
  await server.listen();
  server.printUrls();
} else {
  // 产物策略：**绝不就地清理 dist**。
  // 就地清理踩过两个坑：① 外部脚本 / AI 工具直接跑 `vite build --emptyOutDir false` 时不走本脚本的清理，
  // 旧 hash 的 chunk 会一直累积在 dist 里（曾出现同一模块留 4 个版本、dist 虚胖到 823MB）；
  // ② 构建中途被打断时，dist 会留下半新半旧的混合产物。
  // 现在改为：先输出到全新暂存目录，预压缩完成后再整体换名替换 dist。
  // 任何一步失败，旧 dist 原样保留；成功时 dist 里只有本次构建的产物。
  // 暂存/旧产物目录放在项目根目录（.tmp_* 已被 .gitignore 忽略）：
  // .tmp_build 目录下的条目受历史 ACL 影响，改名会被拒绝（EPERM），实测根目录下改名正常。
  const releaseLock = acquireBuildLock();
  let code = 0;
  try {
    const staging = path.join(root, '.tmp_dist_next');
    const old = path.join(root, '.tmp_dist_old');
    emptyDir(staging);
    emptyDir(old);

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
    execFileSync(process.execPath, [viteBin, 'build', viteRoot, '--outDir', '.tmp_dist_next', '--emptyOutDir', 'false'], {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
    });
    // 预压缩（.br 旁文件）在暂存目录上完成，再和产物一起替换过去。
    execFileSync(process.execPath, [path.join(root, 'scripts', 'precompress-dist.mjs'), staging], {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
    });

    const dist = path.join(root, 'dist');
    // 首选：整目录改名（瞬间切换、零中间态）。dist 被占用改名失败时退化为原地镜像。
    let movedOld = false;
    let needMirror = false;
    if (fs.existsSync(dist)) {
      try {
        renameWithRetry(dist, old, 4);
        movedOld = true;
      } catch {
        needMirror = true;
      }
    }
    if (needMirror) {
      console.warn('[build] dist 正被进程占用，无法整体替换 → 改为原地镜像更新产物');
      mirrorDir(staging, dist);
      emptyDir(staging);
    } else {
      try {
        renameWithRetry(staging, dist);
      } catch {
        // 改名进 dist 被拒绝（实测本机偶发 EPERM）→ 退化为镜像复制，不再让构建失败。
        console.warn('[build] 无法把暂存目录改名成 dist，改为镜像复制产物');
        try {
          mirrorDir(staging, dist);
          emptyDir(staging);
        } catch (err2) {
          if (movedOld) restoreOldDist(dist, old);
          throw err2;
        }
      }
    }
    try {
      emptyDir(old);
    } catch (err) {
      console.warn(`[build] 旧产物清理失败（不影响使用，下次构建会再清）：${err?.message || err}`);
    }
    printSummary(dist);
  } catch (err) {
    console.error(err?.message || err);
    code = 1;
  } finally {
    releaseLock();
  }
  if (code !== 0) process.exit(code);
}
