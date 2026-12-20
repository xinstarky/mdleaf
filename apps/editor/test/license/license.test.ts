import { beforeAll, describe, expect, it } from 'vitest';
import {
  type ActivateFailure,
  type ActivateSuccess,
  activateLicense,
  createLicenseController,
  type DeactivateFailure,
  type DeactivateSuccess,
  deactivateLicense,
  getDeviceName,
  initLicense,
  isValidLicenseKey,
  type LicenseDeps,
  type LicenseDevice,
  type LicenseFetch,
  type LicenseStatus,
  type LicenseStorage,
  normalizeEmail,
  normalizeLicenseKey,
  type StoredLicenseState,
  startTrial,
  validateLicense,
} from '../../src/license/license.js';

const DAY = 86_400_000;
const STORAGE_KEY = 'mdleaf.license.v1';
const VALID_KEY = 'MDLF-ABCD-EFGH-JKLM-NPQR';
const EMAIL = 'user@example.com';

let privateKey: CryptoKey;
let PUBLIC_PEM = '';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function derInteger(raw: Uint8Array): number[] {
  let start = 0;
  while (start < raw.length - 1 && raw[start] === 0) start += 1;
  const trimmed = [...raw.subarray(start)];
  if (((trimmed[0] ?? 0) & 0x80) !== 0) trimmed.unshift(0);
  return [0x02, trimmed.length, ...trimmed];
}

