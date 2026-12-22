import type { Image, Link } from '@mdleaf/core';
import { createProcessor, gfm, visit } from '@mdleaf/core';
import type { WikiLinkNode } from '@mdleaf/plugins';
import { collectHeadings, slugify, wikilink } from '@mdleaf/plugins';

export type LinkIssueKind = 'link' | 'image' | 'wiki';

export interface LinkIssue {
  file: string;
  line: number;
  column: number;
  kind: LinkIssueKind;
  /** 出问题的链接目标（双链含 #小节） */
  target: string;
  message: string;
}

export interface CheckLinksOptions {
  /** 与 sources 一一对应的输入文件路径；标准输入用 undefined */
  files: readonly (string | undefined)[];
  sources: readonly string[];
  /** 判断本地路径是否存在；不提供时只识别本次输入的文件 */
  exists?(path: string): boolean;
  /** 读取已存在但不在输入列表中的 Markdown 文件以检查锚点；不提供时跳过其锚点检查 */
  readFile?(path: string): string;
}

interface DocRecord {
  /** 展示用文件路径 */
  label: string;
  /** 规范化后的路径（正斜杠、折叠 . 与 ..） */
  path: string;
  anchors: Set<string>;
}

interface LinkReference {
  kind: LinkIssueKind;
  /** link/image 为 destination；wiki 为 target */
  target: string;
  /** wiki 的小节名，其它为空串 */
  section: string;
  line: number;
  column: number;
}

const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/u;
const DRIVE_RE = /^[A-Za-z]:\//u;
const MD_EXTENSION_RE = /\.(?:md|markdown)$/iu;

function toPosix(path: string): string {
  return path.replace(/\\/gu, '/');
}

function dirnameOf(path: string): string {
  const posix = toPosix(path);
  const index = posix.lastIndexOf('/');
  return index < 0 ? '' : posix.slice(0, index);
}

function normalizePath(path: string): string {
  const posix = toPosix(path);
  let prefix = '';
  if (DRIVE_RE.test(posix)) prefix = posix.slice(0, 3);
  else if (posix.startsWith('/')) prefix = '/';
  const rest = posix.slice(prefix.length);
  const segments: string[] = [];
  for (const part of rest.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      const last = segments[segments.length - 1];
      if (last !== undefined && last !== '..') segments.pop();
      else if (prefix === '') segments.push('..');
      continue;
    }
    segments.push(part);
  }
  return `${prefix}${segments.join('/')}`;
}

function resolveFrom(fromFile: string | undefined, target: string): string {
  const posix = toPosix(target);
  if (posix.startsWith('/') || DRIVE_RE.test(posix)) return normalizePath(posix);
  const base = fromFile === undefined ? '' : dirnameOf(fromFile);
  return normalizePath(base === '' ? posix : `${base}/${posix}`);
}

