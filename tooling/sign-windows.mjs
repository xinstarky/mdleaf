#!/usr/bin/env node
/**
 * 使用 signtool 对 Windows 产物做 Authenticode 签名并校验结果。
 * 由 Tauri 的 bundle.windows.signCommand 在打包可执行文件与 NSIS 安装包时自动调用，
 * 也可手动运行：node tooling/sign-windows.mjs <file.exe>
 *
 * 签名凭据（按优先级）：
 *   1. MDLEAF_SIGN_CERT_THUMBPRINT：使用 Windows 证书存储中的证书（可选 MDLEAF_SIGN_MACHINE_STORE=1 指定机器存储）；
 *   2. MDLEAF_SIGN_PFX + MDLEAF_SIGN_PFX_PASSWORD（或 MDLEAF_SIGN_PFX_PASSWORD_FILE）：
 *      PKCS#12 证书；未设置时默认使用 %USERPROFILE%\.config\mdleaf\windows-signing.pfx
 *      与同目录 windows-signing-password.txt（由 tooling/generate-windows-cert.mjs 生成）。
 *   3. 未找到任何凭据时：MDLEAF_REQUIRE_SIGNING=1 则失败，否则跳过签名（仅供本地开发构建）。
 *
 * 其他环境变量：
 *   MDLEAF_SIGNTOOL                 显式指定 signtool.exe 路径
 *   MDLEAF_SIGN_TIMESTAMP_URL       RFC 3161 时间戳地址，默认 http://timestamp.digicert.com
 *   MDLEAF_SIGN_CERT_PEM            未受信任证书（例如自签名证书）的 PEM 路径，用于核对签名者指纹
 */
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

const configDir = join(homedir(), '.config', 'mdleaf');
const DEFAULT_PFX = join(configDir, 'windows-signing.pfx');
const DEFAULT_PASSWORD_FILE = join(configDir, 'windows-signing-password.txt');
const DEFAULT_CERT_PEM = join(configDir, 'windows-signing-cert.pem');
const DEFAULT_TIMESTAMP_URL = 'http://timestamp.digicert.com';

function fail(message) {
  console.error(`错误: ${message}`);
  process.exit(1);
}

function normalizeThumbprint(value) {
  return value.replace(/[^0-9A-Fa-f]/gu, '').toUpperCase();
}

function findSigntool() {
  const explicit = process.env.MDLEAF_SIGNTOOL?.trim();
  if (explicit !== undefined && explicit !== '') {
    if (!existsSync(explicit)) fail(`MDLEAF_SIGNTOOL 指向的文件不存在：${explicit}`);
    return explicit;
  }
  const fromPath = spawnSync('where', ['signtool.exe'], { encoding: 'utf8' });
  if (fromPath.status === 0) {
    const first = (fromPath.stdout ?? '')
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line !== '');
    if (first !== undefined && existsSync(first)) return first;
  }
  const roots = [
    process.env['ProgramFiles(x86)'],
    process.env.ProgramFiles,
    'C:\\Program Files (x86)',
    'C:\\Program Files',
  ].filter((value) => typeof value === 'string' && value !== '');
  for (const root of roots) {
    const binDir = join(root, 'Windows Kits', '10', 'bin');
    if (!existsSync(binDir)) continue;
    const versions = readdirSync(binDir)
      .filter((name) => /^\d+\.\d+\.\d+\.\d+$/u.test(name))
      .sort((left, right) => right.localeCompare(left, 'en', { numeric: true }));
    for (const version of versions) {
      const candidate = join(binDir, version, 'x64', 'signtool.exe');
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function resolveSigningConfig() {
  const thumbprint = process.env.MDLEAF_SIGN_CERT_THUMBPRINT?.trim();
  if (thumbprint !== undefined && thumbprint !== '') {
    return {
      type: 'store',
      thumbprint: normalizeThumbprint(thumbprint),
      machineStore: process.env.MDLEAF_SIGN_MACHINE_STORE === '1',
    };
  }
  const pfxPath = process.env.MDLEAF_SIGN_PFX?.trim() || DEFAULT_PFX;
  if (!existsSync(pfxPath)) return null;
  let password = process.env.MDLEAF_SIGN_PFX_PASSWORD;
  if (password === undefined) {
    const passwordFile = process.env.MDLEAF_SIGN_PFX_PASSWORD_FILE?.trim() || DEFAULT_PASSWORD_FILE;
    password = existsSync(passwordFile) ? readFileSync(passwordFile, 'utf8').trim() : '';
  }
  return { type: 'pfx', pfxPath, password };
}

// 隔离 PowerShell 7 模块路径，避免 Windows PowerShell 5.1 加载安全模块时类型数据冲突
const WINDOWS_POWERSHELL_MODULES = 'C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules';

function powershellEnv(extra) {
  return { ...process.env, PSModulePath: WINDOWS_POWERSHELL_MODULES, ...extra };
}

function pfxCertificateThumbprint(pfxPath, password) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($env:MDLEAF_PFX_PATH, $env:MDLEAF_PFX_PASSWORD); Write-Output $c.Thumbprint',
    ],
    {
      encoding: 'utf8',
      env: powershellEnv({ MDLEAF_PFX_PATH: pfxPath, MDLEAF_PFX_PASSWORD: password }),
    },
  );
  if (result.status !== 0) return null;
  const value = normalizeThumbprint(result.stdout.trim());
  return value === '' ? null : value;
}

