import { decodeText } from '../inline/decode-text.js';
import type { RawLine } from '../plugin/types.js';
import { isSpaceOrTab } from '../source/chars.js';
import type { ParseEnv, RefDefinition } from '../types/env.js';

interface RefDefinitionMatch {
  readonly definition: RefDefinition;
  readonly startOffset: number;
  readonly endOffset: number;
}

interface RefDefinitionResult {
  readonly matches: readonly RefDefinitionMatch[];
  /** 去掉定义之后，段落剩余的原始行 */
  readonly remaining: readonly RawLine[];
}

const CODE_BACKSLASH = 92;
const CODE_OPEN_BRACKET = 91;
const CODE_CLOSE_BRACKET = 93;
const CODE_COLON = 58;
const CODE_LT = 60;
const CODE_GT = 62;
const CODE_LPAREN = 40;
const CODE_RPAREN = 41;
const CODE_DQUOTE = 34;
const CODE_SQUOTE = 39;
const CODE_NEWLINE = 10;
const MAX_LABEL_LENGTH = 999;

/**
 * 从段落开头连续提取链接引用定义。
 * 定义必须位于段落起始处；一旦某处不满足，剩下的内容整体属于段落。
 * 标签、目的地与标题都可以跨行（CommonMark 允许定义内出现换行）。
 *
 * 复杂度（审计 M1）：判定一条定义需要看到「从它到段尾」的文本。早先每识别出一条
 * 就重新拼一次到段尾，N 条连续定义就是 O(N²)——实测 2 万条要 15 秒。
 * 现在整段只拼一次，扫描全程走拼接结果的**绝对偏移**，线性推进；
 * 行号与源码 offset 的换算仍由 `locate` 负责，判定语义一字未动。
 */
export function extractRefDefinitions(
  src: string,
  lines: readonly RawLine[],
  env: ParseEnv | null,
): RefDefinitionResult {
  const matches: RefDefinitionMatch[] = [];
  if (lines.length === 0) return { matches, remaining: lines };
  // 绝大多数段落不以 `[` 开头：先只探首行，避免为每个段落拼接全文
  if (!mayStartDefinition(src, lines[0]!)) return { matches, remaining: lines };

  const joined = joinLines(src, lines, 0, lines[0]!.start);
  const text = joined.text;

  let offset = 0;
  for (;;) {
    const parsed = parseDefinition(joined, offset);
    if (parsed === null) break;
    matches.push(parsed.match);
    if (env) register(env, parsed.match.definition);
    offset = parsed.next;
    if (offset >= text.length) break;
  }

  const remaining: RawLine[] = [];
  if (offset < text.length) {
    const at = locate(joined, offset);
    const lineEnd = joined.rawEnds[at.line] ?? 0;
    if (at.rawPos < lineEnd) remaining.push({ start: at.rawPos, end: lineEnd });
    for (let j = at.line + 1; j < lines.length; j++) {
      const line = lines[j]!;
      remaining.push({ start: line.start, end: line.end });
    }
  }
  return { matches, remaining };
}

/** 首行是否可能是定义起始（≤3 列缩进 + `[`）；这是跳过绝大多数段落拼接的探针 */
function mayStartDefinition(src: string, line: RawLine): boolean {
  let probe = line.start;
  let columns = 0;
  while (probe < line.end) {
    const code = src.charCodeAt(probe);
    if (code === 32) {
      columns += 1;
      probe += 1;
    } else if (code === 9) {
      columns += 4 - (columns % 4);
      probe += 1;
    } else {
      break;
    }
  }
  return columns <= 3 && probe < line.end && src.charCodeAt(probe) === CODE_OPEN_BRACKET;
}

interface Parsed {
  match: RefDefinitionMatch;
  /** 下一条内容在拼接文本里的绝对偏移；等于 text.length 表示段落已吃完 */
  next: number;
}

/** 把从 startPos 开始的连续段落行拼成一段文本；换行统一为一个 `\n` */
interface Joined {
  readonly text: string;
  /** 每行内容在 text 中的起点 */
  readonly starts: number[];
  /** 每行内容在原始源码中的起点/终点 */
  readonly rawStarts: number[];
  readonly rawEnds: number[];
}

