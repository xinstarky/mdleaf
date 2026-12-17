import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule, ContinueResult } from '../../plugin/types.js';
import { isSpaceOrTab } from '../../source/chars.js';
import type { ParentNode } from '../../types/node.js';

export const blockquoteRule: BlockRule = {
  name: 'blockquote',
  priority: PRIORITY.BLOCKQUOTE,
  trigger: '>',
  interruptsParagraph: true,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    const indent = cursor.indent();
    if (indent > 3) return null;
    const rest = cursor.rest();
    const base = cursor.nextNonSpace() - cursor.index;
    if (rest.charAt(base) !== '>') return null;

    const node = ctx.createNode('blockquote', { children: [] }) as ParentNode;
    return {
      mode: 'container',
      node,
      consumed: { columns: indent, chars: 1, columnsAfter: trailingSpace(rest, base) },
      continue(continueCtx): ContinueResult {
        const cur = continueCtx.cursor;
        const lineIndent = cur.indent();
        if (lineIndent > 3) return { kind: 'fail' };
        const text = cur.rest();
        const at = cur.nextNonSpace() - cur.index;
        if (text.charAt(at) !== '>') return { kind: 'fail' };
        return {
          kind: 'match',
          consumed: { columns: lineIndent, chars: 1, columnsAfter: trailingSpace(text, at) },
        };
      },
    };
  },
};

/** `>` 之后紧跟的至多一个空格/Tab：按列消耗，停在 Tab 中间时保留剩余列 */
function trailingSpace(rest: string, at: number): number {
  const after = rest.charAt(at + 1);
  return after !== '' && isSpaceOrTab(after.charCodeAt(0)) ? 1 : 0;
}
