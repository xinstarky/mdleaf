import { type Heading, type Root, visit } from '@mdleaf/core';
import { extractFrontmatter, toPlainText } from '@mdleaf/plugins';
import { t } from './i18n.js';

export interface OutlineItem {
  id: string;
  text: string;
  depth: number;
  offset: number;
  endOffset: number;
  children: OutlineItem[];
}

export interface OutlineResult {
  roots: OutlineItem[];
  flat: OutlineItem[];
}

interface FrontmatterRow {
  key: string;
  value: string;
}

function nest(items: Omit<OutlineItem, 'children'>[]): OutlineItem[] {
  const roots: OutlineItem[] = [];
  const stack: OutlineItem[] = [];
  for (const row of items) {
    const item: OutlineItem = { ...row, children: [] };
    while (stack.length > 0 && (stack[stack.length - 1] as OutlineItem).depth >= item.depth) {
      stack.pop();
    }
    const parent = stack[stack.length - 1];
    if (parent === undefined) roots.push(item);
    else parent.children.push(item);
    stack.push(item);
  }
  return roots;
}

/** 从 AST 提取带源码偏移的标题树，用于侧边栏定位与当前标题高亮。 */
export function buildOutline(root: Root, maxDepth = 4): OutlineResult {
  const rows: Omit<OutlineItem, 'children'>[] = [];
  visit(root, (node) => {
    if (node.type !== 'heading') return;
    const heading = node as Heading;
    if (heading.depth > maxDepth) return;
    const id = heading.data?.hProperties?.id;
    if (typeof id !== 'string' || id === '') return;
    const text = toPlainText(heading).trim();
    rows.push({
      id,
      text: text === '' ? t('未命名标题') : text,
      depth: heading.depth,
      offset: heading.position.start.offset,
      endOffset: heading.position.end.offset,
    });
  });

  const roots = nest(rows);
  const flat: OutlineItem[] = [];
  const collect = (items: readonly OutlineItem[]): void => {
    for (const item of items) {
      flat.push(item);
      collect(item.children);
    }
  };
  collect(roots);
  return { roots, flat };
}

/**
 * 按标题文本过滤大纲树：父节点命中时保留整棵子树，
 * 子节点命中时保留祖先链，方便侧边栏搜索。
 */
export function filterOutline(items: readonly OutlineItem[], query: string): OutlineItem[] {
  const result: OutlineItem[] = [];
  for (const item of items) {
    const selfMatch = item.text.toLowerCase().includes(query);
    const children = selfMatch ? item.children : filterOutline(item.children, query);
    if (selfMatch || children.length > 0) result.push({ ...item, children });
  }
  return result;
}

/** 光标所在的小节标题；位于第一个标题之前时返回 null。 */
export function activeOutlineId(flat: readonly OutlineItem[], offset: number): string | null {
  let active: string | null = null;
  for (const item of flat) {
    if (item.offset > offset) break;
    active = item.id;
  }
  return active;
}

/** 文档头部 frontmatter 的展示行。 */
export function outlineFrontmatter(root: Root): FrontmatterRow[] | null {
  const node = extractFrontmatter(root);
  if (node === null) return null;
  const rows: FrontmatterRow[] = [];
  for (const [key, value] of Object.entries(node.fields)) {
    rows.push({ key, value: Array.isArray(value) ? value.join('、') : value });
  }
  return rows;
}
