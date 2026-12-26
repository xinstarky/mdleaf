/**
 * Windows 安装版覆盖升级冒烟。
 *
 * 自动选择 GitHub 上最新的、不同于当前版本的稳定 Release 安装包，先把旧版安装到
 * 隔离目录并创建用户数据哨兵，再运行当前安装包的 `/S /UPDATE`，验证版本更新、
 * 文件关联仍有效、用户数据未丢失，最后启动新版并卸载清理。
 *
 *   node tooling/smoke-windows-upgrade.mjs
 *   node tooling/smoke-windows-upgrade.mjs --previous D:\Mdleaf_1.0.46_x64-setup.exe
 *   node tooling/smoke-windows-upgrade.mjs --current D:\Mdleaf_1.0.48_x64-setup.exe
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertAssociation,
  executableVersion,
  findInstalledExecutable,
  parseFlag,
  resolveInstaller,
  run,
  waitFor,
} from './lib/windows-smoke.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'win32') {
  console.log('Windows 覆盖升级冒烟仅可在 Windows 上运行，已跳过');
  process.exit(0);
}

const currentVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const absolute = (value) => (isAbsolute(value) ? value : resolve(value));
const requestedCurrent = parseFlag(process.argv, '--current');
const { path: currentInstaller, discovered } = resolveInstaller(
  root,
  currentVersion,
  requestedCurrent === '' ? '' : absolute(requestedCurrent),
);
if (currentInstaller === undefined || !existsSync(currentInstaller)) {
  console.error(`找不到当前版本 ${currentVersion} 的 NSIS 安装包：${discovered ?? ''}`);
  process.exit(1);
}

const tempRoot = mkdtempSync(join(tmpdir(), 'mdleaf-upgrade-smoke-'));
const installDir = join(tempRoot, 'app');

function versionOfTag(tag) {
  const match = /^v?1\.0\.(\d+)$/u.exec(tag);
  return match === null ? null : { tag, version: `1.0.${match[1]}`, patch: Number(match[1]) };
}

function resolvePreviousInstaller() {
  const requestedRaw = parseFlag(process.argv, '--previous');
  if (requestedRaw !== '') {
    const path = absolute(requestedRaw);
    const match = /Mdleaf_(\d+\.\d+\.\d+)_/iu.exec(basename(path));
    if (match === null) throw new Error(`无法从旧安装包文件名解析版本：${path}`);
    return { path, version: match[1] };
  }

  const repository = run('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner']);
  const releases = JSON.parse(run('gh', ['api', `repos/${repository}/releases?per_page=100`]));
  const candidates = releases
    .filter((release) => release.draft !== true && release.prerelease !== true)
    .map((release) => {
      const parsed = versionOfTag(release.tag_name);
      if (parsed === null || parsed.version === currentVersion) return null;
      const asset = release.assets?.find(
        (item) => item.name === `Mdleaf_${parsed.version}_x64-setup.exe`,
      );
      return asset === undefined ? null : { ...parsed, asset };
    })
    .filter((item) => item !== null)
    .sort((left, right) => right.patch - left.patch);
  if (candidates.length === 0) return null;

  const previous = candidates[0];
  const directory = join(tempRoot, 'previous');
  mkdirSync(directory);
  run(
    'gh',
    [
      'release',
      'download',
      previous.tag,
      '--repo',
      repository,
      '--pattern',
      previous.asset.name,
      '--dir',
      directory,
      '--clobber',
    ],
    600_000,
  );
  return {
    path: join(directory, previous.asset.name),
    version: previous.version,
  };
}

let installed = false;
try {
  const previous = resolvePreviousInstaller();
  if (previous === null) {
    console.log('没有可用的上一稳定版安装包，覆盖升级冒烟已跳过');
    rmSync(tempRoot, { recursive: true, force: true });
    process.exit(0);
  }
  if (previous.version === currentVersion) {
    throw new Error('旧版版本不能与当前版本相同');
  }
  console.log(`→ 安装旧版 ${previous.version}：${previous.path}`);
  run(previous.path, ['/S', `/D=${installDir}`], 90_000);
  installed = true;
  if (!(await waitFor(() => existsSync(installDir)))) {
    throw new Error('旧版安装结束，但没有生成目标安装目录');
  }
  const oldExe = findInstalledExecutable(installDir);
  if (oldExe === null) throw new Error('旧版安装目录中找不到应用可执行文件');
  run(oldExe, ['--smoke-test'], 30_000);
  if (!existsSync(join(installDir, 'mdleaf-data'))) {
    throw new Error('旧版启动后没有创建用户数据目录');
  }
  const sentinel = join(installDir, 'mdleaf-data', 'upgrade-sentinel.txt');
  writeFileSync(sentinel, 'preserve-across-upgrade\n', 'utf8');

  const currentCopy = join(tempRoot, 'current-installer.exe');
  copyFileSync(currentInstaller, currentCopy);
  console.log(`→ 覆盖升级到 ${currentVersion}`);
  run(currentCopy, ['/S', '/UPDATE', `/D=${installDir}`], 90_000);
  const newExe = findInstalledExecutable(installDir);
  if (newExe === null) throw new Error('覆盖升级后找不到应用可执行文件');
  if (!(await waitFor(() => executableVersion(newExe) === currentVersion, 20_000))) {
    throw new Error(`覆盖升级后版本仍为 ${executableVersion(newExe)}，期望 ${currentVersion}`);
  }
  if (!existsSync(sentinel) || readFileSync(sentinel, 'utf8') !== 'preserve-across-upgrade\n') {
    throw new Error('覆盖升级后用户数据哨兵丢失或被改写');
  }
  assertAssociation(installDir, newExe);
  run(newExe, ['--smoke-test'], 30_000);
  console.log(
    `Windows 覆盖升级冒烟通过：${previous.version} → ${currentVersion}，关联与数据保留正常`,
  );
} finally {
  if (installed) {
    const uninstaller = existsSync(installDir)
      ? readdirSync(installDir).find((name) => /^uninstall.*\.exe$/iu.test(name))
      : undefined;
    if (uninstaller !== undefined) {
      run(join(installDir, uninstaller), ['/S'], 90_000);
      await waitFor(() => !existsSync(installDir), 15_000);
    }
  }
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
