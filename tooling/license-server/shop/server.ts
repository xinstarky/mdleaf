import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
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
import { createSmtpMailer, type SendMail, type SmtpConfig } from './mail.ts';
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
const DEFAULT_EMAIL_CODE_TTL_MS: number = 10 * 60_000;
const DEFAULT_EMAIL_CODE_COOLDOWN_MS: number = 60_000;
const DEFAULT_EMAIL_CODE_HOURLY_MAX: number = 5;
const MAX_EMAIL_CODE_ATTEMPTS: number = 5;
const DEFAULT_PAYMENT_WEBHOOK_TOLERANCE_MS: number = 5 * 60_000;
const DEFAULT_AUDIT_RETENTION_DAYS: number = 90;
const MIN_PAYMENT_WEBHOOK_SECRET_LENGTH: number = 16;
const EMAIL_CODE_PATTERN: RegExp = /^\d{6}$/u;
const AUTH_PATHS: ReadonlySet<string> = new Set([
  '/shop/api/session',
  '/shop/api/email/send-code',
  '/shop/api/password/reset',
]);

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
CREATE TABLE IF NOT EXISTS shop_email_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TEXT
);
CREATE TABLE IF NOT EXISTS shop_payment_events (
  event_id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL,
  transaction_id TEXT,
  amount_cents INTEGER NOT NULL,
  processed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shop_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  action TEXT NOT NULL,
  email TEXT,
  ip TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_shop_orders_customer ON shop_orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_shop_sessions_expires ON shop_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_shop_email_codes_lookup ON shop_email_codes(email, purpose, id);
CREATE INDEX IF NOT EXISTS idx_shop_audit_created ON shop_audit_logs(created_at);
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
  /** 发送验证码/通知邮件的函数；未提供时发送验证码接口返回 503 email_not_configured。 */
  sendMail?: SendMail;
  /** 注册是否必须邮箱验证码，默认 true。 */
  emailVerificationRequired?: boolean;
  /** 验证码有效期（毫秒，默认 600000）。 */
  emailCodeTtlMs?: number;
  /** 同一邮箱同一用途重发验证码冷却（毫秒，默认 60000；0 表示不限制）。 */
  emailCodeCooldownMs?: number;
  /** 同一邮箱每小时最多发送验证码次数（默认 5；0 表示不限制）。 */
  emailCodeHourlyMax?: number;
  /** 支付模式：mock（模拟支付）或 webhook（真实支付回调，另需 paymentWebhookSecret）。 */
  paymentMode?: 'mock' | 'webhook';
  /** 支付回调 HMAC 密钥（至少 16 字符）；未配置时支付回调接口禁用。 */
  paymentWebhookSecret?: string;
  /** 支付回调时间戳容忍窗口（毫秒，默认 300000）。 */
  paymentWebhookToleranceMs?: number;
  /** 审计日志保留天数（默认 90；0 表示不自动清理）。 */
  auditRetentionDays?: number;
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
  emailVerificationRequired: boolean;
  emailCodeTtlMs: number;
  emailCodeCooldownMs: number;
  emailCodeHourlyMax: number;
  smtp: SmtpConfig | null;
  paymentMode: 'mock' | 'webhook';
  paymentWebhookSecret: string;
  paymentWebhookToleranceMs: number;
  auditRetentionDays: number;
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

type RawBodyResult = { ok: true; text: string } | { ok: false; code: string; message: string };

async function readRawBody(req: IncomingMessage): Promise<RawBodyResult> {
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
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim().length === 0) {
    return { ok: false, code: 'invalid_request', message: '请求体不能为空' };
  }
  return { ok: true, text };
}

