// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMenuController } from '../src/menu-controller.js';

function setup() {
  const menubar = document.createElement('div');
  menubar.id = 'menubar';
  menubar.innerHTML = [
    '<div class="menu-group" data-menu-group="file">',
    '  <button class="menu-trigger">文件</button>',
    '  <div class="menu-popover">',
    '    <button class="menu-row" data-menu-id="new">新建</button>',
    '    <button class="menu-row" data-menu-id="open">打开</button>',
    '  </div>',
    '</div>',
    '<div class="menu-group" data-menu-group="view">',
    '  <button class="menu-trigger">视图</button>',
    '  <div class="menu-popover"><button class="menu-row" data-menu-id="outline">大纲</button></div>',
    '</div>',
  ].join('');
  document.body.append(menubar);

  const groups = [...menubar.querySelectorAll<HTMLElement>('.menu-group')];
  const triggers = [...menubar.querySelectorAll<HTMLButtonElement>('.menu-trigger')];
  const rows = [...menubar.querySelectorAll<HTMLButtonElement>('.menu-row')];
  const route = vi.fn();
  const onViewGroupOpen = vi.fn();
  const controller = createMenuController({
    menubar,
    groups,
    triggers,
    rows,
    route,
    onViewGroupOpen,
  });
  return { controller, menubar, groups, triggers, rows, route, onViewGroupOpen };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('menu-controller', () => {
  it('点击触发器展开/收起菜单', () => {
    const { controller, menubar, triggers } = setup();
    triggers[0]!.click();

    expect(controller.isOpen()).toBe(true);
    expect(menubar.dataset.open).toBe('true');
    expect(triggers[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(triggers[1]!.getAttribute('aria-expanded')).toBe('false');

    triggers[0]!.click();
    expect(controller.isOpen()).toBe(false);
    expect(menubar.dataset.open).toBe('false');
  });

  it('打开视图菜单时刷新全屏勾选', () => {
    const { triggers, onViewGroupOpen } = setup();
    triggers[1]!.click();
    expect(onViewGroupOpen).toHaveBeenCalledTimes(1);
  });

  it('点击菜单项路由并关闭菜单', () => {
    const { controller, triggers, rows, route } = setup();
    triggers[0]!.click();
    rows[1]!.click();

    expect(route).toHaveBeenCalledWith('open');
    expect(controller.isOpen()).toBe(false);
  });

  it('点击菜单外部关闭', () => {
    const { controller, triggers } = setup();
    triggers[0]!.click();
    expect(controller.isOpen()).toBe(true);

    document.body.click();
    expect(controller.isOpen()).toBe(false);
  });

  it('菜单项上的 Escape 关闭菜单', () => {
    const { controller, triggers, rows } = setup();
    triggers[0]!.click();
    rows[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(controller.isOpen()).toBe(false);
  });
});
