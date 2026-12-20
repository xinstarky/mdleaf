import { isRecord } from '../shared/guards.js';
import { isLoopbackHost } from '../shared/net.js';
import {
  LICENSE_API_URL,
  LICENSE_PUBLIC_KEY,
  TOKEN_TTL_DAYS,
  TRIAL_DAYS,
} from './license-config.js';

const STORAGE_KEY = 'mdleaf.license.v1';
const DAY_MS = 86_400_000;
const DEFAULT_TIMEOUT_MS = 10_000;
/**
 * 系统时钟被误调到很远的未来后又校正回来时，lastSeenAt 会被写成未来时间并永久卡住
 * 试用/离线授权。回拨幅度超过该阈值（半年）时视为时钟错误并丢弃过期的 lastSeenAt；
 * 小幅回拨仍按历史最大时间判定，避免普通的“把时钟往回拨几天”延长试用。
 */
const CLOCK_FUTURE_RESET_THRESHOLD_MS = 180 * DAY_MS;
const KEY_PATTERN = /^MDLF-[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export interface LicenseStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type LicenseFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** 桌面端注入的试用锚点：把 firstRunAt 另存到便携数据目录之外（如注册表），防止复制/清理数据重置试用 */
interface LicenseAnchor {
  read(): Promise<number | null>;
  write(firstRunAt: number): Promise<void>;
}

export interface LicenseDeps {
  storage?: LicenseStorage;
  now?: () => number;
  fetchImpl?: LicenseFetch;
  publicKey?: string;
  apiUrl?: string;
  timeoutMs?: number;
  subtle?: SubtleCrypto;
  anchor?: LicenseAnchor;
  /**
   * 桌面端注入的硬件派生设备标识。用于把新激活绑定到本机，并检测复制到另一台机器
   * 的 mdleaf-data（授权与试用数据）；浏览器端不提供时仍回退到随机 UUID。
   */
  deviceIdProvider?: () => Promise<string | null>;
}

export interface LicenseDevice {
  deviceId: string;
  deviceName: string;
  activatedAt: string;
  lastSeenAt: string;
  current: boolean;
}

interface StoredLicense {
  email: string;
  key: string;
  token: string;
  licenseId: string;
  activatedAt: number;
  /** 最近一次联网校验成功的时间；用于旧版无 exp 令牌推导离线有效期 */
  validatedAt?: number;
}

/** 服务端在复核时明确拒绝的授权状态：保留本机记录并直接进入只读，不回退试用 */
type LicenseRevocationCode = 'invalid_license' | 'license_revoked' | 'device_inactive';
type LicenseErrorCode = 'invalid_token' | 'license_expired' | LicenseRevocationCode;

function isRevocationCode(value: unknown): value is LicenseRevocationCode {
  return value === 'invalid_license' || value === 'license_revoked' || value === 'device_inactive';
}

export interface StoredLicenseState {
  firstRunAt: number;
  lastSeenAt: number;
  deviceId: string;
  /** 最近一次看到的硬件派生标识，用于识别被复制到另一台机器的本机数据 */
  hardwareId?: string;
  license?: StoredLicense;
  revoked?: LicenseRevocationCode;
}

export type LicenseStatus = 'pending' | 'trial' | 'expired' | 'licensed' | 'revoked';

export interface LicenseState {
  status: LicenseStatus;
  daysLeft: number;
  firstRunAt: number;
  deviceId: string;
  email?: string;
  error?: LicenseErrorCode;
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
  preferredDeviceId: string | null = null,
): {
  stored: StoredLicenseState;
  hasLicenseRecord: boolean;
  licenseShapeValid: boolean;
} {
  const base = raw ?? {};
  const firstRunAt = isFiniteNumber(base.firstRunAt) && base.firstRunAt > 0 ? base.firstRunAt : 0;
  const lastSeenRaw =
    isFiniteNumber(base.lastSeenAt) && base.lastSeenAt >= 0 ? base.lastSeenAt : nowValue;
  const deviceId = isNonEmptyString(base.deviceId)
    ? base.deviceId
    : (preferredDeviceId ?? randomId());
  const stored: StoredLicenseState = {
    firstRunAt,
    lastSeenAt: Math.max(lastSeenRaw, nowValue),
    deviceId,
    ...(isNonEmptyString(base.hardwareId) ? { hardwareId: base.hardwareId } : {}),
    ...(isRevocationCode(base.revoked) ? { revoked: base.revoked } : {}),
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
        ...(isFiniteNumber(license.validatedAt) && license.validatedAt > 0
          ? { validatedAt: license.validatedAt }
          : {}),
      };
      licenseShapeValid = true;
    }
  } else if (base.license !== undefined && base.license !== null) {
    hasLicenseRecord = true;
  }
  return { stored, hasLicenseRecord, licenseShapeValid };
}

