import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 授权码前缀。 */
const LICENSE_KEY_PREFIX: string = 'MDLF';

/** 授权码字符集：大写字母 + 数字，去掉易混淆的 I / O / 0 / 1（共 32 个字符）。 */
export const LICENSE_KEY_ALPHABET: string = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 授权码随机部分分组数（不含前缀）。 */
const LICENSE_KEY_GROUPS: number = 4;

/** 授权码每组字符数。 */
const LICENSE_KEY_GROUP_SIZE: number = 4;

/** 令牌版本号。 */
const LICENSE_TOKEN_VERSION: number = 1;

/** 令牌固定前缀。 */
const LICENSE_TOKEN_PREFIX: string = 'mdlf';

const LICENSE_KEY_REGEX: RegExp = /^MDLF(?:-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}){4}$/;
const EMAIL_REGEX: RegExp = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 授权令牌默认有效期：30 天。客户端在有效期内可离线使用，联网校验会换取新令牌。 */
const LICENSE_TOKEN_TTL_DAYS: number = 30;

/** 授权令牌默认有效期（毫秒）。 */
export const LICENSE_TOKEN_TTL_MS: number = LICENSE_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export interface LicenseTokenPayload {
  v: 1;
  licenseId: string;
  email: string;
  deviceId: string;
  iat: number;
  /** 过期时间（毫秒时间戳）；旧令牌没有该字段，由客户端按签发/校验时间推导。 */
  exp?: number;
}

export interface DecodedLicenseToken {
  payload: LicenseTokenPayload;
  signedBytes: Buffer;
  signature: Buffer;
}

export interface GeneratedKeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
}

export interface WrittenKeyPair {
  privateKeyPath: string;
  publicKeyPath: string;
  publicKeyPem: string;
}

export interface WriteKeyPairOptions {
  /** 私钥已存在时是否覆盖，默认为 false。 */
  force?: boolean | undefined;
}

export interface DevKeyResult {
  privateKey: KeyObject;
  publicKeyPem: string;
  /** true 表示本次调用新生成了密钥文件。 */
  generated: boolean;
}

/**
 * 生成一枚明文授权码：`MDLF-XXXX-XXXX-XXXX-XXXX`。
 * 随机部分 16 个字符，每个字符取自 32 字符字符集（80 bit 熵）。
 */
export function generateLicenseKey(): string {
  const groups: string[] = [];
  for (let g = 0; g < LICENSE_KEY_GROUPS; g += 1) {
    let group = '';
    for (let i = 0; i < LICENSE_KEY_GROUP_SIZE; i += 1) {
      group += LICENSE_KEY_ALPHABET.charAt(randomBytes(1)[0]! & 31);
    }
    groups.push(group);
  }
  return `${LICENSE_KEY_PREFIX}-${groups.join('-')}`;
}

/** 规范化用户输入：去掉所有空白并转大写。 */
export function normalizeLicenseKey(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

/** 校验（已规范化的）授权码格式。 */
export function isValidLicenseKey(normalizedKey: string): boolean {
  return LICENSE_KEY_REGEX.test(normalizedKey);
}

/** 计算授权码的 SHA-256 哈希（十六进制）；服务端只保存该哈希。 */
export function hashLicenseKey(normalizedKey: string): string {
  return createHash('sha256').update(normalizedKey, 'utf8').digest('hex');
}

/** 规范化邮箱：去首尾空白并转小写。 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 基础邮箱格式校验（对传入值先做规范化）。 */
export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length > 0 && normalized.length <= 254 && EMAIL_REGEX.test(normalized);
}

/** 生成 EC P-256（prime256v1）密钥对，导出为 PKCS8 私钥 PEM 与 SPKI 公钥 PEM。 */
export function generateKeyPairPem(): GeneratedKeyPair {
  const pair = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { privateKeyPem: pair.privateKey, publicKeyPem: pair.publicKey };
}

/** 校验并加载 PKCS8 EC P-256 私钥。 */
export function loadPrivateKeyPem(privateKeyPem: string, source: string = '<memory>'): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`无法解析私钥（${source}）: ${detail}`);
  }
  const details = key.asymmetricKeyDetails;
  if (key.asymmetricKeyType !== 'ec' || details?.namedCurve !== 'prime256v1') {
    throw new Error(
      `私钥类型不受支持（${source}）：需要 EC P-256（prime256v1）PKCS8 私钥，实际为 ${key.asymmetricKeyType ?? 'unknown'}/${details?.namedCurve ?? 'unknown'}`,
    );
  }
  return key;
}

/** 从 PEM 文件加载 PKCS8 EC P-256 私钥；文件不存在或格式错误时抛出清晰错误。 */
export function loadPrivateKeyFromFile(privateKeyPath: string): KeyObject {
  if (!existsSync(privateKeyPath)) {
    throw new Error(`未找到授权签名私钥文件: ${privateKeyPath}`);
  }
  const pem = readFileSync(privateKeyPath, 'utf8');
  return loadPrivateKeyPem(pem, privateKeyPath);
}

/** 导出与私钥对应的 SPKI 公钥 PEM。 */
export function exportPublicKeyPem(privateKey: KeyObject): string {
  return createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
}

