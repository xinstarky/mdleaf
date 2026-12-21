// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clampSidebarWidth,
  createSidebarResize,
  sidebarMaxWidth,
} from '../../src/ui/sidebar-resize.js';

function setup(initial = 252, min = 200, max = 400) {
  const handle = document.createElement('div');
  document.body.append(handle);
  const state = { width: initial };
  const setWidth = vi.fn((width: number) => {
    state.width = width;
  });
  const onCommit = vi.fn();
  const controller = createSidebarResize({
    handle,
    getWidth: () => state.width,
    setWidth,
    getMin: () => min,
    getMax: () => max,
    onCommit,
  });
  return { handle, state, setWidth, onCommit, controller };
}

afterEach(() => {
  document.body.replaceChildren();
  document.body.classList.remove('sidebar-resizing');
  vi.restoreAllMocks();
});

describe('sidebar-resize', () => {
  it('按视口计算最大宽度并夹紧在 200–480', () => {
    expect(sidebarMaxWidth(1280)).toBe(480);
    expect(sidebarMaxWidth(900)).toBe(360);
    expect(sidebarMaxWidth(300)).toBe(200);
    expect(sidebarMaxWidth(0)).toBe(480);
    expect(clampSidebarWidth(100, 200, 400)).toBe(200);
    expect(clampSidebarWidth(999, 200, 400)).toBe(400);
    expect(clampSidebarWidth(Number.NaN, 200, 400)).toBe(200);
  });

  it('拖动时按指针水平位移更新宽度，松开后提交', () => {
    const { handle, state, setWidth, onCommit } = setup(252);
    handle.dispatchEvent(
      new MouseEvent('pointerdown', { clientX: 252, button: 0, bubbles: true, cancelable: true }),
    );
    expect(document.body.classList.contains('sidebar-resizing')).toBe(true);

    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 332, bubbles: true }));
    expect(setWidth).toHaveBeenLastCalledWith(332);
    expect(state.width).toBe(332);

    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 2000, bubbles: true }));
    expect(setWidth).toHaveBeenLastCalledWith(400);

    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(document.body.classList.contains('sidebar-resizing')).toBe(false);
    expect(onCommit).toHaveBeenCalledTimes(1);

    // 松开后的移动不再改变宽度
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 260, bubbles: true }));
    expect(setWidth).toHaveBeenLastCalledWith(400);
  });

  it('双击恢复默认宽度 252', () => {
    const { handle, state, setWidth, onCommit } = setup(360);
    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(setWidth).toHaveBeenCalledWith(252);
    expect(state.width).toBe(252);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('键盘左右方向键调整，Shift 步长 48，Home/End 到最小/最大', () => {
    const { handle, state, onCommit } = setup(260);
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(state.width).toBe(244);
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(state.width).toBe(260);
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
    );
    expect(state.width).toBe(308);
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(state.width).toBe(200);
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(state.width).toBe(400);
    expect(onCommit).toHaveBeenCalledTimes(5);
  });

  it('拖动和键盘都会同步分隔条 aria 数值', () => {
    const { handle, controller } = setup(300);
    expect(handle.getAttribute('aria-valuenow')).toBe('300');
    expect(handle.getAttribute('aria-valuemin')).toBe('200');
    expect(handle.getAttribute('aria-valuemax')).toBe('400');

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(handle.getAttribute('aria-valuenow')).toBe('400');

    controller.syncBounds();
    expect(handle.getAttribute('aria-valuenow')).toBe('400');
  });

  it('视口变化后 syncBounds 把超界宽度收回最大值', () => {
    let max = 400;
    const handle = document.createElement('div');
    const state = { width: 420 };
    const setWidth = vi.fn((width: number) => {
      state.width = width;
    });
    const controller = createSidebarResize({
      handle,
      getWidth: () => state.width,
      setWidth,
      getMin: () => 200,
      getMax: () => max,
      onCommit: vi.fn(),
    });
    expect(handle.getAttribute('aria-valuenow')).toBe('400');
    max = 300;
    controller.syncBounds();
    expect(setWidth).toHaveBeenCalledWith(300);
    expect(state.width).toBe(300);
  });
});
