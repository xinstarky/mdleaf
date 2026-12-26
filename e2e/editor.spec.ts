import { expect, type Page, test } from '@playwright/test';
import { ensureEditorReady } from './helpers.js';

async function fillSections(page: Page, count: number): Promise<void> {
  const editor = page.locator('.cm-content');
  const lines: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    lines.push(
      `## 章节 ${index}`,
      '',
      `第 ${index} 节正文，用于撑出足够的滚动高度。`.repeat(2),
      '',
    );
  }
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(lines.join('\n'));
  await expect(page.locator('#preview h2')).toHaveCount(count);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ensureEditorReady(page);
  await expect(page.locator('.cm-content')).toBeVisible();
});

test('服务商设置下方提供当前服务的快速官网链接', async ({ page }) => {
  await page.locator('#settings-button').click();
  await page.locator('#settings-tab-translation').click();

  const websites = {
    deepseek: 'https://platform.deepseek.com/',
    qwen: 'https://bailian.console.aliyun.com/',
    kimi: 'https://platform.moonshot.cn/',
    glm: 'https://open.bigmodel.cn/',
    ark: 'https://console.volcengine.com/ark',
    qianfan: 'https://console.bce.baidu.com/qianfan/overview',
    hunyuan: 'https://console.cloud.tencent.com/hunyuan',
    siliconflow: 'https://cloud.siliconflow.cn/',
    openai: 'https://platform.openai.com/api-keys',
    gemini: 'https://aistudio.google.com/app/apikey',
    openrouter: 'https://openrouter.ai/keys',
    ollama: 'https://ollama.com/',
    lmstudio: 'https://lmstudio.ai/',
  } as const;
  const row = page.locator('#translate-provider-website-row');
  const link = page.locator('#translate-provider-website-link');
  await expect(row).toBeHidden();

  for (const [id, url] of Object.entries(websites)) {
    await page.locator(`[data-translate-preset="${id}"]`).click();
    await expect(row).toBeVisible();
    await expect(link).toHaveAttribute('href', url);
  }

  await page.locator('[data-translate-preset="qwen"]').click();
  await expect(link).toHaveText('打开 通义千问 官网 ↗');
  await expect(page.locator('#translate-base-url')).toHaveValue(
    'https://dashscope.aliyuncs.com/compatible-mode/v1',
  );

  await page.locator('[data-translate-preset="custom"]').click();
  await expect(row).toBeHidden();
});

async function configureLocalAiService(
  page: Page,
  baseUrl = 'http://127.0.0.1:11434/v1',
  model = 'test-model',
): Promise<void> {
  await page.locator('#settings-button').click();
  await page.locator('#settings-tab-translation').click();
  await page.locator('#translate-base-url').fill(baseUrl);
  await page.locator('#translate-model').fill(model);
  await page.locator('#settings-dialog .sheet-foot button[type="submit"]').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
}

test('主工具栏 AI 问答按钮可切换侧栏，并同步菜单、关闭按钮与 Esc 状态', async ({ page }) => {
  await configureLocalAiService(page);

  const toggle = page.locator('#ai-chat-toggle');
  const panel = page.locator('#ai-chat-panel');
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-controls', 'ai-chat-panel');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await toggle.click();
  await expect(panel).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const panes = document.getElementById('panes')?.getBoundingClientRect();
        const chat = document.getElementById('ai-chat-panel')?.getBoundingClientRect();
        const shell = document.getElementById('shell')?.getBoundingClientRect();
        if (panes === undefined || chat === undefined || shell === undefined) return false;
        return (
          getComputedStyle(document.getElementById('ai-chat-panel') as HTMLElement).position ===
            'relative' &&
          chat.left >= panes.right - 1 &&
          chat.right <= shell.right + 1
        );
      }),
    )
    .toBe(true);

  await page.locator('#ai-chat-close').click();
  await expect(panel).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await page.locator('.menu-group[data-menu-group="tools"] .menu-trigger').click();
  await page.locator('[data-menu-id="ai-chat"]').click();
  await expect(panel).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');

  await toggle.click();
  await expect(panel).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await page.locator('.menu-group[data-menu-group="tools"] .menu-trigger').click();
  await page.locator('[data-menu-id="ai-chat"]').click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('AI 问答可引用编辑器选区作为回答范围', async ({ page }) => {
  await configureLocalAiService(page);
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('第一段内容。\n第二段需要重点解释。');
  await page.keyboard.press('Control+a');

  await page.locator('#ai-chat-toggle').click();
  await page.locator('#ai-chat-selection-button').click();

  await expect(page.locator('#ai-chat-selection')).toBeVisible();
  await expect(page.locator('#ai-chat-scope')).toHaveText('仅根据选区回答');
  await expect(page.locator('#ai-chat-selection-preview')).toContainText('第二段需要重点解释');
  await expect(page.locator('#ai-chat-selection-button')).toHaveText('更换选区');

  await page.locator('#ai-chat-selection-clear').click();
  await expect(page.locator('#ai-chat-selection')).toBeHidden();
  await expect(page.locator('#ai-chat-scope')).toHaveText('基于全文回答');
  await expect(page.locator('#ai-chat-selection-button')).toHaveText('引用选区');
});

