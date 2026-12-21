import { describe, expect, it } from 'vitest';
import { countStats, countTaskProgress, eolKind, formatNumber } from '../../src/editor/stats.js';

describe('stats', () => {
  it('空文档也算一行', () => {
    expect(countStats('')).toEqual({ words: 0, chars: 0, lines: 1 });
  });

  it('中日韩字符逐字计数，拉丁文按词计数', () => {
    expect(countStats('你好，world')).toEqual({ words: 3, chars: 8, lines: 1 });
  });

  it('缩略词和连字符视为一个词', () => {
    expect(countStats("don't stop-me").words).toBe(2);
  });

  it('按换行统计行数', () => {
    expect(countStats('a\nb').lines).toBe(2);
    expect(countStats('a\r\nb').lines).toBe(2);
  });

  it('数字使用中文区域格式', () => {
    expect(formatNumber(1234)).toBe('1,234');
  });

  it('区分 LF / CRLF / 混合换行', () => {
    expect(eolKind('')).toBe('LF');
    expect(eolKind('a\nb')).toBe('LF');
    expect(eolKind('a\r\nb')).toBe('CRLF');
    expect(eolKind('a\r\nb\nc')).toBe('混合');
  });

  it('统计任务清单完成进度', () => {
    expect(countTaskProgress('- [ ] a\n- [x] b\n- [ ] c')).toEqual({ done: 1, total: 3 });
    expect(countTaskProgress('* [x] a\n+ [X] b\n1. [ ] c\n2) [x] d')).toEqual({
      done: 3,
      total: 4,
    });
    expect(countTaskProgress('  - [x] 缩进\n    1. [ ] 有序')).toEqual({ done: 1, total: 2 });
  });

  it('任务清单大小写 X 与 CRLF 都正确统计', () => {
    expect(countTaskProgress('- [X] a\r\n- [x] b\r\n- [ ] c')).toEqual({ done: 2, total: 3 });
  });

  it('围栏代码块内与未闭合围栏内的任务不计入', () => {
    const source = [
      '- [x] 外部',
      '```md',
      '- [ ] 代码块内',
      '- [x] 也不算',
      '```',
      '~~~',
      '- [ ] 波浪线内',
      '~~~',
      '  ````js',
      '  - [x] 四个反引号内',
      '  ```',
      '  - [x] 仍未闭合',
      '  ````',
      '- [ ] 末尾',
    ].join('\n');
    expect(countTaskProgress(source)).toEqual({ done: 1, total: 2 });
    expect(countTaskProgress('- [x] 外部\n```\n- [ ] 未闭合')).toEqual({ done: 1, total: 1 });
  });

  it('没有任务时返回零', () => {
    expect(countTaskProgress('')).toEqual({ done: 0, total: 0 });
    expect(countTaskProgress('# 标题\n\n普通段落\n- 普通列表')).toEqual({ done: 0, total: 0 });
  });
});
