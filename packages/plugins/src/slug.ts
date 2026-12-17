import type { Heading, Node, ParentNode, Root } from '@mdleaf/core';
import { isLiteralNode, visit } from '@mdleaf/core';

/** 节点 → 纯文本（行内标记丢弃，换行算一个空格） */
export function toPlainText(node: Node): string {
  if (isLiteralNode(node)) return node.value;
  if (node.type === 'softBreak' || node.type === 'hardBreak') return ' ';
  const children = (node as Partial<ParentNode>).children;
  if (!Array.isArray(children)) return '';
  return children.map(toPlainText).join('');
}

/** GitHub 风格锚点：小写、去掉标点、空白折成 `-` */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\p{Mark} \-_]/gu, '')
    .trim()
    .replace(/\s+/gu, '-');
}

export interface HeadingCollectOptions {
  /** 锚点前缀，默认空 */
  prefix?: string;
  /** 自定义 slug 算法 */
  slug?: (text: string, depth: number) => string;
  /** 同名标题追加 `-1`、`-2`，默认 true */
  dedupe?: boolean;
  /** 已有 id 是否重写，默认 false（便于与 heading-ids 插件叠加） */
  overwrite?: boolean;
}

export interface HeadingEntry {
  depth: number;
  text: string;
  id: string;
  node: Heading;
}

/**
 * 按文档顺序收集标题，并确保每个标题都有 `data.hProperties.id`。
 * `heading-ids` 与 `toc` 共用这套编号逻辑，保证两处得到的锚点一致。
 */
export function collectHeadings(root: Root, options: HeadingCollectOptions = {}): HeadingEntry[] {
  const prefix = options.prefix ?? '';
  const slug = options.slug ?? ((text: string) => slugify(text));
  const dedupe = options.dedupe !== false;
  const used = new Map<string, number>();

  const entries: HeadingEntry[] = [];
  visit(root, (node) => {
    if (node.type !== 'heading') return;
    const heading = node as Heading;
    const text = toPlainText(heading).trim();
    const existing = heading.data?.hProperties?.id;
    if (typeof existing === 'string' && existing !== '' && options.overwrite !== true) {
      // 增量解析会保留上一轮已生成的 id；必须把它们计入 used，
      // 否则新标题会重新得到同名 id（重复锚点）。
      if (dedupe) {
        used.set(existing, (used.get(existing) ?? 0) + 1);
        const suffixed = /^(.*)-(\d+)$/u.exec(existing);
        if (suffixed !== null) {
          const base = suffixed[1] ?? '';
          const count = Number(suffixed[2]);
          if (base !== '' && Number.isSafeInteger(count)) {
            used.set(base, Math.max(used.get(base) ?? 0, count + 1));
          }
        }
      }
      entries.push({ depth: heading.depth, text, id: existing, node: heading });
      return;
    }

    let id = `${prefix}${slug(text, heading.depth)}`;
    if (id === '') {
      entries.push({ depth: heading.depth, text, id, node: heading });
      return;
    }
    if (dedupe) {
      const seen = used.get(id) ?? 0;
      used.set(id, seen + 1);
      if (seen > 0) id = `${id}-${seen}`;
    }

    heading.data = { ...heading.data, hProperties: { ...heading.data?.hProperties, id } };
    entries.push({ depth: heading.depth, text, id, node: heading });
  });
  return entries;
}
