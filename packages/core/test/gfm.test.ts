import type { ListItem, ParentNode } from '@mdleaf/core';
import { createProcessor, DEFAULT_POLICY, gfm, gfmStrike } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';
// 内部符号：AUTOLINK_SCHEMES 只在 gfm 预设模块内可见，`index.ts` 未导出，
// 公开面不因测试而扩；vitest 把 @mdleaf/core 别名到 src，这条相对路径同一份代码。
import { AUTOLINK_SCHEMES } from '../src/presets/gfm.js';

const processor = createProcessor({ plugins: gfm() });
const html = (markdown: string): string => processor.toHtml(markdown);

describe('GFM 删除线', () => {
  it('双波浪号成对', () => {
    expect(html('~~x~~\n')).toBe('<p><del>x</del></p>\n');
    expect(html('a ~~b~~ c\n')).toBe('<p>a <del>b</del> c</p>\n');
  });

  it('单波浪号不成对', () => {
    expect(html('~x~\n')).toBe('<p>~x~</p>\n');
  });

  it('两侧长度必须相等', () => {
    expect(html('~~x~~~\n')).toBe('<p>~~x~~~</p>\n');
  });

  it('删除线里可以套强调', () => {
    expect(html('~~**a**~~\n')).toBe('<p><del><strong>a</strong></del></p>\n');
  });

  it('关掉开关后回到字面文本', () => {
    const plain = createProcessor();
    expect(plain.toHtml('~~x~~\n')).toBe('<p>~~x~~</p>\n');
  });

  it('单独注册插件也生效', () => {
    expect(createProcessor({ plugins: [gfmStrike] }).toHtml('~~x~~\n')).toBe(
      '<p><del>x</del></p>\n',
    );
  });
});

describe('GFM 任务列表', () => {
  it('勾选与未勾选', () => {
    expect(html('- [x] done\n- [ ] todo\n')).toBe(
      '<ul>\n<li><input type="checkbox" checked disabled /> done</li>\n<li><input type="checkbox" disabled /> todo</li>\n</ul>\n',
    );
  });

  it('大写 X 也算勾选', () => {
    expect(html('- [X] done\n')).toBe(
      '<ul>\n<li><input type="checkbox" checked disabled /> done</li>\n</ul>\n',
    );
  });

  it('普通列表项不受影响', () => {
    expect(html('- a\n- b\n')).toBe('<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n');
  });

  it('标记只认列表项的第一个块', () => {
    expect(html('- a\n  [x] b\n')).toBe('<ul>\n<li>a\n[x] b</li>\n</ul>\n');
  });

  it('AST 上能看到 checked', () => {
    const tree = processor.parse('- [x] done\n');
    processor.run(tree);
    const list = tree.children[0] as ParentNode;
    const item = list.children[0] as ListItem;
    expect(item.checked).toBe(true);
  });
});

describe('GFM 裸 URL 自动链接', () => {
  it('http(s) 链接', () => {
    expect(html('见 https://example.com 里面\n')).toBe(
      '<p>见 <a href="https://example.com">https://example.com</a> 里面</p>\n',
    );
  });

  it('www 开头', () => {
    expect(html('www.example.com\n')).toBe(
      '<p><a href="http://www.example.com">www.example.com</a></p>\n',
    );
  });

  it('邮箱', () => {
    expect(html('联系 a@b.com 吧\n')).toBe('<p>联系 <a href="mailto:a@b.com">a@b.com</a> 吧</p>\n');
  });

  it('尾部标点不算进 URL', () => {
    expect(html('访问 https://example.com. 吧\n')).toBe(
      '<p>访问 <a href="https://example.com">https://example.com</a>. 吧</p>\n',
    );
    expect(html('(见 https://example.com)\n')).toBe(
      '<p>(见 <a href="https://example.com">https://example.com</a>)</p>\n',
    );
  });

  it('已经是链接的文字不再重复包装', () => {
    expect(html('[https://example.com](/url)\n')).toBe(
      '<p><a href="/url">https://example.com</a></p>\n',
    );
  });

  it('代码 span 内的 URL 不处理', () => {
    expect(html('`https://example.com`\n')).toBe('<p><code>https://example.com</code></p>\n');
  });

  it('关掉开关后保持纯文本', () => {
    const plain = createProcessor({ plugins: gfm({ autolink: false }) });
    expect(plain.toHtml('https://example.com\n')).toBe('<p>https://example.com</p>\n');
  });
});

