import type { BlockRule, ParentNode, Plugin, RendererMap, Root } from '@mdleaf/core';
import { PRIORITY, visit } from '@mdleaf/core';
import type { HeadingCollectOptions } from './slug.js';
import { collectHeadings } from './slug.js';

export interface TocItem {
  depth: number;
  text: string;
  id: string;
  children: TocItem[];
}

export interface TocNode extends ParentNode {
  readonly type: 'toc';
  items: TocItem[];
}

export interface TocOptions extends HeadingCollectOptions {
  /** 目录标记，默认 `[[toc]]` */
  marker?: string;
  /** 纳入的最低层级，默认 1 */
  minDepth?: number;
  /** 纳入的最高层级，默认 3 */
  maxDepth?: number;
  /** 用有序列表，默认 false */
  ordered?: boolean;
  /** 外层容器的类名，默认 `table-of-contents` */
  className?: string;
  /** 目录标题；空串表示不输出，默认空 */
  title?: string;
  /** 标题渲染的标签，默认 `h2` */
  titleTag?: string;
}

interface Draft {
  depth: number;
  text: string;
  id: string;
  children: Draft[];
}

/** 按层级把扁平标题列表折成嵌套树（层级跳跃时不产生空层） */
function nest(rows: readonly { depth: number; text: string; id: string }[]): Draft[] {
  const roots: Draft[] = [];
  const stack: Draft[] = [];
  for (const row of rows) {
    const draft: Draft = { depth: row.depth, text: row.text, id: row.id, children: [] };
    while (stack.length > 0 && (stack[stack.length - 1] as Draft).depth >= row.depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent === undefined) roots.push(draft);
    else parent.children.push(draft);
    stack.push(draft);
  }
  return roots;
}

const toItems = (drafts: readonly Draft[]): TocItem[] =>
  drafts.map((draft) => ({
    depth: draft.depth,
    text: draft.text,
    id: draft.id,
    children: toItems(draft.children),
  }));

function tocRule(marker: string): BlockRule {
  return {
    name: 'toc',
    priority: PRIORITY.PLUGIN_BLOCK,
    trigger: marker.charAt(0),
    interruptsParagraph: true,
    tryStart(ctx) {
      const cursor = ctx.cursor;
      if (cursor.indent() > 3) return null;
      const rest = cursor.rest();
      const at = cursor.nextNonSpace() - cursor.index;
      if (!rest.startsWith(marker, at)) return null;
      if (rest.slice(at + marker.length).trim() !== '') return null;
      return {
        mode: 'leaf',
        node: ctx.createNode('toc', { items: [] }) as TocNode,
        selfClosing: true,
        consumed: { chars: rest.length },
      };
    },
  };
}

const renderers = (options: TocOptions): RendererMap => {
  const className = options.className ?? 'table-of-contents';
  const title = options.title ?? '';
  const titleTag = options.titleTag ?? 'h2';
  const listTag = options.ordered === true ? 'ol' : 'ul';

  const renderLevel = (
    items: readonly TocItem[],
    escapeHtml: (value: string) => string,
  ): string => {
    if (items.length === 0) return '';
    const body = items
      .map((item) => {
        const link = `<a href="#${escapeHtml(item.id)}">${escapeHtml(item.text)}</a>`;
        const inner =
          item.children.length === 0 ? '' : `\n${renderLevel(item.children, escapeHtml)}`;
        return `<li>${link}${inner}</li>\n`;
      })
      .join('');
    return `<${listTag}>\n${body}</${listTag}>\n`;
  };

  return {
    toc: (node, ctx) => {
      const toc = node as TocNode;
      if (toc.items.length === 0) return '';
      const escapeHtml = (value: string): string => ctx.escape(value);
      const heading = title === '' ? '' : `<${titleTag}>${escapeHtml(title)}</${titleTag}>\n`;
      return `<nav class="${escapeHtml(className)}"${ctx.attrs(node, 'nav')}>\n${heading}${renderLevel(toc.items, escapeHtml)}</nav>\n`;
    },
  };
};

/**
 * `[[toc]]` 目录块：在标记处渲染嵌套目录。
 * 未注册 `heading-ids` 时也会自行补齐锚点，两个插件的 slug 规则一致。
 */
export function toc(options: TocOptions = {}): Plugin {
  const marker = options.marker ?? '[[toc]]';
  const minDepth = options.minDepth ?? 1;
  const maxDepth = options.maxDepth ?? 3;

  return {
    name: 'toc',
    blockRules: [tocRule(marker)],
    renderers: renderers(options),
    transforms: [
      (tree) => {
        const rows = collectHeadings(tree, options)
          .filter((entry) => entry.depth >= minDepth && entry.depth <= maxDepth && entry.id !== '')
          .map((entry) => ({ depth: entry.depth, text: entry.text, id: entry.id }));
        const items = toItems(nest(rows));
        visit(tree, (node) => {
          if (node.type === 'toc') (node as TocNode).items = items;
        });
      },
    ],
  };
}

/** 取文档大纲（桌面编辑器的侧边栏用），层级范围同 `toc` */
export function extractOutline(root: Root, options: TocOptions = {}): TocItem[] {
  const minDepth = options.minDepth ?? 1;
  const maxDepth = options.maxDepth ?? 3;
  const rows = collectHeadings(root, options)
    .filter((entry) => entry.depth >= minDepth && entry.depth <= maxDepth)
    .map((entry) => ({ depth: entry.depth, text: entry.text, id: entry.id }));
  return toItems(nest(rows));
}
