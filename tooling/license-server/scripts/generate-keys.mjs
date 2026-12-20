#!/usr/bin/env node
/**
 * 生成 Mdleaf 授权签名密钥对（EC P-256），并可选同步公钥到客户端配置。
 *
 * 用法:
 *   node tooling/license-server/scripts/generate-keys.mjs [--force] [--sync-client]
 *     [--keys-dir <dir>] [--config <path>]
 *
 * 默认:
 *   - 私钥写入 ~/.config/mdleaf/license-keys/private.pem（权限 0600），公钥写入同目录 public.pem；
 *   - 拒绝把密钥写进仓库目录内（与更新签名私钥保持一致），避免随仓库/备份外泄；
 *   - --sync-client 将公钥写入 apps/editor/src/license/license-config.ts 的 PRODUCTION_LICENSE_PUBLIC_KEY 常量（兼容旧版 LICENSE_PUBLIC_KEY 常量）。
 *   - 若私钥已存在且未传 --force：单独运行时拒绝覆盖；带 --sync-client 时使用现有私钥同步公钥。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exportPublicKeyPem, loadPrivateKeyFromFile, writeKeyPair } from '../src/keys.ts';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(scriptDir, '..');
const repoRoot = resolve(packageDir, '../..');
const defaultKeysDir = join(homedir(), '.config', 'mdleaf', 'license-keys');
const defaultConfigPath = resolve(repoRoot, 'apps/editor/src/license/license-config.ts');

function isInsideRepo(target) {
  const rel = relative(repoRoot, resolve(target));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

const USAGE = `Mdleaf 授权签名密钥生成工具

用法:
  node tooling/license-server/scripts/generate-keys.mjs [选项]

选项:
  --force              私钥已存在时覆盖重新生成（会令旧公钥签发的令牌全部失效）
  --sync-client        将公钥写入客户端配置文件的 PRODUCTION_LICENSE_PUBLIC_KEY 常量（兼容旧版 LICENSE_PUBLIC_KEY）
  --keys-dir <dir>     密钥输出目录（默认 ~/.config/mdleaf/license-keys，禁止位于仓库内）
  --config <path>      客户端配置文件路径（默认 apps/editor/src/license/license-config.ts）
  -h, --help           显示本帮助
`;

function main() {
  let values;
  try {
    const parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: false,
      options: {
        force: { type: 'boolean' },
        'sync-client': { type: 'boolean' },
        'keys-dir': { type: 'string' },
        config: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
    values = parsed.values;
  } catch (error) {
    console.error(`错误: ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exit(1);
  }

  if (values.help === true) {
    console.log(USAGE);
    return;
  }

  const force = values.force === true;
  const syncClient = values['sync-client'] === true;
  const keysDir = resolve(process.cwd(), values['keys-dir'] ?? defaultKeysDir);
  if (isInsideRepo(keysDir)) {
    console.error(
      `错误: 授权签名密钥禁止写入仓库目录内: ${keysDir}\n请使用默认目录 ~/.config/mdleaf/license-keys 或仓库外的安全路径。`,
    );
    process.exit(1);
  }
  const privateKeyPath = join(keysDir, 'private.pem');

  let publicKeyPem;
  if (existsSync(privateKeyPath)) {
    if (force) {
      const written = writeKeyPair(privateKeyPath, { force: true });
      publicKeyPem = written.publicKeyPem;
      console.log(
        `已重新生成密钥对:\n  私钥: ${written.privateKeyPath} (权限 0600)\n  公钥: ${written.publicKeyPath}`,
      );
    } else if (syncClient) {
      publicKeyPem = exportPublicKeyPem(loadPrivateKeyFromFile(privateKeyPath));
      console.log(`私钥已存在，使用现有密钥导出公钥: ${privateKeyPath}`);
    } else {
      console.error(`错误: 私钥已存在，拒绝覆盖: ${privateKeyPath}（如需覆盖请加 --force）`);
      process.exit(1);
    }
  } else {
    const written = writeKeyPair(privateKeyPath, { force: false });
    publicKeyPem = written.publicKeyPem;
    console.log(
      `已生成密钥对:\n  私钥: ${written.privateKeyPath} (权限 0600)\n  公钥: ${written.publicKeyPath}`,
    );
  }

  console.log('\nSPKI 公钥 PEM（需配置到客户端 PRODUCTION_LICENSE_PUBLIC_KEY）：\n');
  console.log(publicKeyPem);

  if (!syncClient) return;

  const configPath = resolve(process.cwd(), values.config ?? defaultConfigPath);
  if (!existsSync(configPath)) {
    console.log(
      `提示: 未找到客户端配置文件 ${configPath}，未写入公钥。请手动将上面的公钥填入 PRODUCTION_LICENSE_PUBLIC_KEY（旧格式为 LICENSE_PUBLIC_KEY），或待该文件创建后重新运行 --sync-client。`,
    );
    return;
  }
  const source = readFileSync(configPath, 'utf8');
  // 客户端配置中的公钥常量既可能是多行写法（= 后换行缩进字面量），也可能是单行写法；
  // 匹配到后统一用 JSON.stringify 生成单行字符串字面量写回，其余内容保持不变。
  const literal = '(?:\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*"|`(?:[^`\\\\]|\\\\.)*`)';
  const assignmentTail = `[ \\t]*=[ \\t]*(?:\\r?\\n[ \\t]*)?${literal}[ \\t]*;[ \\t]*\\r?$`;
  const candidates = [
    {
      pattern: new RegExp(
        `^([ \\t]*)const[ \\t]+PRODUCTION_LICENSE_PUBLIC_KEY${assignmentTail}`,
        'm',
      ),
      replacement: (indent) =>
        `${indent}const PRODUCTION_LICENSE_PUBLIC_KEY = ${JSON.stringify(publicKeyPem)};`,
    },
    {
      pattern: new RegExp(
        `^([ \\t]*)export[ \\t]+const[ \\t]+LICENSE_PUBLIC_KEY${assignmentTail}`,
        'm',
      ),
      replacement: (indent) =>
        `${indent}export const LICENSE_PUBLIC_KEY = ${JSON.stringify(publicKeyPem)};`,
    },
  ];
  let updated = null;
  for (const candidate of candidates) {
    if (candidate.pattern.test(source)) {
      updated = source.replace(candidate.pattern, (_match, indent) =>
        candidate.replacement(String(indent)),
      );
      break;
    }
  }
  if (updated === null) {
    console.error(
      `错误: 在 ${configPath} 中未找到 "const PRODUCTION_LICENSE_PUBLIC_KEY = <字符串字面量>;"（或旧格式 "export const LICENSE_PUBLIC_KEY = <字符串字面量>;"）行，未修改文件。`,
    );
    process.exit(1);
  }
  writeFileSync(configPath, updated, 'utf8');
  console.log(`已同步公钥到 ${configPath}`);
}

try {
  main();
} catch (error) {
  console.error(`错误: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
