import { desktopSetAlwaysOnTop, desktopSetUiLanguage, inDesktop } from '../app/bridge.js';
import { TOGGLE_IDS, type ToggleId } from '../app/menu.js';
import type { EditorHandle } from '../editor/editor.js';
import type { SpeechState } from '../editor/speech.js';
import {
  customCssStatus,
  menubar,
  settingInputs,
  settingsDialog,
  themeChoices,
  translateSettingInputs,
} from '../shared/dom.js';
import {
  resolveUiLanguage,
  setUiLanguage,
  t,
  translateStaticDom,
  uiLanguage,
} from '../shared/i18n.js';
import { isTranslateSettingKey } from '../translation/translate-flow.js';
import type { TranslateSettingsController } from '../translation/translate-settings.js';
import { sanitizeCustomCss } from './custom-theme.js';
import { applyAppearance, type Settings, type ViewMode } from './settings.js';

export function settingDisplay(key: keyof Settings, value: unknown): string {
  if (key === 'editorFontSize' || key === 'readingFontSize') return `${String(value)}px`;
  if (key === 'editorLineHeight' || key === 'readingLineHeight') return Number(value).toFixed(2);
  if (key === 'readingWidth') return `${String(value)}rem`;
  return String(value);
}

export interface SettingsUiDeps {
  getSettings(): Settings;
  persistSettings(): void;
  applyThemeToState(): void;
  updateThemeButton(): void;
  renderThemeButton(): void;
  syncSystemTone(): Promise<void> | void;
  renderNow(forceFull?: boolean): void;
  applyOutlineSetting(): void;
  applyFocusMode(): void;
  setView(mode: ViewMode, persist?: boolean): void;
  updateBadges(): void;
  updateFileName(): void;
  syncSpeechUi(state: SpeechState): void;
  speechState(): SpeechState;
  currentTargetLanguage(): string;
  syncPreviewTarget(target: string, force?: boolean): void;
  autoCheckUpdates(): Promise<void>;
  confirmAllowHtml(message: string, okText: string, title: string): Promise<boolean>;
  syncSidebarBounds(): void;
  isDirty(): boolean;
  activateSettingsTab(tab: string): void;
  /** 设置面板打开后触发（用于进入许可页时强制复核授权状态） */
  onSettingsOpened?: () => void;
  syncLicensePanelUI(): void;
  getTranslateSettingsController(): TranslateSettingsController | null;
  syncUpdateUI(): void;
  editor: Pick<
    EditorHandle,
    | 'setLineNumbers'
    | 'setSpellcheck'
    | 'setSnippets'
    | 'setLintHints'
    | 'getValue'
    | 'syncLanguage'
  >;
  autosave: { schedule(): void; cancel(): void };
  statusBar: { updateStats(value: string): void };
}

export interface SettingsUi {
  settingDisplay(key: keyof Settings, value: unknown): string;
  setSetting(key: keyof Settings, value: unknown): void;
  applySettingChange(key: keyof Settings): void;
  setAllowHtml(next: boolean): Promise<void>;
  refreshCustomCssStatus(): void;
  syncSettingsUI(): void;
  syncMenuChecks(): void;
  openSettings(tab?: string, focus?: keyof Settings): void;
  applyAllSettings(): void;
}

