import { isAsciiPunctuation } from '../source/chars.js';
import { decodeEntity } from './entities.js';

const CODE_BACKSLASH = 92;
const CODE_AMP = 38;

/**
 * 只做反斜杠转义与实体解码，不解析强调/链接。
 * 用于围栏信息串、链接目标、标题这类「不是行内内容」但需要解码的文本。
 */
export function decodeText(text: string): string {
  let out = '';
  let cursor = 0;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_BACKSLASH && isAsciiPunctuation(text.charCodeAt(cursor + 1))) {
      out += text.charAt(cursor + 1);
      cursor += 2;
      continue;
    }
    if (code === CODE_AMP) {
      const decoded = decodeEntity(text, cursor);
      if (decoded) {
        out += decoded.value;
        cursor = decoded.end;
        continue;
      }
    }
    out += text.charAt(cursor);
    cursor += 1;
  }
  return out;
}
