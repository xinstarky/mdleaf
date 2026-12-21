import type { Image, Link, ParentNode, Plugin } from '@mdleaf/core';
import {
  createPolicy,
  createProcessor,
  DEFAULT_POLICY,
  sanitizeAst,
  sanitizeUrl,
  visit,
} from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

/** 给段落注入任意属性的插件，用来模拟「不可信的插件输出」 */
const injectAttrs = (name: string, properties: Record<string, string>): Plugin => ({
  name,
  transforms: [
    (tree) => {
      visit(tree, (node) => {
        if (node.type === 'paragraph') node.data = { hProperties: properties };
      });
    },
  ],
});

describe('开关与放行', () => {
  it('显式开启后原始 HTML 透传', () => {
    const allow = createProcessor({ html: 'allow' });
    expect(allow.toHtml('x <a href="foo">\n')).toBe('<p>x <a href="foo"></p>\n');
    expect(allow.toHtml('x <!-- c -->\n')).toBe('<p>x <!-- c --></p>\n');
  });

  it('属性值会被转义', () => {
    const plugin = injectAttrs('escape', { title: 'a"b<c' });
    expect(createProcessor({ plugins: [plugin] }).toHtml('x\n')).toBe(
      '<p title="a&quot;b&lt;c">x</p>\n',
    );
  });

  it('插件可以增量放行属性与协议', () => {
    const plugin: Plugin = {
      name: 'allow-data',
      sanitize: { attributes: { p: ['data-id'] }, protocols: ['custom'] },
    };
    const configured = createProcessor({
      plugins: [plugin, injectAttrs('data', { 'data-id': '7' })],
    });
    expect(configured.toHtml('x\n')).toBe('<p data-id="7">x</p>\n');
    expect(sanitizeUrl('custom:thing', createPolicy([{ protocols: ['custom'] }]))).toBe(
      'custom:thing',
    );
    expect(createProcessor({ plugins: [plugin] }).toHtml('[a](custom:thing)\n')).toBe(
      '<p><a href="custom:thing">a</a></p>\n',
    );
  });

  it('sanitizeUrl 单独可用', () => {
    expect(sanitizeUrl('javascript:alert(1)', DEFAULT_POLICY)).toBeNull();
    expect(sanitizeUrl('java\tscript:alert(1)', DEFAULT_POLICY)).toBeNull();
    expect(sanitizeUrl('java\nscript:alert(1)', DEFAULT_POLICY)).toBeNull();
    expect(sanitizeUrl('/path', DEFAULT_POLICY)).toBe('/path');
    expect(sanitizeUrl('#frag', DEFAULT_POLICY)).toBe('#frag');
    expect(sanitizeUrl('mailto:a@b.c', DEFAULT_POLICY)).toBe('mailto:a@b.c');
  });
});

describe('XSS 载荷集', () => {
  const processor = createProcessor();

  it('原始 HTML（块级与行内）默认转义', () => {
    // 独占一行的 <script> 是 HTML 块，不套 <p>，但内容仍然转义
    expect(processor.toHtml('<script>alert(1)</script>\n')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt;\n',
    );
    expect(processor.toHtml('<img src=x onerror=alert(1)>\n')).toBe(
      '&lt;img src=x onerror=alert(1)&gt;\n',
    );
    expect(processor.toHtml('a <script>alert(1)</script>\n')).toBe(
      '<p>a &lt;script&gt;alert(1)&lt;/script&gt;</p>\n',
    );
    expect(processor.toHtml('a <img src=x onerror=alert(1)>\n')).toBe(
      '<p>a &lt;img src=x onerror=alert(1)&gt;</p>\n',
    );
  });

  it('危险协议被拦截，安全协议放行', () => {
    for (const url of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<script>',
      'vbscript:msgbox(1)',
    ]) {
      expect(processor.toHtml(`[x](${url})\n`)).toBe('<p><a>x</a></p>\n');
      expect(processor.toHtml(`![x](${url})\n`)).toBe('<p><img alt="x" /></p>\n');
    }
    expect(processor.toHtml('[x](https://example.com?a=1&b=2)\n')).toBe(
      '<p><a href="https://example.com?a=1&amp;b=2">x</a></p>\n',
    );
  });

  it('实体混淆与空白/控制字符绕过的写法同样被拦截', () => {
    expect(processor.toHtml('[x](java&#115;cript:alert(1))\n')).toBe('<p><a>x</a></p>\n');
    expect(processor.toHtml('[x](java&#9;script:alert(1))\n')).toBe('<p><a>x</a></p>\n');
    expect(processor.toHtml('![x](\tjavascript:alert(1))\n')).toBe('<p><img alt="x" /></p>\n');
  });

  it('链接目标无法逃逸出属性', () => {
    expect(processor.toHtml('[x](/a"onmouseover="alert(1))\n')).toBe(
      '<p><a href="/a%22onmouseover=%22alert(1)">x</a></p>\n',
    );
  });

  it('标题与 alt 内容无法逃逸出属性', () => {
    expect(processor.toHtml('[x](/y "a\\"b&gt;c")\n')).toBe(
      '<p><a href="/y" title="a&quot;b&gt;c">x</a></p>\n',
    );
    expect(processor.toHtml('![a"b](/y)\n')).toBe('<p><img src="/y" alt="a&quot;b" /></p>\n');
  });

  it('事件处理属性与非常规属性名被过滤', () => {
    const plugin = injectAttrs('evil', {
      onclick: 'alert(1)',
      onmouseover: 'alert(1)',
      style: 'x',
      'x" onload="alert(1)': 'y',
      formaction: 'javascript:alert(1)',
    });
    const output = createProcessor({ plugins: [plugin] }).toHtml('x\n');
    expect(output).toBe('<p>x</p>\n');
  });

  it('白名单内的属性仍然输出', () => {
    const plugin = injectAttrs('good', { id: 'a', class: 'b', title: 'c' });
    expect(createProcessor({ plugins: [plugin] }).toHtml('x\n')).toBe(
      '<p id="a" class="b" title="c">x</p>\n',
    );
  });

  it('sanitize: false 是显式的逃生舱（不推荐）', () => {
    const plugin = injectAttrs('raw', { onclick: 'alert(1)' });
    expect(createProcessor({ plugins: [plugin], sanitize: false }).toHtml('x\n')).toBe(
      '<p onclick="alert(1)">x</p>\n',
    );
  });
});

