import katex from 'katex';
import {
  type ExportLayoutOptions,
  type ExportTemplateId,
  findExportPaper,
  findExportTemplate,
} from './export-templates.js';
import { t } from './i18n.js';

const EXPORT_CSS = `:root{color-scheme:light dark;--bg:#fff;--fg:#26231f;--muted:#6b665f;--line:#e5e1da;--soft:#f4f2ee;--accent:#2563eb;--code:#f7f6f3}
@media (prefers-color-scheme:dark){:root{--bg:#14161b;--fg:#e8e6e1;--muted:#a19c93;--line:#2a2d35;--soft:#1c1f26;--accent:#7aa2ff;--code:#11141a}}
*{box-sizing:border-box}
body{margin:0;padding:3rem 1.25rem 5rem;background:var(--bg);color:var(--fg);font:16px/1.8 ui-sans-serif,system-ui,-apple-system,"Segoe UI","Noto Sans SC",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:46rem;margin:0 auto}
h1,h2,h3,h4,h5,h6{margin:2em 0 .6em;font-weight:650;line-height:1.3;letter-spacing:-.01em}
h1{font-size:2em;margin-top:0}
h2{font-size:1.5em}
h3{font-size:1.25em}
h4{font-size:1.1em}
p{margin:.9em 0}
a{color:var(--accent);text-decoration:none;border-bottom:1px solid color-mix(in srgb,var(--accent) 30%,transparent)}
a:hover{border-bottom-color:var(--accent)}
strong{font-weight:650}
code{padding:.15em .4em;border-radius:5px;background:var(--soft);border:1px solid var(--line);font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:.88em}
pre{margin:1.2em 0;padding:1rem 1.1rem;border:1px solid var(--line);border-radius:10px;background:var(--code);overflow:auto;line-height:1.65}
pre code{padding:0;border:0;background:none;font-size:.88em;white-space:pre}
blockquote{margin:1.2em 0;padding:.2em 1em;color:var(--muted);border-left:3px solid var(--line);background:color-mix(in srgb,var(--soft) 55%,transparent);border-radius:0 8px 8px 0}
blockquote p{margin:.5em 0}
ul,ol{padding-left:1.5em}
li{margin:.3em 0}
li>input[type=checkbox]{margin:0 .45em 0 -1.3em;vertical-align:middle;accent-color:var(--accent)}
img{max-width:100%;height:auto;border-radius:8px}
hr{height:1px;border:0;background:var(--line);margin:2.2em 0}
table{border-collapse:collapse;margin:1.2em 0;width:100%;font-size:.95em}
th,td{padding:.5em .75em;border:1px solid var(--line);text-align:left}
th{background:var(--soft);font-weight:600}
.table-wrap{overflow-x:auto}
.admonition{margin:1.2em 0;padding:.55em 1em;border-left:3px solid var(--accent);background:color-mix(in srgb,var(--accent) 7%,transparent);border-radius:0 8px 8px 0}
.admonition-title{margin:.2em 0 .4em;font-weight:650}
.admonition.tip{border-color:#16a34a}.admonition.tip .admonition-title{color:#15803d}
.admonition.warning{border-color:#d97706}.admonition.warning .admonition-title{color:#b45309}
.admonition.danger{border-color:#dc2626}.admonition.danger .admonition-title{color:#b91c1c}
.admonition.info,.admonition.note{border-color:var(--accent)}
.table-of-contents{margin:1.2em 0;padding:.8em 1.1em;background:var(--soft);border:1px solid var(--line);border-radius:10px}
.table-of-contents ul{margin:.2em 0;padding-left:1.2em}
.table-of-contents a{border:0}
.footnotes{margin-top:3em;padding-top:.8em;border-top:1px solid var(--line);font-size:.92em;color:var(--muted)}
.footnote-backref{margin-left:.35em;border:0}
.math.display{display:block;margin:1.4em 0;text-align:center;overflow-x:auto;font-size:1.05em}
.math.inline{font-size:1.02em}
.math math{font-size:1.05em}
pre.mermaid{display:flex;justify-content:center;padding:1.2em;background:transparent}
pre.mermaid svg{max-width:100%;height:auto}
.hljs-comment,.hljs-quote{color:#8a8378;font-style:italic}
.hljs-keyword,.hljs-selector-tag,.hljs-literal{color:#a626a4}
.hljs-string,.hljs-attr,.hljs-template-tag{color:#0a7a3f}
.hljs-number,.hljs-symbol,.hljs-bullet{color:#b45309}
.hljs-title,.hljs-section,.hljs-name{color:#1d4ed8}
.hljs-built_in,.hljs-type{color:#0f766e}
.hljs-meta{color:#6b665f}
@media (prefers-color-scheme:dark){.hljs-comment,.hljs-quote{color:#7d766b}.hljs-keyword,.hljs-selector-tag,.hljs-literal{color:#c678dd}.hljs-string,.hljs-attr,.hljs-template-tag{color:#98c379}.hljs-number,.hljs-symbol,.hljs-bullet{color:#d19a66}.hljs-title,.hljs-section,.hljs-name{color:#61afef}.hljs-built_in,.hljs-type{color:#56b6c2}}
@media print{body{padding:0;background:#fff;color:#000}main{max-width:none}a{color:inherit;border:0}pre,blockquote,.admonition,.table-of-contents{break-inside:avoid}}`;

