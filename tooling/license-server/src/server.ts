import type { KeyObject } from 'node:crypto';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  exportPublicKeyPem,
  hashLicenseKey,
  isValidEmail,
  isValidLicenseKey,
  LICENSE_TOKEN_TTL_MS,
  loadOrCreateDevKey,
  loadPrivateKeyPem,
  normalizeEmail,
  normalizeLicenseKey,
  signLicenseToken,
} from './keys.ts';
import { type LicenseRecord, LicenseStore, MAX_DEVICES, toPublicDevice } from './store.ts';

const DEFAULT_PORT: number = 8787;
const DEFAULT_HOST: string = '127.0.0.1';
const DEFAULT_DB_RELATIVE: string = 'license-data/licenses.db';
const DEFAULT_RATE_LIMIT_MAX: number = 30;
const DEFAULT_RATE_LIMIT_WINDOW_MS: number = 60_000;
const MAX_BODY_BYTES: number = 64 * 1024;
const MAX_DEVICE_ID_LENGTH: number = 128;
const MAX_DEVICE_NAME_LENGTH: number = 128;

const CORS_METHODS: string = 'GET, POST, OPTIONS';
const CORS_ALLOW_HEADERS: string = 'Content-Type';

/** 未配置或显式包含 `*` 时对所有来源开放，否则返回去重后的白名单。 */
function normalizeCorsOrigins(origins: readonly string[] | undefined): string[] {
  if (origins === undefined) return ['*'];
  const cleaned = origins.map((origin) => origin.trim()).filter((origin) => origin !== '');
  if (cleaned.length === 0 || cleaned.includes('*')) return ['*'];
  return [...new Set(cleaned)];
}

/**
 * 按请求写入 CORS 响应头。默认 `*`；配置白名单后只对匹配的 Origin 回显并加 Vary，
 * 未匹配时不返回 Access-Control-Allow-Origin，由浏览器拦截跨源读取。
 */
function applyCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  origins: readonly string[],
): void {
  res.setHeader('Access-Control-Allow-Methods', CORS_METHODS);
  res.setHeader('Access-Control-Allow-Headers', CORS_ALLOW_HEADERS);
  if (origins.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    return;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
}

/** 解析 LICENSE_CORS_ORIGINS：逗号分隔的来源列表，未设置或 `*` 表示允许全部来源。 */
function parseCorsOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '' || raw.trim() === '*') return ['*'];
  const list = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
  if (list.length === 0) throw new Error('LICENSE_CORS_ORIGINS 未包含有效来源');
  if (list.includes('*')) return ['*'];
  for (const origin of list) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(`LICENSE_CORS_ORIGINS 无效来源: ${origin}`);
    }
    const validPath = parsed.pathname === '' || parsed.pathname === '/';
    if (
      !['http:', 'https:', 'tauri:'].includes(parsed.protocol) ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      !validPath
    ) {
      throw new Error(`LICENSE_CORS_ORIGINS 无效来源: ${origin}（应为 scheme://host[:port]）`);
    }
  }
  return [...new Set(list)];
}

export interface LicenseServerOptions {
  /** SQLite 数据库路径；`':memory:'` 可用于测试。 */
  dbPath: string;
  /** PKCS8 EC P-256 私钥 PEM 文件路径。 */
  privateKeyPath?: string | undefined;
  /** 直接提供私钥 PEM（优先于 privateKeyPath）。 */
  privateKeyPem?: string | undefined;
  host?: string | undefined;
  port?: number | undefined;
  /** 允许在私钥缺失时自动生成（仅本地开发）。 */
  devKey?: boolean | undefined;
  /** 每个接口（activate 与 validate/deactivate 分桶）每 IP 限速次数上限；0 表示关闭。默认 30。 */
  rateLimitMax?: number | undefined;
  /** 限速窗口（毫秒）。默认 60000。 */
  rateLimitWindowMs?: number | undefined;
  /** 是否信任 X-Forwarded-For 的最后一个地址（反向代理部署时开启，末项由可信反代追加）。 */
  trustProxy?: boolean | undefined;
  /** 可注入时钟（毫秒时间戳），便于测试。 */
  now?: (() => number) | undefined;
  /** 授权令牌有效期（毫秒）。默认 30 天；有效期内客户端可离线使用。 */
  tokenTtlMs?: number | undefined;
  /** 允许跨源访问的来源白名单；省略或包含 `*` 表示允许全部来源（默认）。 */
  corsOrigins?: readonly string[] | undefined;
}

