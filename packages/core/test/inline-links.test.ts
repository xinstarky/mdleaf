import { createProcessor } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

const processor = createProcessor();
const html = (markdown: string): string => processor.toHtml(markdown);

describe('行内：链接', () => {
  it('行内链接', () => {
    expect(html('[foo](/url)\n')).toBe('<p><a href="/url">foo</a></p>\n');
    expect(html('[link](/uri "title")\n')).toBe('<p><a href="/uri" title="title">link</a></p>\n');
  });

  it('标题的三种引号', () => {
    expect(html("[foo](/url 'title')\n")).toBe('<p><a href="/url" title="title">foo</a></p>\n');
    expect(html('[foo](/url (title))\n')).toBe('<p><a href="/url" title="title">foo</a></p>\n');
  });

  it('目标与标题中的空白', () => {
    expect(html('[foo](  /url  )\n')).toBe('<p><a href="/url">foo</a></p>\n');
    expect(html('[foo](/url  "title"  )\n')).toBe('<p><a href="/url" title="title">foo</a></p>\n');
  });

  it('尖括号形式的目标可以含空格', () => {
    expect(html('[foo](</url with spaces>)\n')).toBe(
      '<p><a href="/url%20with%20spaces">foo</a></p>\n',
    );
  });

  it('目标中的括号与转义', () => {
    expect(html('[foo](/url\\))\n')).toBe('<p><a href="/url)">foo</a></p>\n');
    expect(html('[foo](/url(with)parens)\n')).toBe('<p><a href="/url(with)parens">foo</a></p>\n');
    expect(html('[foo](/url "tit\\"le")\n')).toBe(
      '<p><a href="/url" title="tit&quot;le">foo</a></p>\n',
    );
  });

  it('空目标', () => {
    expect(html('[foo]()\n')).toBe('<p><a href="">foo</a></p>\n');
  });

  it('标签内可以有其他行内结构', () => {
    expect(html('[*foo*](/url)\n')).toBe('<p><a href="/url"><em>foo</em></a></p>\n');
    expect(html('[foo `bar`](/url)\n')).toBe('<p><a href="/url">foo <code>bar</code></a></p>\n');
    expect(html('[foo [bar]](/url)\n')).toBe('<p><a href="/url">foo [bar]</a></p>\n');
  });

  it('链接不能嵌套', () => {
    expect(html('[foo [bar](/url)](/url2)\n')).toBe('<p>[foo <a href="/url">bar</a>](/url2)</p>\n');
  });

  it('不构成链接时保持字面', () => {
    expect(html('[foo]\n')).toBe('<p>[foo]</p>\n');
    expect(html('[foo](/url\n')).toBe('<p>[foo](/url</p>\n');
    expect(html('[foo](bar baz)\n')).toBe('<p>[foo](bar baz)</p>\n');
    expect(html('[]()\n')).toBe('<p><a href=""></a></p>\n');
  });

  it('目标与标题做实体解码与百分号编码', () => {
    expect(html('[foo](/f&ouml;&ouml;)\n')).toBe('<p><a href="/f%C3%B6%C3%B6">foo</a></p>\n');
    expect(html('[foo](/url "a&amp;b")\n')).toBe('<p><a href="/url" title="a&amp;b">foo</a></p>\n');
  });
});

describe('行内：引用式链接', () => {
  it('完整引用、折叠引用、简写引用', () => {
    const definitions = '[foo]: /url "title"\n\n';
    expect(html(`${definitions}[foo][foo]\n`)).toBe(
      '<p><a href="/url" title="title">foo</a></p>\n',
    );
    expect(html(`${definitions}[foo][]\n`)).toBe('<p><a href="/url" title="title">foo</a></p>\n');
    expect(html(`${definitions}[foo]\n`)).toBe('<p><a href="/url" title="title">foo</a></p>\n');
  });

  it('引用标签大小写与空白不敏感', () => {
    expect(html('[FOO]: /url\n\n[foo]\n')).toBe('<p><a href="/url">foo</a></p>\n');
    // 标签用于匹配时去空白，但链接文本保持原样
    expect(html('[foo]: /url\n\n[ foo ]\n')).toBe('<p><a href="/url"> foo </a></p>\n');
  });

  it('未定义的引用保持字面', () => {
    expect(html('[foo][bar]\n')).toBe('<p>[foo][bar]</p>\n');
    expect(html('[foo][]\n')).toBe('<p>[foo][]</p>\n');
  });

  it('引用定义可以写在文档后面', () => {
    expect(html('[foo]\n\n[foo]: /url\n')).toBe('<p><a href="/url">foo</a></p>\n');
  });
});

