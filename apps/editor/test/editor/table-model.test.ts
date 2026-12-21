import { describe, expect, it } from 'vitest';
import { findTableAt, formatTable } from '../../src/editor/table-model.js';

const TABLE = ['| 名称 | 数量 |', '| :--- | ---: |', '| 苹果 | 3 |', '| 香蕉 | 5 |'].join('\n');

describe('table editing', () => {
  it('定位光标所在表格并拆出单元格与对齐方式', () => {
    const source = `# 标题\n\n${TABLE}\n\n正文`;
    const table = findTableAt(source, source.indexOf('香蕉'));
    expect(table).not.toBeNull();
    expect(table?.rows).toEqual([
      ['名称', '数量'],
      ['苹果', '3'],
      ['香蕉', '5'],
    ]);
    expect(table?.aligns).toEqual(['left', 'right']);
    expect(source.slice(table!.from, table!.to)).toBe(TABLE);
  });

  it('光标不在表格里时返回 null', () => {
    const source = `# 标题\n\n${TABLE}\n\n正文`;
    expect(findTableAt(source, 2)).toBeNull();
    expect(findTableAt(source, source.length - 1)).toBeNull();
  });

  it('重新生成时补齐列数、转义管道并保留对齐', () => {
    const output = formatTable([['a', 'b|c'], ['d']], ['center', 'default']);
    expect(output).toContain('b\\|c');
    expect(output.split('\n')[1]).toBe('| :---: | --- |');
    expect(output.split('\n')).toHaveLength(3);
    expect(output.split('\n')[2]).toContain('| d');
  });

  it('格式结果可以被再次解析', () => {
    const output = formatTable(
      [
        ['x', 'y'],
        ['1', '2'],
      ],
      ['default', 'default'],
    );
    const parsed = findTableAt(output, 0);
    expect(parsed?.rows).toEqual([
      ['x', 'y'],
      ['1', '2'],
    ]);
  });
});
