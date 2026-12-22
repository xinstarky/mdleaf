import { describe, expect, it } from 'vitest';
import { offsetForLine } from '../../src/editor/line-offset.js';

describe('offsetForLine', () => {
  const text = 'first\nsecond\n\nfourth';

  it('returns 0 for the first line', () => {
    expect(offsetForLine(text, 1)).toBe(0);
  });

  it('counts preceding line lengths including newlines', () => {
    expect(offsetForLine(text, 2)).toBe(6);
    expect(offsetForLine(text, 3)).toBe(13);
    expect(offsetForLine(text, 4)).toBe(14);
  });

  it('clamps out-of-range, fractional, and non-finite line numbers', () => {
    expect(offsetForLine(text, 0)).toBe(0);
    expect(offsetForLine(text, -5)).toBe(0);
    expect(offsetForLine(text, 999)).toBe(14);
    expect(offsetForLine(text, 2.9)).toBe(6);
    expect(offsetForLine(text, Number.NaN)).toBe(0);
  });
});
