import { sanitizeCustomCss } from '../settings/custom-theme.js';
import { escapeXml, escapeXmlContent, sanitizeXmlText } from '../shared/xml.js';
import { createZip, type ZipEntry } from '../shared/zip.js';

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

const SVG_NS = 'http://www.w3.org/2000/svg';
const XML_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/u;
const XML_NS_NAME = /^(?:xml|xmlns)(?::[A-Za-z_][A-Za-z0-9_.-]*)?$/u;

/** 导出 EPUB 时整体丢弃的可执行/嵌入/表单类标签（防止导出物成为二次传播载体）。 */
const BLOCKED_EPUB_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'select',
  'option',
  'textarea',
  'base',
  'meta',
  'link',
  'template',
]);
const URL_ATTRIBUTES = new Set([
  'href',
  'src',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'cite',
  'data',
  'background',
]);
const SRC_SET_ATTRIBUTES = new Set(['srcset', 'imagesrcset']);
const ALLOWED_EPUB_PROTOCOLS = new Set(['http', 'https', 'mailto', 'tel', 'ftp']);
// biome-ignore lint/suspicious/noControlCharactersInRegex: 识别 URL 中会被浏览器忽略的空白与控制字符
const URL_CONTROL_AND_SPACE = /[\u0000-\u0020\u007f]+/gu;
const URL_PROTOCOL = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

function isSafeEpubUrl(value: string, tag: string, attribute: string): boolean {
  const cleaned = value.replace(URL_CONTROL_AND_SPACE, '');
  if (cleaned === '' || cleaned.startsWith('#')) return true;
  const match = URL_PROTOCOL.exec(cleaned);
  if (match === null) return true;
  const protocol = match[1]!.toLowerCase();
  if (ALLOWED_EPUB_PROTOCOLS.has(protocol)) return true;
  return (
    protocol === 'data' && tag === 'img' && attribute === 'src' && /^data:image\//iu.test(cleaned)
  );
}

function isSafeSrcset(value: string, tag: string): boolean {
  const candidates = value.split(',');
  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    if (trimmed === '') continue;
    const url = trimmed.split(/\s+/u)[0] ?? '';
    if (url === '' || !isSafeEpubUrl(url, tag, 'srcset')) return false;
  }
  return true;
}

function isValidXmlName(name: string): boolean {
  return XML_NAME.test(name) || XML_NS_NAME.test(name);
}

/** XML 注释不能包含 `--`，也不能以 `-` 结尾。 */
function sanitizeComment(text: string): string {
  let result = sanitizeXmlText(text).replace(/--/gu, '- -');
  if (result.endsWith('-')) result += ' ';
  return result;
}

