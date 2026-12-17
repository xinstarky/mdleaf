import { createZip, type ZipEntry } from './zip.js';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const BLOCK_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'nav',
  'aside',
  'figure',
  'figcaption',
  'details',
  'summary',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'table',
  'hr',
]);

interface RunStyle {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  underline: boolean;
}

interface Run {
  text: string;
  style: RunStyle;
}

interface BlockContext {
  quote: number;
  listDepth: number;
}

const BASE_STYLE: RunStyle = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  underline: false,
};

function tagOf(element: Element): string {
  return element.tagName.toLowerCase();
}

function styleKey(style: RunStyle): string {
  return `${style.bold ? 1 : 0}${style.italic ? 1 : 0}${style.strike ? 1 : 0}${style.code ? 1 : 0}${style.underline ? 1 : 0}`;
}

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

function escapeXmlText(text: string): string {
  return sanitizeXmlText(text)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');
}

function appendRun(runs: Run[], text: string, style: RunStyle): void {
  if (text === '') return;
  const last = runs[runs.length - 1];
  if (last !== undefined && styleKey(last.style) === styleKey(style)) {
    last.text += text;
    return;
  }
  runs.push({ text, style: { ...style } });
}

function collectInline(node: Node, style: RunStyle, runs: Run[]): void {
  if (node.nodeType === 3) {
    appendRun(runs, node.textContent ?? '', style);
    return;
  }
  if (node.nodeType !== 1) return;
  const element = node as Element;
  const tag = tagOf(element);

  if (tag === 'br') {
    appendRun(runs, '\n', style);
    return;
  }
  if (tag === 'img') {
    const alt = element.getAttribute('alt') ?? '';
    appendRun(runs, `[图片: ${alt}]`, style);
    return;
  }
  if (tag === 'input' && element.getAttribute('type')?.toLowerCase() === 'checkbox') {
    const input = element as HTMLInputElement;
    const checked = input.checked || element.hasAttribute('checked');
    appendRun(runs, checked ? '☑' : '☐', style);
    return;
  }
  if (element.hasAttribute('data-tex')) {
    const source = element.getAttribute('data-tex') ?? '';
    const display =
      element.classList.contains('display') ||
      tag === 'div' ||
      element.classList.contains('math-display');
    appendRun(runs, display ? `$$${source}$$` : `$${source}$`, style);
    return;
  }
  if (tag === 'pre' && element.classList.contains('mermaid')) {
    appendRun(runs, '[图表]', style);
    return;
  }

  const next: RunStyle = { ...style };
  if (tag === 'strong' || tag === 'b') next.bold = true;
  if (tag === 'em' || tag === 'i') next.italic = true;
  if (tag === 'del' || tag === 's' || tag === 'strike') next.strike = true;
  if (tag === 'code') next.code = true;
  if (tag === 'a') next.underline = true;

  const href = tag === 'a' ? (element.getAttribute('href') ?? '') : '';
  const before = runs.length;
  for (const child of element.childNodes) collectInline(child, next, runs);
  const innerText = element.textContent ?? '';
  if (href !== '' && href !== innerText.trim() && runs.length > before) {
    appendRun(runs, ` (${href})`, next);
  }
}

function collectFromNodes(nodes: Iterable<Node>, style: RunStyle): Run[] {
  const runs: Run[] = [];
  for (const node of nodes) collectInline(node, style, runs);
  return runs;
}

function hasVisibleText(runs: readonly Run[]): boolean {
  return runs.some((run) => run.text.trim() !== '');
}

function runXml(run: Run): string {
  const props: string[] = [];
  if (run.style.code) {
    props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>');
  }
  if (run.style.bold) props.push('<w:b/>');
  if (run.style.italic) props.push('<w:i/>');
  if (run.style.strike) props.push('<w:strike/>');
  if (run.style.underline) props.push('<w:u w:val="single"/>');
  const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  const lines = sanitizeXmlText(run.text).split('\n');
  const body = lines
    .map((line, index) => {
      const breakTag = index > 0 ? '<w:br/>' : '';
      const textTag = line === '' ? '' : `<w:t xml:space="preserve">${escapeXmlText(line)}</w:t>`;
      return `${breakTag}${textTag}`;
    })
    .join('');
  return `<w:r>${rPr}${body}</w:r>`;
}

interface ParagraphOptions {
  style?: string;
  indent?: number;
  bottomBorder?: boolean;
}

