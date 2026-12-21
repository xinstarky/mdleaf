import type { Point } from '../types/position.js';
import { makePoint } from '../types/position.js';
import type { LineInfo } from './lines.js';

/** offset → Point 的映射。基于行索引二分查找，O(log n)。 */
export class LineIndex {
  private readonly starts: number[];

  constructor(private readonly lines: readonly LineInfo[]) {
    this.starts = lines.map((line) => line.start);
  }

  pointAt(offset: number): Point {
    const lines = this.lines;
    if (lines.length === 0) return makePoint(1, 1, 0);

    let low = 0;
    let high = lines.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.starts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    const line = lines[low]!;
    const clamped = Math.min(Math.max(offset, line.start), line.end);
    return makePoint(line.number, clamped - line.start + 1, clamped);
  }
}
