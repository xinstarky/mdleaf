import { describe, expect, it } from 'vitest';
import { formatMarkdown, lintMarkdown } from '../src/index.js';

describe('formatMarkdown', () => {
  it('补全标题与引用后的空格并折叠连续空行', () => {
    const input = '#标题\n\n\n>引用\n\n\n\n正文\n';
    expect(formatMarkdown(input)).toBe('# 标题\n\n> 引用\n\n正文\n');
  });

  it('多级标题与嵌套引用可重复修复且幂等', () => {
    const input = '###标题\n>>引用\n';
    const once = formatMarkdown(input);
    expect(once).toBe('### 标题\n> >引用\n');
    expect(formatMarkdown(once)).toBe(once);
  });

  it('不改动代码围栏内的内容与空行', () => {
    const input = '```md\n#不是标题\n>不是引用\n\n\n\n正文\n```\n\n\n##标题\n';
    expect(formatMarkdown(input)).toBe('```md\n#不是标题\n>不是引用\n\n\n\n正文\n```\n\n## 标题\n');
  });

  it('保留行尾两个空格（硬换行）、表格与列表缩进', () => {
    const input = '第一行  \n第二行\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- 项目\n  - 子项  \n';
    expect(formatMarkdown(input)).toBe(input);
  });

  it('去掉首尾空行并保留单个结尾换行', () => {
    expect(formatMarkdown('\n\n# 标题\n\n\n')).toBe('# 标题\n');
    expect(formatMarkdown('# 标题')).toBe('# 标题\n');
  });

  it('沿用 CRLF 换行风格', () => {
    expect(formatMarkdown('#标题\r\n\r\n\r\n正文\r\n')).toBe('# 标题\r\n\r\n正文\r\n');
  });

  it('纯空白或空文档输出空串', () => {
    expect(formatMarkdown('')).toBe('');
    expect(formatMarkdown('\n\n  \n')).toBe('');
  });

  it('七级 # 与空标题不误改', () => {
    expect(formatMarkdown('####### 标题\n##   \n')).toBe('####### 标题\n##   \n');
  });

  it('格式化后不再剩下可自动修复的 lint 问题', () => {
    const input = '#标题\n\n\n>引用\n\n\n\n```\ncode\n```\n\n\n[x]()\n';
    const output = formatMarkdown(input);
    const rules = lintMarkdown(output).map((issue) => issue.rule);
    expect(rules).not.toContain('heading-no-space');
    expect(rules).not.toContain('quote-no-space');
    expect(rules).not.toContain('multiple-blank-lines');
  });
});

describe('lintMarkdown 结构化结果', () => {
  it('标题层级跳跃携带前后层级', () => {
    expect(lintMarkdown('# A\n### C')[0]).toMatchObject({
      rule: 'heading-level-skip',
      headingFrom: 1,
      headingTo: 3,
      severity: 'warning',
    });
  });

  it('普通问题不带本地化文案，仅包含规则与位置', () => {
    const [issue] = lintMarkdown('#标题');
    expect(issue).toEqual({
      from: 0,
      to: 2,
      line: 1,
      column: 1,
      severity: 'warning',
      rule: 'heading-no-space',
    });
  });
});
