import type { EditorHandle } from '../editor/editor.js';
import {
  applyTheme,
  applyTone,
  resolvedTheme,
  type Settings,
  type ThemeMode,
  type ThemeTone,
  type ViewMode,
  watchSystemTheme,
} from '../settings/settings.js';
import {
  focusExit,
  outlineBackdrop,
  outlineToggle,
  themeButton,
  viewButtons,
} from '../shared/dom.js';
import { t } from '../shared/i18n.js';
import { icon } from '../shared/icons.js';
import { toast } from '../ui/toast.js';
import { REFERENCE_FRACTION, type SyncHandle } from '../workspace/sync.js';
import {
  desktopOnThemeChanged,
  desktopSetWindowTheme,
  desktopWindowTheme,
  inDesktop,
} from './bridge.js';

export interface ViewLayoutDeps {
  getSettings(): Settings;
  persistSettings(): void;
  syncSettingsUI(): void;
  syncMenuChecks(): void;
  getEditor(): EditorHandle;
  getSync(): SyncHandle | null;
  getTheme(): ThemeTone;
  setTheme(theme: ThemeTone): void;
  renderNow(forceFull?: boolean): void;
}

export interface ViewLayout {
  setView(mode: ViewMode, persist?: boolean): void;
  outlineVisible(): boolean;
  syncOutlineToggle(): void;
  applyOutlineSetting(): void;
  applyFocusMode(): void;
  toggleFocusMode(): void;
  narrowLayout(): boolean;
  closeOutlineDrawer(): void;
  toggleOutlineDrawer(): void;
  renderThemeButton(): void;
  updateThemeButton(): void;
  syncSystemTone(): Promise<void>;
  toggleTone(): void;
  bindThemeEvents(): void;
}

