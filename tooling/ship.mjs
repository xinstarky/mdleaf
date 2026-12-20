/**
 * 一条命令完成：检查 → 构建桌面端（便携版 + NSIS 安装包） → 同步根目录 mdleaf.exe → 提交 →
 * 推送到本地 Gitea（origin）与标签 → 创建/更新本地 Gitea Release 并上传产物。
 *
 *   pnpm ship "feat: 一句话说明"
 *   pnpm ship "docs: 只更新文档" --skip-build
 *   pnpm ship "chore: ..." --skip-local-sync
 *
 * --skip-build 跳过桌面端构建与附件上传，但照常检查、同步 mdleaf.exe、提交与推送，
 * 并更新本地 Gitea Release 说明。
 * --skip-local-sync 照常构建与发布，但不同步根目录 mdleaf.exe（留给用户自行更新）。
 * 只在 main 分支上执行；运行前请关闭正在使用的 mdleaf.exe。
 */
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLoopbackHost } from '../apps/editor/src/shared/net.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
// pnpm 会把 `--` 原样传给脚本，先过滤掉，避免进入提交说明
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const skipBuild = args.includes('--skip-build');
const skipUpdates = args.includes('--skip-updates');
const skipLocalSync = args.includes('--skip-local-sync');
const message = args
  .filter(
    (arg) => arg !== '--skip-build' && arg !== '--skip-updates' && arg !== '--skip-local-sync',
  )
  .join(' ')
  .trim();

if (message === '') {
  console.error('用法: pnpm ship "提交说明" [--skip-build] [--skip-updates] [--skip-local-sync]');
  process.exit(1);
}

