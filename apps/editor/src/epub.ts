import { createZip, type ZipEntry } from './zip.js';

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const EPUB_CSS = `body{margin:0;padding:0 4%;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI","Noto Sans SC",serif;line-height:1.8;color:#26231f}
h1,h2,h3,h4,h5,h6{margin:1.6em 0 .6em;font-weight:650;line-height:1.3}
h1{font-size:2em;margin-top:.6em}
h2{font-size:1.5em}
h3{font-size:1.25em}
p{margin:.9em 0}
a{color:#2563eb;text-decoration:none}
strong{font-weight:650}
code{padding:.12em .35em;border-radius:4px;background:#f4f2ee;border:1px solid #e5e1da;font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:.88em}
pre{margin:1.2em 0;padding:1em;border:1px solid #e5e1da;border-radius:8px;background:#f7f6f3;overflow:auto;line-height:1.6}
pre code{padding:0;border:0;background:none;white-space:pre}
blockquote{margin:1.2em 0;padding:.2em 1em;color:#6b665f;border-left:3px solid #e5e1da;background:#f7f6f3}
ul,ol{padding-left:1.5em}
li{margin:.3em 0}
img{max-width:100%;height:auto;border-radius:6px}
hr{height:1px;border:0;background:#e5e1da;margin:2em 0}
table{border-collapse:collapse;margin:1.2em 0;width:100%;font-size:.95em}
th,td{padding:.5em .7em;border:1px solid #e5e1da;text-align:left}
th{background:#f4f2ee;font-weight:600}
.math.display{display:block;margin:1.2em 0;text-align:center}
`;

function sanitizeXmlText(text: string): string {
  let result = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const invalid =
      code <= 8 ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 0xfffe ||
      code === 0xffff;
    if (!invalid) result += char;
  }
  return result;
}

function escapeText(text: string): string {
  return sanitizeXmlText(text)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;');
}

function escapeAttr(text: string): string {
  return sanitizeXmlText(text)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');
}

/** 把 DOM 节点序列化为合法 XHTML 片段：空元素自闭合、属性与文本均转义。 */
export function serializeXhtml(node: Node): string {
  if (node.nodeType === 3) return escapeText(node.textContent ?? '');
  if (node.nodeType === 8) return `<!--${sanitizeXmlText(node.textContent ?? '')}-->`;
  if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return '';
  if (node.nodeType === 9 || node.nodeType === 11) {
    let result = '';
    for (const child of node.childNodes) result += serializeXhtml(child);
    return result;
  }
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  let attrs = '';
  for (const attribute of element.attributes) {
    attrs += ` ${attribute.name.toLowerCase()}="${escapeAttr(attribute.value)}"`;
  }
  if (VOID_ELEMENTS.has(tag)) return `<${tag}${attrs} />`;
  let children = '';
  for (const child of element.childNodes) children += serializeXhtml(child);
  return `<${tag}${attrs}>${children}</${tag}>`;
}

function serializeChildren(node: Node): string {
  let result = '';
  for (const child of node.childNodes) result += serializeXhtml(child);
  return result;
}

function isDisplayMath(element: Element): boolean {
  return (
    element.classList.contains('display') ||
    element.tagName.toLowerCase() === 'div' ||
    element.classList.contains('math-display')
  );
}

function prepareEpubClone(preview: HTMLElement): HTMLElement {
  const clone = preview.cloneNode(true) as HTMLElement;
  for (const element of clone.querySelectorAll(
    '.heading-anchor, .code-copy, .code-head, .diagram-error',
  )) {
    element.remove();
  }
  for (const element of clone.querySelectorAll<HTMLElement>('[data-tex]')) {
    const source = element.getAttribute('data-tex') ?? '';
    element.textContent = isDisplayMath(element) ? `$$${source}$$` : `$${source}$`;
    element.removeAttribute('data-tex');
  }
  for (const element of clone.querySelectorAll('pre.mermaid')) {
    element.textContent = '[图表]';
  }
  for (const box of clone.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
    const checked = box.checked || box.hasAttribute('checked');
    box.replaceWith(clone.ownerDocument.createTextNode(checked ? '☑' : '☐'));
  }
  for (const image of clone.querySelectorAll<HTMLImageElement>('img')) {
    const original = image.dataset.originalSrc;
    if (original !== undefined) image.src = original;
    delete image.dataset.originalSrc;
    image.classList.remove('zoomable');
    if (image.classList.length === 0) image.removeAttribute('class');
    image.removeAttribute('loading');
  }
  const usedIds = new Set<string>();
  for (const element of clone.querySelectorAll('[id]')) {
    const id = element.getAttribute('id');
    if (id !== null && id !== '') usedIds.add(id);
  }
  let counter = 0;
  for (const heading of clone.querySelectorAll('h1, h2, h3')) {
    let id = heading.getAttribute('id') ?? '';
    if (id === '') {
      do {
        counter += 1;
        id = `sec-${counter}`;
      } while (usedIds.has(id));
      heading.setAttribute('id', id);
      usedIds.add(id);
    }
  }
  return clone;
}

