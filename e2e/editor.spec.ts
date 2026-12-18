import { expect, test } from '@playwright/test';
import { ensureTrialStarted } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ensureTrialStarted(page);
  await expect(page.locator('.cm-content')).toBeVisible();
});

test('状态栏右侧开关可切换 GFM 与滚动同步并同步菜单勾选状态', async ({ page }) => {
  const gfm = page.locator('#gfm-badge');
  const sync = page.locator('#sync-badge');
  await expect(gfm).toHaveAttribute('aria-pressed', 'true');
  await expect(gfm).toHaveText('GFM');

  await gfm.click();
  await expect(gfm).toHaveAttribute('aria-pressed', 'false');
  await expect(gfm).toHaveText('CommonMark');
  await expect(page.locator('[data-menu-check="gfm"]')).toHaveAttribute('aria-checked', 'false');
  await gfm.click();
  await expect(gfm).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-menu-check="gfm"]')).toHaveAttribute('aria-checked', 'true');

  await expect(sync).toHaveAttribute('aria-pressed', 'true');
  await sync.click();
  await expect(sync).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-menu-check="sync"]')).toHaveAttribute('aria-checked', 'false');
  await sync.click();
  await expect(sync).toHaveAttribute('aria-pressed', 'true');
});

test('查找面板按逻辑分组排列并使用主题色高亮当前匹配', async ({ page }) => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('alpha beta alpha');
  await page.keyboard.press('Control+f');

  const panel = page.locator('.cm-panel.cm-search');
  await expect(panel).toBeVisible();
  expect(
    await panel
      .locator('.mdleaf-search-query button')
      .evaluateAll((els) => els.map((el) => el.getAttribute('name'))),
  ).toEqual(['prev', 'next', 'select']);
  expect(await panel.locator('.mdleaf-search-options label').allTextContents()).toEqual([
    '区分大小写',
    '正则表达式',
    '全词匹配',
  ]);
  expect(
    await panel
      .locator('.mdleaf-search-replace button')
      .evaluateAll((els) => els.map((el) => el.getAttribute('name'))),
  ).toEqual(['replace', 'replaceAll']);

  await panel.locator('input[name=search]').fill('alpha');
  await panel.locator('button[name=next]').click();
  const selected = page.locator('.cm-searchMatch.cm-searchMatch-selected');
  const other = page.locator('.cm-searchMatch:not(.cm-searchMatch-selected)');
  await expect(selected).toHaveCount(1);
  await expect(other).toHaveCount(1);

  const [selectedBg, otherBg] = await Promise.all([
    selected.evaluate((el) => getComputedStyle(el).backgroundColor),
    other.evaluate((el) => getComputedStyle(el).backgroundColor),
  ]);
  expect(selectedBg).not.toBe(otherBg);
  expect(selectedBg).toMatch(/^rgb\(/u);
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

test('预览模式勾选任务复选框时保持滚动位置', async ({ page }) => {
  const editor = page.locator('.cm-content');
  const lines: string[] = [];
  for (let index = 1; index <= 60; index += 1) {
    lines.push(
      `## 章节 ${index}`,
      '',
      `第 ${index} 节正文，用于撑出足够的滚动高度。`.repeat(2),
      '',
    );
  }
  lines.push('- [ ] 末尾待办');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(lines.join('\n'));
  await expect(page.locator('#preview h2')).toHaveCount(60);
  // 光标回到文档开头，预览模式下若错误跟随光标就会滚到顶部
  await page.keyboard.press('Control+Home');

  await page.locator('.segmented [data-view="preview"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'preview');

  const pane = page.locator('#preview-pane');
  const checkbox = page.locator('#preview input.task-checkbox');
  await expect(checkbox).toHaveCount(1);
  await pane.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
  await checkbox.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const before = await pane.evaluate((el) => el.scrollTop);
  expect(before).toBeGreaterThan(500);

  await checkbox.click();
  await expect(checkbox).toBeChecked();
  // 增量重新渲染并重新增强后标题才会翻转，据此等待渲染完成
  await expect(checkbox).toHaveAttribute('title', '标记为未完成');
  const afterCheck = await pane.evaluate((el) => el.scrollTop);
  expect(afterCheck).toBeGreaterThan(500);
  expect(Math.abs(afterCheck - before)).toBeLessThan(100);

  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toHaveAttribute('title', '标记为已完成');
  const afterUncheck = await pane.evaluate((el) => el.scrollTop);
  expect(afterUncheck).toBeGreaterThan(500);
  expect(Math.abs(afterUncheck - afterCheck)).toBeLessThan(100);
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

test('侧栏可拖拽调宽、持久化并双击恢复默认宽度', async ({ page }) => {
  const panel = page.locator('#outline-panel');
  const resizer = page.locator('#outline-resizer');
  const shell = page.locator('#shell');

  const initial = await panel.boundingBox();
  expect(initial).not.toBeNull();
  expect(initial?.width ?? 0).toBeGreaterThan(248);
  expect(initial?.width ?? 0).toBeLessThan(256);

  const box = await resizer.boundingBox();
  expect(box).not.toBeNull();
  const startX = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const startY = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 80, startY, { steps: 6 });
  await page.mouse.up();

  await expect
    .poll(async () => Math.round((await panel.boundingBox())?.width ?? 0))
    .toBe(Math.round((initial?.width ?? 0) + 80));
  const shellColumn = await shell.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).gridTemplateColumns),
  );
  expect(Math.round(shellColumn)).toBe(Math.round((initial?.width ?? 0) + 80));

  await page.reload();
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect
    .poll(async () => Math.round((await panel.boundingBox())?.width ?? 0))
    .toBe(Math.round((initial?.width ?? 0) + 80));

  await resizer.dblclick();
  await expect.poll(async () => Math.round((await panel.boundingBox())?.width ?? 0)).toBe(252);
});

test('顶栏大纲按钮切换侧栏显示状态', async ({ page }) => {
  const panel = page.locator('#outline-panel');
  const toggle = page.locator('#outline-toggle');
  const panes = page.locator('#panes');

  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toBeVisible();

  await toggle.click();
  await expect(panel).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  const expandedWidth = await panes.evaluate((el) => el.getBoundingClientRect().width);
  const shellWidth = await page
    .locator('#shell')
    .evaluate((el) => el.getBoundingClientRect().width);
  expect(Math.abs(expandedWidth - shellWidth)).toBeLessThan(2);

  await toggle.click();
  await expect(panel).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Math.round((await panel.boundingBox())?.width ?? 0)).toBe(252);
});