/** 把 DOM 节点序列化为合法 XHTML 片段：空元素自闭合、属性与文本均转义。 */
export function serializeXhtml(node: Node): string {
  if (node.nodeType === 3) return escapeXmlContent(node.textContent ?? '');
  if (node.nodeType === 8) return `<!--${sanitizeComment(node.textContent ?? '')}-->`;
  if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return '';
  if (node.nodeType === 9 || node.nodeType === 11) {
    let result = '';
    for (const child of node.childNodes) result += serializeXhtml(child);
    return result;
  }
  const element = node as Element;
  const isSvg = element.namespaceURI === SVG_NS;
  // XHTML 元素名小写；内联 SVG 保留 camelCase（linearGradient、viewBox 等）
  const tag = isSvg ? element.tagName : element.tagName.toLowerCase();
  const lowerTag = tag.toLowerCase();
  if (BLOCKED_EPUB_TAGS.has(lowerTag)) return '';
  if (!isValidXmlName(tag)) {
    return serializeChildren(element);
  }
  if (lowerTag === 'style') {
    const cleaned = sanitizeCustomCss(element.textContent ?? '');
    if (cleaned.css.trim() === '') return '';
    return `<style>${escapeXmlContent(cleaned.css)}</style>`;
  }
  let attrs = '';
  for (const attribute of element.attributes) {
    const name = isSvg ? attribute.name : attribute.name.toLowerCase();
    if (!isValidXmlName(name)) continue;
    const lowerName = name.toLowerCase();
    // 内联事件处理器、srcdoc 与危险 URL 协议不进入 EPUB
    if (/^on/iu.test(lowerName) || lowerName === 'srcdoc') continue;
    if (URL_ATTRIBUTES.has(lowerName) && !isSafeEpubUrl(attribute.value, lowerTag, lowerName)) {
      continue;
    }
    if (SRC_SET_ATTRIBUTES.has(lowerName) && !isSafeSrcset(attribute.value, lowerTag)) continue;
    if (lowerName === 'style') {
      const cleaned = sanitizeCustomCss(attribute.value);
      if (cleaned.css.trim() === '') continue;
      attrs += ` ${name}="${escapeXml(cleaned.css)}"`;
      continue;
    }
    attrs += ` ${name}="${escapeXml(attribute.value)}"`;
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

interface EpubLanguage {
  /** HTML/XHTML 与 OPF 使用的语言标记 */
  lang: string;
  /** 导航页标题与目录标签 */
  toc: string;
  /** Mermaid 图表占位文本 */
  diagram: string;
  /** 标题为空时的回退书名 */
  untitled: string;
}

function resolveEpubLanguage(lang?: string): EpubLanguage {
  if (lang === 'en') {
    return { lang: 'en', toc: 'Contents', diagram: '[Diagram]', untitled: 'Untitled' };
  }
  return { lang: 'zh', toc: '目录', diagram: '[图表]', untitled: '未命名' };
}

function prepareEpubClone(preview: HTMLElement, labels: EpubLanguage): HTMLElement {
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
    element.textContent = labels.diagram;
  }
  for (const meta of clone.querySelectorAll('meta')) {
    const equiv = (meta.getAttribute('http-equiv') ?? '').trim().toLowerCase();
    if (equiv === 'refresh') meta.remove();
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

function contentXhtml(title: string, body: string, lang: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="${XHTML_NS}" xml:lang="${lang}" lang="${lang}">
<head>
<meta charset="utf-8"/>
<title>${escapeXmlContent(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${body}
</body>
</html>`;
}

function navXhtml(title: string, entries: readonly NavEntry[], labels: EpubLanguage): string {
  const items =
    entries.length === 0
      ? `<li><a href="content.xhtml">${escapeXmlContent(title)}</a></li>`
      : entries
          .map(
            (entry) =>
              `<li><a href="content.xhtml#${escapeXml(entry.id)}">${escapeXmlContent(entry.text)}</a></li>`,
          )
          .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="${XHTML_NS}" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${labels.lang}" lang="${labels.lang}">
<head>
<meta charset="utf-8"/>
<title>${escapeXmlContent(labels.toc)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
<nav epub:type="toc" id="toc">
<h1>${escapeXmlContent(labels.toc)}</h1>
<ol>
${items}
</ol>
</nav>
</body>
</html>`;
}

function contentOpf(
  title: string,
  identifier: string,
  modified: string,
  images: readonly EpubImageEntry[],
  lang: string,
): string {
  const imageItems = images
    .map(
      (image, index) =>
        `<item id="img-${index + 1}" href="${escapeXml(image.path)}" media-type="${escapeXml(image.mediaType)}"/>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<package version="3.0" unique-identifier="bookid" xmlns="http://www.idpf.org/2007/opf">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${escapeXmlContent(identifier)}</dc:identifier>
<dc:title>${escapeXmlContent(title)}</dc:title>
<dc:language>${escapeXmlContent(lang)}</dc:language>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="content" href="content.xhtml" media-type="application/xhtml+xml"/>
${imageItems}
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

interface EpubImageEntry {
  path: string;
  mediaType: string;
  data: Uint8Array;
}

export interface EpubBuildOptions {
  /** 把文档里的本地图片引用解析成 data URL；返回 null 时保留原相对路径。 */
  resolveImage?: (src: string) => Promise<string | null>;
  /** 文档语言（'en' 输出英文语言标记与界面标签，其余按中文处理） */
  lang?: string;
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
};

function decodeBase64(input: string): Uint8Array | null {
  try {
    const binary = atob(input);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function parseImageDataUrl(
  dataUrl: string,
): { mediaType: string; extension: string; data: Uint8Array } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/su.exec(dataUrl);
  if (match === null) return null;
  const mediaType = (match[1] ?? '').toLowerCase();
  if (!mediaType.startsWith('image/')) return null;
  const extension = IMAGE_EXTENSIONS[mediaType];
  if (extension === undefined) return null;
  let data: Uint8Array | null;
  if (match[2] === ';base64') {
    data = decodeBase64(match[3] ?? '');
  } else {
    try {
      data = new TextEncoder().encode(decodeURIComponent(match[3] ?? ''));
    } catch {
      data = null;
    }
  }
  if (data === null) return null;
  return { mediaType, extension, data };
}

/** 从当前预览 DOM 生成 EPUB3 文件字节（mimetype 固定为第一条且不压缩）。 */
export async function buildEpub(
  preview: HTMLElement,
  title: string,
  options: EpubBuildOptions = {},
): Promise<Uint8Array> {
  const labels = resolveEpubLanguage(options.lang);
  const clone = prepareEpubClone(preview, labels);
  const safeTitle = title.trim() === '' ? labels.untitled : title;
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
  // 本地图片打进 OEBPS/images/ 并改写 src，否则 EPUB 里的相对路径全部失效
  const images: EpubImageEntry[] = [];
  const imageCache = new Map<string, string | null>();
  for (const image of clone.querySelectorAll<HTMLImageElement>('img')) {
    const src = image.getAttribute('src') ?? '';
    if (src === '' || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(src)) continue;
    let mapped = imageCache.get(src);
    if (mapped === undefined) {
      mapped = null;
      if (options.resolveImage !== undefined) {
        const dataUrl = await options.resolveImage(src).catch(() => null);
        const parsed = dataUrl === null ? null : parseImageDataUrl(dataUrl);
        if (parsed !== null) {
          const path = `images/img-${images.length + 1}.${parsed.extension}`;
          images.push({ path, mediaType: parsed.mediaType, data: parsed.data });
          mapped = path;
        }
      }
      imageCache.set(src, mapped);
    }
    if (mapped !== null) image.setAttribute('src', mapped);
  }
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const encoder = new TextEncoder();
  const zipEntries: ZipEntry[] = [
    { name: 'mimetype', data: encoder.encode('application/epub+zip') },
    { name: 'META-INF/container.xml', data: encoder.encode(CONTAINER_XML) },
    {
      name: 'OEBPS/content.opf',
      data: encoder.encode(
        contentOpf(safeTitle, `urn:uuid:${makeUuid()}`, modified, images, labels.lang),
      ),
    },
    {
      name: 'OEBPS/nav.xhtml',
      data: encoder.encode(navXhtml(safeTitle, entries, labels)),
    },
    {
      name: 'OEBPS/content.xhtml',
      data: encoder.encode(contentXhtml(safeTitle, serializeChildren(clone), labels.lang)),
    },
    { name: 'OEBPS/style.css', data: encoder.encode(EPUB_CSS) },
    ...images.map((image) => ({ name: `OEBPS/${image.path}`, data: image.data })),
  ];
  return createZip(zipEntries);
}
