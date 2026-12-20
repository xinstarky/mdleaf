import { createPrivateKey, sign } from 'node:crypto';
import {
  type SignableUpdateManifest,
  updateManifestSigningPayload,
} from '../apps/editor/src/update/update-signing.ts';

/** 仅用于 E2E 测试构建的更新验签公钥；生产公钥见 apps/desktop/src-tauri/update-public-key.pem。 */
export const TEST_UPDATE_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEYDzEdFaJL0cZyQ2lSD+3aM9PC6KT\n3K2OqCkqpJHqeebg9BCYhqKj+h6qVU7OCS9smJHZsoNfswq/aXG7z7c68A==\n-----END PUBLIC KEY-----\n';

const TEST_UPDATE_PRIVATE_KEY_PEM =
  '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQguJLe6Pqeetl5VEmZ\nGAGQ5WnSyupCLsBUP1N+tBsVr/6hRANCAARgPMR0VokvRxnJDaVIP7doz08LopPc\nrY6oKSqkkep55uD0EJiGoqP6HqpVTs4JL2yYkdmyg1+zCr9pcbvPtzrw\n-----END PRIVATE KEY-----\n';

/** 用测试私钥签发更新清单（与发布脚本使用相同的规范化载荷与 P1363 签名格式）。 */
export function signTestUpdateManifest<T extends SignableUpdateManifest>(
  manifest: T,
): T & { readonly signature: string } {
  const payload = Buffer.from(updateManifestSigningPayload(manifest));
  const signature = sign('sha256', payload, {
    key: createPrivateKey(TEST_UPDATE_PRIVATE_KEY_PEM),
    dsaEncoding: 'ieee-p1363',
  });
  return { ...manifest, signature: signature.toString('base64') };
}
