import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateLicenseKey, hashLicenseKey, writeKeyPair } from '../src/keys.ts';
import {
  createServer,
  type LicenseServerHandle,
  resolveServerConfig,
  startFromEnv,
} from '../src/server.ts';

const ADMIN_TOKEN = 'test-admin-token-0123456789abcdef';
const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

let tempDir: string;
let handle: LicenseServerHandle;
let clock: number;

interface TempServerOptions {
  adminToken?: string | undefined;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  dbName?: string;
  corsOrigins?: readonly string[];
}

async function startTempServer(options: TempServerOptions = {}): Promise<LicenseServerHandle> {
  const privateKeyPath = join(tempDir, 'keys', 'private.pem');
  if (!existsSync(privateKeyPath)) writeKeyPair(privateKeyPath);
  const adminToken = 'adminToken' in options ? options.adminToken : ADMIN_TOKEN;
  return createServer({
    dbPath: join(tempDir, options.dbName ?? 'licenses.db'),
    privateKeyPath,
    host: '127.0.0.1',
    port: 0,
    rateLimitMax: options.rateLimitMax ?? 0,
    rateLimitWindowMs: options.rateLimitWindowMs ?? 60_000,
    corsOrigins: options.corsOrigins,
    adminToken,
    now: () => clock,
  });
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-admin-'));
  clock = Date.parse('2026-12-17T08:00:00.000Z');
  handle = await startTempServer();
});

afterEach(async () => {
  await handle.close();
  rmSync(tempDir, { recursive: true, force: true });
});

interface AdminLicenseDevice {
  deviceId: string;
  deviceName: string | null;
  activatedAt: string;
  lastSeenAt: string;
  releasedAt: string | null;
}

interface AdminLicenseEntry {
  id: string;
  email: string;
  status: 'active' | 'revoked';
  note: string | null;
  createdAt: string;
  revokedAt: string | null;
  activeDevices: number;
  totalDevices: number;
  devices: AdminLicenseDevice[];
}

interface AdminLicensesBody {
  stats: {
    totalLicenses: number;
    activeLicenses: number;
    revokedLicenses: number;
    activeDevices: number;
    totalDevices: number;
  };
  maxDevices: number;
  generatedAt: string;
  licenses: AdminLicenseEntry[];
}

interface ApiErrorBody {
  code: string;
  message?: string;
}

