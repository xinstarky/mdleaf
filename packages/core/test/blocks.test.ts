import type { ParentNode, Text } from '@mdleaf/core';
import { createProcessor } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

const processor = createProcessor({ html: 'allow' });
const html = (markdown: string): string => processor.toHtml(markdown);

describe('块级解析', () => {
  it('ATX 标题与结尾 # 序列', () => {
    expect(html('# a\n## b ##\n')).toBe('<h1>a</h1>\n<h2>b</h2>\n');
    expect(html('#hashtag\n')).toBe('<p>#hashtag</p>\n');
    expect(html('####### 七级\n')).toBe('<p>####### 七级</p>\n');
  });

  it('Setext 标题', () => {
    expect(html('a\n=\n')).toBe('<h1>a</h1>\n');
    expect(html('a\n---\n')).toBe('<h2>a</h2>\n');
  });

  it('分隔线优先于列表项', () => {
    expect(html('- - -\n')).toBe('<hr />\n');
  });

  it('引用块的惰性延续', () => {
    expect(html('> a\nb\n')).toBe('<blockquote>\n<p>a\nb</p>\n</blockquote>\n');
    expect(html('> a\n# b\n')).toBe('<blockquote>\n<p>a</p>\n</blockquote>\n<h1>b</h1>\n');
  });

  it('紧凑与松散列表', () => {
    expect(html('- a\n- b\n')).toBe('<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n');
    expect(html('- a\n\n- b\n')).toBe(
      '<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n',
    );
  });

  it('有序列表的起始序号与分隔符', () => {
    expect(html('3. a\n')).toBe('<ol start="3">\n<li>a</li>\n</ol>\n');
    expect(html('1. a\n2) b\n')).toBe(
      '<ol>\n<li>a</li>\n</ol>\n<ol start="2">\n<li>b</li>\n</ol>\n',
    );
  });

  it('围栏代码块', () => {
    expect(html('```js\nx\n```\n')).toBe('<pre><code class="language-js">x\n</code></pre>\n');
    expect(html('~~~\na\n~~~\n')).toBe('<pre><code>a\n</code></pre>\n');
  });

  it('围栏信息串处理转义与实体', () => {
    expect(html('``` foo\\+bar\nx\n```\n')).toBe(
      '<pre><code class="language-foo+bar">x\n</code></pre>\n',
    );
    expect(html('``` f&ouml;&ouml;\nx\n```\n')).toBe(
      '<pre><code class="language-föö">x\n</code></pre>\n',
    );
  });

  it('缩进代码块不能打断段落', () => {
    expect(html('    x\n')).toBe('<pre><code>x\n</code></pre>\n');
    expect(html('a\n    b\n')).toBe('<p>a\nb</p>\n');
  });

  it('代码块里被部分消耗的 Tab 补成空格', () => {
    expect(html('>\t\tfoo\n')).toBe(
      '<blockquote>\n<pre><code>  foo\n</code></pre>\n</blockquote>\n',
    );
    expect(html('-\t\tfoo\n')).toBe('<ul>\n<li>\n<pre><code>  foo\n</code></pre>\n</li>\n</ul>\n');
    expect(html('- foo\n\n\t\tbar\n')).toBe(
      '<ul>\n<li>\n<p>foo</p>\n<pre><code>  bar\n</code></pre>\n</li>\n</ul>\n',
    );
  });

  it('缩进代码块内的空行同样去掉缩进', () => {
    expect(html('    chunk1\n      \n      chunk2\n')).toBe(
      '<pre><code>chunk1\n  \n  chunk2\n</code></pre>\n',
    );
  });

  it('HTML 块', () => {
    expect(html('<div>\nx\n</div>\n')).toBe('<div>\nx\n</div>\n');
    expect(html('<!-- c -->\n')).toBe('<!-- c -->\n');
  });

  it('引用定义：注册到 env 并从段落中剥离', () => {
    const tree = processor.parse('[foo]: /url "title"\n\n[foo]\n');
    expect(tree.children[0]!.type).toBe('linkRefDefinition');
    expect(tree.children[1]!.type).toBe('paragraph');
  });

  it('只含引用定义的段落不产生节点', () => {
    const tree = processor.parse('[foo]: /url\n');
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0]!.type).toBe('linkRefDefinition');
  });

  it('嵌套容器', () => {
    expect(html('> - a\n>   - b\n')).toBe(
      '<blockquote>\n<ul>\n<li>a\n<ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n</blockquote>\n',
    );
  });

  it('空列表项', () => {
    expect(html('-\n- a\n')).toBe('<ul>\n<li></li>\n<li>a</li>\n</ul>\n');
  });

  it('段落遇到空行结束', () => {
    const tree = processor.parse('a\n\nb\n');
    expect(tree.children.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('Tab 缩进按列计算', () => {
    expect(html('-\tfoo\n')).toBe('<ul>\n<li>foo</li>\n</ul>\n');
    const item = (processor.parse('-\tfoo\n').children[0] as ParentNode).children[0] as ParentNode;
    const paragraph = item.children[0] as ParentNode;
    expect((paragraph.children[0] as Text).value).toBe('foo');
  });
});
