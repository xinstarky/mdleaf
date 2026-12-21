/**
 * Windows NSIS 安装冒烟：把当前版本安装包静默安装到隔离临时目录，启动安装后的
 * 真实可执行文件完成 WebView 冒烟，再运行卸载器并确认程序文件已移除。
 *
 * 该脚本会短暂写入并清理应用注册信息，只应在干净的 Windows CI runner 或测试虚拟机运行。
 *
 *   node tooling/smoke-windows-installer.mjs
 *   node tooling/smoke-windows-installer.mjs --installer D:\path\Mdleaf_1.0.1_x64-setup.exe
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'win32') {
  console.log('Windows 安装冒烟仅可在 Windows 上运行，已跳过');
  process.exit(0);
}

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const installerFlag = process.argv.indexOf('--installer');
const requested =
  installerFlag >= 0 && process.argv[installerFlag + 1] !== undefined
    ? process.argv[installerFlag + 1]
    : '';
const nsisDir = join(root, 'apps/desktop/src-tauri/target/release/bundle/nsis');
const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const installerPattern = new RegExp(`^Mdleaf_${escapedVersion}(?:[_.-]|$).*\\.exe$`, 'iu');
const discovered = existsSync(nsisDir)
  ? readdirSync(nsisDir)
      .filter((name) => installerPattern.test(name))
      .map((name) => join(nsisDir, name))
      .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0]
  : undefined;
const source = requested
  ? isAbsolute(requested)
    ? requested
    : resolve(process.cwd(), requested)
  : discovered;

if (source === undefined || !existsSync(source)) {
  console.error(`找不到 ${version} 的 NSIS 安装包：${nsisDir}`);
  console.error('请先执行桌面端 NSIS 打包，或用 --installer 指定安装包路径。');
  process.exit(1);
}

const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));

function run(file, args, timeout = 60_000) {
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    timeout,
    windowsHide: true,
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    const detail = result.signal ?? `退出码 ${String(result.status)}`;
    const stderr = result.stderr.trim();
    throw new Error(`${file} 执行失败：${detail}${stderr === '' ? '' : `\n${stderr}`}`);
  }
}

async function waitFor(predicate, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await wait(250);
  }
  return predicate();
}

const tempRoot = mkdtempSync(join(tmpdir(), 'mdleaf-installer-smoke-'));
const installerCopy = join(tempRoot, 'installer.exe');
const installDir = join(tempRoot, 'app');

try {
  copyFileSync(source, installerCopy);
  console.log(`→ 静默安装 ${source}`);
  // NSIS 要求 /D= 放在最后一项；Node 直接传参数，不经过额外 shell 拼接。
  run(installerCopy, ['/S', `/D=${installDir}`], 90_000);
  if (!(await waitFor(() => existsSync(installDir)))) {
    throw new Error('静默安装结束，但没有生成目标安装目录');
  }

  const installedFiles = readdirSync(installDir);
  const appName =
    installedFiles.find((name) => /^mdleaf\.exe$/iu.test(name)) ??
    installedFiles.find((name) => /\.exe$/iu.test(name) && !/^uninstall/iu.test(name));
  if (appName === undefined) throw new Error('安装目录中找不到应用可执行文件');
  const installedExe = join(installDir, appName);
  const started = spawnSync(installedExe, ['--smoke-test'], {
    cwd: installDir,
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (started.error !== undefined) throw started.error;
  if (started.status !== 0) {
    const detail = started.signal ?? `退出码 ${String(started.status)}`;
    throw new Error(`安装版启动冒烟失败：${detail}`);
  }
  if (!existsSync(join(installDir, 'mdleaf-data'))) {
    throw new Error('安装版启动成功，但没有创建便携数据目录 mdleaf-data');
  }

  const uninstallerName = readdirSync(installDir).find((name) => /^uninstall.*\.exe$/iu.test(name));
  if (uninstallerName === undefined) throw new Error('安装目录中找不到卸载器');
  console.log(`→ 安装版启动通过，静默卸载 ${uninstallerName}`);
  run(join(installDir, uninstallerName), ['/S'], 90_000);
  if (!(await waitFor(() => !existsSync(installedExe)))) {
    throw new Error('卸载器已退出，但应用可执行文件仍然存在');
  }
  console.log(`Windows NSIS 安装冒烟通过：${version}，安装、启动与卸载均正常`);
} finally {
  await wait(750);
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
