import { createProcessor } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

const processor = createProcessor();
const html = (markdown: string): string => processor.toHtml(markdown);

describe('行内：强调', () => {
  it('单星号是 em，双星号是 strong', () => {
    expect(html('*foo*\n')).toBe('<p><em>foo</em></p>\n');
    expect(html('**foo**\n')).toBe('<p><strong>foo</strong></p>\n');
  });

  it('三星号是 em 套 strong', () => {
    expect(html('***foo***\n')).toBe('<p><em><strong>foo</strong></em></p>\n');
  });

  it('强调可以包含空格与其他行内结构', () => {
    expect(html('*foo bar*\n')).toBe('<p><em>foo bar</em></p>\n');
    expect(html('*`code`*\n')).toBe('<p><em><code>code</code></em></p>\n');
    expect(html('*foo **bar** baz*\n')).toBe('<p><em>foo <strong>bar</strong> baz</em></p>\n');
  });

  it('星号允许在词内', () => {
    expect(html('foo*bar*baz\n')).toBe('<p>foo<em>bar</em>baz</p>\n');
    expect(html('**foo**bar\n')).toBe('<p><strong>foo</strong>bar</p>\n');
  });

  it('未匹配的分隔符按字面输出', () => {
    expect(html('*foo\n')).toBe('<p>*foo</p>\n');
    expect(html('foo*\n')).toBe('<p>foo*</p>\n');
    expect(html('**foo*\n')).toBe('<p>*<em>foo</em></p>\n');
    expect(html('*foo**\n')).toBe('<p><em>foo</em>*</p>\n');
  });

  it('两侧都是空格时不成对', () => {
    expect(html('a * b * c\n')).toBe('<p>a * b * c</p>\n');
    expect(html('* a * b\n')).toBe('<ul>\n<li>a * b</li>\n</ul>\n');
  });

  it('下划线的开闭规则比星号严格', () => {
    expect(html('_foo_\n')).toBe('<p><em>foo</em></p>\n');
    expect(html('__foo__\n')).toBe('<p><strong>foo</strong></p>\n');
    expect(html('_foo bar_\n')).toBe('<p><em>foo bar</em></p>\n');
  });

  it('下划线不能在词内成对', () => {
    expect(html('foo_bar_baz\n')).toBe('<p>foo_bar_baz</p>\n');
    expect(html('foo_bar_\n')).toBe('<p>foo_bar_</p>\n');
    expect(html('_foo_bar\n')).toBe('<p>_foo_bar</p>\n');
  });

  it('rule of three：两侧都能开闭时，长度之和为 3 的倍数则不匹配', () => {
    expect(html('*foo**bar*baz*\n')).toBe('<p><em>foo**bar</em>baz*</p>\n');
    expect(html('*foo**bar**baz*\n')).toBe('<p><em>foo<strong>bar</strong>baz</em></p>\n');
  });

  it('同一行的多组强调', () => {
    expect(html('*a* and *b*\n')).toBe('<p><em>a</em> and <em>b</em></p>\n');
    expect(html('**a** *b*\n')).toBe('<p><strong>a</strong> <em>b</em></p>\n');
  });

  it('强调跨行', () => {
    expect(html('*foo\nbar*\n')).toBe('<p><em>foo\nbar</em></p>\n');
  });

  it('强调内可以嵌套链接以外的行内节点', () => {
    expect(html('*a &amp; b*\n')).toBe('<p><em>a &amp; b</em></p>\n');
    expect(html('*a\\*b*\n')).toBe('<p><em>a*b</em></p>\n');
  });

  it('标题内容也走行内解析', () => {
    expect(html('# *a* b\n')).toBe('<h1><em>a</em> b</h1>\n');
  });

  it('大量未匹配分隔符不会退化成 O(n²)', () => {
    const source = `${'*a'.repeat(20_000)}\n`;
    const started = Date.now();
    const output = processor.toHtml(source);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(output.startsWith('<p>')).toBe(true);
  });
});
