import { describe, expect, it, vi } from 'vitest';
import {
  compareVersions,
  createUpdateManager,
  formatReleaseNotes,
  isNewerVersion,
  parseReleaseNotes,
  parseUpdateManifest,
  UPDATE_CHECK_INTERVAL_MS,
  type UpdateFetch,
  type UpdateStorage,
} from '../../src/update/update.js';
import {
  type SignableUpdateManifest,
  updateManifestSigningPayload,
} from '../../src/update/update-signing.js';

const FEED_URL = 'https://updates.example.com/updates/latest.json';
const INSTALLER_SHA = 'a'.repeat(64);
const PORTABLE_SHA = 'b'.repeat(64);
const TEST_SIGNATURE = `${'A'.repeat(86)}==`;

// 测试专用 EC P-256 密钥对（与生产更新签名密钥无关）
const TEST_PRIVATE_KEY_PEM =
  '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQguJLe6Pqeetl5VEmZ\nGAGQ5WnSyupCLsBUP1N+tBsVr/6hRANCAARgPMR0VokvRxnJDaVIP7doz08LopPc\nrY6oKSqkkep55uD0EJiGoqP6HqpVTs4JL2yYkdmyg1+zCr9pcbvPtzrw\n-----END PRIVATE KEY-----\n';
const TEST_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEYDzEdFaJL0cZyQ2lSD+3aM9PC6KT\n3K2OqCkqpJHqeebg9BCYhqKj+h6qVU7OCS9smJHZsoNfswq/aXG7z7c68A==\n-----END PUBLIC KEY-----\n';

function pemBodyToBytes(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----[^-]+-----/gu, '').replace(/\s+/gu, '');
  const binary = atob(body);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function signManifest(
  fields: SignableUpdateManifest,
): Promise<SignableUpdateManifest & { signature: string }> {
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey(
    'pkcs8',
    pemBodyToBytes(TEST_PRIVATE_KEY_PEM),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(
    await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      updateManifestSigningPayload(fields),
    ),
  );
  let binary = '';
  for (const byte of signature) binary += String.fromCharCode(byte);
  return { ...fields, signature: btoa(binary) };
}

async function signedManifest(overrides: Record<string, unknown> = {}): Promise<unknown> {
  const raw = manifest(overrides);
  // 仅用于字段本身合法的测试清单；调用方保证 overrides 不会破坏规范化字段
  const fields = raw as unknown as SignableUpdateManifest;
  return signManifest(fields);
}

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: '1.1.20',
    releasedAt: '2026-12-19T10:00:00.000Z',
    notes: '### 更新\n\n- **修复**：测试说明',
    installer: {
      name: 'Mdleaf_1.1.20_x64-setup.exe',
      url: 'https://updates.example.com/updates/files/Mdleaf_1.1.20_x64-setup.exe',
      size: 12_345_678,
      sha256: INSTALLER_SHA,
    },
    portable: {
      name: 'mdleaf-1.1.20.exe',
      url: 'https://updates.example.com/updates/files/mdleaf-1.1.20.exe',
      size: 12_000_000,
      sha256: PORTABLE_SHA,
    },
    signature: TEST_SIGNATURE,
    ...overrides,
  };
}