describe('AST 层消毒', () => {
  it('在渲染之前就清掉 AST 上的危险目标与属性', () => {
    const processor = createProcessor();
    const tree = processor.parse('[a](javascript:alert(1))\n');
    sanitizeAst(tree, DEFAULT_POLICY);

    const link = (tree.children[0] as ParentNode).children[0] as Link;
    expect(link.type).toBe('link');
    expect(link.destination).toBe('');
  });

  it('保留安全目标', () => {
    const tree = createProcessor().parse('[a](/ok)\n');
    sanitizeAst(tree, DEFAULT_POLICY);
    const link = (tree.children[0] as ParentNode).children[0] as Link;
    expect(link.destination).toBe('/ok');
  });

  it('AST 层过滤 hProperties：只保留白名单与合规属性名', () => {
    const tree = createProcessor().parse('x\n');
    visit(tree, (node) => {
      if (node.type === 'paragraph') {
        node.data = { hProperties: { class: 'ok', onclick: 'bad', 'a b': 'bad' } };
      }
    });
    sanitizeAst(tree, DEFAULT_POLICY);
    const paragraph = tree.children[0] as ParentNode;
    expect(paragraph.data?.hProperties).toEqual({ class: 'ok' });
  });

  it('hProperties 中的 URL 属性同样受协议白名单约束（含插件节点）', () => {
    const plugin: Plugin = {
      name: 'loose-p-href',
      sanitize: { attributes: { p: ['href', 'src', 'srcset'] } },
    };
    const processor = createProcessor({
      plugins: [
        plugin,
        injectAttrs('bad-urls', {
          href: 'javascript:alert(1)',
          src: 'https://ok.example/a.png',
          srcset: 'https://ok.example/a.png 1x, javascript:alert(1) 2x',
          title: 'ok',
        }),
      ],
    });
    expect(processor.toHtml('x\n')).toBe('<p src="https://ok.example/a.png" title="ok">x</p>\n');

    // 自定义节点没有标签白名单，URL 属性也必须被拦截
    const tree = createProcessor().parse('x\n');
    const node = tree.children[0]!;
    (node as { type: string }).type = 'customBox';
    node.data = {
      hProperties: {
        href: 'javascript:alert(1)',
        src: 'data:text/html,x',
        poster: 'vbscript:msgbox(1)',
        'data-ok': 'fine',
      },
    };
    sanitizeAst(tree, DEFAULT_POLICY);
    expect(node.data?.hProperties).toEqual({ 'data-ok': 'fine' });
  });

  it('policy 为 null 时不做任何改动', () => {
    const tree = createProcessor().parse('[a](javascript:alert(1))\n');
    sanitizeAst(tree, createPolicy([{ protocols: ['javascript'] }]));
    const link = (tree.children[0] as ParentNode).children[0] as Link;
    expect(link.destination).toBe('javascript:alert(1)');
  });

  it('图片同样处理', () => {
    const tree = createProcessor().parse('![a](data:text/html,x)\n');
    sanitizeAst(tree, DEFAULT_POLICY);
    const image = (tree.children[0] as ParentNode).children[0] as Image;
    expect(image.destination).toBe('');
  });

  it('run() 之后 AST 已经是消毒过的（渲染器只是第二层防线）', () => {
    const processor = createProcessor();
    const tree = processor.parse('[a](javascript:alert(1))\n');
    processor.run(tree);
    const link = (tree.children[0] as ParentNode).children[0] as Link;
    expect(link.destination).toBe('');
  });
});
