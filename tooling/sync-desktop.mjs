/**
 * 把 Tauri 的 release 可执行文件同步到仓库根目录的 mdleaf.exe。
 * 根目录的启动器在 .gitignore 里，只作为本机开发/便携启动用。
 *
 *   node tooling/sync-desktop.mjs
 */
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'apps/desktop/src-tauri/target/release/mdleaf-desktop.exe');
const target = join(root, 'mdleaf.exe');

if (!existsSync(source)) {
  console.error('找不到 release 可执行文件，请先运行 pnpm desktop:build');
  process.exit(1);
}

if (existsSync(target) && statSync(target).mtimeMs >= statSync(source).mtimeMs) {
  console.log('根目录 mdleaf.exe 已是最新');
  process.exit(0);
}

try {
  copyFileSync(source, target);
} catch (error) {
  if (error.code === 'EBUSY' || error.code === 'EPERM') {
    console.error('根目录 mdleaf.exe 正在运行，请先关闭应用再重试');
  } else {
    console.error(`同步 mdleaf.exe 失败：${error.message}`);
  }
  process.exit(1);
}

console.log(`已同步 mdleaf.exe（${statSync(target).size} 字节）`);
