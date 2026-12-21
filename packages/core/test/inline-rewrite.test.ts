import type { ParentNode } from '@mdleaf/core';
import { createProcessor, gfm, PluginShapeError } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';
import {
  assertRewritesConsumed,
  attachLineRewrite,
  pendingRewriteCount,
  rewriteLine,
  takeLineRewrite,
} from '../src/inline/line-rewrite.js';
import { createInlineSource } from '../src/inline/offset-map.js';
import { splitLines } from '../src/source/lines.js';
import { LineIndex } from '../src/source/point.js';

/**
 * S4c 必修2 的守门用例：改写行内容的边界表走内核内部旁路（随 PendingInline 条目走），
 * 公共 `RawLine` 不再承载表格专属的副作用；不变量由工厂与消费两侧在运行期判死。
 */

const SRC = '| a |\n| - |\n| \\|x |\n';
const index = new LineIndex(splitLines(SRC));
/** 第三行的第一个格子：源码 [14,17) 是 `\|x`，改写后的行内文本是 `|x` */
const LINE = { start: 14, end: 17 };

describe('行内容改写的边界表', () => {
  it('合法边界表：长度 = 文本长度 + 1，末位等于行尾', () => {
    const rewrite = rewriteLine(LINE, '|x', [14, 16, 17]);
    expect(rewrite.text).toBe('|x');
    expect(rewrite.boundaries).toEqual([14, 16, 17]);
  });

  it('长度不符、边界倒挂、末位不是行尾、越出行范围都判死', () => {
    expect(() => rewriteLine(LINE, '|x', [14, 16])).toThrowError(PluginShapeError);
    expect(() => rewriteLine(LINE, '|x', [14, 16])).toThrow(/长度必须是文本长度/u);
    expect(() => rewriteLine(LINE, '|x', [16, 15, 17])).toThrow(/比前一项小/u);
    expect(() => rewriteLine(LINE, '|x', [14, 16, 16])).toThrow(/末位必须是行尾/u);
    expect(() => rewriteLine(LINE, '|x', [13, 16, 17])).toThrow(/不能早于行起点/u);
    // 中间项指到行尾之后也要拦下：它会让节点区间跑到下一行去
    expect(() => rewriteLine(LINE, '|xy', [14, 17, 18, 17])).toThrow(/越过行尾/u);
  });

  it('挂载后只能被取走一次，旧表不会被下一个节点复用', () => {
    const node = { type: 'tableCell', children: [] } as unknown as ParentNode;
    const rewrite = rewriteLine(LINE, '|x', [14, 16, 17]);
    attachLineRewrite(node, rewrite);
    expect(takeLineRewrite(node)).toBe(rewrite);
    expect(takeLineRewrite(node)).toBeUndefined();
    attachLineRewrite(node, rewrite);
    expect(takeLineRewrite({ type: 'other' } as unknown as ParentNode)).toBeUndefined();
    expect(takeLineRewrite(node)).toBe(rewrite);
  });

  it('offset-map 按边界表取值：折掉的字符归属于产生它的那个虚拟字符', () => {
    const source = createInlineSource(SRC, [LINE], index, rewriteLine(LINE, '|x', [14, 16, 17]));
    expect(source.text).toBe('|x');
    expect(source.offsetOf(0)).toBe(14); // 反斜杠，不是竖线
    expect(source.offsetOf(1)).toBe(16);
    expect(source.offsetOf(2)).toBe(17); // 行尾只有一条算法
    expect(source.offsetOf(9)).toBe(17); // 越界下标夹到行尾
  });

  it('未改写的行保持线性映射，且行尾与改写行同一条规则', () => {
    const source = createInlineSource(SRC, [{ start: 2, end: 3 }], index);
    expect(source.offsetOf(0)).toBe(2);
    expect(source.offsetOf(1)).toBe(3);
    expect(source.offsetOf(4)).toBe(3);
  });

  it('边界表与行对不上时直接抛，不静默只贴第一行', () => {
    const rewrite = rewriteLine(LINE, '|x', [14, 16, 17]);
    // 多行输入配单行边界表
    expect(() =>
      createInlineSource(SRC, [LINE, { start: 20, end: 24 }], index, rewrite),
    ).toThrowError(PluginShapeError);
    // 表对应的行范围与实际行不一致
    expect(() => createInlineSource(SRC, [{ start: 14, end: 18 }], index, rewrite)).toThrowError(
      PluginShapeError,
    );
  });

  it('挂载后不入队会被收尾断言抓出来（S4d 审查 A8）', () => {
    const node = { type: 'tableCell', children: [] } as unknown as ParentNode;
    attachLineRewrite(node, rewriteLine(LINE, '|x', [14, 16, 17]));
    expect(pendingRewriteCount()).toBe(1);
    expect(() => assertRewritesConsumed()).toThrowError(PluginShapeError);
    // 报过一次就清空，不能把后续所有解析都带崩
    expect(pendingRewriteCount()).toBe(0);
    expect(() => assertRewritesConsumed()).not.toThrow();
  });

  it('正常消费路径不留尾：挂上就被 parseInlineLater 取走', () => {
    const node = { type: 'tableCell', children: [] } as unknown as ParentNode;
    const rewrite = rewriteLine(LINE, '|x', [14, 16, 17]);
    attachLineRewrite(node, rewrite);
    expect(takeLineRewrite(node)).toBe(rewrite);
    expect(pendingRewriteCount()).toBe(0);
    expect(() => assertRewritesConsumed()).not.toThrow();
    // 真实管线跑一遍表格，收尾也必须没有残留
    createProcessor({ plugins: gfm() }).toHtml('| a |\n| - |\n| \\|x |\n');
    expect(pendingRewriteCount()).toBe(0);
  });
});
