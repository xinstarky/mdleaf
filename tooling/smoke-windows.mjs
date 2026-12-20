/**
 * Windows 桌面二进制启动冒烟：把 release exe 复制到隔离临时目录，以 --smoke-test
 * 启动隐藏窗口，等待 WebView 初始化后由 Rust 主动退出，并确认便携数据目录可创建。
 *
 *   node tooling/smoke-windows.mjs
 *   node tooling/smoke-windows.mjs --exe D:\path\mdleaf.exe
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'win32') {
  console.log('Windows 冒烟仅可在 Windows 上运行，已跳过');
  process.exit(0);
}

const exeFlag = process.argv.indexOf('--exe');
const requested =
  exeFlag >= 0 && process.argv[exeFlag + 1] !== undefined ? process.argv[exeFlag + 1] : '';
const source = requested
  ? isAbsolute(requested)
    ? requested
    : resolve(process.cwd(), requested)
  : join(root, 'apps/desktop/src-tauri/target/release/mdleaf-desktop.exe');

if (!existsSync(source)) {
  console.error(`找不到桌面可执行文件：${source}`);
  console.error('请先构建桌面端，或用 --exe 指定便携版路径。');
  process.exit(1);
}

const tempRoot = mkdtempSync(join(tmpdir(), 'mdleaf-smoke-'));
const isolatedExe = join(tempRoot, 'mdleaf.exe');

try {
  copyFileSync(source, isolatedExe);
  const result = spawnSync(isolatedExe, ['--smoke-test'], {
    cwd: tempRoot,
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    const detail = result.signal ?? `退出码 ${String(result.status)}`;
    const stderr = result.stderr.trim();
    console.error(`桌面启动冒烟失败：${detail}${stderr === '' ? '' : `\n${stderr}`}`);
    process.exitCode = 1;
  } else if (!existsSync(join(tempRoot, 'mdleaf-data'))) {
    console.error('桌面进程已退出，但没有创建便携数据目录 mdleaf-data');
    process.exitCode = 1;
  } else {
    console.log(
      `Windows 桌面启动冒烟通过：${statSync(isolatedExe).size} 字节，WebView 初始化并正常退出`,
    );
  }
} finally {
  // WebView2 的浏览器子进程会在主进程退出后短暂保留用户数据目录句柄。
  await new Promise((resolve) => setTimeout(resolve, 750));
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
