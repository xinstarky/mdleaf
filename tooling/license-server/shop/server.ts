import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDirectRun } from '../src/direct-run.ts';
import { generateLicenseKey, hashLicenseKey, isValidEmail, normalizeEmail } from '../src/keys.ts';
import { type DeviceRecord, LicenseStore, MAX_DEVICES } from '../src/store.ts';
import { hashPasswordAsync, isValidPassword, verifyPasswordAsync } from './password.ts';

const DEFAULT_HOST: string = '127.0.0.1';
const DEFAULT_PORT: number = 8791;
const DEFAULT_PRICE_CENTS: number = 2990;
const DEFAULT_LICENSE_API_URL: string = 'http://127.0.0.1:8789';
const PRODUCT_NAME: string = 'Mdleaf 永久授权';
const CURRENCY: string = 'CNY';
const SESSION_COOKIE_NAME: string = 'mdleaf_shop_session';
const SESSION_TTL_MS: number = 7 * 24 * 60 * 60 * 1000;
const SESSION_MAX_AGE_SECONDS: number = 7 * 24 * 60 * 60;
const MAX_BODY_BYTES: number = 64 * 1024;
const MAX_DEVICE_FIELD_LENGTH: number = 128;
const MIN_SECRET_LENGTH: number = 16;
const DEFAULT_ADMIN_RATE_LIMIT_MAX: number = 60;
const DEFAULT_ADMIN_RATE_LIMIT_WINDOW_MS: number = 60_000;
const MAX_ADMIN_QUERY_LENGTH: number = 200;
const DEFAULT_SESSION_RATE_LIMIT_MAX: number = 20;
const DEFAULT_API_RATE_LIMIT_MAX: number = 120;
const DEFAULT_RATE_LIMIT_WINDOW_MS: number = 60_000;

const SHOP_CSP: string =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const SHOP_PUBLIC_DIR: string = fileURLToPath(new URL('./public/', import.meta.url));
const SHOP_ADMIN_DIR: string = fileURLToPath(new URL('./admin/', import.meta.url));

/** 静态文件白名单：仅映射固定文件名，不接受任意路径。 */
const SHOP_STATIC_FILES: Readonly<Record<string, { file: string; contentType: string }>> = {
  '/shop/': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/shop/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8' },
  '/shop/styles.css': { file: 'styles.css', contentType: 'text/css; charset=utf-8' },
};

/** 商店管理后台静态文件白名单：仅映射固定文件名，不接受任意路径。 */
const SHOP_ADMIN_STATIC_FILES: Readonly<Record<string, { file: string; contentType: string }>> = {
  '/shop/admin/': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/shop/admin/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8' },
  '/shop/admin/styles.css': { file: 'styles.css', contentType: 'text/css; charset=utf-8' },
};

const SHOP_SCHEMA_SQL: string = `
CREATE TABLE IF NOT EXISTS shop_customers (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL,
  password_hash TEXT
);
CREATE TABLE IF NOT EXISTS shop_sessions (
  token_hash TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shop_orders (
  id TEXT PRIMARY KEY,
  order_no TEXT UNIQUE NOT NULL,
  customer_id TEXT NOT NULL,
  email TEXT NOT NULL,
  product TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  license_id TEXT,
  license_key_cipher TEXT
);
CREATE INDEX IF NOT EXISTS idx_shop_orders_customer ON shop_orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_shop_sessions_expires ON shop_sessions(expires_at);
`;

const ORDER_NO_ALPHABET: string = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export interface ShopServerOptions {
  /** 监听地址，默认 127.0.0.1。 */
  host?: string;
  /** 监听端口，默认 8791；0 表示随机端口。 */
  port?: number;
  /** 商店库（customers/sessions/orders）路径。 */
  shopDbPath: string;
  /** 授权库路径（直接使用 LicenseStore 签发授权）。 */
  licenseDbPath: string;
  /** 授权服务地址（测试或正式授权服务实例），如 http://127.0.0.1:8789 或 http://127.0.0.1:8787。 */
  licenseApiUrl: string;
  /** 加密落库授权码的密钥材料（至少 16 字符），不得写入日志/响应。 */
  secret: string;
  /** 商品价格（分），默认 2990（¥29.90）。 */
  priceCents?: number;
  /** 是否给会话 Cookie 加 Secure（生产 HTTPS 部署时设为 true）。 */
  secureCookies?: boolean;
  /** 可注入时钟（毫秒时间戳），便于测试。 */
  now?: () => number;
  /** 管理后台（/shop/admin、/shop/api/admin/*）管理员令牌；省略或去空白后为空时后台接口禁用。 */
  adminToken?: string;
  /** 管理后台接口每 IP 限速次数上限（默认 60；0 表示关闭限速）。 */
  adminRateLimitMax?: number;
  /** 管理后台接口限速窗口（毫秒，默认 60000）。 */
  adminRateLimitWindowMs?: number;
  /** 是否信任 X-Forwarded-For 的最后一个地址（反向代理部署时开启）。 */
  trustProxy?: boolean;
  /** 会话/认证接口（/shop/api/session）每 IP 限速次数上限（默认 20；0 表示关闭）。 */
  sessionRateLimitMax?: number;
  /** 会话/认证接口限速窗口（毫秒，默认 60000）。 */
  sessionRateLimitWindowMs?: number;
  /** 其他公开 API 每 IP 限速次数上限（默认 120；0 表示关闭）；管理后台接口另有独立配额。 */
  apiRateLimitMax?: number;
  /** 其他公开 API 限速窗口（毫秒，默认 60000）。 */
  apiRateLimitWindowMs?: number;
}

export interface ShopServerHandle {
  server: Server;
  host: string;
  port: number;
  url: string;
  close(): Promise<void>;
}