export function createSettingsUi(deps: SettingsUiDeps): SettingsUi {
  function setSetting(key: keyof Settings, value: unknown): void {
    (deps.getSettings() as unknown as Record<string, unknown>)[key] = value;
  }

  function applySettingChange(key: keyof Settings): void {
    const settings = deps.getSettings();
    deps.persistSettings();
    switch (key) {
      case 'theme':
        deps.applyThemeToState();
        deps.updateThemeButton();
        void deps.syncSystemTone();
        deps.renderNow(true);
        break;
      case 'gfm':
      case 'allowHtml':
      case 'math':
      case 'mermaid':
        deps.renderNow();
        break;
      case 'blockRemoteContent':
        deps.renderNow(true);
        break;
      case 'outline':
        deps.applyOutlineSetting();
        break;
      case 'focusMode':
        deps.applyFocusMode();
        break;
      case 'alwaysOnTop':
        if (inDesktop()) void desktopSetAlwaysOnTop(settings.alwaysOnTop);
        break;
      case 'lineNumbers':
        deps.editor.setLineNumbers(settings.lineNumbers);
        break;
      case 'spellcheck':
        deps.editor.setSpellcheck(settings.spellcheck);
        break;
      case 'snippets':
        deps.editor.setSnippets(settings.snippets);
        break;
      case 'lintHints':
        deps.editor.setLintHints(settings.lintHints);
        break;
      case 'autosave':
        if (settings.autosave) {
          if (deps.isDirty()) deps.autosave.schedule();
        } else deps.autosave.cancel();
        break;
      case 'checkUpdates':
        if (settings.checkUpdates) void deps.autoCheckUpdates();
        break;
      case 'view':
        deps.setView(settings.view, false);
        break;
      case 'editorFontSize':
      case 'editorLineHeight':
      case 'readingWidth':
      case 'readingFontSize':
      case 'readingLineHeight':
        applyAppearance(settings);
        break;
      case 'customCss':
        applyAppearance(settings);
        break;
      case 'splitRatio':
        document.documentElement.style.setProperty('--split-left', `${settings.splitRatio * 100}%`);
        break;
      case 'outlineWidth':
        applyAppearance(settings);
        break;
      case 'writingGoal':
        deps.statusBar.updateStats(deps.editor.getValue());
        break;
      case 'syncScroll':
        break;
      case 'language':
        setUiLanguage(resolveUiLanguage(settings.language));
        translateStaticDom();
        if (inDesktop()) void desktopSetUiLanguage(uiLanguage());
        deps.syncSpeechUi(deps.speechState());
        deps.editor.syncLanguage();
        deps.updateFileName();
        deps.updateBadges();
        deps.renderThemeButton();
        deps.syncPreviewTarget(deps.currentTargetLanguage(), false);
        deps.statusBar.updateStats(deps.editor.getValue());
        deps.renderNow(true);
        break;
    }
    syncSettingsUI();
    syncMenuChecks();
    deps.updateBadges();
  }

  /**
   * 「允许原始 HTML」是安全边界开关：开启后文档里的 HTML 原样进入预览 DOM，
   * 内联事件处理器属性（onerror / onload / ontoggle）就成了脚本执行点，
   * 而这份设置会写进 localStorage 永久生效。所以开启必须过一次确认，
   * 取消时设置、存储、菜单 aria-checked、复选框都不留痕迹；关闭不需要确认。
   *
   * 视图菜单与设置面板复选框是两个独立入口，都走这里，避免只堵住一半。
   */
  async function setAllowHtml(next: boolean): Promise<void> {
    const settings = deps.getSettings();
    if (next && !settings.allowHtml) {
      // 同一个文档不能叠两个 showModal 对话框：设置面板开着时先让位给确认框
      const reopenSettings = settingsDialog.open;
      if (reopenSettings) settingsDialog.close();
      const ok = await deps.confirmAllowHtml(
        t(
          '开启后，文档中的 HTML 会原样进入预览，包括 onerror 这类事件处理器属性。恶意文档可以借此在本机执行脚本，请只在处理你自己信任的文档时开启。',
        ),
        t('仍要开启'),
        t('允许原始 HTML'),
      );
      if (reopenSettings) settingsDialog.showModal();
      if (!ok) {
        // 复选框与菜单勾回到原状态，localStorage 不动
        syncSettingsUI();
        syncMenuChecks();
        return;
      }
    }
    deps.getSettings().allowHtml = next;
    deps.persistSettings();
    syncSettingsUI();
    syncMenuChecks();
    deps.renderNow();
  }

  function refreshCustomCssStatus(): void {
    const settings = deps.getSettings();
    const result = sanitizeCustomCss(settings.customCss);
    if (settings.customCss.trim() !== '' && result.removed > 0) {
      customCssStatus.textContent = t('已移除 {count} 处不安全的 @import 或外部 url()', {
        count: result.removed,
      });
      customCssStatus.dataset.tone = 'warning';
      customCssStatus.hidden = false;
      return;
    }
    customCssStatus.textContent = '';
    customCssStatus.hidden = true;
    delete customCssStatus.dataset.tone;
  }

  function syncSettingsUI(): void {
    const settings = deps.getSettings();
    for (const input of settingInputs) {
      const key = input.dataset.setting as keyof Settings | undefined;
      if (key === undefined) continue;
      const value = settings[key];
      if (input instanceof HTMLInputElement && input.type === 'checkbox')
        input.checked = Boolean(value);
      else input.value = String(value);
      const output = document.querySelector<HTMLOutputElement>(
        `output[data-output-for="${input.id}"]`,
      );
      if (output !== null) output.textContent = settingDisplay(key, value);
    }
    for (const input of translateSettingInputs) {
      const key = input.dataset.translateSetting;
      if (!isTranslateSettingKey(key)) continue;
      input.value = settings[key];
    }
    for (const button of themeChoices) {
      const active = button.dataset.themeChoice === settings.theme;
      button.classList.toggle('active', active);
      button.setAttribute('aria-checked', String(active));
    }
    for (const button of document.querySelectorAll<HTMLButtonElement>(
      '#language-switch [data-language]',
    )) {
      const active = button.dataset.language === settings.language;
      button.classList.toggle('active', active);
      button.setAttribute('aria-checked', String(active));
    }
    deps.getTranslateSettingsController()?.refresh();
    deps.updateBadges();
    refreshCustomCssStatus();
    deps.syncLicensePanelUI();
    deps.syncUpdateUI();
  }

  function syncMenuChecks(): void {
    const settings = deps.getSettings();
    const values: Record<ToggleId, boolean> = {
      outline: settings.outline,
      sync: settings.syncScroll,
      focus: settings.focusMode,
      gfm: settings.gfm,
      'allow-html': settings.allowHtml,
      math: settings.math,
      mermaid: settings.mermaid,
    };
    for (const id of TOGGLE_IDS) {
      const checked = String(values[id]);
      for (const row of menubar.querySelectorAll<HTMLElement>(`[data-menu-check="${id}"]`)) {
        row.dataset.checked = checked;
        row.setAttribute('aria-checked', checked);
      }
    }
    for (const row of menubar.querySelectorAll<HTMLElement>('[data-menu-view]')) {
      const active = String(row.dataset.menuView === settings.view);
      row.dataset.active = active;
      row.setAttribute('aria-checked', active);
    }
  }

  function findSettingInput(focus: keyof Settings): HTMLInputElement | HTMLTextAreaElement | null {
    const translateInput = translateSettingInputs.find(
      (input) => input.dataset.translateSetting === focus,
    );
    if (translateInput !== undefined) return translateInput;
    return settingInputs.find((input) => input.dataset.setting === focus) ?? null;
  }

  function openSettings(tab?: string, focus?: keyof Settings): void {
    if (tab !== undefined) deps.activateSettingsTab(tab);
    syncSettingsUI();
    if (!settingsDialog.open) settingsDialog.showModal();
    deps.onSettingsOpened?.();
    if (focus === undefined) return;
    const input = findSettingInput(focus);
    if (input === null) return;
    input.focus();
    if (typeof input.scrollIntoView === 'function') {
      input.scrollIntoView({ block: 'nearest' });
    }
  }

  function applyAllSettings(): void {
    const settings = deps.getSettings();
    setUiLanguage(resolveUiLanguage(settings.language));
    translateStaticDom();
    if (inDesktop()) void desktopSetUiLanguage(uiLanguage());
    deps.editor.syncLanguage();
    deps.applyThemeToState();
    applyAppearance(settings);
    deps.applyOutlineSetting();
    deps.applyFocusMode();
    if (inDesktop()) void desktopSetAlwaysOnTop(settings.alwaysOnTop);
    deps.editor.setLineNumbers(settings.lineNumbers);
    deps.editor.setSpellcheck(settings.spellcheck);
    deps.editor.setSnippets(settings.snippets);
    deps.editor.setLintHints(settings.lintHints);
    if (!settings.autosave) deps.autosave.cancel();
    deps.updateThemeButton();
    deps.setView(settings.view, false);
    deps.syncSidebarBounds();
    syncSettingsUI();
    syncMenuChecks();
    deps.syncPreviewTarget(deps.currentTargetLanguage(), false);
  }

  return {
    settingDisplay,
    setSetting,
    applySettingChange,
    setAllowHtml,
    refreshCustomCssStatus,
    syncSettingsUI,
    syncMenuChecks,
    openSettings,
    applyAllSettings,
  };
}
