/**
 * 更新清单离线签名验证公共逻辑（浏览器端与发布脚本共用）。
 *
 * 签名对象不是整份 JSON 文本，而是按固定顺序、带长度前缀拼出的规范化字节串，
 * 这样发布脚本生成的清单经过格式化、字段顺序调整后仍可验证。Rust 更新模块
 * （apps/desktop/src-tauri/src/update.rs）实现了完全相同的规范化函数。
 *
 * 算法：ECDSA P-256 + SHA-256，签名使用 IEEE P1363 原始 r||s（64 字节）后做标准 Base64。
 */

const UPDATE_SIGNATURE_PREFIX = 'MDLEAF-UPDATE-V1';
export const UPDATE_SIGNATURE_BYTES = 64;

interface SignableUpdateAsset {
  readonly name: string;
  readonly url: string;
  readonly size: number;
  readonly sha256: string;
}

export interface SignableUpdateManifest {
  readonly version: string;
  readonly releasedAt: string;
  readonly notes: string;
  readonly installer: SignableUpdateAsset;
  readonly portable?: SignableUpdateAsset | undefined;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** 生成待签名/验签的规范化载荷；字段顺序与 Rust 端保持一致。 */
export function updateManifestSigningPayload(
  manifest: SignableUpdateManifest,
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [encoder.encode(`${UPDATE_SIGNATURE_PREFIX}\n`)];
  const pushField = (key: string, value: string): void => {
    const valueBytes = encoder.encode(value);
    chunks.push(
      encoder.encode(`${key}:${valueBytes.byteLength}:`),
      valueBytes,
      encoder.encode('\n'),
    );
  };
  const pushAsset = (prefix: string, asset: SignableUpdateAsset): void => {
    pushField(`${prefix}name`, asset.name);
    pushField(`${prefix}url`, asset.url);
    pushField(`${prefix}size`, String(asset.size));
    pushField(`${prefix}sha256`, asset.sha256);
  };
  pushField('version', manifest.version);
  pushField('releasedAt', manifest.releasedAt);
  pushField('notes', manifest.notes);
  pushAsset('installer.', manifest.installer);
  if (manifest.portable !== undefined) {
    pushAsset('portable.', manifest.portable);
  }
  return concatBytes(chunks);
}

/** 严格解码标准 Base64（拒绝空白以外的非法字符，长度上限 512）。 */
export function base64ToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  const compact = input.trim();
  if (
    compact === '' ||
    compact.length > 512 ||
    compact.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(compact)
  ) {
    return null;
  }
  try {
    const binary = atob(compact);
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
  const match = /-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/u.exec(pem);
  if (match === null) return null;
  const body = (match[1] ?? '').replace(/\s+/gu, '');
  if (body === '' || body.length > 480) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(body) || body.length % 4 !== 0) return null;
  return base64ToBytes(body);
}

/** 用公钥验证清单签名；签名必须是 64 字节 P1363 原始格式。 */
export async function verifyUpdateManifestSignature(
  manifest: SignableUpdateManifest,
  signature: string,
  publicKeyPem: string,
  subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle,
): Promise<boolean> {
  if (subtle === undefined || publicKeyPem.trim() === '') return false;
  const signatureBytes = base64ToBytes(signature);
  if (signatureBytes === null || signatureBytes.byteLength !== UPDATE_SIGNATURE_BYTES) {
    return false;
  }
  const der = pemToDer(publicKeyPem);
  if (der === null) return false;
  const payload = updateManifestSigningPayload(manifest);
  try {
    const key = await subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'verify',
    ]);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signatureBytes, payload);
  } catch {
    return false;
  }
}
