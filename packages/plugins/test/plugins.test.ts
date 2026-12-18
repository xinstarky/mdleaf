import type { ParentNode } from '@mdleaf/core';
import { createProcessor, validateTree } from '@mdleaf/core';
import {
  container,
  extractFrontmatter,
  extractOutline,
  footnote,
  frontmatter,
  headingIds,
  math,
  mermaid,
  slugify,
  standard,
  toc,
  wikilink,
} from '@mdleaf/plugins';
import { describe, expect, it } from 'vitest';

describe('container', () => {
  const render = (src: string, options?: Parameters<typeof container>[0]): string =>
    createProcessor({ plugins: [container(options)] }).toHtml(src);

  it('基本容器', () => {
    expect(render(':::note\n正文\n:::\n')).toBe(
      '<div class="admonition note">\n<p>正文</p>\n</div>\n',
    );
  });

  it('带标题', () => {
    expect(render(':::warning 注意风险\n正文\n:::\n')).toBe(
      '<div class="admonition warning">\n<p class="admonition-title">注意风险</p>\n<p>正文</p>\n</div>\n',
    );
  });

  it('容器内的块级语法照常解析', () => {
    expect(render(':::note\n# 标题\n\n- a\n:::\n')).toContain('<h1>标题</h1>');
    expect(render(':::note\n- a\n:::\n')).toContain('<li>a</li>');
  });

  it('未闭合的容器开到文档末尾', () => {
    expect(render(':::note\n正文\n')).toBe('<div class="admonition note">\n<p>正文</p>\n</div>\n');
  });

  it('kinds 白名单外的写法留作普通段落', () => {
    expect(render(':::tip\nx\n:::\n', { kinds: ['note'] })).toBe('<p>:::tip\nx\n:::</p>\n');
  });

  it('不误伤普通文本里的三个冒号', () => {
    expect(render('说明 ::: 不是容器\n')).toBe('<p>说明 ::: 不是容器</p>\n');
  });
});

describe('heading-ids', () => {
  const render = (src: string, options?: Parameters<typeof headingIds>[0]): string =>
    createProcessor({ plugins: [headingIds(options)] }).toHtml(src);

  it('生成 GitHub 风格锚点', () => {
    expect(render('# Hello World!\n')).toBe('<h1 id="hello-world">Hello World!</h1>\n');
  });

  it('保留中文，空格折成连字符', () => {
    expect(slugify('你好 世界')).toBe('你好-世界');
    expect(render('# 你好 世界\n')).toContain('id="你好-世界"');
  });

  it('同名标题追加序号', () => {
    const out = render('# 安装\n\n内容\n\n# 安装\n\n内容\n');
    expect(out).toContain('<h1 id="安装">');
    expect(out).toContain('<h1 id="安装-1">');
  });

  it('前缀可配', () => {
    expect(render('### 小节\n', { prefix: 'doc-' })).toContain('<h3 id="doc-小节">');
  });
});

describe('toc', () => {
  const render = (src: string, options?: Parameters<typeof toc>[0]): string =>
    createProcessor({ plugins: [headingIds(), toc(options)] }).toHtml(src);

  it('在标记处输出嵌套目录', () => {
    const out = render('# 一级\n\n## 二级\n\n[[toc]]\n\n## 另一个\n');
    expect(out).toContain('<nav class="table-of-contents">');
    expect(out).toContain('<li><a href="#一级">一级</a>');
    expect(out).toContain('<a href="#二级">二级</a>');
    expect(out).toContain('<a href="#另一个">另一个</a>');
  });

  it('maxDepth 限制层级', () => {
    const out = render('[[toc]]\n\n# A\n\n## B\n\n### C\n', { maxDepth: 2 });
    expect(out).toContain('<a href="#b">B</a>');
    expect(out).not.toContain('<a href="#c">C</a>');
  });

  it('没有标记时不产出目录', () => {
    expect(render('# A\n')).toBe('<h1 id="a">A</h1>\n');
  });

  it('标题里带行内标记时目录取纯文本', () => {
    const out = render('[[toc]]\n\n# *强调* `代码`\n');
    expect(out).toContain('<a href="#强调-代码">强调 代码</a>');
    expect(out).not.toContain('<a href="#强调-代码"><em>');
  });

  it('extractOutline 给编辑器返回大纲', () => {
    const processor = createProcessor({ plugins: [headingIds()] });
    const tree = processor.run(processor.parse('# A\n\n## B\n\n# C\n'));
    expect(extractOutline(tree).map((item) => item.text)).toEqual(['A', 'C']);
  });
});

