import { baseName } from '../shared/paths.js';
import { relativeToRoot } from '../workspace/workspace.js';

export interface KnowledgeEntry {
  path: string;
  title: string;
  tags: string[];
  links: string[];
}

export interface WorkspaceKnowledge {
  entries: readonly KnowledgeEntry[];
  resolveLink(target: string, fromPath?: string): KnowledgeEntry | null;
  backlinks(path: string): KnowledgeEntry[];
  tagGroups(): { tag: string; entries: KnowledgeEntry[] }[];
}

const INLINE_TAG_PATTERN = /(?:^|[\s(（,，;；])#([\p{L}\p{N}_/-]+)/gu;
const WIKI_LINK_PATTERN = /\[\[([^[\]]+)\]\]/gu;
const MARKDOWN_EXTENSION_PATTERN = /\.(?:md|markdown)$/iu;

interface FrontmatterBlock {
  /** 正文起始行下标 */
  bodyStart: number;
  /** frontmatter 内容行（不含分隔行） */
  lines: string[];
}

interface FenceState {
  marker: '`' | '~';
  length: number;
}

export interface ParsedDocumentKnowledge {
  title: string;
  tags: string[];
  links: string[];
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

function titleFromPath(path: string): string {
  if (path.trim() === '') return '';
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** 提取单个文档的标题、标签与双链；桌面扫描与当前文档面板共用这套语义。 */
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

function normalizeSlashes(path: string): string {
  return path
    .trim()
    .replace(/\\/gu, '/')
    .replace(/\/{2,}/gu, '/');
}

function pathKey(path: string): string {
  const normalized = normalizeSlashes(path);
  const trimmed = normalized.length > 1 ? normalized.replace(/\/+$/u, '') : normalized;
  return trimmed.toLowerCase();
}

function relativeOf(root: string, entryPath: string): string {
  const relative = relativeToRoot(root, entryPath);
  if (relative !== null) return relative;
  const normalized = normalizeSlashes(entryPath);
  return normalized.replace(/^\.?\//u, '');
}

function stripMarkdownExtension(path: string): string {
  return path.replace(MARKDOWN_EXTENSION_PATTERN, '');
}

/** 知识面板与关系图共用的条目标签：优先标题，否则用去扩展名的文件名。 */
export function knowledgeEntryLabel(entry: KnowledgeEntry): string {
  const title = entry.title.trim();
  if (title !== '') return title;
  const name = baseName(entry.path);
  return name.replace(/\.(?:md|markdown)$/iu, '');
}

function normalizeLinkTarget(raw: string): string {
  let value = raw
    .trim()
    .replace(/\\/gu, '/')
    .replace(/\/{2,}/gu, '/');
  while (value.startsWith('./')) value = value.slice(2);
  value = value.replace(/^\/+/u, '');
  value = stripMarkdownExtension(value);
  return value.trim().toLowerCase();
}

interface IndexedEntry {
  entry: KnowledgeEntry;
  fullKey: string;
  relativeNoExt: string;
  baseKey: string;
  titleKey: string;
}

/** 构建工作区知识索引：双链解析、反向链接与标签分组。 */
export function createKnowledgeIndex(
  entries: readonly KnowledgeEntry[],
  root: string,
): WorkspaceKnowledge {
  const indexed = entries.map((entry): IndexedEntry => {
    const relative = relativeOf(root, entry.path);
    const relativeNoExt = stripMarkdownExtension(relative).toLowerCase();
    const base = stripMarkdownExtension(baseName(relative)).toLowerCase();
    return {
      entry,
      fullKey: pathKey(entry.path),
      relativeNoExt,
      baseKey: base,
      titleKey: entry.title.trim().toLowerCase(),
    };
  });
  const sorted = [...indexed].sort((left, right) => {
    const byKey = left.fullKey.localeCompare(right.fullKey);
    return byKey !== 0 ? byKey : left.entry.path.localeCompare(right.entry.path);
  });
  const byFullKey = new Map<string, IndexedEntry>();
  const byRelativeNoExt = new Map<string, IndexedEntry>();
  for (const item of indexed) {
    if (!byFullKey.has(item.fullKey)) byFullKey.set(item.fullKey, item);
    if (!byRelativeNoExt.has(item.relativeNoExt)) {
      byRelativeNoExt.set(item.relativeNoExt, item);
    }
  }

  /** 把 `./a`、`../b` 或相对当前文档的同目录链接解析成相对 root 的无扩展名路径键 */
  const relativeTargetKey = (target: string, fromPath: string | undefined): string | null => {
    if (fromPath === undefined || fromPath.trim() === '') return null;
    const raw = target.trim().replace(/\\/gu, '/');
    if (raw === '') return null;
    const fromRelative = relativeOf(root, fromPath).replace(/\\/gu, '/');
    const baseSegments = raw.startsWith('/') ? [] : fromRelative.split('/').slice(0, -1);
    const segments = [...baseSegments];
    for (const part of raw.split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..') {
        if (segments.length === 0) return null;
        segments.pop();
        continue;
      }
      segments.push(part);
    }
    if (segments.length === 0) return null;
    return stripMarkdownExtension(segments.join('/')).toLowerCase();
  };

  const resolveIndexed = (target: string): IndexedEntry | null => {
    const key = normalizeLinkTarget(target);
    if (key === '') return null;
    const relativeMatch = sorted.find((item) => item.relativeNoExt === key);
    if (relativeMatch !== undefined) return relativeMatch;
    const baseMatch = sorted.find((item) => item.baseKey === key);
    if (baseMatch !== undefined) return baseMatch;
    const titleMatch = sorted.find((item) => item.titleKey === key);
    if (titleMatch !== undefined) return titleMatch;
    const suffix = `/${key}`;
    const suffixMatch = sorted.find((item) => item.relativeNoExt.endsWith(suffix));
    if (suffixMatch !== undefined) return suffixMatch;
    return null;
  };

  const resolveLink = (target: string, fromPath?: string): KnowledgeEntry | null => {
    // 先按来源文档的目录解析同目录 / 相对路径链接（`[[note]]`、`[[./a]]`、`[[../b]]`），
    // 命中后再回退到全局的相对路径、文件名、标题与后缀匹配
    const relativeKey = relativeTargetKey(target, fromPath);
    if (relativeKey !== null) {
      const relativeMatch = byRelativeNoExt.get(relativeKey);
      if (relativeMatch !== undefined) return relativeMatch.entry;
    }
    return resolveIndexed(target)?.entry ?? null;
  };

  const backlinks = (path: string): KnowledgeEntry[] => {
    const normalized = pathKey(path);
    let targetKey = byFullKey.get(normalized)?.fullKey ?? null;
    if (targetKey === null) {
      const relativeKey = pathKey(relativeOf(root, path));
      const relativeMatch = sorted.find(
        (item) => pathKey(relativeOf(root, item.entry.path)) === relativeKey,
      );
      targetKey = relativeMatch?.fullKey ?? null;
    }
    if (targetKey === null) {
      targetKey = resolveIndexed(path)?.fullKey ?? null;
    }
    if (targetKey === null) return [];
    const result = sorted
      .filter((item) => {
        if (item.fullKey === targetKey) return false;
        return item.entry.links.some((link) => {
          const resolved = resolveLink(link, item.entry.path);
          return resolved !== null && pathKey(resolved.path) === targetKey;
        });
      })
      .map((item) => item.entry);
    result.sort((left, right) =>
      pathKey(left.path) < pathKey(right.path)
        ? -1
        : pathKey(left.path) > pathKey(right.path)
          ? 1
          : left.path.localeCompare(right.path),
    );
    return result;
  };

  const tagGroups = (): { tag: string; entries: KnowledgeEntry[] }[] => {
    const groups = new Map<string, { tag: string; entries: KnowledgeEntry[] }>();
    for (const entry of entries) {
      for (const raw of entry.tags) {
        const tag = normalizeTag(raw);
        if (tag === '') continue;
        const key = tag.toLowerCase();
        let group = groups.get(key);
        if (group === undefined) {
          group = { tag, entries: [] };
          groups.set(key, group);
        }
        if (!group.entries.includes(entry)) group.entries.push(entry);
      }
    }
    return [...groups.values()].sort((left, right) => {
      if (right.entries.length !== left.entries.length) {
        return right.entries.length - left.entries.length;
      }
      const byLower = left.tag.toLowerCase().localeCompare(right.tag.toLowerCase());
      return byLower !== 0 ? byLower : left.tag.localeCompare(right.tag);
    });
  };

  return { entries, resolveLink, backlinks, tagGroups };
}
