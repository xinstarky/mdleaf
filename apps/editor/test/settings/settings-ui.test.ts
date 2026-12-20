// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { createSettingsUi, settingDisplay } = await import('../../src/settings/settings-ui.js');
const { DEFAULT_SETTINGS } = await import('../../src/settings/settings.js');
const { t } = await import('../../src/shared/i18n.js');

function makeUi(settings = { ...DEFAULT_SETTINGS }) {
  const deps = {
    getSettings: () => settings,
    persistSettings: vi.fn(),
    applyThemeToState: vi.fn(),
    updateThemeButton: vi.fn(),
    renderThemeButton: vi.fn(),
    syncSystemTone: vi.fn(),
    renderNow: vi.fn(),
    applyOutlineSetting: vi.fn(),
    applyFocusMode: vi.fn(),
    setView: vi.fn(),
    updateBadges: vi.fn(),
    updateFileName: vi.fn(),
    syncSpeechUi: vi.fn(),
    speechState: () => 'idle',
    currentTargetLanguage: () => 'English',
    syncPreviewTarget: vi.fn(),
    autoCheckUpdates: vi.fn(async () => undefined),
    confirmAllowHtml: vi.fn(async () => true),
    syncSidebarBounds: vi.fn(),
    isDirty: () => false,
    activateSettingsTab: vi.fn(),
    onSettingsOpened: vi.fn(),
    syncLicensePanelUI: vi.fn(),
    getTranslateSettingsController: () => ({ refresh: vi.fn(), reset: vi.fn() }) as never,
    syncUpdateUI: vi.fn(),
    editor: {
      setLineNumbers: vi.fn(),
      setSpellcheck: vi.fn(),
      setSnippets: vi.fn(),
      setLintHints: vi.fn(),
      getValue: () => '',
      syncLanguage: vi.fn(),
    },
    autosave: { schedule: vi.fn(), cancel: vi.fn() },
    statusBar: { updateStats: vi.fn() },
  };
  return {
    deps,
    ui: createSettingsUi(deps as unknown as Parameters<typeof createSettingsUi>[0]),
  };
}