describe('frontmatter', () => {
  const render = (src: string): string => createProcessor({ plugins: [frontmatter()] }).toHtml(src);

  it('吞掉 yaml 块且不产出 HTML', () => {
    expect(render('---\ntitle: Hello\n---\n\n# 标题\n')).toBe('<h1>标题</h1>\n');
  });

  it('解析扁平字段与数组', () => {
    const processor = createProcessor({ plugins: [frontmatter()] });
    const tree = processor.run(
      processor.parse('---\ntitle: "Hello"\ntags: [a, b]\nlist:\n  - x\n  - y\n---\n\n正文\n'),
    );
    const data = extractFrontmatter(tree);
    expect(data?.format).toBe('yaml');
    expect(data?.fields.title).toBe('Hello');
    expect(data?.fields.tags).toEqual(['a', 'b']);
    expect(data?.fields.list).toEqual(['x', 'y']);
  });

  it('识别 toml 分隔符', () => {
    const processor = createProcessor({ plugins: [frontmatter()] });
    const tree = processor.run(processor.parse('+++\ntitle = "T"\n+++\n\n正文\n'));
    expect(extractFrontmatter(tree)?.format).toBe('toml');
    expect(processor.render(tree)).not.toContain('title');
  });

  it('没有闭合分隔符时不当作元数据', () => {
    expect(render('---\n\n正文\n')).toBe('<hr />\n<p>正文</p>\n');
  });

  it('文档不以分隔符开头时不生效', () => {
    expect(render('# 标题\n\n---\n')).toBe('<h1>标题</h1>\n<hr />\n');
  });
});

describe('mermaid', () => {
  const render = (src: string, options?: Parameters<typeof mermaid>[0]): string =>
    createProcessor({ plugins: [mermaid(options)] }).toHtml(src);

  it('mermaid 围栏变成图表元素', () => {
    expect(render('```mermaid\ngraph TD;\nA-->B;\n```\n')).toBe(
      '<pre class="mermaid">graph TD;\nA--&gt;B;\n</pre>\n',
    );
  });

  it('其它语言仍是代码块', () => {
    expect(render('```js\nconst a = 1;\n```\n')).toContain('class="language-js"');
  });

  it('附加属性经消毒白名单放行', () => {
    expect(render('```mermaid\nx\n```\n', { attributes: { 'data-theme': 'dark' } })).toContain(
      'data-theme="dark"',
    );
  });
});

describe('math', () => {
  const render = (src: string): string => createProcessor({ plugins: [math()] }).toHtml(src);

  it('行内公式', () => {
    expect(render('质能方程 $E=mc^2$ 很有名\n')).toBe(
      '<p>质能方程 <span class="math inline" data-tex="E=mc^2">E=mc^2</span> 很有名</p>\n',
    );
  });

  it('行内 display 写法', () => {
    expect(render('$$a+b$$ 后面\n')).toContain('class="math display"');
  });

  it('块级公式', () => {
    expect(render('$$\n\\int_0^1 x\\,dx\n$$\n')).toBe(
      '<div class="math display" data-tex="\\int_0^1 x\\,dx">\n\\int_0^1 x\\,dx\n</div>\n',
    );
  });

  it('紧邻空白的美元符号不算公式', () => {
    expect(render('价格 $5 和 $6\n')).toBe('<p>价格 $5 和 $6</p>\n');
  });

  it('结束符后紧跟数字时不成对', () => {
    expect(render('汇率 $1=7$3 元\n')).not.toContain('data-tex');
  });

  it('data-tex 未被白名单放行时会被剥掉', () => {
    const withoutPlugin = createProcessor({ plugins: [container()] });
    expect(withoutPlugin.toHtml('$x$\n')).toBe('<p>$x$</p>\n');
  });
});

