import { PluginShapeError } from '../errors.js';
import type { RawLine } from '../plugin/types.js';
import type { LineIndex } from '../source/point.js';
import type { Point } from '../types/position.js';
import type { LineRewrite } from './line-rewrite.js';

/**
 * 行内解析的输入：虚拟文本 + 虚拟下标到源码 offset 的映射。
 *
 * 段落的各行在源码里并不连续（容器前缀被剥掉了），所以行内分词器不能直接在
 * 源码上扫描。这里把各行用换行符拼成虚拟文本，再提供映射把虚拟下标换算回源码。
 */
export interface InlineSource {
  readonly text: string;
  /** 虚拟下标 → 源码 offset */
  offsetOf(virtual: number): number;
  /** 虚拟下标 → 源码位置点 */
  pointAt(virtual: number): Point;
}

interface Segment {
  readonly vStart: number;
  readonly vEnd: number;
  readonly sStart: number;
  /**
   * 该行内容被改写过时逐字符的源码起点（长度 = 该行虚拟字符数 + 1，末位即行尾）。
   * 未改写的行不留空表：`sStart + 段内下标` 就是它的边界表。
   */
  readonly boundaries?: readonly number[] | undefined;
}

export function createInlineSource(
  src: string,
  lines: readonly RawLine[],
  index: LineIndex,
  rewrite?: LineRewrite | undefined,
): InlineSource {
  const segments: Segment[] = [];
  let text = '';
  // 边界表是「单行改写」模型（表格单元格）。多行段落传进来、或者表和行对不上，
  // 都会让后半段的位置整体错位，所以直接判死而不是静默只贴第一行。
  if (rewrite !== undefined) {
    const bad =
      lines.length !== 1 ||
      rewrite.line.start !== lines[0]?.start ||
      rewrite.line.end !== lines[0]?.end;
    if (bad) {
      throw new PluginShapeError(
        `边界表只能用于单行行内输入：行数 ${lines.length}，行范围 ${lines
          .map((line) => `[${line.start},${line.end})`)
          .join('')}，改写行范围 [${rewrite.line.start},${rewrite.line.end})`,
      );
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const piece = rewrite?.text ?? src.slice(line.start, line.end);
    segments.push({
      vStart: text.length,
      vEnd: text.length + piece.length,
      sStart: line.start,
      boundaries: rewrite?.boundaries,
    });
    text += piece;
    if (i < lines.length - 1) text += '\n';
  }

  /**
   * 一条规则，两套行尾算法就此合并：
   * 先把段内下标夹到段长（落在拼接换行符上就是段尾），再取该段的映射值——
   * 有边界表就读表（表末位由 `rewriteLine` 保证等于行尾），没表就是线性偏移。
   */
  const offsetOf = (virtual: number): number => {
    if (segments.length === 0) return 0;
    let low = 0;
    let high = segments.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (segments[mid]!.vStart <= virtual) low = mid;
      else high = mid - 1;
    }
    const segment = segments[low]!;
    const length = segment.vEnd - segment.vStart;
    const at = virtual - segment.vStart;
    const clamped = Math.min(at, length);
    return segment.boundaries?.[clamped] ?? segment.sStart + clamped;
  };

  return {
    text,
    offsetOf,
    pointAt: (virtual: number) => index.pointAt(offsetOf(virtual)),
  };
}
