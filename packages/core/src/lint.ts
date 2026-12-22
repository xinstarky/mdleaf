import {
  closesFence,
  type OpenFence,
  openFenceForLine,
  type SourceLine,
  splitSourceLines,
} from './markdown/lines.js';

export type MarkdownLintRule =
  | 'heading-no-space'
  | 'empty-heading'
  | 'heading-level-skip'
  | 'unclosed-fence'
  | 'empty-link'
  | 'quote-no-space'
  | 'multiple-blank-lines';

export type MarkdownLintSeverity = 'warning' | 'info';

export interface MarkdownLintIssue {
  /** 文档内起始偏移（UTF-16 代码单元） */
  from: number;
  /** 结束偏移（至少 from+1，便于画波浪线） */
  to: number;
  /** 1 起始行号 */
  line: number;
  /** 1 起始列号 */
  column: number;
  severity: MarkdownLintSeverity;
  rule: MarkdownLintRule;
  /** 仅 heading-level-skip 存在：跳跃前上一标题的层级 */
  headingFrom?: number;
  /** 仅 heading-level-skip 存在：当前标题的层级 */
  headingTo?: number;
}

const HEADING_LIKE_RE = /^(#{1,6})(?!#)/u;
const HEADING_NO_SPACE_RE = /^#{1,6}[^#\s]/u;
const EMPTY_HEADING_RE = /^#{1,6}\s*$/u;
const QUOTE_NO_SPACE_RE = /^>\S/u;
const EMPTY_LINK_RE = /!?\[[^\]]*\]\(\s*\)/gu;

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

function emptyLinkIssues(line: SourceLine, masked: string): MarkdownLintIssue[] {
  const issues: MarkdownLintIssue[] = [];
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
    });
    match = EMPTY_LINK_RE.exec(masked);
  }
  return issues;
}

/**
 * 逐行检查 Markdown 文本中的常见格式问题，结果按位置升序。
 * 纯函数、无本地化文案；调用方（编辑器 / CLI）根据 rule 与层级字段生成本地化提示。
 */
export function lintMarkdown(text: string): MarkdownLintIssue[] {
  const issues: MarkdownLintIssue[] = [];
  const lines = splitSourceLines(text);
  let fence: OpenFence | null = null;
  let previousHeading: number | null = null;
  let blankRun = 0;

  for (const line of lines) {
    if (fence !== null) {
      if (closesFence(fence, line.text)) fence = null;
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
        });
      }
      continue;
    }
    blankRun = 0;

    const opened = openFenceForLine(line);
    if (opened !== null) {
      fence = opened;
      continue;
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
      });
    } else if (EMPTY_HEADING_RE.test(masked)) {
      issues.push({
        from: line.from,
        to: line.from + Math.max(1, line.text.length),
        line: line.number,
        column: 1,
        severity: 'warning',
        rule: 'empty-heading',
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
          headingFrom: previousHeading,
          headingTo: level,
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
    });
  }

  issues.sort((a, b) => a.from - b.from || a.to - b.to);
  return issues;
}
