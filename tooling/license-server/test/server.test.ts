import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  generateLicenseKey,
  hashLicenseKey,
  verifyLicenseToken,
  writeKeyPair,
} from '../src/keys.ts';
import {
  createServer,
  type LicenseServerHandle,
  resolveServerConfig,
  startFromEnv,
} from '../src/server.ts';

let tempDir: string;
let handle: LicenseServerHandle;
let clock: number;

async function startTempServer(
  options: {
    rateLimitMax?: number;
    rateLimitWindowMs?: number;
    dbName?: string;
    devKey?: boolean;
    privateKeyPath?: string;
    trustProxy?: boolean;
  } = {},
): Promise<LicenseServerHandle> {
  const privateKeyPath = options.privateKeyPath ?? join(tempDir, 'keys', 'private.pem');
  if (options.privateKeyPath === undefined && !existsSync(privateKeyPath)) {
    writeKeyPair(privateKeyPath);
  }
  return createServer({
    dbPath: join(tempDir, options.dbName ?? 'licenses.db'),
    privateKeyPath,
    host: '127.0.0.1',
    port: 0,
    devKey: options.devKey,
    rateLimitMax: options.rateLimitMax ?? 0,
    rateLimitWindowMs: options.rateLimitWindowMs ?? 60_000,
    trustProxy: options.trustProxy,
    now: () => clock,
  });
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'mdlf-server-'));
  clock = Date.parse('2026-12-17T08:00:00.000Z');
  handle = await startTempServer();
});

