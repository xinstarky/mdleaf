import { describe, expect, it } from 'vitest';
import {
  type DesktopSecretBridge,
  hydrateDesktopSecrets,
  SECRET_SETTINGS_KEY,
  type SecretKeyValueStorage,
} from '../../src/settings/desktop-secrets.js';

interface MemoryStorage extends SecretKeyValueStorage {
  data: Map<string, string>;
}

function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

interface BridgeOptions {
  supported?: boolean;
  failProtectValue?: boolean;
  failUnprotect?: boolean;
}

function createBridge(options: BridgeOptions = {}): {
  bridge: DesktopSecretBridge;
  protectCalls: string[];
  unprotectCalls: string[];
} {
  const protectCalls: string[] = [];
  const unprotectCalls: string[] = [];
  const bridge: DesktopSecretBridge = {
    async protect(plaintext) {
      protectCalls.push(plaintext);
      if (options.supported === false) return null;
      if (plaintext === '') return '';
      if (options.failProtectValue === true) return null;
      return `enc:${plaintext}`;
    },
    async unprotect(ciphertext) {
      unprotectCalls.push(ciphertext);
      if (options.supported === false || options.failUnprotect === true) return null;
      return ciphertext.startsWith('enc:') ? ciphertext.slice(4) : null;
    },
  };
  return { bridge, protectCalls, unprotectCalls };
}

describe('desktop-secrets', () => {
  it('旧版明文 API Key 会加密迁移到独立存储键，并允许清除设置里的明文', async () => {
    const storage = memoryStorage();
    const { bridge } = createBridge();
    const result = await hydrateDesktopSecrets(bridge, storage, 'sk-legacy');
    expect(result).toEqual({
      available: true,
      apiKey: 'sk-legacy',
      clearLegacyPlaintext: true,
      persistFailed: false,
    });
    expect(storage.data.get(SECRET_SETTINGS_KEY)).toBe('enc:sk-legacy');
  });

  it('已有密文时优先解密，不受设置里残留明文影响', async () => {
    const storage = memoryStorage({ [SECRET_SETTINGS_KEY]: 'enc:sk-current' });
    const { bridge, protectCalls } = createBridge();
    const result = await hydrateDesktopSecrets(bridge, storage, 'sk-stale');
    expect(result.apiKey).toBe('sk-current');
    expect(result.clearLegacyPlaintext).toBe(true);
    // 只做了一次空串探测，没有重新加密
    expect(protectCalls).toEqual(['']);
  });

  it('旧版桌面壳不支持系统加密时保持原有明文存储', async () => {
    const storage = memoryStorage();
    const { bridge } = createBridge({ supported: false });
    const result = await hydrateDesktopSecrets(bridge, storage, 'sk-legacy');
    expect(result).toEqual({
      available: false,
      apiKey: null,
      clearLegacyPlaintext: false,
      persistFailed: false,
    });
    expect(storage.data.size).toBe(0);
  });

  it('加密迁移失败时仅保留在本次会话内存，不再把明文写回设置', async () => {
    const storage = memoryStorage();
    const { bridge } = createBridge({ failProtectValue: true });
    const result = await hydrateDesktopSecrets(bridge, storage, 'sk-legacy');
    expect(result.available).toBe(true);
    expect(result.apiKey).toBe('sk-legacy');
    expect(result.clearLegacyPlaintext).toBe(true);
    expect(result.persistFailed).toBe(true);
    expect(storage.data.has(SECRET_SETTINGS_KEY)).toBe(false);
  });

  it('密文无法解密但设置里有明文时重新加密覆盖损坏密文', async () => {
    const storage = memoryStorage({ [SECRET_SETTINGS_KEY]: 'broken' });
    const { bridge } = createBridge({ failUnprotect: true });
    const result = await hydrateDesktopSecrets(bridge, storage, 'sk-fallback');
    expect(result).toEqual({
      available: true,
      apiKey: 'sk-fallback',
      clearLegacyPlaintext: true,
      persistFailed: false,
    });
    expect(storage.data.get(SECRET_SETTINGS_KEY)).toBe('enc:sk-fallback');
  });

  it('没有 Key 时可以安全清除空明文字段', async () => {
    const storage = memoryStorage();
    const { bridge } = createBridge();
    const result = await hydrateDesktopSecrets(bridge, storage, '');
    expect(result).toEqual({
      available: true,
      apiKey: null,
      clearLegacyPlaintext: true,
      persistFailed: false,
    });
    expect(storage.data.size).toBe(0);
  });
});
