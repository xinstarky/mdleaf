import { attachLineRewrite, rewriteLine } from '../inline/line-rewrite.js';
import { PRIORITY } from '../plugin/priority.js';
import type { BlockRule, BlockRuleContext, Plugin, RawLine, Renderer } from '../plugin/types.js';
import type { CellAlignment, ParentNode, Table, TableCell, TableRow } from '../types/node.js';

/**
 * 分隔行单元格：连字符必须有，冒号可选贴在首/尾（GFM §4.10）。
 *
 * **不得加 `g` 或 `y` 标志**：`parseDelimiterRow` 用 `.test()` 逐格判定，
 * 带 `g` 的 lastIndex 会让同一格隔一次调用漏判，变成只在特定列数下复现的 heisenbug。
 */
const DELIMITER_CELL = /^(:)?-{1,}(:)?$/;
const CODE_PIPE = 124;
const CODE_BACKSLASH = 92;

interface RawCell {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

function isSpace(code: number): boolean {
  return code === 32 || code === 9;
}

/** 该行最后一个竖线是否被转义 */
function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text.charCodeAt(i) === CODE_BACKSLASH; i--) backslashes += 1;
  return backslashes % 2 === 1;
}

/**
 * 按未转义的竖线切分一行。
 * 允许省略首尾竖线；每个单元格记录自己在源码中的范围，供行内解析回填位置。
 */
function splitRow(text: string, lineStart: number): RawCell[] | null {
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text.charCodeAt(start))) start += 1;
  while (end > start && isSpace(text.charCodeAt(end - 1))) end -= 1;
  if (start === end) return null;
  if (text.charCodeAt(start) === CODE_PIPE) start += 1;
  if (end > start && text.charCodeAt(end - 1) === CODE_PIPE && !isEscaped(text, end - 1)) end -= 1;

  const cells: RawCell[] = [];
  let cursor = start;
  let cellStart = start;
  const flush = (upto: number): void => {
    let a = cellStart;
    let b = upto;
    while (a < b && isSpace(text.charCodeAt(a))) a += 1;
    while (b > a && isSpace(text.charCodeAt(b - 1))) b -= 1;
    cells.push({ value: text.slice(a, b), start: lineStart + a, end: lineStart + b });
  };
  while (cursor < end) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_BACKSLASH) {
      cursor += 2;
      continue;
    }
    if (code === CODE_PIPE) {
      flush(cursor);
      cursor += 1;
      cellStart = cursor;
      continue;
    }
    cursor += 1;
  }
  flush(end);
  return cells;
}

/**
 * 解析分隔行（GFM §4.10）。任一格不是「连字符 + 可选首尾冒号」就整行判负，
 * 返回 null 让调用方把这一行留在段落里；合法但无对齐的格返回 null 元素。
 * 注意：不能靠「非法格返回某个哨兵值」再让调用方筛查——`CellAlignment` 的取值
 * 里没有 `undefined`，那种二次校验恒假，会把普通竖线文本误判成表格并吞掉一行。
 */
function parseDelimiterRow(text: string, columns: number): CellAlignment[] | null {
  const cells = splitRow(text, 0);
  if (cells === null || cells.length !== columns) return null;

  const alignments: CellAlignment[] = [];
  for (const cell of cells) {
    if (!DELIMITER_CELL.test(cell.value)) return null;
    const left = cell.value.startsWith(':');
    const right = cell.value.endsWith(':');
    if (left && right) alignments.push('center');
    else if (left) alignments.push('left');
    else if (right) alignments.push('right');
    else alignments.push(null);
  }
  return alignments;
}

/**
 * 把单元格文本里被转义的竖线还原成 `|`，并给出**边界表**。
 *
 * cmark-gfm 是在拼装单元格内容时做这件事的（spec 例 #200、extensions 例 #9/#11 期望
 * `` b `\|` az `` 渲染成 `<code>|</code>`），所以还原发生在行内解析**之前**，
 * 而不是在渲染层把反斜杠抹掉：这样 `` `c\|` `` 外面套强调时也已经是最终文本。
 *
 * 只还原真正起转义作用的那个反斜杠：`\\|`（偶数个）里竖线未被转义，
 * 按 CommonMark 的转义规则两个反斜杠都要保留。
 *
 * 边界表长度是 `text.length + 1`，被折掉的构造不占独立条目——它归属于**产生它的那个
 * 虚拟字符**：`\|` 折成 `|` 后，该字符的源码起点是反斜杠而不是竖线，于是反斜杠仍然落在
 * 单元格子节点的区间里（段落里 `a\|b` 的文本节点同样含反斜杠，两处口径一致）。
 * 若按逐字符映射，反斜杠会变成「不属于任何节点」的源码空洞，预览↔源码定位差一格。
 */
