import { isAsciiAlpha, isAsciiAlphanumeric, isWhitespace } from '../source/chars.js';
import { decodeText } from './decode-text.js';

const CODE_LT = 60;
const CODE_GT = 62;
const CODE_BACKSLASH = 92;
const CODE_OPEN_BRACKET = 91;
const CODE_CLOSE_BRACKET = 93;
const CODE_LPAREN = 40;
const CODE_RPAREN = 41;
const CODE_DQUOTE = 34;
const CODE_SQUOTE = 39;
const CODE_COLON = 58;
const CODE_AT = 64;
/** CommonMark 规定链接标签最多 999 个字符（原文长度） */
export const MAX_LINK_LABEL_LENGTH = 999;

/**
 * 链接目标扫描预算。CommonMark 允许任意长度的目标，但 `[a](` 这类输入会让
 * 每个 `]` 都向文末扫描一次，形成 O(n²)。预算耗尽后把剩余目标当作普通文本，
 * 用可控的语义退化换取编辑器不卡死。
 */
export interface ScanBudget {
  remaining: number;
}

/** 预先算好的括号索引，用于在扫描前排除不可能成立的目标。 */
export interface LinkScanIndex {
  /** 文本中最后一个未被转义的反括号；没有时为 -1 */
  readonly lastClose: number;
  /** match[i] 是 i 处 `(` 配对的 `)`；未配对为 -1 */
  readonly match: Int32Array;
}

export function createLinkScanIndex(text: string): LinkScanIndex {
  const match = new Int32Array(text.length).fill(-1);
  const stack: number[] = [];
  let lastClose = -1;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === CODE_BACKSLASH && isAsciiPunctuationAt(text, index + 1)) {
      index += 1;
      continue;
    }
    if (code === CODE_LPAREN) {
      stack.push(index);
    } else if (code === CODE_RPAREN) {
      lastClose = index;
      const open = stack.pop();
      if (open !== undefined) match[open] = index;
    }
  }
  return { lastClose, match };
}

function scanLimit(text: string, pos: number, budget: ScanBudget | undefined): number {
  if (budget === undefined) return text.length;
  return Math.min(text.length, pos + Math.max(0, budget.remaining));
}

function chargeBudget(budget: ScanBudget | undefined, start: number, cursor: number): void {
  if (budget !== undefined) {
    budget.remaining = Math.max(0, budget.remaining - (cursor - start));
  }
}

function isAsciiPunctuationAt(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return (
    (code >= 33 && code <= 47) ||
    (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) ||
    (code >= 123 && code <= 126)
  );
}

interface Scanned {
  readonly value: string;
  readonly end: number;
}

/** 跳过空格、Tab 与换行 */
export function skipWhitespace(text: string, pos: number): number {
  let cursor = pos;
  while (cursor < text.length && isWhitespace(text.charCodeAt(cursor))) cursor += 1;
  return cursor;
}

/** `<...>` 形式的目标：不允许换行与未转义的 `<` */
function scanAngleDestination(text: string, pos: number, budget?: ScanBudget): Scanned | null {
  if (text.charCodeAt(pos) !== CODE_LT) return null;
  if (budget !== undefined && budget.remaining <= 0) return null;
  const limit = scanLimit(text, pos, budget);
  let cursor = pos + 1;
  let raw = '';
  try {
    while (cursor < limit) {
      const code = text.charCodeAt(cursor);
      if (code === CODE_BACKSLASH && isAsciiPunctuationAt(text, cursor + 1)) {
        raw += text.slice(cursor, cursor + 2);
        cursor += 2;
        continue;
      }
      if (code === CODE_GT) {
        cursor += 1;
        return { value: decodeText(raw), end: cursor };
      }
      if (code === CODE_LT || code === 10 || code === 13) return null;
      raw += text.charAt(cursor);
      cursor += 1;
    }
    return null;
  } finally {
    chargeBudget(budget, pos, cursor);
  }
}

