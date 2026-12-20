import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateLicenseKey, hashLicenseKey } from '../src/keys.ts';
import { LicenseStore, MAX_DEVICES, toPublicDevice } from '../src/store.ts';

let tempDir: string;
let dbPath: string;
let store: LicenseStore;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-store-'));
  dbPath = join(tempDir, 'nested', 'licenses.db');
  store = new LicenseStore(dbPath);
});

afterEach(() => {
  try {
    store.close();
  } catch {
    // 某些用例可能已手动关闭
  }
  rmSync(tempDir, { recursive: true, force: true });
});

function issue(email = 'user@example.com', note: string | null = null) {
  const key = generateLicenseKey();
  const license = store.issueLicense({ email, keyHash: hashLicenseKey(key), note });
  return { key, license };
}

describe('LicenseStore 授权记录', () => {
  it('发码只保存授权码哈希，不落库明文', () => {
    const key = generateLicenseKey();
    const keyHash = hashLicenseKey(key);
    const license = store.issueLicense({
      email: 'User@Example.com',
      keyHash,
      note: '淘宝订单 #1',
      now: Date.parse('2026-12-17T00:00:00.000Z'),
    });
    expect(license.id).toMatch(/^lic_[0-9a-f]{16}$/);
    expect(license.status).toBe('active');
    expect(license.keyHash).toBe(keyHash);
    expect(license.email).toBe('User@Example.com');
    expect(license.createdAt).toBe('2026-12-17T00:00:00.000Z');
    expect(license.revokedAt).toBeNull();

    const raw = new DatabaseSync(dbPath);
    try {
      const rows = raw.prepare('SELECT * FROM licenses').all();
      expect(rows).toHaveLength(1);
      const serialized = JSON.stringify(rows[0]);
      expect(serialized).not.toContain(key);
      expect(serialized).toContain(keyHash);
      const columns = raw
        .prepare('PRAGMA table_info(licenses)')
        .all()
        .map((row) => (row as { name: string }).name);
      expect(columns).toEqual([
        'id',
        'key_hash',
        'email',
        'status',
        'note',
        'created_at',
        'revoked_at',
      ]);
    } finally {
      raw.close();
    }

    const found = store.findLicenseByKeyHash(keyHash);
    expect(found?.id).toBe(license.id);
    expect(store.findLicenseById(license.id)?.email).toBe('User@Example.com');
    expect(store.findLicenseByKeyHash(hashLicenseKey(generateLicenseKey()))).toBeUndefined();
  });

  it('listLicenses 返回有效设备数并可按邮箱过滤', () => {
    const first = issue('a@example.com', 'note-a').license;
    const second = issue('b@example.com').license;
    store.activateDevice(first.id, 'device-1', 'PC', Date.parse('2026-01-01T00:00:00Z'));
    store.activateDevice(first.id, 'device-2', 'Laptop', Date.parse('2026-01-01T00:01:00Z'));

    const all = store.listLicenses();
    expect(all).toHaveLength(2);
    const firstSummary = all.find((item) => item.id === first.id);
    expect(firstSummary?.activeDevices).toBe(2);
    expect(firstSummary?.note).toBe('note-a');
    const secondSummary = all.find((item) => item.id === second.id);
    expect(secondSummary?.activeDevices).toBe(0);

    const filtered = store.listLicenses({ email: 'b@example.com' });
    expect(filtered.map((item) => item.id)).toEqual([second.id]);
  });

  it('吊销按邮箱与可选授权码哈希匹配，幂等', () => {
    const keyA = generateLicenseKey();
    const licA = store.issueLicense({
      email: 'a@example.com',
      keyHash: hashLicenseKey(keyA),
      note: null,
    });
    const keyB = generateLicenseKey();
    const licB = store.issueLicense({
      email: 'a@example.com',
      keyHash: hashLicenseKey(keyB),
      note: null,
    });
    const other = issue('b@example.com').license;

    const revokedOne = store.revokeLicenses({
      email: 'a@example.com',
      keyHash: hashLicenseKey(keyA),
      now: Date.parse('2026-12-17T01:00:00Z'),
    });
    expect(revokedOne.map((item) => item.id)).toEqual([licA.id]);
    expect(revokedOne[0]?.status).toBe('revoked');
    expect(revokedOne[0]?.revokedAt).toBe('2026-12-17T01:00:00.000Z');
    expect(store.findLicenseById(licA.id)?.status).toBe('revoked');
    expect(store.findLicenseById(licB.id)?.status).toBe('active');

    const revokedRest = store.revokeLicenses({ email: 'a@example.com' });
    expect(revokedRest.map((item) => item.id)).toEqual([licB.id]);
    expect(store.listActiveLicensesByEmail('a@example.com')).toHaveLength(0);
    expect(store.revokeLicenses({ email: 'a@example.com' })).toEqual([]);
    expect(store.findLicenseById(other.id)?.status).toBe('active');
  });
});

