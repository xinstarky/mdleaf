// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createTabsView, type TabViewItem } from '../../src/workspace/tab-view.js';

function setup(tabs: TabViewItem[], activeId: string) {
  const container = document.createElement('div');
  const state = { activeId, dirty: false, name: '未命名.md' };
  const view = createTabsView({
    container,
    getTabs: () => tabs,
    getActiveId: () => state.activeId,
    getActiveFileName: () => state.name,
    getActiveDirty: () => state.dirty,
  });
  return { container, view, state };
}

const TABS: TabViewItem[] = [
  { id: 'a', name: 'a.md', path: 'C:\\docs\\a.md', dirty: false },
  { id: 'b', name: 'b.md', path: null, dirty: true },
];

describe('tab-view', () => {
  it('渲染全部标签与新标签按钮', () => {
    const { container, view } = setup(TABS, 'a');
    view.render();

    const items = [...container.querySelectorAll<HTMLElement>('.tab')];
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.dataset.tabId)).toEqual(['a', 'b']);
    expect(container.querySelector('.tab-new')?.getAttribute('data-new-tab')).toBe('true');
    expect(container.querySelectorAll('.tab-close')).toHaveLength(2);
  });

  it('活动标签与脏状态来自编辑器，静态脏状态来自标签自身', () => {
    const { container, view, state } = setup(TABS, 'a');
    view.render();

    const active = container.querySelector<HTMLElement>('[data-tab-id="a"]');
    const inactive = container.querySelector<HTMLElement>('[data-tab-id="b"]');
    const activeMain = active?.querySelector('.tab-main');
    expect(active?.classList.contains('active')).toBe(true);
    expect(active?.classList.contains('dirty')).toBe(false);
    expect(activeMain?.getAttribute('aria-selected')).toBe('true');
    expect(activeMain?.getAttribute('tabindex')).toBe('0');

    state.dirty = true;
    view.render();
    expect(container.querySelector('[data-tab-id="a"]')?.classList.contains('dirty')).toBe(true);

    expect(inactive?.classList.contains('dirty')).toBe(true);
    expect(inactive?.querySelector<HTMLElement>('.tab-dirty')?.hidden).toBe(false);
    expect(inactive?.querySelector('.tab-main')?.getAttribute('aria-selected')).toBe('false');
  });

  it('空文件名显示占位文本', () => {
    const { container, view } = setup([{ id: 'x', name: '', path: null, dirty: false }], 'x');
    view.render();
    expect(container.querySelector('.tab-name')?.textContent).toBe('未命名.md');
  });

  it('updateDirtyIndicator 只更新活动标签', () => {
    const { container, view, state } = setup(TABS, 'a');
    view.render();

    state.dirty = true;
    state.name = '新的名字.md';
    view.updateDirtyIndicator();

    const active = container.querySelector<HTMLElement>('[data-tab-id="a"]');
    const inactive = container.querySelector<HTMLElement>('[data-tab-id="b"]');
    expect(active?.classList.contains('dirty')).toBe(true);
    expect(active?.querySelector<HTMLElement>('.tab-dirty')?.hidden).toBe(false);
    expect(active?.querySelector('.tab-close')?.getAttribute('aria-label')).toBe(
      '关闭 新的名字.md',
    );
    expect(inactive?.querySelector('.tab-close')?.getAttribute('aria-label')).toBe('关闭 b.md');

    state.dirty = false;
    view.updateDirtyIndicator();
    expect(active?.classList.contains('dirty')).toBe(false);
    expect(active?.querySelector<HTMLElement>('.tab-dirty')?.hidden).toBe(true);
  });
});