function memoryStorage(initial?: Record<string, string>): UpdateStorage & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('版本比较', () => {
  it('按语义化版本比较主次修订号与预发布版本', () => {
    expect(isNewerVersion('1.1.20', '1.1.19')).toBe(true);
    expect(isNewerVersion('1.1.19', '1.1.20')).toBe(false);
    expect(isNewerVersion('1.10.0', '1.9.9')).toBe(true);
    expect(isNewerVersion('1.1.19', '1.1.19')).toBe(false);
    expect(isNewerVersion('v1.1.20', '1.1.19')).toBe(true);
    expect(isNewerVersion('1.1.20-beta.1', '1.1.19')).toBe(true);
    expect(isNewerVersion('1.1.20-beta.1', '1.1.20')).toBe(false);
    expect(isNewerVersion('1.1.20', '1.1.20-beta.1')).toBe(true);
    expect(compareVersions('1.1.20-beta.2', '1.1.20-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('1.1.20-beta.10', '1.1.20-beta.2')).toBeGreaterThan(0);
    expect(compareVersions('1.1.20-alpha', '1.1.20-beta')).toBeLessThan(0);
    expect(compareVersions('not-a-version', '1.1.20')).toBe(0);
  });
});

describe('更新清单校验', () => {
  it('接受合法清单并规范化版本号与校验和', () => {
    const raw = manifest({
      version: 'v1.1.20',
      installer: {
        ...(manifest().installer as Record<string, unknown>),
        sha256: 'A'.repeat(64),
      },
      portable: undefined,
    });
    const parsed = parseUpdateManifest(raw, FEED_URL);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe('1.1.20');
    expect(parsed?.installer.sha256).toBe('a'.repeat(64));
    expect(parsed?.portable).toBeUndefined();
  });

  it('拒绝非 HTTPS、跨源、裸 IP、缺失校验和与非法版本号', () => {
    expect(parseUpdateManifest(manifest(), 'not-a-url')).toBeNull();
    expect(
      parseUpdateManifest(manifest(), 'http://updates.example.com/updates/latest.json'),
    ).toBeNull();
    expect(
      parseUpdateManifest(
        manifest({
          installer: {
            ...(manifest().installer as Record<string, unknown>),
            url: 'https://evil.example/updates/files/x.exe',
          },
        }),
        FEED_URL,
      ),
    ).toBeNull();
    expect(
      parseUpdateManifest(
        manifest({
          installer: {
            ...(manifest().installer as Record<string, unknown>),
            url: 'http://192.0.2.1/x.exe',
          },
        }),
        FEED_URL,
      ),
    ).toBeNull();
    expect(
      parseUpdateManifest(
        manifest({
          installer: {
            ...(manifest().installer as Record<string, unknown>),
            sha256: 'xyz',
          },
        }),
        FEED_URL,
      ),
    ).toBeNull();
    expect(
      parseUpdateManifest(
        manifest({
          installer: { ...(manifest().installer as Record<string, unknown>), size: -1 },
        }),
        FEED_URL,
      ),
    ).toBeNull();
    expect(
      parseUpdateManifest(
        manifest({
          installer: {
            ...(manifest().installer as Record<string, unknown>),
            url: 'https://192.0.2.1/x.exe',
          },
        }),
        FEED_URL,
      ),
    ).toBeNull();
    expect(
      parseUpdateManifest(
        manifest({
          installer: {
            ...(manifest().installer as Record<string, unknown>),
            url: '/updates/files/relative.exe',
          },
        }),
        FEED_URL,
      ),
    ).toBeNull();
    expect(parseUpdateManifest(manifest(), 'http://127.0.0.1:8080/latest.json')).toBeNull();
    expect(parseUpdateManifest(manifest({ version: 'latest' }), FEED_URL)).toBeNull();
    expect(parseUpdateManifest(manifest({ installer: null }), FEED_URL)).toBeNull();
    expect(parseUpdateManifest('not-an-object', FEED_URL)).toBeNull();
    expect(parseUpdateManifest(manifest({ signature: undefined }), FEED_URL)).toBeNull();
    expect(parseUpdateManifest(manifest({ signature: 'not-base64' }), FEED_URL)).toBeNull();
    expect(parseUpdateManifest(manifest({ signature: 'AAAA' }), FEED_URL)).toBeNull();
    expect(parseUpdateManifest(manifest({ notes: 'x'.repeat(20_001) }), FEED_URL)).toBeNull();
  });

  it('生成与 Rust 端一致的规范化签名载荷', () => {
    const payload = new TextDecoder().decode(
      updateManifestSigningPayload({
        version: '2.0.0',
        releasedAt: '2026-12-19T10:00:00.000Z',
        notes: 'abc',
        installer: {
          name: 'setup.exe',
          url: 'https://updates.example.com/updates/files/setup.exe',
          size: 100,
          sha256: 'a'.repeat(64),
        },
      }),
    );
    expect(payload).toBe(
      `MDLEAF-UPDATE-V1\nversion:5:2.0.0\nreleasedAt:24:2026-12-19T10:00:00.000Z\nnotes:3:abc\ninstaller.name:9:setup.exe\ninstaller.url:51:https://updates.example.com/updates/files/setup.exe\ninstaller.size:3:100\ninstaller.sha256:64:${'a'.repeat(64)}\n`,
    );
  });

  it('忽略不合法的可选便携版条目', () => {
    const parsed = parseUpdateManifest(
      manifest({
        portable: {
          name: 'mdleaf.exe',
          url: 'https://evil.example/mdleaf.exe',
          size: 1,
          sha256: PORTABLE_SHA,
        },
      }),
      FEED_URL,
    );
    expect(parsed?.installer.name).toBe('Mdleaf_1.1.20_x64-setup.exe');
    expect(parsed?.portable).toBeUndefined();
  });
});

describe('更新说明格式化', () => {
  it('把 Markdown 转成安全的纯文本', () => {
    const text = formatReleaseNotes(
      '### 修复与优化\n\n- **分栏滚动**：对齐锚点\n- 使用 `pnpm build` 发布\n\n\n[详情](https://example.com)',
    );
    expect(text).toBe(
      '修复与优化\n\n• 分栏滚动：对齐锚点\n• 使用 pnpm build 发布\n\n详情 (https://example.com)',
    );
  });

  it('把更新说明解析为标题、段落与列表块', () => {
    expect(
      parseReleaseNotes(
        '首个正式版本说明\n\n### 更新与发布\n\n- **版本更新检查**：支持检查\n- 使用 `pnpm build` 发布\n\n收尾段落',
      ),
    ).toEqual([
      { kind: 'paragraph', text: '首个正式版本说明' },
      { kind: 'heading', text: '更新与发布' },
      {
        kind: 'list',
        items: ['**版本更新检查**：支持检查', '使用 `pnpm build` 发布'],
      },
      { kind: 'paragraph', text: '收尾段落' },
    ]);
  });
});

describe('更新检查控制器', () => {
  it('未配置更新源时返回 unconfigured 且不发请求', async () => {
    const fetchImpl = vi.fn<UpdateFetch>();
    const manager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: '',
      fetchImpl,
      storage: memoryStorage(),
    });
    const result = await manager.check();
    expect(result).toEqual({ status: 'unconfigured', currentVersion: '1.1.19' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(manager.shouldAutoCheck()).toBe(false);
  });

  it('发现新版本时保存清单并支持忽略与跨会话恢复', async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn<UpdateFetch>(async () => jsonResponse(await signedManifest()));
    const now = 1_000_000;
    const manager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl,
      storage,
      now: () => now,
      publicKey: TEST_PUBLIC_KEY_PEM,
    });

    expect(manager.shouldAutoCheck()).toBe(true);
    const result = await manager.check();
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.manifest.version).toBe('1.1.20');
      expect(result.checkedAt).toBe(now);
    }
    expect(fetchImpl).toHaveBeenCalledWith(
      FEED_URL,
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
    expect(manager.getAvailableUpdate()?.version).toBe('1.1.20');
    expect(manager.lastCheckedAt()).toBe(now);
    expect(manager.shouldAutoCheck(now)).toBe(false);
    expect(manager.shouldAutoCheck(now + UPDATE_CHECK_INTERVAL_MS - 1)).toBe(false);
    expect(manager.shouldAutoCheck(now + UPDATE_CHECK_INTERVAL_MS)).toBe(true);
    expect(manager.isDismissed('1.1.20')).toBe(false);

    manager.dismiss('1.1.20');
    expect(manager.isDismissed('1.1.20')).toBe(true);
    expect(manager.isDismissed('bad')).toBe(false);

    // 清单不跨会话持久化：重启后必须重新请求并验签，不能直接信任本地存储里的内容
    expect(storage.data.get('mdleaf.update.v1')).not.toContain('signature');
    const restored = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      storage,
      now: () => now,
    });
    expect(restored.getAvailableUpdate()).toBeNull();
    expect(restored.getManifest()).toBeNull();
    expect(restored.isDismissed('1.1.20')).toBe(true);
    expect(restored.shouldAutoCheck(now)).toBe(false);
  });

  it('远端版本不高于当前版本时返回 up-to-date', async () => {
    const manager = createUpdateManager({
      currentVersion: '1.1.20',
      feedUrl: FEED_URL,
      fetchImpl: async () => jsonResponse(await signedManifest({ version: '1.1.20' })),
      storage: memoryStorage(),
      publicKey: TEST_PUBLIC_KEY_PEM,
    });
    const result = await manager.check();
    expect(result.status).toBe('up-to-date');
    expect(manager.getAvailableUpdate()).toBeNull();
  });

  it('处理 HTTP 错误、无效 JSON、网络错误与超时', async () => {
    const storage = memoryStorage();
    const httpError = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl: async () => jsonResponse({}, 503),
      storage,
    });
    expect(await httpError.check()).toEqual({
      status: 'error',
      currentVersion: '1.1.19',
      error: 'http_503',
    });

    const invalidJson = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl: async () => new Response('{oops', { status: 200 }),
      storage,
    });
    expect(await invalidJson.check()).toEqual({
      status: 'error',
      currentVersion: '1.1.19',
      error: 'invalid_response',
    });

    const network = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl: async () => {
        throw new Error('offline');
      },
      storage,
    });
    expect(await network.check()).toEqual({
      status: 'error',
      currentVersion: '1.1.19',
      error: 'network',
    });

    const timeout = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      timeoutMs: 5,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
      storage,
    });
    expect(await timeout.check()).toEqual({
      status: 'error',
      currentVersion: '1.1.19',
      error: 'timeout',
    });
  });

  it('本地存储损坏时回退到初始状态', async () => {
    const storage = memoryStorage({ 'mdleaf.update.v1': '{broken' });
    const manager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      storage,
      fetchImpl: async () => jsonResponse(await signedManifest()),
      publicKey: TEST_PUBLIC_KEY_PEM,
    });
    expect(manager.lastCheckedAt()).toBe(0);
    expect(manager.getManifest()).toBeNull();
    expect(manager.shouldAutoCheck()).toBe(true);
    const result = await manager.check();
    expect(result.status).toBe('available');
  });

  it('拒绝被篡改或未通过验签的更新清单', async () => {
    const signed = (await signedManifest()) as Record<string, unknown>;
    const tampered = { ...signed, notes: '被篡改的更新说明' };
    const tamperedManager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl: async () => jsonResponse(tampered),
      storage: memoryStorage(),
      publicKey: TEST_PUBLIC_KEY_PEM,
    });
    expect(await tamperedManager.check()).toEqual({
      status: 'error',
      currentVersion: '1.1.19',
      error: 'invalid_response',
    });
    expect(tamperedManager.getAvailableUpdate()).toBeNull();

    const unsigned = manifest({ signature: undefined });
    const unsignedManager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl: async () => jsonResponse(unsigned),
      storage: memoryStorage(),
      publicKey: TEST_PUBLIC_KEY_PEM,
    });
    expect((await unsignedManager.check()).status).toBe('error');

    const noKeyManager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl: async () => jsonResponse(await signedManifest()),
      storage: memoryStorage(),
      publicKey: '',
    });
    expect((await noKeyManager.check()).status).toBe('error');
  });

  it('持久化状态忽略旧版本遗留的清单字段', () => {
    const stored = memoryStorage({
      'mdleaf.update.v1': JSON.stringify({
        lastCheckedAt: 123,
        dismissedVersion: '1.1.20',
        manifest: manifest({ version: 'bad' }),
      }),
    });
    const manager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      storage: stored,
    });
    expect(manager.getManifest()).toBeNull();
    expect(manager.lastCheckedAt()).toBe(123);
    expect(manager.isDismissed('1.1.20')).toBe(true);
  });
});
