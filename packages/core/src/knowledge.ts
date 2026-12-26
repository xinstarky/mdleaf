/**
 * 文档知识元数据的规范实现。
 *
 * 解析标题、frontmatter 标签、正文内联标签与双链目标，跳过代码围栏和行内代码。
 * 桌面端 Rust 版本只作为批量扫描的性能执行器；新增或修改语义时，必须先更新
 * `test/fixtures/knowledge-conformance.json` 并递增契约版本，再同步两端。
 */

export const KNOWLEDGE_CONTRACT_VERSION: number = 1;

export interface ParsedDocumentKnowledge {
  title: string;
  tags: string[];
  links: string[];
}

const INLINE_TAG_PATTERN = /(?:^|[\s(（,，;；])#([\p{L}\p{N}_/-]+)/gu;
const WIKI_LINK_PATTERN = /\[\[([^[\]]+)\]\]/gu;

interface FrontmatterBlock {
  bodyStart: number;
  lines: string[];
}

interface FenceState {
  marker: '`' | '~';
  length: number;
}

function frontmatterBlock(markdown: string): FrontmatterBlock | null {
  const lines = markdown.split(/\r?\n/u);
  const first = lines[0]?.trim() ?? '';
  if (first !== '---' && first !== '+++') return null;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === first) {
      return { bodyStart: index + 1, lines: lines.slice(1, index) };
    }
  }
  return null;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const quote = trimmed[0];
    if ((quote === '"' || quote === "'") && trimmed.endsWith(quote)) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/** 标签归一化：trim、去开头 `#`、合并空白。 */
export function normalizeTag(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  const withoutHash = trimmed.replace(/^#+/u, '');
  return withoutHash.trim().replace(/\s+/gu, ' ');
}

function splitFrontmatterTags(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed === '') return [];
  const parts =
    trimmed.startsWith('[') && trimmed.endsWith(']') && trimmed.length >= 2
      ? trimmed.slice(1, -1).split(/[,，]/u)
      : unquote(trimmed).split(/[,，\s]+/u);
  return parts.map((part) => normalizeTag(unquote(part))).filter((tag) => tag !== '');
}

function parseFrontmatterTags(lines: readonly string[]): string[] {
  const tags: string[] = [];
  let listMode = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('-')) {
      if (listMode) {
        const tag = normalizeTag(unquote(trimmed.slice(1)));
        if (tag !== '') tags.push(tag);
      }
      continue;
    }
    const colon = trimmed.indexOf(':');
    if (colon >= 0) {
      const key = trimmed.slice(0, colon).trim().toLowerCase();
      if (key === 'tags' || key === 'tag') {
        const value = trimmed.slice(colon + 1).trim();
        if (value === '') {
          listMode = true;
        } else {
          listMode = false;
          tags.push(...splitFrontmatterTags(value));
        }
        continue;
      }
    }
    listMode = false;
  }
  return tags;
}

function lineFenceChange(
  line: string,
  fence: FenceState | null,
): { fence: FenceState | null; fenceLine: boolean } {
  const trimmed = line.trimStart();
  const marker = trimmed.startsWith('```') ? '`' : trimmed.startsWith('~~~') ? '~' : null;
  if (marker === null) return { fence, fenceLine: false };
  let length = 0;
  while (trimmed[length] === marker) length += 1;
  const rest = trimmed.slice(length);
  if (fence !== null) {
    if (fence.marker === marker && length >= fence.length && rest.trim() === '') {
      return { fence: null, fenceLine: true };
    }
    return { fence, fenceLine: false };
  }
  if (marker === '`' && rest.includes('`')) return { fence: null, fenceLine: false };
  return { fence: { marker, length }, fenceLine: true };
}