function expectedSignerThumbprint(config) {
  if (config.type === 'store') return config.thumbprint;
  const certPemPath = process.env.MDLEAF_SIGN_CERT_PEM?.trim() || DEFAULT_CERT_PEM;
  if (existsSync(certPemPath)) {
    try {
      return normalizeThumbprint(new X509Certificate(readFileSync(certPemPath)).fingerprint);
    } catch {
      /* 回退到从 PFX 读取 */
    }
  }
  return pfxCertificateThumbprint(config.pfxPath, config.password);
}

function readAuthenticodeStatus(file) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$s = Get-AuthenticodeSignature -LiteralPath $env:MDLEAF_SIGN_TARGET; $thumb = if ($s.SignerCertificate) { $s.SignerCertificate.Thumbprint } else { '' }; [Console]::Out.Write((@{ Status = $s.Status.ToString(); Thumbprint = $thumb; Message = $s.StatusMessage } | ConvertTo-Json -Compress))",
    ],
    { encoding: 'utf8', env: powershellEnv({ MDLEAF_SIGN_TARGET: file }) },
  );
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

function verifyTarget(target, config, signtool) {
  // 1) 优先按默认信任策略验证（受信任证书应通过）
  const verifyResult = spawnSync(signtool, ['verify', '/pa', '/fd', 'sha256', target], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  });
  if (verifyResult.status === 0) return;

  // 2) 系统不信任证书链时，核对签名状态与签名者指纹，接受与本项目签名证书一致的自签名签名
  const status = readAuthenticodeStatus(target);
  if (status === null || typeof status !== 'object') {
    fail(`无法读取签名状态：${basename(target)}`);
  }
  const record = status;
  const statusText = typeof record.Status === 'string' ? record.Status : '';
  const signerThumbprint =
    typeof record.Thumbprint === 'string' ? normalizeThumbprint(record.Thumbprint) : '';
  const expectedThumbprint = expectedSignerThumbprint(config);
  const untrustedButIntact = statusText === 'UnknownError' || statusText === 'NotTrusted';
  if (
    untrustedButIntact &&
    expectedThumbprint !== null &&
    signerThumbprint === expectedThumbprint &&
    signerThumbprint !== ''
  ) {
    console.warn(
      `[sign-windows] ${basename(target)} 已签名但证书链不受系统信任（${statusText}，指纹 ${signerThumbprint}）；此签名仅验证完整性，SmartScreen 仍可能提示未知发布者。`,
    );
    return;
  }
  const message = typeof record.Message === 'string' ? record.Message : '';
  fail(
    `签名验证未通过：${basename(target)}（状态 ${statusText || 'unknown'}${message !== '' ? `，${message}` : ''}）`,
  );
}

function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const verifyOnly = args.includes('--verify-only');
  const targets = args.filter((arg) => arg !== '--verify-only');
  if (targets.length !== 1) {
    fail('用法: node tooling/sign-windows.mjs [--verify-only] <file.exe>');
  }
  const target = targets[0];
  if (!existsSync(target) || !statSync(target).isFile()) {
    fail(`待签名文件不存在：${target}`);
  }
  const requireSigning = process.env.MDLEAF_REQUIRE_SIGNING === '1';
  const config = resolveSigningConfig();
  if (config === null) {
    if (requireSigning || verifyOnly) {
      fail(
        '未找到 Windows 代码签名凭据（MDLEAF_SIGN_PFX / MDLEAF_SIGN_CERT_THUMBPRINT 或默认 PFX）。请配置正式证书，或运行 node tooling/generate-windows-cert.mjs 生成临时自签名证书。',
      );
    }
    console.warn(`[sign-windows] 未配置代码签名凭据，跳过签名：${basename(target)}`);
    return;
  }
  const signtool = findSigntool();
  if (signtool === null) {
    fail('找不到 signtool.exe（请安装 Windows SDK 或设置 MDLEAF_SIGNTOOL）');
  }
  if (verifyOnly) {
    verifyTarget(target, config, signtool);
    console.log(`签名校验通过：${basename(target)}`);
    return;
  }
  const timestampUrl = process.env.MDLEAF_SIGN_TIMESTAMP_URL?.trim() || DEFAULT_TIMESTAMP_URL;
  const signArgs = ['sign', '/fd', 'sha256'];
  if (timestampUrl !== '') {
    signArgs.push('/td', 'sha256', '/tr', timestampUrl);
  }
  if (config.type === 'pfx') {
    signArgs.push('/f', config.pfxPath);
    if (config.password !== '') signArgs.push('/p', config.password);
  } else {
    if (config.machineStore) signArgs.push('/sm');
    signArgs.push('/sha1', config.thumbprint);
  }
  signArgs.push(target);

  console.log(`→ 签名 ${basename(target)}（${config.type === 'pfx' ? 'PFX 证书' : '证书存储'}）`);
  const signResult = spawnSync(signtool, signArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 180_000,
  });
  if (signResult.error !== undefined) fail(`运行 signtool 失败：${signResult.error.message}`);
  if (signResult.status !== 0) {
    const output = `${signResult.stdout ?? ''}${signResult.stderr ?? ''}`.trim();
    fail(`signtool 签名失败（退出码 ${signResult.status ?? 'null'}）：${output}`);
  }
  verifyTarget(target, config, signtool);
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
