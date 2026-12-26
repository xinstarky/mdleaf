import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function run(file, args, timeout = 60_000, extraEnv = undefined) {
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    windowsHide: true,
    ...(extraEnv === undefined ? {} : { env: { ...process.env, ...extraEnv } }),
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    const detail = result.signal ?? `退出码 ${String(result.status)}`;
    const stderr = result.stderr.trim();
    throw new Error(`${file} 执行失败：${detail}${stderr === '' ? '' : `\n${stderr}`}`);
  }
  return result.stdout.trim();
}

export async function waitFor(predicate, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await wait(200);
  }
  return predicate();
}

export function parseFlag(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? (argv[index + 1] ?? '') : '';
}

export function resolveInstaller(root, version, requested) {
  const nsisDir = join(root, 'apps/desktop/src-tauri/target/release/bundle/nsis');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`^Mdleaf_${escaped}(?:[_.-]|$).*\\.exe$`, 'iu');
  const discovered = existsSync(nsisDir)
    ? readdirSync(nsisDir)
        .filter((name) => pattern.test(name))
        .map((name) => join(nsisDir, name))
        .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0]
    : undefined;
  if (requested !== '') return { path: requested, discovered };
  return { path: discovered, discovered };
}

export function findInstalledExecutable(installDir) {
  const names = readdirSync(installDir);
  const name =
    names.find((item) => /^mdleaf\.exe$/iu.test(item)) ??
    names.find((item) => /\.exe$/iu.test(item) && !/^uninstall/iu.test(item));
  return name === undefined ? null : join(installDir, name);
}

function markdownAssociation() {
  const script = [
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    "$ErrorActionPreference='Stop'",
    "$key=Get-Item -LiteralPath 'Registry::HKEY_CURRENT_USER\\Software\\Classes\\.md'",
    "$extension=$key.GetValue('')",
    "$commandKey=Get-Item -LiteralPath ('Registry::HKEY_CURRENT_USER\\Software\\Classes\\'+$extension+'\\shell\\open\\command')",
    "$command=$commandKey.GetValue('')",
    '[pscustomobject]@{extension=[string]$extension;command=[string]$command}|ConvertTo-Json -Compress',
  ].join('; ');
  const raw = run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    script,
  ]);
  return JSON.parse(raw);
}

export function assertAssociation(installDir, expectedExecutable) {
  const association = markdownAssociation();
  if (association.extension === '') throw new Error('HKCU\\Software\\Classes\\.md 没有注册 ProgID');
  const match = /^"([^"]+)"\s+"?%1"?$/u.exec(association.command);
  if (match === null) {
    throw new Error(`文件关联命令格式不符合预期：${association.command}`);
  }
  if (match[1]?.toLowerCase() !== expectedExecutable.toLowerCase()) {
    throw new Error(`文件关联未指向安装目录：${association.command}`);
  }
  if (!association.command.toLowerCase().startsWith(`"${installDir.toLowerCase()}`)) {
    throw new Error(`文件关联命令不在隔离安装目录：${association.command}`);
  }
  return association;
}

export function executableVersion(executable) {
  const script =
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ' +
    "$ErrorActionPreference='Stop'; " +
    '$info=(Get-Item -LiteralPath $env:MDLEAF_SMOKE_EXE).VersionInfo; ' +
    "Write-Output ($info.ProductVersion+'|'+$info.FileVersion)";
  const raw = run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    30_000,
    { MDLEAF_SMOKE_EXE: executable },
  );
  const match = /\b1\.0\.\d+\b/u.exec(raw);
  return match?.[0] ?? raw;
}
