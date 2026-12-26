import { expect, test } from '@playwright/test';
import { ensureEditorReady } from './helpers.js';
import { signTestUpdateManifest } from './update-signing.js';

function updateFeed(origin: string, version: string, notes: string): string {
  return JSON.stringify(
    signTestUpdateManifest({
      version,
      releasedAt: '2026-12-19T10:00:00.000Z',
      notes,
      installer: {
        name: `Mdleaf_${version}_x64-setup.exe`,
        url: `${origin}/updates/files/Mdleaf_${version}_x64-setup.exe`,
        size: 12 * 1024 * 1024,
        sha256: 'a'.repeat(64),
      },
      portable: {
        name: `mdleaf-${version}.exe`,
        url: `${origin}/updates/files/mdleaf-${version}.exe`,
        size: 11 * 1024 * 1024,
        sha256: 'b'.repeat(64),
      },
    }),
  );
}

test('自动检查发现新版本时显示横幅，可忽略并在设置中查看更新说明', async ({ page }) => {
  await page.addInitScript(() => {
    const opened: string[] = [];
    (window as unknown as { __openedUrls?: string[] }).__openedUrls = opened;
    window.open = ((url: string | URL | undefined) => {
      if (url !== undefined) opened.push(String(url));
      return null;
    }) as typeof window.open;
  });
  let feedOrigin = '';
  await page.route('**/updates/latest.json', (route) => {
    feedOrigin = new URL(route.request().url()).origin;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: updateFeed(feedOrigin, '999.0.0', '### 新功能\n\n- **更新检查**：支持更新说明展示'),
    });
  });
  await page.goto('/');
  await ensureEditorReady(page);

  const banner = page.locator('#update-banner');
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#update-banner-text')).toHaveText('发现新版本 v999.0.0');

  await page.locator('#update-banner-ignore').click();
  await expect(banner).toBeHidden();

  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-settings-tab="update"]').click();
  const panel = dialog.locator('[data-settings-panel="update"]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('#update-current-version')).toContainText('当前版本：v');
  await expect(panel.locator('#update-status-note')).toHaveText('发现新版本 v999.0.0');
  await expect(panel.locator('#update-download')).toBeVisible();
  await expect(panel.locator('#update-portable')).toBeVisible();
  await expect(panel.locator('#update-notes')).toContainText('更新检查：支持更新说明展示');

  await panel.locator('#update-download').click();
  await panel.locator('#update-portable').click();
  const opened = await page.evaluate(
    () => (window as unknown as { __openedUrls?: string[] }).__openedUrls ?? [],
  );
  expect(opened).toEqual([
    `${feedOrigin}/updates/files/Mdleaf_999.0.0_x64-setup.exe`,
    `${feedOrigin}/updates/files/mdleaf-999.0.0.exe`,
  ]);
});

test('手动检查更新可显示已是最新版本，并可关闭自动检查', async ({ page }) => {
  await page.route('**/updates/latest.json', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: updateFeed(new URL(route.request().url()).origin, '0.0.1', '- 示例更新说明'),
    }),
  );
  await page.addInitScript(() => {
    localStorage.setItem(
      'mdleaf.update.v1',
      JSON.stringify({ lastCheckedAt: Date.now(), dismissedVersion: '', manifest: null }),
    );
  });
  await page.goto('/');
  await ensureEditorReady(page);

  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-settings-tab="update"]').click();
  const panel = dialog.locator('[data-settings-panel="update"]');

  await panel.locator('#update-check').click();
  await expect(panel.locator('#update-status-note')).toHaveText('已是最新版本');
  await expect(panel.locator('#update-download')).toBeHidden();

  const toggle = panel.locator('[data-setting="checkUpdates"]');
  await expect(toggle).toBeChecked();
  await panel.locator('label.switch-row:has([data-setting="checkUpdates"])').click();
  await expect(toggle).not.toBeChecked();
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('mdleaf.settings.v2') ?? '{}'),
  );
  expect((saved as { checkUpdates?: boolean }).checkUpdates).toBe(false);
});

test('检查更新失败时显示原因与排查建议，且不重复提示', async ({ page }) => {
  await page.route('**/updates/latest.json', (route) => route.abort('failed'));
  await page.addInitScript(() => {
    localStorage.setItem(
      'mdleaf.update.v1',
      JSON.stringify({ lastCheckedAt: Date.now(), dismissedVersion: '', manifest: null }),
    );
  });
  await page.goto('/');
  await ensureEditorReady(page);

  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-settings-tab="update"]').click();
  const panel = dialog.locator('[data-settings-panel="update"]');

  await panel.locator('#update-check').click();
  await expect(panel.locator('#update-status-note')).toHaveText('检查更新失败');
  await expect(panel.locator('#update-message')).toHaveText(
    '无法连接更新服务，请检查网络或代理设置',
  );
  await expect(panel.locator('#update-message')).toHaveAttribute('data-tone', 'error');
  await expect(page.locator('#toasts')).not.toContainText('检查更新失败');
});

