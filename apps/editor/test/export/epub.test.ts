// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { buildEpub, serializeXhtml } from '../../src/export/epub.js';

interface ZipEntry {
  name: string;
  data: Uint8Array;
  method: number;
  flags: number;
}

function parseZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let cursor = 0;
  while (cursor + 30 <= bytes.length && view.getUint32(cursor, true) === 0x04034b50) {
    const flags = view.getUint16(cursor + 6, true);
    const method = view.getUint16(cursor + 8, true);
    const size = view.getUint32(cursor + 18, true);
    const nameLength = view.getUint16(cursor + 26, true);
    const extraLength = view.getUint16(cursor + 28, true);
    const name = decoder.decode(bytes.subarray(cursor + 30, cursor + 30 + nameLength));
    const start = cursor + 30 + nameLength + extraLength;
    entries.push({ name, data: bytes.slice(start, start + size), method, flags });
    cursor = start + size;
  }
  return entries;
}

function samplePreview(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = `
    <h1 id="intro">第一章<a class="heading-anchor" href="#intro">#</a></h1>
    <h2>第二节</h2>
    <p>正文 &lt;tag&gt; &amp; "引号"</p>
    <p>行内公式 <span data-tex="x^2" class="math inline"></span></p>
    <div data-tex="a+b" class="math display"></div>
    <pre class="mermaid"><svg><text>graph TD</text></svg></pre>
    <ul><li><input type="checkbox" checked disabled /> 完成</li></ul>
    <p><img src="pic.png" alt="插图" /><br /></p>
    <hr />
    <div class="code-block"><div class="code-head"><button class="code-copy"></button></div><pre><code>const a = 1;</code></pre></div>
  `;
  return root;
}

describe('serializeXhtml', () => {
  it('输出自闭合空元素并转义文本与属性', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<p title="a &quot;b&quot; &amp; c">x &lt; y &amp; z<br /><img src="a.png" alt="a&amp;b" /></p>';
    const xhtml = serializeXhtml(root);
    expect(xhtml).toBe(
      '<div><p title="a &quot;b&quot; &amp; c">x &lt; y &amp; z<br /><img src="a.png" alt="a&amp;b" /></p></div>',
    );
  });

  it('移除脚本、事件处理器、危险 URL 协议与不安全的样式加载', () => {
    const root = document.createElement('div');
    root.innerHTML = [
      '<p onclick="alert(1)" style="background:url(https://evil.example/a.png);color:red">文本</p>',
      '<a href="javascript:alert(1)">坏链接</a>',
      '<a href="https://ok.example/">好链接</a>',
      '<img src="x.png" onerror="alert(2)" alt="图" />',
      '<img src="data:image/png;base64,AA==" alt="内嵌" />',
      '<img src="javascript:alert(1)" alt="坏图" />',
      '<script>alert(3)</script>',
      '<iframe src="https://evil.example/"></iframe>',
      '<style>@import url(https://evil.example/a.css);.x{color:red}</style>',
    ].join('');
    const xhtml = serializeXhtml(root);
    expect(xhtml).toContain('文本');
    expect(xhtml).toContain('好链接');
    expect(xhtml).toContain('href="https://ok.example/"');
    expect(xhtml).toContain('alt="图"');
    expect(xhtml).toContain('src="data:image/png;base64,AA=="');
    expect(xhtml).toContain('.x{color:red}');
    expect(xhtml).not.toContain('alert');
    expect(xhtml).not.toContain('onclick');
    expect(xhtml).not.toContain('onerror');
    expect(xhtml).not.toContain('javascript:');
    expect(xhtml).not.toContain('evil.example');
    expect(xhtml).not.toContain('<script');
    expect(xhtml).not.toContain('<iframe');
    expect(xhtml).not.toContain('@import');
  });

  it('清理非法注释、保留 SVG 大小写并跳过非法属性名', () => {
    const root = document.createElement('div');
    root.append(document.createComment(' a -- b -'));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    gradient.setAttribute('viewBox', '0 0 10 10');
    gradient.setAttribute('1bad', 'x');
    svg.append(gradient);
    root.append(svg);
    const xhtml = serializeXhtml(root);
    expect(xhtml).toContain('<!-- a - - b - -->');
    expect(xhtml).toContain('<linearGradient viewBox="0 0 10 10">');
    expect(xhtml).not.toContain('1bad');
  });
});

