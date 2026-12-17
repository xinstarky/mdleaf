/**
 * 一条命令完成：检查 → 构建桌面端（便携版 + NSIS 安装包） → 同步根目录 mdleaf.exe → 提交 →
 * 推送到本地 Gitea（origin）与标签 → 创建/更新本地 Gitea Release 并上传产物。
 *
 *   pnpm ship "feat: 一句话说明"
 *   pnpm ship "docs: 只更新文档" --skip-build
 *
 * --skip-build 跳过桌面端构建与附件上传，但照常检查、同步 mdleaf.exe、提交与推送，
 * 并更新本地 Gitea Release 说明。
 * 只在 main 分支上执行；运行前请关闭正在使用的 mdleaf.exe。
 */
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
// pnpm 会把 `--` 原样传给脚本，先过滤掉，避免进入提交说明
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const skipBuild = args.includes('--skip-build');
const message = args
  .filter((arg) => arg !== '--skip-build')
  .join(' ')
  .trim();

if (message === '') {
  console.error('用法: pnpm ship "提交说明" [--skip-build]');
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

if (!skipBuild) {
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

console.log('→ lint / typecheck / test / specs / no-dom / unused / version:check');
runPnpm(['lint']);
runPnpm(['typecheck']);
runPnpm(['test']);
runPnpm(['check:specs']);
runPnpm(['check:no-dom']);
runPnpm(['check:unused']);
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
  console.log('→ 构建桌面端（便携版 + NSIS 安装包）');
  runPnpm(['--filter', '@mdleaf/desktop', 'exec', 'tauri', 'build', '--bundles', 'nsis']);
}

console.log('→ 同步根目录 mdleaf.exe');
run(process.execPath, ['tooling/sync-desktop.mjs']);

console.log('→ 提交改动');
run('git', ['add', '-A']);
const staged = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: root });
if (staged.status === 0) {
  console.log('  没有需要提交的代码改动');
} else {
  run('git', ['commit', '-m', message]);
}

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const tag = `v${version}`;
const tagExists =
  spawnSync('git', ['rev-parse', '--verify', `refs/tags/${tag}`], { cwd: root }).status === 0;
if (!tagExists) {
  console.log(`→ 创建标签 ${tag}`);
  run('git', ['tag', '-a', tag, '-m', `Mdleaf ${tag}`]);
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

console.log(
  skipBuild
    ? '\n完成：已检查、跳过桌面构建与附件上传、提交、打标签、推送到本地 Gitea（origin）并更新 Release 说明。'
    : '\n完成：已检查、构建、同步 mdleaf.exe、提交、打标签、推送到本地 Gitea（origin）并创建/更新 Release 与附件。',
);