function paragraphXml(runs: readonly Run[], options: ParagraphOptions = {}): string {
  const props: string[] = [];
  if (options.style !== undefined && options.style !== '') {
    props.push(`<w:pStyle w:val="${options.style}"/>`);
  }
  if (options.bottomBorder === true) {
    props.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>');
  }
  if (options.indent !== undefined && options.indent > 0) {
    props.push(`<w:ind w:left="${options.indent}"/>`);
  }
  const pPr = props.length > 0 ? `<w:pPr>${props.join('')}</w:pPr>` : '';
  const body = runs.map((run) => runXml(run)).join('');
  return `<w:p>${pPr}${body}</w:p>`;
}

function hasBlockChild(element: Element): boolean {
  for (const child of element.children) {
    if (BLOCK_TAGS.has(tagOf(child))) return true;
  }
  return false;
}

function renderInlineParagraph(
  element: Element,
  context: BlockContext,
  out: string[],
  style?: string,
): void {
  const runs = collectFromNodes(element.childNodes, BASE_STYLE);
  if (!hasVisibleText(runs)) return;
  out.push(
    paragraphXml(runs, {
      ...(style === undefined ? {} : { style }),
      indent: context.quote * 720,
    }),
  );
}

function renderList(list: Element, depth: number, context: BlockContext, out: string[]): void {
  const ordered = tagOf(list) === 'ol';
  const startAttr = Number.parseInt(list.getAttribute('start') ?? '1', 10);
  let ordinal = Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
  for (const child of list.children) {
    if (tagOf(child) !== 'li') {
      if (tagOf(child) === 'ul' || tagOf(child) === 'ol') {
        renderList(child, depth, context, out);
      }
      continue;
    }
    const prefix = ordered ? `${ordinal}. ` : '• ';
    ordinal += 1;
    renderListItem(child, prefix, depth, context, out);
  }
}

function renderListItem(
  item: Element,
  prefix: string,
  depth: number,
  context: BlockContext,
  out: string[],
): void {
  const inlineNodes: Node[] = [];
  const nestedLists: Element[] = [];
  for (const node of item.childNodes) {
    if (node.nodeType === 1) {
      const element = node as Element;
      const tag = tagOf(element);
      if (tag === 'ul' || tag === 'ol') {
        nestedLists.push(element);
        continue;
      }
    }
    inlineNodes.push(node);
  }
  const runs = collectFromNodes(inlineNodes, BASE_STYLE);
  if (hasVisibleText(runs) || nestedLists.length === 0) {
    const prefixRun: Run = { text: prefix, style: { ...BASE_STYLE } };
    out.push(
      paragraphXml([prefixRun, ...runs], {
        indent: context.quote * 720 + (depth + 1) * 360,
      }),
    );
  }
  for (const nested of nestedLists) renderList(nested, depth + 1, context, out);
}

