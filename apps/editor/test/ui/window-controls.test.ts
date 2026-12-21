// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWindowControls } from '../../src/ui/window-controls.js';

interface WindowHandle {
  minimize: ReturnType<typeof vi.fn>;
  toggleMaximize: ReturnType<typeof vi.fn>;
  isMaximized: ReturnType<typeof vi.fn>;
  setFullscreen: ReturnType<typeof vi.fn>;
  isFullscreen: ReturnType<typeof vi.fn>;
  onResized: ReturnType<typeof vi.fn>;
}

function setup() {
  const state = { maximized: false, fullscreen: false };
  let resizeHandler: (() => void) | undefined;
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  const handle: WindowHandle = {
    minimize: vi.fn(async () => undefined),
    toggleMaximize: vi.fn(async () => undefined),
    isMaximized: vi.fn(async () => state.maximized),
    setFullscreen: vi.fn(async (value: boolean) => {
      state.fullscreen = value;
    }),
    isFullscreen: vi.fn(async () => state.fullscreen),
    onResized: vi.fn((handler: () => void) => {
      resizeHandler = handler;
      return Promise.resolve(undefined);
    }),
  };
  (window as unknown as { __TAURI__?: unknown }).__TAURI__ = {
    core: { invoke: vi.fn(async () => undefined) },
    event: {
      listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
        listeners.set(name, handler);
        return undefined;
      }),
    },
    window: { getCurrentWindow: () => handle },
  };

  const minimizeButton = document.createElement('button');
  const maximizeButton = document.createElement('button');
  const closeButton = document.createElement('button');
  document.body.append(minimizeButton, maximizeButton, closeButton);
  const menubar = document.createElement('div');
  const fullscreenRow = document.createElement('button');
  fullscreenRow.dataset.menuCheck = 'fullscreen';
  menubar.append(fullscreenRow);

  const onClose = vi.fn();
  const controls = createWindowControls({
    minimizeButton,
    maximizeButton,
    closeButton,
    menubar,
    onClose,
  });
  return {
    controls,
    handle,
    state,
    minimizeButton,
    maximizeButton,
    closeButton,
    fullscreenRow,
    onClose,
    listeners,
    getResizeHandler: () => resizeHandler,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  vi.useRealTimers();
});

describe('window-controls', () => {
  it('窗口按钮调用原生操作', async () => {
    vi.useFakeTimers();
    const { handle, minimizeButton, maximizeButton, closeButton, onClose } = setup();
    minimizeButton.click();
    maximizeButton.click();
    closeButton.click();

    expect(handle.minimize).toHaveBeenCalledTimes(1);
    expect(handle.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(150);
    expect(handle.isMaximized).toHaveBeenCalled();
    expect(maximizeButton.title).toBe('最大化');
  });

  it('刷新最大化与全屏勾选状态', async () => {
    const { controls, state, maximizeButton, fullscreenRow } = setup();
    state.maximized = true;
    await controls.refresh();
    expect(maximizeButton.title).toBe('还原');
    expect(maximizeButton.getAttribute('aria-label')).toBe('还原');

    state.fullscreen = true;
    await controls.refreshFullscreen();
    expect(fullscreenRow.dataset.checked).toBe('true');
    expect(fullscreenRow.getAttribute('aria-checked')).toBe('true');
  });

  it('切换全屏并提示', async () => {
    const { controls, handle, state, fullscreenRow } = setup();
    state.fullscreen = false;
    await controls.toggleFullscreen();

    expect(handle.setFullscreen).toHaveBeenCalledWith(true);
    expect(fullscreenRow.dataset.checked).toBe('true');
    expect(document.querySelector('.toast-text')?.textContent).toContain('已进入全屏');
  });

  it('桌面订阅窗口关闭、尺寸变化并初始化状态', async () => {
    const { controls, handle, onClose, listeners, getResizeHandler } = setup();
    controls.bindDesktop();
    await Promise.resolve();

    listeners.get('close-requested')?.({ payload: undefined });
    expect(onClose).toHaveBeenCalledTimes(1);

    getResizeHandler()?.();
    expect(handle.isMaximized).toHaveBeenCalled();
    expect(handle.isFullscreen).toHaveBeenCalled();
  });
});
