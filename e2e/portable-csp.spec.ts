import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { ensureTrialStarted } from './helpers.js';

/**
 * 这四条用例守住的是「恶意 .md 能否在用户机器上执行脚本」这条链路。
 * 关键点：`<script>` 标签本身不会执行（预览走 <template>.innerHTML 片段解析），
 * 可用的是内联事件处理器属性，所以防线是 CSP 的 script-src，而不是过滤 <script>。
 */
const here = dirname(fileURLToPath(import.meta.url));
const PORTABLE_FILE = join(here, '../apps/editor/dist/mdleaf-portable.html');
const PORTABLE = pathToFileURL(PORTABLE_FILE).href;
/**
 * 属性值必须加引号：CommonMark 的原始 HTML 语法不接受 `onerror=a=b` 这种
 * 第二个等号的裸值，写成那样内核会整段转义，测试就测不到 CSP 而是测到语法。
 */
const PAYLOAD = '<img src="x" onerror="window.__pwned=1">';

const editor = (page: import('@playwright/test').Page) => page.locator('.cm-content');

/**
 * 整段插入而不是逐键敲：CodeMirror 的引号自动配对会把 `onerror="…"` 变成
 * `onerror="…"…`，载荷形状一变，测的就不是同一条链路了。
 */
async function typeMarkdown(page: import('@playwright/test').Page, lines: string[]): Promise<void> {
  await editor(page).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(`${lines.join('\n')}\n`);
}

/** 打开视图菜单里的「允许原始 HTML」，并选择确认或取消。 */
async function toggleAllowHtml(
  page: import('@playwright/test').Page,
  accept: boolean,
): Promise<{ asked: boolean; checked: string | null; heading: string | null }> {
  await page.locator('.menu-trigger').nth(3).click();
  await page.locator('[data-menu-id="allow-html"]').click();
  const dialog = page.locator('#confirm-dialog');
  const asked = await dialog
    .waitFor({ state: 'visible', timeout: 2500 })
    .then(() => true)
    .catch(() => false);
  const heading = asked ? await page.locator('#confirm-title').textContent() : null;
  if (asked) {
    await page.locator(accept ? '#confirm-ok' : '#confirm-cancel').click();
    await dialog.waitFor({ state: 'hidden', timeout: 2500 }).catch(() => undefined);
  }
  return {
    asked,
    heading,
    checked: await page.locator('[data-menu-id="allow-html"]').getAttribute('aria-checked'),
  };
}

async function pwned(page: import('@playwright/test').Page): Promise<unknown> {
  return page.evaluate(() => (globalThis as { __pwned?: unknown }).__pwned);
}

async function expectPwned(page: import('@playwright/test').Page): Promise<void> {
  await expect.poll(() => pwned(page), { timeout: 10_000 }).toBe(1);
}

async function expectNotPwned(page: import('@playwright/test').Page): Promise<void> {
  await page.waitForTimeout(1500);
  expect(await pwned(page)).toBeUndefined();
}

test('开启原始 HTML 需二次确认，取消后开关与存储都不变', async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  await expect(editor(page)).toBeVisible();

  const cancelled = await toggleAllowHtml(page, false);
  expect(cancelled.asked).toBe(true);
  expect(cancelled.heading).toBe('允许原始 HTML');
  expect(cancelled.checked).toBe('false');
  // 取消不能留下任何写入痕迹
  const stored = await page.evaluate(
    () => JSON.parse(localStorage.getItem('mdleaf.settings.v2') ?? '{}') as { allowHtml?: boolean },
  );
  expect(stored.allowHtml ?? false).toBe(false);

  const enabled = await toggleAllowHtml(page, true);
  expect(enabled.asked).toBe(true);
  expect(enabled.checked).toBe('true');

  // 关闭不需要确认，也不该弹框
  const disabled = await toggleAllowHtml(page, true);
  expect(disabled.asked).toBe(false);
  expect(disabled.checked).toBe('false');
});

