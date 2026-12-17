import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  generateLicenseKey,
  hashLicenseKey,
  isValidEmail,
  isValidLicenseKey,
  normalizeEmail,
  normalizeLicenseKey,
} from './keys.ts';
import { LicenseStore, MAX_DEVICES } from './store.ts';

const DEFAULT_DB_RELATIVE: string = 'license-data/licenses.db';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: NodeJS.ProcessEnv;
  cwd: string;
}

const USAGE: string = `Mdleaf 授权管理 CLI

用法:
  node tooling/license-server/src/cli.ts <命令> [选项]

命令:
  issue --email <email> [--note <text>] [--force]
      创建授权并输出一次性明文授权码；邮箱已有有效授权时默认拒绝，--force 强制再发。
  list [--email <email>]
      列出授权（ID、邮箱、状态、已用设备数/2、创建时间、备注、吊销时间）。
  revoke --email <email> [--key <key>]
      吊销授权；不传 --key 时吊销该邮箱全部有效授权，传 --key 时精确匹配。
  devices --email <email>
      列出该邮箱关联的设备（含已释放）。
  release --email <email> [--device <deviceId> | --all]
      释放设备名额（客服解绑/换设备）；--all 释放该邮箱全部有效设备。

通用选项:
  --db <path>     SQLite 数据库路径（默认取 LICENSE_DB_PATH，否则 ${DEFAULT_DB_RELATIVE}，相对当前目录）
  --json          以 JSON 输出
  -h, --help      显示本帮助
`;

function defaultIo(): CliIo {
  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    env: process.env,
    cwd: process.cwd(),
  };
}

function writeJson(io: CliIo, value: unknown): void {
  io.stdout(`${JSON.stringify(value, null, 2)}\n`);
}

function error(io: CliIo, message: string): number {
  io.stderr(`错误: ${message}\n`);
  return 1;
}

/**
 * 执行 CLI 命令并返回退出码。所有输出写入传入的 io（默认 stdout/stderr），
 * 便于测试直接调用或由进程入口调用。
 */