export interface ShopEnvConfig {
  host: string;
  port: number;
  shopDbPath: string;
  licenseDbPath: string;
  licenseApiUrl: string;
  secret: string;
  adminToken: string;
  priceCents: number;
  secureCookies: boolean;
  trustProxy: boolean;
  sessionRateLimitMax: number;
  sessionRateLimitWindowMs: number;
  apiRateLimitMax: number;
  apiRateLimitWindowMs: number;
}

interface ShopCustomerRow {
  id: string;
  email: string;
  created_at: string;
  password_hash: string | null;
}

interface ShopOrderRow {
  id: string;
  order_no: string;
  customer_id: string;
  email: string;
  product: string;
  amount_cents: number;
  status: string;
  created_at: string;
  paid_at: string | null;
  license_id: string | null;
  license_key_cipher: string | null;
}

interface SessionContext {
  tokenHash: string;
  customer: {
    id: string;
    email: string;
    createdAt: string;
  };
}

interface OrderDetail {
  orderNo: string;
  product: string;
  amountCents: number;
  currency: string;
  status: 'pending' | 'paid';
  createdAt: string;
  paidAt: string | null;
  licenseId: string | null;
  licenseKey: string | null;
  maxDevices: number;
  activeDevices: number;
}

type JsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; code: string; message: string };

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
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

function applySecurityHeaders(res: ServerResponse): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', SHOP_CSP);
}

async function readJsonBody(req: IncomingMessage): Promise<JsonBodyResult> {
  const rawContentType = req.headers['content-type'];
  const mediaType =
    typeof rawContentType === 'string'
      ? (rawContentType.split(';')[0] ?? '').trim().toLowerCase()
      : '';
  if (mediaType !== 'application/json') {
    return { ok: false, code: 'invalid_request', message: 'Content-Type 必须为 application/json' };
  }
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

function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (typeof header !== 'string' || header.trim() === '') return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name.length > 0) cookies.set(name, value);
  }
  return cookies;
}

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** 由 secret 派生 AES-256-GCM 密钥。 */
function deriveEncryptionKey(secret: string): Buffer {
  return createHash('sha256').update(`mdleaf-shop-key-v1:${secret}`, 'utf8').digest();
}

/** 使用 AES-256-GCM 加密授权码明文，格式为 `iv.tag.ciphertext`（base64url）。 */
function encryptLicenseKey(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

function decryptLicenseKey(key: Buffer, payload: string): string {
  const parts = payload.split('.');
  if (parts.length !== 3) throw new Error('无效的授权码密文');
  const iv = Buffer.from(parts[0]!, 'base64url');
  const tag = Buffer.from(parts[1]!, 'base64url');
  const ciphertext = Buffer.from(parts[2]!, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function generateOrderNo(nowMs: number): string {
  const date = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '');
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += ORDER_NO_ALPHABET.charAt(randomInt(ORDER_NO_ALPHABET.length));
  }
  return `MD-${date}-${suffix}`;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

const SHOP_EMAIL_LOCAL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const SHOP_EMAIL_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const SHOP_EMAIL_TLD_RE = /^[A-Za-z]{2,}$/;
const SHOP_EMAIL_PUNYCODE_TLD_RE = /^xn--[A-Za-z0-9-]+$/;
function hasWhitespaceOrControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code <= 0x1f || code === 0x7f) return true;
    if (/\s/.test(char)) return true;
  }
  return false;
}

/** 商店注册/登录专用的严格邮箱格式校验（不影响 license-server 全局 isValidEmail）。 */
function isValidShopEmail(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return false;
  if (hasWhitespaceOrControlChar(trimmed)) return false;
  const normalized = normalizeEmail(raw);
  if (normalized.length < 1 || normalized.length > 254) return false;
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) return false;
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);
  if (local.length < 1 || local.length > 64) return false;
  if (!SHOP_EMAIL_LOCAL_RE.test(local)) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return false;
    if (!SHOP_EMAIL_LABEL_RE.test(label)) return false;
  }
  const tld = labels[labels.length - 1]!;
  if (!SHOP_EMAIL_TLD_RE.test(tld) && !SHOP_EMAIL_PUNYCODE_TLD_RE.test(tld)) return false;
  return true;
}

function parseOptionalUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`SHOP_LICENSE_API_URL 无效: ${raw}`);
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new Error(`SHOP_LICENSE_API_URL 无效（应为 http/https 地址）: ${raw}`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

function validatePriceCents(value: number, source: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${source} 无效: ${String(value)}（应为非负整数）`);
  }
  return value;
}

function parseNonNegativeIntegerEnv(
  raw: string | undefined,
  fallback: number,
  name: string,
): number {
  if (raw === undefined) return fallback;
  const text = raw.trim() === '' ? String(fallback) : raw;
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} 无效: ${raw}（应为非负整数）`);
  }
  return value;
}

