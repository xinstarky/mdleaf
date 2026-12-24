// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { bindMainEvents } = await import('../../src/app/event-bindings.js');

function makeDeps() {
  const editorContent = document.createElement('div');
  const deps = {
    editor: {
      view: { contentDOM: editorContent },
      openSearch: vi.fn(),
      focus: vi.fn(),
      command: vi.fn(),
    },
    settingsUi: {
      openSettings: vi.fn(),
      setAllowHtml: vi.fn(),
      setSetting: vi.fn(),
      settingDisplay: vi.fn(() => ''),
      applySettingChange: vi.fn(),
      refreshCustomCssStatus: vi.fn(),
      syncSettingsUI: vi.fn(),
      syncMenuChecks: vi.fn(),
      applyAllSettings: vi.fn(),
    },
    contextEntries: {
      jumpToOutlineItem: vi.fn(),
      handleWikiLinkClick: vi.fn(),
      copyTextToClipboard: vi.fn(async () => undefined),
      headingAnchorMarkdown: vi.fn(() => ''),
      prepareEditorContext: vi.fn(),
      editorContextEntries: vi.fn(() => []),
      previewContextEntries: vi.fn(() => [{ label: 'preview', run: vi.fn() }]),
      tabContextEntries: vi.fn(() => []),
      outlineContextEntries: vi.fn(() => []),
      globalContextEntries: vi.fn(() => [{ label: 'global', run: vi.fn() }]),
    },
    outlineView: { collapsed: new Set<string>(), render: vi.fn(), updateActive: vi.fn() },
    contextMenu: { open: vi.fn(), close: vi.fn(), isOpen: vi.fn(() => false) },
    windowControls: {
      toggleFullscreen: vi.fn(async () => undefined),
      refreshFullscreen: vi.fn(async () => undefined),
      refresh: vi.fn(async () => undefined),
      bindDesktop: vi.fn(),
    },
    getCommandPalette: () => ({ open: vi.fn() }),
    getMenuController: () => ({ isOpen: () => false, close: vi.fn(), setGroup: vi.fn() }),
    presentation: { isOpen: () => false },
    tableEditor: { open: vi.fn() },
    sidebarResize: { syncBounds: vi.fn() },
    imageTools: {
      insertImageFile: vi.fn(async () => undefined),
      openLightbox: vi.fn(),
      closeLightbox: vi.fn(),
    },
    getSettings: () => ({
      theme: 'light',
      syncScroll: true,
      focusMode: false,
      outline: true,
      language: 'zh',
    }),
    replaceSettings: vi.fn(),
    persistSettings: vi.fn(),
    getSync: () => null,
    getOutlineResult: () => ({ roots: [], flat: [] }),
    getTabs: () => [{ id: 'a' }],
    getRecentFiles: () => [],
    setRecentFiles: vi.fn(),
    renderRecentList: vi.fn(),
    getNoticeActionHandler: () => null,
    setNoticeActionHandler: vi.fn(),
    getAllowUnload: () => false,
    getTranslateSettingsController: () => null,
    getCurrentTargetLanguage: () => 'English',
    syncPreviewTarget: vi.fn(),
    clearPreviousSource: vi.fn(),
    renderNow: vi.fn(),
    syncSystemTone: vi.fn(),
    setView: vi.fn(),
    toggleOutlineDrawer: vi.fn(),
    closeOutlineDrawer: vi.fn(),
    closePopovers: vi.fn(),
    closeHeading: vi.fn(),
    closeRecent: vi.fn(),
    toggleTone: vi.fn(),
    toggleFocusMode: vi.fn(),
    applyFocusMode: vi.fn(),
    runHeading: vi.fn(),
    closeTab: vi.fn(),
    closeActiveTab: vi.fn(),
    newFile: vi.fn(),
    activateTab: vi.fn(),
    cycleTab: vi.fn(),
    activateTabAt: vi.fn(),
    openPath: vi.fn(),
    saveFile: vi.fn(),
    saveAs: vi.fn(),
    loadSample: vi.fn(),
    openFile: vi.fn(),
    openDroppedFile: vi.fn(),
    stopSpeech: vi.fn(),
    cancelHistorySnapshot: vi.fn(),
    captureHistoryForExit: vi.fn(async () => undefined),
    sessionSnapshot: () => ({ tabs: [], activeId: '' }),
    sessionHandles: () => ({}),
    anyDirtyTab: () => false,
    narrowLayout: () => false,
    syncOutlineToggle: vi.fn(),
    startPresentation: vi.fn(),
    openPrintPreview: vi.fn(),
    requestQuit: vi.fn(),
    exportDocument: vi.fn(),
    bindUpdateEvents: vi.fn(),
    onSettingsClosed: vi.fn(),
  };
  return deps;
}