export function runCli(argv: string[], overrides: Partial<CliIo> = {}): number {
  const io: CliIo = { ...defaultIo(), ...overrides };
  let parsed: { values: CliValues; positionals: string[] };
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        db: { type: 'string' },
        json: { type: 'boolean' },
        email: { type: 'string' },
        note: { type: 'string' },
        force: { type: 'boolean' },
        key: { type: 'string' },
        device: { type: 'string' },
        all: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    }) as { values: CliValues; positionals: string[] };
  } catch (parseError) {
    const message = parseError instanceof Error ? parseError.message : String(parseError);
    return error(io, `${message}\n\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    io.stdout(USAGE);
    return 0;
  }
  const command = positionals[0];
  if (!command) {
    io.stderr(USAGE);
    return 1;
  }
  if (positionals.length > 1) {
    return error(io, `多余的参数: ${positionals.slice(1).join(' ')}`);
  }
  const json = values.json === true;
  const dbPathRaw = values.db ?? io.env.LICENSE_DB_PATH ?? DEFAULT_DB_RELATIVE;
  const dbPath = resolve(io.cwd, dbPathRaw);

  let store: LicenseStore;
  try {
    store = new LicenseStore(dbPath);
  } catch (storeError) {
    const message = storeError instanceof Error ? storeError.message : String(storeError);
    return error(io, `无法打开数据库 ${dbPath}: ${message}`);
  }
  try {
    switch (command) {
      case 'issue':
        return cmdIssue(store, values, json, io);
      case 'list':
        return cmdList(store, values, json, io);
      case 'revoke':
        return cmdRevoke(store, values, json, io);
      case 'devices':
        return cmdDevices(store, values, json, io);
      case 'release':
        return cmdRelease(store, values, json, io);
      default:
        return error(io, `未知命令: ${command}\n\n${USAGE}`);
    }
  } catch (cmdError) {
    const message = cmdError instanceof Error ? cmdError.message : String(cmdError);
    return error(io, message);
  } finally {
    store.close();
  }
}

type CliValues = {
  db?: string;
  json?: boolean;
  email?: string;
  note?: string;
  force?: boolean;
  key?: string;
  device?: string;
  all?: boolean;
  help?: boolean;
};

function requireEmail(values: CliValues, io: CliIo): string | null {
  if (values.email === undefined || values.email.trim().length === 0) {
    error(io, '缺少 --email <email>');
    return null;
  }
  return normalizeEmail(values.email);
}

function cmdIssue(store: LicenseStore, values: CliValues, json: boolean, io: CliIo): number {
  const email = requireEmail(values, io);
  if (email === null) return 1;
  if (!isValidEmail(email)) return error(io, `邮箱格式不正确: ${values.email ?? ''}`);
  const existing = store.listActiveLicensesByEmail(email);
  if (existing.length > 0 && values.force !== true) {
    return error(
      io,
      `邮箱 ${email} 已有 ${existing.length} 个有效授权（${existing.map((item) => item.id).join(', ')}）。如确需再发新授权请加 --force。`,
    );
  }
  const key = generateLicenseKey();
  const keyHash = hashLicenseKey(key);
  const note =
    values.note !== undefined && values.note.trim().length > 0 ? values.note.trim() : null;
  const license = store.issueLicense({ email, keyHash, note });
  if (json) {
    writeJson(io, {
      key,
      licenseId: license.id,
      email: license.email,
      note: license.note,
      createdAt: license.createdAt,
    });
    return 0;
  }
  io.stdout('授权已创建（授权码仅显示这一次，请妥善保存）：\n');
  io.stdout(`授权码: ${key}\n`);
  io.stdout(`授权 ID: ${license.id}\n`);
  io.stdout(`邮箱: ${license.email}\n`);
  io.stdout(`备注: ${license.note ?? '-'}\n`);
  return 0;
}

function cmdList(store: LicenseStore, values: CliValues, json: boolean, io: CliIo): number {
  const email = values.email !== undefined ? normalizeEmail(values.email) : undefined;
  const licenses = store.listLicenses(email !== undefined ? { email } : {});
  if (json) {
    writeJson(
      io,
      licenses.map((license) => ({
        id: license.id,
        email: license.email,
        status: license.status,
        activeDevices: license.activeDevices,
        maxDevices: MAX_DEVICES,
        note: license.note,
        createdAt: license.createdAt,
        revokedAt: license.revokedAt,
      })),
    );
    return 0;
  }
  if (licenses.length === 0) {
    io.stdout('没有授权记录。\n');
    return 0;
  }
  io.stdout('ID\t邮箱\t状态\t设备\t创建时间\t备注\t吊销时间\n');
  for (const license of licenses) {
    io.stdout(
      `${license.id}\t${license.email}\t${license.status}\t${license.activeDevices}/${MAX_DEVICES}\t${license.createdAt}\t${license.note ?? '-'}\t${license.revokedAt ?? '-'}\n`,
    );
  }
  return 0;
}

function cmdRevoke(store: LicenseStore, values: CliValues, json: boolean, io: CliIo): number {
  const email = requireEmail(values, io);
  if (email === null) return 1;
  let keyHash: string | undefined;
  if (values.key !== undefined) {
    const normalized = normalizeLicenseKey(values.key);
    if (!isValidLicenseKey(normalized)) {
      return error(io, '授权码格式不正确');
    }
    keyHash = hashLicenseKey(normalized);
  }
  const revoked = store.revokeLicenses({ email, ...(keyHash !== undefined ? { keyHash } : {}) });
  if (revoked.length === 0) {
    return error(io, '未找到可吊销的有效授权。');
  }
  if (json) {
    writeJson(io, {
      revokedCount: revoked.length,
      licenses: revoked.map((license) => ({
        licenseId: license.id,
        email: license.email,
        status: license.status,
        revokedAt: license.revokedAt,
      })),
    });
    return 0;
  }
  io.stdout(`已吊销 ${revoked.length} 个授权：\n`);
  for (const license of revoked) {
    io.stdout(`- ${license.id} (${license.email})\n`);
  }
  return 0;
}

function cmdDevices(store: LicenseStore, values: CliValues, json: boolean, io: CliIo): number {
  const email = requireEmail(values, io);
  if (email === null) return 1;
  const devices = store.listDevicesByEmail(email);
  if (json) {
    writeJson(
      io,
      devices.map((device) => ({
        licenseId: device.licenseId,
        licenseStatus: device.licenseStatus,
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        activatedAt: device.activatedAt,
        lastSeenAt: device.lastSeenAt,
        releasedAt: device.releasedAt,
      })),
    );
    return 0;
  }
  if (devices.length === 0) {
    io.stdout('该邮箱没有设备记录。\n');
    return 0;
  }
  io.stdout('授权ID\t设备ID\t设备名称\t激活时间\t最近活跃\t状态\n');
  for (const device of devices) {
    const state =
      device.releasedAt !== null
        ? `已释放(${device.releasedAt})`
        : device.licenseStatus === 'revoked'
          ? '已吊销'
          : '有效';
    io.stdout(
      `${device.licenseId}\t${device.deviceId}\t${device.deviceName ?? '-'}\t${device.activatedAt}\t${device.lastSeenAt}\t${state}\n`,
    );
  }
  return 0;
}

function cmdRelease(store: LicenseStore, values: CliValues, json: boolean, io: CliIo): number {
  const email = requireEmail(values, io);
  if (email === null) return 1;
  if (values.all === true && values.device !== undefined) {
    return error(io, '--device 与 --all 不能同时使用');
  }
  if (values.all !== true && values.device === undefined) {
    return error(io, '请指定 --device <deviceId> 或 --all');
  }
  let deviceId: string | undefined;
  if (values.device !== undefined) {
    deviceId = values.device.trim();
    if (deviceId.length === 0) return error(io, '--device 不能为空');
  }
  const releasedIds = store.releaseDevices({
    email,
    ...(deviceId !== undefined ? { deviceId } : {}),
    all: values.all === true,
  });
  if (json) {
    writeJson(io, { releasedCount: releasedIds.length, deviceIds: releasedIds });
    return 0;
  }
  io.stdout(`已释放 ${releasedIds.length} 台设备。\n`);
  if (releasedIds.length > 0) {
    io.stdout(`释放的设备: ${releasedIds.join(', ')}\n`);
  }
  return 0;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  process.exitCode = runCli(process.argv.slice(2));
}
