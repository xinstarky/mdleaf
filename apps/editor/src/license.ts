import { LICENSE_API_URL, LICENSE_PUBLIC_KEY, TRIAL_DAYS } from './license-config.js';

const STORAGE_KEY = 'mdleaf.license.v1';
const DAY_MS = 86_400_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const KEY_PATTERN = /^MDLF-[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export interface LicenseStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type LicenseFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface LicenseDeps {
  storage?: LicenseStorage;
  now?: () => number;
  fetchImpl?: LicenseFetch;
  publicKey?: string;
  apiUrl?: string;
  timeoutMs?: number;
  subtle?: SubtleCrypto;
}

export interface LicenseDevice {
  deviceId: string;
  deviceName: string;
  activatedAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface StoredLicense {
  email: string;
  key: string;
  token: string;
  licenseId: string;
  activatedAt: number;
}

export interface StoredLicenseState {
  firstRunAt: number;
  lastSeenAt: number;
  deviceId: string;
  license?: StoredLicense;
}

export type LicenseStatus = 'pending' | 'trial' | 'expired' | 'licensed';

export interface LicenseState {
  status: LicenseStatus;
  daysLeft: number;
  firstRunAt: number;
  deviceId: string;
  email?: string;
  error?: 'invalid_token';
}

export interface ActivateInput {
  email: string;
  key: string;
  deviceId?: string;
  deviceName?: string;
}

export interface ActivateSuccess {
  ok: true;
  state: LicenseState;
  devices: LicenseDevice[];
}

export interface ActivateFailure {
  ok: false;
  code: string;
  message?: string;
  devices?: LicenseDevice[];
  state: LicenseState;
}

export type ActivateResult = ActivateSuccess | ActivateFailure;

export interface DeactivateSuccess {
  ok: true;
  state: LicenseState;
}

export interface DeactivateFailure {
  ok: false;
  code: string;
  message?: string;
  state: LicenseState;
}

export type DeactivateResult = DeactivateSuccess | DeactivateFailure;

export interface LicenseController {
  init(): Promise<LicenseState>;
  startTrial(): Promise<LicenseState>;
  getState(): LicenseState;
  subscribe(listener: (state: LicenseState) => void): () => void;
  activate(input: ActivateInput): Promise<ActivateResult>;
  deactivate(): Promise<DeactivateResult>;
  validate(): Promise<LicenseState>;
  getStoredLicense(): StoredLicense | null;
}

const defaultStorage: LicenseStorage = {
  getItem(key: string): string | null {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* 存储受限时忽略，试用仍可在本会话内运行 */
    }
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function randomId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return `dev-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export function normalizeLicenseKey(input: string): string {
  return input.trim().replace(/\s+/gu, '').toUpperCase();
}

export function isValidLicenseKey(input: string): boolean {
  return KEY_PATTERN.test(normalizeLicenseKey(input));
}

function readStoredObject(storage: LicenseStorage): Record<string, unknown> | null {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function storedFromRecord(
  raw: Record<string, unknown> | null,
  nowValue: number,
): {
  stored: StoredLicenseState;
  hasLicenseRecord: boolean;
  licenseShapeValid: boolean;
} {
  const base = raw ?? {};
  const firstRunAt = isFiniteNumber(base.firstRunAt) && base.firstRunAt > 0 ? base.firstRunAt : 0;
  const lastSeenRaw =
    isFiniteNumber(base.lastSeenAt) && base.lastSeenAt >= 0 ? base.lastSeenAt : nowValue;
  const deviceId = isNonEmptyString(base.deviceId) ? base.deviceId : randomId();
  const stored: StoredLicenseState = {
    firstRunAt,
    lastSeenAt: Math.max(lastSeenRaw, nowValue),
    deviceId,
  };
  let hasLicenseRecord = false;
  let licenseShapeValid = false;
  if (isRecord(base.license)) {
    hasLicenseRecord = true;
    const license = base.license;
    if (
      typeof license.email === 'string' &&
      typeof license.key === 'string' &&
      typeof license.token === 'string' &&
      typeof license.licenseId === 'string' &&
      isFiniteNumber(license.activatedAt)
    ) {
      stored.license = {
        email: license.email,
        key: license.key,
        token: license.token,
        licenseId: license.licenseId,
        activatedAt: license.activatedAt,
      };
      licenseShapeValid = true;
    }
  } else if (base.license !== undefined && base.license !== null) {
    hasLicenseRecord = true;
  }
  return { stored, hasLicenseRecord, licenseShapeValid };
}

export function getStoredLicense(deps: LicenseDeps = {}): StoredLicense | null {
  const storage = deps.storage ?? defaultStorage;
  const raw = readStoredObject(storage);
  if (raw === null) return null;
  const { stored } = storedFromRecord(raw, (deps.now ?? Date.now)());
  return stored.license ?? null;
}

function resolvePublicKey(deps: LicenseDeps): string {
  return deps.publicKey ?? LICENSE_PUBLIC_KEY;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

/**
 * 解析授权服务地址。正式环境必须使用 HTTPS；仅允许本机回环走明文 HTTP（本地开发）。
 * 非安全地址返回 null，调用方按网络错误处理且绝不发起请求，避免明文发送授权码与邮箱。
 */
function resolveApiUrl(deps: LicenseDeps): string | null {
  const raw = (deps.apiUrl ?? LICENSE_API_URL).replace(/\/+$/u, '');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol === 'https:') return raw;
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) return raw;
  return null;
}

function resolveSubtle(deps: LicenseDeps): SubtleCrypto | undefined {
  if (deps.subtle !== undefined) return deps.subtle;
  try {
    return globalThis.crypto?.subtle;
  } catch {
    return undefined;
  }
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (input === '' || /[^A-Za-z0-9_-]/u.test(input)) return null;
  if (input.length % 4 === 1) return null;
  try {
    const padded =
      input.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> | null {
  const body = pem
    .replace(/-----[^-]+-----/gu, '')
    .replace(/\s+/gu, '')
    .replaceAll('\\n', '');
  if (body === '' || /[^A-Za-z0-9+/=]/u.test(body)) return null;
  try {
    const binary = atob(body);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** WebCrypto 的 ECDSA 验签使用 IEEE P1363（r||s），服务端令牌签名为 DER，这里做一次转换兼容两者。 */
function derSignatureToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (der.length < 8 || der[0] !== 0x30) return null;
  let offset = 2;
  const firstLength = der[1] ?? 0;
  if ((firstLength & 0x80) !== 0) {
    const lengthBytes = firstLength & 0x7f;
    if (lengthBytes === 0 || lengthBytes > 2 || der.length < 2 + lengthBytes) return null;
    offset = 2 + lengthBytes;
  }

  const readInteger = (): Uint8Array | null => {
    if (offset + 2 > der.length || der[offset] !== 0x02) return null;
    const length = der[offset + 1] ?? 0;
    offset += 2;
    if (offset + length > der.length) return null;
    let start = offset;
    const end = offset + length;
    offset = end;
    while (start < end && der[start] === 0) start += 1;
    if (end - start > 32) return null;
    const out = new Uint8Array(32);
    out.set(der.subarray(start, end), 32 - (end - start));
    return out;
  };

  const r = readInteger();
  const s = readInteger();
  if (r === null || s === null) return null;
  const raw = new Uint8Array(new ArrayBuffer(64));
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

async function verifySignature(
  subtle: SubtleCrypto,
  key: CryptoKey,
  signature: Uint8Array<ArrayBuffer>,
  payload: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  const algorithm = { name: 'ECDSA', hash: 'SHA-256' } as const;
  try {
    if (await subtle.verify(algorithm, key, signature, payload)) return true;
  } catch {
    /* 某些实现收到 DER 会抛错，继续尝试转换为 raw 签名 */
  }
  const raw = derSignatureToRaw(signature);
  if (raw === null) return false;
  try {
    return await subtle.verify(algorithm, key, raw, payload);
  } catch {
    return false;
  }
}

async function verifyToken(
  token: string,
  expected: { deviceId: string; email: string; licenseId?: string },
  publicKey: string,
  subtle: SubtleCrypto | undefined,
): Promise<boolean> {
  if (publicKey.trim() === '' || subtle === undefined) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [prefix, payloadPart, signaturePart] = parts;
  if (prefix !== 'mdlf' || payloadPart === undefined || signaturePart === undefined) return false;
  const payloadBytes = base64UrlToBytes(payloadPart);
  const signatureBytes = base64UrlToBytes(signaturePart);
  if (payloadBytes === null || signatureBytes === null) return false;

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return false;
  }
  if (!isRecord(payload)) return false;
  if (payload.v !== 1) return false;
  if (typeof payload.deviceId !== 'string' || payload.deviceId !== expected.deviceId) return false;
  if (typeof payload.email !== 'string') return false;
  if (normalizeEmail(payload.email) !== normalizeEmail(expected.email)) return false;
  if (typeof payload.licenseId !== 'string' || payload.licenseId === '') return false;
  if (expected.licenseId !== undefined && payload.licenseId !== expected.licenseId) return false;

  const der = pemToDer(publicKey);
  if (der === null) return false;
  try {
    const key = await subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'verify',
    ]);
    return await verifySignature(subtle, key, signatureBytes, payloadBytes);
  } catch {
    return false;
  }
}

function buildState(
  stored: StoredLicenseState,
  nowValue: number,
  invalidToken: boolean,
): LicenseState {
  if (stored.license !== undefined) {
    const licensed: LicenseState = {
      status: 'licensed',
      daysLeft: 0,
      firstRunAt: stored.firstRunAt,
      deviceId: stored.deviceId,
      email: stored.license.email,
    };
    return licensed;
  }

  if (stored.firstRunAt <= 0) {
    const pending: LicenseState = {
      status: 'pending',
      daysLeft: TRIAL_DAYS,
      firstRunAt: 0,
      deviceId: stored.deviceId,
    };
    if (invalidToken) pending.error = 'invalid_token';
    return pending;
  }

  const effectiveNow = Math.max(nowValue, stored.lastSeenAt);
  const trialMs = TRIAL_DAYS * DAY_MS;
  const elapsed = effectiveNow - stored.firstRunAt;
  let state: LicenseState;
  if (elapsed < trialMs) {
    const remaining = trialMs - elapsed;
    state = {
      status: 'trial',
      daysLeft: Math.max(1, Math.ceil(remaining / DAY_MS)),
      firstRunAt: stored.firstRunAt,
      deviceId: stored.deviceId,
    };
  } else {
    state = {
      status: 'expired',
      daysLeft: 0,
      firstRunAt: stored.firstRunAt,
      deviceId: stored.deviceId,
    };
  }
  if (invalidToken) state.error = 'invalid_token';
  return state;
}

function persist(storage: LicenseStorage, stored: StoredLicenseState): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(stored));
}

interface Prepared {
  state: LicenseState;
  stored: StoredLicenseState;
}

async function prepareLicense(deps: LicenseDeps): Promise<Prepared> {
  const nowValue = (deps.now ?? Date.now)();
  const storage = deps.storage ?? defaultStorage;
  const raw = readStoredObject(storage);
  const { stored, hasLicenseRecord, licenseShapeValid } = storedFromRecord(raw, nowValue);
  let invalidToken = false;
  if (hasLicenseRecord) {
    const license = stored.license;
    if (!licenseShapeValid || license === undefined) {
      invalidToken = true;
    } else {
      const valid = await verifyToken(
        license.token,
        { deviceId: stored.deviceId, email: license.email, licenseId: license.licenseId },
        resolvePublicKey(deps),
        resolveSubtle(deps),
      );
      if (!valid) {
        invalidToken = true;
        delete stored.license;
      }
    }
  }
  persist(storage, stored);
  return { state: buildState(stored, nowValue, invalidToken), stored };
}

export async function initLicense(deps: LicenseDeps = {}): Promise<LicenseState> {
  return (await prepareLicense(deps)).state;
}

export async function startTrial(deps: LicenseDeps = {}): Promise<LicenseState> {
  const { state: current, stored } = await prepareLicense(deps);
  if (stored.license !== undefined) return current;
  if (stored.firstRunAt > 0) return current;
  const nowValue = (deps.now ?? Date.now)();
  stored.firstRunAt = Math.max(nowValue, stored.lastSeenAt);
  persist(deps.storage ?? defaultStorage, stored);
  return buildState(stored, nowValue, false);
}

interface JsonResponse {
  ok: boolean;
  status: number;
  body: Record<string, unknown> | null;
  networkError: boolean;
}

async function postJson(url: string, payload: unknown, deps: LicenseDeps): Promise<JsonResponse> {
  const fetchImpl: LicenseFetch =
    deps.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const controller = new AbortController();
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    let body: Record<string, unknown> | null = null;
    try {
      const text = await response.text();
      if (text.trim() !== '') {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) body = parsed;
      }
    } catch {
      /* 非 JSON 响应按无响应体处理 */
    }
    return { ok: response.ok, status: response.status, body, networkError: false };
  } catch {
    return { ok: false, status: 0, body: null, networkError: true };
  } finally {
    clearTimeout(timer);
  }
}

function parseDevices(value: unknown): LicenseDevice[] {
  if (!Array.isArray(value)) return [];
  const devices: LicenseDevice[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.deviceId !== 'string') continue;
    devices.push({
      deviceId: item.deviceId,
      deviceName: typeof item.deviceName === 'string' ? item.deviceName : '',
      activatedAt: typeof item.activatedAt === 'string' ? item.activatedAt : '',
      lastSeenAt: typeof item.lastSeenAt === 'string' ? item.lastSeenAt : '',
      current: item.current === true,
    });
  }
  return devices;
}

function activateFailure(
  code: string,
  state: LicenseState,
  extra?: { message?: string; devices?: LicenseDevice[] },
): ActivateFailure {
  const result: ActivateFailure = { ok: false, code, state };
  if (extra?.message !== undefined && extra.message.trim() !== '') result.message = extra.message;
  if (extra?.devices !== undefined) result.devices = extra.devices;
  return result;
}

export async function activateLicense(
  input: ActivateInput,
  deps: LicenseDeps = {},
): Promise<ActivateResult> {
  const { state: current, stored } = await prepareLicense(deps);
  const email = normalizeEmail(input.email);
  const key = normalizeLicenseKey(input.key);
  if (!EMAIL_PATTERN.test(email)) return activateFailure('invalid_email', current);
  if (!isValidLicenseKey(key)) return activateFailure('invalid_key_format', current);

  const deviceId = input.deviceId ?? stored.deviceId;
  const deviceName = (input.deviceName ?? getDeviceName()).slice(0, 64);
  const apiUrl = resolveApiUrl(deps);
  if (apiUrl === null) return activateFailure('network_error', current);
  const response = await postJson(
    `${apiUrl}/api/license/activate`,
    { email, key, deviceId, deviceName },
    deps,
  );
  if (response.networkError) return activateFailure('network_error', current);
  if (!response.ok) {
    const body = response.body;
    const code =
      typeof body?.code === 'string' && body.code !== '' ? body.code : `http_${response.status}`;
    const extra: { message?: string; devices?: LicenseDevice[] } = {};
    if (typeof body?.message === 'string' && body.message !== '') extra.message = body.message;
    if (Array.isArray(body?.devices)) extra.devices = parseDevices(body.devices);
    return activateFailure(code, current, extra);
  }

  const body = response.body;
  const token = typeof body?.token === 'string' ? body.token : '';
  const responseEmail =
    typeof body?.email === 'string' && body.email.trim() !== '' ? body.email.trim() : email;
  const licenseId = typeof body?.licenseId === 'string' ? body.licenseId : '';
  const valid =
    token !== '' &&
    licenseId !== '' &&
    (await verifyToken(
      token,
      { deviceId, email: responseEmail, licenseId },
      resolvePublicKey(deps),
      resolveSubtle(deps),
    ));
  if (!valid) {
    const devices = Array.isArray(body?.devices) ? parseDevices(body.devices) : undefined;
    const extra: { devices?: LicenseDevice[] } = {};
    if (devices !== undefined) extra.devices = devices;
    return activateFailure('invalid_token', current, extra);
  }

  const nowValue = (deps.now ?? Date.now)();
  stored.deviceId = deviceId;
  stored.lastSeenAt = Math.max(stored.lastSeenAt, nowValue);
  stored.license = {
    email: responseEmail,
    key,
    token,
    licenseId,
    activatedAt: nowValue,
  };
  persist(deps.storage ?? defaultStorage, stored);
  const state = buildState(stored, nowValue, false);
  return { ok: true, state, devices: parseDevices(body?.devices) };
}

export async function deactivateLicense(deps: LicenseDeps = {}): Promise<DeactivateResult> {
  const { state: current, stored } = await prepareLicense(deps);
  if (stored.license === undefined) return { ok: true, state: current };
  const apiUrl = resolveApiUrl(deps);
  if (apiUrl === null) return { ok: false, code: 'network_error', state: current };
  const response = await postJson(
    `${apiUrl}/api/license/deactivate`,
    {
      email: stored.license.email,
      key: stored.license.key,
      deviceId: stored.deviceId,
    },
    deps,
  );
  if (response.networkError) return { ok: false, code: 'network_error', state: current };

  const code = typeof response.body?.code === 'string' ? response.body.code : '';
  if (!response.ok && !(response.status === 403 && code === 'invalid_license')) {
    const result: DeactivateFailure = {
      ok: false,
      code: code !== '' ? code : `http_${response.status}`,
      state: current,
    };
    if (typeof response.body?.message === 'string' && response.body.message !== '') {
      result.message = response.body.message;
    }
    return result;
  }

  const nowValue = (deps.now ?? Date.now)();
  delete stored.license;
  stored.lastSeenAt = Math.max(stored.lastSeenAt, nowValue);
  persist(deps.storage ?? defaultStorage, stored);
  return { ok: true, state: buildState(stored, nowValue, false) };
}

export async function validateLicense(deps: LicenseDeps = {}): Promise<LicenseState> {
  const { state: current, stored } = await prepareLicense(deps);
  if (stored.license === undefined) return current;
  const apiUrl = resolveApiUrl(deps);
  if (apiUrl === null) return current;
  const response = await postJson(
    `${apiUrl}/api/license/validate`,
    {
      email: stored.license.email,
      key: stored.license.key,
      deviceId: stored.deviceId,
    },
    deps,
  );
  if (response.networkError) return current;
  if (response.status === 403) {
    const code = response.body?.code;
    if (code === 'invalid_license' || code === 'license_revoked' || code === 'device_inactive') {
      const nowValue = (deps.now ?? Date.now)();
      delete stored.license;
      stored.lastSeenAt = Math.max(stored.lastSeenAt, nowValue);
      persist(deps.storage ?? defaultStorage, stored);
      return buildState(stored, nowValue, false);
    }
  }
  return current;
}

export function getDeviceName(): string {
  try {
    const nav = globalThis.navigator as
      | (Navigator & { userAgentData?: { platform?: string } })
      | undefined;
    const source = [nav?.userAgentData?.platform ?? '', nav?.platform ?? '', nav?.userAgent ?? '']
      .join(' ')
      .toLowerCase();
    let label = 'Mdleaf 设备';
    if (source.includes('win')) label = 'Windows · Mdleaf';
    else if (source.includes('mac') || source.includes('iphone') || source.includes('ipad')) {
      label = 'macOS · Mdleaf';
    } else if (source.includes('android')) label = 'Android · Mdleaf';
    else if (source.includes('linux')) label = 'Linux · Mdleaf';
    return label.slice(0, 64);
  } catch {
    return 'Mdleaf 设备';
  }
}

export function createLicenseController(deps: LicenseDeps = {}): LicenseController {
  let state: LicenseState = {
    status: 'pending',
    daysLeft: TRIAL_DAYS,
    firstRunAt: 0,
    deviceId: '',
  };
  let initialized = false;
  const listeners = new Set<(state: LicenseState) => void>();

  function setState(next: LicenseState): void {
    state = next;
    for (const listener of listeners) listener(state);
  }

  async function init(): Promise<LicenseState> {
    const next = await initLicense(deps);
    initialized = true;
    setState(next);
    return next;
  }

  return {
    init,
    async startTrial(): Promise<LicenseState> {
      if (!initialized) await init();
      const next = await startTrial(deps);
      setState(next);
      return next;
    },
    getState: () => state,
    subscribe(listener: (state: LicenseState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async activate(input: ActivateInput): Promise<ActivateResult> {
      if (!initialized) await init();
      const result = await activateLicense(input, deps);
      setState(result.state);
      return result;
    },
    async deactivate(): Promise<DeactivateResult> {
      if (!initialized) await init();
      const result = await deactivateLicense(deps);
      setState(result.state);
      return result;
    },
    async validate(): Promise<LicenseState> {
      if (!initialized) await init();
      const next = await validateLicense(deps);
      setState(next);
      return next;
    },
    getStoredLicense: () => getStoredLicense(deps),
  };
}