function getStoredLicense(deps: LicenseDeps = {}): StoredLicense | null {
  const storage = deps.storage ?? defaultStorage;
  const raw = readStoredObject(storage);
  if (raw === null) return null;
  const { stored } = storedFromRecord(raw, (deps.now ?? Date.now)());
  return stored.license ?? null;
}

function resolvePublicKey(deps: LicenseDeps): string {
  return deps.publicKey ?? LICENSE_PUBLIC_KEY;
}

interface ApiUrlResolution {
  url: string | null;
  /** 构建时未注入授权服务地址（区别于地址非法或网络不通） */
  unconfigured: boolean;
}

/**
 * 解析授权服务地址。正式环境必须使用 HTTPS；仅允许本机回环走明文 HTTP（本地开发）。
 * 地址缺失或非安全时返回 null，调用方绝不发起请求，避免明文发送授权码与邮箱。
 */
function resolveApiUrl(deps: LicenseDeps): ApiUrlResolution {
  const raw = (deps.apiUrl ?? LICENSE_API_URL).replace(/\/+$/u, '');
  if (raw === '') return { url: null, unconfigured: true };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { url: null, unconfigured: false };
  }
  if (parsed.protocol === 'https:') return { url: raw, unconfigured: false };
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
    return { url: raw, unconfigured: false };
  }
  return { url: null, unconfigured: false };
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

interface VerifiedToken {
  /** 令牌声明过期时间（毫秒）；旧版令牌没有该字段时为 null */
  exp: number | null;
}

async function verifyToken(
  token: string,
  expected: { deviceId: string; email: string; licenseId?: string },
  publicKey: string,
  subtle: SubtleCrypto | undefined,
): Promise<VerifiedToken | null> {
  if (publicKey.trim() === '' || subtle === undefined) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefix, payloadPart, signaturePart] = parts;
  if (prefix !== 'mdlf' || payloadPart === undefined || signaturePart === undefined) return null;
  const payloadBytes = base64UrlToBytes(payloadPart);
  const signatureBytes = base64UrlToBytes(signaturePart);
  if (payloadBytes === null || signatureBytes === null) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  if (!isRecord(payload)) return null;
  if (payload.v !== 1) return null;
  if (typeof payload.deviceId !== 'string' || payload.deviceId !== expected.deviceId) return null;
  if (typeof payload.email !== 'string') return null;
  if (normalizeEmail(payload.email) !== normalizeEmail(expected.email)) return null;
  if (typeof payload.licenseId !== 'string' || payload.licenseId === '') return null;
  if (expected.licenseId !== undefined && payload.licenseId !== expected.licenseId) return null;
  if (
    payload.exp !== undefined &&
    (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= 0)
  ) {
    return null;
  }

  const der = pemToDer(publicKey);
  if (der === null) return null;
  try {
    const key = await subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'verify',
    ]);
    const valid = await verifySignature(subtle, key, signatureBytes, payloadBytes);
    if (!valid) return null;
    return { exp: typeof payload.exp === 'number' ? payload.exp : null };
  } catch {
    return null;
  }
}

