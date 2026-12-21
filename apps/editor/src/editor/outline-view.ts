import { t } from '../shared/i18n.js';
import { icon } from '../shared/icons.js';
import { activeOutlineId, filterOutline, type OutlineItem, type OutlineResult } from './outline.js';

export interface OutlineViewOptions {
  container: HTMLElement;
  count: HTMLElement;
  filter: HTMLInputElement;
  getCursor: () => number;
}

export interface OutlineView {
  readonly collapsed: Set<string>;
  render(result: OutlineResult): void;
  updateActive(offset: number): void;
}

/** 侧边栏大纲的渲染与当前小节省高亮。折叠状态与最后一次解析结果由视图自己保存。 */
export function createOutlineView(options: OutlineViewOptions): OutlineView {
  const { container, count, filter } = options;
  const collapsed = new Set<string>();
  let result: OutlineResult = { roots: [], flat: [] };
  let activeId: string | null = null;

  function makeRow(item: OutlineItem, active: boolean): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'outline-row';
    row.style.setProperty('--depth', String(Math.max(0, item.depth - 1)));

    const caret = document.createElement('button');
    caret.type = 'button';
    caret.className = 'outline-caret';
    caret.dataset.caret = item.id;
    caret.tabIndex = -1;
    const isCollapsed = collapsed.has(item.id);
    if (item.children.length > 0) {
      caret.innerHTML = icon('chevron-down', 13);
      if (isCollapsed) caret.classList.add('collapsed');
      caret.setAttribute('aria-expanded', String(!isCollapsed));
      const caretLabel = t(isCollapsed ? '展开子标题' : '折叠子标题');
      caret.setAttribute('aria-label', caretLabel);
      caret.title = caretLabel;
    } else {
      caret.classList.add('empty');
    }

    const link = document.createElement('button');
    link.type = 'button';
    link.className = `outline-item${active ? ' active' : ''}`;
    link.dataset.id = item.id;
    link.textContent = item.text;
    link.title = item.text;
    link.setAttribute('role', 'treeitem');
    link.setAttribute('aria-level', String(item.depth));
    if (item.children.length > 0) link.setAttribute('aria-expanded', String(!isCollapsed));

    row.append(caret, link);
    return row;
  }

  function render(next: OutlineResult): void {
    result = next;
    const query = filter.value.trim().toLowerCase();
    const roots = query === '' ? result.roots : filterOutline(result.roots, query);
    count.textContent = result.flat.length === 0 ? '' : String(result.flat.length);
    container.replaceChildren();

    if (roots.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'outline-empty';
      empty.textContent = t(query === '' ? '还没有标题' : '没有匹配的标题');
      container.append(empty);
      return;
    }

    const current = activeOutlineId(result.flat, options.getCursor());
    const appendLevel = (items: readonly OutlineItem[]): void => {
      for (const item of items) {
        container.append(makeRow(item, item.id === current));
        if (item.children.length > 0 && (query !== '' || !collapsed.has(item.id))) {
          appendLevel(item.children);
        }
      }
    };
    appendLevel(roots);
    activeId = current;
  }

  function updateActive(offset: number): void {
    const next = activeOutlineId(result.flat, offset);
    if (next === activeId) return;
    activeId = next;
    for (const link of container.querySelectorAll<HTMLElement>('.outline-item')) {
      link.classList.toggle('active', link.dataset.id === next);
    }
    container
      .querySelector<HTMLElement>('.outline-item.active')
      ?.scrollIntoView({ block: 'nearest' });
  }

  return { collapsed, render, updateActive };
}