function joinLines(
  src: string,
  lines: readonly RawLine[],
  startLine: number,
  startPos: number,
): Joined {
  const starts: number[] = [];
  const rawStarts: number[] = [];
  const rawEnds: number[] = [];
  const parts: string[] = [];
  let length = 0;
  for (let index = startLine; index < lines.length; index += 1) {
    const line = lines[index]!;
    const from = index === startLine ? startPos : line.start;
    const content = src.slice(from, line.end);
    starts.push(length);
    rawStarts.push(from);
    rawEnds.push(line.end);
    parts.push(content);
    length += content.length;
    if (index + 1 < lines.length) {
      parts.push('\n');
      length += 1;
    }
  }
  return { text: parts.join(''), starts, rawStarts, rawEnds };
}

function locate(joined: Joined, offset: number): { line: number; rawPos: number; lineEnd: number } {
  // starts 严格递增：二分找最大满足 starts[line] <= offset 的行，避免每条定义线性回扫成 O(n²)
  const starts = joined.starts;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  const line = low;
  const base = starts[line]!;
  const rawStart = joined.rawStarts[line]!;
  const rawEnd = joined.rawEnds[line]!;
  return {
    line,
    rawPos: Math.min(rawEnd, rawStart + Math.max(0, offset - base)),
    lineEnd: rawEnd,
  };
}

/**
 * 在整段拼接文本 `joined` 的绝对偏移 `start` 处尝试读一条定义。
 * 判定分支与重构前逐条对应，只是不再自己拼接（M1 的 O(n²) 就出在这里）。
 */
function parseDefinition(joined: Joined, start: number): Parsed | null {
  const text = joined.text;

  const indent = measureIndent(text, start);
  if (indent.columns > 3) return null;
  let cursor = indent.next;

  if (cursor >= text.length || text.charCodeAt(cursor) !== CODE_OPEN_BRACKET) return null;

  // ---- label ----
  // 标签按原文收集（保留反斜杠）：匹配时不做反转义，与引用处保持一致
  cursor += 1;
  let label = '';
  let labelLength = 0;
  for (;;) {
    if (cursor >= text.length) return null;
    const code = text.charCodeAt(cursor);
    if (code === CODE_BACKSLASH) {
      if (cursor + 1 >= text.length) return null;
      label += text.slice(cursor, cursor + 2);
      labelLength += 2;
      cursor += 2;
    } else if (code === CODE_CLOSE_BRACKET) {
      break;
    } else if (code === CODE_OPEN_BRACKET) {
      return null;
    } else {
      label += text.charAt(cursor);
      labelLength += 1;
      cursor += 1;
    }
    if (labelLength > MAX_LABEL_LENGTH) return null;
  }
  cursor += 1;

  const normalized = normalizeLabel(label);
  if (normalized === '') return null;

  if (cursor >= text.length || text.charCodeAt(cursor) !== CODE_COLON) return null;
  cursor += 1;

  // ---- destination（允许一个换行）----
  cursor = skipSpaces(text, cursor);
  if (cursor < text.length && text.charCodeAt(cursor) === CODE_NEWLINE) {
    cursor = skipSpaces(text, cursor + 1);
  }
  if (cursor >= text.length) return null;

  const destination = parseDestination(text, cursor);
  if (!destination) return null;

  // ---- title（同一行，或紧随其后的行，标题本身可跨行）----
  let title = '';
  let endPos = destination.next;

  const afterDestination = skipSpaces(text, destination.next);
  if (afterDestination < text.length && text.charCodeAt(afterDestination) !== CODE_NEWLINE) {
    // 标题必须与目的地由空白分隔
    if (afterDestination === destination.next) return null;
    const parsedTitle = parseTitle(text, afterDestination);
    if (!parsedTitle) return null;
    const rest = skipSpaces(text, parsedTitle.next);
    if (rest < text.length && text.charCodeAt(rest) !== CODE_NEWLINE) return null;
    title = parsedTitle.title;
    endPos = parsedTitle.next;
  } else {
    // 目的地之后只有空白/换行时，尝试把下一行（可能跨多行）解析为标题
    let titleStart = afterDestination;
    if (titleStart < text.length && text.charCodeAt(titleStart) === CODE_NEWLINE) titleStart += 1;
    titleStart = skipSpaces(text, titleStart);
    if (titleStart < text.length && isTitleStart(text.charCodeAt(titleStart))) {
      const parsedTitle = parseTitle(text, titleStart);
      if (parsedTitle) {
        const rest = skipSpaces(text, parsedTitle.next);
        // 标题解析失败或后面还有内容：标题不属于这个定义，但定义本身仍然成立
        if (rest >= text.length || text.charCodeAt(rest) === CODE_NEWLINE) {
          title = parsedTitle.title;
          endPos = parsedTitle.next;
        }
      }
    }
  }

  const endLine = locate(joined, Math.max(0, endPos - 1));
  const startAt = locate(joined, start);
  const nextLine = endLine.line + 1;

  return {
    match: {
      definition: { label: normalized, destination: destination.value, title },
      startOffset: startAt.rawPos,
      endOffset: endLine.lineEnd,
    },
    // 绝对偏移推进：下一条从定义结束行的下一行行首开始；没有下一行就是段尾
    next: nextLine < joined.starts.length ? joined.starts[nextLine]! : text.length,
  };
}

