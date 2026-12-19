#!/usr/bin/env node
/**
 * 生成 Mdleaf 更新清单离线签名密钥对（ECDSA P-256）并同步公钥到桌面端源码。
 *
 * 用法:
 *   node tooling/generate-update-keys.mjs [--force] [--key <path>] [--public-key <path>]
 *
 * 默认:
 *   - 私钥写入 %USERPROFILE%\.config\mdleaf\update-signing-key.pem（权限 0600，绝不进仓库）；
 *   - 公钥写入 apps/desktop/src-tauri/update-public-key.pem（提交到仓库，客户端与发布脚本共用）。
 *   - 私钥已存在且未传 --force 时拒绝覆盖，仅重新导出并同步公钥。
 *
 * 注意：私钥只保存在本机配置目录，请自行离线备份。丢失私钥后无法再用旧公钥签名，
 * 必须先用旧私钥签发包含新公钥的新版本客户端才能轮换密钥。
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultKeyPath = join(homedir(), '.config', 'mdleaf', 'update-signing-key.pem');
const defaultPublicKeyPath = join(root, 'apps/desktop/src-tauri/update-public-key.pem');

function fail(message) {
  console.error(`错误: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { force: false, key: defaultKeyPath, publicKey: defaultPublicKeyPath };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--force') {
      options.force = true;
    } else if (arg === '--key' || arg === '--public-key') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) fail(`${arg} 需要一个路径参数`);
      if (arg === '--key') options.key = resolve(value);
      else options.publicKey = resolve(value);
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        '用法: node tooling/generate-update-keys.mjs [--force] [--key <path>] [--public-key <path>]',
      );
      process.exit(0);
    } else {
      fail(`未知参数: ${arg}`);
    }
  }
  return options;
}

function exportPublicKeyPem(privateKey) {
  return createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
}

function assertOutsideRepo(path, label) {
  const rel = relative(root, path);
  if (!rel.startsWith('..') && !isAbsolute(rel)) {
    fail(`${label} 不能放在仓库目录内：${path}`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const privateKeyPath = resolve(options.key);
  const publicKeyPath = resolve(options.publicKey);
  assertOutsideRepo(privateKeyPath, '私钥路径');

  let publicKeyPem;
  if (existsSync(privateKeyPath) && !options.force) {
    const privateKey = createPrivateKey(readFileSync(privateKeyPath, 'utf8'));
    const details = privateKey.asymmetricKeyDetails;
    if (privateKey.asymmetricKeyType !== 'ec' || details?.namedCurve !== 'prime256v1') {
      fail(`现有私钥不是 EC P-256（prime256v1）密钥：${privateKeyPath}`);
    }
    publicKeyPem = exportPublicKeyPem(privateKey);
    console.log(`私钥已存在，使用现有密钥导出公钥: ${privateKeyPath}`);
  } else {
    if (existsSync(privateKeyPath) && options.force) {
      console.log(`--force：覆盖现有私钥 ${privateKeyPath}`);
    }
    const pair = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    mkdirSync(dirname(privateKeyPath), { recursive: true });
    writeFileSync(privateKeyPath, pair.privateKey, { encoding: 'utf8', mode: 0o600 });
    try {
      chmodSync(privateKeyPath, 0o600);
    } catch {
      // Windows 上可能不支持 POSIX 权限位
    }
    publicKeyPem = pair.publicKey;
    console.log(`已生成更新签名密钥对:\n  私钥: ${privateKeyPath}\n  公钥: ${publicKeyPath}`);
  }

  mkdirSync(dirname(publicKeyPath), { recursive: true });
  writeFileSync(publicKeyPath, publicKeyPem, 'utf8');
  console.log(`已写入客户端公钥: ${publicKeyPath}`);
  console.log('\n请妥善离线备份私钥；发布更新清单时脚本会自动使用它。');
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
