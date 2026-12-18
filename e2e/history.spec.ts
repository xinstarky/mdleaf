import { expect, type Page, test } from '@playwright/test';
import { ensureTrialStarted } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  await expect(page.locator('.cm-content')).toBeVisible();
});

async function openHistoryFromMenu(page: Page): Promise<void> {
  await page.locator('.menu-trigger').first().click();
  await page.locator('[data-menu-id="history"]').click();
  await expect(page.locator('#history-dialog')).toBeVisible();
}

async function replaceEditorContent(page: Page, text: string): Promise<void> {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(text);
}

test('编辑后立即打开历史版本即可看到当前版本，再次编辑后版本增加', async ({ page }) => {
  await replaceEditorContent(page, '# 历史测试\n\n第一版');

  // 不等待 30 秒自动快照，立即通过菜单打开历史版本
  await openHistoryFromMenu(page);

  const meta = page.locator('#history-meta');
  const items = page.locator('#history-list .history-item');
  await expect(meta).toHaveText(/未命名\.md · [1-9]\d* 个版本/u);
  await expect(items.first()).toBeVisible();
  const firstCount = await items.count();
  expect(firstCount).toBeGreaterThanOrEqual(1);
  await expect(page.locator('#history-preview')).toContainText('第一版');

  await page.locator('#history-close').click();
  await expect(page.locator('#history-dialog')).toBeHidden();

  await replaceEditorContent(page, '# 历史测试\n\n第二版');
  await openHistoryFromMenu(page);

  await expect
    .poll(async () => {
      const match = /· (\d+) 个版本/u.exec((await meta.textContent()) ?? '');
      return match === null ? 0 : Number(match[1]);
    })
    .toBeGreaterThan(firstCount);
  await expect.poll(async () => items.count()).toBeGreaterThan(firstCount);
  await expect(page.locator('#history-preview')).toContainText('第二版');
});
