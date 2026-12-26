/**
 * Windows 窗口状态跨重启冒烟。
 *
 * 三次启动真实桌面可执行文件：第一次设置普通尺寸/位置并退出；第二次验证恢复并
 * 最大化后退出；第三次验证最大化恢复，再取消最大化核对原始普通几何。测试通过
 * `--smoke-window-state` 使用临时目录中的独立状态文件，不读写用户真实窗口状态。
 *
 *   node tooling/smoke-windows-window-state.mjs
 *   node tooling/smoke-windows-window-state.mjs --exe D:\path\mdleaf-desktop.exe
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlag } from './lib/windows-smoke.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'win32') {
  console.log('Windows 窗口状态冒烟仅可在 Windows 上运行，已跳过');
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

const tempRoot = mkdtempSync(join(tmpdir(), 'mdleaf-window-state-smoke-'));
const isolatedExe = join(tempRoot, 'mdleaf.exe');
copyFileSync(source, isolatedExe);

function runStage(mode) {
  const marker = join(tempRoot, 'window-state-result.json');
  if (existsSync(marker)) rmSync(marker);
  const result = spawnSync(isolatedExe, ['--smoke-window-state', mode, marker], {
    cwd: tempRoot,
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error !== undefined) throw result.error;
  if (!existsSync(marker)) {
    throw new Error(`${mode} 未写结果：退出码 ${String(result.status)} ${result.stderr.trim()}`);
  }
  const report = JSON.parse(readFileSync(marker, 'utf8'));
  if (result.status !== 0 || report.pass !== true) {
    throw new Error(`${mode} 失败：${JSON.stringify(report)}`);
  }
  console.log(`  ✓ ${mode}`);
}

try {
  console.log('→ 验证普通几何、最大化与重启恢复');
  runStage('setup-normal');
  const stateFile = join(tempRoot, 'window-state-result.window-state.json');
  if (!existsSync(stateFile)) throw new Error('应用退出后没有写入隔离窗口状态文件');
  runStage('maximize');
  runStage('verify-maximized');
  console.log('Windows 窗口状态跨重启冒烟通过');
} finally {
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
