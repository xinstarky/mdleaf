import { describe, expect, it } from 'vitest';
import { splitLines } from '../src/source/lines.js';

describe('splitLines', () => {
  it('空源码不产生行', () => {
    expect(splitLines('')).toEqual([]);
  });

  it('以行结束符结尾时不产生多余的空行', () => {
    expect(splitLines('a\n').map((line) => line.text)).toEqual(['a']);
    expect(splitLines('a\r\n').map((line) => line.text)).toEqual(['a']);
  });

  it('保留原始 offset：CRLF 占 2 个 code unit', () => {
    const src = 'a\r\nbb\nccc';
    const lines = splitLines(src);
    expect(lines.map((line) => [line.start, line.end, line.eolLength])).toEqual([
      [0, 1, 2],
      [3, 5, 1],
      [6, 9, 0],
    ]);
    expect(lines.map((line) => src.slice(line.start, line.end))).toEqual(['a', 'bb', 'ccc']);
  });

  it('单独 CR 也是行结束符', () => {
    const lines = splitLines('a\rb');
    expect(lines.map((line) => line.text)).toEqual(['a', 'b']);
    expect(lines[1]!.start).toBe(2);
  });

  it('缩进按列计算：Tab 展开到 4 的倍数', () => {
    const [line] = splitLines('\t\tfoo');
    expect(line!.indent).toBe(8);
    expect(line!.nextNonSpace).toBe(2);
    expect(line!.nextNonSpaceOffset).toBe(2);
  });

  it('空格与 Tab 混合时的列数', () => {
    const [line] = splitLines('  \tfoo');
    expect(line!.indent).toBe(4);
  });

  it('只含空白的行是空行', () => {
    const lines = splitLines('a\n   \t\nb');
    expect(lines.map((line) => line.blank)).toEqual([false, true, false]);
  });

  it('行号从 1 开始', () => {
    expect(splitLines('a\nb').map((line) => line.number)).toEqual([1, 2]);
  });
});
