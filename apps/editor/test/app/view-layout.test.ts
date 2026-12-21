// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { createViewLayout } = await import('../../src/app/view-layout.js');
const { DEFAULT_SETTINGS } = await import('../../src/settings/settings.js');

function installMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function makeLayout(overrides: Record<string, unknown> = {}) {
  const settings = {
    ...DEFAULT_SETTINGS,
    outline: true,
    focusMode: false,
    theme: 'light' as const,
  };
  let theme: 'light' | 'dark' = 'light';
  const editor = { getVisibleOffset: vi.fn(() => 12) };
  const deps = {
    getSettings: () => settings,
    persistSettings: vi.fn(),
    syncSettingsUI: vi.fn(),
    syncMenuChecks: vi.fn(),
    getEditor: () => editor,
    getSync: () => null,
    getTheme: () => theme,
    setTheme: vi.fn((next: 'light' | 'dark') => {
      theme = next;
    }),
    renderNow: vi.fn(),
    ...overrides,
  };
  return {
    settings,
    deps,
    getTheme: () => theme,
    layout: createViewLayout(deps as unknown as Parameters<typeof createViewLayout>[0]),
  };
}

beforeEach(() => {
  installMatchMedia(false);
  document.body.dataset.view = 'split';
  document.documentElement.dataset.outline = '';
  document.documentElement.dataset.focus = '';
});

describe('view-layout', () => {
  it('setView 更新视图状态、按钮高亮并保留滚动位置', () => {
    const { settings, deps, layout } = makeLayout();
    document.body.dataset.view = 'edit';
    layout.setView('preview');
    expect(settings.view).toBe('preview');
    expect(document.body.dataset.view).toBe('preview');
    const active = document.querySelector<HTMLButtonElement>('.segmented [data-view="preview"]');
    expect(active?.classList.contains('active')).toBe(true);
    expect(active?.getAttribute('aria-selected')).toBe('true');
    expect(deps.getEditor().getVisibleOffset).toHaveBeenCalled();
    expect(deps.persistSettings).toHaveBeenCalledTimes(1);
    expect(deps.syncMenuChecks).toHaveBeenCalledTimes(1);

    layout.setView('split', false);
    expect(deps.persistSettings).toHaveBeenCalledTimes(1);
  });

  it('applyOutlineSetting / applyFocusMode 同步根节点状态与侧栏抽屉', () => {
    const { settings, layout } = makeLayout();
    layout.applyOutlineSetting();
    expect(document.documentElement.dataset.outline).toBe('on');
    settings.outline = false;
    layout.applyOutlineSetting();
    expect(document.documentElement.dataset.outline).toBe('off');
    expect(document.body.classList.contains('outline-open')).toBe(false);

    settings.focusMode = true;
    layout.applyFocusMode();
    expect(document.documentElement.dataset.focus).toBe('on');
    const focusExit = document.getElementById('focus-exit');
    expect(focusExit?.hidden).toBe(false);
  });

  it('toggleOutlineDrawer 宽屏切换设置，窄屏切换抽屉开合', () => {
    const { settings, deps, layout } = makeLayout();
    layout.toggleOutlineDrawer();
    expect(settings.outline).toBe(false);
    expect(deps.persistSettings).toHaveBeenCalledTimes(1);
    expect(deps.syncSettingsUI).toHaveBeenCalledTimes(1);

    installMatchMedia(true);
    settings.outline = true;
    layout.toggleOutlineDrawer();
    expect(document.body.classList.contains('outline-open')).toBe(true);
    expect(settings.outline).toBe(true);
    const backdrop = document.getElementById('outline-backdrop');
    expect(backdrop?.hidden).toBe(false);
    layout.toggleOutlineDrawer();
    expect(document.body.classList.contains('outline-open')).toBe(false);
  });

  it('toggleFocusMode 切换专注模式并提示', () => {
    const { settings, deps, layout } = makeLayout();
    layout.toggleFocusMode();
    expect(settings.focusMode).toBe(true);
    expect(deps.persistSettings).toHaveBeenCalledTimes(1);
    expect(deps.syncSettingsUI).toHaveBeenCalledTimes(1);
    expect(deps.syncMenuChecks).toHaveBeenCalledTimes(1);
    expect(document.getElementById('focus-exit')?.hidden).toBe(false);
  });

  it('toggleTone 在浅色与深色之间切换并更新主题状态', () => {
    const { settings, deps, getTheme, layout } = makeLayout();
    layout.toggleTone();
    expect(settings.theme).toBe('dark');
    expect(getTheme()).toBe('dark');
    expect(deps.setTheme).toHaveBeenCalledWith('dark');
    expect(deps.renderNow).toHaveBeenCalledWith(true);
  });

  it('bindThemeEvents 在系统主题变化时同步主题', () => {
    installMatchMedia(false);
    const settings = {
      ...DEFAULT_SETTINGS,
      outline: true,
      focusMode: false,
      theme: 'system' as const,
    };
    let theme: 'light' | 'dark' = 'dark';
    const renderNow = vi.fn();
    const layout = createViewLayout({
      getSettings: () => settings,
      persistSettings: vi.fn(),
      syncSettingsUI: vi.fn(),
      syncMenuChecks: vi.fn(),
      getEditor: () => ({ getVisibleOffset: vi.fn(() => 12) }),
      getSync: () => null,
      getTheme: () => theme,
      setTheme: (next: 'light' | 'dark') => {
        theme = next;
      },
      renderNow,
    } as unknown as Parameters<typeof createViewLayout>[0]);
    layout.bindThemeEvents();
    window.dispatchEvent(new Event('focus'));
    expect(theme).toBe('light');
    expect(renderNow).toHaveBeenCalledWith(true);
  });
});