function authHeaders(token: string = ADMIN_TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function seedLicense(
  email: string,
  options: { note?: string | null; now?: number } = {},
): { key: string; licenseId: string } {
  const key = generateLicenseKey();
  const license = handle.store.issueLicense({
    email,
    keyHash: hashLicenseKey(key),
    note: options.note ?? null,
    now: options.now,
  });
  return { key, licenseId: license.id };
}

async function getAdmin(
  path = '/api/admin/licenses',
  init: RequestInit = {},
  baseUrl: string = handle.url,
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

describe('管理后台鉴权与开关', () => {
  it('未配置或空白 LICENSE_ADMIN_TOKEN 时返回 503 admin_disabled，/admin 页面仍可访问', async () => {
    for (const adminToken of [undefined, '', '   ']) {
      const disabled = await startTempServer({
        adminToken,
        dbName: `disabled-${String(adminToken).trim().length}.db`,
      });
      try {
        const response = await getAdmin(
          '/api/admin/licenses',
          { headers: { Origin: 'http://localhost:5173', ...authHeaders() } },
          disabled.url,
        );
        expect(response.status).toBe(503);
        expect(response.headers.get('access-control-allow-origin')).toBeNull();
        const body = (await response.json()) as ApiErrorBody;
        expect(body.code).toBe('admin_disabled');
        expect(typeof body.message).toBe('string');
        expect(JSON.stringify(body)).not.toContain(ADMIN_TOKEN);

        const page = await fetch(`${disabled.url}/admin`);
        expect(page.status).toBe(200);
      } finally {
        await disabled.close();
      }
    }
  });

  it('缺失/格式错误/错误 Bearer 返回 401，正确令牌返回 200，响应体不含令牌', async () => {
    const missing = await getAdmin();
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe('Bearer');
    const missingBody = (await missing.json()) as ApiErrorBody;
    expect(missingBody.code).toBe('unauthorized');
    expect(JSON.stringify(missingBody)).not.toContain(ADMIN_TOKEN);

    for (const header of [
      '',
      'Basic abc',
      `Bearer`,
      `Bearer ${ADMIN_TOKEN}x`,
      'Bearer wrong-token',
    ]) {
      const response = await getAdmin('/api/admin/licenses', {
        headers: header === '' ? {} : { Authorization: header },
      });
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe('Bearer');
      const raw = await response.text();
      expect(raw).not.toContain(ADMIN_TOKEN);
      expect(raw).not.toContain('wrong-token');
      expect((JSON.parse(raw) as ApiErrorBody).code).toBe('unauthorized');
    }

    const ok = await getAdmin('/api/admin/licenses', { headers: authHeaders() });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as AdminLicensesBody;
    expect(okBody.stats.totalLicenses).toBe(0);
    expect(JSON.stringify(okBody)).not.toContain(ADMIN_TOKEN);

    // Bearer 方案大小写不敏感，令牌两侧空白会被忽略
    const padded = await getAdmin('/api/admin/licenses', {
      headers: { Authorization: `bearer   ${ADMIN_TOKEN}   ` },
    });
    expect(padded.status).toBe(200);
  });

  it('所有 /api/admin/* 未知路径在鉴权后返回 404，未带令牌返回 401', async () => {
    const unknownNoAuth = await getAdmin();
    expect(unknownNoAuth.status).toBe(401);
    await unknownNoAuth.text();

    const unknownAuthed = await getAdmin('/api/admin/nope', { headers: authHeaders() });
    expect(unknownAuthed.status).toBe(404);
    expect(unknownAuthed.headers.get('access-control-allow-origin')).toBeNull();
    expect(((await unknownAuthed.json()) as ApiErrorBody).code).toBe('not_found');
  });

  it('resolveServerConfig 正确解析 LICENSE_ADMIN_TOKEN 默认值与 trim', () => {
    const fakeCwd = join(tempDir, 'fake-repo');
    expect(resolveServerConfig({}, fakeCwd).adminToken).toBe('');
    expect(resolveServerConfig({ LICENSE_ADMIN_TOKEN: '   ' }, fakeCwd).adminToken).toBe('');
    expect(resolveServerConfig({ LICENSE_ADMIN_TOKEN: '  abc123  ' }, fakeCwd).adminToken).toBe(
      'abc123',
    );
  });

  it('startFromEnv 传递管理员令牌，日志不含令牌，短令牌打印一次警告', async () => {
    const shortToken = 'admin-token';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const envServer = await startFromEnv(
        {
          LICENSE_PORT: '0',
          LICENSE_HOST: '127.0.0.1',
          LICENSE_DB_PATH: join(tempDir, 'env-admin.db'),
          LICENSE_PRIVATE_KEY_PATH: join(tempDir, 'keys', 'private.pem'),
          LICENSE_RATE_LIMIT_MAX: '0',
          LICENSE_ADMIN_TOKEN: `  ${shortToken}  `,
        },
        tempDir,
      );
      try {
        const response = await getAdmin(
          '/api/admin/licenses',
          { headers: authHeaders(shortToken) },
          envServer.url,
        );
        expect(response.status).toBe(200);
        const logs = logSpy.mock.calls.map((args) => args.join(' ')).join('\n');
        const warns = warnSpy.mock.calls.map((args) => args.join(' ')).join('\n');
        expect(logs).not.toContain(shortToken);
        expect(warns).not.toContain(shortToken);
        expect(logs).toContain('/admin');
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warns).toContain('过短');
      } finally {
        await envServer.close();
      }
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});

describe('GET /api/admin/licenses 数据与筛选', () => {
  it('返回授权、设备、统计与排序，且不暴露敏感字段', async () => {
    const t0 = clock;
    const oldLic = seedLicense('old@example.com', { note: '测试订单 Alpha', now: t0 - 3000 });
    const midLic = seedLicense('Mid@Example.com', { note: 'VIP 客户', now: t0 - 2000 });
    const newLic = seedLicense('new@example.com', { note: null, now: t0 - 1000 });

    handle.store.activateDevice(oldLic.licenseId, 'd1', 'Windows · Mdleaf', t0 - 2900);
    handle.store.activateDevice(oldLic.licenseId, 'd2', 'macOS · Mdleaf', t0 - 2800);
    handle.store.releaseDevice(oldLic.licenseId, 'd2', t0 - 2700);
    handle.store.activateDevice(midLic.licenseId, 'd3', null, t0 - 1900);
    handle.store.activateDevice(newLic.licenseId, 'd4', 'Linux · Mdleaf', t0 - 900);
    handle.store.revokeLicenses({ email: 'new@example.com', now: t0 - 500 });

    const response = await getAdmin('/api/admin/licenses', { headers: authHeaders() });
    expect(response.status).toBe(200);
    const raw = await response.text();
    for (const secret of [oldLic.key, midLic.key, newLic.key, 'keyHash', 'key_hash']) {
      expect(raw).not.toContain(secret);
    }
    const body = JSON.parse(raw) as AdminLicensesBody;
    expect(body.maxDevices).toBe(2);
    expect(body.generatedAt).toBe(new Date(t0).toISOString());
    expect(body.stats).toEqual({
      totalLicenses: 3,
      activeLicenses: 2,
      revokedLicenses: 1,
      activeDevices: 2,
      totalDevices: 4,
    });
    expect(body.licenses.map((item) => item.id)).toEqual([
      newLic.licenseId,
      midLic.licenseId,
      oldLic.licenseId,
    ]);

    const revokedEntry = body.licenses[0]!;
    expect(Object.keys(revokedEntry).sort()).toEqual([
      'activeDevices',
      'createdAt',
      'devices',
      'email',
      'id',
      'note',
      'revokedAt',
      'status',
      'totalDevices',
    ]);
    expect(revokedEntry.status).toBe('revoked');
    expect(revokedEntry.revokedAt).toBe(new Date(t0 - 500).toISOString());
    expect(revokedEntry.activeDevices).toBe(0);
    expect(revokedEntry.totalDevices).toBe(1);
    expect(revokedEntry.note).toBeNull();
    expect(revokedEntry.devices).toEqual([
      {
        deviceId: 'd4',
        deviceName: 'Linux · Mdleaf',
        activatedAt: new Date(t0 - 900).toISOString(),
        lastSeenAt: new Date(t0 - 900).toISOString(),
        releasedAt: null,
      },
    ]);

    const oldEntry = body.licenses[2]!;
    expect(oldEntry.status).toBe('active');
    expect(oldEntry.note).toBe('测试订单 Alpha');
    expect(oldEntry.activeDevices).toBe(1);
    expect(oldEntry.totalDevices).toBe(2);
    expect(oldEntry.devices.map((device) => device.deviceId)).toEqual(['d1', 'd2']);
    expect(oldEntry.devices[0]?.releasedAt).toBeNull();
    expect(oldEntry.devices[1]?.releasedAt).toBe(new Date(t0 - 2700).toISOString());
    for (const device of oldEntry.devices) {
      expect(Object.keys(device).sort()).toEqual([
        'activatedAt',
        'deviceId',
        'deviceName',
        'lastSeenAt',
        'releasedAt',
      ]);
      expect(device).not.toHaveProperty('id');
      expect(device).not.toHaveProperty('licenseId');
    }
  });

  it('同一创建时间按 id 倒序排序', async () => {
    const sameTime = clock - 1000;
    const first = seedLicense('a@example.com', { now: sameTime });
    const second = seedLicense('b@example.com', { now: sameTime });
    const response = await getAdmin('/api/admin/licenses', { headers: authHeaders() });
    const body = (await response.json()) as AdminLicensesBody;
    expect(body.licenses.map((item) => item.id)).toEqual(
      [first.licenseId, second.licenseId].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)),
    );
  });

  it('q 不区分大小写匹配邮箱或备注，status 筛选有效，stats 不受筛选影响', async () => {
    const alpha = seedLicense('alpha@example.com', { note: '订单 Alpha 123', now: clock - 3000 });
    const beta = seedLicense('beta@example.com', { note: 'VIP 客户', now: clock - 2000 });
    const gamma = seedLicense('gamma@example.com', { note: null, now: clock - 1000 });
    handle.store.activateDevice(alpha.licenseId, 'd1', 'PC', clock - 2900);
    handle.store.revokeLicenses({ email: 'gamma@example.com', now: clock - 500 });

    const byEmail = await getAdmin('/api/admin/licenses?q=ALPHA%40EXAMPLE', {
      headers: authHeaders(),
    });
    expect(byEmail.status).toBe(200);
    const byEmailBody = (await byEmail.json()) as AdminLicensesBody;
    expect(byEmailBody.licenses.map((item) => item.id)).toEqual([alpha.licenseId]);
    expect(byEmailBody.stats).toEqual({
      totalLicenses: 3,
      activeLicenses: 2,
      revokedLicenses: 1,
      activeDevices: 1,
      totalDevices: 1,
    });

    const byNote = await getAdmin('/api/admin/licenses?q=%20vip%20', { headers: authHeaders() });
    const byNoteBody = (await byNote.json()) as AdminLicensesBody;
    expect(byNoteBody.licenses.map((item) => item.id)).toEqual([beta.licenseId]);
    expect(byNoteBody.stats.totalLicenses).toBe(3);

    const active = await getAdmin('/api/admin/licenses?status=active', { headers: authHeaders() });
    const activeBody = (await active.json()) as AdminLicensesBody;
    expect(activeBody.licenses.map((item) => item.id)).toEqual([beta.licenseId, alpha.licenseId]);
    expect(activeBody.stats.revokedLicenses).toBe(1);

    const revoked = await getAdmin('/api/admin/licenses?status=revoked', {
      headers: authHeaders(),
    });
    const revokedBody = (await revoked.json()) as AdminLicensesBody;
    expect(revokedBody.licenses.map((item) => item.id)).toEqual([gamma.licenseId]);
    expect(revokedBody.stats.totalLicenses).toBe(3);

    const combined = await getAdmin('/api/admin/licenses?status=active&q=alpha', {
      headers: authHeaders(),
    });
    expect(((await combined.json()) as AdminLicensesBody).licenses.map((item) => item.id)).toEqual([
      alpha.licenseId,
    ]);

    const emptyStatus = await getAdmin('/api/admin/licenses?status=', { headers: authHeaders() });
    expect(((await emptyStatus.json()) as AdminLicensesBody).licenses).toHaveLength(3);

    const noMatch = await getAdmin('/api/admin/licenses?q=nobody', { headers: authHeaders() });
    const noMatchBody = (await noMatch.json()) as AdminLicensesBody;
    expect(noMatchBody.licenses).toEqual([]);
    expect(noMatchBody.stats.totalLicenses).toBe(3);

    for (const query of ['status=deleted', 'status=ACTIVE', `q=${'a'.repeat(201)}`]) {
      const bad = await getAdmin(`/api/admin/licenses?${query}`, { headers: authHeaders() });
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as ApiErrorBody).code).toBe('invalid_request');
    }
  });

  it('只读：非 GET 方法返回 405 method_not_allowed', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await getAdmin('/api/admin/licenses', {
        method,
        headers: authHeaders(),
      });
      expect(response.status).toBe(405);
      expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
    }
  });
});

