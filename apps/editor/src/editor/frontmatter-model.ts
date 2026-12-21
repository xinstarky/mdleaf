import { parseFields } from '@mdleaf/plugins';

export type FrontmatterFormat = 'yaml' | 'toml';

export interface FrontmatterBlock {
  format: FrontmatterFormat;
  /** 起始分隔符行首偏移（含） */
  start: number;
  /** 结束分隔符行尾偏移（不含换行，含） */
  end: number;
  /** 块内正文（不含分隔符行） */
  body: string;
}

export interface FrontmatterField {
  key: string;
  kind: 'text' | 'list';
  value: string | string[];
}

export interface ParsedFrontmatter {
  block: FrontmatterBlock;
  fields: FrontmatterField[];
}

interface LineInfo {
  text: string;
  start: number;
  /** 行内容结尾（不含行终止符） */
  end: number;
  /** 下一行行首（末行等于文本长度） */
  next: number;
}

interface ScannedFrontmatter {
  block: FrontmatterBlock;
  lines: LineInfo[];
  closeIndex: number;
}

function splitLines(markdown: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let start = 0;
  while (start <= markdown.length) {
    const nl = markdown.indexOf('\n', start);
    const rawEnd = nl === -1 ? markdown.length : nl;
    const end = rawEnd > start && markdown[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
    const next = nl === -1 ? markdown.length : nl + 1;
    lines.push({ text: markdown.slice(start, end), start, end, next });
    if (nl === -1) break;
    start = next;
  }
  return lines;
}

function scanFrontmatter(markdown: string): ScannedFrontmatter | null {
  const lines = splitLines(markdown);
  if (lines.length < 2) return null;
  const first = lines[0]!;
  const open = first.text.trim();
  if (open !== '---' && open !== '+++') return null;
  const second = lines[1]!;
  // 跳过开头空行与 `#` 注释行，与内核 frontmatter 插件保持同一判定
  let probe = 1;
  while (probe < lines.length) {
    const candidate = lines[probe]!.text.trim();
    if (candidate !== '' && !candidate.startsWith('#')) break;
    probe += 1;
  }
  if (probe >= lines.length) return null;
  const skippedAny = probe > 1;
  const firstData = lines[probe]!.text.trim();
  const looksLikeData = /^[A-Za-z_][A-Za-z0-9_.-]*\s*[:=]/u.test(firstData);
  if (!looksLikeData && !(firstData === open && !skippedAny)) return null;

  let closeIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]!.text.trim() === open) {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex === -1) return null;

  const closeLine = lines[closeIndex]!;
  const body = closeIndex > 1 ? markdown.slice(second.start, lines[closeIndex - 1]!.end) : '';
  return {
    block: {
      format: open === '+++' ? 'toml' : 'yaml',
      start: 0,
      end: closeLine.end,
      body,
    },
    lines,
    closeIndex,
  };
}

export function findFrontmatterBlock(markdown: string): FrontmatterBlock | null {
  return scanFrontmatter(markdown)?.block ?? null;
}

export function parseFrontmatter(markdown: string): ParsedFrontmatter | null {
  const scanned = scanFrontmatter(markdown);
  if (scanned === null) return null;
  const { block } = scanned;
  let body = block.body;
  if (block.format === 'toml') {
    // parseFields 只识别 YAML 的 `key: value`，先把 TOML 顶层 `key = value` 规整成同形。
    body = body
      .split(/\r?\n/u)
      .map((line) => line.replace(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*/u, '$1: '))
      .join('\n');
  }
  const record = parseFields(body);
  const fields: FrontmatterField[] = Object.entries(record).map(([key, value]) => ({
    key,
    kind: Array.isArray(value) ? 'list' : 'text',
    value,
  }));
  return { block, fields };
}

function doubleQuote(value: string): string {
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n');
  return `"${escaped}"`;
}

