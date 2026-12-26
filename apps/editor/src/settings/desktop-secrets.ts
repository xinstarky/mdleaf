/**
 * 桌面端敏感设置（API Key）的系统凭据加密存取。
 *
 * Windows 下由 Rust 侧 DPAPI 加解密；旧版桌面壳或不支持的平台返回 null，此时保持
 * 原有明文存储行为，不能把用户已有的 Key 清掉。
 */
export const SECRET_SETTINGS_KEY = 'mdleaf.secret.translateApiKey';

export interface DesktopSecretBridge {
  protect(plaintext: string): Promise<string | null>;
  unprotect(ciphertext: string): Promise<string | null>;
}

export interface SecretKeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface HydratedDesktopSecrets {
  /** 当前桌面壳支持系统加密，后续保存 Key 应走加密存储 */
  readonly available: boolean;
  /** 应载入内存的明文 Key；null 表示没有 Key */
  readonly apiKey: string | null;
  /** 明文已安全迁移或原本为空，可以从设置 JSON 中清除 translateApiKey */
  readonly clearLegacyPlaintext: boolean;
  /** 本次会话可以使用 Key，但系统加密失败，退出后需要重新输入 */
  readonly persistFailed: boolean;
}

/**
 * 启动时恢复/迁移 API Key：
 * 1. 桌面壳支持系统加密时，优先从密文解密；
 * 2. 没有可用密文但设置 JSON 里残留明文（旧版本升级）时，加密后写入独立存储键；
 * 3. 迁移失败时保留明文并返回 `clearLegacyPlaintext: false`，由调用方保留设置里的明文。
 */
export async function hydrateDesktopSecrets(
  bridge: DesktopSecretBridge,
  storage: SecretKeyValueStorage,
  legacyPlaintext: string,
): Promise<HydratedDesktopSecrets> {
  // 支持的系统加密对空串返回空串；旧版壳/不支持的平台返回 null
  const probe = await bridge.protect('');
  if (probe === null) {
    return {
      available: false,
      apiKey: null,
      clearLegacyPlaintext: false,
      persistFailed: false,
    };
  }

  let apiKey = legacyPlaintext;
  let encryptedStored = false;
  let persistFailed = false;

  const encrypted = storage.getItem(SECRET_SETTINGS_KEY);
  if (encrypted !== null && encrypted !== '') {
    const plain = await bridge.unprotect(encrypted);
    if (plain !== null) {
      if (plain !== '') {
        apiKey = plain;
        encryptedStored = true;
      } else if (apiKey === '') {
        encryptedStored = true;
      }
    }
  }

  // 旧版本明文 Key（或密文损坏时的明文回退）迁移到系统加密存储
  if (!encryptedStored && apiKey !== '') {
    const migrated = await bridge.protect(apiKey);
    if (migrated !== null && migrated !== '') {
      storage.setItem(SECRET_SETTINGS_KEY, migrated);
      encryptedStored = true;
    } else {
      persistFailed = true;
    }
  }

  return {
    available: true,
    apiKey: apiKey === '' ? null : apiKey,
    clearLegacyPlaintext: apiKey === '' || encryptedStored || persistFailed,
    persistFailed,
  };
}