test('窄屏下侧栏以抽屉方式打开与收起', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const panel = page.locator('#outline-panel');
  const toggle = page.locator('#outline-toggle');

  await expect(page.locator('body')).not.toHaveClass(/outline-open/u);
  await toggle.click();
  await expect(page.locator('body')).toHaveClass(/outline-open/u);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Math.abs((await panel.boundingBox())?.x ?? 999)).toBeLessThan(2);
  const box = await panel.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(252);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await toggle.click();
  await expect(page.locator('body')).not.toHaveClass(/outline-open/u);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('编辑表格对话框支持增删行列并写回源码', async ({ page }) => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(
    ['| 名称 | 数量 |', '| :--- | ---: |', '| 苹果 | 3 |', '| 香蕉 | 5 |'].join('\n'),
  );

  await page.keyboard.press('Control+Shift+P');
  await page.locator('#command-input').fill('编辑表格');
  await page.keyboard.press('Enter');

  const dialog = page.locator('#table-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#table-add-row')).toHaveText('＋ 添加行');
  await expect(page.locator('#table-add-col')).toHaveText('＋ 添加列');
  await expect(page.locator('#table-del-row')).toHaveCount(0);
  await expect(page.locator('#table-del-col')).toHaveCount(0);
  expect(await dialog.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(700);

  // 增加一行一列后删除中间行与中间列，再改表头
  await page.locator('#table-add-row').click();
  await page.locator('#table-add-col').click();
  await expect(page.locator('#table-grid input')).toHaveCount(12);
  await page.locator('.table-row-del').nth(1).click();
  await page.locator('.table-col-del').nth(1).click();
  await expect(page.locator('#table-grid input')).toHaveCount(6);
  await page.locator('#table-grid input').first().fill('品名');
  await page.locator('#table-dialog button[type="submit"]').click();

  await expect(dialog).toBeHidden();
  await expect(editor).toContainText('品名');
  await expect(editor).toContainText('香蕉');
  await expect(editor).not.toContainText('苹果');
});
