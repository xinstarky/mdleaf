import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule } from '../../plugin/types.js';
import { isSpaceOrTab } from '../../source/chars.js';
import type { Heading } from '../../types/node.js';

export const atxHeadingRule: BlockRule = {
  name: 'atxHeading',
  priority: PRIORITY.ATX_HEADING,
  trigger: '#',
  interruptsParagraph: true,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    if (cursor.indent() > 3) return null;
    const rest = cursor.rest();
    const base = cursor.nextNonSpace() - cursor.index;

    let level = 0;
    while (rest.charAt(base + level) === '#') level += 1;
    if (level === 0 || level > 6) return null;

    const after = rest.charAt(base + level);
    if (after !== '' && !isSpaceOrTab(after.charCodeAt(0))) return null;

    let contentStart = base + level;
    while (contentStart < rest.length && isSpaceOrTab(rest.charCodeAt(contentStart))) {
      contentStart += 1;
    }
    let contentEnd = rest.length;
    while (contentEnd > contentStart && isSpaceOrTab(rest.charCodeAt(contentEnd - 1))) {
      contentEnd -= 1;
    }

    // 可选的结尾 # 序列：必须由空白分隔
    let hashEnd = contentEnd;
    while (hashEnd > contentStart && rest.charAt(hashEnd - 1) === '#') hashEnd -= 1;
    if (hashEnd < contentEnd) {
      if (hashEnd === contentStart) {
        contentEnd = contentStart;
      } else if (isSpaceOrTab(rest.charCodeAt(hashEnd - 1))) {
        contentEnd = hashEnd;
        while (contentEnd > contentStart && isSpaceOrTab(rest.charCodeAt(contentEnd - 1))) {
          contentEnd -= 1;
        }
      }
    }

    const node = ctx.createNode('heading', { depth: level, children: [] }) as Heading;
    const lineStart = ctx.line.start + cursor.index;
    ctx.parseInlineLater(node, [{ start: lineStart + contentStart, end: lineStart + contentEnd }]);

    return {
      mode: 'leaf',
      node,
      consumed: { chars: rest.length },
      selfClosing: true,
    };
  },
};
