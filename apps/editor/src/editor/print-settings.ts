import { t } from '../shared/i18n.js';

export type PrintOrientation = 'portrait' | 'landscape';
export type PrintPaperSize = 'a4' | 'a3' | 'a5' | 'b5' | 'letter' | 'legal';
export type PrintMarginPreset = 'default' | 'none' | 'narrow' | 'wide';
export type PrintColorMode = 'color' | 'grayscale';
export type PrintDuplex = 'one-sided' | 'two-sided-long-edge' | 'two-sided-short-edge';

export interface PrintSettings {
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  margins: PrintMarginPreset;
  /** 缩放百分比，10–200 */
  scale: number;
  /** 每张纸打印的页数：1、2、4、6、9、16 */
  pagesPerSide: number;
  /** 已规范化的页码范围，空字符串表示全部页面 */
  pageRanges: string;
  colorMode: PrintColorMode;
  duplex: PrintDuplex;
  collate: boolean;
  backgrounds: boolean;
  headerFooter: boolean;
}

interface PaperSize {
  label: string;
  widthMm: number;
  heightMm: number;
}

const PAPER_SIZES: Record<PrintPaperSize, PaperSize> = {
  a4: { label: 'A4', widthMm: 210, heightMm: 297 },
  a3: { label: 'A3', widthMm: 297, heightMm: 420 },
  a5: { label: 'A5', widthMm: 148, heightMm: 210 },
  b5: { label: 'B5', widthMm: 176, heightMm: 250 },
  letter: { label: 'Letter', widthMm: 215.9, heightMm: 279.4 },
  legal: { label: 'Legal', widthMm: 215.9, heightMm: 355.6 },
};

export const PAGES_PER_SIDE_OPTIONS: readonly number[] = [1, 2, 4, 6, 9, 16];

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  paperSize: 'a4',
  orientation: 'portrait',
  margins: 'default',
  scale: 100,
  pagesPerSide: 1,
  pageRanges: '',
  colorMode: 'color',
  duplex: 'one-sided',
  collate: true,
  backgrounds: true,
  headerFooter: false,
};

export interface PrintMarginsMm {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** 与桌面端打印命令保持一致的页边距预设（毫米） */
export function printMarginsMm(preset: PrintMarginPreset, landscape: boolean): PrintMarginsMm {
  switch (preset) {
    case 'none':
      return { top: 0, right: 0, bottom: 0, left: 0 };
    case 'narrow':
      return { top: 8, right: 8, bottom: 8, left: 8 };
    case 'wide':
      return { top: 25, right: 25, bottom: 25, left: 25 };
    default:
      return landscape
        ? { top: 12, right: 14, bottom: 14, left: 14 }
        : { top: 16, right: 15, bottom: 18, left: 15 };
  }
}

export function isPaperSize(value: string): value is PrintPaperSize {
  return value in PAPER_SIZES;
}

export function isMarginPreset(value: string): value is PrintMarginPreset {
  return value === 'default' || value === 'none' || value === 'narrow' || value === 'wide';
}

export function isColorMode(value: string): value is PrintColorMode {
  return value === 'color' || value === 'grayscale';
}

export function isDuplex(value: string): value is PrintDuplex {
  return (
    value === 'one-sided' || value === 'two-sided-long-edge' || value === 'two-sided-short-edge'
  );
}

/** 与打印预览中设置的 @page 规则保持一致 */
export function printPageRule(settings: PrintSettings): string {
  const paper = PAPER_SIZES[settings.paperSize];
  const margins = printMarginsMm(settings.margins, settings.orientation === 'landscape');
  return `@page { size: ${paper.label} ${settings.orientation}; margin: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm; }`;
}

export function paperLabel(settings: PrintSettings): string {
  const paper = PAPER_SIZES[settings.paperSize].label;
  const orientation = t(settings.orientation === 'landscape' ? '横向' : '纵向');
  return `${paper} · ${orientation}`;
}

/** 打印窗口副标题里的纸张摘要，缩放到非 100% 时附带百分比 */
export function paperSummary(settings: PrintSettings): string {
  const base = paperLabel(settings);
  return settings.scale === 100 ? base : `${base} · ${settings.scale}%`;
}

export type PageRangeResult = { ok: true; value: string } | { ok: false; message: string };

/** 校验并规范化页码范围（如 "1-3, 5" → "1-3,5"）；空字符串表示全部页面 */
export function normalizePageRanges(input: string): PageRangeResult {
  const trimmed = input.trim();
  if (trimmed === '') return { ok: true, value: '' };
  const invalid = (): PageRangeResult => ({
    ok: false,
    message: t('页码范围格式无效，示例：1-3,5'),
  });
  const normalized: string[] = [];
  for (const raw of trimmed.split(/[,，]/u)) {
    const segment = raw.trim();
    if (segment === '') return invalid();
    const match = /^(\d+)(?:\s*[-–—]\s*(\d+))?$/u.exec(segment);
    if (match === null) return invalid();
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
      return invalid();
    }
    normalized.push(start === end ? String(start) : `${start}-${end}`);
  }
  return { ok: true, value: normalized.join(',') };
}
