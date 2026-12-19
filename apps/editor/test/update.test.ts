import { describe, expect, it, vi } from 'vitest';
import {
  compareVersions,
  createUpdateManager,
  formatReleaseNotes,
  isNewerVersion,
  parseUpdateManifest,
  UPDATE_CHECK_INTERVAL_MS,
  type UpdateFetch,
  type UpdateStorage,
} from '../src/update.js';

const FEED_URL = 'https://mdleaf.xinstarky.cn/updates/latest.json';
const INSTALLER_SHA = 'a'.repeat(64);
const PORTABLE_SHA = 'b'.repeat(64);

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: '1.1.20',
    releasedAt: '2026-12-19T10:00:00.000Z',
    notes: '### 更新\n\n- **修复**：测试说明',
    installer: {
      name: 'Mdleaf_1.1.20_x64-setup.exe',
      url: 'https://mdleaf.xinstarky.cn/updates/files/Mdleaf_1.1.20_x64-setup.exe',
      size: 12_345_678,
      sha256: INSTALLER_SHA,
    },
    portable: {
      name: 'mdleaf-1.1.20.exe',
      url: 'https://mdleaf.xinstarky.cn/updates/files/mdleaf-1.1.20.exe',
      size: 12_000_000,
      sha256: PORTABLE_SHA,
    },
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
      parseUpdateManifest(manifest(), 'http://mdleaf.xinstarky.cn/updates/latest.json'),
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
            url: 'http://154.9.253.37/x.exe',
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
    expect(parseUpdateManifest(manifest({ version: 'latest' }), FEED_URL)).toBeNull();
    expect(parseUpdateManifest(manifest({ installer: null }), FEED_URL)).toBeNull();
    expect(parseUpdateManifest('not-an-object', FEED_URL)).toBeNull();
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
      '### 修复与优化\n\n- **分栏滚动**：对齐锚点\n- 使用 `pnpm ship` 发布\n\n\n[详情](https://example.com)',
    );
    expect(text).toBe(
      '修复与优化\n\n• 分栏滚动：对齐锚点\n• 使用 pnpm ship 发布\n\n详情 (https://example.com)',
    );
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
    const fetchImpl = vi.fn<UpdateFetch>(async () => jsonResponse(manifest()));
    const now = 1_000_000;
    const manager = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      fetchImpl,
      storage,
      now: () => now,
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

    const restored = createUpdateManager({
      currentVersion: '1.1.19',
      feedUrl: FEED_URL,
      storage,
      now: () => now,
    });
    expect(restored.getAvailableUpdate()?.version).toBe('1.1.20');
    expect(restored.isDismissed('1.1.20')).toBe(true);
    expect(restored.shouldAutoCheck(now)).toBe(false);
  });

  it('远端版本不高于当前版本时返回 up-to-date', async () => {
    const manager = createUpdateManager({
      currentVersion: '1.1.20',
      feedUrl: FEED_URL,
      fetchImpl: async () => jsonResponse(manifest({ version: '1.1.20' })),
      storage: memoryStorage(),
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
      fetchImpl: async () => jsonResponse(manifest()),
    });
    expect(manager.lastCheckedAt()).toBe(0);
    expect(manager.getManifest()).toBeNull();
    expect(manager.shouldAutoCheck()).toBe(true);
    const result = await manager.check();
    expect(result.status).toBe('available');
  });

  it('持久化清单会按当前更新源重新校验', () => {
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