describe('footnote', () => {
  const render = (src: string, options?: Parameters<typeof footnote>[0]): string =>
    createProcessor({ plugins: [footnote(options)] }).toHtml(src);

  it('引用变成上标，定义汇总到文末', () => {
    const out = render('正文[^1]。\n\n[^1]: 这是说明\n');
    expect(out).toContain('<sup class="footnote-ref" id="fnref-1"><a href="#fn-1">1</a></sup>');
    expect(out).toContain('<section class="footnotes">');
    expect(out).toContain(
      '<li id="fn-1">这是说明<a href="#fnref-1" class="footnote-backref">↩</a></li>',
    );
  });

  it('定义写在引用之前也成立', () => {
    const out = render('[^a]: 先定义\n\n用到[^a]\n');
    expect(out).toContain('<a href="#fn-a">1</a>');
    expect(out.indexOf('<li id="fn-a">')).toBeGreaterThan(out.indexOf('<sup class="footnote-ref"'));
  });

  it('没有定义的方括号留作文本', () => {
    expect(render('这里[^没有]不是脚注\n')).toBe('<p>这里[^没有]不是脚注</p>\n');
  });

  it('缩进续行接在同一条定义里', () => {
    const out = render('x[^1]\n\n[^1]: 第一行\n    第二行\n');
    expect(out).toContain('<li id="fn-1">第一行\n第二行<a');
  });

  it('按引用顺序编号，未引用的排最后', () => {
    const out = render('a[^b]c\n\n[^a]: 甲\n\n[^b]: 乙\n');
    expect(out).toContain('<a href="#fn-b">1</a>');
    expect(out.indexOf('<li id="fn-b">')).toBeLessThan(out.indexOf('<li id="fn-a">'));
  });

  it('脚注内容支持行内语法', () => {
    const out = render('x[^1]\n\n[^1]: 见 [链接](https://example.com)\n');
    expect(out).toContain('<a href="https://example.com">链接</a>');
  });

  it('标题可配', () => {
    expect(render('x[^1]\n\n[^1]: y\n', { title: '' })).not.toContain('<h2>');
    expect(render('x[^1]\n\n[^1]: y\n', { title: '注释' })).toContain('<h2>注释</h2>');
  });

  // S5 任务3：`!` 紧贴脚注引用。核心在 `![` 处一次吃掉两个字符，
  // 原先挂在 `'['` 上的规则永远等不到派发，`text![^1]` 整条按字面输出。
  it('`![^1]` 生效且感叹号按字面保留（语料 #23 首段的形态）', () => {
    const out = render('text![^1]。 Other[^f]。\n\n[^1]: 甲\n\n[^f]: 乙\n');
    expect(out).toContain(
      'text!<sup class="footnote-ref" id="fnref-1"><a href="#fn-1">1</a></sup>。',
    );
    expect(out).toContain('<sup class="footnote-ref" id="fnref-f"><a href="#fn-f">2</a></sup>');
    // S6 任务5：合成脚注小节改为「文档末尾零宽落点 + data.synthetic」，
    // validateTree 对 synthetic 子树豁免包含性与排序 → 位置不变量必须完全干净。
    const processor = createProcessor({ plugins: [footnote()] });
    const tree = processor.run(processor.parse('text![^1]。\n\n[^1]: 甲\n'));
    expect(validateTree(tree)).toEqual([]);
    const section = tree.children[1] as ParentNode & { data?: Record<string, unknown> };
    expect(section.type).toBe('footnotes');
    expect(section.data?.synthetic).toBe(true);
    // 零宽落点：start === end === 整篇末尾，不再与前面的段落重叠
    expect(section.position.start.offset).toBe(section.position.end.offset);
    expect(section.position.end.offset).toBe(tree.position.end.offset);
    // 定义节点仍保留真实源码区间（点击定位与增量复用都要用），没被合成父节点抹平
    expect((section.children[0] as ParentNode).position.start.offset).toBeGreaterThan(0);
  });

  it('`!text[^1]` 与独立成段的 `![^1]` 也成立', () => {
    expect(render('!text[^1]\n\n[^1]: 甲\n')).toContain(
      '!text<sup class="footnote-ref" id="fnref-1"><a href="#fn-1">1</a></sup>',
    );
    // 感叹号是被认领的字面字符，不是图片起始：输出里它是段首的第一个字符
    expect(render('![^1]\n\n[^1]: 甲\n')).toContain(
      '<p>!<sup class="footnote-ref" id="fnref-1"><a href="#fn-1">1</a></sup></p>',
    );
  });

  it('普通图片语法完全不受影响', () => {
    expect(render('![alt](u.png)\n')).toBe('<p><img src="u.png" alt="alt" /></p>\n');
    // `readLabel` 要求 `[^` 开头，所以 `![alt]` 形状天然不匹配
    expect(render('![alt] 与 ![^nope] 都按字面\n')).toBe('<p>![alt] 与 ![^nope] 都按字面</p>\n');
  });

  it('同一条脚注被多次引用时 id 唯一、定义侧多个回链（对齐语料 #24 规则）', () => {
    const out = render('首次[^a]、再次[^a]、第三次[^a]。\n\n[^a]: 三个回链的目标。\n');
    expect(out).toContain('id="fnref-a"');
    expect(out).toContain('id="fnref-a-2"');
    expect(out).toContain('id="fnref-a-3"');
    // 上标编号始终是同一个脚注序号
    expect((out.match(/<a href="#fn-a">1<\/a>/gu) ?? []).length).toBe(3);
    // 定义侧回链按出现顺序指向三个引用点，第一次不带角标
    expect(out).toContain('<a href="#fnref-a" class="footnote-backref">↩</a>');
    expect(out).toContain(
      '<a href="#fnref-a-2" class="footnote-backref">↩<sup class="footnote-ref">2</sup></a>',
    );
    expect(out).toContain(
      '<a href="#fnref-a-3" class="footnote-backref">↩<sup class="footnote-ref">3</sup></a>',
    );
    // 文档里不能出现重复 id
    const ids = [...out.matchAll(/ id="([^"]+)"/gu)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('label 里的特殊字符按百分号编码进锚点（对齐语料 #25 规则）', () => {
    const label = '"><script>alert(1)</script>';
    const out = render(`正文[^${label}]\n\n[^${label}]: 危险标签名。\n`);
    // 关键：href/id 用 encodeHref 的百分号形式，而不是 HTML 转义的 &quot; / &lt;
    expect(out).toContain('href="#fn-%22%3E%3Cscript%3Ealert(1)%3C/script%3E"');
    expect(out).toContain('id="fnref-%22%3E%3Cscript%3Ealert(1)%3C/script%3E"');
    expect(out).toContain('id="fn-%22%3E%3Cscript%3Ealert(1)%3C/script%3E"');
    expect(out).not.toContain('&quot;');
    // 标签名里的 script 不会被当成原始 HTML 注入
    expect(out).not.toContain('<script>');
  });

  it('transform 幂等：同一棵树被重复 run 不产生重复回链（S6 H2 前提）', () => {
    const processor = createProcessor({ plugins: [footnote()] });
    const tree = processor.parse('x[^a] 与 y[^a]\n\n[^a]: 两次引用。\n');
    const once = processor.render(processor.run(tree));
    const twice = processor.render(processor.run(tree));
    expect(twice).toBe(once);
    expect(once).toContain('id="fnref-a-2"');
    expect((once.match(/class="footnote-backref"/gu) ?? []).length).toBe(2);
  });

  it('未定义标签即使带 `!` 前缀也留作字面', () => {
    expect(render('![^nope] 不是脚注\n')).toBe('<p>![^nope] 不是脚注</p>\n');
    expect(render('这里 ![^nope] 也没有定义\n')).toBe('<p>这里 ![^nope] 也没有定义</p>\n');
  });

  it('`![^1](x)`（标签已定义）锁定为「图片不成立」：`!<sup>1</sup>(x)`', () => {
    // 官方语料没有这条形态。修完 `![^1]` 之后，`(x)` 不再被当作图片的
    // 目标部分——因为 `!` 已被脚注规则认领，剩下的 `[^1]` 是引用而不是图片起始。
    // 这是有意选择并在此钉住的行为，不是待修的回归；理由记在 gfm-exclusions.json 的
    // footnotes 组里，改动它必须连带改那条说明。
    const out = render('![^1](x)\n\n[^1]: 甲\n');
    expect(out).toContain(
      '<p>!<sup class="footnote-ref" id="fnref-1"><a href="#fn-1">1</a></sup>(x)</p>',
    );
    expect(out).not.toContain('<img');
  });
});

