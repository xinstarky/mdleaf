// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { OutlineItem, OutlineResult } from '../../src/editor/outline.js';
import { createOutlineView } from '../../src/editor/outline-view.js';

function item(
  id: string,
  text: string,
  depth: number,
  offset: number,
  children: OutlineItem[] = [],
): OutlineItem {
  return { id, text, depth, offset, endOffset: offset + 5, children };
}

function sample(): OutlineResult {
  const c = item('c', 'C', 3, 20);
  const b = item('b', 'B', 2, 10, [c]);
  const a = item('a', 'A', 1, 0, [b]);
  return { roots: [a], flat: [a, b, c] };
}

function setup() {
  const container = document.createElement('div');
  const count = document.createElement('span');
  const filter = document.createElement('input');
  const state = { cursor: 0 };
  const view = createOutlineView({
    container,
    count,
    filter,
    getCursor: () => state.cursor,
  });
  return { container, count, filter, state, view };
}

describe('outline-view', () => {
  it('渲染标题层级、序号与当前小节', () => {
    const { container, count, state, view } = setup();
    state.cursor = 22;
    view.render(sample());

    const links = [...container.querySelectorAll<HTMLElement>('.outline-item')];
    expect(links.map((link) => link.textContent)).toEqual(['A', 'B', 'C']);
    expect(links.map((link) => link.getAttribute('aria-level'))).toEqual(['1', '2', '3']);
    expect(count.textContent).toBe('3');
    expect(links[2]?.classList.contains('active')).toBe(true);
    expect(container.querySelectorAll('.outline-caret.empty')).toHaveLength(1);
  });

  it('按过滤词保留命中节点及其祖先链', () => {
    const { container, filter, view } = setup();
    const sibling = item('d', 'D', 1, 40);
    const result = sample();
    result.roots.push(sibling);
    result.flat.push(sibling);
    view.render(result);

    filter.value = 'c';
    view.render(result);
    expect(
      [...container.querySelectorAll('.outline-item')].map((link) => link.textContent),
    ).toEqual(['A', 'B', 'C']);

    filter.value = 'zzz';
    view.render(result);
    expect(container.querySelector('.outline-empty')?.textContent).toBe('没有匹配的标题');
  });

  it('折叠后只显示父节点，并输出 aria 状态', () => {
    const { container, view } = setup();
    view.collapsed.add('a');
    view.render(sample());

    const links = [...container.querySelectorAll('.outline-item')];
    expect(links.map((link) => link.textContent)).toEqual(['A']);
    const caret = container.querySelector('.outline-caret');
    expect(caret?.classList.contains('collapsed')).toBe(true);
    expect(caret?.getAttribute('aria-expanded')).toBe('false');
    expect(links[0]?.getAttribute('aria-expanded')).toBe('false');
  });

  it('updateActive 只切换当前小节', () => {
    const { container, view } = setup();
    view.render(sample());

    view.updateActive(12);
    const links = [...container.querySelectorAll<HTMLElement>('.outline-item')];
    expect(links.map((link) => link.classList.contains('active'))).toEqual([false, true, false]);

    view.updateActive(0);
    expect(links.map((link) => link.classList.contains('active'))).toEqual([true, false, false]);
  });

  it('空文档显示提示', () => {
    const { container, count, view } = setup();
    view.render({ roots: [], flat: [] });
    expect(count.textContent).toBe('');
    expect(container.querySelector('.outline-empty')?.textContent).toBe('还没有标题');
  });
});
