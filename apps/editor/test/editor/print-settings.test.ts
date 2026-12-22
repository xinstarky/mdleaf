import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRINT_SETTINGS,
  normalizePageRanges,
  paperLabel,
  paperSummary,
  printMarginsMm,
  printPageRule,
} from '../../src/editor/print-settings.js';

describe('print-settings', () => {
  it('默认 A4 纵向页面规则与页边距保持一致', () => {
    expect(paperLabel(DEFAULT_PRINT_SETTINGS)).toBe('A4 · 纵向');
    expect(paperSummary(DEFAULT_PRINT_SETTINGS)).toBe('A4 · 纵向');
    expect(printMarginsMm('default', false)).toEqual({ top: 16, right: 15, bottom: 18, left: 15 });
    expect(printMarginsMm('default', true)).toEqual({ top: 12, right: 14, bottom: 14, left: 14 });
    expect(printPageRule(DEFAULT_PRINT_SETTINGS)).toBe(
      '@page { size: A4 portrait; margin: 16mm 15mm 18mm 15mm; }',
    );
  });

  it('支持纸张大小、横向、页边距预设与缩放摘要', () => {
    expect(
      printPageRule({
        ...DEFAULT_PRINT_SETTINGS,
        paperSize: 'letter',
        orientation: 'landscape',
        margins: 'narrow',
      }),
    ).toBe('@page { size: Letter landscape; margin: 8mm 8mm 8mm 8mm; }');
    expect(printMarginsMm('none', false)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(printMarginsMm('wide', false)).toEqual({ top: 25, right: 25, bottom: 25, left: 25 });
    expect(
      paperSummary({
        ...DEFAULT_PRINT_SETTINGS,
        paperSize: 'a3',
        orientation: 'landscape',
        scale: 80,
      }),
    ).toBe('A3 · 横向 · 80%');
  });

  it('规范化页码范围并拒绝无效输入', () => {
    expect(normalizePageRanges('')).toEqual({ ok: true, value: '' });
    expect(normalizePageRanges(' 1-3, 5 ')).toEqual({ ok: true, value: '1-3,5' });
    expect(normalizePageRanges('2, 2, 4–4')).toEqual({ ok: true, value: '2,2,4' });
    expect(normalizePageRanges('1，4-6')).toEqual({ ok: true, value: '1,4-6' });

    for (const bad of ['0', '3-1', '1-', '-3', 'a', '1,,2', '1-2-3']) {
      const result = normalizePageRanges(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toBe('页码范围格式无效，示例：1-3,5');
    }
  });
});