/**
 * 导出物是纯静态文档：Mermaid 已经渲染成内联 SVG，公式已经展开成 MathML，
 * 排版只靠下面的内联样式——没有一行脚本是必需的。
 *
 * 所以这里刻意不给 script-src：`default-src 'none'` 直接禁止脚本执行，
 * 文档里带过来的 `<img onerror=…>` 一类内联事件处理器属性也一并失效。
 * 用户从「允许原始 HTML」的预览里导出时，导出物不会再成为二次传播的攻击载体。
 *
 * img/font 的取值范围比字面上最严的写法宽一档：导出文档里的图片常常是原始链接
 * （远程图片或相对路径，见 inlineImages 只在能读到本地文件时才转 data URL），
 * 收紧到 `data: blob:` 会让用户的图片在导出物里集体失踪。图片不是脚本执行面，
 * 放开它不削弱上面那条防线。
 * 其中 `http:` 也是**有意保留**的（老文档与内网图床仍在用 http 链接）；
 * 这条放宽的隐私后果——「打开导出 HTML 会向文档中的远程图片发请求（http/https）」
 * ——写在 PRIVACY.md 的「网络访问」一节，两处要一起改，别只动一边。
 */
const EXPORT_CSP =
  "default-src 'none'; img-src 'self' data: blob: https: http:; style-src 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; form-action 'none'";

const LAYOUT_CSS = `.export-header{max-width:46rem;margin:0 auto;padding:.75rem 1.25rem;color:var(--muted);font-size:.85rem;border-bottom:1px solid var(--line)}
.export-footer{max-width:46rem;margin:2rem auto 0;padding:.75rem 1.25rem;color:var(--muted);font-size:.85rem;border-top:1px solid var(--line)}
.export-toc{max-width:46rem;margin:1.5rem auto;padding:.8rem 1.1rem;border:1px solid var(--line);border-radius:10px;background:var(--soft)}
.export-toc strong{display:block;margin-bottom:.35rem}
.export-toc ul{margin:.2em 0;padding-left:1.2em}
.export-toc li{margin:.2em 0}
.export-toc a{border:0}
.export-toc .toc-level-2{margin-left:1em}
.export-toc .toc-level-3{margin-left:2em}`;

export const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"]/gu,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] as string,
  );

