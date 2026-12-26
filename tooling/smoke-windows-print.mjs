/**
 * Windows WebView2 原生打印到 PDF 冒烟。
 *
 * 以 `--smoke-print` 启动真实桌面可执行文件，让前端走生产打印预览与
 * `print_to_pdf` 命令，由 WebView2 静默生成 PDF；随后检查 PDF 头、EOF、大小和
 * 临时文件清理。隐藏窗口运行，不弹出系统打印对话框。
 *
 *   node tooling/smoke-windows-print.mjs
 *   node tooling/smoke-windows-print.mjs --exe D:\path\mdleaf-desktop.exe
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
import { parseFlag } from './lib/windows-smoke.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'win32') {
  console.log('Windows 原生 PDF 打印冒烟仅可在 Windows 上运行，已跳过');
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

const tempRoot = mkdtempSync(join(tmpdir(), 'mdleaf-print-smoke-'));
const isolatedExe = join(tempRoot, 'mdleaf.exe');
const pdfPath = join(tempRoot, 'native-print.pdf');
const markerPath = join(tempRoot, 'print-result.txt');

try {
  copyFileSync(source, isolatedExe);
  console.log('→ 通过 WebView2 生产打印路径生成 PDF');
  const result = spawnSync(isolatedExe, ['--smoke-print', pdfPath, markerPath], {
    cwd: tempRoot,
    encoding: 'utf8',
    timeout: 90_000,
    windowsHide: true,
  });
  if (result.error !== undefined) throw result.error;
  const marker = existsSync(markerPath) ? readFileSync(markerPath, 'utf8').trim() : '';
  if (result.status !== 0 || marker !== 'pass') {
    throw new Error(
      `原生 PDF 打印失败：退出码 ${String(result.status)}，标记 ${marker || '缺失'}\n${result.stderr.trim()}`,
    );
  }
  if (!existsSync(pdfPath)) throw new Error('打印命令成功，但没有生成目标 PDF');
  const size = statSync(pdfPath).size;
  if (size < 1_000) throw new Error(`生成的 PDF 过小：${size} 字节`);
  const pdf = readFileSync(pdfPath);
  if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('目标文件缺少 %PDF- 文件头');
  }
  if (!pdf.subarray(Math.max(0, pdf.length - 1_024)).includes(Buffer.from('%%EOF'))) {
    throw new Error('生成的 PDF 缺少 %%EOF 结束标记');
  }
  const leftovers = readdirSync(tempRoot).filter((name) => name.includes('.partial-'));
  if (leftovers.length > 0) throw new Error(`目标目录残留打印临时文件：${leftovers.join(', ')}`);
  console.log(`Windows 原生 PDF 打印冒烟通过：${size} 字节，文件头/EOF/临时清理均正常`);
} finally {
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
