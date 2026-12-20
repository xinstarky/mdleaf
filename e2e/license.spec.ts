import { expect, type Page, test } from '@playwright/test';

async function seedTrial(page: Page, daysAgo: number): Promise<void> {
  await page.addInitScript((elapsedDays: number) => {
    const now = Date.now();
    localStorage.setItem(
      'mdleaf.license.v1',
      JSON.stringify({
        firstRunAt: now - elapsedDays * 86_400_000,
        lastSeenAt: now,
        deviceId: 'e2e-device',
      }),
    );
  }, daysAgo);
}

test('试用到期后显示只读横幅，拦截编辑、新建与保存，并在许可面板显示已结束', async ({ page }) => {
  await seedTrial(page, 15);
  await page.goto('/');
  const editor = page.locator('.cm-content');
  await expect(editor).toBeVisible();

  await expect(page.locator('#license-banner')).toBeVisible();
  await expect(page.locator('#license-banner-text')).toHaveText('试用已结束，当前为只读模式');
  await expect(editor).toHaveAttribute('contenteditable', 'false');

  const before = await editor.textContent();
  await editor.click();
  await page.keyboard.type('SHOULD-NOT-APPEAR');
  await expect(editor).not.toContainText('SHOULD-NOT-APPEAR');
  expect(await editor.textContent()).toBe(before);

  const tabCount = await page.locator('#tabbar .tab').count();
  const confirm = page.locator('#confirm-dialog');
  await page.locator('[data-new-tab]').click();
  await expect(confirm).toBeVisible();
  await expect(confirm.locator('#confirm-title')).toHaveText('需要激活许可');
  await expect(confirm.locator('#confirm-message')).toHaveText('试用已结束，请激活后继续使用');
  await expect(confirm.locator('#confirm-ok')).toHaveText('打开设置');
  await expect(page.locator('#tabbar .tab')).toHaveCount(tabCount);

  // 取消不打开设置，tab 数量不变
  await confirm.locator('#confirm-cancel').click();
  await expect(confirm).toBeHidden();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await expect(page.locator('#tabbar .tab')).toHaveCount(tabCount);

  // 确认后打开设置并激活许可分类
  await page.locator('[data-new-tab]').click();
  await expect(confirm).toBeVisible();
  await confirm.locator('#confirm-ok').click();
  await expect(confirm).toBeHidden();
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-settings-panel="license"]')).toBeVisible();
  await dialog.locator('.sheet-foot button[value="close"]').click();
  await expect(dialog).toBeHidden();

  await page.locator('#save-state').click();
  await expect(confirm).toBeVisible();
  await expect(confirm.locator('#confirm-message')).toHaveText('试用已结束，请激活后继续使用');
  await confirm.locator('#confirm-cancel').click();
  await expect(confirm).toBeHidden();

  await page.locator('#license-banner-activate').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-settings-panel="license"]')).toBeVisible();
  await expect(dialog.locator('#license-status-text')).toHaveText('试用已结束');
  await expect(dialog.locator('#license-activate')).toBeVisible();
});

test('试用期内不显示横幅，可正常编辑并在许可面板显示剩余天数', async ({ page }) => {
  await seedTrial(page, 2);
  await page.goto('/');
  const editor = page.locator('.cm-content');
  await expect(editor).toBeVisible();
  await expect(page.locator('#license-banner')).toBeHidden();
  await expect(editor).not.toHaveAttribute('contenteditable', 'false');

  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('# 试用中');
  await expect(page.locator('#preview h1')).toContainText('试用中');

  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-settings-tab="license"]').click();
  await expect(dialog.locator('[data-settings-panel="license"]')).toBeVisible();
  await expect(dialog.locator('#license-status-text')).toHaveText('试用中 · 剩余 12 天');
});

test('许可表单校验授权码格式，并显示服务端返回的错误码文案', async ({ page }) => {
  await seedTrial(page, 1);
  await page.goto('/');
  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-settings-tab="license"]').click();

  await dialog.locator('#license-email').fill('not-an-email');
  await dialog.locator('#license-key').fill('mdlf-xxxx');
  await dialog.locator('#license-activate').click();
  await expect(dialog.locator('#license-message')).toHaveText('请输入正确的邮箱');

  await page.route('**/api/license/activate', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
        },
      });
      return;
    }
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ code: 'invalid_license' }),
    });
  });

  await dialog.locator('#license-email').fill('user@example.com');
  await dialog.locator('#license-key').fill('mdlf-abcd-efgh-jklm-npqr');
  await expect(dialog.locator('#license-key')).toHaveValue('MDLF-ABCD-EFGH-JKLM-NPQR');
  await dialog.locator('#license-activate').click();
  await expect(dialog.locator('#license-message')).toHaveText('授权码或邮箱不正确');
  await expect(dialog.locator('#license-activate')).toBeEnabled();
  await expect(dialog.locator('#license-status-text')).toHaveText('试用中 · 剩余 13 天');

  // 红色错误提示不自动消失，但切换设置分类再切回许可页后应已清除
  await dialog.locator('[data-settings-tab="general"]').click();
  await expect(dialog.locator('[data-settings-panel="general"]')).toBeVisible();
  await dialog.locator('[data-settings-tab="license"]').click();
  await expect(dialog.locator('[data-settings-panel="license"]')).toBeVisible();
  await expect(dialog.locator('#license-message')).toBeHidden();
});

test('全新环境首次打开显示试用对话框，拒绝 Esc 关闭，同意后开始 14 天试用', async ({ page }) => {
  await page.goto('/');
  const dialog = page.locator('#trial-dialog');
  const editor = page.locator('.cm-content');
  await expect(editor).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  await expect(dialog.locator('#trial-dialog-title')).toHaveText('欢迎使用 Mdleaf');

  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  await page.locator('#trial-accept').click();
  await expect(dialog).toBeHidden();
  await expect(editor).not.toHaveAttribute('contenteditable', 'false');
  await expect(page.locator('#license-banner')).toBeHidden();

  await page.keyboard.press('Control+,');
  const settings = page.locator('#settings-dialog');
  await expect(settings).toBeVisible();
  await settings.locator('[data-settings-tab="license"]').click();
  await expect(settings.locator('#license-status-text')).toHaveText('试用中 · 剩余 14 天');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  const firstRunAt = await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('mdleaf.license.v1') ?? '{}') as {
      firstRunAt?: number;
    };
    return saved.firstRunAt ?? 0;
  });
  expect(firstRunAt).toBeGreaterThan(0);

  await page.reload();
  await expect(editor).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('首次打开点击输入授权码激活会打开许可设置，关闭设置后试用对话框仍保留', async ({ page }) => {
  await page.goto('/');
  const dialog = page.locator('#trial-dialog');
  await expect(dialog).toBeVisible();

  await page.locator('#trial-activate').click();
  const settings = page.locator('#settings-dialog');
  await expect(settings).toBeVisible();
  await expect(settings.locator('[data-settings-panel="license"]')).toBeVisible();

  await settings.locator('.sheet-foot button[value="close"]').click();
  await expect(settings).toBeHidden();
  await expect(dialog).toBeVisible();
});