function renderTable(table: Element, out: string[]): void {
  const rows = [...table.querySelectorAll('tr')].filter((row) => row.closest('table') === table);
  const xmlRows = rows
    .map((row) => {
      const cells = [...row.children].filter((cell) => {
        const tag = tagOf(cell);
        return tag === 'th' || tag === 'td';
      });
      const xmlCells = cells
        .map((cell) => {
          const header = tagOf(cell) === 'th';
          const style: RunStyle = { ...BASE_STYLE, bold: header };
          const runs = collectFromNodes(cell.childNodes, style);
          const paragraph = paragraphXml(runs);
          return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${paragraph}</w:tc>`;
        })
        .join('');
      return `<w:tr>${xmlCells}</w:tr>`;
    })
    .join('');
  out.push(
    `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="999999"/><w:left w:val="single" w:sz="4" w:space="0" w:color="999999"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="999999"/><w:right w:val="single" w:sz="4" w:space="0" w:color="999999"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="999999"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="999999"/></w:tblBorders></w:tblPr>${xmlRows}</w:tbl>`,
  );
}

function renderPre(element: Element, context: BlockContext, out: string[]): void {
  const text = element.textContent ?? '';
  if (text.trim() === '') return;
  const runs: Run[] = [{ text, style: { ...BASE_STYLE, code: true } }];
  out.push(paragraphXml(runs, { indent: context.quote * 720 }));
}

function renderBlock(element: Element, tag: string, context: BlockContext, out: string[]): void {
  if (
    tag === 'h1' ||
    tag === 'h2' ||
    tag === 'h3' ||
    tag === 'h4' ||
    tag === 'h5' ||
    tag === 'h6'
  ) {
    const runs = collectFromNodes(element.childNodes, BASE_STYLE);
    if (!hasVisibleText(runs)) return;
    out.push(paragraphXml(runs, { style: `Heading${tag.slice(1)}` }));
    return;
  }
  if (tag === 'p') {
    renderInlineParagraph(element, context, out);
    return;
  }
  if (tag === 'ul' || tag === 'ol') {
    renderList(element, context.listDepth, context, out);
    return;
  }
  if (tag === 'li') {
    renderListItem(element, '• ', context.listDepth, context, out);
    return;
  }
  if (tag === 'blockquote') {
    const quoted: BlockContext = { quote: context.quote + 1, listDepth: context.listDepth };
    renderBlocks(element, quoted, out);
    return;
  }
  if (tag === 'pre') {
    renderPre(element, context, out);
    return;
  }
  if (tag === 'table') {
    renderTable(element, out);
    return;
  }
  if (tag === 'hr') {
    out.push(paragraphXml([], { bottomBorder: true }));
    return;
  }
  if (hasBlockChild(element)) {
    renderBlocks(element, context, out);
    return;
  }
  renderInlineParagraph(element, context, out);
}

function renderBlocks(parent: Node, context: BlockContext, out: string[]): void {
  let pending: Node[] = [];
  const flush = (): void => {
    if (pending.length === 0) return;
    const runs = collectFromNodes(pending, BASE_STYLE);
    pending = [];
    if (!hasVisibleText(runs)) return;
    out.push(paragraphXml(runs, { indent: context.quote * 720 }));
  };

  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      pending.push(node);
      continue;
    }
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const tag = tagOf(element);
    if (BLOCK_TAGS.has(tag)) {
      flush();
      renderBlock(element, tag, context, out);
    } else {
      pending.push(element);
    }
  }
  flush();
}

/** 清理克隆预览里的交互装饰，把公式 / 图表 / 图片 / 复选框换成纯文本。 */
function prepareDocxClone(preview: HTMLElement): HTMLElement {
  const clone = preview.cloneNode(true) as HTMLElement;
  for (const element of clone.querySelectorAll(
    '.heading-anchor, .code-copy, .code-head, .diagram-error',
  )) {
    element.remove();
  }
  for (const element of clone.querySelectorAll<HTMLElement>('[data-tex]')) {
    const source = element.getAttribute('data-tex') ?? '';
    const display =
      element.classList.contains('display') ||
      element.tagName.toLowerCase() === 'div' ||
      element.classList.contains('math-display');
    element.textContent = display ? `$$${source}$$` : `$${source}$`;
  }
  for (const element of clone.querySelectorAll('pre.mermaid')) {
    element.textContent = '[图表]';
  }
  for (const image of clone.querySelectorAll('img')) {
    const alt = image.getAttribute('alt') ?? '';
    image.replaceWith(clone.ownerDocument.createTextNode(`[图片: ${alt}]`));
  }
  for (const box of clone.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
    const checked = box.checked || box.hasAttribute('checked');
    box.replaceWith(clone.ownerDocument.createTextNode(checked ? '☑' : '☐'));
  }
  return clone;
}

function stylesXml(): string {
  const headingSizes = [36, 30, 26, 24, 22, 20];
  const headings = headingSizes
    .map(
      (size, index) =>
        `<w:style w:type="paragraph" w:styleId="Heading${index + 1}"><w:name w:val="heading ${index + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${index}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="SimSun"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>
${headings}
</w:styles>`;
}

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCUMENT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

function documentXml(title: string, body: string): string {
  const titleParagraph =
    title.trim() === ''
      ? ''
      : paragraphXml([{ text: title, style: { ...BASE_STYLE } }], { style: 'Title' });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}">
<w:body>${titleParagraph}${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body>
</w:document>`;
}

/** 用当前预览 DOM 生成最小可用的 DOCX（OOXML）文件字节。 */
export function buildDocx(preview: HTMLElement, title: string): Uint8Array {
  const clone = prepareDocxClone(preview);
  const blocks: string[] = [];
  renderBlocks(clone, { quote: 0, listDepth: 0 }, blocks);
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: new TextEncoder().encode(CONTENT_TYPES_XML) },
    { name: '_rels/.rels', data: new TextEncoder().encode(ROOT_RELS_XML) },
    {
      name: 'word/document.xml',
      data: new TextEncoder().encode(documentXml(title, blocks.join(''))),
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: new TextEncoder().encode(DOCUMENT_RELS_XML),
    },
    { name: 'word/styles.xml', data: new TextEncoder().encode(stylesXml()) },
  ];
  return createZip(entries);
}
