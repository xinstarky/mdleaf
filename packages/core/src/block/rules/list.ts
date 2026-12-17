import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule, ContinueResult } from '../../plugin/types.js';
import { isDigit, isSpaceOrTab } from '../../source/chars.js';
import type { List, ParentNode } from '../../types/node.js';

interface Marker {
  ordered: boolean;
  delimiter: string;
  start: number;
  /** 标记结束处在 rest 中的下标 */
  markerEnd: number;
  markerColumns: number;
}

export const listItemRule: BlockRule = {
  name: 'listItem',
  priority: PRIORITY.LIST_ITEM,
  trigger: '-*+0123456789',
  interruptsParagraph: true,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    const indent = cursor.indent();
    if (indent > 3) return null;

    const rest = cursor.rest();
    const base = cursor.nextNonSpace() - cursor.index;
    const marker = matchMarker(rest, base);
    if (!marker) return null;

    // 标记之后的空白（按列计，Tab 展开到 4 的倍数）
    let spacesColumns = 0;
    let index = marker.markerEnd;
    let column = indent + marker.markerColumns;
    while (index < rest.length) {
      const code = rest.charCodeAt(index);
      if (code === 32) {
        spacesColumns += 1;
        column += 1;
      } else if (code === 9) {
        const width = 4 - (column % 4);
        spacesColumns += width;
        column += width;
      } else {
        break;
      }
      index += 1;
    }
    const contentIsBlank = index >= rest.length;

    // 打断段落：列表项必须同一行就有内容；有序列表必须从 1 开始
    if (ctx.tip.type === 'paragraph') {
      if (contentIsBlank) return null;
      if (marker.ordered && marker.start !== 1) return null;
    }

    let contentIndent: number;
    let consumeAfterMarker: number;
    if (contentIsBlank) {
      contentIndent = indent + marker.markerColumns + 1;
      consumeAfterMarker = spacesColumns;
    } else if (spacesColumns >= 5) {
      // 5 个以上空格：只算一个分隔空格，其余交给缩进代码块
      contentIndent = indent + marker.markerColumns + 1;
      consumeAfterMarker = 1;
    } else {
      contentIndent = indent + marker.markerColumns + spacesColumns;
      consumeAfterMarker = spacesColumns;
    }

    const tipList = ctx.tip.type === 'list' ? (ctx.tip.node as List) : null;
    if (!tipList || tipList.ordered !== marker.ordered || tipList.delimiter !== marker.delimiter) {
      const list = ctx.createNode('list', {
        ordered: marker.ordered,
        start: marker.ordered ? marker.start : null,
        delimiter: marker.delimiter,
        tight: true,
        children: [],
      }) as ParentNode;
      return {
        mode: 'container',
        node: list,
        canContain: (type: string) => type === 'listItem',
        continue: (): ContinueResult => ({ kind: 'match' }),
      };
    }

    const item = ctx.createNode('listItem', { children: [] }) as ParentNode;
    return {
      mode: 'container',
      node: item,
      consumed: {
        columns: indent,
        chars: marker.markerEnd - base,
        columnsAfter: consumeAfterMarker,
      },
      contentIndent,
      survivesBlankLine: true,
      continue(continueCtx): ContinueResult {
        const cur = continueCtx.cursor;
        if (cur.blankRest()) {
          // 以空行开头的列表项遇到空行即结束
          const children = (continueCtx.tip.node as ParentNode).children;
          return children.length > 0 ? { kind: 'match' } : { kind: 'fail' };
        }
        if (cur.indent() >= contentIndent) {
          return { kind: 'match', consumed: { columns: contentIndent } };
        }
        return { kind: 'fail' };
      },
    };
  },
};

function matchMarker(rest: string, base: number): Marker | null {
  const char = rest.charAt(base);

  if (char === '-' || char === '+' || char === '*') {
    const next = rest.charAt(base + 1);
    if (next !== '' && !isSpaceOrTab(next.charCodeAt(0))) return null;
    return {
      ordered: false,
      delimiter: char,
      start: 0,
      markerEnd: base + 1,
      markerColumns: 1,
    };
  }

  if (char !== '' && isDigit(char.charCodeAt(0))) {
    let index = base;
    while (index < rest.length && isDigit(rest.charCodeAt(index)) && index - base < 9) {
      index += 1;
    }
    const digits = index - base;
    if (digits === 0 || digits > 9) return null;
    const delimiter = rest.charAt(index);
    if (delimiter !== '.' && delimiter !== ')') return null;
    const next = rest.charAt(index + 1);
    if (next !== '' && !isSpaceOrTab(next.charCodeAt(0))) return null;
    return {
      ordered: true,
      delimiter,
      start: Number.parseInt(rest.slice(base, index), 10),
      markerEnd: index + 1,
      markerColumns: digits + 1,
    };
  }

  return null;
}
