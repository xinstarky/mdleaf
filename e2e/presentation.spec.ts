import { expect, test } from '@playwright/test';
import { ensureTrialStarted } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  await expect(page.locator('.cm-content')).toBeVisible();
});

test('演示模式渲染数学公式与表格', async ({ page }) => {
  const markdown = [
    '# 演示公式',
    '',
    '行内公式 $E=mc^2$ 与表格：',
    '',
    '$$',
    '\\int_0^1 x^2 dx',
    '$$',
    '',
    '| 名称 | 值 |',
    '| --- | --- |',
    '| Alpha | 1 |',
  ].join('\n');

  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(markdown);
  await expect(page.locator('#preview .katex')).toHaveCount(2);

  await page.keyboard.press('Control+Shift+P');
  const input = page.locator('#command-input');
  await expect(input).toBeVisible();
  await input.fill('演示');
  await page.keyboard.press('Enter');

  await expect(page.locator('#presentation')).toBeVisible();
  const slide = page.locator('#presentation-slide');
  await expect(slide.locator('.katex')).toHaveCount(2);
  const table = slide.locator('.table-wrap table');
  await expect(table).toBeVisible();
  await expect(table.locator('thead th')).toHaveText(['名称', '值']);
  await expect(table.locator('tbody td')).toHaveText(['Alpha', '1']);
});
