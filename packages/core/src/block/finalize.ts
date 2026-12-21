import { createNode } from '../ast/create.js';
import type { LineRewrite } from '../inline/line-rewrite.js';
import type { DelimiterRule, InlineRule, RawLine, ResolvedOptions } from '../plugin/types.js';
import type { LineIndex } from '../source/point.js';
import type { ParseEnv } from '../types/env.js';
import type { CodeBlock, HtmlBlock, ParentNode } from '../types/node.js';
import { extractRefDefinitions } from './lrd.js';
import type { OpenBlock } from './open-block.js';

export interface PendingInline {
  node: ParentNode;
  readonly lines: readonly RawLine[];
  /**
   * 该行内容被块级规则改写过的边界表，见 `inline/line-rewrite.ts`。
   * 走内部旁路而不是 `RawLine` 的公共字段：外部插件既不需要也构造不出合法的表，
   * 而工厂会校验不变量，错用直接抛而不是静默错位。
   */
  readonly rewrite?: LineRewrite | undefined;
}

interface FinalizeContext {
  readonly src: string;
  readonly index: LineIndex;
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  readonly inlineRules: readonly InlineRule[];
  readonly delimiterRules: readonly DelimiterRule[];
  /** 行内解析推迟到全部块解析完成之后：引用定义可能写在文档后面 */
  readonly pendingInline: PendingInline[];
}

/** 返回 false 表示该节点应当从父节点中移除（例如只含引用定义的段落）。 */
export function finalizeLeaf(ctx: FinalizeContext, block: OpenBlock): boolean {
  switch (block.node.type) {
    case 'paragraph':
      return finalizeParagraph(ctx, block);
    case 'codeBlock':
      finalizeCodeBlock(ctx.src, block);
      return true;
    case 'htmlBlock':
      finalizeHtmlBlock(ctx.src, block);
      return true;
    default:
      return true;
  }
}

function finalizeParagraph(ctx: FinalizeContext, block: OpenBlock): boolean {
  const { matches, remaining } = extractRefDefinitions(ctx.src, block.lines, ctx.env);

  if (matches.length > 0 && block.parentNode) {
    const siblings = block.parentNode.children;
    const at = siblings.indexOf(block.node);
    const definitions = matches.map((match) => {
      const node = createNode('linkRefDefinition', {
        label: match.definition.label,
        destination: match.definition.destination,
        title: match.definition.title,
      });
      node.position = {
        start: ctx.index.pointAt(match.startOffset),
        end: ctx.index.pointAt(match.endOffset),
      };
      return node;
    });
    // 不展开成函数参数：海量定义会触发 `RangeError: Maximum call stack size exceeded`
    if (at >= 0) {
      const tail = siblings.slice(at);
      siblings.length = at;
      for (const node of definitions) siblings.push(node);
      for (const node of tail) siblings.push(node);
    } else {
      for (const node of definitions) siblings.push(node);
    }
  }

  if (remaining.length === 0) return false;

  block.startOffset = remaining[0]!.start;
  block.endOffset = remaining[remaining.length - 1]!.end;
  ctx.pendingInline.push({ node: block.node as ParentNode, lines: remaining });
  return true;
}

function finalizeCodeBlock(src: string, block: OpenBlock): void {
  const node = block.node as CodeBlock;
  let lines: readonly RawLine[] = block.lines;
  if (!node.fenced) {
    lines = trimTrailingBlankLines(src, lines);
  }
  node.value = lines.length > 0 ? joinLines(src, lines) : '';
}

function finalizeHtmlBlock(src: string, block: OpenBlock): void {
  const node = block.node as HtmlBlock;
  node.value = block.lines.length > 0 ? joinLines(src, block.lines) : '';
}

function joinLines(src: string, lines: readonly RawLine[]): string {
  let text = '';
  for (const line of lines) {
    if (line.pad !== undefined && line.pad > 0) text += ' '.repeat(line.pad);
    text += src.slice(line.start, line.end);
    text += '\n';
  }
  return text;
}

function trimTrailingBlankLines(src: string, lines: readonly RawLine[]): readonly RawLine[] {
  let end = lines.length;
  while (end > 0) {
    const line = lines[end - 1]!;
    if (src.slice(line.start, line.end).trim() !== '') break;
    end -= 1;
  }
  return lines.slice(0, end);
}
