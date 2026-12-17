import type { SourceEdit } from '@mdleaf/core';

/**
 * 从「旧文档 → 新文档」推出改动区间（旧文档坐标）。
 * 用公共前缀 + 公共后缀夹出来即可；后缀比较不能越过前缀，否则重叠部分会被误判成删除。
 */
export function editRange(previous: string, next: string): SourceEdit {
  const limit = Math.min(previous.length, next.length);
  let start = 0;
  while (start < limit && previous.charCodeAt(start) === next.charCodeAt(start)) start += 1;

  let oldEnd = previous.length;
  let newEnd = next.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    previous.charCodeAt(oldEnd - 1) === next.charCodeAt(newEnd - 1)
  ) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  return { start, oldEnd };
}
