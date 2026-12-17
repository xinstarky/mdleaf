import { CODE_CR, CODE_LF, CODE_SPACE, CODE_TAB, tabWidthAt } from './chars.js';

export interface LineInfo {
  /** 1-based 行号 */
  readonly number: number;
  /** 行首在源码中的 offset */
  readonly start: number;
  /** 行尾（不含行结束符）在源码中的 offset */
  readonly end: number;
  /** 行结束符长度：0 | 1 | 2 */
  readonly eolLength: number;
  /** 不含行结束符的行文本 */
  readonly text: string;
  /** 前导空白折算成的列数（Tab 展开到 4 的倍数） */
  readonly indent: number;
  /** 第一个非空白字符在 `text` 中的下标 */
  readonly nextNonSpace: number;
  /** 第一个非空白字符在源码中的 offset */
  readonly nextNonSpaceOffset: number;
  /** 是否只含空格/Tab */
  readonly blank: boolean;
}

/**
 * 切分行。**不修改源码字符串**，`\r\n` / `\r` / `\n` 都原生处理，
 * 因此所有 offset 都能直接回指原始源码。
 * 源码以行结束符结尾时不会产生多余的空行；空源码产生 0 行。
 */
export function splitLines(src: string): LineInfo[] {
  const lines: LineInfo[] = [];
  const n = src.length;
  let i = 0;
  let number = 1;
  while (i < n) {
    let end = i;
    while (end < n) {
      const code = src.charCodeAt(end);
      if (code === CODE_LF || code === CODE_CR) break;
      end++;
    }
    let eolLength = 0;
    if (end < n) {
      eolLength = src.charCodeAt(end) === CODE_CR && src.charCodeAt(end + 1) === CODE_LF ? 2 : 1;
    }
    lines.push(makeLine(src, number, i, end, eolLength));
    number++;
    i = end + eolLength;
  }
  return lines;
}

function makeLine(
  src: string,
  number: number,
  start: number,
  end: number,
  eolLength: number,
): LineInfo {
  const text = src.slice(start, end);
  let index = 0;
  let column = 0;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === CODE_SPACE) {
      column += 1;
      index += 1;
    } else if (code === CODE_TAB) {
      column += tabWidthAt(column);
      index += 1;
    } else {
      break;
    }
  }
  return {
    number,
    start,
    end,
    eolLength,
    text,
    indent: column,
    nextNonSpace: index,
    nextNonSpaceOffset: start + index,
    blank: index === text.length,
  };
}
