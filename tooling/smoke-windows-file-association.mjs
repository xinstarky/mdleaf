/**
 * Windows 文件关联与单实例转发冒烟。
 *
 * 安装当前 NSIS 包到隔离目录，核对 HKCU 中 `.md` 的打开命令；启动一个等待转发的
 * 首实例，再按注册命令把 Markdown 路径交给第二实例，确认首实例的前端真正打开文件
 * 后才正常退出。仅应在干净的 Windows CI runner 或测试虚拟机运行。
 *
 *   node tooling/smoke-windows-file-association.mjs
 *   node tooling/smoke-windows-file-association.mjs --installer D:\path\setup.exe
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertAssociation,
  findInstalledExecutable,
  parseFlag,
  resolveInstaller,
  run,
  waitFor,
} from './lib/windows-smoke.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'win32') {
  console.log('Windows 文件关联冒烟仅可在 Windows 上运行，已跳过');
  process.exit(0);
}

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const requestedRaw = parseFlag(process.argv, '--installer');
const requested =
  requestedRaw === '' ? '' : isAbsolute(requestedRaw) ? requestedRaw : resolve(requestedRaw);
const { path: source, discovered } = resolveInstaller(root, version, requested);
if (source === undefined || !existsSync(source)) {
  console.error(`找不到 ${version} 的 NSIS 安装包：${discovered ?? '当前构建目录'}`);
  process.exit(1);
}

const tempRoot = mkdtempSync(join(tmpdir(), 'mdleaf-association-smoke-'));
const installerCopy = join(tempRoot, 'installer.exe');
const installDir = join(tempRoot, 'app');
const documentPath = join(tempRoot, 'single-instance.md');
const markerPath = join(tempRoot, 'forwarded.txt');
const readyPath = `${markerPath}.ready`;
let firstInstance = null;
let installSucceeded = false;

try {
  copyFileSync(source, installerCopy);
  writeFileSync(documentPath, '# 单实例验收\n\n文件关联路径应被首个实例打开。\n', 'utf8');
  console.log(`→ 安装当前版本并检查文件关联 ${source}`);
  run(installerCopy, ['/S', `/D=${installDir}`], 90_000);
  installSucceeded = true;
  if (!(await waitFor(() => existsSync(installDir)))) {
    throw new Error('静默安装结束，但没有生成目标安装目录');
  }

  const installedExe = findInstalledExecutable(installDir);
  if (installedExe === null) throw new Error('安装目录中找不到应用可执行文件');
  const association = assertAssociation(installDir, installedExe);
  console.log(`→ 文件关联已注册到 ${association.command}`);

  firstInstance = spawn(installedExe, ['--smoke-forward', markerPath], {
    cwd: installDir,
    stdio: 'ignore',
    windowsHide: true,
  });
  let firstError = null;
  firstInstance.on('error', (error) => {
    firstError = error;
  });
  if (!(await waitFor(() => existsSync(readyPath), 30_000))) {
    throw firstError ?? new Error('首个实例没有报告前端初始化就绪');
  }
  if (firstInstance.exitCode !== null) {
    throw new Error(`首个实例过早退出：退出码 ${String(firstInstance.exitCode)}`);
  }

  console.log('→ 以第二个进程打开 Markdown 路径，验证转发给首实例');
  const second = spawnSync(installedExe, [documentPath], {
    cwd: installDir,
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (second.error !== undefined) throw second.error;
  if (second.status !== 0) {
    throw new Error(`第二实例转发失败：退出码 ${String(second.status)} ${second.stderr.trim()}`);
  }
  if (!(await waitFor(() => existsSync(markerPath), 20_000))) {
    throw new Error('首实例没有收到转发路径，或前端没有成功打开文档');
  }
  const forwarded = readFileSync(markerPath, 'utf8');
  if (forwarded.toLowerCase() !== documentPath.toLowerCase()) {
    throw new Error(`首实例收到的路径不一致：${forwarded}`);
  }
  if (!(await waitFor(() => firstInstance.exitCode !== null, 15_000))) {
    throw new Error('首个实例完成文档打开后没有退出');
  }
  if (firstInstance.exitCode !== 0) {
    throw new Error(`首个实例异常退出：退出码 ${String(firstInstance.exitCode)}`);
  }
  console.log('Windows 文件关联与单实例转发冒烟通过');
} finally {
  if (firstInstance !== null && firstInstance.exitCode === null) {
    firstInstance.kill();
  }
  if (installSucceeded) {
    const uninstaller = existsSync(installDir)
      ? readdirSync(installDir).find((name) => /^uninstall.*\.exe$/iu.test(name))
      : undefined;
    if (uninstaller !== undefined) {
      spawnSync(join(installDir, uninstaller), ['/S'], {
        encoding: 'utf8',
        timeout: 90_000,
        windowsHide: true,
      });
    }
  }
  await waitFor(() => !existsSync(join(installDir, 'mdleaf.exe')), 15_000).catch(() => false);
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
