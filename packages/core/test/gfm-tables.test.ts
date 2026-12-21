import type { CodeSpan, ParentNode, Root, Table, Text } from '@mdleaf/core';
import { createProcessor, gfm, validateTree, visit } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

const processor = createProcessor({ plugins: gfm() });
const html = (markdown: string): string => processor.toHtml(markdown);
/** 取文档里的首个表格节点，用来断言分隔行解析出的对齐数组；没有表格就直接失败 */
const tableOf = (markdown: string): Table => {
  const node = processor.parse(markdown).children.find((child) => child.type === 'table');
  if (node === undefined) throw new Error(`未解析出表格：${JSON.stringify(markdown)}`);
  return node as Table;
};

describe('GFM 表格', () => {
  it('基本表格', () => {
    expect(html('| a | b |\n|---|---|\n| c | d |\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>c</td>\n<td>d</td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('对齐方式', () => {
    // GFM 例 #199 / extensions 例 #6 期望 align=；带空格的 style="text-align: …"
    // 只属于非默认开关 --table-prefer-style-attributes 的往返测试，不是规范基线
    expect(html('| a | b | c |\n|:--|--:|:-:|\n| 1 | 2 | 3 |\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th align="left">a</th>\n<th align="right">b</th>\n<th align="center">c</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td align="left">1</td>\n<td align="right">2</td>\n<td align="center">3</td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('开消毒时表格对齐仍然生效', () => {
    // 渲染改成 align= 后，消毒白名单必须同步放行；漏改的话这里会静默丢属性
    const sanitized = createProcessor({ plugins: gfm() }); // sanitize 默认开启
    const output = sanitized.toHtml('| a | b |\n|:--|--:|\n| 1 | 2 |\n');
    expect(output).toContain('<th align="left">a</th>');
    expect(output).toContain('<td align="right">2</td>');
    expect(output).not.toContain('style=');
  });

  it('表格在块级结构开始处断开（GFM 例 #201）', () => {
    expect(html('| abc | def |\n| --- | --- |\n| bar | baz |\n> bar\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>abc</th>\n<th>def</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>bar</td>\n<td>baz</td>\n</tr>\n</tbody>\n</table>\n<blockquote>\n<p>bar</p>\n</blockquote>\n',
    );
    // 对照：GFM 例 #202 的纯文本续行不是块级结构，仍按缺格补空留在表内
    expect(html('| abc | def |\n| --- | --- |\n| bar | baz |\nbar\n\nbar\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>abc</th>\n<th>def</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>bar</td>\n<td>baz</td>\n</tr>\n<tr>\n<td>bar</td>\n<td></td>\n</tr>\n</tbody>\n</table>\n<p>bar</p>\n',
    );
  });

  it('单元格里的转义竖线在行内解析前还原（GFM 例 #200）', () => {
    expect(html('| f\\|oo  |\n| ------ |\n| b `\\|` az |\n| b **\\|** im |\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>f|oo</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>b <code>|</code> az</td>\n</tr>\n<tr>\n<td>b <strong>|</strong> im</td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('还原转义竖线不破坏位置不变量，也不误伤 \\_ 与 \\\\', () => {
    const source = '| a | b |\n| --- | --- |\n| `c\\|d` | x \\_y\\\\ z |\n';
    const tree = processor.parse(source);
    expect(validateTree(tree)).toEqual([]);
    const table = tree.children[0] as ParentNode;
    const body = table.children[1] as ParentNode;
    const codeCell = body.children[0] as ParentNode;
    const code = codeCell.children[0] as CodeSpan;
    expect(code.type).toBe('codeSpan');
    // 反斜杠在行内解析前就还原了，所以 code span 的字面量是最终文本
    expect(code.value).toBe('c|d');
    // 位置仍指回真实源码：删掉一个反斜杠不会让后面的偏移整体错位
    expect(source.slice(code.position.start.offset, code.position.end.offset)).toBe('`c\\|d`');
    // extensions #11 的 \_ 与 \\ 仍走 CommonMark 转义语义，不被还原步骤吃掉
    expect(processor.toHtml('| a |\n| --- |\n| x \\_y\\\\ z |\n')).toContain('<td>x _y\\ z</td>');
  });

  it('首尾竖线可以省略', () => {
    expect(html('a | b\n-- | --\nc | d\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>c</td>\n<td>d</td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('单元格内的转义竖线不切分', () => {
    expect(html('a | b\n-- | --\n\\| | c\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>|</td>\n<td>c</td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('多出的单元格被丢弃，缺少的补空', () => {
    expect(html('a | b\n-- | --\nc | d | e\nf\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>c</td>\n<td>d</td>\n</tr>\n<tr>\n<td>f</td>\n<td></td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('空行结束表格，后面的内容另起块', () => {
    expect(html('| a |\n|---|\n| b |\n\n段落\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>b</td>\n</tr>\n</tbody>\n</table>\n<p>段落</p>\n',
    );
  });

  it('表头之前的段落保留', () => {
    expect(html('前文\na | b\n-- | --\n')).toBe(
      '<p>前文</p>\n<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n',
    );
  });

  it('表格里可以并行内语法', () => {
    expect(html('| a |\n|---|\n| *x* |\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td><em>x</em></td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('引用块内的表格', () => {
    expect(html('> a | b\n> -- | --\n> c | d\n')).toBe(
      '<blockquote>\n<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>c</td>\n<td>d</td>\n</tr>\n</tbody>\n</table>\n</blockquote>\n',
    );
  });

  it('分隔行不合法时整段仍是段落', () => {
    // 竖线起始的第二行不是分隔行，必须整行留在段落里，不能被静默消费
    expect(html('| a | b |\n| x | y |\n')).toBe('<p>| a | b |\n| x | y |</p>\n');
    expect(html('a | b\nx | y\n')).toBe('<p>a | b\nx | y</p>\n');
    expect(html('a | b\n-\n')).toBe('<h2>a | b</h2>\n');
  });

  it('列数与分隔行不一致时不成立', () => {
    expect(html('a | b | c\n-- | --\n')).toBe('<p>a | b | c\n-- | --</p>\n');
  });

  // 以下用例引用 GFM 0.29 §4.10 Tables (extension) 的规范例号
  it('GFM 例 #203：表头与分隔行列数不一致时整段不是表格', () => {
    expect(html('| abc | def |\n| --- |\n| bar |\n')).toBe(
      '<p>| abc | def |\n| --- |\n| bar |</p>\n',
    );
  });

  it('没有分隔行时两行竖线文本保持段落，第二行内容不丢失', () => {
    expect(html('| 姓名 | 年龄 |\n| 张三 | 20 |\n')).toBe(
      '<p>| 姓名 | 年龄 |\n| 张三 | 20 |</p>\n',
    );
    expect(html('| a | b |\n| c | d |\n')).toBe('<p>| a | b |\n| c | d |</p>\n');
    expect(html('| a |\n| b |\n| c |\n')).toBe('<p>| a |\n| b |\n| c |</p>\n');
  });

  it('分隔行单元格里出现连字符与冒号以外的字符时整行判负', () => {
    expect(html('| a | b |\n| ---x | --- |\n')).toBe('<p>| a | b |\n| ---x | --- |</p>\n');
    expect(html('| a | b |\n| 1 | 2 |\n')).toBe('<p>| a | b |\n| 1 | 2 |</p>\n');
    expect(html('| a | b |\n|  |  |\n')).toBe('<p>| a | b |\n|  |  |</p>\n');
  });

  it('只有冒号没有连字符的行不是分隔行', () => {
    expect(html('| a |\n| : |\n')).toBe('<p>| a |\n| : |</p>\n');
    expect(html('| a | b |\n| : | : |\n')).toBe('<p>| a | b |\n| : | : |</p>\n');
  });

  it('合法分隔行矩阵不被误判', () => {
    // GFM 例 #198：无对齐分隔行；单元格对齐为 null
    expect(tableOf('| a | b |\n| --- | --- |\n| c | d |\n').alignments).toEqual([null, null]);
    // 单个连字符也算合法分隔单元格
    expect(tableOf('| a |\n| - |\n').alignments).toEqual([null]);
    // GFM 例 #199：冒号贴边且首尾竖线省略
    expect(tableOf('| abc | defghi |\n:-: | -----------:\nbar | baz\n').alignments).toEqual([
      'center',
      'right',
    ]);
    // GFM 例 #205：只有表头也要成表
    expect(html('| abc | def |\n| --- | --- |\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>abc</th>\n<th>def</th>\n</tr>\n</thead>\n</table>\n',
    );
  });

  it('GFM 例 #204：数据行单元格不足补空、超出丢弃', () => {
    expect(html('| abc | def |\n| --- | --- |\n| bar |\n| bar | baz | boo |\n')).toBe(
      '<table>\n<thead>\n<tr>\n<th>abc</th>\n<th>def</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>bar</td>\n<td></td>\n</tr>\n<tr>\n<td>bar</td>\n<td>baz</td>\n</tr>\n</tbody>\n</table>\n',
    );
  });

  it('AST 上能看到列对齐', () => {
    const tree = processor.parse('| a | b |\n|:--|--:|\n');
    const table = tree.children[0] as Table;
    expect(table.type).toBe('table');
    expect(table.alignments).toEqual(['left', 'right']);
  });

  it('单元格位置回指源码', () => {
    const src = '| a | b |\n|---|---|\n| c | d |\n';
    const tree = processor.parse(src);
    const table = tree.children[0] as ParentNode;
    const head = table.children[0] as ParentNode;
    const cell = head.children[0] as ParentNode;
    expect((cell.children[0] as Text).value).toBe('a');
    expect(
      src.slice(cell.children[0]!.position.start.offset, cell.children[0]!.position.end.offset),
    ).toBe('a');
  });

  it('关掉开关后保持普通段落', () => {
    const plain = createProcessor();
    expect(plain.toHtml('| a |\n|---|\n')).toBe('<p>| a |\n|---|</p>\n');
  });
});

/* ---------------- 单元格转义竖线的源码覆盖（S4c 必修1） ---------------- */

interface Positioned {
  readonly children?: Positioned[];
  readonly position?: {
    readonly start: { readonly offset: number };
    readonly end: { readonly offset: number };
  };
}

/** 把某节点的全部后端子节点区间铺到 covered 上（格子自身的 range 不算覆盖） */
function markCoverage(node: Positioned, covered: Set<number>): void {
  const at = node.position;
  if (at !== undefined) for (let i = at.start.offset; i < at.end.offset; i++) covered.add(i);
  for (const child of node.children ?? []) markCoverage(child, covered);
}

/**
 * 返回「落在格子里、但不属于格子任何后端子节点」的源码下标。
 *
 * 还原 `\|` 时如果只删反斜杠不管位置，被删掉的那个字符就会出现在这里——
 * 预览↔源码映射（高亮、点击定位）依赖「块内每个源码字符都能归属到某个节点」，
 * 空洞会让反斜杠在两个方向上错位一格。
 */
function uncoveredInCells(src: string, tree: Root): string[] {
  const gaps: string[] = [];
  visit(tree, (node) => {
    if (node.type !== 'tableCell') return;
    const cell = node as unknown as Positioned;
    const covered = new Set<number>();
    for (const child of cell.children ?? []) markCoverage(child, covered);
    const at = cell.position;
    if (at === undefined) return;
    for (let i = at.start.offset; i < at.end.offset; i++) {
      if (!covered.has(i)) gaps.push(`${i}:${JSON.stringify(src.slice(i, i + 1))}`);
    }
  });
  return gaps;
}

/** 取首个格子的首个后端子节点及其源码切片，用来对比段落与表格的同一转义序列 */
function firstCellSlice(src: string): { readonly slice: string; readonly start: number } {
  const tree = processor.parse(src);
  const table = tree.children.find((child) => child.type === 'table') as ParentNode;
  const row = table.children[table.children.length - 1] as ParentNode;
  const cell = row.children[0] as ParentNode;
  const child = cell.children[0] as Text;
  return {
    slice: src.slice(child.position.start.offset, child.position.end.offset),
    start: child.position.start.offset,
  };
}

function firstParagraphSlice(src: string): { readonly slice: string; readonly start: number } {
  const tree = processor.parse(src);
  const paragraph = tree.children[0] as ParentNode;
  const child = paragraph.children[0] as Text;
  return {
    slice: src.slice(child.position.start.offset, child.position.end.offset),
    start: child.position.start.offset,
  };
}

describe('GFM 表格单元格转义竖线的位置覆盖', () => {
  const forms: [string, string][] = [
    ['格首 \\|', '| a |\n| - |\n| \\|x |\n'],
    ['整格只有 \\|', '| a |\n| - |\n| \\| |\n'],
    ['格尾 \\|', '| a |\n| - |\n| x \\|\n'],
    ['末行贴文档结尾', '| a |\n| - |\n| \\|'],
    ['多格多行混排', '| a | b |\n| - | - |\n| \\|u | v\\| |\n| \\| |\n'],
    ['代码 span 内的 \\|', '| a |\n| - |\n| `c\\|d` |\n'],
  ];

  it.each(forms)('%s：格子内不存在无归属源码字符', (_label, src) => {
    expect(uncoveredInCells(src, processor.parse(src))).toEqual([]);
  });

  it('反斜杠归属与段落一致：同一个 \\| 在两处覆盖同样的源码区间', () => {
    // 段落：CommonMark 转义语义下反斜杠是节点区间的一部分
    expect(firstParagraphSlice('a\\|b\n')).toEqual({ slice: 'a\\|b', start: 0 });
    // 表格：还原只改文本，不该把反斜杠挤出节点区间
    expect(firstCellSlice('| a |\n| - |\n| \\|x |\n')).toEqual({ slice: '\\|x', start: 14 });
  });

  it('空洞修复后 validateTree 仍通过，且渲染结果不变', () => {
    const src = '| a | b |\n| - | - |\n| \\|x | y\\| |\n';
    const tree = processor.parse(src);
    expect(validateTree(tree)).toEqual([]);
    expect(uncoveredInCells(src, tree)).toEqual([]);
    expect(processor.toHtml(src)).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>|x</td>\n<td>y|</td>\n</tr>\n</tbody>\n</table>\n',
    );
  });
});

describe('GFM 任务列表渲染', () => {
  it('复选框在列表项内容之前', () => {
    expect(html('- [x] a\n- [ ] b\n')).toBe(
      '<ul>\n<li><input type="checkbox" checked disabled /> a</li>\n<li><input type="checkbox" disabled /> b</li>\n</ul>\n',
    );
  });

  it('松散列表里的任务项', () => {
    expect(html('- [x] a\n\n- b\n')).toBe(
      '<ul>\n<li>\n<input type="checkbox" checked disabled />\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n',
    );
  });

  it('关闭开关后标记保持字面', () => {
    const plain = createProcessor();
    expect(plain.toHtml('- [x] a\n')).toBe('<ul>\n<li>[x] a</li>\n</ul>\n');
  });
});

describe('GFM 表格与缩进代码块', () => {
  it('4 空格缩进的分隔线不会被当成表格', () => {
    const output = html('Foo\n    ---\n');
    expect(output).not.toContain('<table>');
    expect(output).toBe('<p>Foo\n---</p>\n');
  });
});