const deps = makeDeps();
bindMainEvents(deps as unknown as Parameters<typeof bindMainEvents>[0]);

beforeEach(() => {
  for (const value of Object.values(deps)) {
    if (typeof value === 'function' && 'mockClear' in value) value.mockClear();
  }
  deps.sidebarResize.syncBounds.mockClear();
  deps.contextMenu.open.mockClear();
  for (const value of Object.values(deps.settingsUi)) {
    if (typeof value === 'function' && 'mockClear' in value) value.mockClear();
  }
  for (const value of Object.values(deps.contextEntries)) {
    if (typeof value === 'function' && 'mockClear' in value) value.mockClear();
  }
  deps.setView.mockClear();
  deps.startPresentation.mockClear();
  deps.sidebarResize.syncBounds.mockClear();
  deps.outlineView.render.mockClear();
  deps.outlineView.updateActive.mockClear();
});

describe('event-bindings', () => {
  it('注册视图切换按钮与更新面板事件', () => {
    const button = document.querySelector<HTMLButtonElement>('[data-view="preview"]');
    if (button === null) throw new Error('view button missing');
    button.click();
    expect(deps.setView).toHaveBeenCalledWith('preview');
  });

  it('预览区域右键菜单交给 controller 渲染上下文菜单', () => {
    const preview = document.getElementById('preview');
    if (preview === null) throw new Error('preview missing');
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 12,
      clientY: 18,
    });
    preview.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(deps.contextEntries.previewContextEntries).toHaveBeenCalledTimes(1);
    expect(deps.contextMenu.open).toHaveBeenCalledWith(12, 18, [
      { label: 'preview', run: expect.any(Function) },
    ]);
  });

  it('F5 启动演示，窗口缩放时同步侧栏边界', () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true }),
    );
    expect(deps.startPresentation).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('resize'));
    expect(deps.sidebarResize.syncBounds).toHaveBeenCalled();
  });

  it('设置面板按钮与关闭按钮事件正常绑定', () => {
    const settingsButton = document.getElementById('settings-button');
    if (settingsButton === null) throw new Error('settings button missing');
    settingsButton.click();
    expect(deps.settingsUi.openSettings).toHaveBeenCalledTimes(1);
  });

  it('设置对话框关闭时把焦点还给设置按钮', () => {
    const settingsButton = document.getElementById('settings-button');
    const dialog = document.getElementById('settings-dialog');
    if (settingsButton === null || dialog === null) throw new Error('settings elements missing');
    const focusSpy = vi.spyOn(settingsButton, 'focus');
    dialog.dispatchEvent(new Event('close'));
    expect(focusSpy).toHaveBeenCalledTimes(1);
    focusSpy.mockRestore();
  });

  it('预览区滚动时按参考线更新大纲，同步驱动的滚动不重复推断', () => {
    const previewPane = document.getElementById('preview-pane');
    if (previewPane === null) throw new Error('preview pane missing');
    const mockSync = {
      isPreviewScrollDriven: vi.fn(() => false),
      cancelFollow: vi.fn(),
      previewOffsetAtReference: vi.fn(() => 42 as number | null),
      previewToEditor: vi.fn(),
    };
    const original = deps.getSync;
    deps.getSync = (() => mockSync) as unknown as typeof deps.getSync;
    try {
      previewPane.dispatchEvent(new Event('scroll'));
      expect(deps.outlineView.updateActive).toHaveBeenCalledWith(42);
      expect(mockSync.cancelFollow).toHaveBeenCalledTimes(1);
      expect(mockSync.previewToEditor).toHaveBeenCalledTimes(1);

      deps.outlineView.updateActive.mockClear();
      mockSync.isPreviewScrollDriven.mockReturnValue(true);
      previewPane.dispatchEvent(new Event('scroll'));
      expect(deps.outlineView.updateActive).not.toHaveBeenCalled();
      expect(mockSync.cancelFollow).toHaveBeenCalledTimes(1);
      expect(mockSync.previewToEditor).toHaveBeenCalledTimes(2);
    } finally {
      deps.getSync = original;
    }
  });
});
