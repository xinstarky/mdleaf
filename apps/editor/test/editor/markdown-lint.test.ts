import { describe, expect, it } from 'vitest';
import { lintMarkdown } from '../../src/editor/markdown-lint.js';

describe('lintMarkdown', () => {
  it('干净文档返回空数组', () => {
    const doc = [
      '# 标题',
      '',
      '一段文字，包含 `[x]()` 行内代码与 [链接](https://example.com)。',
      '',
      '> 引用',
      '',
      '```ts',
      '#不是标题',
      '[空]()',
      '>引用',
      '',
      '```',
      '',
    ].join('\n');
    expect(lintMarkdown(doc)).toEqual([]);
  });

  describe('heading-no-space', () => {
    it('标记 # 后缺少空格的标题', () => {
      const issues = lintMarkdown('#标题');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        from: 0,
        to: 2,
        line: 1,
        column: 1,
        severity: 'warning',
        rule: 'heading-no-space',
        message: '标题 # 后应有一个空格',
      });
    });

    it('多级标题同样检查，合法写法不报', () => {
      expect(lintMarkdown('##标题')[0]).toMatchObject({ from: 0, to: 3, rule: 'heading-no-space' });
      expect(lintMarkdown('# 标题')).toEqual([]);
      expect(lintMarkdown('## 标题')).toEqual([]);
      // 七个 # 不是标题
      expect(lintMarkdown('####### 标题')).toEqual([]);
    });
  });

  describe('empty-heading', () => {
    it('标记没有文字的标题', () => {
      const issues = lintMarkdown('##   ');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        from: 0,
        to: 5,
        line: 1,
        column: 1,
        severity: 'warning',
        rule: 'empty-heading',
        message: '标题缺少文字',
      });
      expect(lintMarkdown('#')[0]).toMatchObject({ rule: 'empty-heading', from: 0, to: 1 });
    });

    it('有文字的标题不报', () => {
      expect(lintMarkdown('# A\n## B')).toEqual([]);
    });
  });

  describe('heading-level-skip', () => {
    it('上一标题不存在时不报', () => {
      expect(lintMarkdown('### 只有三级')).toEqual([]);
    });

    it('H1 跳到 H3 报一次，位置在第二行', () => {
      const issues = lintMarkdown('# A\n### C');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        from: 4,
        to: 9,
        line: 2,
        column: 1,
        severity: 'warning',
        rule: 'heading-level-skip',
        message: '标题层级跳跃：从 H1 跳到 H3',
      });
    });

    it('H1 → H2 → H4 只报 H2 → H4', () => {
      const issues = lintMarkdown('# A\n## B\n#### D');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        line: 3,
        rule: 'heading-level-skip',
        message: '标题层级跳跃：从 H2 跳到 H4',
      });
    });

    it('逐级下降与上升不超过一级都不报', () => {
      expect(lintMarkdown('# A\n## B\n### C\n## D\n# E')).toEqual([]);
    });
  });

  describe('quote-no-space', () => {
    it('标记 > 后缺少空格', () => {
      const issues = lintMarkdown('>引用');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        from: 0,
        to: 2,
        line: 1,
        column: 1,
        severity: 'warning',
        rule: 'quote-no-space',
        message: '引用符号 > 后应有一个空格',
      });
    });

    it('> 后有空格或为空行不报', () => {
      expect(lintMarkdown('> 引用\n>\n>')).toEqual([]);
    });
  });

  describe('empty-link', () => {
    it('标记普通链接与图片的空地址', () => {
      const doc = '见 [文档]() 和 ![图]( ) 与 [行](https://a.test)';
      const issues = lintMarkdown(doc);
      expect(issues).toHaveLength(2);
      expect(issues[0]).toMatchObject({
        from: 2,
        to: 8,
        line: 1,
        column: 3,
        severity: 'warning',
        rule: 'empty-link',
        message: '链接地址为空',
      });
      expect(issues[1]).toMatchObject({
        from: 11,
        to: 18,
        rule: 'empty-link',
      });
    });

    it('忽略行内代码里的空链接', () => {
      expect(lintMarkdown('`[x]()` 和 ``![y]()``')).toEqual([]);
      expect(lintMarkdown('`[x]()` 与 [z]()')).toHaveLength(1);
    });

    it('不同行分别报告', () => {
      const issues = lintMarkdown('[a]()\n[b]()');
      expect(issues.map((issue) => issue.line)).toEqual([1, 2]);
      expect(issues[1]).toMatchObject({ from: 6, line: 2, column: 1 });
    });
  });

  describe('unclosed-fence', () => {
    it('报告未闭合围栏所在行且围栏内不检查其他规则', () => {
      const issues = lintMarkdown('#标题\n```js\n#not heading\n\n\n\n[x]()');
      expect(issues).toHaveLength(2);
      expect(issues[0]).toMatchObject({ rule: 'heading-no-space', line: 1 });
      expect(issues[1]).toMatchObject({
        from: 4,
        to: 9,
        line: 2,
        column: 1,
        severity: 'warning',
        rule: 'unclosed-fence',
        message: '代码围栏未闭合',
      });
    });

    it('缩进围栏的位置包含缩进列', () => {
      const issues = lintMarkdown('  ~~~~\ncode');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        from: 2,
        to: 6,
        line: 1,
        column: 3,
        rule: 'unclosed-fence',
      });
    });

    it('闭合围栏不报，闭合符长度不足仍视为未闭合', () => {
      expect(lintMarkdown('```\ncode\n```')).toEqual([]);
      expect(lintMarkdown('~~~\ncode\n~~~')).toEqual([]);
      expect(lintMarkdown('````\ncode\n```')).toHaveLength(1);
      expect(lintMarkdown('```\ncode\n~~~')).toHaveLength(1);
    });

    it('围栏内的多空行不报', () => {
      expect(lintMarkdown('```\na\n\n\nb\n```')).toEqual([]);
    });
  });

  describe('multiple-blank-lines', () => {
    it('连续两个及以上空行只报一次', () => {
      const issues = lintMarkdown('a\n\n\n\nb');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        from: 3,
        to: 4,
        line: 3,
        column: 1,
        severity: 'info',
        rule: 'multiple-blank-lines',
        message: '存在连续的空行',
      });
    });

    it('单个空行不报，分开的空行段各报一次', () => {
      expect(lintMarkdown('a\n\nb')).toEqual([]);
      const issues = lintMarkdown('a\n\n\nb\n\n\nc');
      expect(issues.map((issue) => issue.line)).toEqual([3, 6]);
    });

    it('纯空白行也算空行', () => {
      const issues = lintMarkdown('a\n  \n\t\nb');
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ line: 3, rule: 'multiple-blank-lines' });
    });
  });

  describe('偏移、行列与排序', () => {
    it('CRLF 行尾偏移按两个代码单元计算', () => {
      const doc = 'a\r\n#标题\r\n\r\n\r\nb';
      const issues = lintMarkdown(doc);
      expect(issues).toHaveLength(2);
      expect(issues[0]).toMatchObject({
        rule: 'heading-no-space',
        from: 3,
        to: 5,
        line: 2,
        column: 1,
      });
      expect(issues[1]).toMatchObject({
        rule: 'multiple-blank-lines',
        from: 10,
        to: 11,
        line: 4,
        column: 1,
      });
    });

    it('同一行多个问题按位置升序', () => {
      const doc = '>引用 [x]()';
      const issues = lintMarkdown(doc);
      expect(issues.map((issue) => issue.rule)).toEqual(['quote-no-space', 'empty-link']);
      expect(issues[0]!.from).toBeLessThan(issues[1]!.from);
      expect(issues[1]!.column).toBe(5);
    });

    it('结果整体按 from 升序排列', () => {
      const doc = '#标题\n>引用\n[x]()\n\n\n尾';
      const issues = lintMarkdown(doc);
      for (let i = 1; i < issues.length; i += 1) {
        expect(issues[i]!.from).toBeGreaterThanOrEqual(issues[i - 1]!.from);
      }
      expect(issues.map((issue) => issue.rule)).toEqual([
        'heading-no-space',
        'quote-no-space',
        'empty-link',
        'multiple-blank-lines',
      ]);
    });

    it('每条问题的 to 至少比 from 大 1 且不超过文档长度', () => {
      const docs = ['#标题', '#', '>引用', '[x]()', '```', 'a\n\n\nb', 'a\r\n\r\n\r\n'];
      for (const doc of docs) {
        for (const issue of lintMarkdown(doc)) {
          expect(issue.to).toBeGreaterThan(issue.from);
          expect(issue.to).toBeLessThanOrEqual(doc.length);
        }
      }
    });

    it('空文档返回空数组', () => {
      expect(lintMarkdown('')).toEqual([]);
    });
  });
});
