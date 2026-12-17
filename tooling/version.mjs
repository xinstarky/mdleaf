/**
 * 版本号单一来源：根 package.json 的 version。
 * 其余位置由本脚本同步，CI 用 --check 防止漂移。
 *
 *   node tooling/version.mjs           # 写入
 *   node tooling/version.mjs --check   # 只检查
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

const jsonFiles = [
  'apps/desktop/package.json',
  'apps/desktop/src-tauri/tauri.conf.json',
  'apps/editor/package.json',
  'packages/cli/package.json',
  'packages/core/package.json',
  'packages/plugins/package.json',
  'tooling/license-server/package.json',
  'tooling/test-utils/package.json',
];

/** @type {{ path: string; pattern: RegExp; versionOf: (groups: string[]) => string; format: (version: string, groups: string[]) => string }[]} */
const textFiles = [
  {
    path: 'apps/desktop/src-tauri/Cargo.toml',
    pattern: /^version = "([^"]*)"/mu,
    versionOf: (groups) => groups[0] ?? '',
    format: (version) => `version = "${version}"`,
  },
  {
    path: 'apps/desktop/src-tauri/Cargo.lock',
    pattern: /(name = "mdleaf-desktop"\r?\nversion = ")([^"]*)(")/u,
    versionOf: (groups) => groups[1] ?? '',
    format: (version, groups) => `${groups[0] ?? ''}${version}${groups[2] ?? ''}`,
  },
  {
    path: 'packages/cli/src/index.ts',
    pattern: /export const VERSION = '([^']*)';/u,
    versionOf: (groups) => groups[0] ?? '',
    format: (version) => `export const VERSION = '${version}';`,
  },
  {
    path: 'README.md',
    pattern: /当前版本：\*\*v([^*]+)\*\*/u,
    versionOf: (groups) => groups[0] ?? '',
    format: (version) => `当前版本：**v${version}**`,
  },
  {
    path: 'README.en.md',
    pattern: /Current version: \*\*v([^*]+)\*\*/u,
    versionOf: (groups) => groups[0] ?? '',
    format: (version) => `Current version: **v${version}**`,
  },
];

const expected = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
if (typeof expected !== 'string' || expected === '') {
  throw new Error('根 package.json 缺少 version');
}

const mismatches = [];

// 只替换 version 字段本身，避免 JSON.parse/stringify 重排数组与缩进，
// 否则每次 version:sync 后都要额外跑一遍 Biome。
const JSON_VERSION = /("version"\s*:\s*")([^"]*)(")/u;

for (const file of jsonFiles) {
  const full = join(root, file);
  const source = readFileSync(full, 'utf8');
  const match = JSON_VERSION.exec(source);
  if (match === null) {
    mismatches.push(`${file}: 找不到 version 字段`);
    continue;
  }
  const current = match[2] ?? '';
  if (current === expected) continue;
  mismatches.push(`${file}: ${current}`);
  if (!checkOnly) {
    writeFileSync(
      full,
      source.replace(
        JSON_VERSION,
        (_match, prefix, _version, suffix) => `${prefix}${expected}${suffix}`,
      ),
    );
  }
}

for (const file of textFiles) {
  const full = join(root, file.path);
  const source = readFileSync(full, 'utf8');
  const match = file.pattern.exec(source);
  if (match === null) {
    mismatches.push(`${file.path}: 找不到版本字段`);
    continue;
  }
  const groups = match.slice(1);
  const current = file.versionOf(groups);
  if (current === expected) continue;
  mismatches.push(`${file.path}: ${current}`);
  if (!checkOnly) {
    const groupCount = match.length - 1;
    writeFileSync(
      full,
      source.replace(file.pattern, (_match, ...rest) =>
        file.format(expected, rest.slice(0, groupCount)),
      ),
    );
  }
}

if (mismatches.length === 0) {
  console.log(`版本号一致：${expected}`);
  process.exit(0);
}

if (checkOnly) {
  console.error(`版本号不一致（期望 ${expected}）：`);
  for (const line of mismatches) console.error(`  ${line}`);
  console.error('运行 pnpm version:sync 修复。');
  process.exit(1);
}

console.log(`已同步 ${mismatches.length} 处到 ${expected}`);
