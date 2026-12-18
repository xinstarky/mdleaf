import type { BlockRule, InlineRule, LiteralNode, Plugin, RendererMap } from '@mdleaf/core';
import { PRIORITY } from '@mdleaf/core';

export interface InlineMathNode extends LiteralNode {
  readonly type: 'inlineMath';
  /** `$$…$$` 行内写法为 true，渲染时换成 display 类名 */
  display?: boolean;
}

export interface MathBlockNode extends LiteralNode {
  readonly type: 'mathBlock';
}

export interface MathOptions {
  /** 行内公式的类名，默认 `math inline` */
  inlineClassName?: string;
  /** 块级公式的类名，默认 `math display` */
  blockClassName?: string;
  /** 块级公式用的标签，默认 `div` */
  blockTag?: string;
}

const MARK = '$$';

const isSpace = (char: string): boolean =>
  char === ' ' || char === '\t' || char === '\n' || char === '\r';

/**
 * 行内 `$…$` / `$$…$$`。沿用 Pandoc 的约束：
 * 起始符后、结束符前都不能是空白，单 `$` 的结束符后不能紧跟数字，且不能跨行——
 * 跨行的公式交给独占一行的 `$$` 块级语法。
 */
function mathInlineRule(): InlineRule {
  // tokenizer 按位置递增调用 try：同一行上某种 marker 一旦确认找不到合法结束符，
  // 同行更靠后的同种 marker 也必然找不到（结束符是否合法只取决于结束符两侧的字符）。
  // 缓存行尾位置与「本行无结束符」结论，避免 `$a $a $a …` 这类输入每个 `$` 都扫到行尾。
  let cachedText: string | null = null;
  let cachedLineEnd = -1;
  let failedSingleLineEnd = -1;
  let failedDoubleLineEnd = -1;
  const lineEndAt = (text: string, pos: number): number => {
    if (cachedText !== text) {
      cachedText = text;
      cachedLineEnd = -1;
      failedSingleLineEnd = -1;
      failedDoubleLineEnd = -1;
    }
    if (pos > cachedLineEnd) {
      const newline = text.indexOf('\n', pos);
      cachedLineEnd = newline < 0 ? text.length : newline;
    }
    return cachedLineEnd;
  };
  return {
    name: 'math-inline',
    priority: PRIORITY.PLUGIN_INLINE,
    trigger: '$',
    try(ctx) {
      const text = ctx.text;
      const pos = ctx.pos;
      const marker = text.startsWith(MARK, pos) ? MARK : '$';
      const after = text.charAt(pos + marker.length);
      if (after === '' || isSpace(after)) return null;

      // 行内公式不能跨行：只在本行范围内寻找结束符
      const lineEnd = lineEndAt(text, pos);
      if (marker === MARK) {
        if (failedDoubleLineEnd === lineEnd) return null;
      } else if (failedSingleLineEnd === lineEnd) {
        return null;
      }

      let cursor = pos + marker.length;
      while (cursor < lineEnd) {
        const at = text.indexOf(marker, cursor);
        if (at < 0 || at + marker.length > lineEnd) {
          if (marker === MARK) failedDoubleLineEnd = lineEnd;
          else failedSingleLineEnd = lineEnd;
          return null;
        }
        const before = text.charAt(at - 1);
        const next = text.charAt(at + marker.length);
        const closed = !isSpace(before) && !(marker === '$' && /^\d/u.test(next));
        if (closed) {
          const value = text.slice(pos + marker.length, at);
          return {
            node: ctx.createNode('inlineMath', { value, display: marker === MARK }),
            consumed: at + marker.length - pos,
          };
        }
        cursor = at + marker.length;
      }
      if (marker === MARK) failedDoubleLineEnd = lineEnd;
      else failedSingleLineEnd = lineEnd;
      return null;
    },
  };
}

/** 独占一行的 `$$` 开启块级公式，直到下一个独占一行的 `$$` */
function mathBlockRule(): BlockRule {
  return {
    name: 'math-block',
    priority: PRIORITY.PLUGIN_BLOCK,
    trigger: '$',
    interruptsParagraph: false,
    tryStart(ctx) {
      const cursor = ctx.cursor;
      if (cursor.indent() > 3) return null;
      const rest = cursor.rest();
      const at = cursor.nextNonSpace() - cursor.index;
      if (!rest.startsWith(MARK, at)) return null;
      if (rest.slice(at + MARK.length).trim() !== '') return null;

      const node = ctx.createNode('mathBlock', { value: '' }) as MathBlockNode;
      return {
        mode: 'leaf',
        node,
        consumed: { chars: rest.length },
        consume(consumeCtx) {
          const line = consumeCtx.line;
          if (consumeCtx.first) {
            return { kind: 'keep', contentStart: line.end, contentEnd: line.end };
          }
          // 用游标而不是整行文本：块可能位于引用/列表容器内，前缀不应写进公式
          const cursor = consumeCtx.cursor;
          const rest = cursor.rest();
          if (rest.trim() === MARK) {
            return { kind: 'close', consumedLine: true };
          }
          node.value += `${node.value === '' ? '' : '\n'}${rest}`;
          return { kind: 'keep', contentStart: cursor.offset, contentEnd: line.end };
        },
      };
    },
  };
}

/**
 * TeX 公式语法。内核不内置排版引擎：
 * 节点上带原始 TeX（`value` 与 `data-tex` 属性），
 * 页面上接 KaTeX 的 auto-render 或覆盖 `inlineMath` / `mathBlock` 渲染器即可。
 */
export function math(options: MathOptions = {}): Plugin {
  const inlineClassName = options.inlineClassName ?? 'math inline';
  const blockClassName = options.blockClassName ?? 'math display';
  const blockTag = options.blockTag ?? 'div';

  const renderers: RendererMap = {
    inlineMath: (node, ctx) => {
      const math = node as InlineMathNode;
      const className = math.display === true ? blockClassName : inlineClassName;
      return `<span class="${ctx.escape(className)}" data-tex="${ctx.escape(math.value)}">${ctx.escape(math.value)}</span>`;
    },
    mathBlock: (node, ctx) => {
      const value = (node as MathBlockNode).value;
      return `<${blockTag} class="${ctx.escape(blockClassName)}" data-tex="${ctx.escape(value)}">\n${ctx.escape(value)}\n</${blockTag}>\n`;
    },
  };

  return {
    name: 'math',
    inlineRules: [mathInlineRule()],
    blockRules: [mathBlockRule()],
    renderers,
    sanitize: { attributes: { span: ['data-tex'], div: ['data-tex'], p: ['data-tex'] } },
  };
}