describe('settings-ui', () => {
  it('settingDisplay 按设置类型格式化显示值', () => {
    expect(settingDisplay('editorFontSize', 16)).toBe('16px');
    expect(settingDisplay('readingFontSize', 18)).toBe('18px');
    expect(settingDisplay('editorLineHeight', 1.5)).toBe('1.50');
    expect(settingDisplay('readingWidth', 42)).toBe('42rem');
    expect(settingDisplay('theme', 'dark')).toBe('dark');
  });

  it('setSetting 修改当前设置对象，applySettingChange 触发对应副作用', () => {
    const settings = { ...DEFAULT_SETTINGS };
    const { deps, ui } = makeUi(settings);
    ui.setSetting('gfm', true);
    expect(settings.gfm).toBe(true);
    ui.applySettingChange('gfm');
    expect(deps.persistSettings).toHaveBeenCalledTimes(1);
    expect(deps.renderNow).toHaveBeenCalledWith();
    expect(deps.updateBadges).toHaveBeenCalledTimes(2);

    ui.applySettingChange('outline');
    expect(deps.applyOutlineSetting).toHaveBeenCalledTimes(1);
    ui.applySettingChange('focusMode');
    expect(deps.applyFocusMode).toHaveBeenCalledTimes(1);
    ui.applySettingChange('theme');
    expect(deps.applyThemeToState).toHaveBeenCalledTimes(1);
    expect(deps.updateThemeButton).toHaveBeenCalledTimes(1);
    expect(deps.syncSystemTone).toHaveBeenCalledTimes(1);
    expect(deps.renderNow).toHaveBeenLastCalledWith(true);
  });

  it('setAllowHtml 取消确认时不写入设置', async () => {
    const settings = { ...DEFAULT_SETTINGS, allowHtml: false };
    const { deps, ui } = makeUi(settings);
    deps.confirmAllowHtml.mockResolvedValueOnce(false);
    await ui.setAllowHtml(true);
    expect(settings.allowHtml).toBe(false);
    expect(deps.persistSettings).not.toHaveBeenCalled();

    deps.confirmAllowHtml.mockResolvedValueOnce(true);
    await ui.setAllowHtml(true);
    expect(settings.allowHtml).toBe(true);
    expect(deps.persistSettings).toHaveBeenCalledTimes(1);
    expect(deps.renderNow).toHaveBeenCalledTimes(1);
  });

  it('refreshCustomCssStatus 对移除的不安全规则给出警告提示', () => {
    const settings = { ...DEFAULT_SETTINGS, customCss: '@import "https://evil.example/x.css";' };
    const { ui } = makeUi(settings);
    ui.refreshCustomCssStatus();
    const status = document.getElementById('custom-css-status');
    expect(status?.hidden).toBe(false);
    expect(status?.dataset.tone).toBe('warning');
    expect(status?.textContent).toBe(
      t('已移除 {count} 处不安全的 @import 或外部 url()', { count: 1 }),
    );
  });

  it('syncSettingsUI 与 syncMenuChecks 同步输入框与菜单勾选', () => {
    const settings = { ...DEFAULT_SETTINGS, gfm: true, allowHtml: false, view: 'preview' as const };
    const { ui } = makeUi(settings);
    ui.syncSettingsUI();
    const gfmInput = document.querySelector<HTMLInputElement>('[data-setting="gfm"]');
    if (gfmInput !== null) expect(gfmInput.checked).toBe(true);
    ui.syncMenuChecks();
    const menuRow = document.querySelector<HTMLElement>('[data-menu-check="gfm"]');
    if (menuRow !== null) expect(menuRow.dataset.checked).toBe('true');
  });

  it('openSettings 激活指定分类、打开设置并把焦点移到翻译配置项', () => {
    const settings = { ...DEFAULT_SETTINGS };
    const { deps, ui } = makeUi(settings);
    const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
    const showModal = vi.fn(() => {
      Object.defineProperty(dialog, 'open', { value: true, configurable: true });
    });
    Object.defineProperty(dialog, 'open', { value: false, configurable: true });
    dialog.showModal = showModal;

    ui.openSettings('translation', 'translateApiKey');
    expect(deps.activateSettingsTab).toHaveBeenCalledWith('translation');
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(document.getElementById('translate-api-key'));

    ui.openSettings('translation', 'translateBaseUrl');
    expect(document.activeElement).toBe(document.getElementById('translate-base-url'));
    ui.openSettings('translation', 'translateModel');
    expect(document.activeElement).toBe(document.getElementById('translate-model'));
    expect(deps.activateSettingsTab).toHaveBeenCalledTimes(3);
  });

  it('openSettings 不带 tab 或 focus 时保持兼容', () => {
    const settings = { ...DEFAULT_SETTINGS };
    const { deps, ui } = makeUi(settings);
    const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
    const showModal = vi.fn(() => {
      Object.defineProperty(dialog, 'open', { value: true, configurable: true });
    });
    Object.defineProperty(dialog, 'open', { value: false, configurable: true });
    dialog.showModal = showModal;

    ui.openSettings();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(deps.activateSettingsTab).not.toHaveBeenCalled();

    ui.openSettings('license');
    expect(deps.activateSettingsTab).toHaveBeenCalledWith('license');
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it('openSettings 每次打开后触发一次 onSettingsOpened', () => {
    const settings = { ...DEFAULT_SETTINGS };
    const { deps, ui } = makeUi(settings);
    const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
    const showModal = vi.fn(() => {
      Object.defineProperty(dialog, 'open', { value: true, configurable: true });
    });
    Object.defineProperty(dialog, 'open', { value: false, configurable: true });
    dialog.showModal = showModal;

    ui.openSettings();
    expect(deps.onSettingsOpened).toHaveBeenCalledTimes(1);
    ui.openSettings('license');
    expect(deps.onSettingsOpened).toHaveBeenCalledTimes(2);
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it('未提供 onSettingsOpened 时 openSettings 保持兼容', () => {
    const settings = { ...DEFAULT_SETTINGS };
    const { deps, ui } = makeUi(settings);
    const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
    Object.defineProperty(dialog, 'open', { value: false, configurable: true });
    dialog.showModal = vi.fn(() => {
      Object.defineProperty(dialog, 'open', { value: true, configurable: true });
    });
    delete (deps as Partial<typeof deps>).onSettingsOpened;
    expect(() => ui.openSettings()).not.toThrow();
  });
});
