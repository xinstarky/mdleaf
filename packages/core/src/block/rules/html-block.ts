import { scanHtmlTag } from '../../inline/scan.js';
import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule, BlockStart, ConsumeResult } from '../../plugin/types.js';
import { isAsciiAlpha, isSpaceOrTab } from '../../source/chars.js';
import type { LiteralNode } from '../../types/node.js';

const TYPE1_TAGS = ['script', 'pre', 'style', 'textarea'];
const TYPE1_END = ['</script>', '</pre>', '</style>', '</textarea>'];

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'base',
  'basefont',
  'blockquote',
  'body',
  'caption',
  'center',
  'col',
  'colgroup',
  'dd',
  'details',
  'dialog',
  'dir',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'frame',
  'frameset',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hr',
  'html',
  'iframe',
  'legend',
  'li',
  'link',
  'main',
  'menu',
  'menuitem',
  'nav',
  'noframes',
  'ol',
  'optgroup',
  'option',
  'p',
  'param',
  'search',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'title',
  'tr',
  'track',
  'ul',
]);

type HtmlBlockType = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** 类型 1–6：可以打断段落 */
export const htmlBlockRule: BlockRule = {
  name: 'htmlBlock',
  priority: PRIORITY.HTML_BLOCK,
  trigger: '<',
  interruptsParagraph: true,
  tryStart(ctx) {
    const type = matchType1To6(ctx.cursor.rest(), ctx.cursor.nextNonSpace() - ctx.cursor.index);
    if (type === null) return null;
    if (ctx.cursor.indent() > 3) return null;
    return makeStart(ctx, type);
  },
};

/** 类型 7：整行只有一个完整标签，不能打断段落 */
export const htmlBlockType7Rule: BlockRule = {
  name: 'htmlBlockType7',
  priority: PRIORITY.HTML_BLOCK - 1,
  trigger: '<',
  tryStart(ctx) {
    const cursor = ctx.cursor;
    if (cursor.indent() > 3) return null;
    const rest = cursor.rest();
    const base = cursor.nextNonSpace() - cursor.index;
    if (rest.charAt(base) !== '<') return null;
    const end = scanHtmlTag(rest, base);
    if (end < 0) return null;
    for (let i = end; i < rest.length; i++) {
      if (!isSpaceOrTab(rest.charCodeAt(i))) return null;
    }
    return makeStart(ctx, 7);
  },
};

function makeStart(
  ctx: { createNode(type: string, init?: Record<string, unknown>): unknown },
  type: HtmlBlockType,
): BlockStart {
  const node = ctx.createNode('htmlBlock', { htmlType: type, value: '' }) as LiteralNode;
  return {
    mode: 'leaf',
    node,
    consume(consumeCtx): ConsumeResult {
      const cur = consumeCtx.cursor;
      if (type >= 6) {
        if (cur.blankRest()) return { kind: 'close' };
        return { kind: 'keep', contentStart: cur.offset, contentEnd: consumeCtx.line.end };
      }
      const ends = hasEndCondition(type, cur.rest());
      return {
        kind: 'keep',
        contentStart: cur.offset,
        contentEnd: consumeCtx.line.end,
        closeAfter: ends,
      };
    },
  };
}

function hasEndCondition(type: HtmlBlockType, text: string): boolean {
  switch (type) {
    case 1: {
      const lower = text.toLowerCase();
      return TYPE1_END.some((end) => lower.includes(end));
    }
    case 2:
      return text.includes('-->');
    case 3:
      return text.includes('?>');
    case 4:
      return text.includes('>');
    case 5:
      return text.includes(']]>');
    default:
      return false;
  }
}

function matchType1To6(rest: string, base: number): HtmlBlockType | null {
  if (rest.charAt(base) !== '<') return null;
  const after = rest.slice(base + 1);
  const lower = after.toLowerCase();

  for (const tag of TYPE1_TAGS) {
    if (!lower.startsWith(tag)) continue;
    const next = after.charAt(tag.length);
    if (next === '' || next === '>' || isSpaceOrTab(next.charCodeAt(0))) return 1;
  }
  if (after.startsWith('![CDATA[')) return 5;
  if (after.startsWith('!--')) return 2;
  if (after.startsWith('?')) return 3;
  if (after.charAt(0) === '!' && isAsciiAlpha(after.charCodeAt(1))) return 4;

  // 类型 6 同时接受起始标签与结束标签（例如 `</td>`）；`</pre>` 属于类型 1 的结束条件，
  // 但 `pre` 不在 BLOCK_TAGS 里，因此仍会留在段落内，符合 CommonMark #148。
  const name = /^\/?([a-zA-Z][a-zA-Z0-9-]*)/.exec(after);
  if (name && BLOCK_TAGS.has(name[1]!.toLowerCase())) {
    const next = after.charAt(name[0].length);
    if (
      next === '' ||
      next === '>' ||
      isSpaceOrTab(next.charCodeAt(0)) ||
      (next === '/' && after.charAt(name[0].length + 1) === '>')
    ) {
      return 6;
    }
  }
  return null;
}
