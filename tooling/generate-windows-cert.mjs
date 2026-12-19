#!/usr/bin/env node
/**
 * 生成本地自签名 Windows 代码签名证书（仅用于在尚未取得 CA 证书/云签名前
 * 让流水线完整执行签名；自签名证书不受 Windows 默认信任，不能消除 SmartScreen 警告）。
 *
 * 用法:
 *   node tooling/generate-windows-cert.mjs
 *
 * 输出（均位于 %USERPROFILE%\.config\mdleaf\，不进入仓库）:
 *   - windows-signing.pfx            PKCS#12 证书与私钥
 *   - windows-signing-cert.pem       公开证书（用于展示/核验指纹）
 *   - windows-signing-password.txt   导出密码（与 PFX 同目录保存）
 *
 * 已有 PFX 时拒绝覆盖。取得正式 OV/EV 证书或 Azure Trusted Signing 账号后，
 * 设置 MDLEAF_SIGN_PFX / MDLEAF_SIGN_PFX_PASSWORD（或 MDLEAF_SIGN_CERT_THUMBPRINT）
 * 即可替换，无需修改脚本。
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const configDir = join(homedir(), '.config', 'mdleaf');
const pfxPath = join(configDir, 'windows-signing.pfx');
const certPath = join(configDir, 'windows-signing-cert.pem');
const passwordPath = join(configDir, 'windows-signing-password.txt');

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('用法: node tooling/generate-windows-cert.mjs');
  process.exit(0);
}
if (existsSync(pfxPath)) {
  console.error(`错误: 已存在签名证书 ${pfxPath}，拒绝覆盖（如需重建请先手动备份并删除）。`);
  process.exit(1);
}

const tempKeyPath = join(configDir, `.windows-signing-key-${process.pid}.pem`);
const password = randomBytes(24).toString('hex');
mkdirSync(configDir, { recursive: true });

function runOpenSsl(args) {
  const result = spawnSync('openssl', args, { encoding: 'utf8' });
  if (result.error !== undefined) {
    console.error(`无法执行 openssl：${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    process.exit(result.status ?? 1);
  }
}

try {
  runOpenSsl([
    'req',
    '-x509',
    '-newkey',
    'rsa:3072',
    '-nodes',
    '-sha256',
    '-days',
    '1095',
    '-keyout',
    tempKeyPath,
    '-out',
    certPath,
    '-subj',
    '/CN=Mdleaf (Self-Signed Code Signing)/O=Mdleaf',
    '-addext',
    'basicConstraints=critical,CA:FALSE',
    '-addext',
    'keyUsage=critical,digitalSignature',
    '-addext',
    'extendedKeyUsage=codeSigning',
  ]);
  runOpenSsl([
    'pkcs12',
    '-export',
    '-out',
    pfxPath,
    '-inkey',
    tempKeyPath,
    '-in',
    certPath,
    '-passout',
    `pass:${password}`,
  ]);
  writeFileSync(passwordPath, `${password}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(passwordPath, 0o600);
    chmodSync(pfxPath, 0o600);
  } catch {
    // Windows 上可能不支持 POSIX 权限位
  }
  const cert = readFileSync(certPath, 'utf8');
  const check = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($env:CERT_PATH); Write-Output $c.Thumbprint',
    ],
    { encoding: 'utf8', env: { ...process.env, CERT_PATH: certPath } },
  );
  const thumbprint = (check.stdout ?? '').trim();
  console.log(
    `已生成自签名代码签名证书:\n  证书: ${certPath}\n  PFX:  ${pfxPath}\n  密码: ${passwordPath}`,
  );
  if (thumbprint !== '') console.log(`  SHA-1 指纹: ${thumbprint}`);
  console.log('\n注意：自签名证书不受 Windows 默认信任，无法消除 SmartScreen 警告；');
  console.log('请仅用于本地发布流水线验证，正式分发前替换为受信任的 OV/EV 证书或云签名。');
  if (!cert.includes('BEGIN CERTIFICATE')) {
    console.error('生成的证书文件内容异常');
    process.exit(1);
  }
} finally {
  rmSync(tempKeyPath, { force: true });
}
