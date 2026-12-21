import { describe, expect, it } from 'vitest';
import { csvToMarkdownTable, parseCsv } from '../../src/editor/csv-table.js';

describe('csv-table', () => {
  it('解析普通 CSV 与 CRLF', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\r1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('支持引号内的逗号、换行与转义双引号', () => {
    expect(parseCsv('"a,b",c\n"line1\nline2","say ""hi"""')).toEqual([
      ['a,b', 'c'],
      ['line1\nline2', 'say "hi"'],
    ]);
    expect(parseCsv('"a\r\nb",c')).toEqual([['a\r\nb', 'c']]);
  });

  it('未闭合引号读到末尾不抛错', () => {
    expect(parseCsv('a,"b,c\nd')).toEqual([['a', 'b,c\nd']]);
  });

  it('空文本返回空数组', () => {
    expect(parseCsv('')).toEqual([]);
  });

  it('转换成 GFM 表格', () => {
    expect(csvToMarkdownTable('name,age\nAlice,30\nBob,25')).toBe(
      ['| name | age |', '| --- | --- |', '| Alice | 30 |', '| Bob | 25 |'].join('\n'),
    );
  });

  it('带引号逗号、换行与转义引号在单元格中正确清洗', () => {
    expect(csvToMarkdownTable('title,note\n"Hello, world","line1\nline2"\n"a ""b""","x|y"')).toBe(
      [
        '| title | note |',
        '| --- | --- |',
        '| Hello, world | line1<br>line2 |',
        '| a "b" | x\\|y |',
      ].join('\n'),
    );
  });

  it('不均匀列数补空并去掉末尾空白行', () => {
    expect(csvToMarkdownTable('a,b,c\n1\n2,3\n   ,  \n')).toBe(
      ['| a | b | c |', '| --- | --- | --- |', '| 1 |  |  |', '| 2 | 3 |  |'].join('\n'),
    );
  });

  it('管道符转义与空单元格输出为空白', () => {
    expect(csvToMarkdownTable('h1,h2\n a|b , ')).toBe(
      ['| h1 | h2 |', '| --- | --- |', '| a\\|b |  |'].join('\n'),
    );
  });

  it('空文本与纯空行返回空字符串', () => {
    expect(csvToMarkdownTable('')).toBe('');
    expect(csvToMarkdownTable('\n\n')).toBe('');
    expect(csvToMarkdownTable('   \n  ')).toBe('');
  });

  it('header: false 时生成列名并把所有行作为数据', () => {
    expect(csvToMarkdownTable('1,2\n3,4', { header: false })).toBe(
      ['| 列 1 | 列 2 |', '| --- | --- |', '| 1 | 2 |', '| 3 | 4 |'].join('\n'),
    );
    expect(csvToMarkdownTable('a,b,c', { header: false })).toBe(
      ['| 列 1 | 列 2 | 列 3 |', '| --- | --- | --- |', '| a | b | c |'].join('\n'),
    );
  });

  it('单列与单行', () => {
    expect(csvToMarkdownTable('a\nb')).toBe(['| a |', '| --- |', '| b |'].join('\n'));
    expect(csvToMarkdownTable('a,b')).toBe(['| a | b |', '| --- | --- |'].join('\n'));
  });

  it('未闭合引号不崩溃', () => {
    expect(csvToMarkdownTable('a,b\n"unterminated, value')).toBe(
      ['| a | b |', '| --- | --- |', '| unterminated, value |  |'].join('\n'),
    );
  });
});
