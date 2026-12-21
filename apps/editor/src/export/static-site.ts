import { joinPath } from '../app/bridge.js';
import type { WorkspaceKnowledge } from '../knowledge/knowledge.js';
import { relativeToRoot } from '../workspace/workspace.js';
import type { ExportLayoutOptions, ExportTemplateId } from './export-templates.js';

export interface StaticSiteEntry {
  /** 源绝对路径 */
  path: string;
  /** 相对工作区根（/ 分隔） */
  relative: string;
  /** 目标相对 HTML 路径 */
  htmlRelative: string;
  title: string;
}

export interface StaticSiteConfig {
  siteTitle: string;
  templateId: ExportTemplateId;
  layout: ExportLayoutOptions;
  includeHome: boolean;
}

export interface StaticSitePagesResult {
  pages: number;
  home: boolean;
  failed: string[];
}

export interface BuildStaticSiteOptions {
  entries: readonly StaticSiteEntry[];
  destDir: string;
  includeHome: boolean;
  renderPage: (entry: StaticSiteEntry) => Promise<string>;
  renderHome: (pages: readonly StaticSiteEntry[]) => Promise<string>;
  writeText: (path: string, contents: string) => Promise<void>;
}

const MARKDOWN_EXTENSION = /\.(?:md|markdown|mdx|txt)$/iu;
const UNTITLED = '未命名';

function splitPath(relative: string): string[] {
  return relative
    .replace(/\\/gu, '/')
    .replace(/^\.?\//u, '')
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.');
}

/** 把 Markdown 相对路径映射成对应的静态 HTML 相对路径。 */
export function staticPageHtmlRelative(relativeMd: string): string {
  const normalized = relativeMd.replace(/\\/gu, '/').replace(/^\.?\//u, '');
  const replaced = normalized.replace(MARKDOWN_EXTENSION, '.html');
  const slash = replaced.lastIndexOf('/');
  const dir = slash >= 0 ? replaced.slice(0, slash + 1) : '';
  const base = slash >= 0 ? replaced.slice(slash + 1) : replaced;
  if (base === '' || base.toLowerCase() === '.html') {
    return `${dir}${UNTITLED}.html`;
  }
  return replaced;
}

/** 计算两个相对 HTML 路径之间的相对链接，始终以 ./ 或 ../ 开头（或 /）。 */
export function relativeSiteLink(fromHtmlRelative: string, toHtmlRelative: string): string {
  const from = splitPath(fromHtmlRelative);
  const to = splitPath(toHtmlRelative);
  const fromDir = from.slice(0, -1);
  const fromBase = from[from.length - 1] ?? '';
  const toDir = to.slice(0, -1);
  const toBase = to[to.length - 1] ?? '';
  let common = 0;
  while (common < fromDir.length && common < toDir.length && fromDir[common] === toDir[common]) {
    common += 1;
  }
  const up = Array.from({ length: fromDir.length - common }, () => '..');
  const rest = [...toDir.slice(common), ...(toBase === '' ? [] : [toBase])];
  const parts = [...up, ...rest];
  const joined = parts.length === 0 ? `./${toBase === '' ? fromBase : toBase}` : parts.join('/');
  const prefixed = joined.startsWith('.') || joined.startsWith('/') ? joined : `./${joined}`;
  return prefixed
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/** 把双链目标解析成指向对应静态 HTML 页面的相对链接；未解析返回 null。 */
export function rewriteWikiLinkHref(
  index: WorkspaceKnowledge,
  root: string,
  fromMdPath: string,
  target: string,
  section: string,
): string | null {
  const resolved = index.resolveLink(target, fromMdPath);
  if (resolved === null) return null;
  const fromRelative = relativeToRoot(root, fromMdPath);
  if (fromRelative === null) return null;
  const toRelative = relativeToRoot(root, resolved.path);
  if (toRelative === null) return null;
  const link = relativeSiteLink(
    staticPageHtmlRelative(fromRelative),
    staticPageHtmlRelative(toRelative),
  );
  return section === '' ? link : `${link}#${encodeURIComponent(section)}`;
}

/** 把工作区全部页面写入目标目录，并可选生成首页。单页失败不影响其余页面。 */
export async function buildStaticSite(
  options: BuildStaticSiteOptions,
): Promise<StaticSitePagesResult> {
  const entries = [...options.entries].sort((left, right) =>
    left.htmlRelative < right.htmlRelative ? -1 : left.htmlRelative > right.htmlRelative ? 1 : 0,
  );
  let pages = 0;
  const failed: string[] = [];
  for (const entry of entries) {
    try {
      const html = await options.renderPage(entry);
      await options.writeText(joinPath(options.destDir, entry.htmlRelative), html);
      pages += 1;
    } catch {
      failed.push(entry.relative);
    }
  }
  let home = false;
  const hasIndex = entries.some((entry) => entry.htmlRelative === 'index.html');
  if (options.includeHome && !hasIndex) {
    try {
      const html = await options.renderHome(entries);
      await options.writeText(joinPath(options.destDir, 'index.html'), html);
      home = true;
    } catch {
      failed.push('index.html');
    }
  }
  return { pages, home, failed };
}