function run(command, args, { shell = false } = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell });
  if (result.error !== undefined) {
    console.error(`无法执行 ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/** 直接调用 pnpm 自身入口，避免 Windows 下 shell + 参数的转义问题与弃用警告 */
function runPnpm(args) {
  const cli = process.env.npm_execpath;
  if (cli !== undefined) {
    if (/\.(?:c?js|mjs)$/u.test(cli)) run(process.execPath, [cli, ...args]);
    else run(cli, args);
    return;
  }
  if (process.platform === 'win32') {
    run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', ['pnpm', ...args].join(' ')]);
    return;
  }
  run(pnpm, args);
}

function capture(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(`无法执行 ${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
  return result.stdout.trim();
}

const branch = capture('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
if (branch !== 'main') {
  console.error(`当前在 ${branch} 分支。请先合并到 main 再执行 pnpm ship。`);
  process.exit(1);
}

// 提前校验版本标签：已有标签必须指向当前 HEAD（允许发布中断后的重跑），
// 否则说明修改代码后忘记升级 package.json 版本号，继续发布会把新产物挂到旧标签上
const packageVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const releaseExe = join(root, 'apps/desktop/src-tauri/target/release/mdleaf-desktop.exe');
const versionTag = `v${packageVersion}`;
const existingTagCommit = spawnSync('git', ['rev-list', '-n', '1', `refs/tags/${versionTag}`], {
  cwd: root,
  encoding: 'utf8',
});
const headBefore = capture('git', ['rev-parse', 'HEAD']);
if (
  existingTagCommit.status === 0 &&
  existingTagCommit.stdout.trim() !== '' &&
  existingTagCommit.stdout.trim() !== headBefore
) {
  console.error(
    `标签 ${versionTag} 已存在且不指向当前提交（${existingTagCommit.stdout.trim().slice(0, 7)} ≠ ${headBefore.slice(0, 7)}）。请先升级 package.json 版本号再发布。`,
  );
  process.exit(1);
}

/** 正式发布的客户端必须内置授权服务地址；裸 IP 与非 HTTPS 地址一律拒绝（见 tooling/license-server/README.md）。 */
function assertLicenseApiUrl() {
  const raw = (process.env.MDLEAF_LICENSE_API_URL ?? '').trim().replace(/\/+$/u, '');
  if (raw === '') {
    console.error(
      '未设置 MDLEAF_LICENSE_API_URL：正式发布必须指定授权服务的域名 + HTTPS 地址（例如 https://license.example.com）。',
    );
    console.error('设置环境变量 MDLEAF_LICENSE_API_URL 后重试（未设置时构建出的客户端无法激活）。');
    process.exit(1);
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    console.error(`MDLEAF_LICENSE_API_URL 不是合法 URL：${raw}`);
    process.exit(1);
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, '');
  if (parsed.protocol !== 'https:' || (isIP(host) !== 0 && !isLoopbackHost(host))) {
    console.error(`MDLEAF_LICENSE_API_URL 必须是域名 + HTTPS（不能是裸 IP）：${raw}`);
    process.exit(1);
  }
}

if (!skipBuild) {
  assertLicenseApiUrl();
  const launcher = join(root, 'mdleaf.exe');
  if (existsSync(launcher)) {
    try {
      closeSync(openSync(launcher, 'r+'));
    } catch (error) {
      if (error.code === 'EBUSY' || error.code === 'EPERM') {
        console.error('根目录 mdleaf.exe 正在运行，请先退出应用再执行 pnpm ship。');
        process.exit(1);
      }
    }
  }
}

console.log(
  '→ lint / typecheck / test / test:e2e / specs / no-dom / unused / audit / version:check',
);
runPnpm(['lint']);
runPnpm(['typecheck']);
runPnpm(['test']);
runPnpm(['test:e2e']);
runPnpm(['check:specs']);
runPnpm(['check:no-dom']);
runPnpm(['check:unused']);
runPnpm(['check:audit']);
runPnpm(['version:check']);

console.log('→ 生成第三方许可证清单');
run(process.execPath, ['tooling/notices.mjs']);

console.log('→ Rust fmt / clippy / test');
run('cargo', ['fmt', '--manifest-path', 'apps/desktop/src-tauri/Cargo.toml', '--', '--check']);
run('cargo', [
  'clippy',
  '--manifest-path',
  'apps/desktop/src-tauri/Cargo.toml',
  '--all-targets',
  '--',
  '-D',
  'warnings',
]);
run('cargo', ['test', '--manifest-path', 'apps/desktop/src-tauri/Cargo.toml']);

if (skipBuild) {
  console.log('→ 跳过桌面端构建（--skip-build）');
} else {
  // 编辑器打包的是 packages/*/dist；Tauri 的 beforeBuildCommand 只构建编辑器，
  // 所以必须先跑根构建，避免把旧内核打进 exe。
  console.log('→ 构建所有包（core → plugins → cli/editor）');
  runPnpm(['build']);
  // 正式发布强制要求签名：所有签名调用在无凭据时失败
  process.env.MDLEAF_REQUIRE_SIGNING = '1';
  const signScript = join(root, 'tooling', 'sign-windows.mjs');
  console.log('→ 构建桌面端可执行文件');
  // 先只编译可执行文件：tauri build 的二进制补丁步骤会重写 exe 并可能留下未签名产物，
  // 因此显式签名后再用 bundle 打包，并跳过会破坏签名的补丁（本应用使用自有更新器）。
  runPnpm(['--filter', '@mdleaf/desktop', 'exec', 'tauri', 'build', '--no-bundle']);
  console.log('→ 签名便携版可执行文件');
  run(process.execPath, [signScript, releaseExe]);
  console.log('→ 打包 NSIS 安装包并签名');
  runPnpm([
    '--filter',
    '@mdleaf/desktop',
    'exec',
    'tauri',
    'bundle',
    '--bundles',
    'nsis',
    '--no-binary-patching',
  ]);

  console.log('→ 校验 Windows 产物代码签名');
  run(process.execPath, [signScript, '--verify-only', releaseExe]);
  console.log('→ 启动冒烟（隔离临时副本）');
  run(process.execPath, ['tooling/smoke-windows.mjs', '--exe', releaseExe]);
  const nsisDir = join(root, 'apps/desktop/src-tauri/target/release/bundle/nsis');
  const installerPattern = new RegExp(
    `^Mdleaf_${packageVersion.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:[_.-]|$).*\\.exe$`,
    'iu',
  );
  const installerName = existsSync(nsisDir)
    ? readdirSync(nsisDir)
        .filter((name) => installerPattern.test(name))
        .sort()[0]
    : undefined;
  if (installerName === undefined) {
    console.error(`找不到当前版本（${packageVersion}）的 NSIS 安装包：${nsisDir}`);
    process.exit(1);
  }
  const installerPath = join(nsisDir, installerName);
  // 确保安装包本身带签名（若 Tauri 已签过则更新签名并复验）
  run(process.execPath, [signScript, installerPath]);
}

if (skipLocalSync) {
  console.log('→ 跳过同步根目录 mdleaf.exe（--skip-local-sync）');
} else if (skipBuild && !existsSync(releaseExe)) {
  console.log('→ 跳过同步 mdleaf.exe（--skip-build 且本地没有已构建的 release 可执行文件）');
} else {
  console.log('→ 同步根目录 mdleaf.exe');
  run(process.execPath, ['tooling/sync-desktop.mjs']);
}

console.log('→ 提交改动');
// 只暂存已跟踪文件的改动 + 白名单目录下的新文件；未跟踪的素材/本机文件（promo/、*.miora 等）不自动提交
const STAGE_PREFIXES = ['apps/', 'packages/', 'tooling/', 'e2e/', 'docs/', '.gitea/'];
const STAGE_FILES = new Set([
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  'LICENSE',
  'README.md',
  'README.en.md',
  'PRIVACY.md',
  'SECURITY.md',
  'CHANGELOG.md',
  'THIRD-PARTY-NOTICES.md',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'biome.json',
  'knip.jsonc',
  'vitest.config.ts',
  'playwright.config.ts',
  'tsconfig.base.json',
]);
const isStageable = (path) =>
  STAGE_FILES.has(path) || STAGE_PREFIXES.some((prefix) => path.startsWith(prefix));
run('git', ['add', '-u']);
const untracked = capture('git', ['ls-files', '--others', '--exclude-standard'])
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '');
const skipped = [];
let addedCount = 0;
for (const path of untracked) {
  if (isStageable(path)) {
    run('git', ['add', '--', path]);
    addedCount += 1;
  } else {
    skipped.push(path);
  }
}
if (addedCount > 0) console.log(`  已暂存 ${addedCount} 个新文件`);
if (skipped.length > 0) {
  console.log('  以下未跟踪文件不在暂存白名单，已跳过（如确需提交请手动 git add）：');
  for (const path of skipped) console.log(`    - ${path}`);
}
const staged = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: root });
if (staged.status === 0) {
  console.log('  没有需要提交的代码改动');
} else {
  run('git', ['commit', '-m', message]);
}

