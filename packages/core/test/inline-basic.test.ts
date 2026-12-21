import { createProcessor } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

const processor = createProcessor();
const html = (markdown: string): string => processor.toHtml(markdown);

describe('行内：转义与实体', () => {
  it('反斜杠转义 ASCII 标点', () => {
    expect(html('a \\*b\\* c\n')).toBe('<p>a *b* c</p>\n');
    expect(html('\\\\\n')).toBe('<p>\\</p>\n');
  });

  it('文本中的单引号不转义', () => {
    expect(html("it's\n")).toBe("<p>it's</p>\n");
    expect(html("\\'\n")).toBe("<p>'</p>\n");
  });

  it('反斜杠后跟普通字符时按字面输出', () => {
    expect(html('a \\b\n')).toBe('<p>a \\b</p>\n');
  });

  it('数字字符引用', () => {
    expect(html('&#35;\n')).toBe('<p>#</p>\n');
    expect(html('&#1234;\n')).toBe('<p>Ӓ</p>\n');
    expect(html('&#X22;\n')).toBe('<p>&quot;</p>\n');
  });

  it('非法数字字符引用替换为 U+FFFD', () => {
    expect(html('&#0;\n')).toBe('<p>\uFFFD</p>\n');
    expect(html('&#x110000;\n')).toBe('<p>\uFFFD</p>\n');
    expect(html('&#xD800;\n')).toBe('<p>\uFFFD</p>\n');
  });

  it('位数超限或格式不对时保持原样', () => {
    expect(html('&#87654321;\n')).toBe('<p>&amp;#87654321;</p>\n');
    expect(html('&#abcdef0;\n')).toBe('<p>&amp;#abcdef0;</p>\n');
  });

  // CommonMark §2.5：十进制字符引用是 `&#` + 1–7 位数字 + `;`，十六进制是 1–6 位。
  // 位数是文法的一部分，不是「先解析再判值域」，所以带前导零的 8 位数按字面输出。
  it('数字位数超出文法上限时按字面输出', () => {
    expect(html('&#01114111;\n')).toBe('<p>&amp;#01114111;</p>\n');
    expect(html('&#999999999;\n')).toBe('<p>&amp;#999999999;</p>\n');
    expect(html('&#x0000041;\n')).toBe('<p>&amp;#x0000041;</p>\n');
  });

  it('上限内的位数与前导零按值域解码', () => {
    expect(html('&#1114111;\n')).toBe('<p>\u{10ffff}</p>\n');
    expect(html('&#0114111;\n')).toBe('<p>\u{1bdbf}</p>\n');
    expect(html('&#0000035;\n')).toBe('<p>#</p>\n');
    expect(html('&#x000041;\n')).toBe('<p>A</p>\n');
    expect(html('&#x10FFFF;\n')).toBe('<p>\u{10ffff}</p>\n');
  });

  it('命名实体', () => {
    expect(html('&amp;\n')).toBe('<p>&amp;</p>\n');
    expect(html('&copy;\n')).toBe('<p>©</p>\n');
    expect(html('&nbsp;\n')).toBe('<p> </p>\n');
  });

  it('未知命名实体按字面输出', () => {
    expect(html('&MadeUpEntity;\n')).toBe('<p>&amp;MadeUpEntity;</p>\n');
    expect(html('&amp\n')).toBe('<p>&amp;amp</p>\n');
  });

  it('实体不完整时保持原样', () => {
    expect(html('a & b\n')).toBe('<p>a &amp; b</p>\n');
    expect(html('&#;\n')).toBe('<p>&amp;#;</p>\n');
    expect(html('&nbsp\n')).toBe('<p>&amp;nbsp</p>\n');
  });
});

describe('行内：代码 span', () => {
  it('基本代码 span', () => {
    expect(html('`code`\n')).toBe('<p><code>code</code></p>\n');
    expect(html('a `b` c\n')).toBe('<p>a <code>b</code> c</p>\n');
  });

  it('闭合反引号长度必须相等', () => {
    expect(html('`` a ` b ``\n')).toBe('<p><code>a ` b</code></p>\n');
    expect(html('`a``b`\n')).toBe('<p><code>a``b</code></p>\n');
  });

  it('内容首尾各剥一个空格', () => {
    expect(html('` a `\n')).toBe('<p><code>a</code></p>\n');
    // 内容全是空格时不剥
    expect(html('`  `\n')).toBe('<p><code>  </code></p>\n');
    expect(html('` `\n')).toBe('<p><code> </code></p>\n');
  });

  it('内容中的换行变成空格', () => {
    expect(html('`a\nb`\n')).toBe('<p><code>a b</code></p>\n');
  });

  it('未闭合的反引号按字面输出', () => {
    expect(html('`a\n')).toBe('<p>`a</p>\n');
    expect(html('``a`\n')).toBe('<p>``a`</p>\n');
  });

  it('代码 span 内的内容不再解析', () => {
    expect(html('`*a*`\n')).toBe('<p><code>*a*</code></p>\n');
    expect(html('`[a](b)`\n')).toBe('<p><code>[a](b)</code></p>\n');
  });

  it('代码 span 内的 HTML 被转义', () => {
    expect(html('`<a>`\n')).toBe('<p><code>&lt;a&gt;</code></p>\n');
  });
});

describe('行内：换行', () => {
  it('软换行保留为换行符', () => {
    expect(html('a\nb\n')).toBe('<p>a\nb</p>\n');
  });

  it('行尾两个空格是硬换行', () => {
    expect(html('a  \nb\n')).toBe('<p>a<br />\nb</p>\n');
  });

  it('行尾一个空格不是硬换行，但空格被剥掉', () => {
    expect(html('a \nb\n')).toBe('<p>a\nb</p>\n');
  });

  it('行尾反斜杠是硬换行', () => {
    expect(html('a\\\nb\n')).toBe('<p>a<br />\nb</p>\n');
  });

  it('硬换行的空格被剥掉', () => {
    expect(html('a   \nb\n')).toBe('<p>a<br />\nb</p>\n');
  });

  it('块尾的空格被剥掉，不产生换行', () => {
    expect(html('a  \n')).toBe('<p>a</p>\n');
    expect(html('a\\\n')).toBe('<p>a\\</p>\n');
  });
});
