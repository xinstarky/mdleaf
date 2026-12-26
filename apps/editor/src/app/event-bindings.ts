import type { EditorCommand, EditorHandle } from '../editor/editor.js';
import type { ImageTools } from '../editor/image-tools.js';
import type { OutlineResult } from '../editor/outline.js';
import type { OutlineView } from '../editor/outline-view.js';
import type { PresentationController } from '../editor/presentation.js';
import { isExternalHref } from '../editor/preview.js';
import type { TableEditor } from '../editor/table-dialog.js';
import { CUSTOM_THEME_MAX_LENGTH } from '../settings/custom-theme.js';
import {
  applyAppearance,
  DEFAULT_SETTINGS,
  type LanguagePreference,
  normalizeWritingGoal,
  type Settings,
  type ThemeMode,
  type ViewMode,
} from '../settings/settings.js';
import type { SettingsUi } from '../settings/settings-ui.js';
import { bindEditorShortcuts } from '../settings/shortcuts.js';
import {
  customCssClear,
  customCssFile,
  customCssImport,
  customCssInput,
  docButton,
  editorPane,
  emptyOpen,
  emptySample,
  focusExit,
  headingMenu,
  headingTool,
  lightbox,
  notice,
  noticeAction,
  noticeClose,
  outlineBackdrop,
  outlineEl,
  outlineFilter,
  outlineToggle,
  previewEl,
  previewPane,
  recentList,
  recentMenu,
  resetSettings,
  saveStateEl,
  searchButton,
  settingInputs,
  settingsButton,
  settingsDialog,
  shortcutsDialog,
  tabbar,
  themeButton,
  themeChoices,
  translateSettingInputs,
  viewButtons,
} from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { isTranslateSettingKey } from '../translation/translate-flow.js';
import type { TranslateSettingsController } from '../translation/translate-settings.js';
import type { CommandPalette } from '../ui/command-palette.js';
import type { ContextMenuController } from '../ui/context-menu.js';
import type { MenuController } from '../ui/menu-controller.js';
import type { SidebarResizeController } from '../ui/sidebar-resize.js';
import { toast } from '../ui/toast.js';
import type { WindowControls } from '../ui/window-controls.js';
import { saveSession, type WorkspaceSession } from '../workspace/draft.js';
import type { SyncHandle } from '../workspace/sync.js';
import { inDesktop, openExternal } from './bridge.js';
import type { ContextEntries } from './context-entries.js';
import { clearRecent, type RecentFile } from './state.js';

export interface EventBindingsDeps {
  editor: EditorHandle;
  settingsUi: SettingsUi;
  contextEntries: ContextEntries;
  outlineView: OutlineView;
  contextMenu: ContextMenuController;
  windowControls: WindowControls;
  getMenuController(): MenuController;
  getCommandPalette(): CommandPalette;
  presentation: PresentationController;
  tableEditor: TableEditor;
  sidebarResize: SidebarResizeController;
  imageTools: Pick<ImageTools, 'insertImageFile' | 'openLightbox' | 'closeLightbox'>;
  getSettings(): Settings;
  replaceSettings(next: Settings): void;
  persistSettings(): void;
  setTranslateApiKey?(value: string): void;
  getSync(): SyncHandle | null;
  getOutlineResult(): OutlineResult;
  getTabs(): readonly { id: string }[];
  getRecentFiles(): RecentFile[];
  setRecentFiles(files: RecentFile[]): void;
  renderRecentList(): void;
  getNoticeActionHandler(): (() => void) | null;
  setNoticeActionHandler(handler: (() => void) | null): void;
  getAllowUnload(): boolean;
  getTranslateSettingsController(): TranslateSettingsController | null;
  getCurrentTargetLanguage(): string;
  syncPreviewTarget(target: string, force?: boolean): void;
  clearPreviousSource(): void;
  renderNow(forceFull?: boolean): void;
  syncSystemTone(): Promise<void> | void;
  setView(mode: ViewMode): void;
  toggleOutlineDrawer(): void;
  closeOutlineDrawer(): void;
  closePopovers(): void;
  closeHeading(): void;
  closeRecent(): void;
  toggleTone(): void;
  toggleFocusMode(): void;
  applyFocusMode(): void;
  runHeading(depth: number): void;
  closeTab(id: string): Promise<void> | void;
  closeActiveTab(): Promise<void> | void;
  newFile(): Promise<void> | void;
  activateTab(id: string): Promise<void> | void;
  cycleTab(delta: number): void;
  activateTabAt(index: number): void;
  openPath(path: string): Promise<void> | void;
  saveFile(): Promise<unknown> | void;
  saveAs(): Promise<unknown> | void;
  loadSample(): Promise<void> | void;
  openFile(): Promise<void> | void;
  openDroppedFile(file: File): Promise<void> | void;
  stopSpeech(): void;
  cancelHistorySnapshot(): void;
  captureHistoryForExit(): Promise<void>;
  sessionSnapshot(): WorkspaceSession;
  sessionHandles(): Record<string, FileSystemFileHandle>;
  anyDirtyTab(): boolean;
  narrowLayout(): boolean;
  syncOutlineToggle(): void;
  startPresentation(): void;
  openPrintPreview(): void;
  requestQuit(): Promise<void> | void;
  exportDocument(): Promise<void> | void;
  bindUpdateEvents(): void;
}

