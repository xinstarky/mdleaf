import type { MarkdownLintIssue } from '@mdleaf/core';

/** 把内核的结构化问题转成 CLI 的中文提示文案。 */
export function lintMessage(issue: MarkdownLintIssue): string {
  switch (issue.rule) {
    case 'heading-no-space':
      return '标题 # 后应有一个空格';
    case 'empty-heading':
      return '标题缺少文字';
    case 'heading-level-skip':
      return `标题层级跳跃：从 H${issue.headingFrom ?? 0} 跳到 H${issue.headingTo ?? 0}`;
    case 'unclosed-fence':
      return '代码围栏未闭合';
    case 'empty-link':
      return '链接地址为空';
    case 'quote-no-space':
      return '引用符号 > 后应有一个空格';
    case 'multiple-blank-lines':
      return '存在连续的空行';
  }
}
