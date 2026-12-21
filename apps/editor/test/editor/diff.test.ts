import { describe, expect, it } from 'vitest';
import { type DiffLine, diffLines, editRange } from '../../src/editor/diff.js';

/** 用 editRange 还原的区间重放一次编辑，必须能拼出新文档 */
function replay(previous: string, next: string): string {
  const { start, oldEnd } = editRange(previous, next);
  return `${previous.slice(0, start)}${next.slice(start, next.length - (previous.length - oldEnd))}${previous.slice(oldEnd)}`;
}

describe('编辑区间推导', () => {
  it('中间插入', () => {
    expect(editRange('abcdef', 'abcXYdef')).toEqual({ start: 3, oldEnd: 3 });
  });

  it('删除一段', () => {
    expect(editRange('abcdef', 'abef')).toEqual({ start: 2, oldEnd: 4 });
  });

  it('替换', () => {
    expect(editRange('abc123def', 'abc456def')).toEqual({ start: 3, oldEnd: 6 });
  });

  it('末尾追加', () => {
    expect(editRange('abc', 'abcd')).toEqual({ start: 3, oldEnd: 3 });
  });

  it('没有变化时区间为空', () => {
    expect(editRange('abc', 'abc')).toEqual({ start: 3, oldEnd: 3 });
  });

  it('整篇替换', () => {
    expect(editRange('aaa', 'bbb')).toEqual({ start: 0, oldEnd: 3 });
  });

  it('重复字符的边界不会算错', () => {
    expect(replay('a\n\nb', 'a\n\n\nb')).toBe('a\n\n\nb');
    expect(replay('aaaa', 'aa')).toBe('aa');
    expect(replay('x', 'xx')).toBe('xx');
    expect(replay('改改改', '改')).toBe('改');
  });

  it('随机文档的区间都能重放', () => {
    let state = 12345 >>> 0;
    const rand = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    const alphabet = 'abc\n >-#`[]';
    for (let round = 0; round < 400; round++) {
      const previous = Array.from({ length: 1 + Math.floor(rand() * 40) }, () =>
        alphabet.charAt(Math.floor(rand() * alphabet.length)),
      ).join('');
      const next = Array.from({ length: 1 + Math.floor(rand() * 40) }, () =>
        alphabet.charAt(Math.floor(rand() * alphabet.length)),
      ).join('');
      expect(replay(previous, next)).toBe(next);
    }
  });
});

function expectValidLines(lines: DiffLine[]): void {
  for (const line of lines) {
    expect(line.segments.length).toBeGreaterThan(0);
    for (const segment of line.segments) {
      expect(['same', 'add', 'del']).toContain(segment.type);
    }
  }
}

describe('diffLines', () => {
  it('相同文本全部为 same', () => {
    const lines = diffLines('第一行\n第二行', '第一行\n第二行');
    expect(lines).toEqual([
      { type: 'same', segments: [{ type: 'same', text: '第一行' }] },
      { type: 'same', segments: [{ type: 'same', text: '第二行' }] },
    ]);
    expectValidLines(lines);
  });

  it('新增与删除行', () => {
    const added = diffLines('a\nb', 'a\nb\nc');
    expect(added.map((line) => line.type)).toEqual(['same', 'same', 'add']);
    expect(added[2]?.segments).toEqual([{ type: 'add', text: 'c' }]);

    const deleted = diffLines('a\nb\nc', 'a\nc');
    expect(deleted.map((line) => line.type)).toEqual(['same', 'del', 'same']);
    expect(deleted[1]?.segments).toEqual([{ type: 'del', text: 'b' }]);
    expectValidLines(deleted);
  });

  it('修改行生成词级 add/del 片段并合并相邻同类型', () => {
    const lines = diffLines('hello world', 'hello there');
    expect(lines.map((line) => line.type)).toEqual(['del', 'add']);
    expect(lines[0]).toEqual({
      type: 'del',
      segments: [
        { type: 'same', text: 'hello ' },
        { type: 'del', text: 'world' },
      ],
    });
    expect(lines[1]).toEqual({
      type: 'add',
      segments: [
        { type: 'same', text: 'hello ' },
        { type: 'add', text: 'there' },
      ],
    });

    const chinese = diffLines('你好世界', '你好朋友');
    expect(chinese[0]?.segments).toEqual([
      { type: 'same', text: '你好' },
      { type: 'del', text: '世界' },
    ]);
    expect(chinese[1]?.segments).toEqual([
      { type: 'same', text: '你好' },
      { type: 'add', text: '朋友' },
    ]);
    expectValidLines(chinese);
  });

  it('数量不等的替换区块只配对前 min 行，其余整行单段', () => {
    const lines = diffLines('old one\nold two\nold three', 'new one');
    expect(lines.map((line) => line.type)).toEqual(['del', 'del', 'del', 'add']);
    expect(lines[0]?.segments.some((segment) => segment.type === 'del')).toBe(true);
    expect(lines[1]?.segments).toEqual([{ type: 'del', text: 'old two' }]);
    expect(lines[2]?.segments).toEqual([{ type: 'del', text: 'old three' }]);
    expect(lines[3]?.segments.some((segment) => segment.type === 'add')).toBe(true);
    expectValidLines(lines);
  });

  it('空文本不抛错且每行 segments 非空', () => {
    expectValidLines(diffLines('', ''));
    expectValidLines(diffLines('', 'new'));
    expectValidLines(diffLines('old', ''));
    expectValidLines(diffLines('\n', ''));
    const fromEmpty = diffLines('', 'new');
    expect(fromEmpty.some((line) => line.type === 'add')).toBe(true);
    const toEmpty = diffLines('old', '');
    expect(toEmpty.some((line) => line.type === 'del')).toBe(true);
  });

  it('大文本走公共前后缀降级路径', () => {
    const lines = Array.from({ length: 1001 }, (_, index) => `same-${index}`);
    const previous = [...lines, 'old-tail'].join('\n');
    const next = [...lines, 'new-tail'].join('\n');
    const result = diffLines(previous, next);
    expect(result).toHaveLength(1003);
    expect(result.slice(0, 1001).every((line) => line.type === 'same')).toBe(true);
    expect(result[1001]?.type).toBe('del');
    expect(result[1001]?.segments.map((segment) => segment.text).join('')).toBe('old-tail');
    expect(result[1002]?.type).toBe('add');
    expect(result[1002]?.segments.map((segment) => segment.text).join('')).toBe('new-tail');
  });
});