export function createViewLayout(deps: ViewLayoutDeps): ViewLayout {
  function setView(mode: ViewMode, persist = true): void {
    const settings = deps.getSettings();
    const sync = deps.getSync();
    const editor = deps.getEditor();
    sync?.cancelFollow();
    const previous = document.body.dataset.view as ViewMode | undefined;
    // 切换视图时把当前阅读位置换算成源码偏移，在新视图显示后恢复。
    // 隐藏的编辑器或预览没有布局尺寸，不能直接复用滚动像素值。
    let positionOffset: number | null = null;
    if (previous === 'edit' && (mode === 'preview' || mode === 'split')) {
      positionOffset = editor.getVisibleOffset(REFERENCE_FRACTION);
    } else if (previous === 'preview' && (mode === 'edit' || mode === 'split')) {
      positionOffset = sync?.previewOffsetAtReference() ?? null;
    }
    settings.view = mode;
    document.body.dataset.view = mode;
    for (const button of viewButtons) {
      const active = button.dataset.view === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    if (positionOffset !== null) {
      if (previous === 'edit') sync?.scrollPreviewToOffset(positionOffset);
      else if (previous === 'preview') sync?.scrollEditorToOffset(positionOffset);
    }
    if (persist) deps.persistSettings();
    deps.syncMenuChecks();
  }

  function outlineVisible(): boolean {
    const settings = deps.getSettings();
    if (narrowLayout()) {
      return settings.outline && document.body.classList.contains('outline-open');
    }
    return settings.outline;
  }

  function syncOutlineToggle(): void {
    const visible = outlineVisible();
    outlineToggle.setAttribute('aria-pressed', String(visible));
    outlineToggle.classList.toggle('active', visible);
  }

  function applyOutlineSetting(): void {
    const settings = deps.getSettings();
    document.documentElement.dataset.outline = settings.outline ? 'on' : 'off';
    if (!settings.outline) closeOutlineDrawer();
    syncOutlineToggle();
  }

  function applyFocusMode(): void {
    const settings = deps.getSettings();
    document.documentElement.dataset.focus = settings.focusMode ? 'on' : 'off';
    focusExit.hidden = !settings.focusMode;
    if (settings.focusMode) closeOutlineDrawer();
  }

  function toggleFocusMode(): void {
    const settings = deps.getSettings();
    settings.focusMode = !settings.focusMode;
    deps.persistSettings();
    applyFocusMode();
    deps.syncSettingsUI();
    deps.syncMenuChecks();
    toast(t(settings.focusMode ? '已进入专注模式' : '已退出专注模式'), 'info', 1600);
  }

  function narrowLayout(): boolean {
    return window.matchMedia('(max-width: 980px)').matches;
  }

  function closeOutlineDrawer(): void {
    document.body.classList.remove('outline-open');
    outlineBackdrop.hidden = true;
    syncOutlineToggle();
  }

  function toggleOutlineDrawer(): void {
    const settings = deps.getSettings();
    if (!narrowLayout()) {
      settings.outline = !settings.outline;
      deps.persistSettings();
      applyOutlineSetting();
      deps.syncSettingsUI();
      deps.syncMenuChecks();
      return;
    }
    if (!settings.outline) {
      settings.outline = true;
      deps.persistSettings();
      applyOutlineSetting();
      deps.syncSettingsUI();
      deps.syncMenuChecks();
    }
    const open = !document.body.classList.contains('outline-open');
    document.body.classList.toggle('outline-open', open);
    outlineBackdrop.hidden = !open;
    syncOutlineToggle();
  }

  function renderThemeButton(): void {
    const theme = deps.getTheme();
    themeButton.innerHTML = icon(theme === 'dark' ? 'moon' : 'sun');
    const action = t(theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
    themeButton.title = action;
    themeButton.setAttribute('aria-label', action);
  }

  function updateThemeButton(): void {
    /* 跟随系统时传 null，解除窗口主题锁定，让系统深浅色变化能继续生效 */
    void desktopSetWindowTheme(deps.getSettings().theme === 'system' ? null : deps.getTheme());
    renderThemeButton();
  }

  /** 系统模式下以窗口实际主题为准，避免 WebView2 被上一次显式主题锁定 */
  async function syncSystemTone(): Promise<void> {
    const settings = deps.getSettings();
    if (!inDesktop() || settings.theme !== 'system') return;
    await desktopSetWindowTheme(null);
    const tone = await desktopWindowTheme();
    if (tone === null || tone === deps.getTheme()) return;
    deps.setTheme(tone);
    applyTone(tone);
    renderThemeButton();
    deps.renderNow(true);
  }

  /** 标题栏按钮只在浅色 / 深色之间切换，具体配色仍由设置里的主题决定 */
  function toggleTone(): void {
    const settings = deps.getSettings();
    const next: ThemeMode = resolvedTheme(settings.theme) === 'dark' ? 'light' : 'dark';
    settings.theme = next;
    deps.persistSettings();
    deps.setTheme(applyTheme(settings.theme));
    updateThemeButton();
    deps.syncSettingsUI();
    deps.syncMenuChecks();
    deps.renderNow(true);
  }

  function bindThemeEvents(): void {
    /* 桌面端直接监听系统主题变化，避免 WebView2 媒体查询延迟或失准 */
    desktopOnThemeChanged((next) => {
      if (deps.getSettings().theme !== 'system') return;
      deps.setTheme(next);
      applyTone(next);
      renderThemeButton();
      deps.renderNow(true);
    });

    watchSystemTheme(() => {
      if (deps.getSettings().theme !== 'system') return;
      deps.setTheme(applyTheme('system'));
      updateThemeButton();
      void syncSystemTone();
      deps.renderNow(true);
    });

    window.addEventListener('focus', () => {
      if (deps.getSettings().theme !== 'system') return;
      const next = resolvedTheme('system');
      if (next !== deps.getTheme()) {
        deps.setTheme(applyTheme('system'));
        updateThemeButton();
        deps.renderNow(true);
      }
      void syncSystemTone();
    });
  }

  return {
    setView,
    outlineVisible,
    syncOutlineToggle,
    applyOutlineSetting,
    applyFocusMode,
    toggleFocusMode,
    narrowLayout,
    closeOutlineDrawer,
    toggleOutlineDrawer,
    renderThemeButton,
    updateThemeButton,
    syncSystemTone,
    toggleTone,
    bindThemeEvents,
  };
}