test('导出物自带 CSP：载荷写进导出文件但双击打开不执行', async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  await expect(editor(page)).toBeVisible();
  await toggleAllowHtml(page, true);
  await typeMarkdown(page, ['# 导出验证', PAYLOAD, '']);

  const previewImg = page.locator('#preview img[onerror]');
  await expect(previewImg).toHaveCount(1);

  const download = page.waitForEvent('download', { timeout: 20_000 });
  await page.keyboard.press('Control+Shift+P');
  await page.locator('#command-input').fill('导出独立');
  await page.keyboard.press('Enter');
  const file = await download;
  const exported = join(tmpdir(), 'mdleaf-s2-exported.html');
  await file.saveAs(exported);

  const html = readFileSync(exported, 'utf8');
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/u.exec(html);
  expect(policy, '导出物必须带 CSP 元标签').not.toBeNull();
  expect(policy?.[1]).toContain("default-src 'none'");
  // 最关键的一点：不出现 script-src，也就是没有任何放开脚本的余地。
  // style-src 'unsafe-inline' 是刻意的——导出物靠内联样式排版，样式不是脚本执行面。
  expect(policy?.[1]).not.toMatch(/script-src/u);

  const reader = await page.context().newPage();
  await reader.goto(pathToFileURL(exported).href);
  await expect(reader.locator('main h1')).toHaveText('导出验证');
  expect(await reader.locator('img[onerror]').count()).toBe(1);
  await expectNotPwned(reader);

  // 对照证明：同一份导出物去掉 CSP 后载荷确实会执行，排除"载荷本身没生效"的假阳性
  const strippedHtml = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/u, '');
  expect(strippedHtml).not.toMatch(/Content-Security-Policy/u);
  const stripped = join(tmpdir(), 'mdleaf-s2-exported-nocsp.html');
  writeFileSync(stripped, strippedHtml);
  const control = await page.context().newPage();
  await control.goto(pathToFileURL(stripped).href);
  await expect(control.locator('main h1')).toHaveText('导出验证');
  await expectPwned(control);
  await control.close();
  await reader.close();
});

test('便携版 file:// 能启动，hash CSP 拦住内联事件处理器', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/iu.test(message.text())) violations.push(message.text());
  });

  await page.goto(PORTABLE);
  await expect(editor(page)).toBeVisible({ timeout: 20_000 });
  await ensureTrialStarted(page);

  // 基本渲染与上一阶段的内核修复都必须在这份分发物里生效
  await typeMarkdown(page, ['# 便携版', '| a | b |', '| --- | --- |', '| 1 | 2 |', '']);
  // 标题里还挂着一个文本为 # 的锚点链接，所以用包含匹配
  await expect(page.locator('#preview h1')).toHaveText(/便携版/u);
  await expect(page.locator('#preview table')).toHaveCount(1);
  await typeMarkdown(page, ['| 姓名 | 年龄 |', '| 张三 | 20 |', '']);
  await expect(page.locator('#preview p').last()).toContainText('张三');

  // 内联脚本白名单不能把应用自己的依赖挡掉
  await typeMarkdown(page, ['```mermaid', 'flowchart LR', '  A[开始] --> B[结束]', '```', '']);
  await expect(page.locator('#preview pre.mermaid svg').first()).toBeVisible({ timeout: 25_000 });

  await toggleAllowHtml(page, true);
  await typeMarkdown(page, [PAYLOAD, '']);
  await expect(page.locator('#preview img[onerror]')).toHaveCount(1);
  await expectNotPwned(page);
  await expect.poll(() => violations.length, { timeout: 5000 }).toBeGreaterThan(0);
});

test('把便携版的 CSP 去掉，同一个载荷就会执行（证明上一条不是假阳性）', async ({ page }) => {
  const html = readFileSync(PORTABLE_FILE, 'utf8').replace(
    /<meta http-equiv="Content-Security-Policy"[^>]*>/gu,
    '',
  );
  expect(html).not.toMatch(/<meta http-equiv="Content-Security-Policy"/u);
  const stripped = join(tmpdir(), 'mdleaf-s2-portable-nocsp.html');
  writeFileSync(stripped, html);

  await page.goto(pathToFileURL(stripped).href);
  await expect(editor(page)).toBeVisible({ timeout: 20_000 });
  await ensureTrialStarted(page);
  await toggleAllowHtml(page, true);
  await typeMarkdown(page, [PAYLOAD, '']);
  await expect(page.locator('#preview img[onerror]')).toHaveCount(1);
  await expectPwned(page);
});