function parsePositiveIntegerEnv(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) return fallback;
  const text = raw.trim() === '' ? String(fallback) : raw;
  const value = Number(text);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} 无效: ${raw}（应为正整数）`);
  }
  return value;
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

/** 常量时间比较令牌：先对两侧做 SHA-256，确保定长后再 timingSafeEqual。 */
function safeTokenEqual(provided: string, expected: string): boolean {
  const left = createHash('sha256').update(provided, 'utf8').digest();
  const right = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(left, right);
}

function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer[ \t]+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1]!.trim();
  return token.length > 0 ? token : null;
}

function normalizeAdminToken(token: string | undefined): string {
  return typeof token === 'string' ? token.trim() : '';
}

/** 取客户端 IP；开启 trustProxy 时取 X-Forwarded-For 最后一个合法地址（由可信反代追加）。 */
function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      const last = raw
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .at(-1);
      if (last !== undefined && isIP(last) !== 0) return last;
    }
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/**
 * 拒绝跨站写请求：有 Origin 头时必须与 Host 同源，且 Sec-Fetch-Site 不能是 cross-site。
 * 无 Origin 的非浏览器客户端（curl / 测试 / 反向代理内部调用）保持放行。
 */
function requestOriginAllowed(req: IncomingMessage): boolean {
  const fetchSite = req.headers['sec-fetch-site'];
  if (typeof fetchSite === 'string' && fetchSite.trim().toLowerCase() === 'cross-site') {
    return false;
  }
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  if (typeof origin !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(origin.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = req.headers.host;
  if (typeof host !== 'string' || host.trim() === '') return false;
  return parsed.host.toLowerCase() === host.trim().toLowerCase();
}

interface AdminDeviceEntry {
  deviceId: string;
  deviceName: string | null;
  activatedAt: string;
  lastSeenAt: string;
  releasedAt: string | null;
}

interface AdminOrderEntry {
  orderNo: string;
  product: string;
  amountCents: number;
  currency: string;
  status: 'pending' | 'paid';
  createdAt: string;
  paidAt: string | null;
  licenseId: string | null;
  licenseKey: string | null;
  licenseStatus: 'active' | 'revoked' | null;
  activeDevices: number;
  totalDevices: number;
  devices: AdminDeviceEntry[];
}

/**
 * 创建并启动自助购买与激活站服务（可连接测试或正式授权库/授权服务）。
 * - 仅使用 Node 内置模块与现有 LicenseStore，零第三方依赖；
 * - 商店库与授权库为独立 SQLite 文件，授权码明文仅以 AES-256-GCM 密文落库。
 */
export async function createShopServer(options: ShopServerOptions): Promise<ShopServerHandle> {
  const secret = options.secret.trim();
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SHOP_SECRET 无效：至少需要 ${MIN_SECRET_LENGTH} 个字符`);
  }
  const priceCents = validatePriceCents(options.priceCents ?? DEFAULT_PRICE_CENTS, 'priceCents');
  // 保留对 SHOP_LICENSE_API_URL / licenseApiUrl 的参数校验（店铺不再代理调用授权服务）
  parseOptionalUrl(options.licenseApiUrl);
  const encryptionKey = deriveEncryptionKey(secret);
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? DEFAULT_PORT;
  const secureCookies = options.secureCookies === true;
  const now = options.now ?? Date.now;
  const adminToken = normalizeAdminToken(options.adminToken);
  // 管理后台接口独立分桶限速：先于鉴权判定，防止暴力猜测令牌，也不占用公开 API 配额
  const adminLimiter = new IpRateLimiter(
    options.adminRateLimitMax ?? DEFAULT_ADMIN_RATE_LIMIT_MAX,
    options.adminRateLimitWindowMs ?? DEFAULT_ADMIN_RATE_LIMIT_WINDOW_MS,
  );
  // 公开 API 与会话接口各自独立分桶：前者防订单/解绑刷接口，后者防密码暴力猜测与 scrypt 滥用
  const apiLimiter = new IpRateLimiter(
    options.apiRateLimitMax ?? DEFAULT_API_RATE_LIMIT_MAX,
    options.apiRateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS,
  );
  const sessionLimiter = new IpRateLimiter(
    options.sessionRateLimitMax ?? DEFAULT_SESSION_RATE_LIMIT_MAX,
    options.sessionRateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS,
  );
  const trustProxy = options.trustProxy === true;
  // 不存在邮箱的登录也执行一次等价 scrypt，避免用响应耗时枚举已注册邮箱
  let dummyPasswordHashPromise: Promise<string> | null = null;
  const dummyPasswordHash = (): Promise<string> => {
    dummyPasswordHashPromise ??= hashPasswordAsync(randomBytes(16).toString('hex'));
    return dummyPasswordHashPromise;
  };

  if (options.shopDbPath !== ':memory:') {
    mkdirSync(dirname(options.shopDbPath), { recursive: true });
  }
  const shopDb = new DatabaseSync(options.shopDbPath, { timeout: 5000 });
  if (options.shopDbPath !== ':memory:') {
    shopDb.exec('PRAGMA journal_mode = WAL;');
  }
  shopDb.exec(SHOP_SCHEMA_SQL);
  // 旧库兼容迁移：缺少 password_hash 列时追加（幂等，不修改现有数据）
  const customerColumns = shopDb
    .prepare('PRAGMA table_info(shop_customers)')
    .all() as unknown as Array<{
    name: string;
  }>;
  if (!customerColumns.some((column) => column.name === 'password_hash')) {
    shopDb.exec('ALTER TABLE shop_customers ADD COLUMN password_hash TEXT');
  }
  const licenseStore = new LicenseStore(options.licenseDbPath);

  const sessionCookie = (token: string): string => {
    const parts = [
      `${SESSION_COOKIE_NAME}=${token}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/shop',
      `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    ];
    if (secureCookies) parts.push('Secure');
    return parts.join('; ');
  };

  const clearSessionCookie = (): string => {
    const parts = [
      `${SESSION_COOKIE_NAME}=`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/shop',
      'Max-Age=0',
    ];
    if (secureCookies) parts.push('Secure');
    return parts.join('; ');
  };

  const lookupSession = (req: IncomingMessage): SessionContext | null => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies.get(SESSION_COOKIE_NAME);
    if (typeof token !== 'string' || token.length === 0) return null;
    const tokenHash = hashSessionToken(token);
    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    // 机会式清理过期会话
    shopDb.prepare('DELETE FROM shop_sessions WHERE expires_at <= ?').run(nowIso);
    const session = shopDb
      .prepare('SELECT customer_id, email, expires_at FROM shop_sessions WHERE token_hash = ?')
      .get(tokenHash) as { customer_id: string; email: string; expires_at: string } | undefined;
    if (!session) return null;
    const expiresMs = Date.parse(session.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      shopDb.prepare('DELETE FROM shop_sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    const customer = shopDb
      .prepare('SELECT id, email, created_at FROM shop_customers WHERE id = ?')
      .get(session.customer_id) as ShopCustomerRow | undefined;
    if (!customer) {
      shopDb.prepare('DELETE FROM shop_sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return {
      tokenHash,
      customer: { id: customer.id, email: customer.email, createdAt: customer.created_at },
    };
  };

  const requireSession = (req: IncomingMessage, res: ServerResponse): SessionContext | null => {
    const session = lookupSession(req);
    if (!session) {
      sendError(res, 401, 'unauthorized', '请先登录');
      return null;
    }
    return session;
  };

  const toOrderDetail = (row: ShopOrderRow): OrderDetail => {
    const status: 'pending' | 'paid' = row.status === 'paid' ? 'paid' : 'pending';
    let licenseKey: string | null = null;
    if (status === 'paid' && row.license_key_cipher !== null) {
      licenseKey = decryptLicenseKey(encryptionKey, row.license_key_cipher);
    }
    let activeDevices = 0;
    if (row.license_id !== null) {
      const license = licenseStore.findLicenseById(row.license_id);
      if (license) {
        activeDevices = licenseStore
          .listDevices(row.license_id)
          .filter((device) => device.releasedAt === null).length;
      }
    }
    return {
      orderNo: row.order_no,
      product: row.product,
      amountCents: row.amount_cents,
      currency: CURRENCY,
      status,
      createdAt: row.created_at,
      paidAt: row.paid_at,
      licenseId: row.license_id,
      licenseKey,
      maxDevices: MAX_DEVICES,
      activeDevices,
    };
  };

  const findOwnedOrder = (orderNo: string, customerId: string): ShopOrderRow | undefined => {
    return shopDb
      .prepare('SELECT * FROM shop_orders WHERE order_no = ? AND customer_id = ?')
      .get(orderNo, customerId) as ShopOrderRow | undefined;
  };

  const handleSessionCreate = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    const body = parsedBody.body;
    const mode = body.mode;
    if (mode !== 'register' && mode !== 'login') {
      sendError(res, 400, 'invalid_request', 'mode 必须为 register 或 login');
      return;
    }
    if (!isValidPassword(body.password)) {
      sendError(res, 400, 'invalid_request', '密码长度需为 8–128 个字符');
      return;
    }
    if (!isValidShopEmail(body.email)) {
      sendError(res, 400, 'invalid_request', '邮箱格式不正确');
      return;
    }
    const password = body.password;
    const email = normalizeEmail(body.email);
    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();

    const findCustomerByEmail = (): ShopCustomerRow | undefined =>
      shopDb
        .prepare('SELECT id, email, created_at, password_hash FROM shop_customers WHERE email = ?')
        .get(email) as ShopCustomerRow | undefined;

    const createSession = (customer: { id: string; email: string; created_at: string }): void => {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashSessionToken(token);
      const expiresAt = new Date(nowMs + SESSION_TTL_MS).toISOString();
      shopDb.prepare('DELETE FROM shop_sessions WHERE expires_at <= ?').run(nowIso);
      shopDb
        .prepare(
          'INSERT INTO shop_sessions (token_hash, customer_id, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(tokenHash, customer.id, customer.email, nowIso, expiresAt);
      res.setHeader('Set-Cookie', sessionCookie(token));
    };

    if (mode === 'register') {
      if (findCustomerByEmail()) {
        sendError(res, 409, 'email_taken', '该邮箱已注册，请直接登录');
        return;
      }
      const id = `cus_${randomBytes(8).toString('hex')}`;
      const passwordHash = await hashPasswordAsync(password);
      try {
        shopDb
          .prepare(
            'INSERT INTO shop_customers (id, email, created_at, password_hash) VALUES (?, ?, ?, ?)',
          )
          .run(id, email, nowIso, passwordHash);
      } catch {
        // 并发注册同一邮箱：不覆盖已有记录，返回已注册
        if (findCustomerByEmail()) {
          sendError(res, 409, 'email_taken', '该邮箱已注册，请直接登录');
          return;
        }
        throw new Error('无法创建账号');
      }
      const customer = { id, email, created_at: nowIso };
      createSession(customer);
      sendJson(res, 200, {
        ok: true,
        mode: 'register',
        registered: true,
        customer: { email: customer.email, createdAt: customer.created_at },
      });
      return;
    }

    const customer = findCustomerByEmail();
    if (!customer) {
      // 不区分“邮箱不存在”与“密码错误”，避免账号枚举；同时做一次等价哈希抹平耗时差异
      await verifyPasswordAsync(password, await dummyPasswordHash());
      sendError(res, 401, 'invalid_credentials', '邮箱或密码不正确');
      return;
    }
    let passwordSet = false;
    if (customer.password_hash === null) {
      // 旧免密账号迁移：首次登录时以本次密码作为账号密码
      const passwordHash = await hashPasswordAsync(password);
      const result = shopDb
        .prepare(
          'UPDATE shop_customers SET password_hash = ? WHERE id = ? AND password_hash IS NULL',
        )
        .run(passwordHash, customer.id);
      if (Number(result.changes) > 0) {
        passwordSet = true;
      } else {
        // 并发已被设置：重新校验本次密码
        const fresh = shopDb
          .prepare('SELECT id, email, created_at, password_hash FROM shop_customers WHERE id = ?')
          .get(customer.id) as ShopCustomerRow | undefined;
        if (
          !fresh ||
          fresh.password_hash === null ||
          !(await verifyPasswordAsync(password, fresh.password_hash))
        ) {
          sendError(res, 401, 'invalid_credentials', '邮箱或密码不正确');
          return;
        }
      }
    } else if (!(await verifyPasswordAsync(password, customer.password_hash))) {
      sendError(res, 401, 'invalid_credentials', '邮箱或密码不正确');
      return;
    }
    createSession(customer);
    sendJson(res, 200, {
      ok: true,
      mode: 'login',
      registered: false,
      passwordSet,
      customer: { email: customer.email, createdAt: customer.created_at },
    });
  };

  const handleLogout = (req: IncomingMessage, res: ServerResponse): void => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies.get(SESSION_COOKIE_NAME);
    if (typeof token === 'string' && token.length > 0) {
      shopDb.prepare('DELETE FROM shop_sessions WHERE token_hash = ?').run(hashSessionToken(token));
    }
    res.setHeader('Set-Cookie', clearSessionCookie());
    sendJson(res, 200, { ok: true });
  };

  const handlePayOrder = (res: ServerResponse, session: SessionContext, orderNo: string): void => {
    const order = findOwnedOrder(orderNo, session.customer.id);
    if (!order) {
      sendError(res, 404, 'not_found', '订单不存在');
      return;
    }
    if (order.status === 'paid') {
      sendJson(res, 200, { order: toOrderDetail(order) });
      return;
    }
    const plaintextKey = generateLicenseKey();
    const keyHash = hashLicenseKey(plaintextKey);
    const timestamp = now();
    const license = licenseStore.issueLicense({
      email: order.email,
      keyHash,
      note: order.order_no,
      now: timestamp,
    });
    const cipher = encryptLicenseKey(encryptionKey, plaintextKey);
    const paidAt = new Date(timestamp).toISOString();
    const result = shopDb
      .prepare(
        "UPDATE shop_orders SET status = 'paid', paid_at = ?, license_id = ?, license_key_cipher = ? WHERE id = ? AND status = 'pending'",
      )
      .run(paidAt, license.id, cipher, order.id);
    const fresh = findOwnedOrder(orderNo, session.customer.id);
    if (!fresh) {
      sendError(res, 404, 'not_found', '订单不存在');
      return;
    }
    if (Number(result.changes) === 0 && fresh.status !== 'paid') {
      throw new Error('更新订单状态失败');
    }
    sendJson(res, 200, { order: toOrderDetail(fresh) });
  };

  const handleAdminRelease = async (
    req: IncomingMessage,
    res: ServerResponse,
    timestamp: number,
  ): Promise<void> => {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    if (!isNonEmptyString(parsedBody.body.email)) {
      sendError(res, 400, 'invalid_request', '缺少或无效的 email');
      return;
    }
    if (!isValidEmail(parsedBody.body.email)) {
      sendError(res, 400, 'invalid_request', 'email 格式不正确');
      return;
    }
    const email = normalizeEmail(parsedBody.body.email);
    if (licenseStore.listLicenses({ email }).length === 0) {
      sendError(res, 404, 'not_found', '该邮箱没有授权记录');
      return;
    }
    const deviceIds = licenseStore.releaseDevices({ email, all: true, now: timestamp });
    sendJson(res, 200, { email, released: deviceIds.length, deviceIds });
  };

  const handleAdminData = (res: ServerResponse, requestUrl: URL, timestamp: number): void => {
    const q = (requestUrl.searchParams.get('q') ?? '').trim();
    if (q.length > MAX_ADMIN_QUERY_LENGTH) {
      sendError(res, 400, 'invalid_request', `q 过长（最多 ${MAX_ADMIN_QUERY_LENGTH} 字符）`);
      return;
    }
    const orderStatus = (requestUrl.searchParams.get('orderStatus') ?? '').trim();
    if (orderStatus !== '' && orderStatus !== 'paid' && orderStatus !== 'pending') {
      sendError(res, 400, 'invalid_request', 'orderStatus 参数无效（仅支持 paid / pending）');
      return;
    }

    const customerRows = shopDb
      .prepare('SELECT id, email, created_at FROM shop_customers ORDER BY created_at DESC')
      .all() as unknown as ShopCustomerRow[];
    const orderRows = shopDb
      .prepare('SELECT * FROM shop_orders ORDER BY created_at DESC, id DESC')
      .all() as unknown as ShopOrderRow[];
    const licenses = licenseStore.listLicenses();
    const allDevices = licenseStore.listAllDevices();

    const licenseById = new Map<string, (typeof licenses)[number]>();
    for (const license of licenses) licenseById.set(license.id, license);
    const devicesByLicense = new Map<string, DeviceRecord[]>();
    for (const device of allDevices) {
      const list = devicesByLicense.get(device.licenseId);
      if (list) list.push(device);
      else devicesByLicense.set(device.licenseId, [device]);
    }
    const ordersByCustomer = new Map<string, ShopOrderRow[]>();
    for (const order of orderRows) {
      const list = ordersByCustomer.get(order.customer_id);
      if (list) list.push(order);
      else ordersByCustomer.set(order.customer_id, [order]);
    }

    let paidOrders = 0;
    let pendingOrders = 0;
    let revenueCents = 0;
    for (const order of orderRows) {
      if (order.status === 'paid') {
        paidOrders += 1;
        revenueCents += order.amount_cents;
      } else if (order.status === 'pending') {
        pendingOrders += 1;
      }
    }
    let activeDevicesTotal = 0;
    for (const device of allDevices) {
      const license = licenseById.get(device.licenseId);
      if (license && license.status === 'active' && device.releasedAt === null) {
        activeDevicesTotal += 1;
      }
    }

    const toAdminOrder = (row: ShopOrderRow): AdminOrderEntry => {
      const status: 'pending' | 'paid' = row.status === 'paid' ? 'paid' : 'pending';
      const license = row.license_id !== null ? licenseById.get(row.license_id) : undefined;
      const licenseStatus = license ? license.status : null;
      const devices: AdminDeviceEntry[] = (
        row.license_id !== null ? (devicesByLicense.get(row.license_id) ?? []) : []
      ).map((device) => ({
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        activatedAt: device.activatedAt,
        lastSeenAt: device.lastSeenAt,
        releasedAt: device.releasedAt,
      }));
      const activeDevices =
        license && license.status === 'active'
          ? devices.filter((device) => device.releasedAt === null).length
          : 0;
      let licenseKey: string | null = null;
      if (status === 'paid' && row.license_key_cipher !== null) {
        licenseKey = decryptLicenseKey(encryptionKey, row.license_key_cipher);
      }
      return {
        orderNo: row.order_no,
        product: row.product,
        amountCents: row.amount_cents,
        currency: CURRENCY,
        status,
        createdAt: row.created_at,
        paidAt: row.paid_at,
        licenseId: row.license_id,
        licenseKey,
        licenseStatus,
        activeDevices,
        totalDevices: devices.length,
        devices,
      };
    };

    const needle = q.toLowerCase();
    const customers: Array<{
      email: string;
      createdAt: string;
      orders: AdminOrderEntry[];
    }> = [];
    for (const customer of customerRows) {
      const customerOrders = ordersByCustomer.get(customer.id) ?? [];
      const emailMatched = needle === '' || customer.email.toLowerCase().includes(needle);
      let matchedOrders = emailMatched
        ? customerOrders
        : customerOrders.filter((order) => order.order_no.toLowerCase().includes(needle));
      if (orderStatus !== '') {
        const wanted = orderStatus;
        matchedOrders = matchedOrders.filter(
          (order) => (order.status === 'paid' ? 'paid' : 'pending') === wanted,
        );
      }
      if (orderStatus !== '' && matchedOrders.length === 0) continue;
      if (!emailMatched && matchedOrders.length === 0) continue;
      customers.push({
        email: customer.email,
        createdAt: customer.created_at,
        orders: matchedOrders.map(toAdminOrder),
      });
    }

    sendJson(res, 200, {
      stats: {
        customers: customerRows.length,
        orders: orderRows.length,
        paidOrders,
        pendingOrders,
        revenueCents,
        activeDevices: activeDevicesTotal,
        totalDevices: allDevices.length,
      },
      priceCents,
      generatedAt: new Date(timestamp).toISOString(),
      customers,
    });
  };

  const handleDevicesList = (res: ServerResponse, session: SessionContext): void => {
    const email = session.customer.email;
    const licenses = licenseStore.listLicenses({ email });
    const findOrderNo = shopDb.prepare(
      'SELECT order_no FROM shop_orders WHERE email = ? AND license_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    );
    const result = licenses.map((license) => {
      const devices = licenseStore.listDevices(license.id).map((device) => ({
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        activatedAt: device.activatedAt,
        lastSeenAt: device.lastSeenAt,
        releasedAt: device.releasedAt,
      }));
      const activeDevices =
        license.status === 'active'
          ? devices.filter((device) => device.releasedAt === null).length
          : 0;
      const orderRow = findOrderNo.get(email, license.id) as { order_no: string } | undefined;
      return {
        licenseId: license.id,
        email: license.email,
        licenseStatus: license.status,
        orderNo: orderRow ? orderRow.order_no : null,
        activeDevices,
        totalDevices: devices.length,
        devices,
      };
    });
    sendJson(res, 200, { maxDevices: MAX_DEVICES, licenses: result });
  };

  const handleDevicesUnbind = async (
    req: IncomingMessage,
    res: ServerResponse,
    session: SessionContext,
  ): Promise<void> => {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    if (!isNonEmptyString(parsedBody.body.licenseId)) {
      sendError(res, 400, 'invalid_request', '缺少或无效的 licenseId');
      return;
    }
    if (!isNonEmptyString(parsedBody.body.deviceId)) {
      sendError(res, 400, 'invalid_request', '缺少或无效的 deviceId');
      return;
    }
    const licenseId = parsedBody.body.licenseId.trim();
    const deviceId = parsedBody.body.deviceId.trim();
    if (licenseId.length > MAX_DEVICE_FIELD_LENGTH) {
      sendError(
        res,
        400,
        'invalid_request',
        `licenseId 过长（最多 ${MAX_DEVICE_FIELD_LENGTH} 字符）`,
      );
      return;
    }
    if (deviceId.length > MAX_DEVICE_FIELD_LENGTH) {
      sendError(
        res,
        400,
        'invalid_request',
        `deviceId 过长（最多 ${MAX_DEVICE_FIELD_LENGTH} 字符）`,
      );
      return;
    }
    const license = licenseStore.findLicenseById(licenseId);
    if (!license || license.email !== session.customer.email) {
      sendError(res, 404, 'not_found', '设备不存在或不属于当前账号');
      return;
    }
    const released = licenseStore.releaseDevice(licenseId, deviceId, now());
    sendJson(res, 200, { released, licenseId, deviceId });
  };

  const handleAdminApi = async (
    req: IncomingMessage,
    res: ServerResponse,
    requestUrl: URL,
    method: string,
  ): Promise<void> => {
    const timestamp = now();
    // 限速先于鉴权判定：即使后台未启用或令牌错误也消耗配额，防止暴力猜测
    if (!adminLimiter.allow(clientIp(req, trustProxy), timestamp)) {
      sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后重试');
      return;
    }
    if (adminToken.length === 0) {
      sendError(res, 503, 'admin_disabled', '管理后台未启用，请在服务端设置 SHOP_ADMIN_TOKEN');
      return;
    }
    const provided = extractBearerToken(req);
    if (provided === null || !safeTokenEqual(provided, adminToken)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      sendError(res, 401, 'unauthorized', '缺少或无效的管理员令牌');
      return;
    }
    if (requestUrl.pathname === '/shop/api/admin/release') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      await handleAdminRelease(req, res, timestamp);
      return;
    }
    if (requestUrl.pathname === '/shop/api/admin/data') {
      if (method !== 'GET') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      handleAdminData(res, requestUrl, timestamp);
      return;
    }
    sendError(res, 404, 'not_found', '接口不存在');
  };

  const handleApi = async (
    req: IncomingMessage,
    res: ServerResponse,
    requestUrl: URL,
    method: string,
  ): Promise<void> => {
    const pathname = requestUrl.pathname;
    if (pathname === '/shop/api/admin' || pathname.startsWith('/shop/api/admin/')) {
      await handleAdminApi(req, res, requestUrl, method);
      return;
    }
    const rateNow = now();
    const ip = clientIp(req, trustProxy);
    if (!apiLimiter.allow(ip, rateNow)) {
      sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后重试');
      return;
    }
    if (pathname === '/shop/api/session' && !sessionLimiter.allow(ip, rateNow)) {
      sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后重试');
      return;
    }
    if (pathname === '/shop/api/config') {
      if (method !== 'GET') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      sendJson(res, 200, {
        productName: PRODUCT_NAME,
        priceCents,
        currency: CURRENCY,
        mockPayment: true,
        testEnvironment: false,
      });
      return;
    }

    if (pathname === '/shop/api/session') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      await handleSessionCreate(req, res);
      return;
    }

    if (pathname === '/shop/api/logout') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      handleLogout(req, res);
      return;
    }

    if (pathname === '/shop/api/me') {
      if (method !== 'GET') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      const session = requireSession(req, res);
      if (!session) return;
      sendJson(res, 200, {
        customer: { email: session.customer.email, createdAt: session.customer.createdAt },
      });
      return;
    }

    if (pathname === '/shop/api/devices') {
      if (method !== 'GET') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      const session = requireSession(req, res);
      if (!session) return;
      handleDevicesList(res, session);
      return;
    }

    if (pathname === '/shop/api/devices/unbind') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      const session = requireSession(req, res);
      if (!session) return;
      await handleDevicesUnbind(req, res, session);
      return;
    }

    if (pathname === '/shop/api/orders') {
      if (method !== 'GET' && method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      const session = requireSession(req, res);
      if (!session) return;
      if (method === 'GET') {
        const rows = shopDb
          .prepare(
            'SELECT * FROM shop_orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC',
          )
          .all(session.customer.id) as unknown as ShopOrderRow[];
        sendJson(res, 200, { orders: rows.map(toOrderDetail) });
        return;
      }
      const timestamp = now();
      const createdAt = new Date(timestamp).toISOString();
      let insertedId = '';
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const id = `ord_${randomBytes(8).toString('hex')}`;
        const candidate = generateOrderNo(timestamp);
        try {
          shopDb
            .prepare(
              `INSERT INTO shop_orders
                (id, order_no, customer_id, email, product, amount_cents, status, created_at, paid_at, license_id, license_key_cipher)
               VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL, NULL)`,
            )
            .run(
              id,
              candidate,
              session.customer.id,
              session.customer.email,
              PRODUCT_NAME,
              priceCents,
              createdAt,
            );
          insertedId = id;
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes('UNIQUE constraint failed: shop_orders.order_no')) continue;
          throw error;
        }
      }
      if (insertedId === '') throw new Error('无法生成唯一订单号');
      const row = shopDb.prepare('SELECT * FROM shop_orders WHERE id = ?').get(insertedId) as
        | ShopOrderRow
        | undefined;
      if (!row) throw new Error('创建订单后未能读取记录');
      sendJson(res, 200, { order: toOrderDetail(row) });
      return;
    }

    const payMatch = /^\/shop\/api\/orders\/([^/]+)\/pay$/.exec(pathname);
    if (payMatch) {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      const session = requireSession(req, res);
      if (!session) return;
      let orderNo: string;
      try {
        orderNo = decodeURIComponent(payMatch[1]!);
      } catch {
        sendError(res, 400, 'invalid_request', '订单号无效');
        return;
      }
      handlePayOrder(res, session, orderNo);
      return;
    }

    sendError(res, 404, 'not_found', '接口不存在');
  };

  const handleStatic = (res: ServerResponse, method: string, pathname: string): void => {
    if (pathname === '/shop') {
      if (method !== 'GET') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      res.writeHead(301, { Location: '/shop/' });
      res.end();
      return;
    }
    if (method !== 'GET') {
      sendError(res, 405, 'method_not_allowed', '请求方法不支持');
      return;
    }
    const entry = SHOP_STATIC_FILES[pathname];
    if (!entry) {
      sendError(res, 404, 'not_found', '页面不存在');
      return;
    }
    let content: Buffer;
    try {
      content = readFileSync(join(SHOP_PUBLIC_DIR, entry.file));
    } catch {
      sendError(res, 500, 'internal_error', '读取页面失败');
      return;
    }
    res.writeHead(200, {
      'Content-Type': entry.contentType,
      'Content-Length': content.length.toString(),
    });
    res.end(content);
  };

  const handleAdminStatic = (res: ServerResponse, method: string, pathname: string): void => {
    if (pathname === '/shop/admin') {
      if (method !== 'GET') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      res.writeHead(301, { Location: '/shop/admin/' });
      res.end();
      return;
    }
    if (method !== 'GET') {
      sendError(res, 405, 'method_not_allowed', '请求方法不支持');
      return;
    }
    const entry = SHOP_ADMIN_STATIC_FILES[pathname];
    if (!entry) {
      sendError(res, 404, 'not_found', '页面不存在');
      return;
    }
    let content: Buffer;
    try {
      content = readFileSync(join(SHOP_ADMIN_DIR, entry.file));
    } catch {
      sendError(res, 500, 'internal_error', '读取管理页面失败');
      return;
    }
    res.writeHead(200, {
      'Content-Type': entry.contentType,
      'Content-Length': content.length.toString(),
    });
    res.end(content);
  };

  const server = createHttpServer((req, res) => {
    const method = req.method ?? 'GET';
    applySecurityHeaders(res);
    let requestUrl: URL;
    try {
      requestUrl = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendError(res, 400, 'invalid_request', '请求路径无效');
      return;
    }
    const pathname = requestUrl.pathname;

    const run = async (): Promise<void> => {
      if (pathname === '/shop/api' || pathname.startsWith('/shop/api/')) {
        if (
          method !== 'GET' &&
          method !== 'HEAD' &&
          method !== 'OPTIONS' &&
          !requestOriginAllowed(req)
        ) {
          sendError(res, 403, 'forbidden_origin', '跨站请求被拒绝');
          return;
        }
        await handleApi(req, res, requestUrl, method);
        return;
      }
      if (pathname === '/shop/admin' || pathname.startsWith('/shop/admin/')) {
        handleAdminStatic(res, method, pathname);
        return;
      }
      if (pathname === '/shop' || pathname.startsWith('/shop/')) {
        handleStatic(res, method, pathname);
        return;
      }
      sendError(res, 404, 'not_found', '接口不存在');
    };

    run().catch((error: unknown) => {
      console.error(
        '[shop] request error:',
        error instanceof Error ? error.message : String(error),
      );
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
    shopDb.close();
    licenseStore.close();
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
    shopDb.close();
    licenseStore.close();
  };

  return { server, host, port: actualPort, url, close };
}

/** 从环境变量解析商店配置。 */
export function resolveShopConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): ShopEnvConfig {
  const host = env.SHOP_HOST ?? DEFAULT_HOST;
  const portRaw = env.SHOP_PORT ?? String(DEFAULT_PORT);
  const portText = portRaw.trim() === '' ? String(DEFAULT_PORT) : portRaw;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`SHOP_PORT 无效: ${portRaw}`);
  }
  const priceRaw = env.SHOP_PRICE_CENTS ?? String(DEFAULT_PRICE_CENTS);
  const priceText = priceRaw.trim() === '' ? String(DEFAULT_PRICE_CENTS) : priceRaw;
  const priceCents = Number(priceText);
  if (!Number.isInteger(priceCents) || priceCents < 0) {
    throw new Error(`SHOP_PRICE_CENTS 无效: ${priceRaw}（应为非负整数）`);
  }
  const secret = (env.SHOP_SECRET ?? '').trim();
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SHOP_SECRET 未设置或过短（至少 ${MIN_SECRET_LENGTH} 个字符）`);
  }
  const licenseApiUrl = parseOptionalUrl(env.SHOP_LICENSE_API_URL ?? DEFAULT_LICENSE_API_URL);
  const adminToken = (env.SHOP_ADMIN_TOKEN ?? '').trim();
  return {
    host,
    port,
    shopDbPath: resolve(cwd, env.SHOP_DB_PATH ?? 'license-data/shop.db'),
    licenseDbPath: resolve(cwd, env.SHOP_LICENSE_DB_PATH ?? 'license-data/licenses.db'),
    licenseApiUrl,
    secret,
    adminToken,
    priceCents,
    secureCookies: env.SHOP_SECURE_COOKIES === '1',
    trustProxy: env.SHOP_TRUST_PROXY === '1',
    sessionRateLimitMax: parseNonNegativeIntegerEnv(
      env.SHOP_SESSION_RATE_LIMIT_MAX,
      DEFAULT_SESSION_RATE_LIMIT_MAX,
      'SHOP_SESSION_RATE_LIMIT_MAX',
    ),
    sessionRateLimitWindowMs: parsePositiveIntegerEnv(
      env.SHOP_SESSION_RATE_LIMIT_WINDOW_MS,
      DEFAULT_RATE_LIMIT_WINDOW_MS,
      'SHOP_SESSION_RATE_LIMIT_WINDOW_MS',
    ),
    apiRateLimitMax: parseNonNegativeIntegerEnv(
      env.SHOP_API_RATE_LIMIT_MAX,
      DEFAULT_API_RATE_LIMIT_MAX,
      'SHOP_API_RATE_LIMIT_MAX',
    ),
    apiRateLimitWindowMs: parsePositiveIntegerEnv(
      env.SHOP_API_RATE_LIMIT_WINDOW_MS,
      DEFAULT_RATE_LIMIT_WINDOW_MS,
      'SHOP_API_RATE_LIMIT_WINDOW_MS',
    ),
  };
}

async function main(): Promise<void> {
  let config: ShopEnvConfig;
  try {
    config = resolveShopConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[shop] 启动失败: ${message}`);
    process.exit(1);
  }
  let handle: ShopServerHandle;
  try {
    handle = await createShopServer({
      host: config.host,
      port: config.port,
      shopDbPath: config.shopDbPath,
      licenseDbPath: config.licenseDbPath,
      licenseApiUrl: config.licenseApiUrl,
      secret: config.secret,
      adminToken: config.adminToken,
      priceCents: config.priceCents,
      secureCookies: config.secureCookies,
      trustProxy: config.trustProxy,
      sessionRateLimitMax: config.sessionRateLimitMax,
      sessionRateLimitWindowMs: config.sessionRateLimitWindowMs,
      apiRateLimitMax: config.apiRateLimitMax,
      apiRateLimitWindowMs: config.apiRateLimitWindowMs,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[shop] 启动失败: ${message}`);
    process.exit(1);
  }
  console.log(`[shop] listening on ${handle.url}/shop/`);
  console.log(`[shop] shop database: ${config.shopDbPath}`);
  console.log(`[shop] license database: ${config.licenseDbPath}`);
  if (config.adminToken.length > 0) {
    console.log(`[shop] admin console enabled: ${handle.url}/shop/admin`);
    if (config.adminToken.length < MIN_SECRET_LENGTH) {
      console.warn(
        '[shop] warning: SHOP_ADMIN_TOKEN 过短（少于 16 字符），建议使用至少 32 字符的随机令牌',
      );
    }
  } else {
    console.log('[shop] admin console disabled (set SHOP_ADMIN_TOKEN to enable /shop/admin)');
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

if (isDirectRun(import.meta.url)) {
  void main();
}
