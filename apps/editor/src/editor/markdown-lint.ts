import { t } from '../shared/i18n.js';

export interface MarkdownIssue {
  /** 文档内起始偏移（UTF-16 代码单元，与 CodeMirror 位置一致） */
  from: number;
  /** 结束偏移（至少 from+1，便于画波浪线） */
  to: number;
  /** 1 起始行号 */
  line: number;
  /** 1 起始列号 */
  column: number;
  severity: 'warning' | 'info';
  rule:
    | 'heading-no-space'
    | 'empty-heading'
    | 'heading-level-skip'
    | 'unclosed-fence'
    | 'empty-link'
    | 'quote-no-space'
    | 'multiple-blank-lines';
  /** 已经过 t() 翻译的提示文案 */
  message: string;
}

interface LineInfo {
  text: string;
  from: number;
  to: number;
  number: number;
}

interface OpenFence {
  char: '`' | '~';
  length: number;
  line: LineInfo;
  indent: number;
}

const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/u;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u;
const HEADING_LIKE_RE = /^(#{1,6})(?!#)/u;
const HEADING_NO_SPACE_RE = /^#{1,6}[^#\s]/u;
const EMPTY_HEADING_RE = /^#{1,6}\s*$/u;
const QUOTE_NO_SPACE_RE = /^>\S/u;
const EMPTY_LINK_RE = /!?\[[^\]]*\]\(\s*\)/gu;

/** 按行切分，保留不含行尾的文本与 UTF-16 偏移；末尾换行不产生多余空行。 */
function splitLines(text: string): LineInfo[] {
  const lines: LineInfo[] = [];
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

/** 把行内代码 `` `...` `` 替换成等长空格，保持匹配偏移不变。 */
function maskInlineCode(line: string): string {
  const chars = line.split('');
  let index = 0;
  while (index < line.length) {
    if (line[index] !== '`') {
      index += 1;
      continue;
    }
    let run = 1;
    while (line[index + run] === '`') run += 1;
    let cursor = index + run;
    let closeStart = -1;
    while (cursor < line.length) {
      if (line[cursor] === '`') {
        let closeRun = 1;
        while (line[cursor + closeRun] === '`') closeRun += 1;
        if (closeRun === run) {
          closeStart = cursor;
          break;
        }
        cursor += closeRun;
      } else {
        cursor += 1;
      }
    }
    if (closeStart === -1) {
      index += run;
      continue;
    }
    for (let i = index; i < closeStart + run; i += 1) chars[i] = ' ';
    index = closeStart + run;
  }
  return chars.join('');
}

function emptyLinkIssues(line: LineInfo, masked: string): MarkdownIssue[] {
  const issues: MarkdownIssue[] = [];
  EMPTY_LINK_RE.lastIndex = 0;
  let match = EMPTY_LINK_RE.exec(masked);
  while (match !== null) {
    const from = line.from + match.index;
    issues.push({
      from,
      to: from + match[0].length,
      line: line.number,
      column: match.index + 1,
      severity: 'warning',
      rule: 'empty-link',
      message: t('链接地址为空'),
    });
    match = EMPTY_LINK_RE.exec(masked);
  }
  return issues;
}

/** 逐行检查 Markdown 文本中的常见格式问题，结果按位置升序。 */
export function lintMarkdown(text: string): MarkdownIssue[] {
  const issues: MarkdownIssue[] = [];
  const lines = splitLines(text);
  let fence: OpenFence | null = null;
  let previousHeading: number | null = null;
  let blankRun = 0;

  for (const line of lines) {
    if (fence !== null) {
      const closeMatch = FENCE_CLOSE_RE.exec(line.text);
      if (
        closeMatch !== null &&
        closeMatch[1]?.[0] === fence.char &&
        closeMatch[1].length >= fence.length
      ) {
        fence = null;
      }
      blankRun = 0;
      continue;
    }

    if (line.text.trim() === '') {
      blankRun += 1;
      if (blankRun === 2) {
        issues.push({
          from: line.from,
          to: Math.min(text.length, Math.max(line.from + 1, line.to)),
          line: line.number,
          column: 1,
          severity: 'info',
          rule: 'multiple-blank-lines',
          message: t('存在连续的空行'),
        });
      }
      continue;
    }
    blankRun = 0;

    const fenceMatch = FENCE_OPEN_RE.exec(line.text);
    if (fenceMatch !== null) {
      const marker = fenceMatch[2] ?? '';
      const rest = fenceMatch[3] ?? '';
      const isBacktick = marker[0] === '`';
      if (!(isBacktick && rest.includes('`'))) {
        fence = {
          char: isBacktick ? '`' : '~',
          length: marker.length,
          line,
          indent: fenceMatch[1]?.length ?? 0,
        };
        continue;
      }
    }

    const masked = maskInlineCode(line.text);

    if (HEADING_NO_SPACE_RE.test(masked)) {
      const match = HEADING_NO_SPACE_RE.exec(masked);
      const length = match?.[0].length ?? 1;
      issues.push({
        from: line.from,
        to: line.from + length,
        line: line.number,
        column: 1,
        severity: 'warning',
        rule: 'heading-no-space',
        message: t('标题 # 后应有一个空格'),
      });
    } else if (EMPTY_HEADING_RE.test(masked)) {
      issues.push({
        from: line.from,
        to: line.from + Math.max(1, line.text.length),
        line: line.number,
        column: 1,
        severity: 'warning',
        rule: 'empty-heading',
        message: t('标题缺少文字'),
      });
    }

    const headingMatch = HEADING_LIKE_RE.exec(masked);
    if (headingMatch !== null) {
      const level = (headingMatch[1] ?? '#').length;
      if (previousHeading !== null && level > previousHeading + 1) {
        issues.push({
          from: line.from,
          to: line.from + Math.max(1, line.text.length),
          line: line.number,
          column: 1,
          severity: 'warning',
          rule: 'heading-level-skip',
          message: t('标题层级跳跃：从 H{prev} 跳到 H{level}', {
            prev: previousHeading,
            level,
          }),
        });
      }
      previousHeading = level;
    }

    if (QUOTE_NO_SPACE_RE.test(masked)) {
      const match = QUOTE_NO_SPACE_RE.exec(masked);
      issues.push({
        from: line.from,
        to: line.from + (match?.[0].length ?? 1),
        line: line.number,
        column: 1,
        severity: 'warning',
        rule: 'quote-no-space',
        message: t('引用符号 > 后应有一个空格'),
      });
    }

    issues.push(...emptyLinkIssues(line, masked));
  }

  if (fence !== null) {
    const from = fence.line.from + fence.indent;
    issues.push({
      from,
      to: Math.max(from + 1, fence.line.to),
      line: fence.line.number,
      column: fence.indent + 1,
      severity: 'warning',
      rule: 'unclosed-fence',
      message: t('代码围栏未闭合'),
    });
  }

  issues.sort((a, b) => a.from - b.from || a.to - b.to);
  return issues;
}