function maskInlineCodeLines(lines: readonly string[]): string[] {
  const chars = Array.from(lines.join('\n'));
  const masked = [...chars];
  let index = 0;
  while (index < chars.length) {
    const char = chars[index] ?? '';
    if (char === '\\' && index + 1 < chars.length) {
      index += 2;
      continue;
    }
    if (char !== '`') {
      index += 1;
      continue;
    }
    let run = 1;
    while (chars[index + run] === '`') run += 1;
    let close = -1;
    let cursor = index + run;
    while (cursor < chars.length) {
      if (chars[cursor] !== '`') {
        cursor += 1;
        continue;
      }
      let candidate = 1;
      while (chars[cursor + candidate] === '`') candidate += 1;
      if (candidate === run) {
        close = cursor;
        break;
      }
      cursor += candidate;
    }
    if (close < 0) {
      index += run;
      continue;
    }
    for (let offset = index; offset < close + run; offset += 1) {
      if (masked[offset] !== '\n') masked[offset] = ' ';
    }
    index = close + run;
  }
  const result: string[] = [];
  let line = '';
  for (const char of masked) {
    if (char === '\n') {
      result.push(line);
      line = '';
    } else {
      line += char;
    }
  }
  result.push(line);
  return result;
}

function parseHeading(line: string): string {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('#') || !/\s/u.test(trimmed[1] ?? '')) return '';
  return trimmed.slice(1).trim().replace(/#+$/u, '').trimEnd();
}

function normalizePath(path: string): string {
  let slashes = path.replace(/\\/gu, '/');
  if (slashes.toLowerCase().startsWith('//?/unc/')) {
    slashes = `//${slashes.slice(8)}`;
  } else if (slashes.startsWith('//?/')) {
    slashes = slashes.slice(4);
  }
  const unc = slashes.startsWith('//') && !slashes.startsWith('///');
  let normalized = slashes.replace(/\/{2,}/gu, '/');
  if (unc) normalized = `/${normalized}`;
  if (normalized === '') return '';
  if (/^[A-Za-z]:\/$/u.test(normalized)) return normalized;
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.replace(/\/+$/u, '');
  }
  return normalized;
}

function baseName(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  const name = index === -1 ? normalized : normalized.slice(index + 1);
  if (name === '' || name === normalized) return path;
  return name;
}

function titleFromPath(path: string): string {
  if (path.trim() === '') return '';
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function dedup(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** 提取单个文档的标题、标签与双链；编辑器、CLI 与桌面一致性语料共用这套语义。 */
export function parseDocumentKnowledge(markdown: string, path = ''): ParsedDocumentKnowledge {
  const tags: string[] = [];
  const links: string[] = [];
  const block = frontmatterBlock(markdown);
  if (block !== null) tags.push(...parseFrontmatterTags(block.lines));

  const lines = markdown.split(/\r?\n/u);
  const bodyStart = block === null ? 0 : block.bodyStart;
  let fence: FenceState | null = null;
  let title = '';
  let blockLines: string[] = [];

  const flushBlock = (): void => {
    if (blockLines.length === 0) return;
    const maskedLines = maskInlineCodeLines(blockLines);
    for (let index = 0; index < blockLines.length; index += 1) {
      const line = blockLines[index] ?? '';
      const masked = maskedLines[index] ?? '';
      if (title === '' && masked.trimStart().startsWith('#')) title = parseHeading(line);
      for (const match of masked.matchAll(INLINE_TAG_PATTERN)) {
        const raw = match[1] ?? '';
        const tag = normalizeTag(raw.replace(/[-/]+$/u, ''));
        if (tag !== '') tags.push(tag);
      }
      for (const match of masked.matchAll(WIKI_LINK_PATTERN)) {
        const raw = match[1] ?? '';
        const beforePipe = raw.split('|')[0] ?? '';
        const target = (beforePipe.split('#')[0] ?? '').trim();
        if (target !== '') links.push(target);
      }
    }
    blockLines = [];
  };

  for (let index = bodyStart; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const change = lineFenceChange(line, fence);
    fence = change.fence;
    if (change.fenceLine || fence !== null) {
      flushBlock();
      continue;
    }
    if (line.trim() === '') {
      flushBlock();
      continue;
    }
    blockLines.push(line);
  }
  flushBlock();
  return {
    title: title === '' ? titleFromPath(path) : title,
    tags: dedup(tags),
    links: dedup(links),
  };
}

/** 解析文档标签：frontmatter 的 tags/tag 与正文内联 `#标签`，跳过代码块和行内代码。 */
export function collectDocumentTags(markdown: string): string[] {
  return parseDocumentKnowledge(markdown).tags;
}

/** 提取正文双链目标：去别名与小节、去重，跳过代码块和行内代码。 */
export function parseWikiLinks(markdown: string): string[] {
  return parseDocumentKnowledge(markdown).links;
}