export interface LicenseServerHandle {
  server: Server;
  host: string;
  port: number;
  url: string;
  store: LicenseStore;
  publicKeyPem: string;
  close(): Promise<void>;
}

export interface ServerEnvConfig {
  host: string;
  port: number;
  dbPath: string;
  privateKeyPath: string;
  devKey: boolean;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  trustProxy: boolean;
  corsOrigins: string[];
}

class IpRateLimiter {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly hits: Map<string, number[]> = new Map();

  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  get enabled(): boolean {
    return this.max > 0 && this.windowMs > 0;
  }

  allow(ip: string, nowMs: number): boolean {
    if (!this.enabled) return true;
    const cutoff = nowMs - this.windowMs;
    const existing = this.hits.get(ip) ?? [];
    const recent = existing.filter((timestamp) => timestamp > cutoff);
    if (recent.length >= this.max) {
      this.hits.set(ip, recent);
      return false;
    }
    recent.push(nowMs);
    this.hits.set(ip, recent);
    if (this.hits.size > 10_000) {
      for (const [key, list] of this.hits) {
        if (list.length === 0 || list[list.length - 1]! <= cutoff) this.hits.delete(key);
      }
    }
    return true;
  }
}

type JsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; code: string; message: string };

async function readJsonBody(req: IncomingMessage): Promise<JsonBodyResult> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buffer.length;
      if (total > MAX_BODY_BYTES) {
        return { ok: false, code: 'invalid_request', message: '请求体过大' };
      }
      chunks.push(buffer);
    }
  } catch {
    return { ok: false, code: 'invalid_request', message: '读取请求体失败' };
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text.length === 0) {
    return { ok: false, code: 'invalid_request', message: '请求体不能为空' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, code: 'invalid_request', message: '请求体不是合法的 JSON' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, code: 'invalid_request', message: '请求体必须是 JSON 对象' };
  }
  return { ok: true, body: parsed as Record<string, unknown> };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body).toString(),
  });
  res.end(body);
}