afterEach(async () => {
  await handle.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function issueInServer(email = 'user@example.com'): { key: string; licenseId: string } {
  const key = generateLicenseKey();
  const license = handle.store.issueLicense({ email, keyHash: hashLicenseKey(key), note: null });
  return { key, licenseId: license.id };
}

interface ApiErrorBody {
  code: string;
  message?: string;
  maxDevices?: number;
  devices?: Array<{ deviceId: string; current: boolean; deviceName: string | null }>;
}

async function postJson(
  path: string,
  body: unknown,
  baseUrl: string = handle.url,
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function expectCors(response: Response): void {
  expect(response.headers.get('access-control-allow-origin')).toBe('*');
  expect(response.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
  expect(response.headers.get('access-control-allow-headers')).toBe('Content-Type');
}

describe('HTTP 基础行为', () => {
  it('GET /health 返回 { ok: true } 且带 CORS 头', async () => {
    const response = await fetch(`${handle.url}/health`);
    expect(response.status).toBe(200);
    expectCors(response);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('OPTIONS 预检返回 204、空响应体与正确 CORS 头', async () => {
    for (const path of ['/api/license/activate', '/api/license/validate', '/health']) {
      const response = await fetch(`${handle.url}${path}`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type',
        },
      });
      expect(response.status).toBe(204);
      expectCors(response);
      expect(await response.text()).toBe('');
    }
  });

  it('配置 CORS 白名单后只对允许来源回显 Origin，其它来源不带 ACAO', async () => {
    const limited = await createServer({
      dbPath: join(tempDir, 'cors.db'),
      privateKeyPath: join(tempDir, 'keys', 'private.pem'),
      host: '127.0.0.1',
      port: 0,
      rateLimitMax: 0,
      corsOrigins: ['https://app.example', 'tauri://localhost'],
    });
    try {
      for (const origin of ['https://app.example', 'tauri://localhost']) {
        const allowed = await fetch(`${limited.url}/health`, { headers: { Origin: origin } });
        expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
        expect(allowed.headers.get('vary')).toBe('Origin');
      }
      const denied = await fetch(`${limited.url}/health`, {
        headers: { Origin: 'https://evil.example' },
      });
      expect(denied.headers.get('access-control-allow-origin')).toBeNull();

      const preflight = await fetch(`${limited.url}/api/license/activate`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
    } finally {
      await limited.close();
    }
  });

  it('未知路径 404、错误方法 405，错误体均为 { code, message }', async () => {
    const notFound = await fetch(`${handle.url}/api/unknown`);
    expect(notFound.status).toBe(404);
    expectCors(notFound);
    const notFoundBody = (await notFound.json()) as ApiErrorBody;
    expect(notFoundBody.code).toBe('not_found');
    expect(typeof notFoundBody.message).toBe('string');

    const wrongMethod = await fetch(`${handle.url}/api/license/activate`);
    expect(wrongMethod.status).toBe(405);
    expectCors(wrongMethod);
    expect(((await wrongMethod.json()) as ApiErrorBody).code).toBe('method_not_allowed');
  });

  it('畸形 JSON、非对象 JSON 返回 400 invalid_request', async () => {
    for (const body of ['{bad json', '[]', '"string"', '', 'null']) {
      const response = await postJson('/api/license/activate', body);
      expect(response.status).toBe(400);
      expectCors(response);
      const data = (await response.json()) as ApiErrorBody;
      expect(data.code).toBe('invalid_request');
      expect(typeof data.message).toBe('string');
    }
  });
});

describe('POST /api/license/activate', () => {
  it('激活成功返回令牌与设备列表，令牌可验签且 payload 正确', async () => {
    const { key, licenseId } = issueInServer('user@example.com');
    const response = await postJson('/api/license/activate', {
      email: '  User@Example.COM ',
      key: ` ${key.toLowerCase()} `,
      deviceId: 'device-1',
      deviceName: 'Windows · Mdleaf',
    });
    expect(response.status).toBe(200);
    expectCors(response);
    const body = (await response.json()) as {
      token: string;
      email: string;
      licenseId: string;
      maxDevices: number;
      devices: Array<{
        deviceId: string;
        deviceName: string | null;
        activatedAt: string;
        lastSeenAt: string;
        current: boolean;
      }>;
    };
    expect(body.email).toBe('user@example.com');
    expect(body.licenseId).toBe(licenseId);
    expect(body.maxDevices).toBe(2);
    expect(body.devices).toHaveLength(1);
    expect(body.devices[0]).toEqual({
      deviceId: 'device-1',
      deviceName: 'Windows · Mdleaf',
      activatedAt: new Date(clock).toISOString(),
      lastSeenAt: new Date(clock).toISOString(),
      current: true,
    });
    expect(body.token.startsWith('mdlf.')).toBe(true);
    expect(verifyLicenseToken(handle.publicKeyPem, body.token)).toBe(true);
    const payload = JSON.parse(
      Buffer.from(body.token.split('.')[1]!, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    expect(payload).toEqual({
      v: 1,
      licenseId,
      email: 'user@example.com',
      deviceId: 'device-1',
      iat: clock,
      exp: clock + 30 * 24 * 60 * 60 * 1000,
    });
    expect(
      verifyLicenseToken(handle.publicKeyPem, body.token, clock + 29 * 24 * 60 * 60 * 1000),
    ).toBe(true);
    expect(
      verifyLicenseToken(handle.publicKeyPem, body.token, clock + 30 * 24 * 60 * 60 * 1000),
    ).toBe(false);
  });

  it('同一设备重复激活不占新名额并更新名称与最近活跃时间', async () => {
    const { key, licenseId } = issueInServer();
    const base = { email: 'user@example.com', key, deviceId: 'device-1' };
    const first = await postJson('/api/license/activate', { ...base, deviceName: '旧名称' });
    expect(first.status).toBe(200);
    const second = await postJson('/api/license/activate', {
      email: 'user@example.com',
      key,
      deviceId: 'device-2',
      deviceName: '设备 2',
    });
    expect(second.status).toBe(200);

    clock += 10_000;
    const again = await postJson('/api/license/activate', { ...base, deviceName: '新名称' });
    expect(again.status).toBe(200);
    const body = (await again.json()) as {
      devices: Array<{
        deviceId: string;
        deviceName: string | null;
        lastSeenAt: string;
        activatedAt: string;
        current: boolean;
      }>;
    };
    expect(body.devices).toHaveLength(2);
    const device1 = body.devices.find((device) => device.deviceId === 'device-1');
    const device2 = body.devices.find((device) => device.deviceId === 'device-2');
    expect(device1?.current).toBe(true);
    expect(device1?.deviceName).toBe('新名称');
    expect(device1?.lastSeenAt).toBe(new Date(clock).toISOString());
    expect(device1?.activatedAt).toBe('2026-12-17T08:00:00.000Z');
    expect(device2?.current).toBe(false);
    expect(handle.store.countActiveDevices(licenseId)).toBe(2);
  });

  it('第 3 台设备返回 409 device_limit 及有效设备列表', async () => {
    const { key, licenseId } = issueInServer();
    const base = { email: 'user@example.com', key };
    await postJson('/api/license/activate', { ...base, deviceId: 'd1', deviceName: 'PC 1' });
    await postJson('/api/license/activate', { ...base, deviceId: 'd2', deviceName: 'PC 2' });
    const response = await postJson('/api/license/activate', {
      ...base,
      deviceId: 'd3',
      deviceName: 'PC 3',
    });
    expect(response.status).toBe(409);
    expectCors(response);
    const body = (await response.json()) as ApiErrorBody;
    expect(body.code).toBe('device_limit');
    expect(typeof body.message).toBe('string');
    expect(body.maxDevices).toBe(2);
    expect(body.devices?.map((device) => device.deviceId)).toEqual(['d1', 'd2']);
    expect(body.devices?.every((device) => device.current === false)).toBe(true);
    expect(handle.store.countActiveDevices(licenseId)).toBe(2);
  });

  it('授权码不存在或邮箱不匹配返回 403 invalid_license', async () => {
    const { key } = issueInServer('owner@example.com');
    const wrongKey = await postJson('/api/license/activate', {
      email: 'owner@example.com',
      key: generateLicenseKey(),
      deviceId: 'd1',
    });
    expect(wrongKey.status).toBe(403);
    expectCors(wrongKey);
    expect(((await wrongKey.json()) as ApiErrorBody).code).toBe('invalid_license');

    const wrongEmail = await postJson('/api/license/activate', {
      email: 'other@example.com',
      key,
      deviceId: 'd1',
    });
    expect(wrongEmail.status).toBe(403);
    expect(((await wrongEmail.json()) as ApiErrorBody).code).toBe('invalid_license');
  });

  it('参数缺失或格式错误返回 400 invalid_request', async () => {
    const valid = {
      email: 'user@example.com',
      key: generateLicenseKey(),
      deviceId: 'd1',
    };
    const cases: Array<Record<string, unknown>> = [
      { key: valid.key, deviceId: 'd1' },
      { email: valid.email, deviceId: 'd1' },
      { email: valid.email, key: valid.key },
      { ...valid, email: 'not-an-email' },
      { ...valid, key: 'MDLF-0000-0000-0000-0000' },
      { ...valid, key: 'bad-key' },
      { ...valid, deviceId: '   ' },
      { ...valid, deviceName: 123 },
    ];
    for (const payload of cases) {
      const response = await postJson('/api/license/activate', payload);
      expect(response.status).toBe(400);
      expect(((await response.json()) as ApiErrorBody).code).toBe('invalid_request');
    }
  });
});

describe('POST /api/license/validate', () => {
  it('有效设备校验成功并更新 lastSeenAt', async () => {
    const { key, licenseId } = issueInServer();
    await postJson('/api/license/activate', {
      email: 'user@example.com',
      key,
      deviceId: 'd1',
      deviceName: 'PC',
    });
    await postJson('/api/license/activate', {
      email: 'user@example.com',
      key,
      deviceId: 'd2',
      deviceName: 'Laptop',
    });
    clock += 60_000;
    const response = await postJson('/api/license/validate', {
      email: ' User@Example.com ',
      key,
      deviceId: 'd1',
    });
    expect(response.status).toBe(200);
    expectCors(response);
    const body = (await response.json()) as {
      valid: boolean;
      token: string;
      tokenExpiresAt: number;
      email: string;
      licenseId: string;
      maxDevices: number;
      devices: Array<{ deviceId: string; lastSeenAt: string; current: boolean }>;
    };
    expect(body.valid).toBe(true);
    // validate 成功换发新令牌，带新的过期时间
    expect(typeof body.token).toBe('string');
    expect(body.tokenExpiresAt).toBe(clock + 30 * 24 * 60 * 60 * 1000);
    expect(verifyLicenseToken(handle.publicKeyPem, body.token, clock)).toBe(true);
    const refreshed = JSON.parse(
      Buffer.from(body.token.split('.')[1]!, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    expect(refreshed.iat).toBe(clock);
    expect(refreshed.exp).toBe(body.tokenExpiresAt);
    expect(refreshed.deviceId).toBe('d1');
    expect(refreshed.licenseId).toBe(licenseId);
    expect(body.email).toBe('user@example.com');
    expect(body.licenseId).toBe(licenseId);
    expect(body.maxDevices).toBe(2);
    expect(body.devices).toHaveLength(2);
    const d1 = body.devices.find((device) => device.deviceId === 'd1');
    expect(d1?.current).toBe(true);
    expect(d1?.lastSeenAt).toBe(new Date(clock).toISOString());
    expect(body.devices.find((device) => device.deviceId === 'd2')?.current).toBe(false);
  });

  it('未激活/已释放设备返回 403 device_inactive，错误凭据返回 403', async () => {
    const { key } = issueInServer();
    const neverActivated = await postJson('/api/license/validate', {
      email: 'user@example.com',
      key,
      deviceId: 'unknown-device',
    });
    expect(neverActivated.status).toBe(403);
    expect(((await neverActivated.json()) as ApiErrorBody).code).toBe('device_inactive');

    await postJson('/api/license/activate', { email: 'user@example.com', key, deviceId: 'd1' });
    await postJson('/api/license/deactivate', { email: 'user@example.com', key, deviceId: 'd1' });
    const released = await postJson('/api/license/validate', {
      email: 'user@example.com',
      key,
      deviceId: 'd1',
    });
    expect(released.status).toBe(403);
    expect(((await released.json()) as ApiErrorBody).code).toBe('device_inactive');

    const badKey = await postJson('/api/license/validate', {
      email: 'user@example.com',
      key: generateLicenseKey(),
      deviceId: 'd1',
    });
    expect(badKey.status).toBe(403);
    expect(((await badKey.json()) as ApiErrorBody).code).toBe('invalid_license');

    const badRequest = await postJson('/api/license/validate', { email: 'user@example.com' });
    expect(badRequest.status).toBe(400);
    expect(((await badRequest.json()) as ApiErrorBody).code).toBe('invalid_request');
  });
});

describe('POST /api/license/deactivate', () => {
  it('释放名额幂等，释放后新设备可激活', async () => {
    const { key, licenseId } = issueInServer();
    const base = { email: 'user@example.com', key };
    await postJson('/api/license/activate', { ...base, deviceId: 'd1' });
    await postJson('/api/license/activate', { ...base, deviceId: 'd2' });
    const blocked = await postJson('/api/license/activate', { ...base, deviceId: 'd3' });
    expect(blocked.status).toBe(409);

    const first = await postJson('/api/license/deactivate', { ...base, deviceId: 'd1' });
    expect(first.status).toBe(200);
    expectCors(first);
    expect(await first.json()).toEqual({ released: true });
    const second = await postJson('/api/license/deactivate', { ...base, deviceId: 'd1' });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ released: true });
    // 释放不存在的设备也幂等成功
    const unknown = await postJson('/api/license/deactivate', { ...base, deviceId: 'nope' });
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toEqual({ released: true });

    expect(handle.store.countActiveDevices(licenseId)).toBe(1);
    const activated = await postJson('/api/license/activate', { ...base, deviceId: 'd3' });
    expect(activated.status).toBe(200);
    expect(handle.store.countActiveDevices(licenseId)).toBe(2);

    const badKey = await postJson('/api/license/deactivate', {
      email: 'user@example.com',
      key: generateLicenseKey(),
      deviceId: 'd2',
    });
    expect(badKey.status).toBe(403);
    expect(((await badKey.json()) as ApiErrorBody).code).toBe('invalid_license');
    const badRequest = await postJson('/api/license/deactivate', { email: 'user@example.com' });
    expect(badRequest.status).toBe(400);
  });
});

describe('吊销、限速与启动配置', () => {
  it('吊销后 activate/validate/deactivate 均返回 403 license_revoked', async () => {
    const { key } = issueInServer();
    const base = { email: 'user@example.com', key };
    const activated = await postJson('/api/license/activate', { ...base, deviceId: 'd1' });
    expect(activated.status).toBe(200);
    handle.store.revokeLicenses({ email: 'user@example.com', now: clock });

    const activate = await postJson('/api/license/activate', { ...base, deviceId: 'd1' });
    expect(activate.status).toBe(403);
    expect(((await activate.json()) as ApiErrorBody).code).toBe('license_revoked');

    const validate = await postJson('/api/license/validate', { ...base, deviceId: 'd1' });
    expect(validate.status).toBe(403);
    expect(((await validate.json()) as ApiErrorBody).code).toBe('license_revoked');

    const deactivate = await postJson('/api/license/deactivate', { ...base, deviceId: 'd1' });
    expect(deactivate.status).toBe(403);
    expect(((await deactivate.json()) as ApiErrorBody).code).toBe('license_revoked');

    // 已吊销但邮箱不匹配仍返回 invalid_license，避免泄露状态
    const wrongEmail = await postJson('/api/license/activate', {
      email: 'other@example.com',
      key,
      deviceId: 'd1',
    });
    expect(wrongEmail.status).toBe(403);
    expect(((await wrongEmail.json()) as ApiErrorBody).code).toBe('invalid_license');
  });

  it('activate 按 IP 限速，超限返回 429 rate_limited', async () => {
    const limited = await startTempServer({
      dbName: 'limited.db',
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });
    try {
      const key = generateLicenseKey();
      limited.store.issueLicense({
        email: 'user@example.com',
        keyHash: hashLicenseKey(key),
        note: null,
      });
      const payload = { email: 'user@example.com', key, deviceId: 'd1' };
      const first = await postJson('/api/license/activate', payload, limited.url);
      expect(first.status).toBe(200);
      const second = await postJson('/api/license/activate', payload, limited.url);
      expect(second.status).toBe(200);
      const third = await postJson('/api/license/activate', payload, limited.url);
      expect(third.status).toBe(429);
      expectCors(third);
      expect(((await third.json()) as ApiErrorBody).code).toBe('rate_limited');

      // 其他端点不受 activate 限速影响
      const health = await fetch(`${limited.url}/health`);
      expect(health.status).toBe(200);

      // 窗口滑过后恢复
      clock += 60_001;
      const fourth = await postJson('/api/license/activate', payload, limited.url);
      expect(fourth.status).toBe(200);
    } finally {
      await limited.close();
    }
  });

  it('trustProxy 取 X-Forwarded-For 最后一项，客户端伪造首项无法绕过限速', async () => {
    const limited = await startTempServer({
      dbName: 'xff.db',
      rateLimitMax: 1,
      rateLimitWindowMs: 60_000,
      trustProxy: true,
    });
    try {
      const key = generateLicenseKey();
      limited.store.issueLicense({
        email: 'user@example.com',
        keyHash: hashLicenseKey(key),
        note: null,
      });
      const payload = { email: 'user@example.com', key, deviceId: 'd1' };
      const postWithXff = (xff: string): Promise<Response> =>
        fetch(`${limited.url}/api/license/activate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
          body: JSON.stringify(payload),
        });

      expect((await postWithXff('1.1.1.1, 2.2.2.2')).status).toBe(200);
      // 伪造的首项不同，但可信反代追加的末项仍是 2.2.2.2 → 必须命中原有限速桶
      expect((await postWithXff('9.9.9.9, 2.2.2.2')).status).toBe(429);
      // 末项是新的真实地址 → 不受影响
      expect((await postWithXff('1.1.1.1, 3.3.3.3')).status).toBe(200);
    } finally {
      await limited.close();
    }
  });

  it('validate 与 deactivate 同样按 IP 限速，且与 activate 分桶', async () => {
    const limited = await startTempServer({
      dbName: 'protect-limit.db',
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });
    try {
      const key = generateLicenseKey();
      limited.store.issueLicense({
        email: 'user@example.com',
        keyHash: hashLicenseKey(key),
        note: null,
      });
      const payload = { email: 'user@example.com', key, deviceId: 'd1' };
      // activate 用满自己的 2 次配额
      expect((await postJson('/api/license/activate', payload, limited.url)).status).toBe(200);
      expect((await postJson('/api/license/activate', payload, limited.url)).status).toBe(200);
      expect((await postJson('/api/license/activate', payload, limited.url)).status).toBe(429);

      // validate / deactivate 使用独立配额：前 2 次成功，第 3 次被限速
      expect((await postJson('/api/license/validate', payload, limited.url)).status).toBe(200);
      expect((await postJson('/api/license/deactivate', payload, limited.url)).status).toBe(200);
      const blocked = await postJson('/api/license/validate', payload, limited.url);
      expect(blocked.status).toBe(429);
      expect(((await blocked.json()) as ApiErrorBody).code).toBe('rate_limited');

      // 窗口滑过后恢复
      clock += 60_001;
      expect((await postJson('/api/license/validate', payload, limited.url)).status).toBe(403);
    } finally {
      await limited.close();
    }
  });

  it('私钥缺失时启动失败并给出清晰错误；LICENSE_DEV_KEY=1 可自动生成', async () => {
    const missingPath = join(tempDir, 'missing', 'private.pem');
    await expect(
      createServer({
        dbPath: join(tempDir, 'startup.db'),
        privateKeyPath: missingPath,
        port: 0,
      }),
    ).rejects.toThrow(/未找到授权签名私钥/);
    expect(existsSync(missingPath)).toBe(false);

    const devServer = await createServer({
      dbPath: join(tempDir, 'startup.db'),
      privateKeyPath: missingPath,
      port: 0,
      devKey: true,
      rateLimitMax: 0,
    });
    try {
      expect(existsSync(missingPath)).toBe(true);
      expect(devServer.publicKeyPem).toContain('-----BEGIN PUBLIC KEY-----');
      const response = await fetch(`${devServer.url}/health`);
      expect(response.status).toBe(200);
    } finally {
      await devServer.close();
    }
  });

  it('环境变量解析默认值与覆盖值', () => {
    const fakeCwd = join(tempDir, 'fake-repo');
    const defaults = resolveServerConfig({}, fakeCwd);
    expect(defaults.host).toBe('127.0.0.1');
    expect(defaults.port).toBe(8787);
    expect(defaults.dbPath).toBe(resolve(fakeCwd, 'license-data', 'licenses.db'));
    expect(defaults.privateKeyPath).toBe(
      join(homedir(), '.config', 'mdleaf', 'license-keys', 'private.pem'),
    );
    expect(defaults.privateKeyPath.startsWith(resolve(fakeCwd))).toBe(false);
    expect(defaults.devKey).toBe(false);
    expect(defaults.rateLimitMax).toBe(30);
    expect(defaults.rateLimitWindowMs).toBe(60_000);
    expect(defaults.corsOrigins).toEqual(['*']);

    const custom = resolveServerConfig(
      {
        LICENSE_HOST: '0.0.0.0',
        LICENSE_PORT: '9000',
        LICENSE_DB_PATH: 'data/custom.db',
        LICENSE_PRIVATE_KEY_PATH: 'keys/custom.pem',
        LICENSE_DEV_KEY: '1',
        LICENSE_RATE_LIMIT_MAX: '5',
        LICENSE_RATE_LIMIT_WINDOW_MS: '1000',
        LICENSE_TRUST_PROXY: '1',
        LICENSE_CORS_ORIGINS: 'https://app.example, tauri://localhost',
      },
      fakeCwd,
    );
    expect(custom.host).toBe('0.0.0.0');
    expect(custom.port).toBe(9000);
    expect(custom.dbPath).toBe(resolve(fakeCwd, 'data', 'custom.db'));
    expect(custom.privateKeyPath).toBe(resolve(fakeCwd, 'keys', 'custom.pem'));
    expect(custom.devKey).toBe(true);
    expect(custom.rateLimitMax).toBe(5);
    expect(custom.rateLimitWindowMs).toBe(1000);
    expect(custom.trustProxy).toBe(true);
    expect(custom.corsOrigins).toEqual(['https://app.example', 'tauri://localhost']);

    expect(() => resolveServerConfig({ LICENSE_PORT: 'abc' }, fakeCwd)).toThrow(/LICENSE_PORT/);
    expect(() => resolveServerConfig({ LICENSE_RATE_LIMIT_MAX: '-1' }, fakeCwd)).toThrow(
      /LICENSE_RATE_LIMIT_MAX/,
    );
    expect(() => resolveServerConfig({ LICENSE_CORS_ORIGINS: 'not an origin' }, fakeCwd)).toThrow(
      /LICENSE_CORS_ORIGINS/,
    );
    expect(resolveServerConfig({ LICENSE_CORS_ORIGINS: '*' }, fakeCwd).corsOrigins).toEqual(['*']);
  });

  it('startFromEnv 启动并监听随机端口', async () => {
    const envServer = await startFromEnv(
      {
        LICENSE_PORT: '0',
        LICENSE_HOST: '127.0.0.1',
        LICENSE_DB_PATH: join(tempDir, 'env.db'),
        LICENSE_PRIVATE_KEY_PATH: join(tempDir, 'keys', 'private.pem'),
        LICENSE_RATE_LIMIT_MAX: '0',
      },
      tempDir,
    );
    try {
      const response = await fetch(`${envServer.url}/health`);
      expect(response.status).toBe(200);
      expect(envServer.port).toBeGreaterThan(0);
    } finally {
      await envServer.close();
    }
  });
});