/** 裸形式的目标：括号必须平衡，遇到空白结束 */
function scanBareDestination(
  text: string,
  pos: number,
  budget?: ScanBudget,
  index?: LinkScanIndex,
): Scanned | null {
  if (budget !== undefined && budget.remaining <= 0) return null;
  // 后面没有可用的反括号时，任何行内链接目标都不可能成立
  if (index !== undefined && index.lastClose < pos) return null;
  const limit = scanLimit(text, pos, budget);
  let cursor = pos;
  let depth = 0;
  let raw = '';
  try {
    while (cursor < limit) {
      const code = text.charCodeAt(cursor);
      if (code === CODE_BACKSLASH && isAsciiPunctuationAt(text, cursor + 1)) {
        raw += text.slice(cursor, cursor + 2);
        cursor += 2;
        continue;
      }
      if (isWhitespace(code)) break;
      if (code === CODE_LPAREN) {
        // 全文中都无法配对的 `(` 会让 depth 永远回不到 0
        if (index !== undefined && index.match[cursor] === -1) return null;
        depth += 1;
      } else if (code === CODE_RPAREN) {
        if (depth === 0) break;
        depth -= 1;
      } else if (code < 32 || code === 127) {
        return null;
      }
      raw += text.charAt(cursor);
      cursor += 1;
    }
    // 预算用尽但还没扫到正文末尾：按失败处理，避免继续退化成 O(n²)
    if (cursor >= limit && limit < text.length) return null;
    if (depth !== 0) return null;
    return { value: decodeText(raw), end: cursor };
  } finally {
    chargeBudget(budget, pos, cursor);
  }
}

export function scanLinkDestination(
  text: string,
  pos: number,
  budget?: ScanBudget,
  index?: LinkScanIndex,
): Scanned | null {
  return text.charCodeAt(pos) === CODE_LT
    ? scanAngleDestination(text, pos, budget)
    : scanBareDestination(text, pos, budget, index);
}

/** 标题：`"..."` / `'...'` / `(...)`，可以跨行 */
export function scanLinkTitle(text: string, pos: number, budget?: ScanBudget): Scanned | null {
  const open = text.charCodeAt(pos);
  if (open !== CODE_DQUOTE && open !== CODE_SQUOTE && open !== CODE_LPAREN) return null;
  if (budget !== undefined && budget.remaining <= 0) return null;
  const close = open === CODE_LPAREN ? CODE_RPAREN : open;
  const limit = scanLimit(text, pos, budget);

  let cursor = pos + 1;
  let raw = '';
  try {
    while (cursor < limit) {
      const code = text.charCodeAt(cursor);
      if (code === CODE_BACKSLASH && isAsciiPunctuationAt(text, cursor + 1)) {
        raw += text.slice(cursor, cursor + 2);
        cursor += 2;
        continue;
      }
      if (code === close) {
        cursor += 1;
        return { value: decodeText(raw), end: cursor };
      }
      if (code === open && open === CODE_LPAREN) return null;
      raw += text.charAt(cursor);
      cursor += 1;
    }
    return null;
  } finally {
    chargeBudget(budget, pos, cursor);
  }
}

/**
 * 引用标签 `[label]`。扫描时跳过反斜杠转义、代码 span 与原始 HTML 标签，
 * 否则 `[a`]`]` 这类输入会被误判。
 */
export function scanLinkLabel(text: string, pos: number): Scanned | null {
  if (text.charCodeAt(pos) !== CODE_OPEN_BRACKET) return null;

  let cursor = pos + 1;
  let length = 0;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_BACKSLASH && isAsciiPunctuationAt(text, cursor + 1)) {
      cursor += 2;
      length += 2;
    } else if (code === CODE_CLOSE_BRACKET) {
      return { value: text.slice(pos + 1, cursor), end: cursor + 1 };
    } else if (code === CODE_OPEN_BRACKET) {
      return null;
    } else if (code === 96 /* ` */) {
      const span = skipCodeSpan(text, cursor);
      if (span < 0) return null;
      length += span - cursor;
      cursor = span;
    } else if (code === CODE_LT) {
      const tag = scanHtmlTag(text, cursor);
      if (tag < 0) return null;
      length += tag - cursor;
      cursor = tag;
    } else {
      cursor += 1;
      length += 1;
    }
    if (length > MAX_LINK_LABEL_LENGTH) return null;
  }
  return null;
}

/** 跳过一段代码 span，返回其结束下标；未闭合返回 -1 */
function skipCodeSpan(text: string, pos: number): number {
  let runLength = 0;
  while (text.charCodeAt(pos + runLength) === 96) runLength += 1;
  let cursor = pos + runLength;
  while (cursor < text.length) {
    if (text.charCodeAt(cursor) !== 96) {
      cursor += 1;
      continue;
    }
    let closing = 0;
    while (text.charCodeAt(cursor + closing) === 96) closing += 1;
    if (closing === runLength) return cursor + closing;
    cursor += closing;
  }
  return -1;
}

interface Autolink {
  readonly destination: string;
  /** 渲染出来的文本（不含尖括号） */
  readonly label: string;
  readonly end: number;
}

