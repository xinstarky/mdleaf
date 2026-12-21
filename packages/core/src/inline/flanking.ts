import { isAsciiPunctuation } from '../source/chars.js';

const UNICODE_PUNCTUATION = /[\p{P}\p{S}]/u;
const UNICODE_WHITESPACE = /[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;

/** CommonMark 的标点：ASCII 标点 + Unicode 标点与符号 */
export function isPunctuation(char: string): boolean {
  if (char === '') return false;
  const code = char.charCodeAt(0);
  if (code < 128) return isAsciiPunctuation(code);
  return UNICODE_PUNCTUATION.test(char);
}

/** 块首与块尾按空白处理（传入空串） */
export function isWhitespaceChar(char: string): boolean {
  if (char === '') return true;
  const code = char.charCodeAt(0);
  if (code < 128) return UNICODE_WHITESPACE.test(char);
  return UNICODE_WHITESPACE.test(char);
}
