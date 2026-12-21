// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindEditorShortcuts, type ShortcutActions } from '../../src/settings/shortcuts.js';

let cleanup: (() => void) | undefined;

function setup(desktop = false) {
  const actions: ShortcutActions = {
    cycleTab: vi.fn(),
    newFile: vi.fn(),
    closeActiveTab: vi.fn(),
    activateTabAt: vi.fn(),
    toggleFullscreen: vi.fn(),
    openPalette: vi.fn(),
    toggleFocusMode: vi.fn(),
    openPrintPreview: vi.fn(),
    save: vi.fn(),
    saveAs: vi.fn(),
    openFile: vi.fn(),
    openSettings: vi.fn(),
    openShortcuts: vi.fn(),
    exportDocument: vi.fn(),
    openSearch: vi.fn(),
    toggleTone: vi.fn(),
    setView: vi.fn(),
    requestQuit: vi.fn(),
    closeMenu: vi.fn(() => false),
    closePopovers: vi.fn(),
    isLightboxOpen: vi.fn(() => false),
    closeLightbox: vi.fn(),
  };
  cleanup = bindEditorShortcuts(actions, () => desktop);
  return actions;
}

function press(init: KeyboardEventInit, target: EventTarget = document): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.body.replaceChildren();
});

describe('shortcuts', () => {
  it('标签页快捷键', () => {
    const actions = setup();
    press({ key: 't', ctrlKey: true });
    press({ key: 'w', ctrlKey: true });
    press({ key: 'Tab', ctrlKey: true });
    press({ key: 'Tab', ctrlKey: true, shiftKey: true });
    press({ key: '2', ctrlKey: true });

    expect(actions.newFile).toHaveBeenCalledTimes(1);
    expect(actions.closeActiveTab).toHaveBeenCalledTimes(1);
    expect(actions.cycleTab).toHaveBeenNthCalledWith(1, 1);
    expect(actions.cycleTab).toHaveBeenNthCalledWith(2, -1);
    expect(actions.activateTabAt).toHaveBeenCalledWith(1);
  });

  it('文件、视图与命令面板快捷键', () => {
    const actions = setup();
    press({ key: 'p', ctrlKey: true, shiftKey: true });
    press({ key: 'f', ctrlKey: true, shiftKey: true });
    press({ key: 'p', ctrlKey: true });
    press({ key: 's', ctrlKey: true });
    press({ key: 's', ctrlKey: true, shiftKey: true });
    press({ key: 'o', ctrlKey: true });
    press({ key: 'n', ctrlKey: true });
    press({ key: ',', ctrlKey: true });
    press({ key: '/', ctrlKey: true });
    press({ key: 'e', ctrlKey: true, shiftKey: true });
    press({ key: 'f', ctrlKey: true });
    press({ key: 'l', ctrlKey: true, shiftKey: true });
    press({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true });

    expect(actions.openPalette).toHaveBeenCalledTimes(1);
    expect(actions.toggleFocusMode).toHaveBeenCalledTimes(1);
    expect(actions.openPrintPreview).toHaveBeenCalledTimes(1);
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(actions.saveAs).toHaveBeenCalledTimes(1);
    expect(actions.openFile).toHaveBeenCalledTimes(1);
    expect(actions.newFile).toHaveBeenCalledTimes(1);
    expect(actions.openSettings).toHaveBeenCalledTimes(1);
    expect(actions.openShortcuts).toHaveBeenCalledTimes(1);
    expect(actions.exportDocument).toHaveBeenCalledTimes(1);
    expect(actions.openSearch).toHaveBeenCalledTimes(1);
    expect(actions.toggleTone).toHaveBeenCalledTimes(1);
    expect(actions.setView).toHaveBeenCalledWith('edit');
  });

  it('桌面端 F11 / Ctrl+Q，浏览器模式不触发', () => {
    const desktop = setup(true);
    press({ key: 'F11' });
    press({ key: 'q', ctrlKey: true });
    expect(desktop.toggleFullscreen).toHaveBeenCalledTimes(1);
    expect(desktop.requestQuit).toHaveBeenCalledTimes(1);

    cleanup?.();
    const browser = setup(false);
    press({ key: 'F11' });
    press({ key: 'q', ctrlKey: true });
    expect(browser.toggleFullscreen).not.toHaveBeenCalled();
    expect(browser.requestQuit).not.toHaveBeenCalled();
  });

  it('输入框内不拦截打开/查找类快捷键', () => {
    const actions = setup();
    const input = document.createElement('input');
    document.body.append(input);
    press({ key: 'o', ctrlKey: true }, input);
    press({ key: 'f', ctrlKey: true }, input);
    expect(actions.openFile).not.toHaveBeenCalled();
    expect(actions.openSearch).not.toHaveBeenCalled();
  });

  it('Escape 先关菜单，再关弹层与灯箱', () => {
    const actions = setup();
    (actions.closeMenu as ReturnType<typeof vi.fn>).mockReturnValueOnce(true);
    press({ key: 'Escape' });
    expect(actions.closePopovers).not.toHaveBeenCalled();

    (actions.isLightboxOpen as ReturnType<typeof vi.fn>).mockReturnValue(true);
    press({ key: 'Escape' });
    expect(actions.closePopovers).toHaveBeenCalledTimes(1);
    expect(actions.closeLightbox).toHaveBeenCalled();
  });

  it('已处理的事件不再响应', () => {
    const actions = setup();
    const event = new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true });
    event.preventDefault();
    document.dispatchEvent(event);
    expect(actions.newFile).not.toHaveBeenCalled();
  });
});