describe('buildEpub', () => {
  it('生成 EPUB3 结构，mimetype 为第一条且不压缩', async () => {
    const entries = parseZip(await buildEpub(samplePreview(), '书名 & <测试>'));
    expect(entries[0]?.name).toBe('mimetype');
    expect(entries[0]?.method).toBe(0);
    expect((entries[0]?.flags ?? 0) & 0x0800).toBe(0x0800);
    expect(new TextDecoder().decode(entries[0]?.data ?? new Uint8Array(0))).toBe(
      'application/epub+zip',
    );
    expect(entries.map((entry) => entry.name)).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/content.xhtml',
      'OEBPS/style.css',
    ]);

    const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
    const decode = (name: string): string =>
      new TextDecoder().decode(byName.get(name) ?? new Uint8Array(0));

    const container = decode('META-INF/container.xml');
    expect(container).toContain('OEBPS/content.opf');
    expect(container).toContain('application/oebps-package+xml');

    const opf = decode('OEBPS/content.opf');
    expect(opf).toContain('<package version="3.0" unique-identifier="bookid"');
    expect(opf).toContain('http://www.idpf.org/2007/opf');
    expect(opf).toContain('<dc:identifier id="bookid">urn:uuid:');
    expect(opf).toContain('<dc:title>书名 &amp; &lt;测试&gt;</dc:title>');
    expect(opf).toContain('<dc:language>zh</dc:language>');
    expect(opf).toMatch(
      /<meta property="dcterms:modified">\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z<\/meta>/u,
    );
    expect(opf).toContain('nav.xhtml');
    expect(opf).toContain('content.xhtml');
    expect(opf).toContain('style.css');

    const nav = decode('OEBPS/nav.xhtml');
    expect(nav).toContain('epub:type="toc"');
    expect(nav).toContain('href="content.xhtml#intro"');
    expect(nav).toContain('>第一章</a>');
    expect(nav).toContain('href="content.xhtml#sec-1"');
    expect(nav).toContain('>第二节</a>');

    const content = decode('OEBPS/content.xhtml');
    expect(content).toContain(
      '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh" lang="zh">',
    );
    expect(content).toContain('<title>书名 &amp; &lt;测试&gt;</title>');
    expect(content).toContain('id="intro"');
    expect(content).toContain('id="sec-1"');
    expect(content).toContain('正文 &lt;tag&gt; &amp; "引号"');
    expect(content).toContain('$x^2$');
    expect(content).toContain('$$a+b$$');
    expect(content).toContain('[图表]');
    expect(content).toContain('☑');
    expect(content).toContain('<img src="pic.png" alt="插图" />');
    expect(content).toContain('<br />');
    expect(content).toContain('<hr />');
    expect(content).toContain('const a = 1;');
    expect(content).not.toContain('heading-anchor');
    expect(content).not.toContain('code-copy');
    expect(content).not.toContain('data-tex');

    expect(decode('OEBPS/style.css')).toContain('body{');
  });

  it('原始 HTML 中的脚本、事件处理器与危险链接不会进入 content.xhtml', async () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<p>正文</p><script>alert(1)</script><img src="x.png" onerror="alert(2)" /><a href="javascript:alert(3)">坏</a>';
    const entries = parseZip(await buildEpub(root, '安全'));
    const content = new TextDecoder().decode(
      entries.find((entry) => entry.name === 'OEBPS/content.xhtml')?.data ?? new Uint8Array(0),
    );
    expect(content).toContain('<p>正文</p>');
    expect(content).not.toContain('alert');
    expect(content).not.toContain('onerror');
    expect(content).not.toContain('javascript:');
    expect(content).not.toContain('<script');
  });

  it('没有标题时 nav 回退到 content.xhtml', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>只有正文</p>';
    const entries = parseZip(await buildEpub(root, '无标题书'));
    const nav = entries
      .filter((entry) => entry.name === 'OEBPS/nav.xhtml')
      .map((entry) => new TextDecoder().decode(entry.data))[0];
    expect(nav).toContain('href="content.xhtml">无标题书</a>');
  });

  it('解析本地图片并打入 OEBPS/images，同时清理 meta refresh', async () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<h1 id="a">A</h1><p><img src="assets/pic.png" alt="图" /></p><meta http-equiv="refresh" content="0;url=https://evil.example/">';
    const pngBase64 = 'iVBORw0KGgo=';
    const entries = parseZip(
      await buildEpub(root, '图', {
        resolveImage: async (src) =>
          src === 'assets/pic.png' ? `data:image/png;base64,${pngBase64}` : null,
      }),
    );
    const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
    const decode = (name: string): string =>
      new TextDecoder().decode(byName.get(name) ?? new Uint8Array(0));

    expect(byName.has('OEBPS/images/img-1.png')).toBe(true);
    const binary = atob(pngBase64);
    expect(Array.from(byName.get('OEBPS/images/img-1.png') ?? [])).toEqual(
      Array.from(binary, (char) => char.charCodeAt(0)),
    );

    const content = decode('OEBPS/content.xhtml');
    expect(content).toContain('<img src="images/img-1.png" alt="图" />');
    expect(content).not.toMatch(/http-equiv="?refresh/i);
    expect(content).not.toContain('evil.example');

    const opf = decode('OEBPS/content.opf');
    expect(opf).toContain('<item id="img-1" href="images/img-1.png" media-type="image/png"/>');
  });

  it('英文导出使用 en 语言标记、Contents 目录与英文图表占位', async () => {
    const entries = parseZip(await buildEpub(samplePreview(), '', { lang: 'en' }));
    const read = (name: string): string => {
      const entry = entries.find((item) => item.name === name);
      if (entry === undefined) throw new Error(`missing ${name}`);
      return new TextDecoder().decode(entry.data);
    };
    expect(read('OEBPS/content.opf')).toContain('<dc:language>en</dc:language>');
    expect(read('OEBPS/content.opf')).toContain('<dc:title>Untitled</dc:title>');
    expect(read('OEBPS/content.xhtml')).toContain('xml:lang="en" lang="en"');
    expect(read('OEBPS/content.xhtml')).toContain('[Diagram]');
    const nav = read('OEBPS/nav.xhtml');
    expect(nav).toContain('xml:lang="en" lang="en"');
    expect(nav).toContain('<h1>Contents</h1>');
    expect(nav).not.toContain('目录');
  });
});