test('桌面端可在应用内下载、校验并覆盖更新，不打开外部网站', async ({ page }) => {
  const feedOrigin = 'https://updates.e2e.invalid';
  const feedBody = updateFeed(feedOrigin, '999.0.0', '- 应用内更新测试');
  await page.addInitScript((body) => {
    const listeners = new Map<string, Array<(event: { payload: unknown }) => void>>();
    const calls: Array<{ command: string; args: Record<string, unknown> | undefined }> = [];
    const opened: string[] = [];
    let nativePolls = 0;
    (window as unknown as { __updateCalls?: typeof calls }).__updateCalls = calls;
    (window as unknown as { __openedUrls?: string[] }).__openedUrls = opened;
    window.open = ((url: string | URL | undefined) => {
      if (url !== undefined) opened.push(String(url));
      return null;
    }) as typeof window.open;
    const emit = (name: string, payload: unknown): void => {
      for (const handler of listeners.get(name) ?? []) handler({ payload });
    };
    const invoke = async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
      calls.push({ command, args });
      if (command === 'start_native_http') return 'update-feed-job';
      if (command === 'poll_native_http') {
        nativePolls += 1;
        if (nativePolls === 1) {
          return {
            state: 'streaming',
            status: 200,
            content_type: 'application/json',
            chunk: body,
          };
        }
        return { state: 'completed', status: 200, chunk: '' };
      }
      if (command === 'release_native_http') return true;
      if (command === 'update_target_mode') return 'portable';
      if (command === 'download_update') {
        const total = Number(args?.size ?? 0);
        emit('update-progress', { downloaded: Math.floor(total / 2), total });
        emit('update-progress', { downloaded: total, total });
        return null;
      }
      return null;
    };
    (window as unknown as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke },
      event: {
        listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
          const list = listeners.get(name) ?? [];
          list.push(handler);
          listeners.set(name, list);
          return () => {};
        },
      },
      window: {
        getCurrentWindow: () => ({
          minimize: async () => {},
          toggleMaximize: async () => {},
          isMaximized: async () => false,
          setFullscreen: async () => {},
          isFullscreen: async () => false,
          setAlwaysOnTop: async () => {},
          setTheme: async () => {},
          theme: async () => null,
          onThemeChanged: async () => {},
          onResized: async () => {},
        }),
      },
    };
  }, feedBody);
  await page.goto('/');
  await ensureEditorReady(page);

  const banner = page.locator('#update-banner');
  await expect(banner).toBeVisible({ timeout: 10_000 });
  const bannerDownload = page.locator('#update-banner-download');
  await expect(bannerDownload).toHaveText('立即更新');

  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-settings-tab="update"]').click();
  const panel = dialog.locator('[data-settings-panel="update"]');
  await expect(panel.locator('#update-install')).toBeVisible();
  await expect(panel.locator('#update-download')).toBeHidden();
  await expect(panel.locator('#update-portable')).toBeHidden();

  await panel.locator('#update-install').click();
  await expect(panel.locator('#update-progress')).toBeVisible();
  await expect(panel.locator('#update-progress-text')).toHaveText('正在安装更新，应用即将重启…');

  const calls = await page.evaluate(
    () =>
      (
        window as unknown as {
          __updateCalls?: Array<{ command: string; args?: Record<string, unknown> }>;
        }
      ).__updateCalls ?? [],
  );
  const commands = calls.map((call) => call.command);
  expect(commands).toContain('update_target_mode');
  expect(commands).toContain('install_update');
  expect(commands.indexOf('download_update')).toBeLessThan(commands.indexOf('install_update'));
  expect(commands.indexOf('install_update')).toBeLessThan(commands.indexOf('quit_app'));
  const download = calls.find((call) => call.command === 'download_update');
  expect(download?.args).toEqual({
    url: `${feedOrigin}/updates/files/mdleaf-999.0.0.exe`,
    size: 11 * 1024 * 1024,
    sha256: 'b'.repeat(64),
  });
  expect(calls.find((call) => call.command === 'install_update')?.args).toEqual({
    kind: 'portable',
  });
  const opened = await page.evaluate(
    () => (window as unknown as { __openedUrls?: string[] }).__openedUrls ?? [],
  );
  expect(opened).toEqual([]);
});
