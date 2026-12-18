import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  base64UrlEncode,
  decodeLicenseToken,
  exportPublicKeyPem,
  generateKeyPairPem,
  generateLicenseKey,
  hashLicenseKey,
  isValidEmail,
  isValidLicenseKey,
  LICENSE_KEY_ALPHABET,
  loadOrCreateDevKey,
  loadPrivateKeyFromFile,
  loadPrivateKeyPem,
  normalizeEmail,
  normalizeLicenseKey,
  signLicenseToken,
  verifyLicenseToken,
  writeKeyPair,
} from '../src/keys.ts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mdlf-keys-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('授权码格式与规范化', () => {
  it('生成的授权码符合 MDLF-XXXX-XXXX-XXXX-XXXX 且只使用无歧义字符集', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const key = generateLicenseKey();
      expect(key).toMatch(/^MDLF(?:-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}){4}$/);
      const randomPart = key.replace(/^MDLF-/, '').replace(/-/g, '');
      expect(randomPart).toHaveLength(16);
      for (const ch of randomPart) {
        expect(LICENSE_KEY_ALPHABET).toContain(ch);
        expect(['I', 'O', '0', '1']).not.toContain(ch);
      }
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('规范化会去掉空白并转大写', () => {
    expect(normalizeLicenseKey('  mdlf-abcd-efgh-jkln-mnpq \n')).toBe('MDLF-ABCD-EFGH-JKLN-MNPQ');
    expect(isValidLicenseKey('MDLF-ABCD-EFGH-JKLN-MNPQ')).toBe(true);
    expect(isValidLicenseKey('MDLF-ABCD-EFGH-JKLN-MNP')).toBe(false);
    expect(isValidLicenseKey('MDLF-ABCD-EFGH-JKL0-MNPQ')).toBe(false);
    expect(isValidLicenseKey('MDLF-ABCD-EFGH-JKLI-MNPQ')).toBe(false);
    expect(isValidLicenseKey('XXXX-ABCD-EFGH-JKLN-MNPQ')).toBe(false);
  });

  it('哈希为 SHA-256 十六进制且不包含明文', () => {
    const key = 'MDLF-ABCD-EFGH-JKLN-MNPQ';
    const hash = hashLicenseKey(key);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashLicenseKey(key));
    expect(hash).not.toBe(hashLicenseKey('MDLF-ABCD-EFGH-JKLN-MNPR'));
    expect(hash).not.toContain(key);
  });

  it('邮箱规范化 trim + lower，并做基础格式校验', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
    expect(isValidEmail('  User@Example.COM ')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });
});

describe('密钥生成与加载', () => {
  it('writeKeyPair 写入 PKCS8 私钥与 SPKI 公钥，重复执行默认拒绝覆盖', () => {
    const dir = makeTempDir();
    const privateKeyPath = join(dir, 'nested', 'private.pem');
    const written = writeKeyPair(privateKeyPath);
    expect(written.privateKeyPath).toBe(privateKeyPath);
    expect(written.publicKeyPem).toContain('-----BEGIN PUBLIC KEY-----');
    const privatePem = readFileSync(privateKeyPath, 'utf8');
    expect(privatePem).toContain('-----BEGIN PRIVATE KEY-----');
    expect(readFileSync(written.publicKeyPath, 'utf8')).toBe(written.publicKeyPem);
    if (process.platform !== 'win32') {
      expect(statSync(privateKeyPath).mode & 0o777).toBe(0o600);
    }
    expect(() => writeKeyPair(privateKeyPath)).toThrow(/拒绝覆盖/);
    const overwritten = writeKeyPair(privateKeyPath, { force: true });
    expect(overwritten.publicKeyPem).not.toBe(written.publicKeyPem);
    const loaded = loadPrivateKeyFromFile(privateKeyPath);
    expect(exportPublicKeyPem(loaded)).toBe(overwritten.publicKeyPem);
  });

  it('loadOrCreateDevKey 在缺失时按 allowGenerate 决定是否生成', () => {
    const dir = makeTempDir();
    const privateKeyPath = join(dir, 'keys', 'private.pem');
    expect(() => loadOrCreateDevKey(privateKeyPath)).toThrow(/未找到授权签名私钥/);
    const created = loadOrCreateDevKey(privateKeyPath, { allowGenerate: true });
    expect(created.generated).toBe(true);
    expect(created.publicKeyPem).toContain('-----BEGIN PUBLIC KEY-----');
    const reused = loadOrCreateDevKey(privateKeyPath, { allowGenerate: true });
    expect(reused.generated).toBe(false);
    expect(reused.publicKeyPem).toBe(created.publicKeyPem);
  });

  it('缺失或非法私钥抛出清晰错误', () => {
    const dir = makeTempDir();
    expect(() => loadPrivateKeyFromFile(join(dir, 'nope.pem'))).toThrow(/未找到授权签名私钥/);
    expect(() => loadPrivateKeyPem('not a key', 'inline')).toThrow(/无法解析私钥/);
    const rsa = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    expect(() => loadPrivateKeyPem(rsa.privateKey, 'rsa')).toThrow(/EC P-256/);
    const badFile = join(dir, 'bad.pem');
    writeFileSync(badFile, 'garbage', 'utf8');
    expect(() => loadPrivateKeyFromFile(badFile)).toThrow(/无法解析私钥/);
  });
});