describe('GFM 自动链接：mailto 与路径形态（extensions 例 #19 子项）', () => {
  // #19 是一条多例合样本，xmpp: 与 www 末两段下划线两个子项仍在排除清单里；
  // 下面这些子项已在 S4d 修完，用语料里的原文逐条钉住，避免整条留在排除清单里没人复核。
  it('两个邮箱被 / 相连时拆成两条，本地部分不得以 / 开头', () => {
    expect(html('scyther@pokemon.com/beedrill@pokemon.com\n')).toBe(
      '<p><a href="mailto:scyther@pokemon.com">scyther@pokemon.com</a>/<a href="mailto:beedrill@pokemon.com">beedrill@pokemon.com</a></p>\n',
    );
    // 首字符必须是字母数字，`/beedrill@…` 不能当邮箱
    expect(html('见 /beedrill@pokemon.com\n')).toBe(
      '<p>见 /<a href="mailto:beedrill@pokemon.com">beedrill@pokemon.com</a></p>\n',
    );
  });

  it('mailto: 不吞路径，也不吞第二个 mailto', () => {
    expect(html('mailto:scyther@pokemon.com/\n')).toBe(
      '<p><a href="mailto:scyther@pokemon.com">mailto:scyther@pokemon.com</a>/</p>\n',
    );
    expect(html('mailto:scyther@pokemon.com/message\n')).toBe(
      '<p><a href="mailto:scyther@pokemon.com">mailto:scyther@pokemon.com</a>/message</p>\n',
    );
    expect(html('mailto:scyther@pokemon.com/mailto:beedrill@pokemon.com\n')).toBe(
      '<p><a href="mailto:scyther@pokemon.com">mailto:scyther@pokemon.com</a>/<a href="mailto:beedrill@pokemon.com">mailto:beedrill@pokemon.com</a></p>\n',
    );
    // 裸邮箱 + 斜杠同理：路径部分留在正文
    expect(html('scyther@pokemon.com/\n')).toBe(
      '<p><a href="mailto:scyther@pokemon.com">scyther@pokemon.com</a>/</p>\n',
    );
  });

  it('mailto 的尾随标点与裸邮箱统一', () => {
    expect(html('mailto:scyther@pokemon.com.\n')).toBe(
      '<p><a href="mailto:scyther@pokemon.com">mailto:scyther@pokemon.com</a>.</p>\n',
    );
    // 紧跟 - 或 _ 时整条否决（与 GFM 例 #631 的裸邮箱口径同源）
    expect(html('mailto:a@b.com-\n')).toBe('<p>mailto:a@b.com-</p>\n');
    expect(html('mailto:a@b.com_\n')).toBe('<p>mailto:a@b.com_</p>\n');
  });

  it('词边界与本地部分字符集', () => {
    expect(html('mmmmailto:scyther@pokemon.com\n')).toBe(
      '<p>mmmmailto:<a href="mailto:scyther@pokemon.com">scyther@pokemon.com</a></p>\n',
    );
    expect(html('This is a mailto:scyther@pokemon.com\n')).toBe(
      '<p>This is a <a href="mailto:scyther@pokemon.com">mailto:scyther@pokemon.com</a></p>\n',
    );
    expect(html('Email me at:scyther@pokemon.com\n')).toBe(
      '<p>Email me at:<a href="mailto:scyther@pokemon.com">scyther@pokemon.com</a></p>\n',
    );
    expect(html('scy.the_rbe-edr+ill@pokemon.com\n')).toBe(
      '<p><a href="mailto:scy.the_rbe-edr+ill@pokemon.com">scy.the_rbe-edr+ill@pokemon.com</a></p>\n',
    );
    // 下划线在路径里合法，只有邮箱结尾才否决（例 #19）
    expect(html('www.google.com/a_b\n')).toBe(
      '<p><a href="http://www.google.com/a_b">www.google.com/a_b</a></p>\n',
    );
  });
});

describe('GFM 自动链接：实体引用尾巴只在末尾触发（GFM 例 #626 口径）', () => {
  it('查询串中段的 &…; 属于 URL 自身', () => {
    // 上游 autolink_delim() 先看末字符是不是 `;`，是才回头找 `&字母串`；
    // 末字符形态由上面「URL 后紧跟实体引用形态时断在 & 之前」一例守住（#626）
    expect(html('见 https://e.com/a?x=1&y;z=2\n')).toContain(
      'href="https://e.com/a?x=1&amp;y;z=2">https://e.com/a?x=1&amp;y;z=2',
    );
    // 没有分号不构成实体引用，中段带分号但结尾不是分号同样整串成链
    expect(html('www.google.com/search?q=commonmark&hl=en\n')).toContain(
      'href="http://www.google.com/search?q=commonmark&amp;hl=en"',
    );
  });
});

