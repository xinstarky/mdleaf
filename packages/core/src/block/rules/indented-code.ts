import { PRIORITY } from '../../plugin/priority.js';
import type { BlockRule, ConsumeResult } from '../../plugin/types.js';
import type { LiteralNode } from '../../types/node.js';

export const indentedCodeRule: BlockRule = {
  name: 'indentedCode',
  priority: PRIORITY.INDENTED_CODE,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    if (cursor.indent() < 4) return null;

    const node = ctx.createNode('codeBlock', {
      info: '',
      fenced: false,
      value: '',
    }) as LiteralNode;

    return {
      mode: 'leaf',
      node,
      consume(consumeCtx): ConsumeResult {
        const cur = consumeCtx.cursor;
        // 开启行的缩进已经在 tryStart 里校验过；后续行要重新校验
        if (!consumeCtx.first && !cur.blankRest() && cur.indent() < 4) {
          return { kind: 'close' };
        }
        // 空行同样要去掉 4 列缩进（不足则整行去掉）
        const slice = cur.sliceAfterColumns(4);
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
