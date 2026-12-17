import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule } from '../../plugin/types.js';
import { isSpaceOrTab } from '../../source/chars.js';
import type { ParentNode } from '../../types/node.js';
import { extractRefDefinitions } from '../lrd.js';

export const setextHeadingRule: BlockRule = {
  name: 'setextHeading',
  priority: PRIORITY.SETEXT_HEADING,
  trigger: '=-',
  requiresParagraph: true,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    if (cursor.indent() > 3) return null;
    const rest = cursor.rest();
    const base = cursor.nextNonSpace() - cursor.index;
    const marker = rest.charAt(base);
    if (marker !== '=' && marker !== '-') return null;

    let i = base;
    while (rest.charAt(i) === marker) i += 1;
    for (let k = i; k < rest.length; k++) {
      if (!isSpaceOrTab(rest.charCodeAt(k))) return null;
    }

    // 只含引用定义的段落提取后会变成空节点，不能被下划线提升为标题
    if (extractRefDefinitions(ctx.src, ctx.tip.lines, null).remaining.length === 0) return null;

    const depth = marker === '=' ? 1 : 2;
    return {
      mode: 'none',
      endTip: true,
      transformTip(node: ParentNode): ParentNode {
        return ctx.createNode('heading', { depth, children: node.children }) as ParentNode;
      },
    };
  },
};