describe('LicenseStore 设备名额', () => {
  it('最多 2 台有效设备，第 3 台返回 device_limit 列表', () => {
    const { license } = issue();
    const t1 = Date.parse('2026-12-01T00:00:00Z');
    const r1 = store.activateDevice(license.id, 'd1', 'Windows · Mdleaf', t1);
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.device.deviceId).toBe('d1');
      expect(r1.device.deviceName).toBe('Windows · Mdleaf');
      expect(r1.device.activatedAt).toBe('2026-12-01T00:00:00.000Z');
    }
    const r2 = store.activateDevice(license.id, 'd2', 'macOS · Mdleaf', t1 + 1000);
    expect(r2.ok).toBe(true);
    expect(store.countActiveDevices(license.id)).toBe(2);

    const r3 = store.activateDevice(license.id, 'd3', 'Linux · Mdleaf', t1 + 2000);
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.devices.map((device) => device.deviceId)).toEqual(['d1', 'd2']);
    }
    expect(store.countActiveDevices(license.id)).toBe(2);
    expect(store.listDevices(license.id)).toHaveLength(2);
  });

  it('已激活设备重复激活成功、更新最近活跃与名称且不占新名额', () => {
    const { license } = issue();
    const t1 = Date.parse('2026-12-01T00:00:00Z');
    const first = store.activateDevice(license.id, 'd1', '旧名称', t1);
    expect(first.ok).toBe(true);
    store.activateDevice(license.id, 'd2', '设备 2', t1 + 1000);

    const again = store.activateDevice(license.id, 'd1', '新名称', t1 + 5000);
    expect(again.ok).toBe(true);
    if (again.ok && first.ok) {
      expect(again.device.id).toBe(first.device.id);
      expect(again.device.deviceName).toBe('新名称');
      expect(again.device.activatedAt).toBe(first.device.activatedAt);
      expect(again.device.lastSeenAt).toBe('2026-12-01T00:00:05.000Z');
    }
    expect(store.countActiveDevices(license.id)).toBe(2);

    const unnamed = store.activateDevice(license.id, 'd1', null, t1 + 6000);
    expect(unnamed.ok).toBe(true);
    if (unnamed.ok) expect(unnamed.device.deviceName).toBe('新名称');
  });

  it('释放设备后名额释放，新设备可激活；已释放设备也可再次激活', () => {
    const { license } = issue();
    const t1 = Date.parse('2026-12-01T00:00:00Z');
    store.activateDevice(license.id, 'd1', 'PC', t1);
    store.activateDevice(license.id, 'd2', 'Laptop', t1);
    expect(store.releaseDevice(license.id, 'd1', t1 + 1000)).toBe(true);
    expect(store.releaseDevice(license.id, 'd1', t1 + 2000)).toBe(false);
    expect(store.countActiveDevices(license.id)).toBe(1);

    const third = store.activateDevice(license.id, 'd3', 'Linux', t1 + 3000);
    expect(third.ok).toBe(true);
    expect(store.countActiveDevices(license.id)).toBe(2);
    const blocked = store.activateDevice(license.id, 'd4', 'Other', t1 + 4000);
    expect(blocked.ok).toBe(false);

    // d1 已释放：现在释放 d2 后可以重新激活 d1，复用同一行
    expect(store.releaseDevice(license.id, 'd2', t1 + 5000)).toBe(true);
    const reactivated = store.activateDevice(license.id, 'd1', 'PC 2', t1 + 6000);
    expect(reactivated.ok).toBe(true);
    expect(store.listDevices(license.id)).toHaveLength(3);
    expect(store.countActiveDevices(license.id)).toBe(2);
    const publicDevices = store
      .getActiveDevices(license.id)
      .map((device) => toPublicDevice(device, 'd1'));
    expect(publicDevices.map((device) => [device.deviceId, device.current])).toEqual([
      ['d1', true],
      ['d3', false],
    ]);
  });

  it('touchDevice 只更新有效设备，返回设备是否有效', () => {
    const { license } = issue();
    const t1 = Date.parse('2026-12-01T00:00:00Z');
    store.activateDevice(license.id, 'd1', 'PC', t1);
    expect(store.touchDevice(license.id, 'd1', t1 + 10_000)).toBe(true);
    const active = store.getActiveDevices(license.id)[0];
    expect(active?.lastSeenAt).toBe('2026-12-01T00:00:10.000Z');
    expect(store.touchDevice(license.id, 'unknown', t1 + 10_000)).toBe(false);
    store.releaseDevice(license.id, 'd1', t1 + 20_000);
    expect(store.touchDevice(license.id, 'd1', t1 + 30_000)).toBe(false);
  });

  it('releaseDevices 按邮箱释放指定设备或全部有效设备', () => {
    const { license } = issue('user@example.com');
    const other = issue('other@example.com').license;
    store.activateDevice(license.id, 'd1', 'PC', 1);
    store.activateDevice(license.id, 'd2', 'Laptop', 2);
    store.activateDevice(other.id, 'd9', 'Other PC', 3);

    expect(store.releaseDevices({ email: 'user@example.com', deviceId: 'd1' })).toEqual(['d1']);
    expect(store.releaseDevices({ email: 'user@example.com', deviceId: 'd1' })).toEqual([]);
    expect(store.releaseDevices({ email: 'user@example.com', all: true })).toEqual(['d2']);
    expect(store.releaseDevices({ email: 'user@example.com', all: true })).toEqual([]);
    expect(store.countActiveDevices(license.id)).toBe(0);
    expect(store.countActiveDevices(other.id)).toBe(1);
  });

  it('listDevicesByEmail 返回含已释放设备与授权状态', () => {
    const { license } = issue('user@example.com');
    store.activateDevice(license.id, 'd1', 'PC', 1);
    store.activateDevice(license.id, 'd2', 'Laptop', 2);
    store.releaseDevice(license.id, 'd1', 3);
    const devices = store.listDevicesByEmail('user@example.com');
    expect(devices.map((device) => device.deviceId)).toEqual(['d1', 'd2']);
    expect(devices[0]?.releasedAt).not.toBeNull();
    expect(devices[0]?.licenseStatus).toBe('active');
    expect(devices[1]?.releasedAt).toBeNull();
    expect(MAX_DEVICES).toBe(2);
  });

  it('listAllDevices 按 id 升序返回全部设备（含已释放与不同授权）', () => {
    const first = issue('a@example.com').license;
    const second = issue('b@example.com').license;
    store.activateDevice(first.id, 'd1', 'PC 1', 1);
    store.activateDevice(second.id, 'd2', 'PC 2', 2);
    store.activateDevice(first.id, 'd3', 'PC 3', 3);
    store.releaseDevice(first.id, 'd1', 4);
    store.releaseDevice(second.id, 'd2', 5);

    const devices = store.listAllDevices();
    expect(devices.map((device) => device.deviceId)).toEqual(['d1', 'd2', 'd3']);
    expect(devices.map((device) => device.id)).toEqual(
      [...devices.map((device) => device.id)].sort((a, b) => a - b),
    );
    expect(devices[0]?.licenseId).toBe(first.id);
    expect(devices[0]?.releasedAt).toBe('1970-01-01T00:00:00.004Z');
    expect(devices[1]?.licenseId).toBe(second.id);
    expect(devices[1]?.releasedAt).toBe('1970-01-01T00:00:00.005Z');
    expect(devices[2]?.releasedAt).toBeNull();
    expect(store.listAllDevices()).toHaveLength(3);
  });
});
