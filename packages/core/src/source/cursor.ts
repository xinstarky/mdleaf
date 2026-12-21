import { CODE_SPACE, CODE_TAB, tabWidthAt } from './chars.js';
import type { LineInfo } from './lines.js';

/**
 * 规则可见的只读游标：只能读，不能改。
 * 位置推进由内核根据规则返回的 `Consumption` 统一执行，
 * 这样规则失败时不会污染解析器状态。
 */
export interface Cursor {
  readonly line: LineInfo;
  /** 在 `line.text` 中的下标 */
  readonly index: number;
  /** 已从 `index` 处的 Tab 中消耗掉的列数（0 表示未部分消耗） */
  readonly partial: number;
  /** 在源码中的绝对 offset */
  readonly offset: number;
  /** 1-based 列号（按 UTF-16 code unit） */
  readonly column: number;
  charAt(n?: number): string;
  /** 越界时返回 -1 */
  codeAt(n?: number): number;
  rest(): string;
  atEnd(): boolean;
  /** 从当前位置起，前导空白折算成的列数 */
  indent(): number;
  /** 从当前位置起，第一个非空白字符在 `line.text` 中的下标 */
  nextNonSpace(): number;
  /** 当前位置之后是否只剩空白 */
  blankRest(): boolean;
  /** 若从当前位置消耗 `columns` 列空白，落在哪个绝对 offset（纯计算，不移动游标） */
  offsetAfterColumns(columns: number): number;
  /**
   * 同 `offsetAfterColumns`，但同时给出需要补的空格数：
   * 当消耗停在某个 Tab 中间时，剩下的列数要还原成空格（代码块内容用）。
   */
  sliceAfterColumns(columns: number): { offset: number; pad: number };
  /** 若从当前位置前进 `chars` 个字符，落在哪个绝对 offset（纯计算，不移动游标） */
  offsetAfterChars(chars: number): number;
}

interface CursorSnapshot {
  readonly line: LineInfo;
  readonly index: number;
  readonly partial: number;
  readonly column0: number;
}

interface WalkState {
  index: number;
  col: number;
  partial: number;
}

function walkColumns(
  text: string,
  index: number,
  col: number,
  partial: number,
  columns: number,
): WalkState {
  let remaining = columns;
  while (remaining > 0 && index < text.length) {
    const code = text.charCodeAt(index);
    if (code === CODE_SPACE) {
      index += 1;
      col += 1;
      remaining -= 1;
    } else if (code === CODE_TAB) {
      // Tab 的宽度取决于它开始的列：col 已经包含被部分消耗的列数，要减掉
      const available = tabWidthAt(col - partial) - partial;
      if (available > remaining) {
        partial += remaining;
        col += remaining;
        remaining = 0;
      } else {
        index += 1;
        col += available;
        remaining -= available;
        partial = 0;
      }
    } else {
      break;
    }
  }
  return { index, col, partial };
}

/**
 * 内核持有的可变游标。规则拿到的是 `Cursor` 接口，
 * 推进方法只对内核可见（编译期层面）。
 */
export class LineCursor implements Cursor {
  private current: LineInfo;
  private pos = 0;
  private part = 0;
  private col = 0;

  constructor(line: LineInfo) {
    this.current = line;
  }

  reset(line: LineInfo): void {
    this.current = line;
    this.pos = 0;
    this.part = 0;
    this.col = 0;
  }

  get line(): LineInfo {
    return this.current;
  }

  get index(): number {
    return this.pos;
  }

  get partial(): number {
    return this.part;
  }

  get offset(): number {
    return this.current.start + this.pos;
  }

  get column(): number {
    return this.col + 1;
  }

  charAt(n = 0): string {
    return this.current.text.charAt(this.pos + n);
  }

  codeAt(n = 0): number {
    const i = this.pos + n;
    return i < this.current.text.length ? this.current.text.charCodeAt(i) : -1;
  }

  rest(): string {
    return this.current.text.slice(this.pos);
  }

  atEnd(): boolean {
    return this.pos >= this.current.text.length;
  }

  indent(): number {
    const walked = walkColumns(
      this.current.text,
      this.pos,
      this.col,
      this.part,
      Number.MAX_SAFE_INTEGER,
    );
    return walked.col - this.col;
  }

  nextNonSpace(): number {
    const text = this.current.text;
    let index = this.pos;
    while (index < text.length) {
      const code = text.charCodeAt(index);
      if (code !== CODE_SPACE && code !== CODE_TAB) break;
      index += 1;
    }
    return index;
  }

  blankRest(): boolean {
    return this.nextNonSpace() >= this.current.text.length;
  }

  offsetAfterColumns(columns: number): number {
    const walked = walkColumns(this.current.text, this.pos, this.col, this.part, columns);
    return this.current.start + walked.index;
  }

  sliceAfterColumns(columns: number): { offset: number; pad: number } {
    const walked = walkColumns(this.current.text, this.pos, this.col, this.part, columns);
    if (walked.partial > 0) {
      const width = tabWidthAt(walked.col - walked.partial);
      return {
        offset: this.current.start + walked.index + 1,
        pad: width - walked.partial,
      };
    }
    return { offset: this.current.start + walked.index, pad: 0 };
  }

  offsetAfterChars(chars: number): number {
    const target = Math.min(this.pos + chars, this.current.text.length);
    return this.current.start + target;
  }

  advanceChars(chars: number): void {
    const text = this.current.text;
    const target = Math.min(this.pos + chars, text.length);
    while (this.pos < target) {
      const code = text.charCodeAt(this.pos);
      this.col += code === CODE_TAB ? tabWidthAt(this.col) : 1;
      this.pos += 1;
    }
    this.part = 0;
  }

  advanceColumns(columns: number): void {
    const walked = walkColumns(this.current.text, this.pos, this.col, this.part, columns);
    this.pos = walked.index;
    this.col = walked.col;
    this.part = walked.partial;
  }

  snapshot(): CursorSnapshot {
    return { line: this.current, index: this.pos, partial: this.part, column0: this.col };
  }

  restore(snapshot: CursorSnapshot): void {
    this.current = snapshot.line;
    this.pos = snapshot.index;
    this.part = snapshot.partial;
    this.col = snapshot.column0;
  }
}