describe('GFM 删除线的游程上限与档位（S5）', () => {
  const gfmMode = createProcessor({ plugins: gfm({ strikethrough: 'gfm' }) });

  it('游程超过 2 个波浪号一律不成对（与单波浪号政策无关的真缺陷）', () => {
    // 注意写法：整行以 `~~~` 开头会先被认成围栏（CommonMark 的 `~~~` 栅栏），
    // 所以判例必须放在行中间，否则测的是块级分词而不是删除线配对。
    // 两侧都是 3 / 5 时既等长又够数，rule of three 又刚好豁免 3+3，
    // 早先因此错误成对；上游只承认 1~2 个 `~` 的游程。
    expect(html('见 ~~~three~~~ 这里\n')).toBe('<p>见 ~~~three~~~ 这里</p>\n');
    expect(html('见 ~~~~~one~~~~~ 这里\n')).toBe('<p>见 ~~~~~one~~~~~ 这里</p>\n');
    expect(html('This is not ~~~~~one~~~~~ huge strikethrough.\n')).toBe(
      '<p>This is not ~~~~~one~~~~~ huge strikethrough.</p>\n',
    );
    // 'gfm' 档位同样成立（对应 extensions 例 #18 的第 4、5 行）
    expect(gfmMode.toHtml('This is not ~~~~~one~~~~~ huge strikethrough.\n')).toBe(
      '<p>This is not ~~~~~one~~~~~ huge strikethrough.</p>\n',
    );
    expect(gfmMode.toHtml('~one~ ~~two~~ ~~~three~~~\n')).toBe(
      '<p><del>one</del> <del>two</del> ~~~three~~~</p>\n',
    );
    // 消耗量取两侧游程的较小值，不能取 minCount：否则 `~~two~~` 只吃掉一个波浪号，
    // 剩下的一对会把 <del> 套成两层
    expect(gfmMode.toHtml('a ~~b~~ c\n')).toBe('<p>a <del>b</del> c</p>\n');
  });

  it('默认档位仍是双波浪号，单波浪号保持字面（对外承诺不翻转）', () => {
    expect(html('~~x~~\n')).toBe('<p><del>x</del></p>\n');
    expect(html('~x~\n')).toBe('<p>~x~</p>\n');
    expect(html('a~b~c\n')).toBe('<p>a~b~c</p>\n');
    expect(html('These are ~not strikethroughs.\n')).toBe(
      '<p>These are ~not strikethroughs.</p>\n',
    );
  });

  it("strikethrough: 'gfm' 启上游的单波浪号语义", () => {
    // extensions 例 #17
    expect(gfmMode.toHtml('A proper ~strikethrough~.\n')).toBe(
      '<p>A proper <del>strikethrough</del>.</p>\n',
    );
    // extensions 例 #18 的六行，逐行对齐上游期望
    expect(gfmMode.toHtml('These are ~not strikethroughs.\n')).toBe(
      '<p>These are ~not strikethroughs.</p>\n',
    );
    expect(gfmMode.toHtml('No, they are not~\n')).toBe('<p>No, they are not~</p>\n');
    expect(gfmMode.toHtml("This ~is ~ legit~ isn't ~ legit.\n")).toBe(
      "<p>This <del>is ~ legit</del> isn't ~ legit.</p>\n",
    );
    expect(gfmMode.toHtml('~one~ ~~two~~ ~~~three~~~\n')).toBe(
      '<p><del>one</del> <del>two</del> ~~~three~~~</p>\n',
    );
    expect(gfmMode.toHtml('No ~mismatch~~\n')).toBe('<p>No ~mismatch~~</p>\n');
    // 波浪号里的强调等其它行内语法照常工作
    expect(gfmMode.toHtml('~**a**~\n')).toBe('<p><del><strong>a</strong></del></p>\n');
  });
});

