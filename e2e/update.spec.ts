import { expect, test } from '@playwright/test';
import { ensureTrialStarted } from './helpers.js';

function updateFeed(origin: string, version: string, notes: string): string {
  return JSON.stringify({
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
  });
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
  await ensureTrialStarted(page);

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
  await ensureTrialStarted(page);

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
  await ensureTrialStarted(page);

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
