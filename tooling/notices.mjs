/**
 * 生成 THIRD-PARTY-NOTICES.md：随桌面端 / 便携版分发的第三方组件清单与许可证文本。
 *
 *   node tooling/notices.mjs           # 写入
 *   node tooling/notices.mjs --check   # 只检查是否需要更新
 *
 * 数据来源：
 * - 编辑器生产依赖：`pnpm --filter @mdleaf/editor licenses list --prod --json`
 * - Rust 依赖：`cargo metadata`（桌面端）
 * 发布前运行 `pnpm notices` 重新生成，避免清单与锁定版本漂移。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const target = join(root, 'THIRD-PARTY-NOTICES.md');

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  });
  if (result.status !== 0) {
    console.error(`无法执行 ${command} ${args.join(' ')}\n${result.stderr ?? ''}`);
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

// 直接调用 pnpm 自身入口，避免 Windows 下 .cmd 与参数转义问题
function runPnpm(args) {
  const cli = process.env.npm_execpath;
  if (cli !== undefined) {
    if (/\.(?:c?js|mjs)$/u.test(cli)) return run(process.execPath, [cli, ...args]);
    return run(cli, args);
  }
  if (process.platform === 'win32') {
    return run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', ['pnpm', ...args].join(' ')]);
  }
  return run('pnpm', args);
}

const jsLicenses = JSON.parse(
  runPnpm(['--filter', '@mdleaf/editor', 'licenses', 'list', '--prod', '--json']),
);

// 桌面端仅分发 Windows 构建，固定按 Windows 目标筛选依赖，保证 Linux/Windows 生成结果一致
const WINDOWS_TARGET = 'x86_64-pc-windows-msvc';
run('cargo', [
  'fetch',
  '--locked',
  '--manifest-path',
  'apps/desktop/src-tauri/Cargo.toml',
  '--target',
  WINDOWS_TARGET,
]);
const cargoMetadata = JSON.parse(
  run('cargo', [
    'metadata',
    '--format-version',
    '1',
    '--filter-platform',
    WINDOWS_TARGET,
    '--manifest-path',
    'apps/desktop/src-tauri/Cargo.toml',
  ]),
);

const LICENSE_FILES = /^(?:licen[cs]e|copying|notice|copyright)(?:[-._][^/]*)?$/iu;
const TEXT_LIMIT = 256 * 1024;

const textCache = new Map();
const seenTexts = new Set();

function licenseTexts(dir) {
  if (textCache.has(dir)) return textCache.get(dir);
  const texts = [];
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    // 目录不可读时留空，清单仍会列出包名与 SPDX
  }
  for (const entry of entries) {
    if (!entry.isFile() || !LICENSE_FILES.test(entry.name)) continue;
    const file = join(dir, entry.name);
    let text = '';
    try {
      // 统一换行符，保证不同平台 / autocrlf 设置下生成结果一致
      text = readFileSync(file, 'utf8').replace(/\r\n/gu, '\n').trim();
    } catch {
      continue;
    }
    if (text === '' || text.length > TEXT_LIMIT) continue;
    texts.push({ file: entry.name, text });
  }
  texts.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  textCache.set(dir, texts);
  return texts;
}

/** 文本完全相同只打印一次，其余条目引用首次出现的位置 */
const textAnchor = new Map();
let anchorCounter = 0;

function licenseBlock(texts) {
  if (texts.length === 0) return '';
  let out = '';
  for (const { file, text } of texts) {
    const key = text;
    if (seenTexts.has(key)) {
      const anchor = textAnchor.get(key);
      out += `\n许可证文本与上文 [${anchor}](#${anchor}) 相同（\`${file}\`）。\n`;
      continue;
    }
    seenTexts.add(key);
    anchorCounter += 1;
    const anchor = `text-${anchorCounter}`;
    textAnchor.set(key, anchor);
    out += `\n<a id="${anchor}"></a>\n\n\`\`\`text\n${text}\n\`\`\`\n`;
  }
  return out;
}

const lines = [];
lines.push('# 第三方组件与许可证');
lines.push('');
lines.push('Mdleaf 本体以 MIT 许可证开源发布（见 [LICENSE](LICENSE)）。');
lines.push('本文件列出随 Windows 桌面端与便携版一起分发的第三方组件及其许可证文本，');
lines.push('由 `node tooling/notices.mjs` 生成，请勿手工修改。');
lines.push('');