function cellContent(cell: RawCell): { text: string; boundaries: number[] } | undefined {
  if (!cell.value.includes('\\')) return undefined;
  const source = cell.value;
  const boundaries: number[] = [];
  const out: string[] = [];
  let index = 0;
  while (index < source.length) {
    if (source.charCodeAt(index) !== CODE_BACKSLASH) {
      boundaries.push(cell.start + index);
      out.push(source.charAt(index));
      index += 1;
      continue;
    }
    let run = 0;
    while (source.charCodeAt(index + run) === CODE_BACKSLASH) run += 1;
    const escapedPipe = source.charCodeAt(index + run) === CODE_PIPE && run % 2 === 1;
    if (escapedPipe) {
      // 奇数串反斜杠 + 竖线：最后一个反斜杠是转义符，与竖线一起折成一个 `|`
      for (let i = 0; i < run - 1; i++) {
        boundaries.push(cell.start + index + i);
        out.push('\\');
      }
      boundaries.push(cell.start + index + run - 1);
      out.push('|');
      index += run + 1;
      continue;
    }
    // 偶数串（或后面不是竖线）：反斜杠原样保留，各自占一个虚拟字符
    for (let i = 0; i < run; i++) {
      boundaries.push(cell.start + index + i);
      out.push('\\');
    }
    index += run;
  }
  boundaries.push(cell.end);
  const text = out.join('');
  if (text === source) return undefined; // 没有实际改写就别挂表，保持段落同款线性映射
  return { text, boundaries };
}

function makeCell(
  ctx: BlockRuleContext,
  cell: RawCell,
  kind: 'header' | 'body',
  align: CellAlignment,
): TableCell {
  const node = ctx.createNode('tableCell', { kind, align, children: [] }) as TableCell;
  node.position = { start: ctx.pointAt(cell.start), end: ctx.pointAt(cell.end) };
  const line: RawLine = { start: cell.start, end: cell.end };
  const content = cellContent(cell);
  // 边界表必须在下一次 parseInlineLater 之前挂到**节点**上：入队时取走并随条目存档
  if (content !== undefined) {
    attachLineRewrite(node, rewriteLine(line, content.text, content.boundaries));
  }
  ctx.parseInlineLater(node, [line]);
  return node;
}

/** 表头行 + 分隔行：表头行原本是打开段落的一行，所以用 replacesTip 接管 */
const tableRule: BlockRule = {
  name: 'table',
  // 与数据行共用档位：两条规则都只匹配「一行」，都必须让内置块起始先判，理由见常量注释
  priority: PRIORITY.TABLE_ROW,
  trigger: '|:-',
  requiresParagraph: true,
  tryStart(ctx) {
    // 4 空格缩进属于缩进代码块，不能把上一行段落劫持成表头
    if (ctx.cursor.indent() > 3) return null;
    const lines = ctx.tip.lines;
    if (lines.length === 0) return null;
    const header = lines[lines.length - 1]!;
    const headerCells = splitRow(ctx.src.slice(header.start, header.end), header.start);
    if (headerCells === null) return null;

    const delimiterText = ctx.cursor.rest();
    const alignments = parseDelimiterRow(delimiterText, headerCells.length);
    if (alignments === null) return null;

    const table = ctx.createNode('table', { alignments, children: [] }) as Table;
    const row = ctx.createNode('tableRow', { kind: 'header', children: [] }) as TableRow;
    row.position = { start: ctx.pointAt(header.start), end: ctx.pointAt(header.end) };
    headerCells.forEach((cell, index) => {
      row.children.push(makeCell(ctx, cell, 'header', alignments[index] ?? null));
    });
    table.children.push(row);

    return {
      mode: 'container',
      node: table,
      consumed: { chars: delimiterText.length },
      replacesTip: 1,
      canContain: (type: string) => type === 'tableRow',
      continue(continueCtx) {
        return continueCtx.cursor.blankRest() ? { kind: 'fail' } : { kind: 'match' };
      },
    };
  },
};

