// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ContextMenuController, createContextMenu } from '../../src/ui/context-menu.js';

const controllers: ContextMenuController[] = [];

function setup(options?: Parameters<typeof createContextMenu>[0]) {
  const controller = createContextMenu(options);
  controllers.push(controller);
  return controller;
}

function menu(): HTMLElement {
  const element = document.querySelector<HTMLElement>('.context-menu');
  if (element === null) throw new Error('context menu not found');
  return element;
}

function items(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('.context-menu-item')];
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.close();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('context-menu', () => {
  it('渲染菜单项、快捷键与分隔线，并去掉首尾和连续分隔线', () => {
    const controller = setup();
    controller.open(20, 20, [
      { type: 'separator' },
      { label: '复制', shortcut: 'Ctrl+C', run: vi.fn() },
      { type: 'separator' },
      { type: 'separator' },
      { label: '删除', danger: true, run: vi.fn() },
      { type: 'separator' },
    ]);
    expect(controller.isOpen()).toBe(true);
    expect(menu().hidden).toBe(false);
    expect(items().map((item) => item.querySelector('.context-menu-label')?.textContent)).toEqual([
      '复制',
      '删除',
    ]);
    expect(items()[0]?.querySelector('.context-menu-shortcut')?.textContent).toBe('Ctrl+C');
    expect(items()[1]?.classList.contains('danger')).toBe(true);
    expect(document.querySelectorAll('.context-menu-sep')).toHaveLength(1);
  });

  it('点击菜单项先关闭菜单再执行动作', () => {
    const controller = setup();
    const run = vi.fn();
    controller.open(20, 20, [{ label: '执行', run }]);
    expect(document.activeElement).toBe(items()[0]);
    items()[0]?.click();
    expect(controller.isOpen()).toBe(false);
    expect(menu().hidden).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('禁用项不可点击，键盘导航会跳过', () => {
    const controller = setup();
    const run = vi.fn();
    controller.open(20, 20, [
      { label: '不可用', disabled: true, run },
      { label: '可用', run },
    ]);
    expect(items()[0]?.disabled).toBe(true);
    expect(document.activeElement).toBe(items()[1]);
    items()[0]?.click();
    expect(run).not.toHaveBeenCalled();

    const key = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    items()[1]?.dispatchEvent(key);
    expect(document.activeElement).toBe(items()[1]);
  });

  it('方向键、Home / End 在可用项之间循环', () => {
    const controller = setup();
    controller.open(20, 20, [
      { label: '一', run: vi.fn() },
      { label: '二', disabled: true, run: vi.fn() },
      { label: '三', run: vi.fn() },
    ]);
    const press = (key: string, target: Element = document.activeElement as Element) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

    expect(document.activeElement).toBe(items()[0]);
    press('ArrowDown');
    expect(document.activeElement).toBe(items()[2]);
    press('ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(items()[2]);
    press('Home');
    expect(document.activeElement).toBe(items()[0]);
    press('End');
    expect(document.activeElement).toBe(items()[2]);
  });

  it('Esc 与 Tab 关闭菜单并把焦点还给原元素', () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    const controller = setup();
    controller.open(20, 20, [{ label: '复制', run: vi.fn() }]);
    expect(document.activeElement).toBe(items()[0]);

    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    items()[0]?.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(controller.isOpen()).toBe(false);
    expect(document.activeElement).toBe(input);

    controller.open(20, 20, [{ label: '复制', run: vi.fn() }]);
    items()[0]?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(controller.isOpen()).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it('点击菜单外部、窗口缩放或滚动时关闭', () => {
    const outside = document.createElement('div');
    document.body.append(outside);
    const controller = setup();
    controller.open(20, 20, [{ label: '复制', run: vi.fn() }]);
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(controller.isOpen()).toBe(false);

    controller.open(20, 20, [{ label: '复制', run: vi.fn() }]);
    window.dispatchEvent(new Event('resize'));
    expect(controller.isOpen()).toBe(false);

    controller.open(20, 20, [{ label: '复制', run: vi.fn() }]);
    document.dispatchEvent(new Event('scroll'));
    expect(controller.isOpen()).toBe(false);
  });

  it('在菜单内部按下鼠标不会关闭菜单，重复打开会替换内容', () => {
    const controller = setup();
    controller.open(20, 20, [{ label: '旧', run: vi.fn() }]);
    items()[0]?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(controller.isOpen()).toBe(true);

    controller.open(30, 30, [{ label: '新', run: vi.fn() }]);
    expect(items().map((item) => item.textContent)).toEqual(['新']);
  });

  it('靠近视口右下角时向上/向左避让', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const width = this.classList.contains('context-menu') ? 200 : 0;
      const height = this.classList.contains('context-menu') ? 150 : 0;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    });
    Object.defineProperty(window, 'innerWidth', { value: 400, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 300, configurable: true });
    const controller = setup();
    controller.open(390, 290, [{ label: '复制', run: vi.fn() }]);
    expect(menu().style.left).toBe('190px');
    expect(menu().style.top).toBe('140px');
  });

  it('打开与关闭时触发回调，空菜单不会弹出', () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const controller = setup({ onOpen, onClose });
    controller.open(10, 10, [{ type: 'separator' }]);
    expect(controller.isOpen()).toBe(false);
    expect(menu().hidden).toBe(true);

    controller.open(10, 10, [{ label: '复制', run: vi.fn() }]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    controller.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