function parseDestination(text: string, pos: number): { value: string; next: number } | null {
  let cursor = pos;
  if (text.charCodeAt(cursor) === CODE_LT) {
    cursor += 1;
    let raw = '';
    for (;;) {
      if (cursor >= text.length) return null;
      const code = text.charCodeAt(cursor);
      if (code === CODE_BACKSLASH) {
        if (cursor + 1 >= text.length) return null;
        raw += text.slice(cursor, cursor + 2);
        cursor += 2;
      } else if (code === CODE_GT) {
        return { value: decodeText(raw), next: cursor + 1 };
      } else if (code === CODE_LT || code < 32 || code === 127) {
        return null;
      } else {
        raw += text.charAt(cursor);
        cursor += 1;
      }
    }
  }

  const start = cursor;
  let depth = 0;
  let raw = '';
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_BACKSLASH) {
      if (cursor + 1 >= text.length) return null;
      raw += text.slice(cursor, cursor + 2);
      cursor += 2;
      continue;
    }
    if (isSpaceOrTab(code) || code === CODE_NEWLINE) break;
    if (code === CODE_LPAREN) {
      depth += 1;
    } else if (code === CODE_RPAREN) {
      if (depth === 0) return null;
      depth -= 1;
    } else if (code < 32 || code === 127) {
      return null;
    }
    raw += text.charAt(cursor);
    cursor += 1;
  }
  if (cursor === start || depth !== 0) return null;
  return { value: decodeText(raw), next: cursor };
}

function parseTitle(text: string, pos: number): { title: string; next: number } | null {
  const open = text.charCodeAt(pos);
  const close = open === CODE_LPAREN ? CODE_RPAREN : open;
  let cursor = pos + 1;
  let raw = '';
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_BACKSLASH) {
      if (cursor + 1 >= text.length) return null;
      raw += text.slice(cursor, cursor + 2);
      cursor += 2;
    } else if (code === close) {
      return { title: decodeText(raw), next: cursor + 1 };
    } else if (code === open && open === CODE_LPAREN) {
      return null;
    } else {
      raw += text.charAt(cursor);
      cursor += 1;
    }
  }
  return null;
}

function isTitleStart(code: number): boolean {
  return code === CODE_DQUOTE || code === CODE_SQUOTE || code === CODE_LPAREN;
}

function skipSpaces(text: string, pos: number): number {
  let cursor = pos;
  while (cursor < text.length && isSpaceOrTab(text.charCodeAt(cursor))) cursor += 1;
  return cursor;
}

function measureIndent(text: string, pos: number): { columns: number; next: number } {
  let cursor = pos;
  let columns = 0;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === 32) {
      columns += 1;
      cursor += 1;
    } else if (code === 9) {
      columns += 4 - (columns % 4);
      cursor += 1;
    } else {
      break;
    }
  }
  return { columns, next: cursor };
}

/** 完整大小写折叠里与 toLowerCase 结果不同的常见字符 */
const FULL_FOLD: Record<string, string> = {
  ß: 'ss',
  ẞ: 'ss',
  ﬁ: 'fi',
  ﬂ: 'fl',
  ﬀ: 'ff',
  ﬃ: 'ffi',
  ﬄ: 'ffl',
  ﬅ: 'st',
  ﬆ: 'st',
};

/** 引用标签归一化：折叠空白 + 大小写折叠。标签按原文匹配，不做反转义。 */
export function normalizeLabel(label: string): string {
  return label
    .replace(/[ \t\n\r\f\v]+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[ßẞﬁﬂﬀﬃﬄﬅﬆ]/g, (char) => FULL_FOLD[char] ?? char);
}

function register(env: ParseEnv, definition: RefDefinition): void {
  if (!env.refs.has(definition.label)) env.refs.set(definition.label, definition);
}
