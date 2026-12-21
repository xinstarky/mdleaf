// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

const quitApp = vi.hoisted(() => vi.fn(async () => undefined));
const saveSession = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../src/app/bridge.js', () => ({
  desktopHideWindow: vi.fn(async () => undefined),
  inDesktop: () => false,
  quitApp,
}));
vi.mock('../../src/workspace/draft.js', () => ({ saveSession }));

installDomFixture();

const { createWindowLifecycle } = await import('../../src/app/window-lifecycle.js');

function makeLifecycle(overrides: Record<string, unknown> = {}) {
  const deps = {
    getSettings: () => ({ autosave: true, closeToTray: false }),
    getTabs: () => [],
    getActiveTabId: () => '',
    isDirty: () => false,
    anyDirtyTab: () => false,
    confirmAsk: vi.fn(async () => true),
    captureHistoryForExit: vi.fn(async () => undefined),
    sessionSnapshot: () => ({ tabs: [], activeId: '' }),
    sessionHandles: () => ({}),
    stopSpeech: vi.fn(),
    setAllowUnload: vi.fn(),
    flushAutosave: vi.fn(async () => undefined),
    cancelHistorySnapshot: vi.fn(),
    ...overrides,
  };
  return { deps, lifecycle: createWindowLifecycle(deps as never) };
}

beforeEach(() => {
  quitApp.mockClear();
  saveSession.mockClear();
});

describe('window-lifecycle', () => {
  it('closePopovers 同时隐藏最近文件与标题菜单并复位 aria-expanded', () => {
    const close = document.getElementById('recent-menu');
    const heading = document.getElementById('heading-menu');
    if (close === null || heading === null) throw new Error('menu fixture missing');
    close.hidden = false;
    heading.hidden = false;
    const { lifecycle } = makeLifecycle();
    lifecycle.closeRecent();
    expect(close.hidden).toBe(true);
    expect(document.getElementById('doc-button')?.getAttribute('aria-expanded')).toBe('false');
    close.hidden = false;
    lifecycle.closeHeading();
    expect(heading.hidden).toBe(true);
    expect(document.getElementById('heading-tool')?.getAttribute('aria-expanded')).toBe('false');
    close.hidden = false;
    heading.hidden = false;
    lifecycle.closePopovers();
    expect(close.hidden).toBe(true);
    expect(heading.hidden).toBe(true);
  });

  it('无未保存改动时 requestQuit 直接保存现场并退出', async () => {
    const { deps, lifecycle } = makeLifecycle();
    await lifecycle.requestQuit();
    expect(deps.captureHistoryForExit).toHaveBeenCalledTimes(1);
    expect(saveSession).toHaveBeenCalledTimes(1);
    expect(deps.stopSpeech).toHaveBeenCalledTimes(1);
    expect(deps.setAllowUnload).toHaveBeenCalledTimes(1);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('有未保存改动时需确认，取消后不退出', async () => {
    const confirmAsk = vi.fn(async () => false);
    const { deps, lifecycle } = makeLifecycle({
      anyDirtyTab: () => true,
      getTabs: () => [{ id: 'a', dirty: true }],
      confirmAsk,
    });
    await lifecycle.requestQuit();
    expect(confirmAsk).toHaveBeenCalledTimes(1);
    expect(confirmAsk).toHaveBeenCalledTimes(1);
    expect(quitApp).not.toHaveBeenCalled();
    expect(deps.setAllowUnload).not.toHaveBeenCalled();
  });

  it('hideToTray 在自动保存开启时先刷新再隐藏窗口', async () => {
    const { deps, lifecycle } = makeLifecycle();
    await lifecycle.hideToTray();
    expect(deps.stopSpeech).toHaveBeenCalledTimes(1);
    expect(deps.cancelHistorySnapshot).toHaveBeenCalledTimes(1);
    expect(deps.flushAutosave).toHaveBeenCalledTimes(1);
    expect(saveSession).toHaveBeenCalledTimes(1);
  });

  it('handleWindowClose 在非桌面环境走 requestQuit', async () => {
    const { lifecycle } = makeLifecycle();
    lifecycle.handleWindowClose();
    await vi.waitFor(() => expect(quitApp).toHaveBeenCalledTimes(1));
  });
});