function replaceMath(clone: HTMLElement): void {
  for (const element of clone.querySelectorAll<HTMLElement>('[data-tex]')) {
    const source = element.getAttribute('data-tex') ?? '';
    if (source === '') continue;
    const display = element.classList.contains('display') || element.tagName === 'DIV';
    try {
      element.innerHTML = katex.renderToString(source, {
        displayMode: display,
        output: 'mathml',
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      element.classList.add('math-rendered');
    } catch {
      element.textContent = source;
    }
  }
}

function cleanClone(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  for (const element of clone.querySelectorAll('.heading-anchor, .code-copy, .diagram-error'))
    element.remove();
  for (const box of clone.querySelectorAll<HTMLInputElement>('input.task-checkbox')) {
    box.classList.remove('task-checkbox');
    box.disabled = true;
    box.removeAttribute('aria-label');
    box.removeAttribute('title');
  }
  for (const item of clone.querySelectorAll<HTMLElement>('li[data-task-line]')) {
    item.removeAttribute('data-task-line');
  }
  for (const head of clone.querySelectorAll('.code-head')) head.remove();
  for (const wrapper of clone.querySelectorAll('.code-block')) {
    const pre = wrapper.querySelector('pre');
    if (pre !== null) wrapper.replaceWith(pre);
  }
  for (const wrapper of clone.querySelectorAll('.table-wrap')) {
    const table = wrapper.querySelector('table');
    if (table !== null) wrapper.replaceWith(table);
  }
  for (const image of clone.querySelectorAll<HTMLImageElement>('img')) {
    const original = image.dataset.originalSrc;
    if (original !== undefined) image.src = original;
    delete image.dataset.originalSrc;
    image.classList.remove('zoomable');
    image.removeAttribute('loading');
  }
  // 原始 HTML 里夹带的 meta refresh 不受 CSP 的 default-src 约束，打开导出文件会被劫持跳转
  for (const meta of clone.querySelectorAll('meta')) {
    const equiv = (meta.getAttribute('http-equiv') ?? '').trim().toLowerCase();
    if (equiv === 'refresh') meta.remove();
  }
  replaceMath(clone);
  return clone;
}

export type ImageDataResolver = (src: string) => Promise<string | null>;

async function inlineImages(clone: HTMLElement, resolve: ImageDataResolver): Promise<void> {
  const images = [...clone.querySelectorAll<HTMLImageElement>('img')];
  await Promise.all(
    images.map(async (image) => {
      const original = image.dataset.originalSrc;
      if (original === undefined) return;
      const data = await resolve(original).catch(() => null);
      if (data === null) return;
      image.src = data;
      // 已经内嵌成 data URL，cleanClone 不要再把 src 还原成相对路径
      delete image.dataset.originalSrc;
    }),
  );
}

/**
 * 用当前预览的最终 DOM（含高亮 / 图表 / 公式）生成独立 HTML。
 * 传入 resolveImage 时，桌面端会把本地图片转成 data URL，导出的单文件可独立分发。
 */
export function buildExportDocument(
  title: string,
  bodyHtml: string,
  extraCss?: string,
  layout?: ExportLayoutOptions,
  lang?: string,
): string {
  const htmlLang = lang === 'en' ? 'en' : 'zh-CN';
  const header = layout?.header?.trim() ?? '';
  const footer = layout?.footer?.trim() ?? '';
  const paper = layout?.paper === undefined ? undefined : findExportPaper(layout.paper);
  const hasLayout =
    header !== '' || footer !== '' || paper !== undefined || layout?.includeToc === true;
  const layoutCss = hasLayout
    ? `${LAYOUT_CSS}${paper === undefined ? '' : `\n${paper.pageRule}`}`
    : '';
  const headerHtml =
    header === '' ? '' : `<header class="export-header">${escapeHtml(header)}</header>\n`;
  const footerHtml =
    footer === '' ? '' : `\n<footer class="export-footer">${escapeHtml(footer)}</footer>`;
  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}" />
<title>${escapeHtml(title)}</title>
<style>${EXPORT_CSS}${extraCss ?? ''}${layoutCss === '' ? '' : `\n${layoutCss}`}</style>
</head>
<body>
${headerHtml}${bodyHtml}${footerHtml}
</body>
</html>
`;
}

function buildTocHtml(cleaned: HTMLElement, lang?: string): string {
  const headings = [...cleaned.querySelectorAll('h1, h2, h3')];
  const used = new Set<string>();
  for (const element of cleaned.querySelectorAll('[id]')) {
    const id = element.getAttribute('id');
    if (id !== null && id !== '') used.add(id);
  }
  let counter = 0;
  const items = headings
    .map((heading) => {
      let id = heading.getAttribute('id') ?? '';
      if (id === '') {
        do {
          counter += 1;
          id = `export-heading-${counter}`;
        } while (used.has(id));
        heading.setAttribute('id', id);
        used.add(id);
      }
      const level = Number.parseInt(heading.tagName.slice(1), 10);
      const levelClass = level > 1 ? ` class="toc-level-${level}"` : '';
      const text = heading.textContent?.trim() ?? '';
      return `<li${levelClass}><a href="#${escapeHtml(id)}">${escapeHtml(text)}</a></li>`;
    })
    .join('');
  const label = lang === 'en' ? 'Contents' : '目录';
  return `<nav class="export-toc"><strong>${label}</strong><ul>${items}</ul></nav>`;
}

export async function standaloneHtml(
  title: string,
  preview: HTMLElement,
  resolveImage?: ImageDataResolver,
  templateId: ExportTemplateId = 'default',
  layout?: ExportLayoutOptions,
  lang?: string,
): Promise<string> {
  const clone = preview.cloneNode(true) as HTMLElement;
  if (resolveImage !== undefined) await inlineImages(clone, resolveImage);
  const cleaned = cleanClone(clone);
  const content =
    layout?.includeToc === true
      ? `${buildTocHtml(cleaned, lang)}\n${cleaned.innerHTML}`
      : cleaned.innerHTML;
  const template = findExportTemplate(templateId);
  return buildExportDocument(title, `<main>\n${content}</main>`, template?.css, layout, lang);
}

/** 清理一段离屏渲染容器并返回可嵌入导出物的 HTML（供双语导出等非 previewEl 场景复用）。 */
export async function renderExportFragment(
  source: HTMLElement,
  resolveImage?: ImageDataResolver,
): Promise<string> {
  const clone = source.cloneNode(true) as HTMLElement;
  if (resolveImage !== undefined) await inlineImages(clone, resolveImage);
  return cleanClone(clone).innerHTML;
}

export function exportFileName(name: string): string {
  const base = name.replace(/\.(md|markdown|mdx|txt)$/iu, '');
  return `${base === '' ? t('未命名') : base}.html`;
}

export function downloadFile(name: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBinaryFile(name: string, bytes: Uint8Array, mime: string): void {
  const copy = new Uint8Array(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
