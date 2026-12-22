import {
  closesFence,
  type OpenFence,
  openFenceForLine,
  splitSourceLines,
} from './markdown/lines.js';

const HEADING_NO_SPACE_FIX_RE = /^(#{1,6})(?!#)(\S)/u;
const QUOTE_NO_SPACE_FIX_RE = /^>(\S)/u;

/**
 * 修复可安全自动处理的 Markdown 格式问题，保持其余内容（含围栏内文本、
 * 行尾硬换行空格、表格与列表缩进）不变：
 * - `#标题` / `##标题` → `# 标题` / `## 标题`
 * - `>引用` → `> 引用`
 * - 连续空行折叠为一个空行（代码围栏内不处理）
 * - 去掉文档首尾空行，保留一个结尾换行；沿用原有的换行风格（CRLF / LF）
 *
 * 结果幂等：对返回值再次格式化不会产生变化。
 */
export function formatMarkdown(text: string): string {
  if (text === '') return '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = splitSourceLines(text);
  const out: string[] = [];
  let fence: OpenFence | null = null;
  let pendingBlank = false;

  for (const line of lines) {
    if (fence !== null) {
      out.push(line.text);
      if (closesFence(fence, line.text)) fence = null;
      continue;
    }

    if (line.text.trim() === '') {
      pendingBlank = true;
      continue;
    }

    if (pendingBlank && out.length > 0) out.push('');
    pendingBlank = false;

    const opened = openFenceForLine(line);
    if (opened !== null) {
      fence = opened;
      out.push(line.text);
      continue;
    }

    const formatted = line.text
      .replace(HEADING_NO_SPACE_FIX_RE, '$1 $2')
      .replace(QUOTE_NO_SPACE_FIX_RE, '> $1');
    out.push(formatted);
  }

  if (out.length === 0) return '';
  return `${out.join(eol)}${eol}`;
}
