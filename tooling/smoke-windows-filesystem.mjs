/**
 * Windows 异常文件系统路径冒烟。
 *
 * 启动真实桌面可执行文件并等待 WebView 初始化，再由前端调用 smoke_ready 进入原生
 * 文件系统探针，分别验证只读文件、被允许读但拒绝删除的占用文件，以及 ACL 拒绝写入
 * 目录。只应在干净的 Windows CI runner 或测试虚拟机运行。
 *
 *   node tooling/smoke-windows-filesystem.mjs
 *   node tooling/smoke-windows-filesystem.mjs --exe D:\path\mdleaf-desktop.exe
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlag, run, waitFor } from './lib/windows-smoke.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'win32') {
  console.log('Windows 文件系统异常冒烟仅可在 Windows 上运行，已跳过');
  process.exit(0);
}

const requestedRaw = parseFlag(process.argv, '--exe');
const source =
  requestedRaw === ''
    ? join(root, 'apps/desktop/src-tauri/target/release/mdleaf-desktop.exe')
    : isAbsolute(requestedRaw)
      ? requestedRaw
      : resolve(requestedRaw);
if (!existsSync(source)) {
  console.error(`找不到桌面可执行文件：${source}`);
  process.exit(1);
}

const tempRoot = mkdtempSync(join(tmpdir(), 'mdleaf-filesystem-smoke-'));
const isolatedExe = join(tempRoot, 'mdleaf.exe');
copyFileSync(source, isolatedExe);

function currentSid() {
  return run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  ]);
}

function prepareFiles(caseDir, contents = 'x\n') {
  const first = join(caseDir, 'first.md');
  const second = join(caseDir, 'second.md');
  writeFileSync(first, contents, 'utf8');
  writeFileSync(second, contents, 'utf8');
  return { first, second };
}

function runProbe(caseName, marker, first, second) {
  const result = spawnSync(isolatedExe, ['--smoke-fs', caseName, marker, first, second], {
    cwd: tempRoot,
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error !== undefined) throw result.error;
  const detail = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : '未写入结果标记';
  if (result.status !== 0) {
    throw new Error(`${caseName} 探针失败：${detail}\n${result.stderr.trim()}`);
  }
  if (detail !== 'pass') throw new Error(`${caseName} 探针结果异常：${detail}`);
  console.log(`  ✓ ${caseName}`);
}

async function readOnlyCase() {
  const caseDir = join(tempRoot, 'read-only');
  mkdirSync(caseDir);
  const { first, second } = prepareFiles(caseDir);
  const marker = join(caseDir, 'result.txt');
  chmodSync(second, 0o444);
  try {
    runProbe('read-only', marker, first, second);
  } finally {
    chmodSync(second, 0o666);
  }
}

async function lockedCase() {
  const caseDir = join(tempRoot, 'locked');
  mkdirSync(caseDir);
  const { first, second } = prepareFiles(caseDir);
  const marker = join(caseDir, 'result.txt');
  const ready = join(caseDir, 'locked.ready');
  const release = join(caseDir, 'locked.release');
  const script = [
    "$ErrorActionPreference='Stop'",
    '$stream=[IO.File]::Open($env:MDLEAF_LOCK_PATH,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)',
    "[IO.File]::WriteAllText($env:MDLEAF_LOCK_READY,'locked')",
    'try { while(-not [IO.File]::Exists($env:MDLEAF_LOCK_RELEASE)){ Start-Sleep -Milliseconds 100 } } finally { $stream.Close() }',
  ].join('; ');
  const locker = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    {
      cwd: caseDir,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        MDLEAF_LOCK_PATH: second,
        MDLEAF_LOCK_READY: ready,
        MDLEAF_LOCK_RELEASE: release,
      },
    },
  );
  try {
    if (!(await waitFor(() => existsSync(ready), 15_000))) {
      throw new Error('无法建立允许读但拒绝写/删除的文件占用');
    }
    runProbe('locked', marker, first, second);
  } finally {
    writeFileSync(release, 'release', 'utf8');
    if (!(await waitFor(() => locker.exitCode !== null, 5_000))) locker.kill();
  }
}

async function deniedCase() {
  const caseDir = join(tempRoot, 'denied');
  const deniedDir = join(caseDir, 'denied-dir');
  mkdirSync(deniedDir, { recursive: true });
  const target = join(deniedDir, 'target.md');
  writeFileSync(target, 'x\n', 'utf8');
  const marker = join(caseDir, 'result.txt');
  const sid = currentSid();
  // 只拒绝写入数据/创建文件，保留 READ_CONTROL 等读取权限，模拟可读但无法原子写入的目录。
  const principal = `*${sid}:(OI)(CI)(WD)`;
  run('icacls.exe', [deniedDir, '/deny', principal, '/Q']);
  try {
    runProbe('denied', marker, target, target);
  } finally {
    run('icacls.exe', [deniedDir, '/remove:d', `*${sid}`, '/Q']);
  }
}

try {
  console.log('→ 验证只读、占用和 ACL 拒绝目录');
  await readOnlyCase();
  await lockedCase();
  await deniedCase();
  console.log('Windows 异常文件系统路径冒烟通过');
} finally {
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
