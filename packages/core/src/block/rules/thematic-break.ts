import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule } from '../../plugin/types.js';
import { isSpaceOrTab } from '../../source/chars.js';

export const thematicBreakRule: BlockRule = {
  name: 'thematicBreak',
  priority: PRIORITY.THEMATIC_BREAK,
  trigger: '-_*',
  interruptsParagraph: true,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    if (cursor.indent() > 3) return null;
    const rest = cursor.rest();
    const start = cursor.nextNonSpace() - cursor.index;
    const marker = rest.charAt(start);
    if (marker !== '-' && marker !== '*' && marker !== '_') return null;

    let count = 0;
    for (let i = start; i < rest.length; i++) {
      const char = rest.charAt(i);
      if (char === marker) count += 1;
      else if (!isSpaceOrTab(char.charCodeAt(0))) return null;
    }
    if (count < 3) return null;

    return {
      mode: 'leaf',
      node: ctx.createNode('thematicBreak'),
      consumed: { chars: rest.length },
      selfClosing: true,
    };
  },
};