/** WebCrypto 签名是 P1363 (r||s)，转成服务端使用的 DER 格式。 */
function rawToDer(raw: Uint8Array): Uint8Array {
  const r = derInteger(raw.subarray(0, 32));
  const s = derInteger(raw.subarray(32, 64));
  const body = [...r, ...s];
  return Uint8Array.from([0x30, body.length, ...body]);
}

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  privateKey = pair.privateKey;
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const lines = bytesToBase64(spki).match(/.{1,64}/gu) ?? [];
  PUBLIC_PEM = `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
});

interface MemoryStorage extends LicenseStorage {
  data: Map<string, string>;
}

function memoryStorage(initial?: Record<string, string>): MemoryStorage {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function storedJson(value: unknown): Record<string, string> {
  return { [STORAGE_KEY]: JSON.stringify(value) };
}

interface TokenOptions {
  v?: number;
  licenseId?: string;
  email?: string;
  deviceId: string;
  iat?: number;
  mutate?: (payload: Record<string, unknown>) => void;
  tamperSignature?: boolean;
}

async function makeToken(options: TokenOptions): Promise<string> {
  const payload: Record<string, unknown> = {
    v: options.v ?? 1,
    licenseId: options.licenseId ?? 'lic_test',
    email: options.email ?? EMAIL,
    deviceId: options.deviceId,
    iat: options.iat ?? 1_700_000_000_000,
  };
  options.mutate?.(payload);
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const rawSignature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, payloadBytes),
  );
  const signature = rawToDer(rawSignature);
  if (options.tamperSignature === true) {
    signature[signature.length - 1] = (signature[signature.length - 1] ?? 0) ^ 0xff;
  }
  return `mdlf.${bytesToBase64Url(payloadBytes)}.${bytesToBase64Url(signature)}`;
}

function licensedStorage(options: {
  firstRunAt: number;
  lastSeenAt: number;
  deviceId: string;
  token: string;
  email?: string;
  key?: string;
  licenseId?: string;
  activatedAt?: number;
}): MemoryStorage {
  return memoryStorage(
    storedJson({
      firstRunAt: options.firstRunAt,
      lastSeenAt: options.lastSeenAt,
      deviceId: options.deviceId,
      license: {
        email: options.email ?? EMAIL,
        key: options.key ?? VALID_KEY,
        token: options.token,
        licenseId: options.licenseId ?? 'lic_test',
        activatedAt: options.activatedAt ?? options.lastSeenAt,
      },
    }),
  );
}

function deps(storage: MemoryStorage, nowValue: number, overrides: Partial<LicenseDeps> = {}) {
  return {
    storage,
    now: () => nowValue,
    publicKey: PUBLIC_PEM,
    apiUrl: 'https://license.test',
    timeoutMs: 1000,
    ...overrides,
  } satisfies LicenseDeps;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('initLicense', () => {
  it('首次启动生成 deviceId 并保持 pending，firstRunAt 为 0，未开始试用倒计时', async () => {
    const storage = memoryStorage();
    const nowValue = 1_700_000_000_000;
    const state = await initLicense(deps(storage, nowValue));

    const status: LicenseStatus = state.status;
    expect(status).toBe('pending');
    expect(state.daysLeft).toBe(14);
    expect(state.firstRunAt).toBe(0);
    expect(state.deviceId).not.toBe('');
    expect(state.error).toBeUndefined();

    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.firstRunAt).toBe(0);
    expect(saved.lastSeenAt).toBe(nowValue);
    expect(saved.deviceId).toBe(state.deviceId);
  });

  it('startTrial 在首次运行开始 14 天试用并持久化 firstRunAt', async () => {
    const storage = memoryStorage();
    const nowValue = 1_700_000_000_000;
    const initial = await initLicense(deps(storage, nowValue));
    const state = await startTrial(deps(storage, nowValue));

    expect(state.status).toBe('trial');
    expect(state.daysLeft).toBe(14);
    expect(state.firstRunAt).toBe(nowValue);
    expect(state.deviceId).toBe(initial.deviceId);

    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.firstRunAt).toBe(nowValue);
    expect(saved.deviceId).toBe(initial.deviceId);
  });

  it('第 14 天边界：13 天 23 小时仍为 trial 且剩余 1 天，满 14 天为 expired', async () => {
    const nowValue = 1_700_000_000_000;
    const almost = memoryStorage(
      storedJson({
        firstRunAt: nowValue - (13 * DAY + 23 * 60 * 60 * 1000),
        lastSeenAt: nowValue,
        deviceId: 'dev-1',
      }),
    );
    const almostState = await initLicense(deps(almost, nowValue));
    expect(almostState.status).toBe('trial');
    expect(almostState.daysLeft).toBe(1);

    const expired = memoryStorage(
      storedJson({
        firstRunAt: nowValue - 14 * DAY,
        lastSeenAt: nowValue,
        deviceId: 'dev-1',
      }),
    );
    const expiredState = await initLicense(deps(expired, nowValue));
    expect(expiredState.status).toBe('expired');
    expect(expiredState.daysLeft).toBe(0);
  });

  it('时钟回拨不会重置试用或延长剩余天数', async () => {
    const start = 1_700_000_000_000;
    const storage = memoryStorage(
      storedJson({
        firstRunAt: start - 10 * DAY,
        lastSeenAt: start,
        deviceId: 'dev-1',
      }),
    );

    const first = await initLicense(deps(storage, start));
    expect(first.status).toBe('trial');
    expect(first.daysLeft).toBe(4);

    const rolledBack = start - 30 * DAY;
    const second = await initLicense(deps(storage, rolledBack));
    expect(second.status).toBe('trial');
    expect(second.daysLeft).toBe(4);
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { lastSeenAt: number };
    expect(saved.lastSeenAt).toBe(start);
  });

  it('时钟前进后回拨仍按历史最大时间判定过期', async () => {
    const start = 1_700_000_000_000;
    const storage = memoryStorage(
      storedJson({
        firstRunAt: start - 13 * DAY,
        lastSeenAt: start - 13 * DAY,
        deviceId: 'dev-1',
      }),
    );
    const future = start + 2 * DAY;
    const expired = await initLicense(deps(storage, future));
    expect(expired.status).toBe('expired');

    const rollback = await initLicense(deps(storage, start));
    expect(rollback.status).toBe('expired');
  });

  it('系统时钟被误调到很远的未来后校正回来，不会永久卡死试用与离线授权', async () => {
    const start = 1_700_000_000_000;
    // 试用：时钟被设置到 2030 年，下次以正确时间启动仍按实际天数计算
    const trialStorage = memoryStorage(
      storedJson({
        firstRunAt: start - 3 * DAY,
        lastSeenAt: start + 5 * 365 * DAY,
        deviceId: 'dev-1',
      }),
    );
    const trial = await initLicense(deps(trialStorage, start));
    expect(trial.status).toBe('trial');
    expect(trial.daysLeft).toBe(11);
    const savedTrial = JSON.parse(trialStorage.data.get(STORAGE_KEY) ?? '{}') as {
      lastSeenAt: number;
    };
    expect(savedTrial.lastSeenAt).toBe(start);

    // 已授权：未来时间戳被校正后离线验签仍为 licensed
    const deviceId = 'dev-clock';
    const token = await makeToken({ deviceId, iat: start });
    const licenseStorage = licensedStorage({
      firstRunAt: start - 3 * DAY,
      lastSeenAt: start + 5 * 365 * DAY,
      deviceId,
      token,
    });
    const licensed = await initLicense(deps(licenseStorage, start));
    expect(licensed.status).toBe('licensed');
  });

  it('桌面端硬件标识：新设备激活绑定本机，复制到另一台机器时失效并重置试用', async () => {
    const nowValue = 1_700_000_000_000;
    const providerA = async (): Promise<string> => 'hw-machine-a';
    const storage = memoryStorage();
    const stateA = await initLicense(deps(storage, nowValue, { deviceIdProvider: providerA }));
    expect(stateA.deviceId).toBe('hw-machine-a');
    const savedA = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(savedA.hardwareId).toBe('hw-machine-a');

    const token = await makeToken({ deviceId: 'hw-machine-a' });
    const licensedStorageData = licensedStorage({
      firstRunAt: nowValue - 2 * DAY,
      lastSeenAt: nowValue,
      deviceId: 'hw-machine-a',
      token,
    });
    // 旧版本升级（无 hardwareId）：保留原 deviceId 与授权，只补记硬件标识
    const upgraded = await initLicense(
      deps(licensedStorageData, nowValue, { deviceIdProvider: providerA }),
    );
    expect(upgraded.status).toBe('licensed');
    const savedUpgraded = JSON.parse(
      licensedStorageData.data.get(STORAGE_KEY) ?? '{}',
    ) as StoredLicenseState;
    expect(savedUpgraded.hardwareId).toBe('hw-machine-a');
    expect(savedUpgraded.deviceId).toBe('hw-machine-a');

    // 把同一份数据复制到另一台机器：授权与试用一起失效，需要重新激活
    const providerB = async (): Promise<string> => 'hw-machine-b';
    const copied = await initLicense(
      deps(licensedStorageData, nowValue + DAY, { deviceIdProvider: providerB }),
    );
    expect(copied.status).toBe('pending');
    expect(copied.deviceId).toBe('hw-machine-b');
    const savedCopied = JSON.parse(
      licensedStorageData.data.get(STORAGE_KEY) ?? '{}',
    ) as StoredLicenseState;
    expect(savedCopied.license).toBeUndefined();
    expect(savedCopied.hardwareId).toBe('hw-machine-b');
    expect(savedCopied.deviceId).toBe('hw-machine-b');
    expect(savedCopied.firstRunAt).toBe(0);
    // 旧机器的 lastSeenAt 不能跟着数据迁移到新机器
    const futureStorage = memoryStorage(
      storedJson({
        firstRunAt: nowValue - 2 * DAY,
        lastSeenAt: nowValue + 5 * DAY,
        deviceId: 'hw-machine-a',
        hardwareId: 'hw-machine-a',
        license: {
          email: EMAIL,
          key: VALID_KEY,
          token,
          licenseId: 'lic_test',
          activatedAt: nowValue - 2 * DAY,
        },
      }),
    );
    await initLicense(deps(futureStorage, nowValue, { deviceIdProvider: providerB }));
    const savedFuture = JSON.parse(
      futureStorage.data.get(STORAGE_KEY) ?? '{}',
    ) as StoredLicenseState;
    expect(savedFuture.lastSeenAt).toBe(nowValue);
  });

  it('存储 JSON 损坏时不崩溃并回退为 pending', async () => {
    const storage = memoryStorage({ [STORAGE_KEY]: '{not valid json' });
    const nowValue = 1_700_000_000_000;
    const state = await initLicense(deps(storage, nowValue));
    expect(state.status).toBe('pending');
    expect(state.daysLeft).toBe(14);
    expect(state.firstRunAt).toBe(0);
    expect(state.deviceId).not.toBe('');

    const parsed = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    expect(parsed.firstRunAt).toBe(0);
  });

  it('存储为非对象 JSON 时同样安全回退为 pending', async () => {
    const storage = memoryStorage({ [STORAGE_KEY]: 'null' });
    const state = await initLicense(deps(storage, 1_700_000_000_000));
    expect(state.status).toBe('pending');
    expect(state.daysLeft).toBe(14);
    expect(state.firstRunAt).toBe(0);
  });

  it('合法 token 验签通过后为 licensed，即使试用已过期', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const token = await makeToken({
      deviceId,
      email: 'USER@example.com',
      licenseId: 'lic_test',
    });
    const storage = licensedStorage({
      firstRunAt: nowValue - 30 * DAY,
      lastSeenAt: nowValue,
      deviceId,
      token,
    });

    const state = await initLicense(deps(storage, nowValue));
    expect(state.status).toBe('licensed');
    expect(state.daysLeft).toBe(0);
    expect(state.email).toBe(EMAIL);
    expect(state.error).toBeUndefined();
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { license?: unknown };
    expect(saved.license).toBeDefined();
  });

  it('篡改 payload、签名、deviceId 或 email 时清除本地 license 并回退', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const cases: string[] = [
      await makeToken({ deviceId, mutate: (payload) => (payload.email = 'other@example.com') }),
      await makeToken({ deviceId, tamperSignature: true }),
      await makeToken({ deviceId: 'dev-other' }),
      await makeToken({ deviceId, email: 'other@example.com' }),
      await makeToken({ deviceId, v: 2 }),
    ];

    for (const token of cases) {
      const storage = licensedStorage({
        firstRunAt: nowValue - 20 * DAY,
        lastSeenAt: nowValue,
        deviceId,
        token,
      });
      const state = await initLicense(deps(storage, nowValue));
      expect(state.status).toBe('expired');
      expect(state.error).toBe('invalid_token');
      const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { license?: unknown };
      expect(saved.license).toBeUndefined();
    }
  });

  it('缺少公钥时离线验签视为无效', async () => {
    const nowValue = 1_700_000_000_000;
    const token = await makeToken({ deviceId: 'dev-1' });
    const storage = licensedStorage({
      firstRunAt: nowValue - 2 * DAY,
      lastSeenAt: nowValue,
      deviceId: 'dev-1',
      token,
    });
    const state = await initLicense(deps(storage, nowValue, { publicKey: '' }));
    expect(state.status).toBe('trial');
    expect(state.daysLeft).toBe(12);
    expect(state.error).toBe('invalid_token');
  });
});

describe('startTrial', () => {
  it('开始 3 天后再次调用保持幂等，不重置 firstRunAt 且剩余 11 天', async () => {
    const nowValue = 1_700_000_000_000;
    const storage = memoryStorage(
      storedJson({
        firstRunAt: nowValue - 3 * DAY,
        lastSeenAt: nowValue,
        deviceId: 'dev-1',
      }),
    );
    const state = await startTrial(deps(storage, nowValue));
    expect(state.status).toBe('trial');
    expect(state.daysLeft).toBe(11);
    expect(state.firstRunAt).toBe(nowValue - 3 * DAY);
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.firstRunAt).toBe(nowValue - 3 * DAY);
  });

  it('已过期记录调用后仍为 expired，不重置 firstRunAt', async () => {
    const nowValue = 1_700_000_000_000;
    const storage = memoryStorage(
      storedJson({
        firstRunAt: nowValue - 20 * DAY,
        lastSeenAt: nowValue,
        deviceId: 'dev-1',
      }),
    );
    const state = await startTrial(deps(storage, nowValue));
    expect(state.status).toBe('expired');
    expect(state.daysLeft).toBe(0);
    expect(state.firstRunAt).toBe(nowValue - 20 * DAY);
  });

  it('已激活许可证调用后仍为 licensed 且不改动数据', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const token = await makeToken({ deviceId });
    const storage = licensedStorage({ firstRunAt: 0, lastSeenAt: nowValue, deviceId, token });
    const state = await startTrial(deps(storage, nowValue));
    expect(state.status).toBe('licensed');
    expect(state.email).toBe(EMAIL);
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.firstRunAt).toBe(0);
    expect(saved.license).toBeDefined();
  });

  it('存储写入失败时仍在内存中返回 trial 状态', async () => {
    const nowValue = 1_700_000_000_000;
    const holder = globalThis as { localStorage?: unknown };
    const original = holder.localStorage;
    holder.localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    try {
      const state = await startTrial({ now: () => nowValue });
      expect(state.status).toBe('trial');
      expect(state.daysLeft).toBe(14);
      expect(state.firstRunAt).toBe(nowValue);
    } finally {
      holder.localStorage = original;
    }
  });
});

describe('授权码规范化与校验', () => {
  it('去除空白并转大写，匹配 MDLF 格式', () => {
    expect(normalizeLicenseKey('  mdlf-abcd-efgh-jklm-npqr  ')).toBe(VALID_KEY);
    expect(normalizeLicenseKey('MDLF- ABCD - EFGH-JKLM-NPQR')).toBe(VALID_KEY);
    expect(normalizeEmail(' User@Example.COM ')).toBe(EMAIL);
    expect(isValidLicenseKey('mdlf-abcd-efgh-jklm-npqr')).toBe(true);
    expect(isValidLicenseKey('mdlf abcd efgh jklm npqr')).toBe(false);
    expect(isValidLicenseKey('MDLF-ABCD-EFGH-JKLM-NPQ')).toBe(false);
    expect(isValidLicenseKey('MDLF-ABCD-EFGH-JKLM-NPQI')).toBe(false);
    expect(isValidLicenseKey('MDLF-ABCD-EFGH-JKLM-NPQ0')).toBe(false);
  });

  it('设备名简短且不超过 64 字符', () => {
    const name = getDeviceName();
    expect(name.length).toBeGreaterThan(0);
    expect(name.length).toBeLessThanOrEqual(64);
  });
});

describe('activateLicense', () => {
  it('成功后保存 license、返回 devices，并在试用过期后仍保持 licensed', async () => {
    const storage = memoryStorage();
    const nowValue = 1_700_000_000_000;
    const state = await initLicense(deps(storage, nowValue));
    const token = await makeToken({
      deviceId: state.deviceId,
      licenseId: 'lic_new',
      email: EMAIL,
      iat: nowValue,
    });
    const requests: { url: string; body: unknown }[] = [];
    const fetchImpl: LicenseFetch = async (input, init) => {
      requests.push({ url: input, body: JSON.parse(String(init?.body)) });
      const devices: LicenseDevice[] = [
        {
          deviceId: state.deviceId,
          deviceName: 'Test Device',
          activatedAt: '2026-01-01T00:00:00.000Z',
          lastSeenAt: '2026-01-01T00:00:00.000Z',
          current: true,
        },
      ];
      return jsonResponse({
        token,
        email: EMAIL,
        licenseId: 'lic_new',
        maxDevices: 2,
        devices,
      });
    };

    const result = await activateLicense(
      {
        email: ' USER@Example.com ',
        key: ' mdlf-abcd-efgh-jklm-npqr ',
        deviceId: state.deviceId,
        deviceName: 'Test Device',
      },
      deps(storage, nowValue, { fetchImpl }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    const success: ActivateSuccess = result;
    expect(success.state.status).toBe('licensed');
    expect(success.state.email).toBe(EMAIL);
    expect(success.devices).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('https://license.test/api/license/activate');
    expect(requests[0]?.body).toEqual({
      email: EMAIL,
      key: VALID_KEY,
      deviceId: state.deviceId,
      deviceName: 'Test Device',
    });

    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.license).toMatchObject({
      email: EMAIL,
      key: VALID_KEY,
      token,
      licenseId: 'lic_new',
      activatedAt: nowValue,
    });

    const laterState = await initLicense(deps(storage, nowValue + 29 * DAY));
    expect(laterState.status).toBe('licensed');
  });

  it('拒绝非本机回环的明文 HTTP 授权地址，且不发起请求', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-http';
    const token = await makeToken({ deviceId });
    const storage = licensedStorage({ firstRunAt: 0, lastSeenAt: nowValue, deviceId, token });
    let calls = 0;
    const fetchImpl: LicenseFetch = async () => {
      calls += 1;
      return jsonResponse({ ok: true });
    };
    const activated = await activateLicense(
      { email: EMAIL, key: VALID_KEY, deviceId },
      deps(storage, nowValue, { apiUrl: 'http://license.test', fetchImpl }),
    );
    expect(activated.ok).toBe(false);
    if (activated.ok) throw new Error('expected failure');
    expect(activated.code).toBe('network_error');

    const validated = await validateLicense(
      deps(storage, nowValue, { apiUrl: 'http://license.test', fetchImpl }),
    );
    expect(validated.status).toBe('licensed');
    const deactivated = await deactivateLicense(
      deps(storage, nowValue, { apiUrl: 'http://license.test', fetchImpl }),
    );
    expect(deactivated.ok).toBe(false);
    expect(calls).toBe(0);

    // 本机回环仍允许 HTTP（本地开发服务）
    const localFetch: LicenseFetch = async () => jsonResponse({ valid: true });
    await validateLicense(
      deps(storage, nowValue, { apiUrl: 'http://127.0.0.1:8787', fetchImpl: localFetch }),
    );
  });

  it('403 invalid_license、409 device_limit、400、500 与网络错误保持状态不变', async () => {
    const nowValue = 1_700_000_000_000;
    const cases: {
      name: string;
      fetchImpl: () => Promise<Response>;
      code: string;
      devices?: number;
    }[] = [
      {
        name: 'invalid_license',
        fetchImpl: async () => jsonResponse({ code: 'invalid_license', message: 'bad' }, 403),
        code: 'invalid_license',
      },
      {
        name: 'device_limit',
        fetchImpl: async () =>
          jsonResponse(
            {
              code: 'device_limit',
              maxDevices: 2,
              devices: [
                {
                  deviceId: 'a',
                  deviceName: 'A',
                  activatedAt: '2026-01-01T00:00:00.000Z',
                  lastSeenAt: '2026-01-01T00:00:00.000Z',
                  current: false,
                },
                {
                  deviceId: 'b',
                  deviceName: 'B',
                  activatedAt: '2026-01-01T00:00:00.000Z',
                  lastSeenAt: '2026-01-01T00:00:00.000Z',
                  current: false,
                },
              ],
            },
            409,
          ),
        code: 'device_limit',
        devices: 2,
      },
      {
        name: 'invalid_request',
        fetchImpl: async () => jsonResponse({ code: 'invalid_request' }, 400),
        code: 'invalid_request',
      },
      {
        name: 'server error',
        fetchImpl: async () => new Response('oops', { status: 500 }),
        code: 'http_500',
      },
      {
        name: 'network',
        fetchImpl: async () => {
          throw new TypeError('network down');
        },
        code: 'network_error',
      },
    ];

    for (const testCase of cases) {
      const storage = memoryStorage(
        storedJson({
          firstRunAt: nowValue - 2 * DAY,
          lastSeenAt: nowValue,
          deviceId: 'dev-1',
        }),
      );
      const result = await activateLicense(
        { email: EMAIL, key: VALID_KEY, deviceId: 'dev-1' },
        deps(storage, nowValue, { fetchImpl: testCase.fetchImpl }),
      );
      expect(result.ok, testCase.name).toBe(false);
      if (result.ok) throw new Error('expected failure');
      const failure: ActivateFailure = result;
      expect(failure.code, testCase.name).toBe(testCase.code);
      expect(failure.state.status, testCase.name).toBe('trial');
      expect(failure.state.daysLeft, testCase.name).toBe(12);
      if (testCase.devices !== undefined) {
        expect(failure.devices).toHaveLength(testCase.devices);
      }
      const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { license?: unknown };
      expect(saved.license, testCase.name).toBeUndefined();
    }
  });

  it('本地格式与邮箱校验失败时不会发起网络请求', async () => {
    const storage = memoryStorage();
    const nowValue = 1_700_000_000_000;
    let called = 0;
    const fetchImpl = async (): Promise<Response> => {
      called += 1;
      return jsonResponse({}, 200);
    };

    const badKey = await activateLicense(
      { email: EMAIL, key: 'MDLF-ABCD-EFGH-JKLM-NPQ0', deviceId: 'dev-1' },
      deps(storage, nowValue, { fetchImpl }),
    );
    expect(badKey.ok).toBe(false);
    if (!badKey.ok) expect(badKey.code).toBe('invalid_key_format');

    const shortKey = await activateLicense(
      { email: EMAIL, key: 'MDLF-ABCD', deviceId: 'dev-1' },
      deps(storage, nowValue, { fetchImpl }),
    );
    expect(shortKey.ok).toBe(false);
    if (!shortKey.ok) expect(shortKey.code).toBe('invalid_key_format');

    const badEmail = await activateLicense(
      { email: 'not-an-email', key: VALID_KEY, deviceId: 'dev-1' },
      deps(storage, nowValue, { fetchImpl }),
    );
    expect(badEmail.ok).toBe(false);
    if (!badEmail.ok) expect(badEmail.code).toBe('invalid_email');
    expect(called).toBe(0);
  });

  it('成功响应中的 token 验签失败时不保存 license', async () => {
    const storage = memoryStorage();
    const nowValue = 1_700_000_000_000;
    const state = await initLicense(deps(storage, nowValue));
    const badToken = await makeToken({ deviceId: 'someone-else', licenseId: 'lic_new' });
    const fetchImpl = async (): Promise<Response> =>
      jsonResponse({
        token: badToken,
        email: EMAIL,
        licenseId: 'lic_new',
        maxDevices: 2,
        devices: [],
      });

    const result = await activateLicense(
      { email: EMAIL, key: VALID_KEY, deviceId: state.deviceId },
      deps(storage, nowValue, { fetchImpl }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    const failure: ActivateFailure = result;
    expect(failure.code).toBe('invalid_token');
    expect(failure.state.status).toBe('pending');
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { license?: unknown };
    expect(saved.license).toBeUndefined();
  });
});

describe('deactivateLicense 与 validateLicense', () => {
  it('解绑成功清除 license；试用未过期回到 trial，已过期回到 expired', async () => {
    const nowValue = 1_700_000_000_000;
    for (const firstRunAt of [nowValue - 2 * DAY, nowValue - 20 * DAY]) {
      const deviceId = 'dev-1';
      const token = await makeToken({ deviceId });
      const storage = licensedStorage({ firstRunAt, lastSeenAt: nowValue, deviceId, token });
      const fetchImpl = async (): Promise<Response> => jsonResponse({ released: true });
      const result = await deactivateLicense(deps(storage, nowValue, { fetchImpl }));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected ok');
      const success: DeactivateSuccess = result;
      expect(success.state.status).toBe(firstRunAt === nowValue - 2 * DAY ? 'trial' : 'expired');
      const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { license?: unknown };
      expect(saved.license).toBeUndefined();
    }
  });

  it('未同意试用直接激活后解绑应回到 pending', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const token = await makeToken({ deviceId });
    const storage = licensedStorage({ firstRunAt: 0, lastSeenAt: nowValue, deviceId, token });
    const fetchImpl = async (): Promise<Response> => jsonResponse({ released: true });
    const result = await deactivateLicense(deps(storage, nowValue, { fetchImpl }));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    expect(result.state.status).toBe('pending');
    expect(result.state.firstRunAt).toBe(0);
    expect(result.state.daysLeft).toBe(14);
  });

  it('解绑遇到网络错误或 500 时保留本地 license', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const token = await makeToken({ deviceId });
    const cases: { fetchImpl: () => Promise<Response>; code: string }[] = [
      {
        fetchImpl: async () => {
          throw new TypeError('offline');
        },
        code: 'network_error',
      },
      {
        fetchImpl: async () => jsonResponse({ code: 'server_error' }, 500),
        code: 'server_error',
      },
    ];
    for (const testCase of cases) {
      const storage = licensedStorage({
        firstRunAt: nowValue - 20 * DAY,
        lastSeenAt: nowValue,
        deviceId,
        token,
      });
      const result = await deactivateLicense(
        deps(storage, nowValue, { fetchImpl: testCase.fetchImpl }),
      );
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected failure');
      const failure: DeactivateFailure = result;
      expect(failure.code).toBe(testCase.code);
      expect(failure.state.status).toBe('licensed');
      const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { license?: unknown };
      expect(saved.license).toBeDefined();
    }
  });

  it('解绑返回 403 invalid_license 时也清除本地 license', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const token = await makeToken({ deviceId });
    const storage = licensedStorage({
      firstRunAt: nowValue - 20 * DAY,
      lastSeenAt: nowValue,
      deviceId,
      token,
    });
    const fetchImpl = async (): Promise<Response> => jsonResponse({ code: 'invalid_license' }, 403);
    const result = await deactivateLicense(deps(storage, nowValue, { fetchImpl }));
    expect(result.ok).toBe(true);
    expect(result.state.status).toBe('expired');
  });

  it('validate 遇到 device_inactive / invalid_license / license_revoked 时清除 license 并进入 revoked 只读', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const token = await makeToken({ deviceId });
    for (const code of ['device_inactive', 'invalid_license', 'license_revoked']) {
      const storage = licensedStorage({
        firstRunAt: nowValue - 20 * DAY,
        lastSeenAt: nowValue,
        deviceId,
        token,
      });
      const fetchImpl = async (): Promise<Response> => jsonResponse({ code }, 403);
      const state = await validateLicense(deps(storage, nowValue, { fetchImpl }));
      expect(state.status).toBe('revoked');
      expect(state.error).toBe(code);
      const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
      expect(saved.license).toBeUndefined();
      expect(saved.revoked).toBe(code);

      // 重启后保持 revoked 只读，不能因仍处试用期而回退为 trial
      const restarted = await initLicense(deps(storage, nowValue + 1000));
      expect(restarted.status).toBe('revoked');
      expect(restarted.error).toBe(code);
    }
  });

  it('试用期内被吊销授权也必须只读，不能回退到 trial', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-in-trial';
    const token = await makeToken({ deviceId });
    const storage = licensedStorage({
      firstRunAt: nowValue - 2 * DAY,
      lastSeenAt: nowValue,
      deviceId,
      token,
    });
    const fetchImpl = async (): Promise<Response> => jsonResponse({ code: 'license_revoked' }, 403);
    const revoked = await validateLicense(deps(storage, nowValue, { fetchImpl }));
    expect(revoked.status).toBe('revoked');
    expect(revoked.daysLeft).toBe(0);
    expect(revoked.error).toBe('license_revoked');

    // 即使尝试重新开始试用也不能绕过只读
    const triedTrial = await startTrial(deps(storage, nowValue + 1000));
    expect(triedTrial.status).toBe('revoked');
    expect(triedTrial.error).toBe('license_revoked');
  });

  it('被吊销后重新激活成功会清除 revoked 并恢复 licensed', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-reactivate';
    const oldToken = await makeToken({ deviceId, licenseId: 'lic_old' });
    const storage = licensedStorage({
      firstRunAt: nowValue - 2 * DAY,
      lastSeenAt: nowValue,
      deviceId,
      token: oldToken,
      licenseId: 'lic_old',
    });
    const revoked = await validateLicense(
      deps(storage, nowValue, {
        fetchImpl: async () => jsonResponse({ code: 'license_revoked' }, 403),
      }),
    );
    expect(revoked.status).toBe('revoked');

    const newToken = await makeToken({
      deviceId,
      licenseId: 'lic_new',
      iat: nowValue + 1000,
    });
    const activated = await activateLicense(
      { email: EMAIL, key: VALID_KEY, deviceId, deviceName: 'Test Device' },
      deps(storage, nowValue + 1000, {
        fetchImpl: async () =>
          jsonResponse({ token: newToken, email: EMAIL, licenseId: 'lic_new', devices: [] }),
      }),
    );
    expect(activated.ok).toBe(true);
    if (!activated.ok) throw new Error('expected ok');
    expect(activated.state.status).toBe('licensed');

    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.revoked).toBeUndefined();
    expect(saved.license?.licenseId).toBe('lic_new');
    expect((await initLicense(deps(storage, nowValue + 2000))).status).toBe('licensed');
  });

  it('validate 网络错误或成功响应时保持 licensed', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-1';
    const token = await makeToken({ deviceId });
    for (const fetchImpl of [
      async (): Promise<Response> => {
        throw new TypeError('offline');
      },
      async (): Promise<Response> => jsonResponse({ valid: true }),
    ]) {
      const storage = licensedStorage({
        firstRunAt: nowValue - 20 * DAY,
        lastSeenAt: nowValue,
        deviceId,
        token,
      });
      const state = await validateLicense(deps(storage, nowValue, { fetchImpl }));
      expect(state.status).toBe('licensed');
      const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as { license?: unknown };
      expect(saved.license).toBeDefined();
    }
  });
});

describe('离线有效期、令牌续期与试用锚点', () => {
  it('令牌 exp 过期后进入只读并标记 license_expired，但保留本地授权记录', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-exp';
    const token = await makeToken({
      deviceId,
      iat: nowValue - 31 * DAY,
      mutate: (payload) => {
        payload.exp = nowValue - DAY;
      },
    });
    const storage = licensedStorage({ firstRunAt: 0, lastSeenAt: nowValue, deviceId, token });
    const state = await initLicense(deps(storage, nowValue));
    expect(state.status).toBe('expired');
    expect(state.error).toBe('license_expired');
    expect(state.email).toBe(EMAIL);
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.license?.key).toBe(VALID_KEY);
  });

  it('旧版无 exp 令牌按最近校验时间 + 30 天计算离线有效期', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-legacy';
    const token = await makeToken({ deviceId, iat: nowValue - 40 * DAY });
    const storage = memoryStorage(
      storedJson({
        firstRunAt: 0,
        lastSeenAt: nowValue,
        deviceId,
        license: {
          email: EMAIL,
          key: VALID_KEY,
          token,
          licenseId: 'lic_test',
          activatedAt: nowValue - 40 * DAY,
          validatedAt: nowValue - 5 * DAY,
        },
      }),
    );
    const state = await initLicense(deps(storage, nowValue));
    expect(state.status).toBe('licensed');

    const tooLate = await initLicense(deps(storage, nowValue + 25 * DAY));
    expect(tooLate.status).toBe('expired');
    expect(tooLate.error).toBe('license_expired');
  });

  it('validate 成功时用服务端新令牌续期并恢复 licensed', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-refresh';
    const expiredToken = await makeToken({
      deviceId,
      iat: nowValue - 31 * DAY,
      mutate: (payload) => {
        payload.exp = nowValue - DAY;
      },
    });
    const storage = licensedStorage({
      firstRunAt: 0,
      lastSeenAt: nowValue,
      deviceId,
      token: expiredToken,
    });
    const freshToken = await makeToken({
      deviceId,
      iat: nowValue,
      mutate: (payload) => {
        payload.exp = nowValue + 30 * DAY;
      },
    });
    const fetchImpl: LicenseFetch = async (input) => {
      expect(input).toBe('https://license.test/api/license/validate');
      return jsonResponse({ valid: true, token: freshToken });
    };
    const before = await initLicense(deps(storage, nowValue));
    expect(before.status).toBe('expired');

    const next = await validateLicense(deps(storage, nowValue, { fetchImpl }));
    expect(next.status).toBe('licensed');
    expect(next.error).toBeUndefined();
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.license?.token).toBe(freshToken);
    expect(saved.license?.validatedAt).toBe(nowValue);

    // 续期后的令牌在 29 天后仍可离线使用
    const later = await initLicense(deps(storage, nowValue + 29 * DAY));
    expect(later.status).toBe('licensed');
  });

  it('validate 返回非法令牌时不覆盖旧令牌', async () => {
    const nowValue = 1_700_000_000_000;
    const deviceId = 'dev-bad-refresh';
    const token = await makeToken({ deviceId, iat: nowValue });
    const storage = licensedStorage({ firstRunAt: 0, lastSeenAt: nowValue, deviceId, token });
    const fetchImpl: LicenseFetch = async () =>
      jsonResponse({ valid: true, token: 'mdlf.invalid.token' });
    const next = await validateLicense(deps(storage, nowValue, { fetchImpl }));
    expect(next.status).toBe('licensed');
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}') as StoredLicenseState;
    expect(saved.license?.token).toBe(token);
    // 新令牌未通过验签时不能借 validate 成功顺手延长旧令牌的离线有效期
    expect(saved.license?.validatedAt).toBeUndefined();
  });

  it('试用锚点写入并在本机数据被清空后恢复 firstRunAt', async () => {
    const nowValue = 1_700_000_000_000;
    let anchorValue: number | null = null;
    const anchor = {
      read: async () => anchorValue,
      write: async (value: number) => {
        anchorValue = value;
      },
    };
    const storage = memoryStorage();
    const started = await startTrial(deps(storage, nowValue, { anchor }));
    expect(started.status).toBe('trial');
    expect(anchorValue).toBe(nowValue);

    // 清空 localStorage（模拟删除数据）后仍从锚点恢复试用起点
    const cleared = memoryStorage();
    const fiveDaysLater = nowValue + 5 * DAY;
    const restored = await initLicense(deps(cleared, fiveDaysLater, { anchor }));
    expect(restored.status).toBe('trial');
    expect(restored.daysLeft).toBe(9);
    expect(restored.firstRunAt).toBe(nowValue);

    // 把本机 firstRunAt 改早（回拨）也不能延长试用
    const rolledBack = memoryStorage(
      storedJson({ firstRunAt: fiveDaysLater, lastSeenAt: fiveDaysLater, deviceId: 'dev-x' }),
    );
    const guarded = await initLicense(deps(rolledBack, fiveDaysLater, { anchor }));
    expect(guarded.firstRunAt).toBe(nowValue + 5 * DAY);
    expect(anchorValue).toBe(nowValue + 5 * DAY);
  });

  it('锚点读取失败时不影响正常启动', async () => {
    const nowValue = 1_700_000_000_000;
    const anchor = {
      read: async (): Promise<number | null> => {
        throw new Error('registry unavailable');
      },
      write: async () => {
        throw new Error('registry unavailable');
      },
    };
    const storage = memoryStorage();
    const state = await startTrial(deps(storage, nowValue, { anchor }));
    expect(state.status).toBe('trial');
    expect(state.firstRunAt).toBe(nowValue);
  });
});

describe('createLicenseController', () => {
  it('初始为 pending，startTrial 后为 trial 并通知订阅者，激活/解绑后同步状态', async () => {
    const storage = memoryStorage();
    const nowValue = 1_700_000_000_000;
    const seen: string[] = [];
    const controller = createLicenseController(deps(storage, nowValue));
    expect(controller.getState().status).toBe('pending');
    expect(controller.getState().daysLeft).toBe(14);
    expect(controller.getState().firstRunAt).toBe(0);
    controller.subscribe((state) => seen.push(state.status));

    const initial = await controller.init();
    expect(initial.status).toBe('pending');
    expect(controller.getState().status).toBe('pending');
    expect(seen).toEqual(['pending']);

    const trial = await controller.startTrial();
    expect(trial.status).toBe('trial');
    expect(trial.daysLeft).toBe(14);
    expect(controller.getState().status).toBe('trial');
    expect(seen).toEqual(['pending', 'trial']);

    const token = await makeToken({ deviceId: initial.deviceId, licenseId: 'lic_ctrl' });
    let mode: 'activate' | 'deactivate' = 'activate';
    const fetchImpl = async (): Promise<Response> =>
      mode === 'activate'
        ? jsonResponse({ token, email: EMAIL, licenseId: 'lic_ctrl', devices: [] })
        : jsonResponse({ released: true });
    const controller2 = createLicenseController(deps(storage, nowValue, { fetchImpl }));
    await controller2.init();
    expect(controller2.getState().status).toBe('trial');
    const activated = await controller2.activate({
      email: EMAIL,
      key: VALID_KEY,
      deviceId: initial.deviceId,
    });
    expect(activated.ok).toBe(true);
    expect(controller2.getState().status).toBe('licensed');
    expect(controller2.getStoredLicense()?.key).toBe(VALID_KEY);

    mode = 'deactivate';
    const deactivated = await controller2.deactivate();
    expect(deactivated.ok).toBe(true);
    expect(controller2.getState().status).toBe('trial');
    expect(controller2.getStoredLicense()).toBeNull();
  });

  it('未初始化时 startTrial 会先 init 并通知订阅者', async () => {
    const storage = memoryStorage();
    const nowValue = 1_700_000_000_000;
    const seen: string[] = [];
    const controller = createLicenseController(deps(storage, nowValue));
    controller.subscribe((state) => seen.push(state.status));
    const state = await controller.startTrial();
    expect(state.status).toBe('trial');
    expect(seen).toEqual(['pending', 'trial']);
  });
});
