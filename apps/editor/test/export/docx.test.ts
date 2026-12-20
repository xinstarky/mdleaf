// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { buildDocx } from '../../src/export/docx.js';

function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array>();
  let cursor = 0;
  while (cursor + 30 <= bytes.length && view.getUint32(cursor, true) === 0x04034b50) {
    const method = view.getUint16(cursor + 8, true);
    expect(method).toBe(0);
    const size = view.getUint32(cursor + 18, true);
    const nameLength = view.getUint16(cursor + 26, true);
    const extraLength = view.getUint16(cursor + 28, true);
    const name = decoder.decode(bytes.subarray(cursor + 30, cursor + 30 + nameLength));
    const start = cursor + 30 + nameLength + extraLength;
    entries.set(name, bytes.slice(start, start + size));
    cursor = start + size;
  }
  return entries;
}

function samplePreview(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = `
    <h1 id="intro">标题<a class="heading-anchor" href="#intro">#</a></h1>
    <p>正文 <strong>粗体</strong> <em>斜体</em> <del>删除</del> <code>inline()</code> <a href="https://example.com">链接</a></p>
    <p>特殊字符 &lt;tag&gt; &amp; "引号"</p>
    <ul>
      <li><input type="checkbox" checked disabled /> 已完成</li>
      <li><input type="checkbox" disabled /> 未完成</li>
    </ul>
    <ol><li>第一项<ul><li>嵌套项</li></ul></li></ol>
    <blockquote><p>引用内容</p></blockquote>
    <pre><code>line 1
line 2</code></pre>
    <table>
      <thead><tr><th>列 A</th><th>列 B</th></tr></thead>
      <tbody><tr><td>1</td><td>2</td></tr></tbody>
    </table>
    <p>行内公式 <span data-tex="x^2" class="math inline"></span></p>
    <div data-tex="a+b" class="math display"></div>
    <p><img src="pic.png" alt="插图" /></p>
    <pre class="mermaid"><svg><text>graph TD</text></svg></pre>
    <div class="code-block"><div class="code-head"><button class="code-copy"></button></div><pre><code class="hljs">const a = 1;</code></pre></div>
    <hr />
  `;
  return root;
}

describe('buildDocx', () => {
  it('生成完整的 OOXML 包并包含预期结构', () => {
    const entries = readZip(buildDocx(samplePreview(), '测试文档'));
    const names = [...entries.keys()];
    expect(names).toContain('[Content_Types].xml');
    expect(names).toContain('_rels/.rels');
    expect(names).toContain('word/document.xml');
    expect(names).toContain('word/_rels/document.xml.rels');
    expect(names).toContain('word/styles.xml');

    const decode = (name: string): string =>
      new TextDecoder().decode(entries.get(name) ?? new Uint8Array(0));
    const documentXml = decode('word/document.xml');
    const stylesXml = decode('word/styles.xml');
    expect(stylesXml).toContain('w:styleId="Normal"');
    expect(stylesXml).toContain('w:styleId="Heading1"');
    expect(stylesXml).toContain('w:styleId="Heading6"');

    expect(documentXml).toContain('w:pStyle w:val="Heading1"');
    expect(documentXml).toContain('标题');
    expect(documentXml).not.toContain('heading-anchor');
    expect(documentXml).not.toContain('code-copy');
    expect(documentXml).toContain('<w:b/>');
    expect(documentXml).toContain('<w:i/>');
    expect(documentXml).toContain('<w:strike/>');
    expect(documentXml).toContain('<w:u w:val="single"/>');
    expect(documentXml).toContain('Consolas');
    expect(documentXml).toContain('inline()');
    expect(documentXml).toContain('https://example.com');
    expect(documentXml).toContain('&lt;tag&gt; &amp; &quot;引号&quot;');
    expect(documentXml).toContain('☑');
    expect(documentXml).toContain('☐');
    expect(documentXml).toContain('第一项');
    expect(documentXml).toContain('嵌套项');
    expect(documentXml).toContain('引用内容');
    expect(documentXml).toContain('line 1');
    expect(documentXml).toContain('<w:br/>');
    expect(documentXml).toContain('line 2');
    expect(documentXml).toContain('<w:tbl>');
    expect(documentXml).toContain('<w:tblBorders>');
    expect(documentXml).toContain('<w:tr>');
    expect(documentXml).toContain('<w:tc>');
    expect(documentXml).toContain('列 A');
    expect(documentXml).toContain('$x^2$');
    expect(documentXml).toContain('$$a+b$$');
    expect(documentXml).toContain('[图片: 插图]');
    expect(documentXml).toContain('[图表]');
    expect(documentXml).toContain('const a = 1;');
    expect(documentXml).toContain('<w:pBdr><w:bottom');
  });

  it('过滤控制字符并转义 XML 特殊字符', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>a &lt; b &amp; c &gt; d "q" \'s\'</p>';
    root.querySelector('p')?.append(document.createTextNode('x\u0001y'));
    const entries = readZip(buildDocx(root, 'a & b <c>'));
    const xml = new TextDecoder().decode(entries.get('word/document.xml'));
    expect(xml).not.toContain('\u0001');
    expect(xml).toContain('&lt;');
    expect(xml).toContain('a &lt; b &amp; c &gt; d &quot;q&quot; &apos;s&apos;');
    expect(xml).toContain('<w:t xml:space="preserve">a &amp; b &lt;c&gt;</w:t>');
  });
});