describe('行内：图片', () => {
  it('基本图片', () => {
    expect(html('![foo](/url)\n')).toBe('<p><img src="/url" alt="foo" /></p>\n');
    expect(html('![foo](/url "title")\n')).toBe(
      '<p><img src="/url" alt="foo" title="title" /></p>\n',
    );
  });

  it('alt 取标签的纯文本', () => {
    expect(html('![foo *bar*](/url)\n')).toBe('<p><img src="/url" alt="foo bar" /></p>\n');
    expect(html('![foo `bar`](/url)\n')).toBe('<p><img src="/url" alt="foo bar" /></p>\n');
  });

  it('图片可以放进链接', () => {
    expect(html('[![foo](/img)](/url)\n')).toBe(
      '<p><a href="/url"><img src="/img" alt="foo" /></a></p>\n',
    );
  });

  it('未定义的图片保持字面', () => {
    expect(html('![foo]\n')).toBe('<p>![foo]</p>\n');
  });
});

describe('行内：自动链接与原始 HTML', () => {
  it('URI 自动链接保留完整文本（含 scheme）', () => {
    expect(html('<http://foo.bar.baz>\n')).toBe(
      '<p><a href="http://foo.bar.baz">http://foo.bar.baz</a></p>\n',
    );
    expect(html('<mailto:foo@bar.baz>\n')).toBe(
      '<p><a href="mailto:foo@bar.baz">mailto:foo@bar.baz</a></p>\n',
    );
  });

  it('邮箱自动链接', () => {
    expect(html('<foo@bar.example.com>\n')).toBe(
      '<p><a href="mailto:foo@bar.example.com">foo@bar.example.com</a></p>\n',
    );
  });

  it('不是自动链接的情况', () => {
    expect(html('<>\n')).toBe('<p>&lt;&gt;</p>\n');
    expect(html('<http://foo.bar/baz bim>\n')).toBe('<p>&lt;http://foo.bar/baz bim&gt;</p>\n');
  });

  it('原始 HTML 默认转义', () => {
    expect(html('x <a href="foo">\n')).toBe('<p>x &lt;a href=&quot;foo&quot;&gt;</p>\n');
    expect(html('x </a>\n')).toBe('<p>x &lt;/a&gt;</p>\n');
    expect(html('x <!-- c -->\n')).toBe('<p>x &lt;!-- c --&gt;</p>\n');
  });

  it('原始 HTML 开启后透传', () => {
    const allow = createProcessor({ html: 'allow' });
    expect(allow.toHtml('x <a href="foo">\n')).toBe('<p>x <a href="foo"></p>\n');
    expect(allow.toHtml('x <!-- c -->\n')).toBe('<p>x <!-- c --></p>\n');
    expect(allow.toHtml('x <?php ?>\n')).toBe('<p>x <?php ?></p>\n');
    expect(allow.toHtml('x <![CDATA[x]]>\n')).toBe('<p>x <![CDATA[x]]></p>\n');
  });

  it('不是 HTML 的尖括号保持字面', () => {
    expect(html('<33>\n')).toBe('<p>&lt;33&gt;</p>\n');
    expect(html('a < b\n')).toBe('<p>a &lt; b</p>\n');
  });
});

describe('行内：链接安全', () => {
  it('危险协议的目标被丢弃', () => {
    expect(html('[foo](javascript:alert(1))\n')).toBe('<p><a>foo</a></p>\n');
    expect(html('![foo](javascript:alert(1))\n')).toBe('<p><img alt="foo" /></p>\n');
  });

  it('安全协议正常输出', () => {
    expect(html('[foo](https://example.com)\n')).toBe(
      '<p><a href="https://example.com">foo</a></p>\n',
    );
  });
});