function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): void {
  sendJson(res, status, { code, message, ...(extra ?? {}) });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

interface ParsedActivateRequest {
  email: string;
  key: string;
  deviceId: string;
  deviceName: string | null;
}

interface ParsedSimpleRequest {
  email: string;
  key: string;
  deviceId: string;
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

function parseActivateRequest(body: Record<string, unknown>): ParseResult<ParsedActivateRequest> {
  if (!isNonEmptyString(body.email)) return { ok: false, message: '缺少或无效的 email' };
  if (!isNonEmptyString(body.key)) return { ok: false, message: '缺少或无效的 key' };
  if (!isNonEmptyString(body.deviceId)) return { ok: false, message: '缺少或无效的 deviceId' };
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return { ok: false, message: 'email 格式不正确' };
  const key = normalizeLicenseKey(body.key);
  if (!isValidLicenseKey(key)) return { ok: false, message: 'key 格式不正确' };
  const deviceId = body.deviceId.trim();
  if (deviceId.length > MAX_DEVICE_ID_LENGTH) {
    return { ok: false, message: 'deviceId 过长' };
  }
  let deviceName: string | null = null;
  if (body.deviceName !== undefined && body.deviceName !== null) {
    if (typeof body.deviceName !== 'string') {
      return { ok: false, message: 'deviceName 必须是字符串' };
    }
    const trimmed = body.deviceName.trim();
    deviceName = trimmed.length > 0 ? trimmed.slice(0, MAX_DEVICE_NAME_LENGTH) : null;
  }
  return { ok: true, value: { email, key, deviceId, deviceName } };
}

function parseSimpleRequest(body: Record<string, unknown>): ParseResult<ParsedSimpleRequest> {
  if (!isNonEmptyString(body.email)) return { ok: false, message: '缺少或无效的 email' };
  if (!isNonEmptyString(body.key)) return { ok: false, message: '缺少或无效的 key' };
  if (!isNonEmptyString(body.deviceId)) return { ok: false, message: '缺少或无效的 deviceId' };
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return { ok: false, message: 'email 格式不正确' };
  const key = normalizeLicenseKey(body.key);
  if (!isValidLicenseKey(key)) return { ok: false, message: 'key 格式不正确' };
  const deviceId = body.deviceId.trim();
  if (deviceId.length > MAX_DEVICE_ID_LENGTH) {
    return { ok: false, message: 'deviceId 过长' };
  }
  return { ok: true, value: { email, key, deviceId } };
}

type LicenseLookup =
  | { ok: true; license: LicenseRecord }
  | { ok: false; status: number; code: string; message: string };

function lookupLicense(store: LicenseStore, email: string, normalizedKey: string): LicenseLookup {
  const license = store.findLicenseByKeyHash(hashLicenseKey(normalizedKey));
  if (!license || license.email !== email) {
    return { ok: false, status: 403, code: 'invalid_license', message: '授权码或邮箱不正确' };
  }
  if (license.status !== 'active') {
    return { ok: false, status: 403, code: 'license_revoked', message: '授权已被吊销' };
  }
  return { ok: true, license };
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      // 取最后一项：Nginx 的 $proxy_add_x_forwarded_for 把真实对端地址追加在末尾，
      // 而客户端伪造的条目只会出现在前面。取首项会让攻击者随意伪造 IP 绕过限速。
      const last = raw
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .at(-1);
      if (last) return last;
    }
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/**
 * 创建并启动授权 HTTP 服务。测试可传入 port: 0 使用随机端口、临时 DB 与临时密钥。
 */
export async function createServer(options: LicenseServerOptions): Promise<LicenseServerHandle> {
  let publicKeyPem: string;
  let privateKey: KeyObject;
  if (options.privateKeyPem !== undefined) {
    privateKey = loadPrivateKeyPem(options.privateKeyPem);
    publicKeyPem = exportPublicKeyPem(privateKey);
  } else if (options.privateKeyPath !== undefined) {
    const loaded = loadOrCreateDevKey(options.privateKeyPath, {
      allowGenerate: options.devKey === true,
    });
    privateKey = loaded.privateKey;
    publicKeyPem = loaded.publicKeyPem;
  } else {
    throw new Error('必须提供 privateKeyPath 或 privateKeyPem');
  }

  const store = new LicenseStore(options.dbPath);
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? DEFAULT_PORT;
  const now = options.now ?? Date.now;
  const tokenTtlMs = options.tokenTtlMs ?? LICENSE_TOKEN_TTL_MS;
  const trustProxy = options.trustProxy === true;
  const corsOrigins = normalizeCorsOrigins(options.corsOrigins);
  const limiter = new IpRateLimiter(
    options.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX,
    options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS,
  );
  // validate / deactivate 同样接受授权码请求，单独分桶限速（不占用 activate 的配额）
  const protectLimiter = new IpRateLimiter(
    options.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX,
    options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS,
  );

  const handleActivate = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const timestamp = now();
    if (!limiter.allow(clientIp(req, trustProxy), timestamp)) {
      sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后重试');
      return;
    }
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    const parsed = parseActivateRequest(parsedBody.body);
    if (!parsed.ok) {
      sendError(res, 400, 'invalid_request', parsed.message);
      return;
    }
    const { email, key, deviceId, deviceName } = parsed.value;
    const found = lookupLicense(store, email, key);
    if (!found.ok) {
      sendError(res, found.status, found.code, found.message);
      return;
    }
    const result = store.activateDevice(found.license.id, deviceId, deviceName, timestamp);
    if (!result.ok) {
      sendError(res, 409, 'device_limit', '该授权已绑定 2 台设备，请先解绑其中一台', {
        maxDevices: MAX_DEVICES,
        devices: result.devices.map((device) => toPublicDevice(device, deviceId)),
      });
      return;
    }
    const token = signLicenseToken(privateKey, {
      v: 1,
      licenseId: found.license.id,
      email: found.license.email,
      deviceId,
      iat: timestamp,
      exp: timestamp + tokenTtlMs,
    });
    const devices = store
      .getActiveDevices(found.license.id)
      .map((device) => toPublicDevice(device, deviceId));
    sendJson(res, 200, {
      token,
      email: found.license.email,
      licenseId: found.license.id,
      maxDevices: MAX_DEVICES,
      devices,
    });
  };

  const handleValidate = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const timestamp = now();
    if (!protectLimiter.allow(clientIp(req, trustProxy), timestamp)) {
      sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后重试');
      return;
    }
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    const parsed = parseSimpleRequest(parsedBody.body);
    if (!parsed.ok) {
      sendError(res, 400, 'invalid_request', parsed.message);
      return;
    }
    const { email, key, deviceId } = parsed.value;
    const found = lookupLicense(store, email, key);
    if (!found.ok) {
      sendError(res, found.status, found.code, found.message);
      return;
    }
    if (!store.touchDevice(found.license.id, deviceId, timestamp)) {
      sendError(res, 403, 'device_inactive', '本设备未激活或已解绑');
      return;
    }
    // 每次校验成功都换发新令牌：活跃用户只要定期联网，就不会因令牌过期转入离线宽限
    const token = signLicenseToken(privateKey, {
      v: 1,
      licenseId: found.license.id,
      email: found.license.email,
      deviceId,
      iat: timestamp,
      exp: timestamp + tokenTtlMs,
    });
    const devices = store
      .getActiveDevices(found.license.id)
      .map((device) => toPublicDevice(device, deviceId));
    sendJson(res, 200, {
      valid: true,
      token,
      tokenExpiresAt: timestamp + tokenTtlMs,
      email: found.license.email,
      licenseId: found.license.id,
      maxDevices: MAX_DEVICES,
      devices,
    });
  };

  const handleDeactivate = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const timestamp = now();
    if (!protectLimiter.allow(clientIp(req, trustProxy), timestamp)) {
      sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后重试');
      return;
    }
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    const parsed = parseSimpleRequest(parsedBody.body);
    if (!parsed.ok) {
      sendError(res, 400, 'invalid_request', parsed.message);
      return;
    }
    const { email, key, deviceId } = parsed.value;
    const found = lookupLicense(store, email, key);
    if (!found.ok) {
      sendError(res, found.status, found.code, found.message);
      return;
    }
    store.releaseDevice(found.license.id, deviceId, timestamp);
    sendJson(res, 200, { released: true });
  };

  const server = createHttpServer((req, res) => {
    applyCorsHeaders(req, res, corsOrigins);
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      sendError(res, 400, 'invalid_request', '请求路径无效');
      return;
    }

    const run = async (): Promise<void> => {
      if (pathname === '/health') {
        if (method !== 'GET') {
          sendError(res, 405, 'method_not_allowed', '请求方法不支持');
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (pathname === '/api/license/activate') {
        if (method !== 'POST') {
          sendError(res, 405, 'method_not_allowed', '请求方法不支持');
          return;
        }
        await handleActivate(req, res);
        return;
      }
      if (pathname === '/api/license/validate') {
        if (method !== 'POST') {
          sendError(res, 405, 'method_not_allowed', '请求方法不支持');
          return;
        }
        await handleValidate(req, res);
        return;
      }
      if (pathname === '/api/license/deactivate') {
        if (method !== 'POST') {
          sendError(res, 405, 'method_not_allowed', '请求方法不支持');
          return;
        }
        await handleDeactivate(req, res);
        return;
      }
      sendError(res, 404, 'not_found', '接口不存在');
    };

    run().catch((error: unknown) => {
      console.error('[license-server] request error:', error);
      if (!res.headersSent) {
        sendError(res, 500, 'internal_error', '服务器内部错误');
      } else {
        res.end();
      }
    });
  });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (error: Error): void => {
      rejectPromise(error);
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolvePromise();
    });
  }).catch((error: unknown) => {
    store.close();
    throw error;
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const url = `http://${displayHost.includes(':') ? `[${displayHost}]` : displayHost}:${actualPort}`;

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await new Promise<void>((resolvePromise) => {
      server.close(() => resolvePromise());
    });
    store.close();
  };

  return { server, host, port: actualPort, url, store, publicKeyPem, close };
}