function section(title, entries) {
  lines.push(`## ${title}`);
  lines.push('');
  lines.push(`共 ${entries.length} 个组件。`);
  lines.push('');
  const sorted = [...entries].sort((a, b) => {
    const left = `${a.name}@${a.version}`;
    const right = `${b.name}@${b.version}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  for (const entry of sorted) {
    const texts = licenseTexts(entry.dir);
    lines.push(`### ${entry.name} ${entry.version}`);
    lines.push('');
    lines.push(`许可证：${entry.license === '' ? '见下方文本' : entry.license}`);
    if (entry.homepage !== '') lines.push(`\n主页：${entry.homepage}`);
    const block = licenseBlock(texts);
    if (block === '') lines.push('\n未在包内找到许可证文件。');
    else lines.push(block);
    lines.push('');
  }
}

/** 从包自带 package.json 读取 SPDX 声明，避免不同平台 pnpm 许可证推断结果不一致 */
function packageLicense(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (typeof pkg.license === 'string') return pkg.license.trim();
    if (Array.isArray(pkg.licenses)) {
      return pkg.licenses
        .map((item) => (typeof item?.type === 'string' ? item.type.trim() : ''))
        .filter((item) => item !== '')
        .join(' OR ');
    }
  } catch {
    /* 读取失败时按“见下方文本”处理 */
  }
  return '';
}

const jsEntries = [];
const seenJs = new Set();
for (const packages of Object.values(jsLicenses)) {
  for (const pkg of packages) {
    for (const [index, version] of pkg.versions.entries()) {
      const dir = pkg.paths[index] ?? pkg.paths[0];
      const key = `${pkg.name}@${version}`;
      if (seenJs.has(key)) continue;
      seenJs.add(key);
      jsEntries.push({
        name: pkg.name,
        version,
        license: packageLicense(dir),
        homepage: pkg.homepage ?? '',
        dir,
      });
    }
  }
}

const workspaceDir = resolve(root, 'apps/desktop/src-tauri');
const rustEntries = cargoMetadata.packages
  .filter((pkg) => dirname(pkg.manifest_path) !== workspaceDir)
  .map((pkg) => ({
    name: pkg.name,
    version: pkg.version,
    license: pkg.license ?? '',
    homepage: pkg.repository ?? '',
    dir: dirname(pkg.manifest_path),
  }));

section('JavaScript / TypeScript 运行时依赖', jsEntries);
section('Rust 依赖', rustEntries);

const output = `${lines.join('\n').trimEnd()}\n`;

if (checkOnly) {
  const current = existsSync(target) ? readFileSync(target, 'utf8').replace(/\r\n/gu, '\n') : '';
  if (current !== output) {
    const currentLines = current.split('\n');
    const outputLines = output.split('\n');
    let firstDiff = 0;
    while (
      firstDiff < currentLines.length &&
      firstDiff < outputLines.length &&
      currentLines[firstDiff] === outputLines[firstDiff]
    ) {
      firstDiff += 1;
    }
    console.error('THIRD-PARTY-NOTICES.md 已过期，运行 node tooling/notices.mjs 重新生成。');
    console.error(
      `  当前 ${currentLines.length} 行 / 生成 ${outputLines.length} 行；JS ${jsEntries.length} / Rust ${rustEntries.length}`,
    );
    console.error(`  首个差异行 ${firstDiff + 1}:`);
    console.error(`    当前: ${JSON.stringify(currentLines[firstDiff] ?? '<EOF>').slice(0, 200)}`);
    console.error(`    生成: ${JSON.stringify(outputLines[firstDiff] ?? '<EOF>').slice(0, 200)}`);
    process.exit(1);
  }
  console.log('THIRD-PARTY-NOTICES.md 是最新的');
} else {
  writeFileSync(target, output);
  console.log(
    `已生成 THIRD-PARTY-NOTICES.md（${jsEntries.length} 个 JS 包，${rustEntries.length} 个 Rust crate，${(output.length / 1024).toFixed(0)} KB）`,
  );
}
