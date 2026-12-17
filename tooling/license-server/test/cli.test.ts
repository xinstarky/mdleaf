import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.ts';
import { hashLicenseKey } from '../src/keys.ts';
import { LicenseStore } from '../src/store.ts';

const cliPath = resolve(dirname(fileURLToPath(import.meta.url)), '../src/cli.ts');

let tempDir: string;
let dbPath: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-cli-'));
  dbPath = join(tempDir, 'db', 'licenses.db');
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(args: string[]): CliResult {
  let stdout = '';
  let stderr = '';
  const code = runCli([...args, '--db', dbPath], {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    env: {},
    cwd: tempDir,
  });
  return { code, stdout, stderr };
}

function withStore<T>(fn: (store: LicenseStore) => T): T {
  const store = new LicenseStore(dbPath);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

describe('CLI issue', () => {
  it('发码输出明文授权码、ID、邮箱与备注，数据库只存哈希', () => {
    const result = run(['issue', '--email', ' User@Example.COM ', '--note', '淘宝订单 #1']);
    expect(result.code).toBe(0);
    const keyMatch = result.stdout.match(/MDLF(?:-[A-Z2-9]{4}){4}/);
    expect(keyMatch).not.toBeNull();
    const key = keyMatch![0];
    expect(result.stdout).toContain('授权已创建');
    expect(result.stdout).toContain(`授权码: ${key}`);
    expect(result.stdout).toContain('授权 ID: lic_');
    expect(result.stdout).toContain('邮箱: user@example.com');
    expect(result.stdout).toContain('备注: 淘宝订单 #1');
    expect(result.stderr).toBe('');

    withStore((store) => {
      const licenses = store.listLicenses();
      expect(licenses).toHaveLength(1);
      expect(licenses[0]?.email).toBe('user@example.com');
      expect(licenses[0]?.note).toBe('淘宝订单 #1');
      expect(licenses[0]?.keyHash).toBe(hashLicenseKey(key));
      expect(JSON.stringify(licenses[0])).not.toContain(key);
    });
  });

  it('--json 输出可解析，包含授权码与 licenseId', () => {
    const result = run(['issue', '--json', '--email', 'json@example.com']);
    expect(result.code).toBe(0);
    const data = JSON.parse(result.stdout) as {
      key: string;
      licenseId: string;
      email: string;
      note: string | null;
      createdAt: string;
    };
    expect(data.key).toMatch(/^MDLF(?:-[A-Z2-9]{4}){4}$/);
    expect(data.licenseId).toMatch(/^lic_[0-9a-f]+$/);
    expect(data.email).toBe('json@example.com');
    expect(data.note).toBeNull();
    expect(Number.isNaN(Date.parse(data.createdAt))).toBe(false);
  });

  it('同一邮箱已有有效授权时默认拒绝，--force 可再发', () => {
    const first = run(['issue', '--email', 'dup@example.com']);
    expect(first.code).toBe(0);
    const duplicate = run(['issue', '--email', 'DUP@example.com']);
    expect(duplicate.code).toBe(1);
    expect(duplicate.stderr).toContain('已有 1 个有效授权');
    expect(duplicate.stdout).toBe('');

    const forced = run(['issue', '--email', 'dup@example.com', '--force', '--json']);
    expect(forced.code).toBe(0);
    const parsed = JSON.parse(forced.stdout) as { key: string };
    expect(parsed.key).toMatch(/^MDLF(?:-[A-Z2-9]{4}){4}$/);
    withStore((store) => {
      expect(store.listLicenses({ email: 'dup@example.com' })).toHaveLength(2);
    });
  });

  it('邮箱格式错误返回退出码 1', () => {
    const result = run(['issue', '--email', 'not-an-email']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('邮箱格式不正确');
  });
});

describe('CLI list / devices / release', () => {
  it('list 支持文本与 --json，并显示状态与设备数/2', () => {
    const empty = run(['list']);
    expect(empty.code).toBe(0);
    expect(empty.stdout).toContain('没有授权记录');

    const issued = run(['issue', '--email', 'list@example.com', '--note', '备注-1', '--json']);
    const { licenseId } = JSON.parse(issued.stdout) as { licenseId: string };
    run(['issue', '--email', 'other@example.com', '--json']);

    const list = run(['list', '--email', 'LIST@example.com']);
    expect(list.code).toBe(0);
    expect(list.stdout).toContain('ID\t邮箱\t状态\t设备');
    expect(list.stdout).toContain(licenseId);
    expect(list.stdout).toContain('list@example.com');
    expect(list.stdout).toContain('active\t0/2');
    expect(list.stdout).toContain('备注-1');
    expect(list.stdout).not.toContain('other@example.com');

    withStore((store) => {
      store.activateDevice(licenseId, 'd1', 'PC', 1);
    });
    const jsonResult = run(['list', '--email', 'list@example.com', '--json']);
    const rows = JSON.parse(jsonResult.stdout) as Array<{
      id: string;
      email: string;
      status: string;
      activeDevices: number;
      maxDevices: number;
      note: string | null;
      revokedAt: string | null;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.activeDevices).toBe(1);
    expect(rows[0]?.maxDevices).toBe(2);
    expect(rows[0]?.status).toBe('active');
    expect(rows[0]?.note).toBe('备注-1');
    expect(rows[0]?.revokedAt).toBeNull();
  });

  it('devices 与 release 显示并改设备状态', () => {
    const noDevices = run(['devices', '--email', 'dev@example.com']);
    expect(noDevices.code).toBe(0);
    expect(noDevices.stdout).toContain('该邮箱没有设备记录');

    const issued = run(['issue', '--email', 'dev@example.com', '--json']);
    const { licenseId } = JSON.parse(issued.stdout) as { licenseId: string };
    withStore((store) => {
      store.activateDevice(licenseId, 'device-1', 'Windows · Mdleaf', 1000);
      store.activateDevice(licenseId, 'device-2', 'macOS · Mdleaf', 2000);
    });

    const devices = run(['devices', '--email', 'dev@example.com']);
    expect(devices.code).toBe(0);
    expect(devices.stdout).toContain('device-1');
    expect(devices.stdout).toContain('Windows · Mdleaf');
    expect(devices.stdout).toContain('有效');
    const devicesJson = run(['devices', '--email', 'dev@example.com', '--json']);
    const parsedDevices = JSON.parse(devicesJson.stdout) as Array<{
      licenseId: string;
      deviceId: string;
      deviceName: string | null;
      releasedAt: string | null;
    }>;
    expect(parsedDevices).toHaveLength(2);
    expect(parsedDevices[0]?.deviceId).toBe('device-1');
    expect(parsedDevices[0]?.releasedAt).toBeNull();

    const missingArgs = run(['release', '--email', 'dev@example.com']);
    expect(missingArgs.code).toBe(1);
    expect(missingArgs.stderr).toContain('--device');
    const conflicting = run(['release', '--email', 'dev@example.com', '--device', 'x', '--all']);
    expect(conflicting.code).toBe(1);
    expect(conflicting.stderr).toContain('不能同时使用');

    const releaseOne = run(['release', '--email', 'dev@example.com', '--device', 'device-1']);
    expect(releaseOne.code).toBe(0);
    expect(releaseOne.stdout).toContain('已释放 1 台设备');
    expect(releaseOne.stdout).toContain('device-1');

    const afterRelease = run(['devices', '--email', 'dev@example.com', '--json']);
    const afterDevices = JSON.parse(afterRelease.stdout) as Array<{
      deviceId: string;
      releasedAt: string | null;
    }>;
    expect(
      afterDevices.find((device) => device.deviceId === 'device-1')?.releasedAt,
    ).not.toBeNull();
    expect(afterDevices.find((device) => device.deviceId === 'device-2')?.releasedAt).toBeNull();

    const releaseAll = run(['release', '--email', 'dev@example.com', '--all', '--json']);
    expect(releaseAll.code).toBe(0);
    expect(JSON.parse(releaseAll.stdout)).toEqual({
      releasedCount: 1,
      deviceIds: ['device-2'],
    });
    const releaseAgain = run(['release', '--email', 'dev@example.com', '--all', '--json']);
    expect(JSON.parse(releaseAgain.stdout)).toEqual({ releasedCount: 0, deviceIds: [] });
  });
});

describe('CLI revoke', () => {
  it('无 --key 吊销该邮箱全部 active 授权，--key 精确匹配', () => {
    const first = run(['issue', '--email', 'rev@example.com', '--json']);
    const second = run(['issue', '--email', 'rev@example.com', '--force', '--json']);
    const other = run(['issue', '--email', 'keep@example.com', '--json']);
    const firstData = JSON.parse(first.stdout) as { key: string; licenseId: string };
    const secondData = JSON.parse(second.stdout) as { key: string; licenseId: string };
    const otherData = JSON.parse(other.stdout) as { key: string; licenseId: string };

    const revokeOne = run(['revoke', '--email', 'rev@example.com', '--key', firstData.key]);
    expect(revokeOne.code).toBe(0);
    expect(revokeOne.stdout).toContain('已吊销 1 个授权');
    expect(revokeOne.stdout).toContain(firstData.licenseId);
    withStore((store) => {
      expect(store.findLicenseById(firstData.licenseId)?.status).toBe('revoked');
      expect(store.findLicenseById(secondData.licenseId)?.status).toBe('active');
      expect(store.findLicenseById(otherData.licenseId)?.status).toBe('active');
    });

    // 用其它邮箱的授权码无法吊销
    const crossEmail = run(['revoke', '--email', 'rev@example.com', '--key', otherData.key]);
    expect(crossEmail.code).toBe(1);
    expect(crossEmail.stderr).toContain('未找到可吊销的有效授权');

    const revokeRest = run(['revoke', '--email', 'rev@example.com', '--json']);
    expect(revokeRest.code).toBe(0);
    const restData = JSON.parse(revokeRest.stdout) as {
      revokedCount: number;
      licenses: Array<{ licenseId: string; status: string }>;
    };
    expect(restData.revokedCount).toBe(1);
    expect(restData.licenses[0]?.licenseId).toBe(secondData.licenseId);
    expect(restData.licenses[0]?.status).toBe('revoked');

    const again = run(['revoke', '--email', 'rev@example.com']);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain('未找到可吊销的有效授权');

    const invalidKey = run(['revoke', '--email', 'rev@example.com', '--key', 'bad']);
    expect(invalidKey.code).toBe(1);
    expect(invalidKey.stderr).toContain('授权码格式不正确');

    // 吊销后可重新发码
    const reissue = run(['issue', '--email', 'rev@example.com']);
    expect(reissue.code).toBe(0);
  });

  it('缺少 --email 或未知命令返回非零退出码', () => {
    const noEmail = run(['issue']);
    expect(noEmail.code).toBe(1);
    expect(noEmail.stderr).toContain('缺少 --email');
    const unknown = run(['nope']);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('未知命令');
    const help = run(['--help']);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('issue --email');
  });
});

describe('CLI 进程入口', () => {
  it('通过 node src/cli.ts 直接运行可完成发码与查询', () => {
    const issueProc = spawnSync(
      process.execPath,
      [
        cliPath,
        '--db',
        dbPath,
        'issue',
        '--email',
        'spawn@example.com',
        '--note',
        'spawn',
        '--json',
      ],
      { encoding: 'utf8', cwd: tempDir },
    );
    expect(issueProc.status).toBe(0);
    const issued = JSON.parse(issueProc.stdout) as { key: string; licenseId: string };
    expect(issued.key).toMatch(/^MDLF(?:-[A-Z2-9]{4}){4}$/);

    const listProc = spawnSync(process.execPath, [cliPath, '--db', dbPath, 'list', '--json'], {
      encoding: 'utf8',
      cwd: tempDir,
    });
    expect(listProc.status).toBe(0);
    const rows = JSON.parse(listProc.stdout) as Array<{ id: string; email: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(issued.licenseId);
    expect(rows[0]?.email).toBe('spawn@example.com');

    const badProc = spawnSync(
      process.execPath,
      [cliPath, '--db', dbPath, 'release', '--email', 'x@example.com'],
      {
        encoding: 'utf8',
        cwd: tempDir,
      },
    );
    expect(badProc.status).toBe(1);
    expect(badProc.stderr).toContain('--device');
  });
});
