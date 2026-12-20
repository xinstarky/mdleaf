import {
  desktopCreateShareTempDir,
  desktopHtmlToPdf,
  desktopListWorkspace,
  desktopPickFolder,
  desktopRead,
  desktopReadBinary,
  desktopSave,
  desktopSaveDocument,
  desktopStartLanShare,
  desktopStopLanShare,
  desktopWriteText,
  directoryOf,
  HTML_FILTER,
  inDesktop,
  joinPath,
  type LanShareInfo,
  nameOf,
} from '../app/bridge.js';
import type { ImageTools } from '../editor/image-tools.js';
import { decoratePreviewNodes, type PreviewOptions, renderAllMermaid } from '../editor/preview.js';
import type { WorkspaceKnowledge } from '../knowledge/knowledge.js';
import type { Settings, ThemeTone } from '../settings/settings.js';
import { previewEl } from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t, uiLanguage } from '../shared/i18n.js';
import { isPathSameOrInside } from '../shared/paths.js';
import { toast } from '../ui/toast.js';
import { relativeToRoot, type WorkspaceController } from '../workspace/workspace.js';
import { type BatchExportFormat, exportBatchWorkspace } from './batch-export.js';
import { bilingualFileName, buildBilingualHtml } from './bilingual-export.js';
import { buildDocx } from './docx.js';
import { buildEpub } from './epub.js';
import {
  buildExportDocument,
  downloadBinaryFile,
  downloadFile,
  escapeHtml,
  exportFileName,
  renderExportFragment,
  standaloneHtml,
} from './export.js';
import { findExportTemplate } from './export-templates.js';
import type { ExportDialogConfig } from './export-theme-dialog.js';
import {
  buildStaticSite,
  relativeSiteLink,
  rewriteWikiLinkHref,
  type StaticSiteConfig,
  type StaticSiteEntry,
  type StaticSitePagesResult,
  staticPageHtmlRelative,
} from './static-site.js';

const SITE_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
  ico: 'image/x-icon',
};

const SITE_TRAVERSAL: RegExp = /(?:^|[/\\])\.\.(?:[/\\]|$)/u;

