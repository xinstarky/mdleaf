/** GFM 表格的可视化编辑：定位、拆分、重新对齐输出，全部是纯函数，便于测试。 */

export type TableAlign = 'default' | 'left' | 'center' | 'right';

export interface EditableTable {
  /** 替换区间（不含表格后的换行） */
  from: number;
  to: number;
  rows: string[][];
  aligns: TableAlign[];
}

function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  let escaped = false;
  for (const char of text) {
    if (escaped) {
      cell += char;
      escaped = false;
    } else if (char === '\\') {
      cell += char;
      escaped = true;
    } else if (char === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function alignmentOf(cell: string): TableAlign | null {
  const value = cell.trim();
  if (!/^:?-{1,}:?$/u.test(value)) return null;
  const left = value.startsWith(':');
  const right = value.endsWith(':');
  if (left && right) return 'center';
  if (left) return 'left';
  if (right) return 'right';
  return 'default';
}

function isTableLine(line: string): boolean {
  return line.includes('|') && line.trim() !== '';
}

function offsetOfLineStarts(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

/** 找到光标所在的 GFM 表格；不在表格里时返回 null */
export function findTableAt(source: string, offset: number): EditableTable | null {
  const starts = offsetOfLineStarts(source);
  const lines = source.split('\n');
  let targetLine = 0;
  for (let index = 0; index < starts.length; index += 1) {
    if ((starts[index] ?? 0) > offset) break;
    targetLine = index;
  }

  let headerLine = -1;
  let delimiterLine = -1;
  let endLine = -1;
  let aligns: TableAlign[] | null = null;
  for (let index = 0; index < lines.length - 1; index += 1) {
    const line = lines[index] ?? '';
    const next = lines[index + 1] ?? '';
    if (!isTableLine(line) || !isTableLine(next)) continue;
    const cells = splitRow(next);
    const parsed = cells.map(alignmentOf);
    if (parsed.some((value) => value === null)) continue;
    let candidateEnd = index + 1;
    while (candidateEnd + 1 < lines.length && isTableLine(lines[candidateEnd + 1] ?? '')) {
      candidateEnd += 1;
    }
    if (targetLine < index || targetLine > candidateEnd) continue;
    headerLine = index;
    delimiterLine = index + 1;
    endLine = candidateEnd;
    aligns = parsed as TableAlign[];
    break;
  }
  if (headerLine < 0 || delimiterLine < 0 || endLine < 0 || aligns === null) return null;

  const width = aligns.length;
  const rows: string[][] = [];
  for (let index = headerLine; index <= endLine; index += 1) {
    if (index === delimiterLine) continue;
    const cells = splitRow(lines[index] ?? '');
    while (cells.length < width) cells.push('');
    rows.push(cells.slice(0, width));
  }

  return {
    from: starts[headerLine] ?? 0,
    to: (starts[endLine] ?? 0) + (lines[endLine] ?? '').length,
    rows,
    aligns,
  };
}

function escapeCell(value: string): string {
  return value.replace(/\r?\n/gu, ' ').replace(/(?<!\\)\|/gu, '\\|');
}

function displayWidth(value: string): number {
  return [...value].length;
}

/** 重新生成对齐后的 Markdown 表格 */
export function formatTable(
  rows: readonly (readonly string[])[],
  aligns: readonly TableAlign[],
): string {
  const width = Math.max(1, aligns.length, ...rows.map((row) => row.length));
  const normalized = rows.map((row) => {
    const cells = [...row];
    while (cells.length < width) cells.push('');
    return cells.slice(0, width).map(escapeCell);
  });
  if (normalized.length === 0) normalized.push(new Array(width).fill(''));

  const header = normalized[0]!;
  const body = normalized.slice(1);
  const widths = new Array(width).fill(3);
  for (const row of [header, ...body]) {
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 3, displayWidth(cell));
    });
  }

  const line = (cells: readonly string[]): string =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index] ?? 3)).join(' | ')} |`;

  const rule = aligns.map((align) => {
    if (align === 'left') return ':---';
    if (align === 'right') return '---:';
    if (align === 'center') return ':---:';
    return '---';
  });

  return [line(header), `| ${rule.join(' | ')} |`, ...body.map((row) => line(row))].join('\n');
}
