import { normalizeLabel } from './block/lrd.js';
import type { ParseEnv } from './types/env.js';
import type { LinkRefDefinition, Node, ParentNode, Root } from './types/node.js';

/** 改动在旧文档中的位置区间 `[start, oldEnd)`；纯插入时两者相等 */
export interface SourceEdit {
  readonly start: number;
  readonly oldEnd: number;
}

const range = (node: Node): { start: number; end: number } => ({
  start: node.position.start.offset,
  end: node.position.end.offset,
});

/**
 * 找到可以「干净断开」的位置：这之前的顶层块全部复用，从这里起重解析。
 *
 * 规则保守但必要。改动可能吃掉块与块之间的换行，于是前一块会懒续行接上后面的内容
 * （`A\n\nB` 删掉空行并成一个段落，`- a\n\n- b` 并成一个松列表，`> q\nx` 把 x 吸进引用）。
 * 内核看不到插入的新文本里有没有换行，所以只要前面还有块，就固定多回退一块，
 * 把那块连同它之后的内容一起重解析。再往前的一块不受本次改动影响，安全。
 */
/**
 * 插件合成的顶层块（如脚注小节）只有一个零宽落点位置，它不对应任何源码区间。
 * 增量记账必须把它排除：否则 `cutOffset` 会拿这个假端点当"最后一块的末尾"来切尾部，
 * `keptChildren` 也会把上一次合成的块复用进新树，让同一个合成小节在文档里出现两遍。
 */
function isSynthetic(node: Node): boolean {
  return node.data?.synthetic === true;
}

export function cutOffset(root: Root, edit: SourceEdit, previousSource: string): number {
  const children = root.children.filter((child) => !isSynthetic(child));
  for (let index = 0; index < children.length; index++) {
    if (range(children[index]!).end > edit.start) {
      return range(children[Math.max(0, index - 1)]!).start;
    }
  }
  const last = children[children.length - 1];
  if (last === undefined) return 0;
  // 追加在文档末尾：只有最后一块之后确实隔着空行，新文字才接不进它，可以全部复用
  const end = range(last).end;
  let breaks = 0;
  for (let index = end; index < previousSource.length; index++) {
    if (previousSource.charCodeAt(index) === 10) breaks += 1;
  }
  return breaks >= 2 ? previousSource.length : range(last).start;
}

/** 保留区：所有完全排在 `cut` 之前的顶层块（合成块不参与复用，每次由 transform 重建） */
export function keptChildren(root: Root, cut: number): Node[] {
  const kept: Node[] = [];
  for (const child of root.children) {
    if (isSynthetic(child)) continue;
    if (range(child).end <= cut) kept.push(child);
  }
  return kept;
}

function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  const children = (node as Partial<ParentNode>).children;
  if (Array.isArray(children)) for (const child of children) walk(child, visit);
}

/**
 * 复用保留区的块意味着它们不再走一遍块级规则，
 * 于是它们登记的引用式定义得手动补回新的解析环境。
 */
export function restoreDefinitions(env: ParseEnv, kept: readonly Node[]): void {
  for (const child of kept) {
    walk(child, (node) => {
      if (node.type !== 'linkRefDefinition') return;
      const definition = node as LinkRefDefinition;
      env.refs.set(normalizeLabel(definition.label), {
        label: definition.label,
        destination: definition.destination,
        title: definition.title,
      });
    });
  }
}

/**
 * 定义集合指纹。引用式定义的内容与插件命名空间的键集合都会参与：
 * 只要它们变了，早已解析完的行内结果就可能失效，此时退回全量解析。
 */
export function envSignature(env: ParseEnv, keys: readonly string[]): string {
  const parts: string[] = [];
  for (const [label, definition] of [...env.refs].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    parts.push(`${label}\u0000${definition.destination}\u0000${definition.title}`);
  }
  for (const key of keys) {
    const value = env[key];
    // 空 Map 与「还没建这个命名空间」必须等价，否则每次增量都会误判成定义集合变了
    if (value instanceof Map && value.size > 0) {
      parts.push(`${key}\u0000${[...value.keys()].sort().join('\u0001')}`);
    }
  }
  return parts.join('\u0002');
}

/** 尾部解析出来的是相对偏移，按 cut 平移回整篇文档的坐标 */
export function shiftOffsets(node: Node, base: number): void {
  node.position = {
    start: { ...node.position.start, offset: node.position.start.offset + base },
    end: { ...node.position.end, offset: node.position.end.offset + base },
  };
  const children = (node as Partial<ParentNode>).children;
  if (Array.isArray(children)) for (const child of children) shiftOffsets(child, base);
}

/**
 * 尾部第一行在整篇文档里的行号（`lineOffset` 就是它减 1）。
 * 靠保留区最后一块的行尾加上中间空行的换行数算出来，避免为此再扫一遍全文。
 */
export function lineOffsetFor(source: string, kept: readonly Node[], cut: number): number {
  const last = kept[kept.length - 1];
  if (last === undefined) return 0;
  const from = range(last).end;
  let breaks = 0;
  for (let index = from; index < cut; index++) {
    if (source.charCodeAt(index) === 10) breaks += 1;
  }
  return last.position.end.line + breaks - 1;
}