describe('令牌签名与验签', () => {
  it('签发格式正确、payload 字段完整且可用 crypto.verify 验证 DER 签名', () => {
    const { privateKeyPem, publicKeyPem } = generateKeyPairPem();
    const privateKey = loadPrivateKeyPem(privateKeyPem);
    const payload = {
      v: 1 as const,
      licenseId: 'lic_0123456789abcdef',
      email: 'user@example.com',
      deviceId: 'device-1',
      iat: 1_700_000_000_000,
    };
    const token = signLicenseToken(privateKey, payload);
    const parts = token.split('.');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('mdlf');
    for (const part of parts.slice(1)) {
      expect(part).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(part).not.toContain('=');
      expect(part).not.toContain('+');
      expect(part).not.toContain('/');
    }
    const payloadJson = Buffer.from(parts[1]!, 'base64url').toString('utf8');
    expect(JSON.parse(payloadJson)).toEqual(payload);
    const signature = Buffer.from(parts[2]!, 'base64url');
    // DER 编码的 ECDSA 签名以 0x30 开头
    expect(signature[0]).toBe(0x30);
    expect(verify('sha256', Buffer.from(payloadJson, 'utf8'), publicKeyPem, signature)).toBe(true);
    expect(base64UrlEncode(Buffer.from(payloadJson, 'utf8'))).toBe(parts[1]);

    const decoded = decodeLicenseToken(token);
    expect(decoded?.payload).toEqual(payload);
    expect(decoded?.signature.equals(signature)).toBe(true);
    expect(verifyLicenseToken(publicKeyPem, token)).toBe(true);
  });

  it('带 exp 的令牌在过期后验签失败，未带 exp 的旧令牌保持兼容', () => {
    const { privateKeyPem, publicKeyPem } = generateKeyPairPem();
    const privateKey = loadPrivateKeyPem(privateKeyPem);
    const payload = {
      v: 1 as const,
      licenseId: 'lic_exp',
      email: 'user@example.com',
      deviceId: 'device-1',
      iat: 1_700_000_000_000,
      exp: 1_700_000_000_000 + 30 * 24 * 60 * 60 * 1000,
    };
    const token = signLicenseToken(privateKey, payload);
    const decoded = decodeLicenseToken(token);
    expect(decoded?.payload.exp).toBe(payload.exp);
    expect(verifyLicenseToken(publicKeyPem, token, payload.iat)).toBe(true);
    expect(verifyLicenseToken(publicKeyPem, token, payload.exp - 1)).toBe(true);
    expect(verifyLicenseToken(publicKeyPem, token, payload.exp)).toBe(false);

    const legacy = signLicenseToken(privateKey, {
      v: 1,
      licenseId: 'lic_old',
      email: 'user@example.com',
      deviceId: 'device-1',
      iat: 1,
    });
    expect(decodeLicenseToken(legacy)?.payload.exp).toBeUndefined();
    expect(verifyLicenseToken(publicKeyPem, legacy, Date.now())).toBe(true);

    // exp 非法时 decode 失败
    const badExp = Buffer.from(JSON.stringify({ ...payload, exp: 'soon' }), 'utf8').toString(
      'base64url',
    );
    const parts = token.split('.');
    expect(decodeLicenseToken(`mdlf.${badExp}.${parts[2]}`)).toBeNull();
  });

  it('篡改 payload 或签名、或使用错误公钥时验签失败', () => {
    const first = generateKeyPairPem();
    const second = generateKeyPairPem();
    const privateKey = loadPrivateKeyPem(first.privateKeyPem);
    const token = signLicenseToken(privateKey, {
      v: 1,
      licenseId: 'lic_abc',
      email: 'user@example.com',
      deviceId: 'device-1',
      iat: 123,
    });
    expect(verifyLicenseToken(first.publicKeyPem, token)).toBe(true);
    expect(verifyLicenseToken(second.publicKeyPem, token)).toBe(false);

    const parts = token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        v: 1,
        licenseId: 'lic_abc',
        email: 'attacker@example.com',
        deviceId: 'device-1',
        iat: 123,
      }),
      'utf8',
    ).toString('base64url');
    expect(verifyLicenseToken(first.publicKeyPem, `mdlf.${forgedPayload}.${parts[2]}`)).toBe(false);

    const badSig = Buffer.from(parts[2]!, 'base64url');
    badSig[badSig.length - 1] = badSig[badSig.length - 1]! ^ 0xff;
    expect(
      verifyLicenseToken(first.publicKeyPem, `mdlf.${parts[1]}.${badSig.toString('base64url')}`),
    ).toBe(false);
    expect(verifyLicenseToken(first.publicKeyPem, 'mdlf.not-a-token')).toBe(false);
    expect(verifyLicenseToken(first.publicKeyPem, `other.${parts[1]}.${parts[2]}`)).toBe(false);
  });
});