describe('GFM tagfilter（Disallowed Raw HTML）', () => {
  // 语料 runner 的口径：原始 HTML 放行 + 不消毒，才能看见 tagfilter 的真实输出
  const allow = createProcessor({ plugins: gfm(), html: 'allow', sanitize: false });
  const plain = createProcessor({ html: 'allow', sanitize: false });

  it('九个危险标签的 < 被转义，其它标签原样保留', () => {
    // spec 例 #652：大小写两种写法都要拦
    expect(allow.toHtml('<strong> <title> <style> <em>\n')).toBe(
      '<p><strong> &lt;title> &lt;style> <em></p>\n',
    );
    expect(
      allow.toHtml(
        '<blockquote>\n  <xmp> is disallowed.  <XMP> is also disallowed.\n</blockquote>\n',
      ),
    ).toBe(
      '<blockquote>\n  &lt;xmp> is disallowed.  &lt;XMP> is also disallowed.\n</blockquote>\n',
    );
    for (const tag of [
      'title',
      'textarea',
      'style',
      'xmp',
      'iframe',
      'noembed',
      'noframes',
      'script',
      'plaintext',
    ]) {
      expect(allow.toHtml(`见 <${tag}> 里面\n`), tag).toContain(`&lt;${tag}>`);
    }
    // 不在名单里的标签不动
    expect(allow.toHtml('见 <div id="a"> 里面\n')).toContain('<div id="a">');
  });

  it('只作用于原始 HTML 节点，且不误伤形近词', () => {
    // 代码 span / 代码块里的 <script> 本来就是字面文本，不该被二次处理
    expect(allow.toHtml('`<script>` 与 `<xmp>` 在代码里\n')).toBe(
      '<p><code>&lt;script&gt;</code> 与 <code>&lt;xmp&gt;</code> 在代码里</p>\n',
    );
    expect(allow.toHtml('```\n<script>\n```\n')).toBe('<pre><code>&lt;script&gt;\n</code></pre>\n');
    // 标签名后必须紧跟空白、`/` 或 `>`：形近词不是那九个标签；
    // 闭标签 `</script>` 上游也不处理（拦掉开标签就足以让它不再吞内容）
    expect(allow.toHtml('形近词 <scriptx> 与闭标签 </script> 结尾\n')).toBe(
      '<p>形近词 <scriptx> 与闭标签 </script> 结尾</p>\n',
    );
  });

  it('不开 tagfilter 时输出逐字节不变（默认处理器的既有行为）', () => {
    const sample = '<title>a</title>\n<xmp>b</xmp>\n<strong>c</strong>\n';
    // 同一口径（原始 HTML 放行 + 不消毒）下，关掉 tagfilter 必须与「不带 gfm」完全一致
    expect(
      createProcessor({
        plugins: gfm({ tagfilter: false }),
        html: 'allow',
        sanitize: false,
      }).toHtml(sample),
    ).toBe(plain.toHtml(sample));
    expect(plain.toHtml(sample)).toBe(sample);
    // 转义模式下内核本来就把 `<` 转义了，tagfilter 不得再加一层变成 `&amp;lt;`。
    // `<title>` 开的是 CommonMark 类型 1 的 HTML 块：整块原样输出，不套 <p>。
    const escaped = createProcessor({ plugins: gfm() });
    expect(escaped.toHtml('<title>a</title>\n')).toBe('&lt;title&gt;a&lt;/title&gt;\n');
  });
});