/**
 * 数据行：只在表格内部生效。
 *
 * 优先级**刻意低于全部内置块起始规则**（原来用 PLUGIN_BLOCK 会压过 blockquote）：
 * GFM 规定「表格在第一个空行或其它块级结构开始处断开」（spec 例 #201）。
 * 让块起始先判，命中后由 `canContain` 只允许 tableRow 这一条把表格关掉，
 * `> bar` 这类行就会结束表格并在外面另起 blockquote，而不是被吞成一个数据行。
 * 纯文本续行（例 #202 的 `bar`）不匹配任何块起始，仍按缺格补空处理。
 */
const tableRowRule: BlockRule = {
  name: 'tableRow',
  priority: PRIORITY.TABLE_ROW,
  when: (ctx) => ctx.tip.type === 'table',
  tryStart(ctx) {
    if (ctx.cursor.indent() > 3) return null;
    const table = ctx.tip.node as Table;
    const text = ctx.cursor.rest();
    const cells = splitRow(text, ctx.line.start + ctx.cursor.index);
    if (cells === null) return null;

    const columns = table.alignments.length;
    const row = ctx.createNode('tableRow', { kind: 'body', children: [] }) as TableRow;
    for (let i = 0; i < columns; i++) {
      const cell = cells[i];
      if (cell === undefined) {
        const empty = ctx.createNode('tableCell', {
          kind: 'body',
          align: table.alignments[i] ?? null,
          children: [],
        }) as TableCell;
        const at = ctx.pointAt(ctx.line.end);
        empty.position = { start: at, end: at };
        row.children.push(empty);
        continue;
      }
      row.children.push(makeCell(ctx, cell, 'body', table.alignments[i] ?? null));
    }

    return { mode: 'leaf', node: row, consumed: { chars: text.length }, selfClosing: true };
  },
};

const cellRenderer: Renderer = (node, ctx) => {
  const cell = node as TableCell;
  const tag = cell.kind === 'header' ? 'th' : 'td';
  /**
   * `undefined` 分支不是冗余：单元格可以由外部经 `ctx.createNode('tableCell', init?)`
   * 构造，`init` 是 `Record<string, unknown>`，省略 `align` 时这里拿到的就是 undefined。
   * 与上面 parseDelimiterRow 的哨兵问题不同（那是恒假守卫），这一条是真实可达的防御。
   */
  const align = cell.align === null || cell.align === undefined ? '' : ` align="${cell.align}"`;
  return `<${tag}${align}${ctx.attrs(node, tag)}>${ctx.renderChildren(cell as ParentNode)}</${tag}>\n`;
};

const rowRenderer: Renderer = (node, ctx) =>
  `<tr>\n${ctx.renderChildren(node as ParentNode)}</tr>\n`;

const tableRenderer: Renderer = (node, ctx) => {
  const table = node as Table;
  const head = table.children.filter((row) => row.kind === 'header');
  const body = table.children.filter((row) => row.kind === 'body');
  let out = `<table${ctx.attrs(node, 'table')}>\n`;
  if (head.length > 0)
    out += `<thead>\n${head.map((row) => ctx.renderNode(row)).join('')}</thead>\n`;
  if (body.length > 0)
    out += `<tbody>\n${body.map((row) => ctx.renderNode(row)).join('')}</tbody>\n`;
  return `${out}</table>\n`;
};

export const gfmTables: Plugin = {
  name: 'gfm-tables',
  blockRules: [tableRule, tableRowRule],
  renderers: { table: tableRenderer, tableRow: rowRenderer, tableCell: cellRenderer },
  // 渲染输出已收敛到 align=（spec #199 / extensions #6），消毒白名单必须同步，
  // 否则开消毒时 ast-pass 会把 align 当未放行属性丢掉，对齐全丢。
  // 若哪天要改回 style="text-align:…"（那是 --table-prefer-style-attributes 的口径），
  // 这两处要一起改，测试 gfm-official.test.ts 与「开消毒对齐仍在」断言会挡住漏改。
  sanitize: { attributes: { th: ['align'], td: ['align'] } },
};
