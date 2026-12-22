import type { MarkdownLintIssue, MarkdownLintRule } from '@mdleaf/core';
import { lintMarkdown as lintCore } from '@mdleaf/core';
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
  rule: MarkdownLintRule;
  /** 已经过 t() 翻译的提示文案 */
  message: string;
}

function messageFor(issue: MarkdownLintIssue): string {
  switch (issue.rule) {
    case 'heading-no-space':
      return t('标题 # 后应有一个空格');
    case 'empty-heading':
      return t('标题缺少文字');
    case 'heading-level-skip':
      return t('标题层级跳跃：从 H{prev} 跳到 H{level}', {
        prev: issue.headingFrom ?? 0,
        level: issue.headingTo ?? 0,
      });
    case 'unclosed-fence':
      return t('代码围栏未闭合');
    case 'empty-link':
      return t('链接地址为空');
    case 'quote-no-space':
      return t('引用符号 > 后应有一个空格');
    case 'multiple-blank-lines':
      return t('存在连续的空行');
  }
}

/** 逐行检查 Markdown 文本中的常见格式问题，结果按位置升序。 */
export function lintMarkdown(text: string): MarkdownIssue[] {
  return lintCore(text).map((issue) => ({ ...issue, message: messageFor(issue) }));
}