async function readAnchor(deps: LicenseDeps): Promise<number | null> {
  if (deps.anchor === undefined) return null;
  try {
    const value = await deps.anchor.read();
    return isFiniteNumber(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

async function writeAnchor(deps: LicenseDeps, firstRunAt: number): Promise<void> {
  if (deps.anchor === undefined) return;
  try {
    await deps.anchor.write(firstRunAt);
  } catch {
    /* 锚点写入失败不阻断主流程：本机存储仍然有效 */
  }
}

async function readHardwareId(deps: LicenseDeps): Promise<string | null> {
  if (deps.deviceIdProvider === undefined) return null;
  try {
    const value = await deps.deviceIdProvider();
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed !== '' && trimmed.length <= 128 ? trimmed : null;
  } catch {
    return null;
  }
}

function buildState(
  stored: StoredLicenseState,
  nowValue: number,
  error: 'invalid_token' | 'license_expired' | null,
  licenseExpired = false,
): LicenseState {
  if (stored.license !== undefined && !licenseExpired) {
    const licensed: LicenseState = {
      status: 'licensed',
      daysLeft: 0,
      firstRunAt: stored.firstRunAt,
      deviceId: stored.deviceId,
      email: stored.license.email,
    };
    return licensed;
  }

  if (stored.license !== undefined && licenseExpired) {
    // 令牌已过离线有效期：保留记录，联网校验成功后可直接恢复，无需重新输入授权码
    return {
      status: 'expired',
      daysLeft: 0,
      firstRunAt: stored.firstRunAt,
      deviceId: stored.deviceId,
      email: stored.license.email,
      error: 'license_expired',
    };
  }

  // 被服务端吊销 / 设备失效 / 授权无效：即使用户仍在 14 天试用窗口内也必须只读，
  // 直到重新激活成功清除 revoked 标记。
  if (stored.revoked !== undefined) {
    return {
      status: 'revoked',
      daysLeft: 0,
      firstRunAt: stored.firstRunAt,
      deviceId: stored.deviceId,
      error: stored.revoked,
    };
  }

  if (stored.firstRunAt <= 0) {
    const pending: LicenseState = {
      status: 'pending',
      daysLeft: TRIAL_DAYS,
      firstRunAt: 0,
      deviceId: stored.deviceId,
    };
    if (error !== null) pending.error = error;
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
  if (error !== null) state.error = error;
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
  const hardwareId = await readHardwareId(deps);
  const raw = readStoredObject(storage);
  const parsed = storedFromRecord(raw, nowValue, hardwareId);
  const { stored, licenseShapeValid } = parsed;
  let hasLicenseRecord = parsed.hasLicenseRecord;

  // 时钟曾被误调到很远的未来：回拨幅度很大时丢弃被污染的 lastSeenAt，避免永久卡死
  if (stored.lastSeenAt - nowValue > CLOCK_FUTURE_RESET_THRESHOLD_MS) {
    stored.lastSeenAt = nowValue;
  }

  let hardwareMismatch = false;
  if (hardwareId !== null) {
    if (stored.hardwareId !== undefined && stored.hardwareId !== hardwareId) {
      // 本机数据被复制到另一台机器：授权与试用记录都不能跟着过去
      hardwareMismatch = true;
      delete stored.license;
      delete stored.revoked;
      hasLicenseRecord = false;
      stored.firstRunAt = 0;
      // 旧机器的 lastSeenAt 不能带过来，否则新机试用起点可能被推到未来
      stored.lastSeenAt = nowValue;
      stored.deviceId = hardwareId;
    } else if (stored.hardwareId === undefined) {
      // 旧版本升级：保留已有授权/设备绑定，只补记硬件标识
      if (!hasLicenseRecord) stored.deviceId = hardwareId;
    }
    stored.hardwareId = hardwareId;
  }

  // 试用起点取本机记录与外部锚点（桌面端注册表等）的较大值，防止清数据/复制便携版重置试用
  if (!hardwareMismatch) {
    const anchorFirstRun = await readAnchor(deps);
    if (anchorFirstRun !== null) {
      if (anchorFirstRun > stored.firstRunAt) stored.firstRunAt = anchorFirstRun;
      else if (stored.firstRunAt > anchorFirstRun) await writeAnchor(deps, stored.firstRunAt);
    } else if (stored.firstRunAt > 0) {
      await writeAnchor(deps, stored.firstRunAt);
    }
  }

  let error: 'invalid_token' | 'license_expired' | null = null;
  let licenseExpired = false;
  if (hasLicenseRecord) {
    const license = stored.license;
    if (!licenseShapeValid || license === undefined) {
      error = 'invalid_token';
      delete stored.license;
    } else {
      const verified = await verifyToken(
        license.token,
        { deviceId: stored.deviceId, email: license.email, licenseId: license.licenseId },
        resolvePublicKey(deps),
        resolveSubtle(deps),
      );
      if (verified === null) {
        error = 'invalid_token';
        delete stored.license;
      } else {
        const effectiveNow = Math.max(nowValue, stored.lastSeenAt);
        const exp =
          verified.exp ?? (license.validatedAt ?? license.activatedAt) + TOKEN_TTL_DAYS * DAY_MS;
        if (effectiveNow >= exp) {
          licenseExpired = true;
          error = 'license_expired';
        }
      }
    }
  }
  if (stored.license === undefined && hardwareId !== null && stored.hardwareId === hardwareId) {
    stored.deviceId = hardwareId;
  }
  persist(storage, stored);
  return { state: buildState(stored, nowValue, error, licenseExpired), stored };
}

export async function initLicense(deps: LicenseDeps = {}): Promise<LicenseState> {
  return (await prepareLicense(deps)).state;
}

export async function startTrial(deps: LicenseDeps = {}): Promise<LicenseState> {
  const { state: current, stored } = await prepareLicense(deps);
  if (stored.license !== undefined) return current;
  if (stored.revoked !== undefined) return current;
  if (stored.firstRunAt > 0) return current;
  const nowValue = (deps.now ?? Date.now)();
  stored.firstRunAt = Math.max(nowValue, stored.lastSeenAt);
  persist(deps.storage ?? defaultStorage, stored);
  await writeAnchor(deps, stored.firstRunAt);
  return buildState(stored, nowValue, null);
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
  const api = resolveApiUrl(deps);
  if (api.url === null) {
    return activateFailure(
      api.unconfigured ? 'license_server_unconfigured' : 'network_error',
      current,
    );
  }
  const response = await postJson(
    `${api.url}/api/license/activate`,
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
    )) !== null;
  if (!valid) {
    const devices = Array.isArray(body?.devices) ? parseDevices(body.devices) : undefined;
    const extra: { devices?: LicenseDevice[] } = {};
    if (devices !== undefined) extra.devices = devices;
    return activateFailure('invalid_token', current, extra);
  }

  const nowValue = (deps.now ?? Date.now)();
  stored.deviceId = deviceId;
  stored.lastSeenAt =
    stored.lastSeenAt - nowValue > CLOCK_FUTURE_RESET_THRESHOLD_MS
      ? nowValue
      : Math.max(stored.lastSeenAt, nowValue);
  stored.license = {
    email: responseEmail,
    key,
    token,
    licenseId,
    activatedAt: nowValue,
    validatedAt: nowValue,
  };
  delete stored.revoked;
  persist(deps.storage ?? defaultStorage, stored);
  const state = buildState(stored, nowValue, null);
  return { ok: true, state, devices: parseDevices(body?.devices) };
}

export async function deactivateLicense(deps: LicenseDeps = {}): Promise<DeactivateResult> {
  const { state: current, stored } = await prepareLicense(deps);
  if (stored.license === undefined) return { ok: true, state: current };
  const api = resolveApiUrl(deps);
  if (api.url === null) {
    return {
      ok: false,
      code: api.unconfigured ? 'license_server_unconfigured' : 'network_error',
      state: current,
    };
  }
  const response = await postJson(
    `${api.url}/api/license/deactivate`,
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
  delete stored.revoked;
  stored.lastSeenAt =
    stored.lastSeenAt - nowValue > CLOCK_FUTURE_RESET_THRESHOLD_MS
      ? nowValue
      : Math.max(stored.lastSeenAt, nowValue);
  persist(deps.storage ?? defaultStorage, stored);
  return { ok: true, state: buildState(stored, nowValue, null) };
}

export async function validateLicense(deps: LicenseDeps = {}): Promise<LicenseState> {
  const { state: current, stored } = await prepareLicense(deps);
  if (stored.license === undefined) return current;
  const api = resolveApiUrl(deps);
  if (api.url === null) return current;
  const response = await postJson(
    `${api.url}/api/license/validate`,
    {
      email: stored.license.email,
      key: stored.license.key,
      deviceId: stored.deviceId,
    },
    deps,
  );
  if (response.networkError) return current;
  const nowValue = (deps.now ?? Date.now)();
  if (response.ok) {
    const license = stored.license;
    if (license === undefined) return current;
    const token = typeof response.body?.token === 'string' ? response.body.token : '';
    let tokenAccepted = token === '';
    if (token !== '') {
      const verified = await verifyToken(
        token,
        { deviceId: stored.deviceId, email: license.email, licenseId: license.licenseId },
        resolvePublicKey(deps),
        resolveSubtle(deps),
      );
      // 只接受与本机绑定身份一致的新令牌；格式异常时保留旧令牌，且不刷新离线有效期
      if (verified !== null) {
        license.token = token;
        tokenAccepted = true;
      }
    }
    if (tokenAccepted) license.validatedAt = Math.max(license.validatedAt ?? 0, nowValue);
    stored.lastSeenAt =
      stored.lastSeenAt - nowValue > CLOCK_FUTURE_RESET_THRESHOLD_MS
        ? nowValue
        : Math.max(stored.lastSeenAt, nowValue);
    persist(deps.storage ?? defaultStorage, stored);
    return buildState(stored, nowValue, null);
  }
  if (response.status === 403) {
    const code = response.body?.code;
    if (isRevocationCode(code)) {
      delete stored.license;
      stored.revoked = code;
      stored.lastSeenAt = Math.max(stored.lastSeenAt, nowValue);
      persist(deps.storage ?? defaultStorage, stored);
      return buildState(stored, nowValue, null);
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
