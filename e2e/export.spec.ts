import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { ensureEditorReady } from './helpers.js';

async function writeSample(page: Page): Promise<void> {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(
    [
      '# 导出验证',
      '',
      '这是一段用于**导出**测试的正文。',
      '',
      '## 第二节',
      '',
      '- 条目一',
      '- 条目二',
      '',
    ].join('\n'),
  );
  await expect(page.locator('#preview h1')).toContainText('导出验证');
}

async function runPaletteCommand(page: Page, query: string): Promise<void> {
  await page.keyboard.press('Control+Shift+P');
  const input = page.locator('#command-input');
  await expect(input).toBeVisible();
  await input.fill(query);
  await expect(page.locator('.command-row').first()).toBeVisible();
  await page.keyboard.press('Enter');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ensureEditorReady(page);
  await writeSample(page);
});

test('命令面板导出 DOCX：生成含正文的 OOXML 压缩包', async ({ page }) => {
  const download = page.waitForEvent('download', { timeout: 20_000 });
  await runPaletteCommand(page, 'docx');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.docx$/u);

  const target = join(tmpdir(), 'mdleaf-e2e-export.docx');
  await file.saveAs(target);
  const bytes = readFileSync(target);
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004');
  const text = bytes.toString('latin1');
  expect(text).toContain('word/document.xml');
  expect(text).toContain('word/styles.xml');
  await expect(page.locator('#preview h1')).toContainText('导出验证');
});

test('命令面板导出 EPUB：生成含 mimetype 与 container.xml 的 EPUB 3 包', async ({ page }) => {
  const download = page.waitForEvent('download', { timeout: 20_000 });
  await runPaletteCommand(page, 'epub');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.epub$/u);

  const target = join(tmpdir(), 'mdleaf-e2e-export.epub');
  await file.saveAs(target);
  const bytes = readFileSync(target);
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004');
  const text = bytes.toString('latin1');
  expect(text).toContain('mimetype');
  expect(text).toContain('application/epub+zip');
  expect(text).toContain('META-INF/container.xml');
});

test('导出主题 HTML：应用模板、纸张、目录与页眉页脚选项', async ({ page }) => {
  await runPaletteCommand(page, 'theme html');
  const dialog = page.locator('#export-theme-dialog');
  await expect(dialog).toBeVisible();

  await dialog.locator('#export-theme-select').selectOption('paper');
  await dialog.locator('#export-theme-paper').selectOption('a5');
  await dialog.locator('#export-theme-toc').check();
  await dialog.locator('#export-theme-header').fill('测试页眉');
  await dialog.locator('#export-theme-footer').fill('测试页脚');

  const download = page.waitForEvent('download', { timeout: 20_000 });
  await dialog.locator('#export-theme-run').click();
  await expect(dialog).toBeHidden();
  const file = await download;
  const target = join(tmpdir(), 'mdleaf-e2e-themed.html');
  await file.saveAs(target);
  const html = readFileSync(target, 'utf8');

  expect(html).toContain('#f6f1e7');
  expect(html).toContain('@page{size:A5 portrait');
  expect(html).toContain('<header class="export-header">测试页眉</header>');
  expect(html).toContain('<footer class="export-footer">测试页脚</footer>');
  expect(html).toContain('<nav class="export-toc">');
  expect(html).toContain('href="#');
  expect(html).toContain('导出验证');
});