/** 从环境变量解析服务端配置。 */
export function resolveServerConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): ServerEnvConfig {
  const portRaw = env.LICENSE_PORT ?? String(DEFAULT_PORT);
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`LICENSE_PORT 无效: ${portRaw}`);
  }
  const rateLimitRaw = env.LICENSE_RATE_LIMIT_MAX ?? String(DEFAULT_RATE_LIMIT_MAX);
  const rateLimitMax = Number(rateLimitRaw);
  if (!Number.isInteger(rateLimitMax) || rateLimitMax < 0) {
    throw new Error(`LICENSE_RATE_LIMIT_MAX 无效: ${rateLimitRaw}`);
  }
  const rateLimitWindowRaw =
    env.LICENSE_RATE_LIMIT_WINDOW_MS ?? String(DEFAULT_RATE_LIMIT_WINDOW_MS);
  const rateLimitWindowMs = Number(rateLimitWindowRaw);
  if (!Number.isInteger(rateLimitWindowMs) || rateLimitWindowMs <= 0) {
    throw new Error(`LICENSE_RATE_LIMIT_WINDOW_MS 无效: ${rateLimitWindowRaw}`);
  }
  const defaultKeyPath = join(homedir(), '.config', 'mdleaf', 'license-keys', 'private.pem');
  const privateKeyPath = env.LICENSE_PRIVATE_KEY_PATH
    ? resolve(cwd, env.LICENSE_PRIVATE_KEY_PATH)
    : defaultKeyPath;
  const dbPath = resolve(cwd, env.LICENSE_DB_PATH ?? DEFAULT_DB_RELATIVE);
  const corsOrigins = parseCorsOrigins(env.LICENSE_CORS_ORIGINS);
  return {
    host: env.LICENSE_HOST ?? DEFAULT_HOST,
    port,
    dbPath,
    privateKeyPath,
    devKey: env.LICENSE_DEV_KEY === '1',
    rateLimitMax,
    rateLimitWindowMs,
    trustProxy: env.LICENSE_TRUST_PROXY === '1',
    corsOrigins,
  };
}

/** 按环境变量启动服务；供直接运行与测试使用。 */
export async function startFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): Promise<LicenseServerHandle> {
  const config = resolveServerConfig(env, cwd);
  const handle = await createServer({
    dbPath: config.dbPath,
    privateKeyPath: config.privateKeyPath,
    host: config.host,
    port: config.port,
    devKey: config.devKey,
    rateLimitMax: config.rateLimitMax,
    rateLimitWindowMs: config.rateLimitWindowMs,
    trustProxy: config.trustProxy,
    corsOrigins: config.corsOrigins,
  });
  console.log(`[license-server] listening on ${handle.url}`);
  console.log(`[license-server] database: ${config.dbPath}`);
  if (config.devKey) {
    console.log(`[license-server] dev key: ${config.privateKeyPath}`);
    console.log(`[license-server] public key PEM:\n${handle.publicKeyPem}`);
  }
  return handle;
}

async function main(): Promise<void> {
  let handle: LicenseServerHandle;
  try {
    handle = await startFromEnv();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[license-server] 启动失败: ${message}`);
    process.exit(1);
  }
  const shutdown = (): void => {
    handle
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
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
  void main();
}