describe('组合', () => {
  it('多个插件同时注册互不干扰', () => {
    const processor = createProcessor({ plugins: standard() });
    const out = processor.toHtml(
      '---\ntitle: 手册\n---\n\n# 安装\n\n[[toc]]\n\n:::note 提示\n先读[^a]。\n:::\n\n## 卸载\n\n[^a]: 见附录\n',
    );
    expect(out).toContain('<h1 id="安装">安装</h1>');
    expect(out).toContain('<nav class="table-of-contents">');
    expect(out).toContain('<div class="admonition note">');
    expect(out).toContain('<section class="footnotes">');
    expect(out).not.toContain('title: 手册');
  });
});

describe('math 容器与跨行', () => {
  const render = (src: string): string => createProcessor({ plugins: [math()] }).toHtml(src);

  it('引用块内的块级公式不包含容器前缀', () => {
    const output = render('> $$\n> x+y\n> $$\n');
    expect(output).toContain('data-tex="x+y"');
    expect(output).not.toContain('&gt; x+y');
  });

  it('行内公式不能跨行', () => {
    const output = render('a $x\ny$ b\n');
    expect(output).not.toContain('data-tex');
  });
});

describe('病态输入与安全回归', () => {
  it('未闭合行内公式不会退化为 O(n²)', () => {
    const processor = createProcessor({ plugins: [math()] });
    const started = Date.now();
    expect(processor.toHtml('$a '.repeat(12_000))).toContain('$a');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('未闭合双链不会退化为 O(n²)', () => {
    const processor = createProcessor({ plugins: [wikilink()] });
    const started = Date.now();
    expect(processor.toHtml('[['.repeat(16_000))).toContain('[[');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('分隔线 + # 标题 + 分隔线不被误判为空 frontmatter', () => {
    const processor = createProcessor({ plugins: [frontmatter()] });
    const html = processor.toHtml('---\n# 标题\n---\n');
    expect(html).toContain('<h1>标题</h1>');
  });

  it('frontmatter 的 __proto__ 等键不会改写结果对象原型', () => {
    const processor = createProcessor({ plugins: [frontmatter()] });
    const tree = processor.run(processor.parse('---\n__proto__: x\ntitle: ok\n---\n'));
    const fm = extractFrontmatter(tree);
    expect(fm?.fields.title).toBe('ok');
    expect(Object.hasOwn(fm?.fields ?? {}, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(fm?.fields ?? {})).toBe(Object.prototype);
  });
});
