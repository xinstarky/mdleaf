import { joinPath } from '../app/bridge.js';
import { stripMarkdownExtension } from '../shared/paths.js';
import { relativeToRoot } from '../workspace/workspace.js';

export type BatchExportFormat = 'html' | 'pdf' | 'both';

export interface BatchExportOptions {
  sourceRoot: string;
  destDir: string;
  format: BatchExportFormat;
  listFiles: (root: string) => Promise<string[]>;
  renderHtml: (filePath: string) => Promise<string>;
  writeText: (path: string, contents: string) => Promise<void>;
  htmlToPdf: (html: string, pdfPath: string) => Promise<void>;
}

export interface BatchExportResult {
  html: number;
  pdf: number;
  failed: string[];
}

function withExtension(relative: string, extension: '.html' | '.pdf'): string {
  const slash = relative.lastIndexOf('/');
  const directory = slash >= 0 ? relative.slice(0, slash + 1) : '';
  const name = slash >= 0 ? relative.slice(slash + 1) : relative;
  const base = stripMarkdownExtension(name);
  return `${directory}${base === '' ? '未命名' : base}${extension}`;
}

export async function exportBatchWorkspace(
  options: BatchExportOptions,
): Promise<BatchExportResult> {
  const files = await options.listFiles(options.sourceRoot);
  const result: BatchExportResult = { html: 0, pdf: 0, failed: [] };

  for (const file of files) {
    const relative = relativeToRoot(options.sourceRoot, file);
    if (relative === null) {
      result.failed.push(file);
      continue;
    }
    try {
      let html: string | null = null;
      if (options.format === 'html' || options.format === 'both') {
        html = await options.renderHtml(file);
        const htmlPath = joinPath(options.destDir, withExtension(relative, '.html'));
        await options.writeText(htmlPath, html);
        result.html += 1;
      }
      if (options.format === 'pdf' || options.format === 'both') {
        const document = html ?? (await options.renderHtml(file));
        const pdfPath = joinPath(options.destDir, withExtension(relative, '.pdf'));
        await options.htmlToPdf(document, pdfPath);
        result.pdf += 1;
      }
    } catch {
      result.failed.push(relative);
    }
  }

  return result;
}
