/**
 * 源码位置点。
 * - `line` 从 1 开始
 * - `column` 从 1 开始，按 UTF-16 code unit 计（与 JS 字符串索引一致）
 * - `offset` 从 0 开始，**永远指向原始源码字符串**（CRLF 原样保留，`\r\n` 占 2 个 code unit）
 */
export interface Point {
  readonly line: number;
  readonly column: number;
  readonly offset: number;
}

/** 半开区间 `[start, end)`：`end` 是最后一个字符之后的位置。 */
export interface Position {
  readonly start: Point;
  readonly end: Point;
}

export function makePoint(line: number, column: number, offset: number): Point {
  return { line, column, offset };
}

export const EMPTY_POSITION: Position = {
  start: makePoint(0, 0, 0),
  end: makePoint(0, 0, 0),
};
