import { describe, expect, it } from 'vitest';
import { editRange } from '../src/diff.js';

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