function isYamlPlainSafe(value: string): boolean {
  if (value === '') return false;
  if (value !== value.trim()) return false;
  if (/^(?:true|false|null|~|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)$/iu.test(value)) {
    return false;
  }
  // 行首指示符与任意位置的 YAML 保留字符都需要引号保护
  if (/^[-?:!&*|>'"%@`#,[\]{}]/u.test(value)) return false;
  if (/[:#[\]{},&*!|>'"%@`\\]/u.test(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

export function quoteYamlScalar(value: string): string {
  return isYamlPlainSafe(value) ? value : doubleQuote(value);
}

export function serializeFieldValue(
  format: FrontmatterFormat,
  kind: 'text' | 'list',
  value: string | string[],
): string {
  const quote = format === 'toml' ? doubleQuote : quoteYamlScalar;
  if (kind === 'list') {
    const items = Array.isArray(value) ? value : [value];
    return `[${items.map(quote).join(', ')}]`;
  }
  const text = Array.isArray(value) ? value.join(', ') : value;
  return format === 'toml' ? doubleQuote(text) : quoteYamlScalar(text);
}

function serializeFieldLine(
  format: FrontmatterFormat,
  key: string,
  value: string | string[],
): string {
  const kind = Array.isArray(value) ? 'list' : 'text';
  const serialized = serializeFieldValue(format, kind, value);
  return format === 'toml' ? `${key} = ${serialized}` : `${key}: ${serialized}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function isRemovingValue(value: string | string[]): boolean {
  return typeof value === 'string' ? value === '' : value.length === 0;
}

function buildFrontmatterDocument(
  markdown: string,
  format: FrontmatterFormat,
  eol: string,
): string {
  const delimiter = format === 'toml' ? '+++' : '---';
  if (markdown === '') return `${delimiter}${eol}${delimiter}${eol}`;
  return `${delimiter}${eol}${delimiter}${eol}${eol}${markdown}`;
}

export function setFrontmatterField(
  markdown: string,
  key: string,
  value: string | string[],
  formatHint?: FrontmatterFormat,
): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const removing = isRemovingValue(value);
  const scanned = scanFrontmatter(markdown);
  if (scanned === null) {
    if (removing) return markdown;
    const format = formatHint ?? 'yaml';
    const created = buildFrontmatterDocument(markdown, format, eol);
    return setFrontmatterField(created, key, value, format);
  }

  const { block, lines, closeIndex } = scanned;
  const openLine = lines[0]!;
  const closeLine = lines[closeIndex]!;
  const bodyLines = lines.slice(1, closeIndex).map((line) => line.text);

  const keyPattern = new RegExp(`^${escapeRegExp(key)}\\s*[:=]`, 'u');
  let index = -1;
  for (let i = 0; i < bodyLines.length; i += 1) {
    if (keyPattern.test(bodyLines[i]!)) {
      index = i;
      break;
    }
  }

  let changed = false;
  if (index !== -1) {
    let endIndex = index + 1;
    while (endIndex < bodyLines.length && /^\s+-\s+/u.test(bodyLines[endIndex]!)) endIndex += 1;
    if (removing) {
      bodyLines.splice(index, endIndex - index);
    } else {
      bodyLines.splice(index, endIndex - index, serializeFieldLine(block.format, key, value));
    }
    changed = true;
  } else if (!removing) {
    bodyLines.push(serializeFieldLine(block.format, key, value));
    changed = true;
  }

  if (!changed) return markdown;
  const between = bodyLines.length === 0 ? eol : `${eol}${bodyLines.join(eol)}${eol}`;
  return `${markdown.slice(0, openLine.end)}${between}${markdown.slice(closeLine.start)}`;
}

export function removeFrontmatterField(markdown: string, key: string): string {
  return setFrontmatterField(markdown, key, '');
}

export function ensureFrontmatter(markdown: string): string {
  if (scanFrontmatter(markdown) !== null) return markdown;
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  if (markdown === '') return `---${eol}---${eol}`;
  return `---${eol}---${eol}${eol}${markdown}`;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function splitsSurrogatePair(text: string, index: number): boolean {
  return (
    index > 0 &&
    index < text.length &&
    isHighSurrogate(text.charCodeAt(index - 1)) &&
    isLowSurrogate(text.charCodeAt(index))
  );
}

export function minimalEdit(
  oldText: string,
  newText: string,
): { from: number; to: number; insert: string } | null {
  if (oldText === newText) return null;

  let prefix = 0;
  const maxPrefix = Math.min(oldText.length, newText.length);
  while (prefix < maxPrefix && oldText[prefix] === newText[prefix]) prefix += 1;
  if (splitsSurrogatePair(oldText, prefix) || splitsSurrogatePair(newText, prefix)) {
    prefix -= 1;
  }

  let suffix = 0;
  const maxSuffix = Math.min(oldText.length, newText.length) - prefix;
  while (
    suffix < maxSuffix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  while (
    suffix > 0 &&
    (splitsSurrogatePair(oldText, oldText.length - suffix) ||
      splitsSurrogatePair(newText, newText.length - suffix))
  ) {
    suffix -= 1;
  }

  const from = prefix;
  const to = oldText.length - suffix;
  const insert = newText.slice(prefix, newText.length - suffix);
  if (from === to && insert === '') return null;
  return { from, to, insert };
}
