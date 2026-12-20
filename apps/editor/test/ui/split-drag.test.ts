// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSplitDrag } from '../../src/ui/split-drag.js';

function setup(ratio = 0.5) {
  const divider = document.createElement('div');
  const panes = document.createElement('div');
  document.body.append(divider, panes);
  const state = { ratio };
  const setRatio = vi.fn((value: number) => {
    state.ratio = value;
  });
  const onCommit = vi.fn();
  createSplitDrag({
    divider,
    panes,
    getRatio: () => state.ratio,
    setRatio,
    onCommit,
  });
  return { divider, panes, state, setRatio, onCommit };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('split-drag', () => {
  it('键盘调整比例并夹在 20%–80%', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const { divider, setRatio, onCommit } = setup(0.5);

    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
    expect(setRatio).toHaveBeenLastCalledWith(0.48);

    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', cancelable: true }));
    expect(setRatio).toHaveBeenLastCalledWith(0.8);

    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', cancelable: true }));
    expect(setRatio).toHaveBeenLastCalledWith(0.2);

    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', cancelable: true }));
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    expect(setRatio).toHaveBeenLastCalledWith(0.8);
    expect(onCommit).toHaveBeenCalled();
  });

  it('双击复位到 50%', () => {
    const { divider, setRatio, onCommit } = setup(0.3);
    divider.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(setRatio).toHaveBeenCalledWith(0.5);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('拖动按容器宽度计算比例，松开后保存', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const { divider, panes, setRatio, onCommit } = setup();
    vi.spyOn(panes, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 800,
      right: 1000,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    divider.dispatchEvent(new MouseEvent('pointerdown', { clientX: 500, bubbles: true }));
    expect(document.body.classList.contains('resizing')).toBe(true);
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 600, bubbles: true }));
    expect(setRatio).toHaveBeenLastCalledWith(0.6);

    divider.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(document.body.classList.contains('resizing')).toBe(false);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});