test('AI 问答支持深度思考，并在本机历史中搜索和恢复对话', async ({ page }) => {
  const requestBodies: Record<string, unknown>[] = [];
  await page.route('**/v1/chat/completions', async (route) => {
    requestBodies.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '这是保存在本机的历史回答。' } }],
      }),
    });
  });
  await configureLocalAiService(page, 'http://127.0.0.1:4173/v1', 'gpt-5.5');
  await page.locator('#ai-chat-toggle').click();
  const thinkingToggle = page.locator('#ai-chat-thinking-toggle');
  await thinkingToggle.click();
  await expect(thinkingToggle).toHaveAttribute('aria-checked', 'true');
  const thinkingConfig = page.locator('#ai-chat-thinking-config');
  await expect(thinkingConfig).toBeVisible();
  await thinkingConfig.click();
  await expect(page.locator('#ai-chat-thinking-menu')).toBeVisible();
  await page.locator('[data-thinking-option="high"]').click();
  await expect(page.locator('#ai-chat-thinking-menu')).toBeHidden();
  await expect(page.locator('#ai-chat-thinking-value')).toHaveText('高');
  await page.locator('#ai-chat-input').fill('请记住这个历史问题');
  await page.locator('#ai-chat-send').click();
  await expect(page.locator('#ai-chat-messages')).toContainText('这是保存在本机的历史回答。');
  expect(requestBodies[0]?.reasoning_effort).toBe('high');
  expect('temperature' in (requestBodies[0] ?? {})).toBe(false);

  await page.locator('#ai-chat-history-button').click();
  const history = page.locator('#ai-chat-history-view');
  await expect(history).toBeVisible();
  await expect(history).toContainText('请记住这个历史问题');
  await page.locator('#ai-chat-history-search').fill('没有这条记录');
  await expect(page.locator('#ai-chat-history-empty')).toContainText('没有匹配的对话');
  await page.locator('#ai-chat-history-search').fill('历史问题');
  await expect(history.locator('.ai-chat-history-item')).toHaveCount(1);

  await page.locator('#ai-chat-history-new').click();
  await expect(history).toBeHidden();
  await expect(page.locator('#ai-chat-empty')).toBeVisible();
  await page.locator('#ai-chat-history-button').click();
  await page.locator('.ai-chat-history-open').click();
  await expect(history).toBeHidden();
  await expect(page.locator('#ai-chat-messages')).toContainText('请记住这个历史问题');
  await expect(page.locator('#ai-chat-messages')).toContainText('这是保存在本机的历史回答。');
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

