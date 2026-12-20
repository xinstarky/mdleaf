// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { createContextEntries, headingAnchorMarkdown, markdownHeadingLink, selectionInside } =
  await import('../../src/app/context-entries.js');
const { t } = await import('../../src/shared/i18n.js');
const { DEFAULT_SETTINGS } = await import('../../src/settings/settings.js');

function makeEntries(overrides: Record<string, unknown> = {}) {
  const deps = {
    getSettings: () => ({ ...DEFAULT_SETTINGS }),
    getTabs: () => [
      {
        id: 'tab-1',
        name: 'a.md',
        path: null,
        contents: '',
        dirty: false,
        persisted: false,
        handle: null,
      },
      {
        id: 'tab-2',
        name: 'b.md',
        path: null,
        contents: '',
        dirty: false,
        persisted: false,
        handle: null,
      },
      {
        id: 'tab-3',
        name: 'c.md',
        path: null,
        contents: '',
        dirty: false,
        persisted: false,
        handle: null,
      },
    ],
    getOutlineResult: () => ({
      roots: [],
      flat: [{ id: 'h-1', text: '标题', depth: 1, offset: 4, line: 1 }],
    }),
    getKnowledgeIndex: () => null,
    getCurrentPath: () => null,
    getSync: () => null,
    editor: {
      getSelectedText: () => '',
      getValue: () => 'hello',
      openSearch: vi.fn(),
      command: vi.fn(),
      view: {
        posAtCoords: () => null,
        dispatch: vi.fn(),
        state: { selection: { main: { from: 0, to: 0 } } },
      },
    },
    outlineView: { updateActive: vi.fn(), collapsed: new Set<string>(), render: vi.fn() },
    imageTools: {
      openLightbox: vi.fn(),
      canRenameImage: () => false,
      renameImage: vi.fn(async () => ''),
    },
    imageRenameDialogBox: { open: vi.fn(async () => null) },
    cutSelection: vi.fn(),
    copySelection: vi.fn(),
    pasteClipboard: vi.fn(),
    runEditorCommand: vi.fn(),
    openLinkDialog: vi.fn(),
    openTranslateDialog: vi.fn(),
    runAiWriting: vi.fn(),
    openPath: vi.fn(async () => undefined),
    exportDocument: vi.fn(),
    newFile: vi.fn(),
    closeTab: vi.fn(),
    closeTabs: vi.fn(),
    openFile: vi.fn(),
    saveFile: vi.fn(),
    openSettings: vi.fn(),
    openCommandPalette: vi.fn(),
    setSuppressCaretSync: vi.fn(),
    cancelCaretFollow: vi.fn(),
    suppressEditorFollowBriefly: vi.fn(),
    narrowLayout: () => false,
    closeOutlineDrawer: vi.fn(),
    ...overrides,
  };
  return createContextEntries(deps as unknown as Parameters<typeof createContextEntries>[0]);
}

describe('context-entries', () => {
  it('markdownHeadingLink 转义标签中的方括号与反斜杠', () => {
    expect(markdownHeadingLink('a[b]\\c', 'id-1')).toBe('[a\\[b\\]\\\\c](#id-1)');
  });

  it('headingAnchorMarkdown 去掉锚点标记并优先使用标题文本', () => {
    const heading = document.createElement('h2');
    const label = document.createElement('span');
    label.textContent = '标题';
    const anchor = document.createElement('a');
    anchor.className = 'heading-anchor';
    anchor.setAttribute('href', '#%E6%A0%87%E9%A2%98');
    anchor.textContent = '#';
    heading.append(label, anchor);
    expect(headingAnchorMarkdown(anchor)).toBe('[标题](#标题)');

    const plain = document.createElement('a');
    plain.setAttribute('href', '#raw');
    expect(headingAnchorMarkdown(plain)).toBe('[raw](#raw)');
  });

  it('selectionInside 在没有选区或选区在根节点外时返回空串', () => {
    const root = document.createElement('div');
    document.body.append(root);
    expect(selectionInside(root)).toBe('');
  });

  it('编辑器右键菜单按选区禁用剪切复制与 AI 动作', () => {
    const entries = makeEntries();
    const menu = entries.editorContextEntries();
    const cut = menu.find((entry) => 'label' in entry && entry.label === t('剪切'));
    expect(cut && 'disabled' in cut ? cut.disabled : false).toBe(true);
    expect(menu.some((entry) => 'label' in entry && entry.label === t('全选'))).toBe(true);
  });

  it('标签页右键菜单关闭其他/右侧的禁用状态与回退', () => {
    const entries = makeEntries();
    const tabElement = document.createElement('button');
    tabElement.dataset.tabId = 'tab-2';
    const menu = entries.tabContextEntries(tabElement);
    const closeOthers = menu.find(
      (entry) => 'label' in entry && entry.label === t('关闭其他标签页'),
    );
    const closeRight = menu.find(
      (entry) => 'label' in entry && entry.label === t('关闭右侧标签页'),
    );
    expect(closeOthers && 'disabled' in closeOthers ? closeOthers.disabled : true).toBe(false);
    expect(closeRight && 'disabled' in closeRight ? closeRight.disabled : true).toBe(false);

    tabElement.dataset.tabId = 'missing';
    expect(
      entries
        .tabContextEntries(tabElement)
        .some((entry) => 'label' in entry && entry.label === t('命令面板…')),
    ).toBe(true);
  });

  it('大纲右键菜单匹配条目，否则回退全局菜单', () => {
    const entries = makeEntries();
    const item = document.createElement('button');
    item.dataset.id = 'h-1';
    const menu = entries.outlineContextEntries(item);
    expect(menu.some((entry) => 'label' in entry && entry.label === t('跳转到标题'))).toBe(true);
    item.dataset.id = 'unknown';
    expect(
      entries
        .outlineContextEntries(item)
        .some((entry) => 'label' in entry && entry.label === t('新建标签页')),
    ).toBe(true);
  });

  it('预览空白处右键菜单提供原文/渲染文本与导出入口', () => {
    const entries = makeEntries();
    const menu = entries.previewContextEntries(document.createElement('div'));
    expect(menu.some((entry) => 'label' in entry && entry.label === t('复制 Markdown 原文'))).toBe(
      true,
    );
    expect(menu.some((entry) => 'label' in entry && entry.label === t('导出独立 HTML…'))).toBe(
      true,
    );
  });
});