export function bindMainEvents(deps: EventBindingsDeps): void {
  viewButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.dataset.view as ViewMode | undefined;
      if (mode !== undefined) deps.setView(mode);
    });
  });

  document.querySelector('.view-switch')?.addEventListener('keydown', (event) => {
    if (!(event instanceof KeyboardEvent)) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = viewButtons.findIndex((button) => button.classList.contains('active'));
    const last = viewButtons.length - 1;
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? last
          : Math.min(last, Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1)));
    const next = viewButtons[nextIndex];
    if (next === undefined) return;
    const mode = next.dataset.view as ViewMode | undefined;
    if (mode !== undefined) deps.setView(mode);
    next.focus();
  });

  tabbar.addEventListener('click', (event) => {
    const target = event.target as Element;
    const close = target.closest<HTMLButtonElement>('[data-close-tab]');
    if (close !== null) {
      event.stopPropagation();
      const id = close.dataset.closeTab;
      if (id !== undefined) void deps.closeTab(id);
      return;
    }
    if (target.closest('[data-new-tab]') !== null) {
      void deps.newFile();
      return;
    }
    const tab = target.closest<HTMLElement>('.tab');
    const id = tab?.dataset.tabId;
    if (id !== undefined) void deps.activateTab(id);
  });

  tabbar.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    const tab = (event.target as Element).closest<HTMLElement>('.tab');
    const id = tab?.dataset.tabId;
    if (id !== undefined) {
      event.preventDefault();
      void deps.closeTab(id);
    }
  });

  tabbar.addEventListener('keydown', (event) => {
    const main = (event.target as Element).closest<HTMLElement>('.tab-main');
    if (main === null) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      deps.cycleTab(event.key === 'ArrowLeft' ? -1 : 1);
      requestAnimationFrame(() => {
        tabbar.querySelector<HTMLButtonElement>('.tab.active .tab-main')?.focus();
      });
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      deps.activateTabAt(event.key === 'Home' ? 0 : deps.getTabs().length - 1);
      requestAnimationFrame(() => {
        tabbar.querySelector<HTMLButtonElement>('.tab.active .tab-main')?.focus();
      });
    }
  });

  outlineToggle.addEventListener('click', () => deps.toggleOutlineDrawer());
  outlineBackdrop.addEventListener('click', () => deps.closeOutlineDrawer());

  document.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach((button) => {
    button.addEventListener('click', () => {
      const command = button.dataset.cmd as EditorCommand | 'heading' | 'table' | undefined;
      if (command === undefined) return;
      if (command === 'heading') {
        const show = headingMenu.hidden;
        deps.closePopovers();
        if (show) {
          headingMenu.hidden = false;
          headingTool.setAttribute('aria-expanded', 'true');
        }
        return;
      }
      if (command === 'table') {
        deps.tableEditor.open();
        return;
      }
      deps.editor.command(command);
    });
  });

  headingMenu.addEventListener('click', (event) => {
    const target = event.target as Element;
    const button = target.closest<HTMLButtonElement>('[data-depth]');
    if (button === null) return;
    deps.runHeading(Number(button.dataset.depth ?? 1));
    deps.closeHeading();
  });

  docButton.addEventListener('click', (event) => {
    event.stopPropagation();
    const willOpen = recentMenu.hidden;
    deps.closePopovers();
    if (willOpen) {
      deps.renderRecentList();
      recentMenu.hidden = false;
      docButton.setAttribute('aria-expanded', 'true');
    }
  });

  recentList.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('[data-clear-recent]') !== null) {
      clearRecent();
      deps.setRecentFiles([]);
      deps.renderRecentList();
      return;
    }
    const item = target.closest<HTMLButtonElement>('[data-recent-path]');
    if (item === null) return;
    const path = item.dataset.recentPath;
    deps.closePopovers();
    if (path !== undefined) void deps.openPath(path);
  });

  deps.bindUpdateEvents();

  settingsButton.addEventListener('click', () => deps.settingsUi.openSettings());
  searchButton.addEventListener('click', () => deps.editor.openSearch());
  themeButton.addEventListener('click', () => deps.toggleTone());
  focusExit.addEventListener('click', () => {
    const settings = deps.getSettings();
    if (!settings.focusMode) return;
    settings.focusMode = false;
    deps.persistSettings();
    deps.applyFocusMode();
    deps.settingsUi.syncSettingsUI();
    deps.settingsUi.syncMenuChecks();
  });

  saveStateEl.addEventListener('click', () => void deps.saveFile());

  outlineEl.addEventListener('click', (event) => {
    const target = event.target as Element;
    const caret = target.closest<HTMLButtonElement>('[data-caret]');
    if (caret !== null) {
      const id = caret.dataset.caret;
      if (id !== undefined) {
        if (deps.outlineView.collapsed.has(id)) deps.outlineView.collapsed.delete(id);
        else deps.outlineView.collapsed.add(id);
        deps.outlineView.render(deps.getOutlineResult());
      }
      return;
    }
    const link = target.closest<HTMLButtonElement>('.outline-item');
    if (link === null) return;
    const item = deps.getOutlineResult().flat.find((entry) => entry.id === link.dataset.id);
    if (item === undefined) return;
    deps.contextEntries.jumpToOutlineItem(item);
  });

  outlineEl.addEventListener('keydown', (event) => {
    const link = (event.target as Element).closest<HTMLButtonElement>('.outline-item');
    if (link === null) return;
    const items = [...outlineEl.querySelectorAll<HTMLButtonElement>('.outline-item')];
    const index = items.indexOf(link);
    if (index < 0) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      (event.key === 'Home' ? items[0] : items[items.length - 1])?.focus();
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

    const caret = link
      .closest('.outline-row')
      ?.querySelector<HTMLButtonElement>('.outline-caret:not(.empty)');
    if (caret === null || caret === undefined) return;
    const expanded = caret.getAttribute('aria-expanded') === 'true';
    const shouldToggle = event.key === 'ArrowRight' ? !expanded : expanded;
    if (!shouldToggle) return;

    event.preventDefault();
    const id = link.dataset.id;
    caret.click();
    requestAnimationFrame(() => {
      for (const item of outlineEl.querySelectorAll<HTMLButtonElement>('.outline-item')) {
        if (item.dataset.id !== id) continue;
        item.focus();
        return;
      }
    });
  });

  outlineFilter.addEventListener('input', () => deps.outlineView.render(deps.getOutlineResult()));

  settingsDialog.addEventListener('close', () => {
    settingsButton.focus();
  });
  shortcutsDialog.addEventListener('close', () => deps.editor.focus());

  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
    button.addEventListener('click', () =>
      (button.closest('dialog') as HTMLDialogElement | null)?.close(),
    );
  }

  settingInputs.forEach((input) => {
    input.addEventListener('input', () => {
      const key = input.dataset.setting as keyof Settings | undefined;
      if (key === undefined) return;
      // 安全边界开关要先确认，不能在这里直接落盘
      if (key === 'allowHtml') {
        if (input instanceof HTMLInputElement) void deps.settingsUi.setAllowHtml(input.checked);
        return;
      }
      if (input instanceof HTMLInputElement && input.type === 'checkbox') {
        deps.settingsUi.setSetting(key, input.checked);
      } else if (key === 'customCss' || key === 'docTemplates') {
        deps.settingsUi.setSetting(key, input.value);
      } else if (key === 'writingGoal') {
        deps.settingsUi.setSetting(key, normalizeWritingGoal(Number(input.value)));
      } else {
        deps.settingsUi.setSetting(key, Number(input.value));
      }
      const output = document.querySelector<HTMLOutputElement>(
        `output[data-output-for="${input.id}"]`,
      );
      if (output !== null) {
        output.textContent = deps.settingsUi.settingDisplay(key, deps.getSettings()[key]);
      }
      if (input.type === 'range') deps.settingsUi.applySettingChange(key);
    });
    input.addEventListener('change', () => {
      const key = input.dataset.setting as keyof Settings | undefined;
      if (key === undefined || key === 'allowHtml' || input.type === 'range') return;
      deps.settingsUi.applySettingChange(key);
    });
  });

  customCssImport.addEventListener('click', () => {
    customCssFile.click();
  });

  customCssFile.addEventListener('change', () => {
    const file = customCssFile.files?.[0];
    if (file === undefined) return;
    void (async () => {
      try {
        const text = await file.text();
        if (text.length > CUSTOM_THEME_MAX_LENGTH) {
          toast(t('CSS 文件超过 64 KB 上限'), 'warning');
          return;
        }
        deps.getSettings().customCss = text;
        customCssInput.value = text;
        deps.persistSettings();
        applyAppearance(deps.getSettings());
        deps.settingsUi.refreshCustomCssStatus();
        toast(t('已导入自定义样式'), 'success');
      } catch (error) {
        toast(t('读取 CSS 文件失败：{error}', { error: errorMessage(error) }), 'error', 4200);
      } finally {
        customCssFile.value = '';
      }
    })();
  });

  customCssClear.addEventListener('click', () => {
    deps.getSettings().customCss = '';
    customCssInput.value = '';
    deps.persistSettings();
    applyAppearance(deps.getSettings());
    deps.settingsUi.refreshCustomCssStatus();
    toast(t('已清空自定义样式'), 'info');
  });

  themeChoices.forEach((button) => {
    button.addEventListener('click', () => {
      const choice = button.dataset.themeChoice as ThemeMode | undefined;
      if (choice === undefined) return;
      deps.getSettings().theme = choice;
      deps.settingsUi.applySettingChange('theme');
    });
  });

  translateSettingInputs.forEach((input) => {
    input.addEventListener('input', () => {
      const settings = deps.getSettings();
      const key = input.dataset.translateSetting;
      if (!isTranslateSettingKey(key)) return;
      if (key === 'translateApiKey' && deps.setTranslateApiKey !== undefined) {
        deps.setTranslateApiKey(input.value);
        deps.getTranslateSettingsController()?.refresh();
        return;
      }
      settings[key] = input.value;
      deps.persistSettings();
      deps.getTranslateSettingsController()?.refresh();
    });
    input.addEventListener('change', () => {
      const settings = deps.getSettings();
      const key = input.dataset.translateSetting;
      if (!isTranslateSettingKey(key)) return;
      if (key === 'translateApiKey' && deps.setTranslateApiKey !== undefined) {
        deps.setTranslateApiKey(input.value.trim());
        deps.getTranslateSettingsController()?.refresh();
        return;
      }
      settings[key] = input.value.trim();
      input.value = settings[key];
      deps.persistSettings();
      deps.getTranslateSettingsController()?.refresh();
      if (key === 'translateTarget') {
        deps.syncPreviewTarget(deps.getCurrentTargetLanguage(), false);
      }
    });
  });

  for (const button of document.querySelectorAll<HTMLButtonElement>(
    '#language-switch [data-language]',
  )) {
    button.addEventListener('click', () => {
      const choice = button.dataset.language as LanguagePreference | undefined;
      if (choice === undefined) return;
      deps.getSettings().language = choice;
      deps.settingsUi.applySettingChange('language');
    });
  }

  resetSettings.addEventListener('click', () => {
    deps.replaceSettings({ ...DEFAULT_SETTINGS });
    deps.persistSettings();
    deps.settingsUi.applyAllSettings();
    deps.getTranslateSettingsController()?.reset();
    void deps.syncSystemTone();
    deps.clearPreviousSource();
    deps.renderNow();
    toast(t('已恢复默认设置'), 'success');
  });

  noticeClose.addEventListener('click', () => {
    notice.hidden = true;
  });

  noticeAction.addEventListener('click', () => {
    const run = deps.getNoticeActionHandler();
    notice.hidden = true;
    noticeAction.hidden = true;
    deps.setNoticeActionHandler(null);
    run?.();
  });

  deps.editor.view.contentDOM.addEventListener(
    'paste',
    (event) => {
      const items = event.clipboardData?.items;
      if (items === undefined) return;
      for (const item of items) {
        if (!item.type.startsWith('image/')) continue;
        const file = item.getAsFile();
        if (file !== null) {
          event.preventDefault();
          void deps.imageTools.insertImageFile(file);
        }
        return;
      }
    },
    true,
  );

  if (editorPane !== null) {
    editorPane.addEventListener(
      'dragover',
      (event) => {
        if (event.dataTransfer?.types.includes('Files') === true) event.preventDefault();
      },
      true,
    );
    editorPane.addEventListener(
      'drop',
      (event) => {
        // 桌面端由 Tauri 原生 drag-drop 接管，避免同一文件被处理两次
        if (inDesktop()) return;
        const files = [...(event.dataTransfer?.files ?? [])];
        const image = files.find((candidate) => candidate.type.startsWith('image/'));
        if (image !== undefined) {
          event.preventDefault();
          void deps.imageTools.insertImageFile(image);
          return;
        }
        const markdown = files.find(
          (candidate) =>
            /\.(md|markdown|mdx|txt)$/iu.test(candidate.name) ||
            candidate.type === 'text/markdown' ||
            candidate.type === 'text/plain',
        );
        if (markdown !== undefined) {
          event.preventDefault();
          void deps.openDroppedFile(markdown);
        }
      },
      true,
    );
  }

  previewEl.addEventListener(
    'click',
    (event) => {
      const target = event.target as Element;
      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (anchor !== null) {
        const href = anchor.getAttribute('href') ?? '';
        if (anchor.classList.contains('wiki-link')) {
          event.preventDefault();
          deps.contextEntries.handleWikiLinkClick(
            anchor.dataset.wikiTarget ?? '',
            anchor.dataset.wikiSection ?? '',
          );
          return;
        }
        if (anchor.classList.contains('heading-anchor')) {
          event.preventDefault();
          void deps.contextEntries.copyTextToClipboard(
            deps.contextEntries.headingAnchorMarkdown(anchor),
            t('已复制 Markdown 链接'),
          );
          return;
        }
        if (isExternalHref(href)) {
          if (inDesktop()) {
            event.preventDefault();
            void openExternal(href).catch((error: unknown) => {
              toast(t('无法打开链接：{error}', { error: errorMessage(error) }), 'error', 3200);
            });
          }
          return;
        }
        // 除页内锚点（#...）外，不允许链接在应用窗口内导航：
        // 相对路径、协议相对地址（//evil.example）等若放行会把整个应用窗口带去外部页面。
        if (!href.startsWith('#')) {
          event.preventDefault();
        }
        return;
      }
      const image = target.closest<HTMLImageElement>('img.zoomable');
      if (image !== null) deps.imageTools.openLightbox(image.src, image.alt);
    },
    false,
  );

  previewEl.addEventListener(
    'auxclick',
    (event) => {
      if (event.button !== 1) return;
      const target = event.target as Element;
      if (target.closest('a[href]') !== null) event.preventDefault();
    },
    false,
  );

  previewPane.addEventListener(
    'scroll',
    () => {
      const sync = deps.getSync();
      // 由编辑器同步驱动的预览滚动不重复推断大纲，避免平滑跟随过程中高亮来回跳；
      // 用户直接滚动预览（包括关闭滚动同步或仅预览视图）时按预览参考线更新大纲，
      // 同时取消尚未结束的平滑跟随，防止动画把视图拉回旧位置。
      if (sync !== null && !sync.isPreviewScrollDriven()) {
        sync.cancelFollow();
        const offset = sync.previewOffsetAtReference();
        if (offset !== null) deps.outlineView.updateActive(offset);
      }
      if (deps.getSettings().syncScroll) sync?.previewToEditor();
    },
    { passive: true },
  );
  // 用户主动操作预览时立即停止尚未结束的平滑跟随，让滚动控制权交还给用户
  previewPane.addEventListener('wheel', () => deps.getSync()?.cancelFollow(), { passive: true });
  previewPane.addEventListener('pointerdown', () => deps.getSync()?.cancelFollow(), {
    passive: true,
  });

  emptySample.addEventListener('click', () => void deps.loadSample());
  emptyOpen.addEventListener('click', () => void deps.openFile());

  window.addEventListener('beforeunload', (event) => {
    deps.stopSpeech();
    deps.cancelHistorySnapshot();
    void deps.captureHistoryForExit();
    const snapshot = deps.sessionSnapshot();
    void saveSession(snapshot, deps.sessionHandles());
    if (!deps.anyDirtyTab() || deps.getAllowUnload()) return;
    event.preventDefault();
    event.returnValue = '';
  });

  window.addEventListener('resize', () => {
    if (!deps.narrowLayout()) deps.closeOutlineDrawer();
    deps.sidebarResize.syncBounds();
    deps.syncOutlineToggle();
  });

  document.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('#recent-menu') === null && target.closest('#doc-button') === null)
      deps.closeRecent();
    if (target.closest('#heading-menu') === null && target.closest('#heading-tool') === null)
      deps.closeHeading();
  });

  document.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target === null) return;
    if (target.closest('.language-menu') !== null) return;
    if (
      target.closest(
        'dialog, input, textarea, select, [contenteditable="true"]:not(.cm-content)',
      ) !== null
    ) {
      return;
    }

    const editorContent = target.closest('.cm-content');
    if (editorContent !== null) {
      event.preventDefault();
      deps.contextEntries.prepareEditorContext(event);
      deps.contextMenu.open(
        event.clientX,
        event.clientY,
        deps.contextEntries.editorContextEntries(),
      );
      return;
    }
    if (previewEl.contains(target)) {
      event.preventDefault();
      deps.contextMenu.open(
        event.clientX,
        event.clientY,
        deps.contextEntries.previewContextEntries(target),
      );
      return;
    }
    const tabElement = target.closest<HTMLElement>('.tab');
    if (tabElement !== null && tabbar.contains(tabElement)) {
      event.preventDefault();
      deps.contextMenu.open(
        event.clientX,
        event.clientY,
        deps.contextEntries.tabContextEntries(tabElement),
      );
      return;
    }
    const outlineItemElement =
      target.closest<HTMLElement>('.outline-item') ??
      target.closest('.outline-row')?.querySelector<HTMLElement>('.outline-item') ??
      null;
    if (outlineItemElement !== null && outlineEl.contains(outlineItemElement)) {
      event.preventDefault();
      deps.contextMenu.open(
        event.clientX,
        event.clientY,
        deps.contextEntries.outlineContextEntries(outlineItemElement),
      );
      return;
    }
    event.preventDefault();
    deps.contextMenu.open(event.clientX, event.clientY, deps.contextEntries.globalContextEntries());
  });

  bindEditorShortcuts(
    {
      cycleTab: (delta) => deps.cycleTab(delta),
      newFile: () => void deps.newFile(),
      closeActiveTab: () => void deps.closeActiveTab(),
      activateTabAt: (index) => deps.activateTabAt(index),
      toggleFullscreen: () => void deps.windowControls.toggleFullscreen(),
      openPalette: () => deps.getCommandPalette().open(),
      toggleFocusMode: () => deps.toggleFocusMode(),
      openPrintPreview: () => deps.openPrintPreview(),
      save: () => void deps.saveFile(),
      saveAs: () => void deps.saveAs(),
      openFile: () => void deps.openFile(),
      openSettings: () => deps.settingsUi.openSettings(),
      openShortcuts: () => {
        if (!shortcutsDialog.open) shortcutsDialog.showModal();
      },
      exportDocument: () => void deps.exportDocument(),
      openSearch: () => deps.editor.openSearch(),
      toggleTone: () => deps.toggleTone(),
      setView: (mode) => deps.setView(mode),
      requestQuit: () => void deps.requestQuit(),
      closeMenu: () => {
        if (!deps.getMenuController().isOpen()) return false;
        deps.getMenuController().close(true);
        return true;
      },
      closePopovers: () => deps.closePopovers(),
      isLightboxOpen: () => !lightbox.hidden,
      closeLightbox: () => deps.imageTools.closeLightbox(),
    },
    inDesktop,
  );

  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key !== 'F5') return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (document.querySelector('dialog[open]') !== null) return;
    if (deps.presentation.isOpen()) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('input, textarea, select, [contenteditable="true"]:not(.cm-content)') !== null
    ) {
      return;
    }
    event.preventDefault();
    deps.startPresentation();
  });
}