/** `<scheme:...>` 与 `<local@domain>` */
export function scanAutolink(text: string, pos: number): Autolink | null {
  if (text.charCodeAt(pos) !== CODE_LT) return null;

  const uri = scanUriAutolink(text, pos);
  if (uri) return uri;
  return scanEmailAutolink(text, pos);
}

function scanUriAutolink(text: string, pos: number): Autolink | null {
  let cursor = pos + 1;
  if (!isAsciiAlpha(text.charCodeAt(cursor))) return null;
  cursor += 1;
  let schemeLength = 1;
  while (cursor < text.length && schemeLength <= 32) {
    const code = text.charCodeAt(cursor);
    if (!isAsciiAlphanumeric(code) && code !== 43 && code !== 46 && code !== 45) break;
    cursor += 1;
    schemeLength += 1;
  }
  if (schemeLength < 2 || schemeLength > 32) return null;
  if (text.charCodeAt(cursor) !== CODE_COLON) return null;
  cursor += 1;

  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_GT) {
      const label = text.slice(pos + 1, cursor);
      return { destination: label, label, end: cursor + 1 };
    }
    if (code === CODE_LT || code <= 32 || code === 127) return null;
    cursor += 1;
  }
  return null;
}

function scanEmailAutolink(text: string, pos: number): Autolink | null {
  let cursor = pos + 1;
  const localStart = cursor;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    const isLocalChar =
      isAsciiAlphanumeric(code) ||
      code === 46 ||
      code === 33 ||
      code === 35 ||
      code === 36 ||
      code === 37 ||
      code === 38 ||
      code === 39 ||
      code === 42 ||
      code === 43 ||
      code === 47 ||
      code === 61 ||
      code === 63 ||
      code === 94 ||
      code === 95 ||
      code === 96 ||
      code === 123 ||
      code === 124 ||
      code === 125 ||
      code === 126 ||
      code === 45;
    if (!isLocalChar) break;
    cursor += 1;
  }
  if (cursor === localStart || text.charCodeAt(cursor) !== CODE_AT) return null;
  cursor += 1;

  const domainStart = cursor;
  let labels = 0;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_GT) break;
    if (code === 46) {
      labels += 1;
      cursor += 1;
      continue;
    }
    if (!isAsciiAlphanumeric(code) && code !== 45) return null;
    cursor += 1;
  }
  if (text.charCodeAt(cursor) !== CODE_GT) return null;
  if (cursor === domainStart || labels === 0) return null;
  if (text.charAt(cursor - 1) === '.' || text.charAt(cursor - 1) === '-') return null;

  const label = text.slice(pos + 1, cursor);
  return { destination: `mailto:${label}`, label, end: cursor + 1 };
}

/**
 * 原始 HTML 片段结束符的「缺失」缓存：一旦某个结束符（`-->` / `]]>` / `?>` / `>`）
 * 从某位置起再也找不到，就把该起点记下来，后续更靠后的同类搜索直接判失败。
 * 否则 `<!--<!--…` 这类未闭合输入会让每个 `<` 都扫到文末，退化成 O(n²)。
 * 按文本内容重置；tokenizer 对同一段文本反复调用时命中缓存。
 */
interface TerminatorMisses {
  text: string | null;
  commentFrom: number;
  cdataFrom: number;
  piFrom: number;
  declarationFrom: number;
}

const terminatorMisses: TerminatorMisses = {
  text: null,
  commentFrom: Number.POSITIVE_INFINITY,
  cdataFrom: Number.POSITIVE_INFINITY,
  piFrom: Number.POSITIVE_INFINITY,
  declarationFrom: Number.POSITIVE_INFINITY,
};

function findTerminator(
  text: string,
  needle: string,
  from: number,
  key: 'commentFrom' | 'cdataFrom' | 'piFrom' | 'declarationFrom',
): number {
  if (terminatorMisses.text !== text) {
    terminatorMisses.text = text;
    terminatorMisses.commentFrom = Number.POSITIVE_INFINITY;
    terminatorMisses.cdataFrom = Number.POSITIVE_INFINITY;
    terminatorMisses.piFrom = Number.POSITIVE_INFINITY;
    terminatorMisses.declarationFrom = Number.POSITIVE_INFINITY;
  }
  if (from >= terminatorMisses[key]) return -1;
  const found = text.indexOf(needle, from);
  if (found < 0) terminatorMisses[key] = Math.min(terminatorMisses[key], from);
  return found;
}

