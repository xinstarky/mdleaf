import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

const PASSWORD_MIN_LENGTH: number = 8;
const PASSWORD_MAX_LENGTH: number = 128;

const SCRYPT_N: number = 16_384;
const SCRYPT_R: number = 8;
const SCRYPT_P: number = 1;
const SALT_BYTES: number = 16;
const KEY_BYTES: number = 32;

// 校验时对存储参数的限制，避免恶意/损坏数据导致过高 CPU/内存消耗
const MAX_SCRYPT_N: number = 2 ** 20;
const MAX_SCRYPT_R: number = 32;
const MAX_SCRYPT_P: number = 16;
const MAX_SCRYPT_MEMORY_BYTES: number = 256 * 1024 * 1024;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const INTEGER_RE = /^[0-9]+$/;

/** 密码长度按 Unicode 字符（码点）计，不 trim 密码本身。 */
export function isValidPassword(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const length = Array.from(value).length;
  return length >= PASSWORD_MIN_LENGTH && length <= PASSWORD_MAX_LENGTH;
}

function formatHash(salt: Buffer, derived: Buffer): string {
  return [
    'scrypt',
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

/** 使用 scrypt + 16 字节随机盐哈希密码，格式为 `scrypt$N$r$p$salt$hash`（base64url）。 */
export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const derived = scryptSync(password, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return formatHash(salt, derived);
}

function scryptAsync(
  password: string,
  salt: Buffer,
  keyBytes: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyBytes, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

/**
 * 异步 scrypt 哈希：在 libuv 线程池中计算，不阻塞主事件循环。
 * HTTP 服务应使用异步版本，避免大量登录/注册请求把整个进程卡死。
 */
export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scryptAsync(password, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return formatHash(salt, derived);
}

function parseStoredHash(
  stored: string,
): { N: number; r: number; p: number; salt: Buffer; hash: Buffer } | null {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 6) return null;
  const [scheme, nText, rText, pText, saltText, hashText] = parts;
  if (scheme !== 'scrypt') return null;
  if (!INTEGER_RE.test(nText!) || !INTEGER_RE.test(rText!) || !INTEGER_RE.test(pText!)) return null;
  const N = Number(nText);
  const r = Number(rText);
  const p = Number(pText);
  if (!Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p)) return null;
  if (N < 2 || N > MAX_SCRYPT_N || (N & (N - 1)) !== 0) return null;
  if (r < 1 || r > MAX_SCRYPT_R) return null;
  if (p < 1 || p > MAX_SCRYPT_P) return null;
  if (128 * N * r > MAX_SCRYPT_MEMORY_BYTES) return null;
  if (!BASE64URL_RE.test(saltText!) || !BASE64URL_RE.test(hashText!)) return null;
  const salt = Buffer.from(saltText!, 'base64url');
  const hash = Buffer.from(hashText!, 'base64url');
  if (salt.length < 8 || salt.length > 64) return null;
  if (hash.length < 16 || hash.length > 64) return null;
  return { N, r, p, salt, hash };
}

/** 校验明文密码与存储哈希是否匹配；任何格式非法或异常均返回 false。 */
export function verifyPassword(password: string, stored: string): boolean {
  if (typeof password !== 'string') return false;
  const parsed = parseStoredHash(stored);
  if (parsed === null) return false;
  try {
    const derived = scryptSync(password, parsed.salt, parsed.hash.length, {
      N: parsed.N,
      r: parsed.r,
      p: parsed.p,
      maxmem: 128 * parsed.N * parsed.r + 1024 * 1024,
    });
    if (derived.length !== parsed.hash.length) return false;
    return timingSafeEqual(derived, parsed.hash);
  } catch {
    return false;
  }
}

/** verifyPassword 的异步版本；不阻塞事件循环，失败语义与同步版一致。 */
export async function verifyPasswordAsync(password: string, stored: string): Promise<boolean> {
  if (typeof password !== 'string') return false;
  const parsed = parseStoredHash(stored);
  if (parsed === null) return false;
  try {
    const derived = await scryptAsync(password, parsed.salt, parsed.hash.length, {
      N: parsed.N,
      r: parsed.r,
      p: parsed.p,
      maxmem: 128 * parsed.N * parsed.r + 1024 * 1024,
    });
    if (derived.length !== parsed.hash.length) return false;
    return timingSafeEqual(derived, parsed.hash);
  } catch {
    return false;
  }
}