interface NavEntry {
  id: string;
  text: string;
  level: number;
}

function makeUuid(): string {
  const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined;
  try {
    if (typeof cryptoObj?.randomUUID === 'function') return cryptoObj.randomUUID();
  } catch {
    /* 回退到手写 UUID */
  }
  const hex = (): string => Math.floor(Math.random() * 16).toString(16);
  return [8, 4, 4, 4, 12].map((length) => Array.from({ length }, () => hex()).join('')).join('-');
}

function contentXhtml(title: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="${XHTML_NS}" xml:lang="zh" lang="zh">
<head>
<meta charset="utf-8"/>
<title>${escapeText(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${body}
</body>
</html>`;
}

function navXhtml(title: string, entries: readonly NavEntry[]): string {
  const items =
    entries.length === 0
      ? `<li><a href="content.xhtml">${escapeText(title)}</a></li>`
      : entries
          .map(
            (entry) =>
              `<li><a href="content.xhtml#${escapeAttr(entry.id)}">${escapeText(entry.text)}</a></li>`,
          )
          .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="${XHTML_NS}" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh" lang="zh">
<head>
<meta charset="utf-8"/>
<title>目录</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
<nav epub:type="toc" id="toc">
<h1>目录</h1>
<ol>
${items}
</ol>
</nav>
</body>
</html>`;
}

function contentOpf(title: string, identifier: string, modified: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<package version="3.0" unique-identifier="bookid" xmlns="http://www.idpf.org/2007/opf">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${escapeText(identifier)}</dc:identifier>
<dc:title>${escapeText(title)}</dc:title>
<dc:language>zh</dc:language>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="content" href="content.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine>
<itemref idref="content"/>
</spine>
</package>`;
}

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>`;

/** 从当前预览 DOM 生成 EPUB3 文件字节（mimetype 固定为第一条且不压缩）。 */
export function buildEpub(preview: HTMLElement, title: string): Uint8Array {
  const clone = prepareEpubClone(preview);
  const safeTitle = title.trim() === '' ? '未命名' : title;
  const entries: NavEntry[] = [];
  for (const heading of clone.querySelectorAll('h1, h2, h3')) {
    const id = heading.getAttribute('id') ?? '';
    if (id === '') continue;
    const text = heading.textContent?.trim() ?? '';
    entries.push({
      id,
      text: text === '' ? id : text,
      level: Number.parseInt(heading.tagName.slice(1), 10),
    });
  }
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const encoder = new TextEncoder();
  const zipEntries: ZipEntry[] = [
    { name: 'mimetype', data: encoder.encode('application/epub+zip') },
    { name: 'META-INF/container.xml', data: encoder.encode(CONTAINER_XML) },
    {
      name: 'OEBPS/content.opf',
      data: encoder.encode(contentOpf(safeTitle, `urn:uuid:${makeUuid()}`, modified)),
    },
    { name: 'OEBPS/nav.xhtml', data: encoder.encode(navXhtml(safeTitle, entries)) },
    {
      name: 'OEBPS/content.xhtml',
      data: encoder.encode(contentXhtml(safeTitle, serializeChildren(clone))),
    },
    { name: 'OEBPS/style.css', data: encoder.encode(EPUB_CSS) },
  ];
  return createZip(zipEntries);
}