describe('POST /api/admin/release 按邮箱解除设备绑定', () => {
  async function postRelease(
    body: string,
    options: {
      headers?: Record<string, string>;
      baseUrl?: string;
      method?: string;
    } = {},
  ): Promise<Response> {
    const method = options.method ?? 'POST';
    return fetch(`${options.baseUrl ?? handle.url}/api/admin/release`, {
      method,
      headers: options.headers ?? {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      ...(method === 'GET' ? {} : { body }),
    });
  }

  it('按邮箱释放一个授权下多台设备，展示释放时间并恢复名额可再激活新设备', async () => {
    const { key, licenseId } = seedLicense('user@example.com');
    handle.store.activateDevice(licenseId, 'd1', 'PC', clock - 3000);
    handle.store.activateDevice(licenseId, 'd2', 'Laptop', clock - 2000);

    const response = await postRelease(JSON.stringify({ email: '  User@Example.com  ' }), {
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    const raw = await response.text();
    expect(raw).not.toContain(key);
    expect(raw).not.toContain('keyHash');
    expect(raw).not.toContain('key_hash');
    const body = JSON.parse(raw) as { email: string; released: number; deviceIds: string[] };
    expect(body).toEqual({ email: 'user@example.com', released: 2, deviceIds: ['d1', 'd2'] });

    const admin = await getAdmin('/api/admin/licenses', { headers: authHeaders() });
    expect(admin.status).toBe(200);
    const adminBody = (await admin.json()) as AdminLicensesBody;
    const entry = adminBody.licenses.find((item) => item.id === licenseId)!;
    expect(entry.activeDevices).toBe(0);
    expect(entry.totalDevices).toBe(2);
    expect(entry.devices.map((device) => device.releasedAt)).toEqual([
      new Date(clock).toISOString(),
      new Date(clock).toISOString(),
    ]);
    expect(adminBody.stats.activeDevices).toBe(0);

    // 名额已恢复：可以再激活新设备
    clock += 1000;
    for (const deviceId of ['d3', 'd4']) {
      const activate = await fetch(`${handle.url}/api/license/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user@example.com', key, deviceId }),
      });
      expect(activate.status).toBe(200);
      await activate.text();
    }
    expect(handle.store.countActiveDevices(licenseId)).toBe(2);
  });

  it('同一邮箱有多个授权时释放全部关联授权的有效设备（含已吊销授权）', async () => {
    const first = seedLicense('multi@example.com', { now: clock - 3000 });
    const second = seedLicense('multi@example.com', { now: clock - 2000 });
    handle.store.activateDevice(first.licenseId, 'd1', 'PC', clock - 2900);
    handle.store.activateDevice(first.licenseId, 'd2', 'Laptop', clock - 2800);
    handle.store.activateDevice(second.licenseId, 'd3', 'Other', clock - 1900);
    handle.store.releaseDevice(first.licenseId, 'd2', clock - 2500);
    handle.store.revokeLicenses({
      email: 'multi@example.com',
      keyHash: handle.store.findLicenseById(second.licenseId)!.keyHash,
      now: clock - 1000,
    });

    const response = await postRelease(JSON.stringify({ email: 'multi@example.com' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      email: 'multi@example.com',
      released: 2,
      deviceIds: ['d1', 'd3'],
    });
    expect(handle.store.countActiveDevices(first.licenseId)).toBe(0);
    expect(handle.store.countActiveDevices(second.licenseId)).toBe(0);

    // 幂等：已无有效设备时返回 0 与空数组
    const again = await postRelease(JSON.stringify({ email: 'multi@example.com' }));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({
      email: 'multi@example.com',
      released: 0,
      deviceIds: [],
    });
  });

  it('没有有效设备时返回 released: 0 与空数组，重复调用幂等', async () => {
    seedLicense('empty@example.com');
    for (let i = 0; i < 2; i += 1) {
      const response = await postRelease(JSON.stringify({ email: 'empty@example.com' }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        email: 'empty@example.com',
        released: 0,
        deviceIds: [],
      });
    }
  });

  it('未知邮箱返回 404 not_found，不泄露令牌', async () => {
    const response = await postRelease(JSON.stringify({ email: 'nobody@example.com' }), {
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
    });
    expect(response.status).toBe(404);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    const raw = await response.text();
    expect(raw).not.toContain(ADMIN_TOKEN);
    const body = JSON.parse(raw) as ApiErrorBody;
    expect(body.code).toBe('not_found');
    expect(body.message).toBe('该邮箱没有授权记录');
  });

  it('缺少/非法 email、畸形 JSON、空请求体、非对象 JSON 均返回 400 invalid_request', async () => {
    const badBodies = [
      '{}',
      JSON.stringify({ email: '' }),
      JSON.stringify({ email: '   ' }),
      JSON.stringify({ email: 123 }),
      JSON.stringify({ email: null }),
      JSON.stringify({ email: 'not-an-email' }),
      JSON.stringify({ email: ['a@example.com'] }),
      '[]',
      '"a@example.com"',
      '{',
      '',
    ];
    for (const body of badBodies) {
      const response = await postRelease(body);
      expect(response.status).toBe(400);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      const errorBody = (await response.json()) as ApiErrorBody;
      expect(errorBody.code).toBe('invalid_request');
      expect(typeof errorBody.message).toBe('string');
    }
    // 仅传 licenseId/deviceId/all 不再被接受
    for (const payload of [
      { licenseId: 'lic_x', deviceId: 'd1' },
      { licenseId: 'lic_x', all: true },
      { deviceId: 'd1' },
      { all: true },
    ]) {
      const response = await postRelease(JSON.stringify(payload));
      expect(response.status).toBe(400);
      expect(((await response.json()) as ApiErrorBody).code).toBe('invalid_request');
    }
  });

  it('仅允许 POST，其它方法返回 405 method_not_allowed', async () => {
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
      const response = await postRelease(JSON.stringify({ email: 'user@example.com' }), {
        method,
      });
      expect(response.status).toBe(405);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
    }
  });

  it('无令牌/错误令牌返回 401，未配置令牌返回 503，后台响应无 ACAO', async () => {
    const body = JSON.stringify({ email: 'user@example.com' });
    const missing = await postRelease(body, {
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    });
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe('Bearer');
    expect(missing.headers.get('access-control-allow-origin')).toBeNull();
    expect(((await missing.json()) as ApiErrorBody).code).toBe('unauthorized');

    const wrong = await postRelease(body, {
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
        ...authHeaders('wrong-token'),
      },
    });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('www-authenticate')).toBe('Bearer');
    expect(wrong.headers.get('access-control-allow-origin')).toBeNull();
    expect(((await wrong.json()) as ApiErrorBody).code).toBe('unauthorized');

    const disabled = await startTempServer({
      adminToken: undefined,
      dbName: 'release-disabled.db',
    });
    try {
      const response = await fetch(`${disabled.url}/api/admin/release`, {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body,
      });
      expect(response.status).toBe(503);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(((await response.json()) as ApiErrorBody).code).toBe('admin_disabled');
    } finally {
      await disabled.close();
    }
  });

  it('解除绑定请求与管理接口共用独立限速桶，限速先于鉴权', async () => {
    const limited = await startTempServer({
      dbName: 'release-limit.db',
      adminToken: ADMIN_TOKEN,
      rateLimitMax: 1,
      rateLimitWindowMs: 60_000,
    });
    try {
      const first = await fetch(`${limited.url}/api/admin/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ email: 'nobody@example.com' }),
      });
      expect(first.status).toBe(404);
      await first.text();
      const blocked = await fetch(`${limited.url}/api/admin/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ email: 'nobody@example.com' }),
      });
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('access-control-allow-origin')).toBeNull();
      expect(((await blocked.json()) as ApiErrorBody).code).toBe('rate_limited');
    } finally {
      await limited.close();
    }
  });
});

describe('管理后台静态页面与安全头', () => {
  it('/admin、app.js、styles.css 返回正确内容类型与安全头', async () => {
    const expectations: Array<[string, string, string]> = [
      ['/admin', 'text/html; charset=utf-8', 'Mdleaf'],
      ['/admin/', 'text/html; charset=utf-8', 'Mdleaf'],
      ['/admin/app.js', 'application/javascript; charset=utf-8', 'sessionStorage'],
      ['/admin/styles.css', 'text/css; charset=utf-8', '.stats-grid'],
    ];
    for (const [path, contentType, marker] of expectations) {
      const response = await fetch(`${handle.url}${path}`, {
        headers: { Origin: 'https://evil.example' },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(contentType);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.get('content-security-policy')).toBe(EXPECTED_CSP);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      const body = await response.text();
      expect(body).toContain(marker);
    }
  });

  it('页面使用同源脚本、无内联脚本/事件处理器/内联样式，脚本不使用危险 API 或 localStorage', async () => {
    const html = await (await fetch(`${handle.url}/admin`)).text();
    const js = await (await fetch(`${handle.url}/admin/app.js`)).text();
    expect(html).toContain('src="/admin/app.js"');
    expect(html).toContain('href="/admin/styles.css"');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(js).not.toContain('innerHTML');
    expect(js).not.toContain('eval(');
    expect(js).not.toContain('localStorage');
    expect(js).not.toContain('document.write');
    expect(js).toContain('sessionStorage');
    expect(js).toContain('/api/admin/licenses');
  });

  it('未知 /admin/* 返回 404，非 GET 返回 405，不带 CORS', async () => {
    for (const path of ['/admin/unknown.js', '/admin/index.html', '/admin/sub/../package.json']) {
      const response = await fetch(`${handle.url}${path}`, {
        headers: { Origin: 'http://localhost:5173' },
      });
      expect(response.status).toBe(404);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      await response.text();
    }
    for (const method of ['POST', 'PUT', 'DELETE']) {
      for (const path of ['/admin', '/admin/app.js', '/admin/styles.css']) {
        const response = await fetch(`${handle.url}${path}`, {
          method,
          headers: { Origin: 'http://localhost:5173' },
        });
        expect(response.status).toBe(405);
        expect(response.headers.get('access-control-allow-origin')).toBeNull();
        expect(((await response.json()) as ApiErrorBody).code).toBe('method_not_allowed');
      }
    }
  });
});

describe('CORS 隔离与限速', () => {
  it('后台路径即使带 Origin 也不返回 ACAO，公开 API 保持原有 CORS 与 OPTIONS 行为', async () => {
    const origin = 'https://app.example';
    const adminApi = await getAdmin('/api/admin/licenses', {
      headers: { Origin: origin, ...authHeaders() },
    });
    expect(adminApi.status).toBe(200);
    expect(adminApi.headers.get('access-control-allow-origin')).toBeNull();
    expect(adminApi.headers.get('access-control-allow-methods')).toBeNull();
    await adminApi.text();

    const adminPage = await fetch(`${handle.url}/admin`, { headers: { Origin: origin } });
    expect(adminPage.status).toBe(200);
    expect(adminPage.headers.get('access-control-allow-origin')).toBeNull();
    await adminPage.text();

    const adminPreflight = await fetch(`${handle.url}/api/admin/licenses`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
    });
    expect(adminPreflight.status).toBe(204);
    expect(adminPreflight.headers.get('access-control-allow-origin')).toBeNull();

    const adminPagePreflight = await fetch(`${handle.url}/admin`, {
      method: 'OPTIONS',
      headers: { Origin: origin },
    });
    expect(adminPagePreflight.status).toBe(204);
    expect(adminPagePreflight.headers.get('access-control-allow-origin')).toBeNull();

    const health = await fetch(`${handle.url}/health`, { headers: { Origin: origin } });
    expect(health.status).toBe(200);
    expect(health.headers.get('access-control-allow-origin')).toBe('*');
    expect(health.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
    expect(health.headers.get('access-control-allow-headers')).toBe('Content-Type');

    const publicPreflight = await fetch(`${handle.url}/api/license/activate`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
    });
    expect(publicPreflight.status).toBe(204);
    expect(publicPreflight.headers.get('access-control-allow-origin')).toBe('*');

    const activate = await fetch(`${handle.url}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ email: 'bad', key: 'bad', deviceId: 'd1' }),
    });
    expect(activate.status).toBe(400);
    expect(activate.headers.get('access-control-allow-origin')).toBe('*');
    await activate.text();
  });

  it('配置 CORS 白名单时后台仍不回显 Origin', async () => {
    const limited = await startTempServer({
      dbName: 'admin-cors.db',
      corsOrigins: ['https://app.example'],
    });
    try {
      const adminApi = await getAdmin(
        '/api/admin/licenses',
        { headers: { Origin: 'https://app.example', ...authHeaders() } },
        limited.url,
      );
      expect(adminApi.status).toBe(200);
      expect(adminApi.headers.get('access-control-allow-origin')).toBeNull();
      await adminApi.text();

      const page = await fetch(`${limited.url}/admin`, {
        headers: { Origin: 'https://app.example' },
      });
      expect(page.status).toBe(200);
      expect(page.headers.get('access-control-allow-origin')).toBeNull();
      await page.text();

      const health = await fetch(`${limited.url}/health`, {
        headers: { Origin: 'https://app.example' },
      });
      expect(health.headers.get('access-control-allow-origin')).toBe('https://app.example');
      await health.text();
    } finally {
      await limited.close();
    }
  });

  it('管理接口独立按 IP 限速，限速先于鉴权判定，且不影响公开 API', async () => {
    const limited = await startTempServer({
      dbName: 'admin-limit.db',
      adminToken: ADMIN_TOKEN,
      rateLimitMax: 1,
      rateLimitWindowMs: 60_000,
    });
    try {
      const wrong = await getAdmin(
        '/api/admin/licenses',
        { headers: authHeaders('wrong-token') },
        limited.url,
      );
      expect(wrong.status).toBe(401);
      await wrong.text();

      // 第 2 次即使携带正确令牌也在鉴权前被限速
      const blocked = await getAdmin(
        '/api/admin/licenses',
        { headers: authHeaders() },
        limited.url,
      );
      expect(blocked.status).toBe(429);
      expect(((await blocked.json()) as ApiErrorBody).code).toBe('rate_limited');

      // 公开 API 使用各自独立的限速桶，不受管理接口配额影响
      const health = await fetch(`${limited.url}/health`);
      expect(health.status).toBe(200);
      const activate = await fetch(`${limited.url}/api/license/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'nobody@example.com',
          key: generateLicenseKey(),
          deviceId: 'd1',
        }),
      });
      expect(activate.status).toBe(403);
      await activate.text();

      clock += 60_001;
      const recovered = await getAdmin(
        '/api/admin/licenses',
        { headers: authHeaders() },
        limited.url,
      );
      expect(recovered.status).toBe(200);
      await recovered.text();
    } finally {
      await limited.close();
    }
  });
});