/**
 * 将新生成的密钥对写入磁盘。
 * - 私钥：`<privateKeyPath>`，权限 0600；
 * - 公钥：同目录 `public.pem`，权限 0644。
 * 私钥已存在且未传 force 时拒绝覆盖。
 */
export function writeKeyPair(
  privateKeyPath: string,
  options: WriteKeyPairOptions = {},
): WrittenKeyPair {
  if (existsSync(privateKeyPath) && options.force !== true) {
    throw new Error(`私钥已存在，拒绝覆盖: ${privateKeyPath}（如需覆盖请加 --force）`);
  }
  const { privateKeyPem, publicKeyPem } = generateKeyPairPem();
  const dir = dirname(privateKeyPath);
  mkdirSync(dir, { recursive: true });
  writeFileSync(privateKeyPath, privateKeyPem, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(privateKeyPath, 0o600);
  } catch {
    // Windows 等平台可能不支持 POSIX 权限位，忽略即可。
  }
  const publicKeyPath = join(dir, 'public.pem');
  writeFileSync(publicKeyPath, publicKeyPem, { encoding: 'utf8', mode: 0o644 });
  return { privateKeyPath, publicKeyPath, publicKeyPem };
}

/**
 * 加载私钥；若文件不存在且允许自动生成（本地开发），则生成并写入该路径。
 */
export function loadOrCreateDevKey(
  privateKeyPath: string,
  options: { allowGenerate?: boolean | undefined; forceGenerate?: boolean | undefined } = {},
): DevKeyResult {
  if (existsSync(privateKeyPath) && options.forceGenerate !== true) {
    const privateKey = loadPrivateKeyFromFile(privateKeyPath);
    return { privateKey, publicKeyPem: exportPublicKeyPem(privateKey), generated: false };
  }
  if (options.allowGenerate !== true && options.forceGenerate !== true) {
    throw new Error(
      `未找到授权签名私钥文件: ${privateKeyPath}。请运行 node tooling/license-server/scripts/generate-keys.mjs 生成密钥，或设置 LICENSE_PRIVATE_KEY_PATH；本地开发可设置 LICENSE_DEV_KEY=1 自动生成。`,
    );
  }
  const written = writeKeyPair(privateKeyPath, { force: options.forceGenerate === true });
  const privateKey = loadPrivateKeyFromFile(privateKeyPath);
  return { privateKey, publicKeyPem: written.publicKeyPem, generated: true };
}

/** base64url 编码（无 padding）。 */
export function base64UrlEncode(data: Buffer | Uint8Array): string {
  return Buffer.from(data).toString('base64url');
}

/**
 * 签发授权令牌：
 * `mdlf.<base64url(UTF-8 JSON payload)>.<base64url(DER ECDSA P-256 SHA-256 签名)>`
 *
 * 签名对象为 payload 的 UTF-8 JSON 字节（即 base64url 解码后的 payloadBytes），
 * 客户端用 WebCrypto `verify({ name: 'ECDSA', hash: 'SHA-256' }, signature, payloadBytes)` 验签。
 */
export function signLicenseToken(privateKey: KeyObject, payload: LicenseTokenPayload): string {
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = sign('sha256', payloadBytes, privateKey);
  return `${LICENSE_TOKEN_PREFIX}.${base64UrlEncode(payloadBytes)}.${base64UrlEncode(signature)}`;
}

/** 解析令牌字符串，返回 payload、被签名原始字节与签名；格式不符返回 null。 */
export function decodeLicenseToken(token: string): DecodedLicenseToken | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== LICENSE_TOKEN_PREFIX) return null;
  const payloadB64 = parts[1]!;
  const sigB64 = parts[2]!;
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) return null;
  let signedBytes: Buffer;
  let signature: Buffer;
  try {
    signedBytes = Buffer.from(payloadB64, 'base64url');
    signature = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (signedBytes.length === 0 || signature.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(signedBytes.toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const candidate = parsed as Record<string, unknown>;
  if (
    candidate.v !== LICENSE_TOKEN_VERSION ||
    typeof candidate.licenseId !== 'string' ||
    typeof candidate.email !== 'string' ||
    typeof candidate.deviceId !== 'string' ||
    typeof candidate.iat !== 'number' ||
    (candidate.exp !== undefined &&
      (typeof candidate.exp !== 'number' || !Number.isFinite(candidate.exp) || candidate.exp <= 0))
  ) {
    return null;
  }
  const payload: LicenseTokenPayload = {
    v: 1,
    licenseId: candidate.licenseId,
    email: candidate.email,
    deviceId: candidate.deviceId,
    iat: candidate.iat,
    ...(candidate.exp !== undefined ? { exp: candidate.exp } : {}),
  };
  return { payload, signedBytes, signature };
}

/** 使用公钥 PEM 或 KeyObject 验证令牌签名、payload 结构与过期时间。 */
export function verifyLicenseToken(
  publicKey: KeyObject | string,
  token: string,
  nowMs: number = Date.now(),
): boolean {
  const decoded = decodeLicenseToken(token);
  if (!decoded) return false;
  if (decoded.payload.exp !== undefined && nowMs >= decoded.payload.exp) return false;
  try {
    const key = typeof publicKey === 'string' ? createPublicKey(publicKey) : publicKey;
    return verify('sha256', decoded.signedBytes, key, decoded.signature);
  } catch {
    return false;
  }
}
