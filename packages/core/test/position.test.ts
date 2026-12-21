import type { ParentNode } from '@mdleaf/core';
import { createProcessor, validateTree } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

const processor = createProcessor();

describe('position', () => {
  it('容器前缀计入容器自身，不计入子节点', () => {
    const src = '> foo\n';
    const tree = processor.parse(src);
    const quote = tree.children[0] as ParentNode;
    const paragraph = quote.children[0] as ParentNode;

    expect(quote.position.start.offset).toBe(0);
    expect(paragraph.position.start.offset).toBe(2);
    expect(src.slice(paragraph.position.start.offset, paragraph.position.end.offset)).toBe('foo');
  });

  it('标题内容的位置指向内容本身', () => {
    const src = '# hi\n';
    const tree = processor.parse(src);
    const heading = tree.children[0] as ParentNode;
    const text = heading.children[0]!;

    expect(text.position.start.offset).toBe(2);
    expect(src.slice(text.position.start.offset, text.position.end.offset)).toBe('hi');
  });

  it('offset 永远指向原始源码：CRLF 不做规范化', () => {
    const src = '> a\r\n> b\r\n';
    const tree = processor.parse(src);
    const quote = tree.children[0] as ParentNode;
    const paragraph = quote.children[0] as ParentNode;

    expect(paragraph.position.start.offset).toBe(2);
    expect(paragraph.position.end.offset).toBe(8);
    // 跨行时切片会包含第二行的容器前缀——这正是「offset 指向原始源码」的体现
    expect(src.slice(paragraph.position.start.offset, paragraph.position.end.offset)).toBe(
      'a\r\n> b',
    );

    // 行内节点各自映射回源码
    expect(paragraph.children.map((node) => node.type)).toEqual(['text', 'softBreak', 'text']);
    const [first, lineBreak, second] = paragraph.children;
    expect(src.slice(first!.position.start.offset, first!.position.end.offset)).toBe('a');
    expect(src.slice(lineBreak!.position.start.offset, lineBreak!.position.end.offset)).toBe(
      '\r\n> ',
    );
    expect(src.slice(second!.position.start.offset, second!.position.end.offset)).toBe('b');
  });

  it('行号与列号从 1 开始', () => {
    const tree = processor.parse('a\n\nbb\n');
    const second = tree.children[1]!;
    expect(second.position.start).toEqual({ line: 3, column: 1, offset: 3 });
  });

  it('位置不变量成立', () => {
    const src = [
      '# 标题',
      '',
      '> 引用',
      '> 继续',
      '',
      '- 列表',
      '  - 嵌套',
      '',
      '```js',
      'code',
      '```',
      '',
      '[ref]: /url "title"',
      '',
      '正文',
    ].join('\n');

    expect(validateTree(processor.parse(src))).toEqual([]);
  });
});