const tag = versionTag;
const tagExists =
  spawnSync('git', ['rev-parse', '--verify', `refs/tags/${tag}`], { cwd: root }).status === 0;
if (!tagExists) {
  console.log(`→ 创建标签 ${tag}`);
  run('git', ['tag', '-a', tag, '-m', `Mdleaf ${tag}`]);
} else {
  const tagCommit = capture('git', ['rev-list', '-n', '1', `refs/tags/${tag}`]);
  const headAfter = capture('git', ['rev-parse', 'HEAD']);
  if (tagCommit !== headAfter) {
    console.error(
      `标签 ${tag} 已存在但不指向新提交（${tagCommit.slice(0, 7)} ≠ ${headAfter.slice(0, 7)}）。请升级版本号后重试。`,
    );
    process.exit(1);
  }
}

console.log('→ 推送到本地 Gitea（origin/main）与标签');
run('git', ['push', 'origin', 'main']);
const remoteTag = spawnSync('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], {
  cwd: root,
  encoding: 'utf8',
});
if (remoteTag.status === 0 && remoteTag.stdout.trim() !== '') {
  console.log(`  远端已存在标签 ${tag}，跳过标签推送`);
} else {
  run('git', ['push', 'origin', tag]);
}

console.log(
  skipBuild
    ? '→ 更新本地 Gitea Release 说明（--skip-build，不上传附件）'
    : '→ 创建/更新本地 Gitea Release 并上传产物',
);
if (skipBuild) {
  run(process.execPath, ['tooling/release-gitea.mjs', '--tag', tag, '--skip-assets']);
} else {
  run(process.execPath, ['tooling/release-gitea.mjs', '--tag', tag]);
}

if (skipBuild || skipUpdates) {
  console.log(
    skipBuild ? '→ 跳过发布更新清单（--skip-build）' : '→ 跳过发布更新清单（--skip-updates）',
  );
} else {
  console.log('→ 发布更新清单与安装包到更新服务');
  run(process.execPath, ['tooling/publish-updates.mjs', '--tag', tag]);
}

const syncNote = skipLocalSync ? '跳过同步本地 mdleaf.exe、' : '同步 mdleaf.exe、';
console.log(
  skipBuild
    ? '\n完成：已检查、跳过桌面构建与附件上传、提交、打标签、推送到本地 Gitea（origin）并更新 Release 说明。'
    : skipUpdates
      ? `\n完成：已检查、构建、${syncNote}提交、打标签、推送到本地 Gitea（origin）并创建/更新 Release 与附件（跳过更新清单发布）。`
      : `\n完成：已检查、构建、${syncNote}提交、打标签、推送到本地 Gitea（origin）、创建/更新 Release 与附件，并发布更新清单到更新服务。`,
);
