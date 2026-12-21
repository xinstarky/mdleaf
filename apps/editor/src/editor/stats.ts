import { t } from '../shared/i18n.js';

const CJK_PATTERN = /[㐀-鿿豈-﫿぀-ヿ가-힯]/gu;
const LATIN_PATTERN = /[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)*/gu;

export interface TextStats {
  words: number;
  chars: number;
  lines: number;
}

export interface TaskProgress {
  done: number;
  total: number;
}

const TASK_ITEM_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/u;
const FENCE_OPEN_PATTERN = /^\s*(`{3,}|~{3,})/u;
const FENCE_CLOSE_PATTERN = /^\s*(`{3,}|~{3,})\s*$/u;

/** 统计任务列表完成进度；围栏代码块内的内容不计入。 */
export function countTaskProgress(markdown: string): TaskProgress {
  let done = 0;
  let total = 0;
  let fenceChar: string | null = null;
  let fenceLength = 0;
  for (const line of markdown.split(/\r\n|\n|\r/u)) {
    if (fenceChar !== null) {
      const close = FENCE_CLOSE_PATTERN.exec(line);
      if (close !== null) {
        const marker = close[1] ?? '';
        if (marker[0] === fenceChar && marker.length >= fenceLength) {
          fenceChar = null;
          fenceLength = 0;
        }
      }
      continue;
    }
    const open = FENCE_OPEN_PATTERN.exec(line);
    if (open !== null) {
      const marker = open[1] ?? '';
      fenceChar = marker[0] ?? null;
      fenceLength = marker.length;
      continue;
    }
    const item = TASK_ITEM_PATTERN.exec(line);
    if (item === null) continue;
    total += 1;
    const mark = item[1];
    if (mark === 'x' || mark === 'X') done += 1;
  }
  return { done, total };
}

/** 中日韩字符逐字计数，拉丁文按词计数；空文档也算一行。 */
export function countStats(value: string): TextStats {
  const cjk = value.match(CJK_PATTERN)?.length ?? 0;
  const latin = value.replace(CJK_PATTERN, ' ').match(LATIN_PATTERN)?.length ?? 0;
  return {
    words: cjk + latin,
    chars: value.length,
    lines: value === '' ? 1 : value.split('\n').length,
  };
}

export function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN');
}

/** 只用 \n 统计，再减去 \r\n 的数量，避免 CRLF 被算成两行。 */
export function eolKind(value: string): string {
  const crlf = (value.match(/\r\n/gu) ?? []).length;
  const lf = (value.match(/\n/gu) ?? []).length - crlf;
  return crlf > 0 && lf > 0 ? t('混合') : crlf > 0 ? 'CRLF' : 'LF';
}
