import type { Node } from '../types/node.js';
import { isLiteralNode, isParentNode } from '../types/node.js';

/**
 * cmark 的 href 安全字符表：
 * `!` `# $ % & ' ( ) * + , - . /` `0-9 : ;` `=` `? @ A-Z` `_` `a-z` 之外的 ASCII 一律百分号编码，
 * 非 ASCII 按 UTF-8 编码。
 */
const SAFE = new Uint8Array(128);
SAFE[0x21] = 1;
for (let code = 0x23; code <= 0x2f; code++) SAFE[code] = 1;
for (let code = 0x30; code <= 0x3b; code++) SAFE[code] = 1;
SAFE[0x3d] = 1;
for (let code = 0x3f; code <= 0x5a; code++) SAFE[code] = 1;
SAFE[0x5f] = 1;
for (let code = 0x61; code <= 0x7a; code++) SAFE[code] = 1;

/** 按 cmark 的规则对 URL 做百分号编码（非 ASCII 一律按 UTF-8 编码） */
function encodeUrl(url: string): string {
  let out = '';
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i);
    if (code < 128) {
      out += SAFE[code] === 1 ? url.charAt(i) : percentEncode(code);
      continue;
    }
    // 代理对合成码点后按 UTF-8 编码
    let point = code;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < url.length) {
      const low = url.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        point = (code - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    for (const byte of utf8Bytes(point)) out += percentEncode(byte);
  }
  return out;
}

function percentEncode(byte: number): string {
  return `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
}

function utf8Bytes(point: number): number[] {
  if (point < 0x80) return [point];
  if (point < 0x800) return [0xc0 | (point >> 6), 0x80 | (point & 0x3f)];
  if (point < 0x10000) {
    return [0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f)];
  }
  return [
    0xf0 | (point >> 18),
    0x80 | ((point >> 12) & 0x3f),
    0x80 | ((point >> 6) & 0x3f),
    0x80 | (point & 0x3f),
  ];
}

/** 编码成可直接放进 HTML 属性的值：百分号编码之外，只剩 `&` 与 `'` 需要转义 */
export function encodeHref(url: string): string {
  return encodeUrl(url).replace(/&/g, '&amp;').replace(/'/g, '&#x27;');
}

/** 提取节点的纯文本（图片 alt 用） */
export function toPlainText(nodes: readonly Node[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'hardBreak' || node.type === 'softBreak') {
      out += '\n';
    } else if (isLiteralNode(node)) {
      out += node.value;
    } else if (isParentNode(node)) {
      out += toPlainText(node.children);
    }
  }
  return out;
}
