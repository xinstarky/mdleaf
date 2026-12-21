export const CODE_TAB = 9;
export const CODE_LF = 10;
export const CODE_CR = 13;
export const CODE_SPACE = 32;

export function isSpaceOrTab(code: number): boolean {
  return code === CODE_SPACE || code === CODE_TAB;
}

/** CommonMark 意义上的空白：空格、Tab、换行、换页、垂直制表 */
export function isWhitespace(code: number): boolean {
  return (
    code === CODE_SPACE ||
    code === CODE_TAB ||
    code === CODE_LF ||
    code === CODE_CR ||
    code === 12 ||
    code === 11
  );
}

export function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function isAsciiAlpha(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

export function isAsciiAlphanumeric(code: number): boolean {
  return isAsciiAlpha(code) || isDigit(code);
}

/** ASCII 标点（CommonMark 定义，用于分隔符判定） */
export function isAsciiPunctuation(code: number): boolean {
  return (
    (code >= 33 && code <= 47) ||
    (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) ||
    (code >= 123 && code <= 126)
  );
}

/** 制表位宽度：Tab 展开到下一个 4 的倍数列 */
const TAB_WIDTH = 4;

export function tabWidthAt(column: number): number {
  return TAB_WIDTH - (column % TAB_WIDTH);
}
