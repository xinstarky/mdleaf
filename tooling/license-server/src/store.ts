import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** 同一授权最多同时激活的设备数。 */
export const MAX_DEVICES: number = 2;

export interface LicenseRecord {
  id: string;
  keyHash: string;
  email: string;
  status: 'active' | 'revoked';
  note: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface LicenseSummary extends LicenseRecord {
  activeDevices: number;
}

export interface DeviceRecord {
  id: number;
  licenseId: string;
  deviceId: string;
  deviceName: string | null;
  activatedAt: string;
  lastSeenAt: string;
  releasedAt: string | null;
}

export interface DeviceWithLicense extends DeviceRecord {
  licenseEmail: string;
  licenseStatus: 'active' | 'revoked';
}

export interface PublicDevice {
  deviceId: string;
  deviceName: string | null;
  activatedAt: string;
  lastSeenAt: string;
  current: boolean;
}

export type ActivateDeviceResult =
  | { ok: true; device: DeviceRecord }
  | { ok: false; devices: DeviceRecord[] };

export interface IssueLicenseInput {
  email: string;
  keyHash: string;
  note?: string | null | undefined;
  now?: number | undefined;
}

export interface ListLicensesOptions {
  email?: string | undefined;
}

export interface RevokeLicensesOptions {
  email: string;
  keyHash?: string | undefined;
  now?: number | undefined;
}

export interface ReleaseDevicesOptions {
  email: string;
  deviceId?: string | undefined;
  all?: boolean | undefined;
  now?: number | undefined;
}

type RawRow = Record<string, unknown>;

const SCHEMA_SQL: string = `
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  key_hash TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  note TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_licenses_email ON licenses(email);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  license_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT,
  activated_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  released_at TEXT,
  UNIQUE(license_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_devices_license ON devices(license_id);
CREATE INDEX IF NOT EXISTS idx_devices_device ON devices(device_id);
`;

function isoNow(now?: number): string {
  return new Date(now ?? Date.now()).toISOString();
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '');
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function rowToLicense(row: RawRow): LicenseRecord {
  const status: 'active' | 'revoked' = row.status === 'revoked' ? 'revoked' : 'active';
  return {
    id: asString(row.id),
    keyHash: asString(row.key_hash),
    email: asString(row.email),
    status,
    note: asNullableString(row.note),
    createdAt: asString(row.created_at),
    revokedAt: asNullableString(row.revoked_at),
  };
}

function rowToDevice(row: RawRow): DeviceRecord {
  return {
    id: Number(row.id),
    licenseId: asString(row.license_id),
    deviceId: asString(row.device_id),
    deviceName: asNullableString(row.device_name),
    activatedAt: asString(row.activated_at),
    lastSeenAt: asString(row.last_seen_at),
    releasedAt: asNullableString(row.released_at),
  };
}

/** 将设备记录转换为对外响应结构；current 标记请求方设备。 */
export function toPublicDevice(device: DeviceRecord, currentDeviceId: string): PublicDevice {
  return {
    deviceId: device.deviceId,
    deviceName: device.deviceName,
    activatedAt: device.activatedAt,
    lastSeenAt: device.lastSeenAt,
    current: device.deviceId === currentDeviceId,
  };
}

/** SQLite 存储层（仅保存授权码哈希，不保存明文授权码）。 */
export class LicenseStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    // CLI 与服务端可能同时访问同一数据库文件（发码/吊销/解绑与在线激活并发），
    // 设置 busy timeout 让写入排队等待而不是立刻抛 SQLITE_BUSY；WAL 提升读写并发
    this.db = new DatabaseSync(dbPath, { timeout: 5000 });
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA_SQL);
  }

  close(): void {
    this.db.close();
  }

  issueLicense(input: IssueLicenseInput): LicenseRecord {
    const createdAt = isoNow(input.now);
    const email = input.email;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = `lic_${randomBytes(8).toString('hex')}`;
      try {
        this.db
          .prepare(
            'INSERT INTO licenses (id, key_hash, email, status, note, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)',
          )
          .run(id, input.keyHash, email, 'active', input.note ?? null, createdAt);
        return {
          id,
          keyHash: input.keyHash,
          email,
          status: 'active',
          note: input.note ?? null,
          createdAt,
          revokedAt: null,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes('UNIQUE constraint failed: licenses.id')) continue;
        throw error;
      }
    }
    throw new Error('无法生成唯一的授权 ID');
  }

  findLicenseByKeyHash(keyHash: string): LicenseRecord | undefined {
    const row = this.db.prepare('SELECT * FROM licenses WHERE key_hash = ?').get(keyHash) as
      | RawRow
      | undefined;
    return row ? rowToLicense(row) : undefined;
  }

  findLicenseById(id: string): LicenseRecord | undefined {
    const row = this.db.prepare('SELECT * FROM licenses WHERE id = ?').get(id) as
      | RawRow
      | undefined;
    return row ? rowToLicense(row) : undefined;
  }

  listActiveLicensesByEmail(email: string): LicenseRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM licenses WHERE email = ? AND status = 'active' ORDER BY created_at ASC, id ASC",
      )
      .all(email) as RawRow[];
    return rows.map(rowToLicense);
  }

  listLicenses(options: ListLicensesOptions = {}): LicenseSummary[] {
    const select = `
      SELECT l.*,
        (SELECT COUNT(*) FROM devices d WHERE d.license_id = l.id AND d.released_at IS NULL
           AND l.status = 'active') AS active_devices
      FROM licenses l
    `;
    let rows: RawRow[];
    if (options.email !== undefined) {
      rows = this.db
        .prepare(`${select} WHERE l.email = ? ORDER BY l.created_at DESC, l.id DESC`)
        .all(options.email) as RawRow[];
    } else {
      rows = this.db.prepare(`${select} ORDER BY l.created_at DESC, l.id DESC`).all() as RawRow[];
    }
    return rows.map((row) => ({
      ...rowToLicense(row),
      activeDevices: Number(row.active_devices ?? 0),
    }));
  }

  /** 吊销匹配邮箱（及可选授权码哈希）的全部 active 授权，返回本次被吊销的记录。 */
  revokeLicenses(options: RevokeLicensesOptions): LicenseRecord[] {
    const revokedAt = isoNow(options.now);
    // 查询与更新放在同一个写事务里：先 SELECT 再 BEGIN 会在并发吊销时把已被别人
    // 吊销的记录也算进返回值，与实际 changes 不一致
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const active = this.listActiveLicensesByEmail(options.email).filter(
        (license) => options.keyHash === undefined || license.keyHash === options.keyHash,
      );
      const update = this.db.prepare(
        "UPDATE licenses SET status = 'revoked', revoked_at = ? WHERE id = ? AND status = 'active'",
      );
      const revoked: LicenseRecord[] = [];
      for (const license of active) {
        const result = update.run(revokedAt, license.id);
        if (Number(result.changes) > 0) {
          revoked.push({ ...license, status: 'revoked' as const, revokedAt });
        }
      }
      this.db.exec('COMMIT');
      return revoked;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** 列出某授权下的全部设备（含已释放），按激活先后排序。 */
  listDevices(licenseId: string): DeviceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM devices WHERE license_id = ? ORDER BY id ASC')
      .all(licenseId) as RawRow[];
    return rows.map(rowToDevice);
  }

  /** 列出全部设备记录（含已释放），按自增 id 升序；用于后台一次性查询，避免 N+1。 */
  listAllDevices(): DeviceRecord[] {
    const rows = this.db.prepare('SELECT * FROM devices ORDER BY id ASC').all() as RawRow[];
    return rows.map(rowToDevice);
  }

  /** 列出某邮箱关联的全部设备（含已释放）。 */
  listDevicesByEmail(email: string): DeviceWithLicense[] {
    const rows = this.db
      .prepare(
        `SELECT d.*, l.email AS license_email, l.status AS license_status
         FROM devices d JOIN licenses l ON l.id = d.license_id
         WHERE l.email = ?
         ORDER BY l.created_at ASC, d.id ASC`,
      )
      .all(email) as RawRow[];
    return rows.map((row) => ({
      ...rowToDevice(row),
      licenseEmail: asString(row.license_email),
      licenseStatus: row.license_status === 'revoked' ? 'revoked' : 'active',
    }));
  }

  getActiveDevices(licenseId: string): DeviceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM devices WHERE license_id = ? AND released_at IS NULL ORDER BY id ASC')
      .all(licenseId) as RawRow[];
    return rows.map(rowToDevice);
  }

  countActiveDevices(licenseId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM devices WHERE license_id = ? AND released_at IS NULL')
      .get(licenseId) as RawRow | undefined;
    return Number(row?.count ?? 0);
  }

  /**
   * 激活设备（原子操作）：
   * - 已激活设备重复激活：更新最近活跃时间与名称，不占新名额；
   * - 已释放设备再次激活：占一个名额并更新激活时间；
   * - 新设备：有效设备不足 2 台时插入，否则返回 device_limit。
   */
  activateDevice(
    licenseId: string,
    deviceId: string,
    deviceName: string | null,
    now?: number,
  ): ActivateDeviceResult {
    const timestamp = isoNow(now);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existingRow = this.db
        .prepare('SELECT * FROM devices WHERE license_id = ? AND device_id = ?')
        .get(licenseId, deviceId) as RawRow | undefined;
      if (existingRow) {
        const existing = rowToDevice(existingRow);
        if (existing.releasedAt === null) {
          this.db
            .prepare(
              'UPDATE devices SET last_seen_at = ?, device_name = COALESCE(?, device_name) WHERE id = ?',
            )
            .run(timestamp, deviceName, existing.id);
          const updated = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(existing.id) as
            | RawRow
            | undefined;
          this.db.exec('COMMIT');
          return { ok: true, device: rowToDevice(updated ?? existingRow) };
        }
      }
      const activeCount = this.countActiveDevices(licenseId);
      if (activeCount >= MAX_DEVICES) {
        const devices = this.getActiveDevices(licenseId);
        this.db.exec('COMMIT');
        return { ok: false, devices };
      }
      if (existingRow) {
        const existingId = Number(existingRow.id);
        this.db
          .prepare(
            `UPDATE devices
             SET released_at = NULL, activated_at = ?, last_seen_at = ?, device_name = COALESCE(?, device_name)
             WHERE id = ?`,
          )
          .run(timestamp, timestamp, deviceName, existingId);
        const updated = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(existingId) as
          | RawRow
          | undefined;
        this.db.exec('COMMIT');
        return { ok: true, device: rowToDevice(updated ?? existingRow) };
      }
      const result = this.db
        .prepare(
          `INSERT INTO devices (license_id, device_id, device_name, activated_at, last_seen_at, released_at)
           VALUES (?, ?, ?, ?, ?, NULL)`,
        )
        .run(licenseId, deviceId, deviceName, timestamp, timestamp);
      const inserted = this.db
        .prepare('SELECT * FROM devices WHERE id = ?')
        .get(Number(result.lastInsertRowid)) as RawRow | undefined;
      this.db.exec('COMMIT');
      if (!inserted) throw new Error('激活设备后未能读取记录');
      return { ok: true, device: rowToDevice(inserted) };
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // 事务可能已结束。
      }
      throw error;
    }
  }

  /** 更新有效设备的最近活跃时间；设备不在有效设备列表中时返回 false。 */
  touchDevice(licenseId: string, deviceId: string, now?: number): boolean {
    const timestamp = isoNow(now);
    const result = this.db
      .prepare(
        'UPDATE devices SET last_seen_at = ? WHERE license_id = ? AND device_id = ? AND released_at IS NULL',
      )
      .run(timestamp, licenseId, deviceId);
    return Number(result.changes) > 0;
  }

  /** 释放某授权下的指定设备名额（幂等）；返回是否实际释放。 */
  releaseDevice(licenseId: string, deviceId: string, now?: number): boolean {
    const result = this.db
      .prepare(
        'UPDATE devices SET released_at = ? WHERE license_id = ? AND device_id = ? AND released_at IS NULL',
      )
      .run(isoNow(now), licenseId, deviceId);
    return Number(result.changes) > 0;
  }

  /** 按邮箱释放设备名额（可指定 deviceId 或释放全部）；返回本次实际释放的 deviceId 列表。 */
  releaseDevices(options: ReleaseDevicesOptions): string[] {
    const timestamp = isoNow(options.now);
    // 同上：查询与释放同处一个写事务，返回值只包含本次真正被更新的设备
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const active = this.db
        .prepare(
          `SELECT d.id, d.device_id
           FROM devices d JOIN licenses l ON l.id = d.license_id
           WHERE l.email = ? AND d.released_at IS NULL
           ORDER BY d.id ASC`,
        )
        .all(options.email) as RawRow[];
      const targets = active.filter((row) => {
        if (options.all === true) return true;
        if (options.deviceId !== undefined) return asString(row.device_id) === options.deviceId;
        return false;
      });
      const update = this.db.prepare(
        'UPDATE devices SET released_at = ? WHERE id = ? AND released_at IS NULL',
      );
      const released: string[] = [];
      for (const row of targets) {
        const result = update.run(timestamp, Number(row.id));
        if (Number(result.changes) > 0) released.push(asString(row.device_id));
      }
      this.db.exec('COMMIT');
      return released;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
