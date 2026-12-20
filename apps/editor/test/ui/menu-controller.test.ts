// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMenuController } from '../../src/ui/menu-controller.js';

function setup() {
  const menubar = document.createElement('div');
  menubar.id = 'menubar';
  menubar.innerHTML = [
    '<div class="menu-group" data-menu-group="file">',
    '  <button class="menu-trigger">文件</button>',
    '  <div class="menu-popover">',
    '    <button class="menu-row" data-menu-id="new">新建</button>',
    '    <button class="menu-row" data-menu-id="open">打开</button>',
    '    <div class="menu-sub">',
    '      <button class="menu-row menu-sub-trigger" aria-haspopup="menu" aria-expanded="false">导出</button>',
    '      <div class="menu-popover menu-sub-popover" role="menu" hidden>',
    '        <button class="menu-row" data-menu-id="export-html">导出 HTML</button>',
    '        <button class="menu-row" data-menu-id="export-pdf">导出 PDF</button>',
    '      </div>',
    '    </div>',
    '    <div class="menu-sub">',
    '      <button class="menu-row menu-sub-trigger" aria-haspopup="menu" aria-expanded="false">高级</button>',
    '      <div class="menu-popover menu-sub-popover" role="menu" hidden>',
    '        <button class="menu-row" data-menu-id="advanced-a">高级选项</button>',
    '      </div>',
    '    </div>',
    '    <button class="menu-row" data-menu-id="save">保存</button>',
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
  const subTriggers = [...menubar.querySelectorAll<HTMLButtonElement>('.menu-sub-trigger')];
  const subPopovers = [...menubar.querySelectorAll<HTMLElement>('.menu-sub-popover')];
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
  const keydown = (target: Element, key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  return {
    controller,
    menubar,
    groups,
    triggers,
    rows,
    subTriggers,
    subPopovers,
    route,
    onViewGroupOpen,
    keydown,
  };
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
    const { controller, triggers, rows, keydown } = setup();
    triggers[0]!.click();
    keydown(rows[0]!, 'Escape');
    expect(controller.isOpen()).toBe(false);
  });

  it('点击子菜单触发器切换展开，不路由也不关闭顶层菜单', () => {
    const { controller, triggers, subTriggers, subPopovers, route } = setup();
    triggers[0]!.click();
    const trigger = subTriggers[0]!;
    const popover = subPopovers[0]!;

    trigger.click();
    expect(popover.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(controller.isOpen()).toBe(true);
    expect(route).not.toHaveBeenCalled();

    trigger.click();
    expect(popover.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(controller.isOpen()).toBe(true);
  });

  it('悬停展开后首次点击保持子菜单展开，再次点击才收起', () => {
    const { triggers, subTriggers, subPopovers } = setup();
    triggers[0]!.click();
    const sub = subTriggers[0]!.closest<HTMLElement>('.menu-sub')!;
    sub.dispatchEvent(new MouseEvent('mouseenter'));
    expect(subPopovers[0]!.hidden).toBe(false);

    subTriggers[0]!.click();
    expect(subPopovers[0]!.hidden).toBe(false);

    subTriggers[0]!.click();
    expect(subPopovers[0]!.hidden).toBe(true);
  });

  it('悬停展开子菜单并收起同级其它子菜单，移入普通行时收起', () => {
    const { triggers, subTriggers, subPopovers, rows } = setup();
    triggers[0]!.click();
    const firstSub = subTriggers[0]!.closest<HTMLElement>('.menu-sub')!;
    const secondSub = subTriggers[1]!.closest<HTMLElement>('.menu-sub')!;

    firstSub.dispatchEvent(new MouseEvent('mouseenter'));
    expect(subPopovers[0]!.hidden).toBe(false);
    expect(subTriggers[0]!.getAttribute('aria-expanded')).toBe('true');

    secondSub.dispatchEvent(new MouseEvent('mouseenter'));
    expect(subPopovers[0]!.hidden).toBe(true);
    expect(subTriggers[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(subPopovers[1]!.hidden).toBe(false);
    expect(subTriggers[1]!.getAttribute('aria-expanded')).toBe('true');

    // 保存行在顶层且不属于任何 .menu-sub
    const saveRow = rows.find((row) => row.dataset.menuId === 'save')!;
    saveRow.dispatchEvent(new MouseEvent('mouseenter'));
    expect(subPopovers[1]!.hidden).toBe(true);
    expect(subTriggers[1]!.getAttribute('aria-expanded')).toBe('false');
  });

  it('点击子菜单内菜单项路由并关闭整个菜单', () => {
    const { controller, triggers, subTriggers, subPopovers, rows, route } = setup();
    triggers[0]!.click();
    subTriggers[0]!.click();
    const exportPdf = rows.find((row) => row.dataset.menuId === 'export-pdf')!;

    exportPdf.click();
    expect(route).toHaveBeenCalledWith('export-pdf');
    expect(controller.isOpen()).toBe(false);
    expect(subPopovers[0]!.hidden).toBe(true);
    expect(subTriggers[0]!.getAttribute('aria-expanded')).toBe('false');
  });

  it('ArrowRight 进入子菜单，ArrowLeft 返回触发器', () => {
    const { triggers, subTriggers, subPopovers, rows, keydown } = setup();
    triggers[0]!.click();
    const trigger = subTriggers[0]!;
    trigger.focus();

    const right = keydown(trigger, 'ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(subPopovers[0]!.hidden).toBe(false);
    expect(document.activeElement).toBe(rows.find((row) => row.dataset.menuId === 'export-html'));

    const pdf = rows.find((row) => row.dataset.menuId === 'export-pdf')!;
    pdf.focus();
    keydown(pdf, 'ArrowLeft');
    expect(subPopovers[0]!.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('子菜单内 ArrowDown/ArrowUp 只在当前子菜单内循环', () => {
    const { triggers, subTriggers, rows, keydown } = setup();
    triggers[0]!.click();
    subTriggers[0]!.click();
    const html = rows.find((row) => row.dataset.menuId === 'export-html')!;
    const pdf = rows.find((row) => row.dataset.menuId === 'export-pdf')!;

    pdf.focus();
    keydown(pdf, 'ArrowDown');
    expect(document.activeElement).toBe(html);
    keydown(html, 'ArrowUp');
    expect(document.activeElement).toBe(pdf);
    keydown(pdf, 'Home');
    expect(document.activeElement).toBe(html);
    keydown(html, 'End');
    expect(document.activeElement).toBe(pdf);
  });

  it('子菜单内 Escape 只收起子菜单，顶层菜单保持打开', () => {
    const { controller, triggers, subTriggers, subPopovers, rows, keydown } = setup();
    triggers[0]!.click();
    subTriggers[0]!.click();
    const html = rows.find((row) => row.dataset.menuId === 'export-html')!;
    html.focus();

    const event = keydown(html, 'Escape');
    expect(event.defaultPrevented).toBe(true);
    expect(subPopovers[0]!.hidden).toBe(true);
    expect(subTriggers[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(subTriggers[0]);
    expect(controller.isOpen()).toBe(true);

    keydown(rows.find((row) => row.dataset.menuId === 'new')!, 'Escape');
    expect(controller.isOpen()).toBe(false);
  });

  it('切换顶层菜单组时收起所有子菜单并同步 aria-expanded', () => {
    const { controller, triggers, subTriggers, subPopovers } = setup();
    triggers[0]!.click();
    subTriggers[0]!.click();
    expect(subPopovers[0]!.hidden).toBe(false);

    triggers[1]!.click();
    expect(controller.isOpen()).toBe(true);
    expect(subPopovers[0]!.hidden).toBe(true);
    expect(subTriggers[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(triggers[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(triggers[1]!.getAttribute('aria-expanded')).toBe('true');
  });

  it('顶层触发器 ArrowDown 不会聚焦隐藏子菜单里的行', () => {
    const { triggers, rows, keydown } = setup();
    triggers[0]!.click();
    triggers[0]!.focus();

    keydown(triggers[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(rows.find((row) => row.dataset.menuId === 'new'));
  });
});
