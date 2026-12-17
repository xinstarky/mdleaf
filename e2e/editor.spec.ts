import { expect, test } from '@playwright/test';
import { ensureTrialStarted } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  await expect(page.locator('.cm-content')).toBeVisible();
});

test('编辑 Markdown 后预览、状态栏与脏标记同步更新', async ({ page }) => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('# 你好 Mdleaf');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('这是**端到端**测试。');

  await expect(page.locator('#preview h1')).toContainText('你好 Mdleaf');
  await expect(page.locator('#preview strong')).toHaveText('端到端');
  await expect(page.locator('#stats')).toContainText('字');
  await expect(page.locator('#save-state')).toHaveAttribute('data-state', 'dirty');
  await expect(page.locator('#tabbar .tab.active')).toHaveClass(/dirty/u);
});

test('命令面板可以新建标签页并切换视图', async ({ page }) => {
  await expect(page.locator('#tabbar .tab')).toHaveCount(1);

  await page.keyboard.press('Control+Shift+P');
  const input = page.locator('#command-input');
  await expect(input).toBeVisible();
  await input.fill('新建标签页');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tabbar .tab')).toHaveCount(2);

  await page.locator('.segmented [data-view="preview"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'preview');

  await page.keyboard.press('Control+Shift+P');
  await page.locator('#command-input').fill('关闭标签页');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tabbar .tab')).toHaveCount(1);
});

test('滚动同步在编辑区与预览区双向生效', async ({ page }) => {
  const editor = page.locator('.cm-content');
  const lines: string[] = [];
  for (let index = 1; index <= 40; index += 1) {
    lines.push(
      `## 章节 ${index}`,
      '',
      `第 ${index} 节内容，用于验证编辑器与预览之间的滚动同步。`.repeat(3),
      '',
    );
  }
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(lines.join('\n'));
  await expect(page.locator('#preview h2')).toHaveCount(40);
  // 等输入引起的跟随锁过期，避免干扰后续手动滚动
  await page.waitForTimeout(250);

  const scroller = page.locator('.cm-scroller');
  const pane = page.locator('#preview-pane');

  // 预览滚动 → 编辑器跟随
  await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(40);
  await pane.evaluate((el) => el.scrollTo({ top: 1500, behavior: 'instant' }));
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);

  // 编辑器滚动 → 预览跟随
  await page.waitForTimeout(150);
  await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(40);
  await scroller.evaluate((el) => el.scrollTo({ top: 900, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
});

test('Mermaid 图表在预览中渲染为 SVG', async ({ page }) => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('```mermaid');
  await page.keyboard.press('Enter');
  await page.keyboard.type('flowchart LR');
  await page.keyboard.press('Enter');
  await page.keyboard.type('  A[开始] --> B[结束]');
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');

  // Mermaid 体积较大，按需加载后再渲染
  const diagram = page.locator('#preview pre.mermaid');
  await expect(diagram).toHaveClass(/mermaid-rendered/u, { timeout: 20_000 });
  await expect(diagram.locator('svg')).toBeVisible();
  await expect(diagram).toContainText('开始');
});

test('界面语言可以切换到英文并在刷新后保持', async ({ page }) => {
  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();

  await dialog.locator('[data-language="en"]').click();
  await expect(page.locator('.menu-trigger').first()).toHaveText('File');
  await expect(dialog.locator('.sheet-head h2')).toHaveText('Settings');
  await expect(page.locator('#outline-panel > .panel-head h2')).toHaveText('Outline');

  await page.reload();
  await expect(page.locator('.menu-trigger').first()).toHaveText('File');
  await expect(page.locator('#settings-button')).toHaveAttribute('title', 'Settings');
});

test('设置弹窗按分类切换面板并支持键盘导航', async ({ page }) => {
  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();

  const generalPanel = dialog.locator('[data-settings-panel="general"]');
  const appearancePanel = dialog.locator('[data-settings-panel="appearance"]');
  const editingPanel = dialog.locator('[data-settings-panel="editing"]');
  await expect(generalPanel).toBeVisible();
  await expect(appearancePanel).toBeHidden();

  await dialog.locator('[data-settings-tab="appearance"]').click();
  await expect(appearancePanel).toBeVisible();
  await expect(generalPanel).toBeHidden();

  const appearanceTab = dialog.locator('[data-settings-tab="appearance"]');
  const editingTab = dialog.locator('[data-settings-tab="editing"]');
  await appearanceTab.focus();
  await page.keyboard.press('ArrowDown');
  await expect(editingPanel).toBeVisible();
  await expect(appearancePanel).toBeHidden();
  await expect(editingTab).toHaveAttribute('aria-selected', 'true');
  await expect(editingTab).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.keyboard.press('Control+,');
  await expect(dialog).toBeVisible();
  await expect(editingPanel).toBeVisible();
  await expect(generalPanel).toBeHidden();

  await dialog.locator('.sheet-foot button[value="close"]').click();
  await expect(dialog).toBeHidden();
});

test('刷新页面后从会话恢复编辑内容', async ({ page }) => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('# 会话恢复');
  await expect(page.locator('#preview h1')).toContainText('会话恢复');

  // 会话保存有 450ms 防抖
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator('#preview h1')).toContainText('会话恢复');
  await expect(page.locator('.cm-content')).toContainText('会话恢复');
});
