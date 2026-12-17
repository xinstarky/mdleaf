#!/usr/bin/env node
/**
 * 生成 Mdleaf 授权签名密钥对（EC P-256），并可选同步公钥到客户端配置。
 *
 * 用法:
 *   node tooling/license-server/scripts/generate-keys.mjs [--force] [--sync-client]
 *     [--keys-dir <dir>] [--config <path>]
 *
 * 默认:
 *   - 私钥写入 tooling/license-server/keys/private.pem（权限 0600），公钥写入同目录 public.pem；
 *   - --sync-client 将公钥写入 apps/editor/src/license-config.ts 的 LICENSE_PUBLIC_KEY 常量。
 *   - 若私钥已存在且未传 --force：单独运行时拒绝覆盖；带 --sync-client 时使用现有私钥同步公钥。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exportPublicKeyPem, loadPrivateKeyFromFile, writeKeyPair } from '../src/keys.ts';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(scriptDir, '..');
const repoRoot = resolve(packageDir, '../..');
const defaultKeysDir = join(packageDir, 'keys');
const defaultConfigPath = resolve(repoRoot, 'apps/editor/src/license-config.ts');

const USAGE = `Mdleaf 授权签名密钥生成工具

用法:
  node tooling/license-server/scripts/generate-keys.mjs [选项]

选项:
  --force              私钥已存在时覆盖重新生成（会令旧公钥签发的令牌全部失效）
  --sync-client        将公钥写入客户端配置文件的 LICENSE_PUBLIC_KEY 常量
  --keys-dir <dir>     密钥输出目录（默认 tooling/license-server/keys）
  --config <path>      客户端配置文件路径（默认 apps/editor/src/license-config.ts）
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

  console.log('\nSPKI 公钥 PEM（需配置到客户端 LICENSE_PUBLIC_KEY）：\n');
  console.log(publicKeyPem);

  if (!syncClient) return;

  const configPath = resolve(process.cwd(), values.config ?? defaultConfigPath);
  if (!existsSync(configPath)) {
    console.log(
      `提示: 未找到客户端配置文件 ${configPath}，未写入公钥。请手动将上面的公钥填入 LICENSE_PUBLIC_KEY，或待该文件创建后重新运行 --sync-client。`,
    );
    return;
  }
  const source = readFileSync(configPath, 'utf8');
  const pattern =
    /^export const LICENSE_PUBLIC_KEY\s*=\s*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)\s*;\s*$/m;
  if (!pattern.test(source)) {
    console.error(
      `错误: 在 ${configPath} 中未找到 "export const LICENSE_PUBLIC_KEY = ...;" 行，未修改文件。`,
    );
    process.exit(1);
  }
  const replacement = `export const LICENSE_PUBLIC_KEY = ${JSON.stringify(publicKeyPem)};`;
  const updated = source.replace(pattern, () => replacement);
  writeFileSync(configPath, updated, 'utf8');
  console.log(`已同步公钥到 ${configPath}`);
}

try {
  main();
} catch (error) {
  console.error(`错误: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
