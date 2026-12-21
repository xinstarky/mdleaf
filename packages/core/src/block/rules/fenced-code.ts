import { decodeText } from '../../inline/decode-text.js';
import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule, ConsumeResult } from '../../plugin/types.js';
import { isSpaceOrTab } from '../../source/chars.js';
import type { LiteralNode } from '../../types/node.js';

export const fencedCodeRule: BlockRule = {
  name: 'fencedCode',
  priority: PRIORITY.FENCED_CODE,
  trigger: '`~',
  interruptsParagraph: true,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    const indent = cursor.indent();
    if (indent > 3) return null;
    const rest = cursor.rest();
    const base = cursor.nextNonSpace() - cursor.index;
    const fenceChar = rest.charAt(base);
    if (fenceChar !== '`' && fenceChar !== '~') return null;

    let fenceLength = 0;
    while (rest.charAt(base + fenceLength) === fenceChar) fenceLength += 1;
    if (fenceLength < 3) return null;

    const info = rest.slice(base + fenceLength);
    if (fenceChar === '`' && info.includes('`')) return null;

    const node = ctx.createNode('codeBlock', {
      info: decodeText(info).trim(),
      fenced: true,
      value: '',
    }) as LiteralNode;

    return {
      mode: 'leaf',
      node,
      consumed: { columns: indent, chars: rest.length - base },
      consume(consumeCtx): ConsumeResult {
        const cur = consumeCtx.cursor;
        const text = cur.rest();
        const lineIndent = cur.indent();

        if (lineIndent <= 3) {
          const at = cur.nextNonSpace() - cur.index;
          if (text.charAt(at) === fenceChar) {
            let length = 0;
            while (text.charAt(at + length) === fenceChar) length += 1;
            if (length >= fenceLength && onlyWhitespace(text, at + length)) {
              return { kind: 'close', consumedLine: true };
            }
          }
        }

        const slice = cur.sliceAfterColumns(Math.min(indent, lineIndent));
        return {
          kind: 'keep',
          contentStart: slice.offset,
          contentEnd: consumeCtx.line.end,
          pad: slice.pad,
        };
      },
    };
  },
};

function onlyWhitespace(text: string, from: number): boolean {
  for (let i = from; i < text.length; i++) {
    if (!isSpaceOrTab(text.charCodeAt(i))) return false;
  }
  return true;
}