async function readJsonBody(req: IncomingMessage): Promise<JsonBodyResult> {
  const raw = await readRawBody(req);
  if (!raw.ok) return raw;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.text);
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
  const sendMail = options.sendMail;
  const emailVerificationRequired = options.emailVerificationRequired !== false;
  const emailCodeTtlMs = options.emailCodeTtlMs ?? DEFAULT_EMAIL_CODE_TTL_MS;
  const emailCodeCooldownMs = options.emailCodeCooldownMs ?? DEFAULT_EMAIL_CODE_COOLDOWN_MS;
  const emailCodeHourlyMax = options.emailCodeHourlyMax ?? DEFAULT_EMAIL_CODE_HOURLY_MAX;
  const paymentMode = options.paymentMode ?? 'mock';
  if (paymentMode !== 'mock' && paymentMode !== 'webhook') {
    throw new Error(`paymentMode 无效：${String(paymentMode)}（仅支持 mock / webhook）`);
  }
  const paymentWebhookSecret = (options.paymentWebhookSecret ?? '').trim();
  if (
    paymentMode === 'webhook' &&
    paymentWebhookSecret.length < MIN_PAYMENT_WEBHOOK_SECRET_LENGTH
  ) {
    throw new Error(
      `SHOP_PAYMENT_WEBHOOK_SECRET 无效：webhook 模式至少需要 ${MIN_PAYMENT_WEBHOOK_SECRET_LENGTH} 个字符`,
    );
  }
  const paymentWebhookToleranceMs =
    options.paymentWebhookToleranceMs ?? DEFAULT_PAYMENT_WEBHOOK_TOLERANCE_MS;
  const auditRetentionDays = options.auditRetentionDays ?? DEFAULT_AUDIT_RETENTION_DAYS;
  if (!Number.isInteger(emailCodeTtlMs) || emailCodeTtlMs <= 0) {
    throw new Error('emailCodeTtlMs 无效（应为正整数）');
  }
  if (!Number.isInteger(emailCodeCooldownMs) || emailCodeCooldownMs < 0) {
    throw new Error('emailCodeCooldownMs 无效（应为非负整数）');
  }
  if (!Number.isInteger(emailCodeHourlyMax) || emailCodeHourlyMax < 0) {
    throw new Error('emailCodeHourlyMax 无效（应为非负整数）');
  }
  if (!Number.isInteger(paymentWebhookToleranceMs) || paymentWebhookToleranceMs <= 0) {
    throw new Error('paymentWebhookToleranceMs 无效（应为正整数）');
  }
  if (!Number.isInteger(auditRetentionDays) || auditRetentionDays < 0) {
    throw new Error('auditRetentionDays 无效（应为非负整数）');
  }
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

  const findCustomerByEmail = (email: string): ShopCustomerRow | undefined =>
    shopDb
      .prepare('SELECT id, email, created_at, password_hash FROM shop_customers WHERE email = ?')
      .get(email) as ShopCustomerRow | undefined;

  const findOrderByOrderNo = (orderNo: string): ShopOrderRow | undefined =>
    shopDb.prepare('SELECT * FROM shop_orders WHERE order_no = ?').get(orderNo) as
      | ShopOrderRow
      | undefined;

  /** 写入审计日志（不记录密码、验证码、授权码明文与令牌）；按保留天数机会式清理旧记录。 */
  const audit = (
    action: string,
    email: string | null,
    ip: string | null,
    detail: string | null = null,
  ): void => {
    try {
      const timestamp = now();
      const createdAt = new Date(timestamp).toISOString();
      shopDb
        .prepare(
          'INSERT INTO shop_audit_logs (created_at, action, email, ip, detail) VALUES (?, ?, ?, ?, ?)',
        )
        .run(createdAt, action, email, ip, detail === null ? null : detail.slice(0, 500));
      if (auditRetentionDays > 0) {
        const cutoff = new Date(timestamp - auditRetentionDays * 86_400_000).toISOString();
        shopDb.prepare('DELETE FROM shop_audit_logs WHERE created_at < ?').run(cutoff);
      }
    } catch (error) {
      console.error(
        '[shop] 写入审计日志失败:',
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  const hashEmailCode = (email: string, purpose: 'register' | 'reset', code: string): Buffer =>
    createHash('sha256')
      .update(`mdleaf-shop-code-v1:${secret}:${purpose}:${email}:${code}`, 'utf8')
      .digest();

  const issueEmailCode = (
    email: string,
    purpose: 'register' | 'reset',
  ): { ok: true; code: string } | { ok: false } => {
    const timestamp = now();
    const createdAt = new Date(timestamp).toISOString();
    const latest = shopDb
      .prepare(
        'SELECT created_at FROM shop_email_codes WHERE email = ? AND purpose = ? ORDER BY id DESC LIMIT 1',
      )
      .get(email, purpose) as { created_at: string } | undefined;
    if (latest !== undefined && emailCodeCooldownMs > 0) {
      const lastMs = Date.parse(latest.created_at);
      if (Number.isFinite(lastMs) && timestamp - lastMs < emailCodeCooldownMs) {
        return { ok: false };
      }
    }
    if (emailCodeHourlyMax > 0) {
      const windowStart = new Date(timestamp - 3_600_000).toISOString();
      const row = shopDb
        .prepare(
          'SELECT COUNT(*) AS count FROM shop_email_codes WHERE email = ? AND purpose = ? AND created_at > ?',
        )
        .get(email, purpose, windowStart) as { count: number } | undefined;
      if (Number(row?.count ?? 0) >= emailCodeHourlyMax) return { ok: false };
    }
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    // 旧验证码立即作废，但保留记录用于重发冷却与每小时上限统计
    shopDb
      .prepare(
        'UPDATE shop_email_codes SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL',
      )
      .run(createdAt, email, purpose);
    shopDb
      .prepare(
        'INSERT INTO shop_email_codes (email, purpose, code_hash, created_at, expires_at, attempts, consumed_at) VALUES (?, ?, ?, ?, ?, 0, NULL)',
      )
      .run(
        email,
        purpose,
        hashEmailCode(email, purpose, code).toString('hex'),
        createdAt,
        new Date(timestamp + emailCodeTtlMs).toISOString(),
      );
    return { ok: true, code };
  };

  const verifyEmailCode = (
    email: string,
    purpose: 'register' | 'reset',
    rawCode: unknown,
  ): boolean => {
    if (typeof rawCode !== 'string') return false;
    const code = rawCode.trim();
    if (!EMAIL_CODE_PATTERN.test(code)) return false;
    const timestamp = now();
    const nowIso = new Date(timestamp).toISOString();
    const row = shopDb
      .prepare(
        'SELECT id, code_hash, expires_at, attempts FROM shop_email_codes WHERE email = ? AND purpose = ? AND consumed_at IS NULL ORDER BY id DESC LIMIT 1',
      )
      .get(email, purpose) as
      | { id: number; code_hash: string; expires_at: string; attempts: number }
      | undefined;
    if (row === undefined) return false;
    if (row.expires_at <= nowIso) return false;
    if (row.attempts >= MAX_EMAIL_CODE_ATTEMPTS) {
      shopDb
        .prepare('UPDATE shop_email_codes SET consumed_at = ? WHERE id = ?')
        .run(nowIso, row.id);
      return false;
    }
    const expected = Buffer.from(row.code_hash, 'hex');
    const actual = hashEmailCode(email, purpose, code);
    const matched = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!matched) {
      shopDb
        .prepare('UPDATE shop_email_codes SET attempts = attempts + 1 WHERE id = ?')
        .run(row.id);
      return false;
    }
    const consumed = shopDb
      .prepare('UPDATE shop_email_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
      .run(nowIso, row.id);
    return Number(consumed.changes) > 0;
  };

  /** 将 pending 订单置为已支付并签发授权；返回最新订单行。 */
  const markOrderPaid = (
    order: ShopOrderRow,
    channel: 'mock' | 'webhook',
    ip: string | null,
    detail: string,
  ): ShopOrderRow => {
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
    if (Number(result.changes) === 0) {
      const fresh = shopDb.prepare('SELECT * FROM shop_orders WHERE id = ?').get(order.id) as
        | ShopOrderRow
        | undefined;
      if (fresh?.status !== 'paid') throw new Error('更新订单状态失败');
      return fresh;
    }
    audit(`order.${channel}_paid`, order.email, ip, `${order.order_no} ${detail}`);
    return {
      ...order,
      status: 'paid',
      paid_at: paidAt,
      license_id: license.id,
      license_key_cipher: cipher,
    };
  };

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

  const handleSessionCreate = async (
    req: IncomingMessage,
    res: ServerResponse,
    ip: string,
  ): Promise<void> => {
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
      if (findCustomerByEmail(email) !== undefined) {
        sendError(res, 409, 'email_taken', '该邮箱已注册，请直接登录');
        return;
      }
      if (emailVerificationRequired && !verifyEmailCode(email, 'register', body.code)) {
        audit('auth.register_code_invalid', email, ip, null);
        sendError(res, 400, 'invalid_code', '邮箱验证码无效或已过期');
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
        if (findCustomerByEmail(email) !== undefined) {
          sendError(res, 409, 'email_taken', '该邮箱已注册，请直接登录');
          return;
        }
        throw new Error('无法创建账号');
      }
      audit('auth.register', email, ip, null);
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

    const customer = findCustomerByEmail(email);
    if (customer === undefined) {
      // 不区分“邮箱不存在”与“密码错误”，避免账号枚举；同时做一次等价哈希抹平耗时差异
      await verifyPasswordAsync(password, await dummyPasswordHash());
      audit('auth.login_failed', email, ip, 'unknown_email');
      sendError(res, 401, 'invalid_credentials', '邮箱或密码不正确');
      return;
    }
    if (customer.password_hash === null) {
      // 历史免密账号不再允许任意首次登录者直接设置密码，必须通过邮箱验证码重置
      audit('auth.login_blocked_legacy', email, ip, null);
      sendError(
        res,
        403,
        'password_setup_required',
        '该账号尚未设置密码，请使用“找回密码”通过邮箱验证码设置密码',
      );
      return;
    }
    if (!(await verifyPasswordAsync(password, customer.password_hash))) {
      audit('auth.login_failed', email, ip, 'wrong_password');
      sendError(res, 401, 'invalid_credentials', '邮箱或密码不正确');
      return;
    }
    audit('auth.login_ok', email, ip, null);
    createSession(customer);
    sendJson(res, 200, {
      ok: true,
      mode: 'login',
      registered: false,
      passwordSet: false,
      customer: { email: customer.email, createdAt: customer.created_at },
    });
  };

  const handleSendCode = async (
    req: IncomingMessage,
    res: ServerResponse,
    ip: string,
  ): Promise<void> => {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    const purpose = parsedBody.body.purpose;
    if (purpose !== 'register' && purpose !== 'reset') {
      sendError(res, 400, 'invalid_request', 'purpose 必须为 register 或 reset');
      return;
    }
    if (!isValidShopEmail(parsedBody.body.email)) {
      sendError(res, 400, 'invalid_request', '邮箱格式不正确');
      return;
    }
    const email = normalizeEmail(parsedBody.body.email);
    if (sendMail === undefined) {
      // 统一先检查邮件通道，避免未配置 SMTP 时通过 503 与 200 的差异枚举邮箱是否已注册
      sendError(res, 503, 'email_not_configured', '邮箱服务未配置，暂时无法发送验证码');
      return;
    }
    const customer = findCustomerByEmail(email);
    if (purpose === 'register' && customer !== undefined) {
      sendError(res, 409, 'email_taken', '该邮箱已注册，请直接登录');
      return;
    }
    if (purpose === 'reset' && customer === undefined) {
      // 不向调用方暴露邮箱是否已注册；不存在的账号不发送验证码
      sendJson(res, 200, { ok: true, expiresInSeconds: Math.floor(emailCodeTtlMs / 1000) });
      return;
    }
    const issued = issueEmailCode(email, purpose);
    if (!issued.ok) {
      audit('email.code_rate_limited', email, ip, purpose);
      sendError(res, 429, 'code_rate_limited', '验证码发送过于频繁，请稍后重试');
      return;
    }
    const minutes = Math.max(1, Math.round(emailCodeTtlMs / 60_000));
    const purposeLabel = purpose === 'register' ? '注册账号' : '重置密码';
    try {
      await sendMail({
        to: email,
        subject: 'Mdleaf 商店邮箱验证码',
        text: [
          `你的 Mdleaf 商店验证码用于${purposeLabel}：${issued.code}`,
          `验证码 ${minutes} 分钟内有效，只能使用一次。`,
          '如果这不是你本人的操作，请忽略本邮件。',
        ].join('\n'),
      });
    } catch (error) {
      shopDb
        .prepare(
          'DELETE FROM shop_email_codes WHERE email = ? AND purpose = ? AND consumed_at IS NULL',
        )
        .run(email, purpose);
      console.error(
        '[shop] 发送验证码邮件失败:',
        error instanceof Error ? error.message : String(error),
      );
      audit('email.send_failed', email, ip, purpose);
      sendError(res, 502, 'mail_failed', '验证码邮件发送失败，请稍后重试');
      return;
    }
    audit('email.code_sent', email, ip, purpose);
    sendJson(res, 200, { ok: true, expiresInSeconds: Math.floor(emailCodeTtlMs / 1000) });
  };

  const handlePasswordReset = async (
    req: IncomingMessage,
    res: ServerResponse,
    ip: string,
  ): Promise<void> => {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendError(res, 400, parsedBody.code, parsedBody.message);
      return;
    }
    const body = parsedBody.body;
    if (!isValidPassword(body.password)) {
      sendError(res, 400, 'invalid_request', '密码长度需为 8–128 个字符');
      return;
    }
    if (!isValidShopEmail(body.email)) {
      sendError(res, 400, 'invalid_request', '邮箱格式不正确');
      return;
    }
    if (typeof body.code !== 'string' || body.code.trim() === '') {
      sendError(res, 400, 'invalid_request', '请输入邮箱验证码');
      return;
    }
    const email = normalizeEmail(body.email);
    const customer = findCustomerByEmail(email);
    if (customer === undefined || !verifyEmailCode(email, 'reset', body.code)) {
      audit('auth.password_reset_failed', email, ip, null);
      sendError(res, 400, 'invalid_code', '验证码无效或已过期');
      return;
    }
    const passwordHash = await hashPasswordAsync(body.password);
    shopDb
      .prepare('UPDATE shop_customers SET password_hash = ? WHERE id = ?')
      .run(passwordHash, customer.id);
    shopDb.prepare('DELETE FROM shop_sessions WHERE customer_id = ?').run(customer.id);
    audit(
      'auth.password_reset',
      email,
      ip,
      customer.password_hash === null ? 'legacy_setup' : 'reset',
    );
    sendJson(res, 200, { ok: true });
  };

  const handleLogout = (req: IncomingMessage, res: ServerResponse): void => {
    const session = lookupSession(req);
    if (session !== null) {
      audit('auth.logout', session.customer.email, clientIp(req, trustProxy), null);
    }
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies.get(SESSION_COOKIE_NAME);
    if (typeof token === 'string' && token.length > 0) {
      shopDb.prepare('DELETE FROM shop_sessions WHERE token_hash = ?').run(hashSessionToken(token));
    }
    res.setHeader('Set-Cookie', clearSessionCookie());
    sendJson(res, 200, { ok: true });
  };

  const handlePayOrder = (
    res: ServerResponse,
    session: SessionContext,
    orderNo: string,
    ip: string,
  ): void => {
    if (paymentMode !== 'mock') {
      sendError(res, 403, 'mock_payment_disabled', '当前未开启模拟支付，请通过支付渠道完成支付');
      return;
    }
    const order = findOwnedOrder(orderNo, session.customer.id);
    if (order === undefined) {
      sendError(res, 404, 'not_found', '订单不存在');
      return;
    }
    if (order.status === 'paid') {
      sendJson(res, 200, { order: toOrderDetail(order) });
      return;
    }
    const fresh = markOrderPaid(order, 'mock', ip, 'channel=mock');
    sendJson(res, 200, { order: toOrderDetail(fresh) });
  };

  const handlePaymentWebhook = async (
    req: IncomingMessage,
    res: ServerResponse,
    ip: string,
  ): Promise<void> => {
    if (paymentWebhookSecret.length < MIN_PAYMENT_WEBHOOK_SECRET_LENGTH) {
      sendError(res, 503, 'payment_not_configured', '支付回调未配置');
      return;
    }
    const raw = await readRawBody(req);
    if (!raw.ok) {
      sendError(res, 400, raw.code, raw.message);
      return;
    }
    const timestampHeader = req.headers['x-mdleaf-timestamp'];
    const signatureHeader = req.headers['x-mdleaf-signature'];
    if (typeof timestampHeader !== 'string' || typeof signatureHeader !== 'string') {
      audit('payment.webhook_invalid_signature', null, ip, 'missing_headers');
      sendError(res, 401, 'invalid_signature', '签名无效或已过期');
      return;
    }
    const timestampText = timestampHeader.trim();
    const timestampSeconds = Number(timestampText);
    const nowMs = now();
    if (
      !/^\d+$/u.test(timestampText) ||
      !Number.isSafeInteger(timestampSeconds) ||
      timestampSeconds <= 0 ||
      Math.abs(nowMs - timestampSeconds * 1000) > paymentWebhookToleranceMs
    ) {
      audit('payment.webhook_expired', null, ip, null);
      sendError(res, 401, 'invalid_signature', '签名无效或已过期');
      return;
    }
    const provided = signatureHeader
      .trim()
      .replace(/^sha256=/iu, '')
      .toLowerCase();
    if (!/^[0-9a-f]{64}$/u.test(provided)) {
      audit('payment.webhook_invalid_signature', null, ip, 'malformed_signature');
      sendError(res, 401, 'invalid_signature', '签名无效或已过期');
      return;
    }
    const expected = createHmac('sha256', paymentWebhookSecret)
      .update(`${timestampText}.${raw.text}`, 'utf8')
      .digest();
    const actual = Buffer.from(provided, 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      audit('payment.webhook_invalid_signature', null, ip, 'signature_mismatch');
      sendError(res, 401, 'invalid_signature', '签名无效或已过期');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.text);
    } catch {
      sendError(res, 400, 'invalid_request', '请求体不是合法的 JSON');
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      sendError(res, 400, 'invalid_request', '请求体必须是 JSON 对象');
      return;
    }
    const body = parsed as Record<string, unknown>;
    const eventId = isNonEmptyString(body.eventId) ? body.eventId.trim() : '';
    if (eventId === '' || eventId.length > 128) {
      sendError(res, 400, 'invalid_request', 'eventId 无效');
      return;
    }
    if (body.type !== 'payment.succeeded') {
      sendError(res, 400, 'unsupported_event', '不支持的事件类型');
      return;
    }
    const orderNo = isNonEmptyString(body.orderNo) ? body.orderNo.trim() : '';
    if (orderNo === '' || orderNo.length > 64) {
      sendError(res, 400, 'invalid_request', 'orderNo 无效');
      return;
    }
    const amountCents = body.amountCents;
    if (typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents < 0) {
      sendError(res, 400, 'invalid_request', 'amountCents 无效');
      return;
    }
    const currency = body.currency === undefined ? CURRENCY : body.currency;
    if (currency !== CURRENCY) {
      sendError(res, 400, 'invalid_request', '币种不支持');
      return;
    }
    let transactionId: string | null = null;
    if (body.transactionId !== undefined && body.transactionId !== null) {
      if (
        typeof body.transactionId !== 'string' ||
        body.transactionId.trim() === '' ||
        body.transactionId.trim().length > 128
      ) {
        sendError(res, 400, 'invalid_request', 'transactionId 无效');
        return;
      }
      transactionId = body.transactionId.trim();
    }
    const existingEvent = shopDb
      .prepare('SELECT event_id FROM shop_payment_events WHERE event_id = ?')
      .get(eventId);
    if (existingEvent !== undefined) {
      sendJson(res, 200, { ok: true, duplicate: true });
      return;
    }
    const order = findOrderByOrderNo(orderNo);
    if (order === undefined) {
      audit('payment.webhook_order_not_found', null, ip, `event=${eventId} order=${orderNo}`);
      sendError(res, 404, 'not_found', '订单不存在');
      return;
    }
    if (order.amount_cents !== amountCents) {
      audit(
        'payment.amount_mismatch',
        order.email,
        ip,
        `order=${orderNo} expected=${order.amount_cents} got=${amountCents}`,
      );
      sendError(res, 400, 'amount_mismatch', '支付金额与订单不一致');
      return;
    }
    const processedAt = new Date(nowMs).toISOString();
    if (order.status === 'paid') {
      shopDb
        .prepare(
          'INSERT OR IGNORE INTO shop_payment_events (event_id, order_no, transaction_id, amount_cents, processed_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(eventId, order.order_no, transactionId, amountCents, processedAt);
      audit('payment.webhook_already_paid', order.email, ip, `event=${eventId} order=${orderNo}`);
      sendJson(res, 200, { ok: true, orderNo: order.order_no, status: 'paid', alreadyPaid: true });
      return;
    }
    const fresh = markOrderPaid(
      order,
      'webhook',
      ip,
      `event=${eventId}${transactionId === null ? '' : ` tx=${transactionId}`}`,
    );
    shopDb
      .prepare(
        'INSERT OR IGNORE INTO shop_payment_events (event_id, order_no, transaction_id, amount_cents, processed_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(eventId, fresh.order_no, transactionId, amountCents, processedAt);
    sendJson(res, 200, { ok: true, orderNo: fresh.order_no, status: 'paid' });
  };

  const handleAdminRelease = async (
    req: IncomingMessage,
    res: ServerResponse,
    timestamp: number,
    ip: string,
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
      audit('admin.release_not_found', email, ip, null);
      sendError(res, 404, 'not_found', '该邮箱没有授权记录');
      return;
    }
    const deviceIds = licenseStore.releaseDevices({ email, all: true, now: timestamp });
    audit('admin.release_devices', email, ip, `released=${deviceIds.length}`);
    sendJson(res, 200, { email, released: deviceIds.length, deviceIds });
  };

  const handleAdminAudit = (res: ServerResponse, requestUrl: URL): void => {
    const limitRaw = (requestUrl.searchParams.get('limit') ?? '').trim();
    let limit = 100;
    if (limitRaw !== '') {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
        sendError(res, 400, 'invalid_request', 'limit 参数无效（应为 1–500 的整数）');
        return;
      }
      limit = parsed;
    }
    const q = (requestUrl.searchParams.get('q') ?? '').trim();
    if (q.length > MAX_ADMIN_QUERY_LENGTH) {
      sendError(res, 400, 'invalid_request', `q 过长（最多 ${MAX_ADMIN_QUERY_LENGTH} 字符）`);
      return;
    }
    interface AuditRow {
      id: number;
      created_at: string;
      action: string;
      email: string | null;
      ip: string | null;
      detail: string | null;
    }
    let rows: AuditRow[];
    if (q === '') {
      rows = shopDb
        .prepare(
          'SELECT id, created_at, action, email, ip, detail FROM shop_audit_logs ORDER BY id DESC LIMIT ?',
        )
        .all(limit) as unknown as AuditRow[];
    } else {
      const escaped = q.replace(/[\\%_]/gu, (char) => `\\${char}`);
      const pattern = `%${escaped}%`;
      rows = shopDb
        .prepare(
          "SELECT id, created_at, action, email, ip, detail FROM shop_audit_logs WHERE action LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT ?",
        )
        .all(pattern, pattern, pattern, limit) as unknown as AuditRow[];
    }
    sendJson(res, 200, {
      logs: rows.map((row) => ({
        id: Number(row.id),
        createdAt: String(row.created_at),
        action: String(row.action),
        email: row.email === null ? null : String(row.email),
        ip: row.ip === null ? null : String(row.ip),
        detail: row.detail === null ? null : String(row.detail),
      })),
    });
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
    const ip = clientIp(req, trustProxy);
    // 限速先于鉴权判定：即使后台未启用或令牌错误也消耗配额，防止暴力猜测
    if (!adminLimiter.allow(ip, timestamp)) {
      sendError(res, 429, 'rate_limited', '请求过于频繁，请稍后重试');
      return;
    }
    if (adminToken.length === 0) {
      sendError(res, 503, 'admin_disabled', '管理后台未启用，请在服务端设置 SHOP_ADMIN_TOKEN');
      return;
    }
    const provided = extractBearerToken(req);
    if (provided === null || !safeTokenEqual(provided, adminToken)) {
      audit('admin.auth_failed', null, ip, requestUrl.pathname);
      res.setHeader('WWW-Authenticate', 'Bearer');
      sendError(res, 401, 'unauthorized', '缺少或无效的管理员令牌');
      return;
    }
    if (requestUrl.pathname === '/shop/api/admin/release') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      await handleAdminRelease(req, res, timestamp, ip);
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
    if (requestUrl.pathname === '/shop/api/admin/audit') {
      if (method !== 'GET') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      handleAdminAudit(res, requestUrl);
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
    if (AUTH_PATHS.has(pathname) && !sessionLimiter.allow(ip, rateNow)) {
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
        mockPayment: paymentMode === 'mock',
        paymentMode,
        emailVerificationRequired,
        testEnvironment: false,
      });
      return;
    }

    if (pathname === '/shop/api/session') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      await handleSessionCreate(req, res, ip);
      return;
    }

    if (pathname === '/shop/api/email/send-code') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      await handleSendCode(req, res, ip);
      return;
    }

    if (pathname === '/shop/api/password/reset') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      await handlePasswordReset(req, res, ip);
      return;
    }

    if (pathname === '/shop/api/payments/webhook') {
      if (method !== 'POST') {
        sendError(res, 405, 'method_not_allowed', '请求方法不支持');
        return;
      }
      await handlePaymentWebhook(req, res, ip);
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
      audit('order.created', session.customer.email, ip, row.order_no);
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
      handlePayOrder(res, session, orderNo, ip);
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

/** 解析 SMTP 配置；未设置 SHOP_SMTP_HOST 时返回 null（验证码发送接口将返回 503）。 */
function parseSmtpConfig(env: NodeJS.ProcessEnv): SmtpConfig | null {
  const host = (env.SHOP_SMTP_HOST ?? '').trim();
  if (host === '') {
    const related = [
      'SHOP_SMTP_PORT',
      'SHOP_SMTP_USER',
      'SHOP_SMTP_PASS',
      'SHOP_SMTP_FROM',
      'SHOP_SMTP_FROM_NAME',
    ];
    if (related.some((key) => (env[key] ?? '').trim() !== '')) {
      throw new Error('SHOP_SMTP_HOST 未设置，但提供了其他 SMTP 配置');
    }
    return null;
  }
  const secure = env.SHOP_SMTP_SECURE === '1';
  const portRaw = env.SHOP_SMTP_PORT ?? (secure ? '465' : '587');
  const portText = portRaw.trim() === '' ? (secure ? '465' : '587') : portRaw;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`SHOP_SMTP_PORT 无效: ${portRaw}`);
  }
  const user = (env.SHOP_SMTP_USER ?? '').trim();
  const pass = env.SHOP_SMTP_PASS ?? '';
  if ((user === '') !== (pass === '')) {
    throw new Error('SHOP_SMTP_USER 与 SHOP_SMTP_PASS 必须同时设置或同时留空');
  }
  const from = (env.SHOP_SMTP_FROM ?? user).trim();
  if (from === '') {
    throw new Error('SHOP_SMTP_FROM 未设置（可复用 SHOP_SMTP_USER）');
  }
  const fromName = (env.SHOP_SMTP_FROM_NAME ?? 'Mdleaf 商店').trim() || 'Mdleaf 商店';
  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
    fromName,
    allowInsecure: env.SHOP_SMTP_ALLOW_INSECURE === '1',
  };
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
  const smtp = parseSmtpConfig(env);
  const paymentModeRaw = (env.SHOP_PAYMENT_MODE ?? 'mock').trim().toLowerCase();
  if (paymentModeRaw !== 'mock' && paymentModeRaw !== 'webhook') {
    throw new Error(`SHOP_PAYMENT_MODE 无效: ${env.SHOP_PAYMENT_MODE}（仅支持 mock / webhook）`);
  }
  const paymentMode = paymentModeRaw;
  const paymentWebhookSecret = (env.SHOP_PAYMENT_WEBHOOK_SECRET ?? '').trim();
  if (
    paymentMode === 'webhook' &&
    paymentWebhookSecret.length < MIN_PAYMENT_WEBHOOK_SECRET_LENGTH
  ) {
    throw new Error(
      `SHOP_PAYMENT_WEBHOOK_SECRET 未设置或过短（webhook 模式至少需要 ${MIN_PAYMENT_WEBHOOK_SECRET_LENGTH} 个字符）`,
    );
  }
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
    emailVerificationRequired: env.SHOP_EMAIL_VERIFICATION !== '0',
    emailCodeTtlMs: parsePositiveIntegerEnv(
      env.SHOP_EMAIL_CODE_TTL_MS,
      DEFAULT_EMAIL_CODE_TTL_MS,
      'SHOP_EMAIL_CODE_TTL_MS',
    ),
    emailCodeCooldownMs: parseNonNegativeIntegerEnv(
      env.SHOP_EMAIL_CODE_COOLDOWN_MS,
      DEFAULT_EMAIL_CODE_COOLDOWN_MS,
      'SHOP_EMAIL_CODE_COOLDOWN_MS',
    ),
    emailCodeHourlyMax: parsePositiveIntegerEnv(
      env.SHOP_EMAIL_CODE_HOURLY_MAX,
      DEFAULT_EMAIL_CODE_HOURLY_MAX,
      'SHOP_EMAIL_CODE_HOURLY_MAX',
    ),
    smtp,
    paymentMode,
    paymentWebhookSecret,
    paymentWebhookToleranceMs: parsePositiveIntegerEnv(
      env.SHOP_PAYMENT_WEBHOOK_TOLERANCE_MS,
      DEFAULT_PAYMENT_WEBHOOK_TOLERANCE_MS,
      'SHOP_PAYMENT_WEBHOOK_TOLERANCE_MS',
    ),
    auditRetentionDays: parseNonNegativeIntegerEnv(
      env.SHOP_AUDIT_RETENTION_DAYS,
      DEFAULT_AUDIT_RETENTION_DAYS,
      'SHOP_AUDIT_RETENTION_DAYS',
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
  const sendMail = config.smtp === null ? undefined : createSmtpMailer(config.smtp);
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
      ...(sendMail === undefined ? {} : { sendMail }),
      emailVerificationRequired: config.emailVerificationRequired,
      emailCodeTtlMs: config.emailCodeTtlMs,
      emailCodeCooldownMs: config.emailCodeCooldownMs,
      emailCodeHourlyMax: config.emailCodeHourlyMax,
      paymentMode: config.paymentMode,
      paymentWebhookSecret: config.paymentWebhookSecret,
      paymentWebhookToleranceMs: config.paymentWebhookToleranceMs,
      auditRetentionDays: config.auditRetentionDays,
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