test('滚动内容时左侧大纲同步高亮对应小节', async ({ page }) => {
  await fillSections(page, 60);
  // 等输入引起的跟随锁与平滑滚动结束，避免覆盖测试里的手动滚动
  await page.waitForTimeout(250);
  const pane = page.locator('#preview-pane');
  const scroller = page.locator('.cm-scroller');
  const active = page.locator('.outline-item.active');

  const scrollPreviewTo = async (index: number): Promise<void> => {
    await pane.evaluate((el, target) => {
      const heading = [...el.querySelectorAll('h2')].find(
        (node) => node.textContent?.trim().replace(/#$/u, '') === `章节 ${target}`,
      );
      if (heading === undefined) throw new Error('heading missing');
      const top =
        el.scrollTop + heading.getBoundingClientRect().top - el.getBoundingClientRect().top - 120;
      el.scrollTo({ top, behavior: 'instant' });
    }, index);
  };

  // 预览滚动，编辑区跟随，大纲高亮对应标题
  await scrollPreviewTo(30);
  await expect(active).toHaveText('章节 30');
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(500);

  // 编辑区滚回顶部，大纲跟随编辑区参考线
  await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(active).toHaveText('章节 1');

  // 仅预览模式下滚动预览也会更新大纲
  await page.locator('.segmented [data-view="preview"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'preview');
  await scrollPreviewTo(45);
  await expect(active).toHaveText('章节 45');
});

test('键盘翻页滚动编辑区时预览只跟随滚动后的位置', async ({ page }) => {
  await fillSections(page, 30);
  await page.keyboard.press('Control+Home');
  const scroller = page.locator('.cm-scroller');
  const pane = page.locator('#preview-pane');
  await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(40);
  await page.waitForTimeout(150);

  await page.evaluate(() => {
    const scrollerEl = document.querySelector('.cm-scroller')!;
    const paneEl = document.querySelector('#preview-pane')!;
    const entries: Array<{ preview: number; editor: number }> = [];
    (window as unknown as { scrollLog: typeof entries }).scrollLog = entries;
    paneEl.addEventListener('scroll', () => {
      entries.push({ preview: paneEl.scrollTop, editor: scrollerEl.scrollTop });
    });
  });

  await page.keyboard.press('PageDown');
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await page.waitForTimeout(100);

  const log = await page.evaluate(
    () =>
      (window as unknown as { scrollLog: Array<{ preview: number; editor: number }> }).scrollLog,
  );
  expect(log.length).toBeGreaterThan(0);
  // 预览不能在编辑器还没滚动时先按光标位置跳一次
  for (const entry of log) expect(entry.editor).toBeGreaterThan(0);
});

test('目录等高预览块逐帧平滑滚动，不在一帧内瞬移', async ({ page }) => {
  const editor = page.locator('.cm-content');
  const lines: string[] = ['[[toc]]', ''];
  for (let index = 1; index <= 40; index += 1) {
    lines.push(
      `## 章节 ${index}`,
      '',
      `第 ${index} 节正文，用于撑出足够的滚动高度。`.repeat(2),
      '',
    );
  }
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(lines.join('\n'));
  await expect(page.locator('#preview h2')).toHaveCount(40);
  await expect(page.locator('#preview nav.table-of-contents')).toHaveCount(1);

  const scroller = page.locator('.cm-scroller');
  const pane = page.locator('#preview-pane');
  await page.waitForTimeout(250);
  await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(40);
  await page.waitForTimeout(150);

  const tocHeight = await page
    .locator('#preview nav.table-of-contents')
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(tocHeight).toBeGreaterThan(600);
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(40);

  await page.evaluate(() => {
    const paneEl = document.querySelector('#preview-pane')!;
    const entries: number[] = [];
    (window as unknown as { tocScrollLog: number[] }).tocScrollLog = entries;
    paneEl.addEventListener('scroll', () => entries.push(paneEl.scrollTop));
  });

  // 编辑器只滚过目录源码后，预览为保持内容对齐需要越过顶部高目录，
  // 但必须逐帧平滑滚动，不能一帧瞬移
  await scroller.evaluate((el) => el.scrollTo({ top: 120, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(120);
  await page.waitForTimeout(800);
  const settled = await pane.evaluate((el) => el.scrollTop);
  expect(settled).toBeGreaterThan(800);
  const log = await page.evaluate(
    () => (window as unknown as { tocScrollLog: number[] }).tocScrollLog,
  );
  expect(log.length).toBeGreaterThanOrEqual(6);
  let previous = 0;
  for (const value of log) {
    // 单帧步长上限约为预览可视高度的 12%（当前视口下约 62px）
    expect(Math.abs(value - previous)).toBeLessThan(80);
    previous = value;
  }
});

test('编辑器与预览滚动时同一标题保持对齐', async ({ page }) => {
  await fillSections(page, 12);
  const scroller = page.locator('.cm-scroller');
  const pane = page.locator('#preview-pane');
  await page.waitForTimeout(250);
  await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(40);
  await page.waitForTimeout(200);

  // 左侧滚动：把“章节 5”放到编辑器参考线，预览对应标题也应落在参考线
  await page.evaluate(() => {
    const sc = document.querySelector('.cm-scroller') as HTMLElement;
    const line = [...document.querySelectorAll('.cm-line')].find(
      (el) => el.textContent?.trim() === '## 章节 5',
    ) as HTMLElement;
    const offset = line.getBoundingClientRect().top - sc.getBoundingClientRect().top;
    sc.scrollTo({
      top: sc.scrollTop + offset - sc.clientHeight * 0.15,
      behavior: 'instant',
    });
  });
  const previewHeadingOffset = (label: string) =>
    page.evaluate((text) => {
      const pn = document.querySelector('#preview-pane') as HTMLElement;
      const inset = (pn.querySelector('.preview-toolbar') as HTMLElement | null)?.offsetHeight ?? 0;
      const ref = pn.getBoundingClientRect().top + inset + (pn.clientHeight - inset) * 0.15;
      const heading = [...document.querySelectorAll('#preview h2')].find((el) =>
        el.textContent?.includes(text),
      ) as HTMLElement;
      return Math.abs(heading.getBoundingClientRect().top - ref);
    }, label);
  await expect.poll(() => previewHeadingOffset('章节 5')).toBeLessThan(20);

  // 右侧滚动：把“章节 8”放到预览参考线，编辑器对应标题也应落在参考线
  await page.evaluate(() => {
    const pn = document.querySelector('#preview-pane') as HTMLElement;
    const inset = (pn.querySelector('.preview-toolbar') as HTMLElement | null)?.offsetHeight ?? 0;
    const ref = pn.getBoundingClientRect().top + inset + (pn.clientHeight - inset) * 0.15;
    const heading = [...document.querySelectorAll('#preview h2')].find((el) =>
      el.textContent?.includes('章节 8'),
    ) as HTMLElement;
    pn.scrollTo({
      top: pn.scrollTop + heading.getBoundingClientRect().top - ref,
      behavior: 'instant',
    });
  });
  const editorHeadingOffset = (label: string) =>
    page.evaluate((text) => {
      const sc = document.querySelector('.cm-scroller') as HTMLElement;
      const ref = sc.getBoundingClientRect().top + sc.clientHeight * 0.15;
      const line = [...document.querySelectorAll('.cm-line')].find(
        (el) => el.textContent?.trim() === text,
      ) as HTMLElement | undefined;
      if (line === undefined) return Number.POSITIVE_INFINITY;
      return Math.abs(line.getBoundingClientRect().top - ref);
    }, label);
  await expect.poll(() => editorHeadingOffset('## 章节 8')).toBeLessThan(20);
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
  await page.waitForTimeout(150);
  const before = await pane.evaluate((el) => el.scrollTop);
  expect(before).toBeGreaterThan(500);

  // 用真实鼠标坐标点击当前可见位置，避免 locator.click 的自动滚动把测试干扰当成缺陷
  const clickCheckbox = async (): Promise<void> => {
    const box = await checkbox.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  };

  await clickCheckbox();
  await expect(checkbox).toBeChecked();
  // 增量重新渲染并重新增强后标题才会翻转，据此等待渲染完成
  await expect(checkbox).toHaveAttribute('title', '标记为未完成');
  const afterCheck = await pane.evaluate((el) => el.scrollTop);
  expect(afterCheck).toBeGreaterThan(500);
  expect(Math.abs(afterCheck - before)).toBeLessThan(100);

  await clickCheckbox();
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toHaveAttribute('title', '标记为已完成');
  const afterUncheck = await pane.evaluate((el) => el.scrollTop);
  expect(afterUncheck).toBeGreaterThan(500);
  expect(Math.abs(afterUncheck - afterCheck)).toBeLessThan(100);
});

test('分栏模式下点击大纲会同时对齐编辑区与预览', async ({ page }) => {
  await fillSections(page, 60);
  const pane = page.locator('#preview-pane');
  const scroller = page.locator('.cm-scroller');
  await page.locator('.outline-item', { hasText: '章节 40' }).click();
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
  const heading40 = page.locator('#preview h2', { hasText: '章节 40' });
  const paneBox = await pane.boundingBox();
  expect(paneBox).not.toBeNull();
  await expect
    .poll(async () => (await heading40.boundingBox())?.y ?? Number.POSITIVE_INFINITY)
    .toBeLessThan(paneBox!.y + 240);
  // 等滚动锁过期，确认不会被连续滚动的比例映射继续带偏
  const settled = await pane.evaluate((el) => el.scrollTop);
  await page.waitForTimeout(250);
  expect(await pane.evaluate((el) => el.scrollTop)).toBeCloseTo(settled, 0);
});

test('预览模式下点击大纲会滚动预览，视图切换保持阅读位置', async ({ page }) => {
  await fillSections(page, 60);
  const pane = page.locator('#preview-pane');
  await page.locator('.segmented [data-view="preview"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'preview');

  const heading40 = page.locator('#preview h2', { hasText: '章节 40' });
  await page.locator('.outline-item', { hasText: '章节 40' }).click();
  const paneBox = await pane.boundingBox();
  expect(paneBox).not.toBeNull();
  await expect
    .poll(async () => (await heading40.boundingBox())?.y ?? Number.POSITIVE_INFINITY)
    .toBeLessThan(paneBox!.y + 240);
  const scrolled = await pane.evaluate((el) => el.scrollTop);
  expect(scrolled).toBeGreaterThan(1000);

  // 预览模式点击大纲不应把焦点交给隐藏的编辑器
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.classList.contains('cm-content')))
    .toBe(false);

  await page.locator('.segmented [data-view="edit"]').click();
  const scroller = page.locator('.cm-scroller');
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);

  await page.locator('.outline-item', { hasText: '章节 30' }).click();
  await page.waitForTimeout(150);
  await page.locator('.segmented [data-view="preview"]').click();
  const heading30 = page.locator('#preview h2', { hasText: '章节 30' });
  await expect
    .poll(async () => {
      const box = await heading30.boundingBox();
      return box === null ? false : box.y >= paneBox!.y && box.y < paneBox!.y + paneBox!.height;
    })
    .toBe(true);
});

test('预览模式下切换标签页保留各自的滚动位置', async ({ page }) => {
  await fillSections(page, 60);
  const pane = page.locator('#preview-pane');
  await page.locator('.segmented [data-view="preview"]').click();
  await pane.evaluate((el) => el.scrollTo({ top: 3000, behavior: 'instant' }));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(2500);

  await page.keyboard.press('Control+Shift+P');
  await page.locator('#command-input').fill('新建标签页');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tabbar .tab')).toHaveCount(2);
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(100);

  await page.locator('#tabbar .tab').first().click();
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(2500);
});

test('Mermaid 图表在预览中渲染为 SVG', async ({ page }) => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('```mermaid');
  await page.keyboard.press('Enter');
  await page.keyboard.type('flowchart LR');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A[写作] --> B[解析]');
  await page.keyboard.press('Enter');
  await page.keyboard.type('B --> C[渲染]');
  await page.keyboard.press('Enter');
  await page.keyboard.type('C --> D[导出]');
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');

  // Mermaid 体积较大，按需加载后再渲染
  const diagram = page.locator('#preview pre.mermaid');
  await expect(diagram).toHaveClass(/mermaid-rendered/u, { timeout: 20_000 });
  await expect(diagram.locator('svg')).toBeVisible();
  await expect(diagram.locator('.node')).toHaveCount(4);
  await expect(diagram.locator('foreignObject')).toHaveCount(0);
  await expect(diagram).toContainText('写作');
  await expect(diagram).not.toContainText('```');
  const box = await diagram.locator('svg').boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan(24);
  const nodesFit = await diagram.evaluate((element) => {
    const svg = element.querySelector('svg');
    if (svg === null) return false;
    const bounds = svg.getBoundingClientRect();
    return [...svg.querySelectorAll('.node')].every((node) => {
      const rect = node.getBoundingClientRect();
      return (
        rect.left >= bounds.left - 1 &&
        rect.right <= bounds.right + 1 &&
        rect.top >= bounds.top - 1 &&
        rect.bottom <= bounds.bottom + 1
      );
    });
  });
  expect(nodesFit).toBe(true);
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

test('设置页可一次清除本机历史与 AI 对话记录', async ({ page }) => {
  await page.evaluate(async () => {
    const seed = (
      name: string,
      storeName: string,
      indexName: string,
      record: Record<string, unknown>,
    ): Promise<void> =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore(storeName, { keyPath: 'id' });
          store.createIndex(indexName, 'docKey', { unique: false });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const transaction = request.result.transaction(storeName, 'readwrite');
          transaction.objectStore(storeName).put(record);
          transaction.oncomplete = () => {
            request.result.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      });
    await seed('mdleaf-history', 'snapshots', 'docKey', {
      id: 'e2e-history',
      docKey: 'file:C:/e2e/demo.md',
      createdAt: 1,
      size: 4,
      kind: 'auto',
      content: 'demo',
    });
    await seed('mdleaf-ai-chat', 'sessions', 'docKey', {
      id: 'e2e-ai-chat',
      docKey: 'file:C:/e2e/demo.md',
      documentName: 'demo.md',
      title: 'E2E',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { role: 'user', content: '问题', createdAt: 1 },
        { role: 'assistant', content: '回答', createdAt: 2 },
      ],
    });
    localStorage.setItem('mdleaf-e2e-keep', 'keep');
  });

  await page.keyboard.press('Control+,');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#local-data-usage')).toContainText('自动保留上限');
  await dialog.locator('#clear-local-data').click();
  await expect(page.locator('#confirm-message')).toContainText('历史版本');
  await page.locator('#confirm-ok').click();
  await expect(page.locator('#toasts .toast-text')).toContainText('已清除本机历史版本');
  await expect(dialog.locator('#clear-local-data')).toBeEnabled();
  await expect(dialog.locator('#local-data-usage')).toContainText('本地数据占用');

  const remaining = await page.evaluate(async () => {
    const count = (name: string, storeName: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const transaction = request.result.transaction(storeName, 'readonly');
          const counting = transaction.objectStore(storeName).count();
          counting.onsuccess = () => resolve(counting.result);
          counting.onerror = () => reject(counting.error);
        };
      });
    return {
      history: await count('mdleaf-history', 'snapshots'),
      ai: await count('mdleaf-ai-chat', 'sessions'),
      kept: localStorage.getItem('mdleaf-e2e-keep'),
    };
  });
  expect(remaining).toEqual({ history: 0, ai: 0, kept: 'keep' });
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

test('仅编辑模式在宽屏下将正文列居中并限制行宽', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.segmented [data-view="edit"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'edit');

  const metrics = await page.evaluate(() => {
    const pane = document.querySelector('.editor-pane')!.getBoundingClientRect();
    const line = document.querySelector('.cm-line')!.getBoundingClientRect();
    const scroller = document.querySelector('.cm-scroller') as HTMLElement;
    const styles = getComputedStyle(scroller);
    return {
      lineWidth: line.width,
      paneCenter: pane.left + pane.width / 2,
      lineCenter: line.left + line.width / 2,
      paddingLeft: Number.parseFloat(styles.paddingLeft),
      paddingRight: Number.parseFloat(styles.paddingRight),
      scrollbarGutter: styles.scrollbarGutter,
    };
  });

  expect(metrics.lineWidth).toBeGreaterThan(640);
  expect(metrics.lineWidth).toBeLessThanOrEqual(680);
  expect(Math.abs(metrics.lineCenter - metrics.paneCenter)).toBeLessThan(16);
  expect(metrics.paddingLeft).toBeGreaterThan(150);
  expect(metrics.paddingRight).toBe(metrics.paddingLeft);
  expect(metrics.scrollbarGutter).toBe('stable');

  await page.setViewportSize({ width: 600, height: 900 });
  await expect
    .poll(async () =>
      page
        .locator('.cm-line')
        .first()
        .evaluate((el) => el.getBoundingClientRect().width),
    )
    .toBeGreaterThan(480);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('中等宽度下顶栏操作组仍贴靠左右两侧', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const metrics = await page.evaluate(() => {
    const bar = document.querySelector('.appbar')!.getBoundingClientRect();
    const left = document.querySelector('.appbar-left')!.getBoundingClientRect();
    const right = document.querySelector('.appbar-right')!.getBoundingClientRect();
    const center = document.querySelector('.appbar-center') as HTMLElement;
    return {
      leftGap: left.left - bar.left,
      rightGap: bar.right - right.right,
      centerDisplay: getComputedStyle(center).display,
    };
  });

  expect(metrics.centerDisplay).toBe('none');
  expect(metrics.leftGap).toBeLessThanOrEqual(12);
  expect(metrics.rightGap).toBeLessThanOrEqual(12);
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

test('各主题拥有独立强调色、主题缩略图和可读的语法配色', async ({ page }) => {
  const themes = [
    { palette: 'light', tone: 'light' },
    { palette: 'dark', tone: 'dark' },
    { palette: 'paper', tone: 'light' },
    { palette: 'sage', tone: 'light' },
    { palette: 'midnight', tone: 'dark' },
    { palette: 'mocha', tone: 'dark' },
    { palette: 'sakura', tone: 'light' },
    { palette: 'mist', tone: 'light' },
    { palette: 'dusk', tone: 'dark' },
    { palette: 'forest', tone: 'dark' },
  ] as const;

  const reports = await page.evaluate((definitions) => {
    const root = document.documentElement;
    const previousTheme = root.dataset.theme;
    const previousPalette = root.dataset.palette;
    const sample = document.createElement('div');
    sample.className = 'markdown-body';
    sample.innerHTML = `
      <div class="code-block">
        <pre><code class="hljs">
          <span class="hljs-built_in">console</span>
          <span class="hljs-keyword">const</span>
          <span class="hljs-string">"mdleaf"</span>
          <span class="hljs-number">42</span>
          <span class="hljs-title">render</span>
        </code></pre>
      </div>
      <p><code data-inline-code>inline</code></p>
      <button data-accent-button data-accent-probe>操作</button>
      <a data-accent-link data-accent-probe href="#">链接</a>
    `;
    document.body.append(sample);

    const luminance = (color: string): number => {
      const channels = (color.match(/[\d.]+/gu) ?? []).slice(0, 3).map((value) => {
        const channel = Number(value) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return (
        0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0)
      );
    };
    const contrast = (foreground: string, background: string): number => {
      const lighter = Math.max(luminance(foreground), luminance(background));
      const darker = Math.min(luminance(foreground), luminance(background));
      return (lighter + 0.05) / (darker + 0.05);
    };
    const lab = (color: string): [number, number, number] => {
      const [red = 0, green = 0, blue = 0] = (color.match(/[\d.]+/gu) ?? [])
        .slice(0, 3)
        .map((value) => {
          const channel = Number(value) / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
      const x = (red * 0.4124564 + green * 0.3575761 + blue * 0.1804375) / 0.95047;
      const y = red * 0.2126729 + green * 0.7151522 + blue * 0.072175;
      const z = (red * 0.0193339 + green * 0.119192 + blue * 0.9503041) / 1.08883;
      const transform = (value: number): number =>
        value > 0.008856 ? value ** (1 / 3) : 7.787 * value + 16 / 116;
      const fx = transform(x);
      const fy = transform(y);
      const fz = transform(z);
      return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
    };
    const colorDifference = (left: string, right: string): number => {
      const [leftL, leftA, leftB] = lab(left);
      const [rightL, rightA, rightB] = lab(right);
      return Math.hypot(leftL - rightL, leftA - rightA, leftB - rightB);
    };

    try {
      return definitions.map(({ palette, tone }) => {
        root.dataset.theme = tone;
        root.dataset.palette = palette;
        const block = sample.querySelector('.code-block');
        const inlineCode = sample.querySelector('[data-inline-code]');
        const accentButton = sample.querySelector<HTMLElement>('[data-accent-button]');
        const accentLink = sample.querySelector<HTMLElement>('[data-accent-link]');
        if (block === null || inlineCode === null || accentButton === null || accentLink === null) {
          throw new Error('缺少主题配色样例');
        }
        accentButton.style.backgroundColor = 'var(--accent)';
        accentButton.style.color = 'var(--accent-fg)';
        accentLink.style.backgroundColor = 'var(--surface)';
        accentLink.style.color = 'var(--accent)';
        const themeChoice = document.createElement('div');
        themeChoice.dataset.themeChoice = palette;
        document.body.append(themeChoice);
        const background = getComputedStyle(block).backgroundColor;
        const colors = [
          '.hljs-built_in',
          '.hljs-keyword',
          '.hljs-string',
          '.hljs-number',
          '.hljs-title',
        ].map((selector) => {
          const token = sample.querySelector(selector);
          if (token === null) throw new Error(`缺少语法样例：${selector}`);
          return getComputedStyle(token).color;
        });
        const inlineStyle = getComputedStyle(inlineCode);
        const buttonStyle = getComputedStyle(accentButton);
        const linkStyle = getComputedStyle(accentLink);
        const accent = linkStyle.color;
        const paletteAccent = getComputedStyle(root).getPropertyValue('--accent').trim();
        const swatchAccent = getComputedStyle(themeChoice).getPropertyValue('--tp-accent').trim();
        themeChoice.remove();
        const differences = colors.flatMap((color, index) =>
          colors.slice(index + 1).map((other) => colorDifference(color, other)),
        );
        return {
          palette,
          tone,
          accent,
          paletteAccent,
          swatchAccent,
          colors,
          minimumDifference: Math.min(...differences),
          accentButtonContrast: contrast(buttonStyle.color, buttonStyle.backgroundColor),
          accentLinkContrast: contrast(linkStyle.color, linkStyle.backgroundColor),
          minimumContrast: Math.min(
            ...colors.map((color) => contrast(color, background)),
            contrast(inlineStyle.color, inlineStyle.backgroundColor),
          ),
        };
      });
    } finally {
      sample.remove();
      root.dataset.theme = previousTheme ?? '';
      root.dataset.palette = previousPalette ?? '';
    }
  }, themes);

  const signatures = reports.map((report) => report.colors.join('|'));
  const accents = reports.map((report) => report.accent);
  expect(new Set(signatures).size).toBe(themes.length);
  expect(new Set(accents).size, '多套主题仍在复用同一个强调色').toBe(themes.length);
  for (const report of reports) {
    expect(report.paletteAccent, `${report.palette} 强调色值与计算样式不一致`).not.toBe('');
    expect(report.swatchAccent, `${report.palette} 设置页主题缩略图未同步强调色`).toBe(
      report.paletteAccent,
    );
    expect(
      report.accentButtonContrast,
      `${report.palette} 强调色按钮文字对比度不足`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      report.accentLinkContrast,
      `${report.palette} 强调色链接对比度不足`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(new Set(report.colors).size, `${report.palette} 语法色层次不足`).toBe(5);
    if (report.tone === 'light') {
      expect(
        report.minimumDifference,
        `${report.palette} 语法色彼此过于相似`,
      ).toBeGreaterThanOrEqual(35);
    }
    expect(report.minimumContrast, `${report.palette} 代码文字对比度不足`).toBeGreaterThanOrEqual(
      4.5,
    );
  }
});