/**
 * 原始 HTML 行内片段：开标签、闭标签、注释、处理指令、声明、CDATA。
 * 返回片段结束下标；不匹配返回 -1。
 */
export function scanHtmlTag(text: string, pos: number): number {
  if (text.charCodeAt(pos) !== CODE_LT) return -1;
  const next = text.charCodeAt(pos + 1);

  if (next === 33 /* ! */) {
    if (text.startsWith('!--', pos + 1)) return scanHtmlComment(text, pos);
    if (text.startsWith('![CDATA[', pos + 1)) {
      const end = findTerminator(text, ']]>', pos + 9, 'cdataFrom');
      return end < 0 ? -1 : end + 3;
    }
    if (isAsciiAlpha(text.charCodeAt(pos + 2))) {
      const end = findTerminator(text, '>', pos + 2, 'declarationFrom');
      return end < 0 ? -1 : end + 1;
    }
    return -1;
  }
  if (next === 63 /* ? */) {
    const end = findTerminator(text, '?>', pos + 2, 'piFrom');
    return end < 0 ? -1 : end + 2;
  }
  if (next === 47 /* / */) return scanClosingTag(text, pos);
  return scanOpeningTag(text, pos);
}

function scanHtmlComment(text: string, pos: number): number {
  // CommonMark 0.31.2：`<!-->` 与 `<!--->` 本身就是合法（空）注释
  if (text.startsWith('<!-->', pos)) return pos + 5;
  if (text.startsWith('<!--->', pos)) return pos + 6;
  const end = findTerminator(text, '-->', pos + 4, 'commentFrom');
  return end < 0 ? -1 : end + 3;
}

function scanClosingTag(text: string, pos: number): number {
  let cursor = pos + 2;
  if (!isAsciiAlpha(text.charCodeAt(cursor))) return -1;
  cursor += 1;
  while (
    cursor < text.length &&
    (isAsciiAlphanumeric(text.charCodeAt(cursor)) || text.charAt(cursor) === '-')
  ) {
    cursor += 1;
  }
  cursor = skipWhitespace(text, cursor);
  return text.charCodeAt(cursor) === CODE_GT ? cursor + 1 : -1;
}

function scanOpeningTag(text: string, pos: number): number {
  let cursor = pos + 1;
  if (!isAsciiAlpha(text.charCodeAt(cursor))) return -1;
  cursor += 1;
  while (
    cursor < text.length &&
    (isAsciiAlphanumeric(text.charCodeAt(cursor)) || text.charAt(cursor) === '-')
  ) {
    cursor += 1;
  }

  for (;;) {
    let next = cursor;
    while (next < text.length && isWhitespace(text.charCodeAt(next))) next += 1;
    if (next >= text.length) return -1;
    if (text.charCodeAt(next) === CODE_GT) return next + 1;
    if (text.charCodeAt(next) === 47 && text.charCodeAt(next + 1) === CODE_GT) return next + 2;
    // 属性必须由空白与标签名（或前一个属性）分隔
    if (next === cursor) return -1;

    const nameChar = text.charCodeAt(next);
    if (!isAsciiAlpha(nameChar) && text.charAt(next) !== '_' && text.charAt(next) !== ':')
      return -1;
    next += 1;
    while (
      next < text.length &&
      (isAsciiAlphanumeric(text.charCodeAt(next)) || '_.:-'.includes(text.charAt(next)))
    ) {
      next += 1;
    }

    let valueStart = next;
    while (valueStart < text.length && isWhitespace(text.charCodeAt(valueStart))) valueStart += 1;
    if (text.charCodeAt(valueStart) === 61 /* = */) {
      valueStart += 1;
      while (valueStart < text.length && isWhitespace(text.charCodeAt(valueStart))) valueStart += 1;
      const quote = text.charAt(valueStart);
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, valueStart + 1);
        if (close < 0) return -1;
        next = close + 1;
      } else {
        const start = valueStart;
        while (valueStart < text.length) {
          const char = text.charAt(valueStart);
          if (
            isWhitespace(text.charCodeAt(valueStart)) ||
            char === '"' ||
            char === "'" ||
            char === '=' ||
            char === '<' ||
            char === '>' ||
            char === '`'
          ) {
            break;
          }
          valueStart += 1;
        }
        if (valueStart === start) return -1;
        next = valueStart;
      }
    }
    cursor = next;
  }
}

export { CODE_CLOSE_BRACKET, CODE_LPAREN, CODE_OPEN_BRACKET, CODE_RPAREN };