function decodeTarget(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isExternal(destination: string): boolean {
  if (destination.startsWith('//')) return true;
  if (DRIVE_RE.test(toPosix(destination))) return false;
  return SCHEME_RE.test(destination);
}

function splitDestination(destination: string): { path: string; fragment: string } {
  let path = destination;
  let fragment = '';
  const hash = path.indexOf('#');
  if (hash >= 0) {
    fragment = path.slice(hash + 1);
    path = path.slice(0, hash);
  }
  const query = path.indexOf('?');
  if (query >= 0) path = path.slice(0, query);
  return { path, fragment };
}

function hasExtension(path: string): boolean {
  const base = toPosix(path).split('/').pop() ?? '';
  return /\.[^./]+$/u.test(base);
}

function stripMarkdownExtension(path: string): string {
  return path.replace(MD_EXTENSION_RE, '');
}

function normalizeLinkKey(raw: string): string {
  let value = toPosix(raw.trim()).replace(/\/{2,}/gu, '/');
  while (value.startsWith('./')) value = value.slice(2);
  value = value.replace(/^\/+/u, '');
  return stripMarkdownExtension(value).trim().toLowerCase();
}

function collectAnchors(source: string): Set<string> {
  const processor = createProcessor({
    html: 'escape',
    sanitize: [],
    plugins: [gfm(), wikilink()],
  });
  const tree = processor.parse(source);
  const entries = collectHeadings(tree, { overwrite: true });
  const anchors = new Set<string>();
  for (const entry of entries) {
    const id = entry.id.trim().toLowerCase();
    if (id !== '') anchors.add(id);
    const text = entry.text.trim().toLowerCase();
    if (text !== '') anchors.add(text);
    const slug = slugify(entry.text).toLowerCase();
    if (slug !== '') anchors.add(slug);
  }
  return anchors;
}

function collectReferences(source: string): LinkReference[] {
  const processor = createProcessor({
    html: 'escape',
    sanitize: [],
    plugins: [gfm(), wikilink()],
  });
  const tree = processor.parse(source);
  const references: LinkReference[] = [];
  visit(tree, (node) => {
    const position = node.position.start;
    const line = position.line > 0 ? position.line : 1;
    const column = position.column > 0 ? position.column : 1;
    if (node.type === 'link') {
      const link = node as Link;
      references.push({ kind: 'link', target: link.destination, section: '', line, column });
    } else if (node.type === 'image') {
      const image = node as Image;
      references.push({ kind: 'image', target: image.destination, section: '', line, column });
    } else if (node.type === 'wikiLink') {
      const wiki = node as WikiLinkNode;
      references.push({
        kind: 'wiki',
        target: wiki.target,
        section: wiki.section,
        line,
        column,
      });
    }
  });
  return references;
}

function anchorExists(doc: DocRecord, rawFragment: string): boolean {
  const fragment = decodeTarget(rawFragment).trim().toLowerCase();
  if (fragment === '') return true;
  if (doc.anchors.has(fragment)) return true;
  const slug = slugify(fragment).toLowerCase();
  return slug !== '' && doc.anchors.has(slug);
}

/** 检查 Markdown 链接、图片与 `[[双链]]` 指向的本地目标是否存在。 */
export function checkLinks(options: CheckLinksOptions): LinkIssue[] {
  const docs: DocRecord[] = options.files.map((file, index) => {
    const source = options.sources[index] ?? '';
    return {
      label: file ?? '<stdin>',
      path: normalizePath(file ?? '<stdin>'),
      anchors: collectAnchors(source),
    };
  });

  const byPath = new Map<string, DocRecord>();
  const byKey = new Map<string, DocRecord>();
  const byBase = new Map<string, DocRecord>();
  for (const doc of docs) {
    const pathKey = doc.path.toLowerCase();
    if (!byPath.has(pathKey)) byPath.set(pathKey, doc);
    const workspaceKey = normalizeLinkKey(doc.path);
    if (!byKey.has(workspaceKey)) byKey.set(workspaceKey, doc);
    const base = workspaceKey.split('/').pop() ?? '';
    if (base !== '' && !byBase.has(base)) byBase.set(base, doc);
  }

  const exists = (path: string): boolean => {
    if (options.exists?.(path) === true) return true;
    return byPath.has(normalizePath(path).toLowerCase());
  };

  const extraDocs = new Map<string, DocRecord | null>();
  const docAt = (path: string): DocRecord | undefined => {
    const key = normalizePath(path).toLowerCase();
    const known = byPath.get(key);
    if (known !== undefined) return known;
    if (!MD_EXTENSION_RE.test(path)) return undefined;
    if (options.readFile === undefined) return undefined;
    const cached = extraDocs.get(key);
    if (cached !== undefined) return cached ?? undefined;
    let record: DocRecord | null = null;
    try {
      record = {
        label: path,
        path: normalizePath(path),
        anchors: collectAnchors(options.readFile(path)),
      };
    } catch {
      record = null;
    }
    extraDocs.set(key, record);
    return record ?? undefined;
  };

  const findDocByWikiTarget = (target: string): DocRecord | undefined => {
    const key = normalizeLinkKey(target);
    if (key === '') return undefined;
    const exact = byKey.get(key);
    if (exact !== undefined) return exact;
    const base = byBase.get(key);
    if (base !== undefined) return base;
    const suffix = `/${key}`;
    for (const [workspaceKey, doc] of byKey) {
      if (workspaceKey.endsWith(suffix)) return doc;
    }
    return undefined;
  };

  const issues: LinkIssue[] = [];
  let docIndex = 0;
  for (const source of options.sources) {
    const doc = docs[docIndex];
    const file = options.files[docIndex];
    docIndex += 1;
    if (doc === undefined) continue;
    const label = doc.label;
    const references = collectReferences(source);

    for (const reference of references) {
      if (reference.kind === 'wiki') {
        const target = reference.target.trim();
        if (target === '') continue;
        const display = reference.section === '' ? target : `${target}#${reference.section}`;
        let resolvedPath: string | null = null;
        const relativeBase = resolveFrom(file, target);
        const relativeCandidates = [relativeBase];
        if (!MD_EXTENSION_RE.test(relativeBase)) {
          relativeCandidates.push(`${relativeBase}.md`, `${relativeBase}.markdown`);
        }
        for (const candidate of relativeCandidates) {
          if (exists(candidate)) {
            resolvedPath = candidate;
            break;
          }
        }
        const indexed = resolvedPath === null ? findDocByWikiTarget(target) : undefined;
        if (resolvedPath === null && indexed === undefined) {
          issues.push({
            file: label,
            line: reference.line,
            column: reference.column,
            kind: 'wiki',
            target: display,
            message: `双链目标不存在：[[${display}]]`,
          });
          continue;
        }
        const targetDoc =
          indexed ?? (resolvedPath === null ? undefined : docAt(resolvedPath)) ?? undefined;
        if (
          reference.section !== '' &&
          targetDoc !== undefined &&
          !anchorExists(targetDoc, reference.section)
        ) {
          issues.push({
            file: label,
            line: reference.line,
            column: reference.column,
            kind: 'wiki',
            target: display,
            message: `双链小节不存在：[[${display}]]`,
          });
        }
        continue;
      }

      const rawDestination = reference.target.trim();
      if (rawDestination === '') continue;
      if (isExternal(rawDestination)) continue;
      const { path, fragment } = splitDestination(rawDestination);
      const decodedPath = decodeTarget(path);
      const isImage = reference.kind === 'image';

      if (decodedPath === '') {
        if (!isImage && fragment !== '' && !anchorExists(doc, fragment)) {
          issues.push({
            file: label,
            line: reference.line,
            column: reference.column,
            kind: 'link',
            target: rawDestination,
            message: `页内锚点不存在：#${decodeTarget(fragment)}`,
          });
        }
        continue;
      }

      const resolved = resolveFrom(file, decodedPath);
      let foundPath: string | null = null;
      if (exists(resolved)) foundPath = resolved;
      else if (!isImage && !hasExtension(decodedPath)) {
        for (const extension of ['.md', '.markdown']) {
          if (exists(`${resolved}${extension}`)) {
            foundPath = `${resolved}${extension}`;
            break;
          }
        }
      }
      if (foundPath === null) {
        issues.push({
          file: label,
          line: reference.line,
          column: reference.column,
          kind: reference.kind,
          target: rawDestination,
          message: isImage ? `图片不存在：${rawDestination}` : `链接目标不存在：${rawDestination}`,
        });
        continue;
      }
      if (!isImage && fragment !== '') {
        const targetDoc = docAt(foundPath);
        if (targetDoc !== undefined && !anchorExists(targetDoc, fragment)) {
          const isSelf = targetDoc === doc;
          issues.push({
            file: label,
            line: reference.line,
            column: reference.column,
            kind: 'link',
            target: rawDestination,
            message: isSelf
              ? `页内锚点不存在：#${decodeTarget(fragment)}`
              : `链接目标的锚点不存在：${rawDestination}`,
          });
        }
      }
    }
  }
  return issues;
}
