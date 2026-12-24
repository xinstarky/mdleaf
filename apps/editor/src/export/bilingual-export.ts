import { escapeHtml } from '../shared/html.js';
import { t } from '../shared/i18n.js';
import { stripMarkdownExtension } from '../shared/paths.js';
import { buildExportDocument } from './export.js';

export interface BilingualHtmlOptions {
  title: string;
  /** 导出文档的 HTML lang，例如 zh-CN / en；缺省按中文处理 */
  lang?: string;
  originalHtml: string;
  translatedHtml: string;
  originalLabel: string;
  translatedLabel: string;
}

const BILINGUAL_CSS = `
main.bilingual{max-width:76rem;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:2.5rem;align-items:start}
.bilingual-col{min-width:0}
.bilingual-col+.bilingual-col{border-left:1px solid var(--line);padding-left:2.5rem}
.bilingual-label{margin:0 0 1.25rem;color:var(--muted);font-size:.78rem;font-weight:650;letter-spacing:.08em;text-transform:uppercase}
.bilingual-col>.bilingual-label+*{margin-top:0}
@media (max-width:900px){main.bilingual{grid-template-columns:minmax(0,1fr)}.bilingual-col+.bilingual-col{border-left:0;padding-left:0;padding-top:1.5rem;border-top:1px solid var(--line)}}
@media print{.bilingual-col,.bilingual-label{break-inside:avoid}}
`;

export function bilingualFileName(name: string, target: string): string {
  const base = stripMarkdownExtension(name);
  const safeTarget =
    target
      .replace(/[\\/:*?"<>|\s]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32) || 'translated';
  return `${base === '' ? t('未命名') : base}.bilingual.${safeTarget}.html`;
}

export function buildBilingualHtml(options: BilingualHtmlOptions): string {
  const body = `<main class="bilingual">
<section class="bilingual-col">
<p class="bilingual-label">${escapeHtml(options.originalLabel)}</p>
${options.originalHtml}
</section>
<section class="bilingual-col">
<p class="bilingual-label">${escapeHtml(options.translatedLabel)}</p>
${options.translatedHtml}
</section>
</main>`;
  return buildExportDocument(options.title, body, BILINGUAL_CSS, undefined, options.lang);
}
