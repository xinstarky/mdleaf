import { t } from '../shared/i18n.js';

export interface CsvTableOptions {
  header?: boolean;
}

/**
 * RFC 4180 风格 CSV 解析：
 * - 双引号包裹的字段可以包含逗号、换行与转义双引号（"" → "）
 * - 未闭合的引号一直读到文本末尾，不抛错
 * - 字段外空白保持原样，由调用方裁剪
 */
export function parseCsv(text: string): string[][] {
  if (text === '') return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let hasContent = false;
  let index = 0;

  const endRow = (): void => {
    row.push(field);
    rows.push(row);
    row = [];
    field = '';
    hasContent = false;
  };

  while (index < text.length) {
    const char = text[index] ?? '';
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"' && field === '') {
      inQuotes = true;
      hasContent = true;
      index += 1;
      continue;
    }
    if (char === ',') {
      row.push(field);
      field = '';
      hasContent = true;
      index += 1;
      continue;
    }
    if (char === '\r' || char === '\n') {
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
      endRow();
      continue;
    }
    field += char;
    hasContent = true;
    index += 1;
  }

  if (hasContent || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function cleanCell(cell: string): string {
  return cell
    .trim()
    .replace(/\r\n|\r|\n/gu, '<br>')
    .replace(/\|/gu, '\\|');
}

function formatRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

/** 把 CSV 文本转换为紧凑的 GFM Markdown 表格。 */
export function csvToMarkdownTable(text: string, options: CsvTableOptions = {}): string {
  const rows = parseCsv(text);
  while (rows.length > 0 && (rows[rows.length - 1] ?? []).every((cell) => cell.trim() === '')) {
    rows.pop();
  }
  if (rows.length === 0) return '';

  const width = Math.max(...rows.map((row) => row.length));
  if (width === 0) return '';

  const normalized = rows.map((row) => {
    const cells = row.slice(0, width).map(cleanCell);
    while (cells.length < width) cells.push('');
    return cells;
  });

  const useHeader = options.header ?? true;
  let header: string[];
  let body: string[][];
  if (useHeader) {
    header = normalized[0] ?? [];
    body = normalized.slice(1);
  } else {
    header = Array.from({ length: width }, (_, column) => t('列 {n}', { n: column + 1 }));
    body = normalized;
  }

  const separator = `| ${new Array(width).fill('---').join(' | ')} |`;
  return [formatRow(header), separator, ...body.map(formatRow)].join('\n');
}
