/** 按行切分后的源文本行，偏移与行列均以 UTF-16 代码单元计。 */
export interface SourceLine {
  /** 不含行尾换行的行文本 */
  text: string;
  /** 行首在源文本中的偏移 */
  from: number;
  /** 行尾（换行符之前）在源文本中的偏移 */
  to: number;
  /** 1 起始行号 */
  number: number;
}

/** 代码围栏开行：最多 3 个空格缩进，至少 3 个 ` 或 ~，后可跟信息串 */
const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/u;
/** 代码围栏闭行：最多 3 个空格缩进，只含围栏符与尾随空白 */
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u;

/** 尚未闭合的代码围栏状态 */
export interface OpenFence {
  char: '`' | '~';
  length: number;
  line: SourceLine;
  indent: number;
}

/** 按行切分，保留不含行尾的文本与 UTF-16 偏移；末尾换行不产生多余空行。 */
export function splitSourceLines(text: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let index = 0;
  let number = 1;
  while (index < text.length) {
    let end = index;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end += 1;
    const contentEnd = end;
    let next = end;
    if (next < text.length) {
      if (text[next] === '\r' && text[next + 1] === '\n') next += 2;
      else next += 1;
    }
    lines.push({ text: text.slice(index, contentEnd), from: index, to: contentEnd, number });
    number += 1;
    index = next;
  }
  return lines;
}

/**
 * 判断一行是否开启代码围栏；若开启则返回围栏状态（尚未闭合）。
 * 反引号围栏的信息串中不能出现反引号（CommonMark 规则，也与 lint 保持一致）。
 */
export function openFenceForLine(line: SourceLine): OpenFence | null {
  const match = FENCE_OPEN_RE.exec(line.text);
  if (match === null) return null;
  const marker = match[2] ?? '';
  const rest = match[3] ?? '';
  const isBacktick = marker[0] === '`';
  if (isBacktick && rest.includes('`')) return null;
  return {
    char: isBacktick ? '`' : '~',
    length: marker.length,
    line,
    indent: match[1]?.length ?? 0,
  };
}

/** 关闭围栏要求同一种围栏符且长度不短于开围栏。 */
export function closesFence(fence: OpenFence, line: string): boolean {
  const match = FENCE_CLOSE_RE.exec(line);
  if (match === null) return false;
  const marker = match[1] ?? '';
  return marker[0] === fence.char && marker.length >= fence.length;
}