describe('GFM 自动链接边界', () => {
  it('紧贴字母的协议前缀不生成链接', () => {
    expect(html('xhttps://example.com\n')).toBe('<p>xhttps://example.com</p>\n');
  });

  it('标题里的裸链接也会自动链接', () => {
    expect(html('# 见 https://example.com\n')).toContain('<h1>见 <a href="https://example.com">');
  });

  // 下面几组对应 GFM 规范例 #625 / #626 / #628 / #631
  it('未配对的右括号只在末尾才剥，括号内部保留（GFM 例 #625）', () => {
    expect(html('www.google.com/search?q=(business))+ok\n')).toBe(
      '<p><a href="http://www.google.com/search?q=(business))+ok">www.google.com/search?q=(business))+ok</a></p>\n',
    );
    // 被外层括号包住时，剥掉的只有最外面那个
    expect(html('(Visit https://encrypted.google.com/search?q=Markup+(business))\n')).toBe(
      '<p>(Visit <a href="https://encrypted.google.com/search?q=Markup+(business)">https://encrypted.google.com/search?q=Markup+(business)</a>)</p>\n',
    );
  });

  it('URL 后紧跟实体引用形态时断在 & 之前（GFM 例 #626）', () => {
    expect(html('www.google.com/search?q=commonmark&hl;\n')).toBe(
      '<p><a href="http://www.google.com/search?q=commonmark">www.google.com/search?q=commonmark</a>&amp;hl;</p>\n',
    );
    // 没有分号就不是实体引用，整串照旧成链
    expect(html('www.google.com/search?q=commonmark&hl=en\n')).toContain(
      'href="http://www.google.com/search?q=commonmark&amp;hl=en"',
    );
  });

  it('ftp 裸链成链，且与消毒白名单一致（GFM 例 #628）', () => {
    expect(html('Anonymous FTP is available at ftp://foo.bar.baz.\n')).toBe(
      '<p>Anonymous FTP is available at <a href="ftp://foo.bar.baz">ftp://foo.bar.baz</a>.</p>\n',
    );
  });

  it('带显式协议的主机名不要求含点；www 形态仍要求（GFM 例 #628）', () => {
    expect(html('见 http://localhost:3000/api\n')).toContain(
      'href="http://localhost:3000/api">http://localhost:3000/api',
    );
    expect(html('见 http://inlines\n')).toContain('href="http://inlines"');
    expect(html('见 http://myserver/docs\n')).toContain('href="http://myserver/docs"');
    // www. 形态仍然要求主机名含点，避免把 www 打头的普通词误判成链接
    expect(html('www.example\n')).toBe('<p>www.example</p>\n');
    expect(html('www.example.com\n')).toContain('href="http://www.example.com"');
  });

  it('邮箱尾随 - 或 _ 时整条不成链（GFM 例 #631）', () => {
    expect(html('a.b-c_d@a.b-\n')).toBe('<p>a.b-c_d@a.b-</p>\n');
    expect(html('a.b-c_d@a.b_\n')).toBe('<p>a.b-c_d@a.b_</p>\n');
    // 尾随句号仍是"标点不算进 URL"，链接保留
    expect(html('a.b-c_d@a.b.\n')).toBe('<p><a href="mailto:a.b-c_d@a.b">a.b-c_d@a.b</a>.</p>\n');
  });

  it('预设生成的协议与消毒白名单**双向**一致', () => {
    // 单向断言（只查「生成的 ⊆ 白名单」）抓不到活体反例：`tel` 在白名单里，
    // 但预设永远不生成裸 `tel:` 链接——放行它的只有手写链接这一条路径。
    // 所以这里两个方向都查，并把「白名单有、预设不生成」的协议显式登记出来。
    const samples = [
      '见 http://example.com/a',
      '见 https://example.com/a',
      '见 ftp://example.com/a',
      '见 www.example.com/a',
      '见 mailto:a@b.com',
      '联系 a.b-c_d@b.com',
    ];
    const generated = new Set<string>();
    for (const sample of samples) {
      for (const match of html(`${sample}\n`).matchAll(/href="([A-Za-z][A-Za-z0-9+.-]*):/gu)) {
        generated.add((match[1] ?? '').toLowerCase());
      }
    }
    // 方向一：预设能生成的协议必须都在策略白名单里，否则开消毒时链接被剥空
    for (const protocol of generated) {
      expect(
        DEFAULT_POLICY.allowedProtocols.has(protocol),
        `预设生成了 ${protocol}: 但消毒策略没放行，开消毒时链接会被剥空`,
      ).toBe(true);
    }
    // 方向二：生成集合必须正好等于「AUTOLINK_SCHEMES ∪ www→http ∪ mailto」，
    // 多一个说明冒出了未登记的识别形态，少一个说明某条 scheme 的识别悄悄失效
    // www 形态补出的 http 已在 AUTOLINK_SCHEMES 里，不再重复列
    const expected = new Set<string>([...AUTOLINK_SCHEMES, 'mailto']);
    expect([...generated].sort()).toEqual([...expected].sort());
    // 方向三：白名单减去显式登记的「不生成」项后，必须与生成集合相等
    const notGenerated = ['tel'];
    const whitelisted = [...DEFAULT_POLICY.allowedProtocols]
      .filter((protocol) => !notGenerated.includes(protocol))
      .sort();
    expect(whitelisted).toEqual([...generated].sort());
    // tel 的放行是给手写 [联系](tel:+86…) 链接的，改它属于 sanitize/policy.ts 的决策
    expect(DEFAULT_POLICY.allowedProtocols.has('tel')).toBe(true);
  });
});