export function siteImageMime(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  return SITE_IMAGE_MIME[extension] ?? 'application/octet-stream';
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function normalizePathForCompare(path: string): string {
  return path.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase();
}

export function workspaceFolderName(root: string): string {
  return nameOf(root.replace(/[\\/]+$/u, '')) || root;
}

export function staticSiteEntries(root: string, knowledge: WorkspaceKnowledge): StaticSiteEntry[] {
  const entries: StaticSiteEntry[] = [];
  for (const entry of knowledge.entries) {
    const relative = relativeToRoot(root, entry.path);
    if (relative === null) continue;
    const fallback = nameOf(entry.path).replace(/\.(?:md|markdown|mdx|txt)$/iu, '') || t('未命名');
    entries.push({
      path: entry.path,
      relative,
      htmlRelative: staticPageHtmlRelative(relative),
      title: entry.title.trim() || fallback,
    });
  }
  return entries;
}

export interface ExportFlowsDeps {
  getSettings(): Settings;
  getTheme(): ThemeTone;
  getFileName(): string;
  getWorkspaceController(): WorkspaceController | null;
  getKnowledgeIndex(): WorkspaceKnowledge | null;
  getKnowledgeRoot(): string | null;
  refreshKnowledgeIndex(): Promise<void>;
  requireLicense(): boolean;
  ensureTranslationConfigured(): boolean;
  getPreviewOptions(): PreviewOptions;
  renderMarkdownFragment(markdown: string): string;
  renderMarkdownSafeFragment(markdown: string): string;
  getCurrentTranslation(): { source: string; markdown: string; target: string } | null;
  imageTools: Pick<ImageTools, 'resolveExportImage'>;
  openBatchExportDialog(): void;
  openStaticSiteDialog(folderName: string): void;
  lanShareOpen(): void;
  lanShareSetGenerating(): void;
  lanShareSetInfo(info: LanShareInfo): void;
  lanShareSetError(message: string): void;
}

export interface ExportFlows {
  exportDocument(config?: ExportDialogConfig): Promise<void>;
  documentBaseName(): string;
  exportWord(): Promise<void>;
  exportEpub(): Promise<void>;
  buildStandaloneFromMarkdown(markdown: string, name: string): Promise<string>;
  batchExportWorkspace(): void;
  runBatchExport(format: BatchExportFormat): Promise<void>;
  exportStaticSiteFlow(): Promise<void>;
  runStaticSiteExport(config: StaticSiteConfig): Promise<void>;
  startLanShareFlow(): Promise<void>;
  exportBilingual(): Promise<void>;
  invalidateLanShare(): void;
}

export function createExportFlows(deps: ExportFlowsDeps): ExportFlows {
  let lanShareToken = 0;

  /** 导出文档使用的语言标记：英文界面输出 en，其余按中文处理 */
  function exportLanguage(): string {
    return uiLanguage() === 'en' ? 'en' : 'zh-CN';
  }

  async function exportDocument(
    config: ExportDialogConfig = { templateId: 'default', layout: {} },
  ): Promise<void> {
    if (!deps.requireLicense()) return;
    const fileName = deps.getFileName();
    const name = exportFileName(fileName);
    const title = fileName.replace(/\.(md|markdown|mdx|txt)$/iu, '');
    // 懒渲染下屏幕外的图表可能还没生成 SVG，导出前先补齐
    await renderAllMermaid(previewEl, deps.getPreviewOptions());
    const html = await standaloneHtml(
      title === '' ? t('未命名') : title,
      previewEl,
      deps.imageTools.resolveExportImage,
      config.templateId,
      config.layout,
      exportLanguage(),
    );
    try {
      if (inDesktop()) {
        const target = await desktopSave(null, html, name, HTML_FILTER);
        if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
      } else {
        downloadFile(name, html, 'text/html');
        toast(t('已导出 HTML'), 'success');
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError'))
        toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  function documentBaseName(): string {
    const fileName = deps.getFileName();
    const base = fileName.replace(/\.(md|markdown|mdx|txt)$/iu, '');
    return base === '' ? t('未命名') : base;
  }

  async function exportWord(): Promise<void> {
    if (!deps.requireLicense()) return;
    try {
      await renderAllMermaid(previewEl, deps.getPreviewOptions());
      const base = documentBaseName();
      const bytes = buildDocx(previewEl, base);
      if (inDesktop()) {
        const target = await desktopSaveDocument(`${base}.docx`, bytes, 'docx');
        if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
      } else {
        downloadBinaryFile(
          `${base}.docx`,
          bytes,
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
        toast(t('已导出 Word 文档'), 'success');
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError'))
        toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function exportEpub(): Promise<void> {
    if (!deps.requireLicense()) return;
    try {
      await renderAllMermaid(previewEl, deps.getPreviewOptions());
      const base = documentBaseName();
      const bytes = await buildEpub(previewEl, base, {
        resolveImage: deps.imageTools.resolveExportImage,
        lang: exportLanguage(),
      });
      if (inDesktop()) {
        const target = await desktopSaveDocument(`${base}.epub`, bytes, 'epub');
        if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
      } else {
        downloadBinaryFile(`${base}.epub`, bytes, 'application/epub+zip');
        toast(t('已导出 EPUB'), 'success');
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError'))
        toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function buildStandaloneFromMarkdown(markdown: string, name: string): Promise<string> {
    const settings = deps.getSettings();
    const container = document.createElement('div');
    container.className = 'markdown-body';
    container.innerHTML = deps.renderMarkdownFragment(markdown);
    const options: PreviewOptions = {
      theme: deps.getTheme(),
      math: settings.math,
      mermaid: settings.mermaid,
    };
    decoratePreviewNodes([container], options);
    await renderAllMermaid(container, options);
    const title = name.replace(/\.(md|markdown|mdx|txt)$/iu, '');
    return standaloneHtml(
      title === '' ? t('未命名') : title,
      container,
      undefined,
      'default',
      {},
      exportLanguage(),
    );
  }

  function batchExportWorkspace(): void {
    if (!deps.requireLicense()) return;
    if (!inDesktop()) {
      toast(t('批量导出仅在桌面端可用'), 'warning', 3200);
      return;
    }
    const sourceRoot = deps.getWorkspaceController()?.root() ?? null;
    if (sourceRoot === null) {
      toast(t('请先打开工作区文件夹'), 'warning', 3200);
      return;
    }
    deps.openBatchExportDialog();
  }

  async function runBatchExport(format: BatchExportFormat): Promise<void> {
    const sourceRoot = deps.getWorkspaceController()?.root() ?? null;
    if (sourceRoot === null) {
      toast(t('请先打开工作区文件夹'), 'warning', 3200);
      return;
    }
    try {
      const destDir = await desktopPickFolder();
      if (destDir === null) return;
      if (normalizePathForCompare(destDir) === normalizePathForCompare(sourceRoot)) {
        toast(t('输出文件夹不能与工作区相同'), 'warning', 3200);
        return;
      }
      const result = await exportBatchWorkspace({
        sourceRoot,
        destDir,
        format,
        listFiles: desktopListWorkspace,
        renderHtml: async (file) => {
          const doc = await desktopRead(file);
          return buildStandaloneFromMarkdown(doc.contents, doc.name);
        },
        writeText: desktopWriteText,
        htmlToPdf: desktopHtmlToPdf,
      });
      toast(
        t('已导出 {html} 个 HTML、{pdf} 个 PDF', { html: result.html, pdf: result.pdf }),
        'success',
      );
      if (result.failed.length > 0) {
        toast(t('{count} 个文件导出失败', { count: result.failed.length }), 'warning', 4200);
      }
    } catch (error) {
      toast(t('批量导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function resolveSiteImage(sourceFilePath: string, src: string): Promise<string | null> {
    const raw = src.trim();
    if (raw === '' || raw.startsWith('#')) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(raw)) return null;
    if (/^[\\/]/u.test(raw) || SITE_TRAVERSAL.test(raw)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (decoded === '' || decoded.startsWith('#')) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(decoded)) return null;
    if (/^[\\/]/u.test(decoded) || SITE_TRAVERSAL.test(decoded)) return null;
    const path = joinPath(directoryOf(sourceFilePath), decoded);
    try {
      const bytes = await desktopReadBinary(path);
      return `data:${siteImageMime(path)};base64,${bytesToBase64(bytes)}`;
    } catch {
      return null;
    }
  }

  function buildSiteHomeHtml(config: StaticSiteConfig, pages: readonly StaticSiteEntry[]): string {
    const title = config.siteTitle.trim() || t('我的文档站点');
    const items = [...pages]
      .map(
        (page) =>
          `<li><a href="${escapeHtml(relativeSiteLink('index.html', page.htmlRelative))}">${escapeHtml(page.title)}</a></li>`,
      )
      .join('\n');
    const bodyHtml = `<main class="site-index">\n<h1>${escapeHtml(title)}</h1>\n<ul>\n${items}\n</ul>\n</main>`;
    const templateCss = findExportTemplate(config.templateId)?.css ?? '';
    const siteCss = `${templateCss}\n.site-index ul{list-style:none;padding:0}.site-index li{margin:.5em 0;padding-bottom:.5em;border-bottom:1px solid var(--line)}.site-index a{border:0;font-weight:600}`;
    return buildExportDocument(title, bodyHtml, siteCss, config.layout, exportLanguage());
  }

  async function renderMarkdownForSite(
    root: string,
    knowledge: WorkspaceKnowledge | null,
    sourcePath: string,
    markdown: string,
    title: string,
    config: StaticSiteConfig,
  ): Promise<string> {
    const settings = deps.getSettings();
    const container = document.createElement('div');
    container.className = 'markdown-body';
    container.innerHTML = deps.renderMarkdownFragment(markdown);
    const options: PreviewOptions = {
      theme: deps.getTheme(),
      math: settings.math,
      mermaid: settings.mermaid,
    };
    decoratePreviewNodes([container], options);
    await renderAllMermaid(container, options);
    if (knowledge !== null) {
      for (const anchor of [...container.querySelectorAll<HTMLAnchorElement>('a.wiki-link')]) {
        const target = anchor.dataset.wikiTarget ?? '';
        const section = anchor.dataset.wikiSection ?? '';
        const href = rewriteWikiLinkHref(knowledge, root, sourcePath, target, section);
        if (href !== null) {
          anchor.setAttribute('href', href);
          delete anchor.dataset.wikiTarget;
          delete anchor.dataset.wikiSection;
        } else {
          const span = document.createElement('span');
          span.className = 'wiki-link unresolved';
          span.textContent = anchor.textContent ?? '';
          anchor.replaceWith(span);
        }
      }
    }
    return standaloneHtml(
      title,
      container,
      (src) => resolveSiteImage(sourcePath, src),
      config.templateId,
      config.layout,
      exportLanguage(),
    );
  }

  async function buildSiteIntoDirectory(
    root: string,
    destDir: string,
    config: StaticSiteConfig,
    knowledge: WorkspaceKnowledge,
  ): Promise<StaticSitePagesResult> {
    const entries = staticSiteEntries(root, knowledge);
    return buildStaticSite({
      entries,
      destDir,
      includeHome: config.includeHome,
      writeText: desktopWriteText,
      renderPage: async (entry) => {
        const doc = await desktopRead(entry.path);
        return renderMarkdownForSite(
          root,
          knowledge,
          entry.path,
          doc.contents,
          entry.title,
          config,
        );
      },
      renderHome: async (pages) => buildSiteHomeHtml(config, pages),
    });
  }

  async function exportStaticSiteFlow(): Promise<void> {
    if (!deps.requireLicense()) return;
    if (!inDesktop()) {
      toast(t('静态站点导出仅在桌面端可用'), 'warning', 3200);
      return;
    }
    const root = deps.getWorkspaceController()?.root() ?? null;
    if (root === null) {
      toast(t('请先打开工作区文件夹'), 'warning', 3200);
      return;
    }
    if (deps.getKnowledgeIndex() === null || deps.getKnowledgeRoot() !== root) {
      await deps.refreshKnowledgeIndex();
    }
    if (deps.getKnowledgeIndex() === null || deps.getKnowledgeRoot() !== root) {
      toast(t('导出静态站点失败：{error}', { error: t('无法读取工作区文档列表') }), 'error', 4200);
      return;
    }
    deps.openStaticSiteDialog(workspaceFolderName(root));
  }

  async function runStaticSiteExport(config: StaticSiteConfig): Promise<void> {
    const root = deps.getWorkspaceController()?.root() ?? null;
    if (root === null) {
      toast(t('请先打开工作区文件夹'), 'warning', 3200);
      return;
    }
    const knowledge = deps.getKnowledgeIndex();
    if (knowledge === null || deps.getKnowledgeRoot() !== root) {
      toast(t('导出静态站点失败：{error}', { error: t('无法读取工作区文档列表') }), 'error', 4200);
      return;
    }
    try {
      const destDir = await desktopPickFolder();
      if (destDir === null) return;
      if (isPathSameOrInside(destDir, root)) {
        toast(t('输出文件夹不能与工作区相同或位于工作区内'), 'warning', 3200);
        return;
      }
      const result = await buildSiteIntoDirectory(root, destDir, config, knowledge);
      toast(t('已生成静态站点：{pages} 个页面', { pages: result.pages }), 'success');
      if (result.failed.length > 0) {
        toast(t('{count} 个页面生成失败', { count: result.failed.length }), 'warning', 4200);
      }
    } catch (error) {
      toast(t('导出静态站点失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function startLanShareFlow(): Promise<void> {
    if (!deps.requireLicense()) return;
    if (!inDesktop()) {
      toast(t('局域网分享仅在桌面端可用'), 'warning', 3200);
      return;
    }
    const root = deps.getWorkspaceController()?.root() ?? null;
    if (root === null) {
      toast(t('请先打开工作区文件夹'), 'warning', 3200);
      return;
    }
    const token = ++lanShareToken;
    deps.lanShareOpen();
    deps.lanShareSetGenerating();
    try {
      if (deps.getKnowledgeIndex() === null || deps.getKnowledgeRoot() !== root) {
        await deps.refreshKnowledgeIndex();
      }
      if (token !== lanShareToken) return;
      const knowledge = deps.getKnowledgeIndex();
      if (knowledge === null || deps.getKnowledgeRoot() !== root) {
        throw new Error(t('无法读取工作区文档列表'));
      }
      const tempDir = await desktopCreateShareTempDir();
      if (token !== lanShareToken) return;
      const config: StaticSiteConfig = {
        siteTitle: workspaceFolderName(root),
        templateId: 'default',
        layout: { includeToc: true, paper: 'a4', header: '', footer: '' },
        includeHome: true,
      };
      await buildSiteIntoDirectory(root, tempDir, config, knowledge);
      if (token !== lanShareToken) return;
      const info = await desktopStartLanShare(tempDir);
      if (token !== lanShareToken) {
        await desktopStopLanShare().catch(() => undefined);
        return;
      }
      deps.lanShareSetInfo(info);
    } catch (error) {
      if (token !== lanShareToken) return;
      const message = errorMessage(error);
      deps.lanShareSetError(t('启动局域网分享失败：{error}', { error: message }));
      toast(t('启动局域网分享失败：{error}', { error: message }), 'error', 4200);
    }
  }

  async function exportBilingual(): Promise<void> {
    if (!deps.requireLicense()) return;
    const current = deps.getCurrentTranslation();
    if (current === null) {
      if (!deps.ensureTranslationConfigured()) return;
      toast(t('请先在预览区切换到「译文」生成翻译后再导出'), 'info');
      return;
    }
    try {
      const settings = deps.getSettings();
      // 与独立 HTML 导出走同一条增强管线：公式、Mermaid 图表与本地图片都要处理，
      // 不能把内核原始 HTML 直接塞进导出文件（否则公式/图表显示源码、本地图片失联）。
      const options: PreviewOptions = {
        theme: deps.getTheme(),
        math: settings.math,
        mermaid: settings.mermaid,
      };
      const originalContainer = document.createElement('div');
      originalContainer.className = 'markdown-body';
      originalContainer.innerHTML = deps.renderMarkdownFragment(current.source);
      const translatedContainer = document.createElement('div');
      translatedContainer.className = 'markdown-body';
      translatedContainer.innerHTML = deps.renderMarkdownSafeFragment(current.markdown);
      decoratePreviewNodes([originalContainer, translatedContainer], options);
      await Promise.all([
        renderAllMermaid(originalContainer, options),
        renderAllMermaid(translatedContainer, options),
      ]);
      const originalHtml = await renderExportFragment(
        originalContainer,
        deps.imageTools.resolveExportImage,
      );
      const translatedHtml = await renderExportFragment(
        translatedContainer,
        deps.imageTools.resolveExportImage,
      );
      const fileName = deps.getFileName();
      const title = fileName.replace(/\.(md|markdown|mdx|txt)$/iu, '');
      const html = buildBilingualHtml({
        title: title === '' ? t('未命名') : title,
        originalHtml,
        translatedHtml,
        originalLabel: t('原文'),
        translatedLabel: t('译文 · {language}', { language: current.target }),
        lang: exportLanguage(),
      });
      const name = bilingualFileName(fileName, current.target);
      if (inDesktop()) {
        const target = await desktopSave(null, html, name, HTML_FILTER);
        if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
      } else {
        downloadFile(name, html, 'text/html');
        toast(t('已导出双语对照 HTML'), 'success');
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError'))
        toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  return {
    exportDocument,
    documentBaseName,
    exportWord,
    exportEpub,
    buildStandaloneFromMarkdown,
    batchExportWorkspace,
    runBatchExport,
    exportStaticSiteFlow,
    runStaticSiteExport,
    startLanShareFlow,
    exportBilingual,
    invalidateLanShare: () => {
      lanShareToken += 1;
    },
  };
}
