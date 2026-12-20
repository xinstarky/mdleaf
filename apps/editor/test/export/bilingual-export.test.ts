// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { bilingualFileName, buildBilingualHtml } from '../../src/export/bilingual-export.js';

describe('双语对照导出', () => {
  it('文件名去掉 Markdown 扩展名并清理目标语言', () => {
    expect(bilingualFileName('note.md', 'English')).toBe('note.bilingual.English.html');
    expect(bilingualFileName('note.MARKDOWN', '日本語')).toBe('note.bilingual.日本語.html');
    expect(bilingualFileName('note.mdx', 'English')).toBe('note.bilingual.English.html');
    expect(bilingualFileName('note.txt', 'English')).toBe('note.bilingual.English.html');
    expect(bilingualFileName('未命名', 'English')).toBe('未命名.bilingual.English.html');
  });

  it('清理非法字符、空白，空目标语言与空文件名有回退', () => {
    expect(bilingualFileName('a.md', ' 中文 / English:*? ')).toBe('a.bilingual.中文-English.html');
    expect(bilingualFileName('a.md', '   ')).toBe('a.bilingual.translated.html');
    expect(bilingualFileName('a.md', '////')).toBe('a.bilingual.translated.html');
    expect(bilingualFileName('a.md', 'x'.repeat(40))).toBe(`a.bilingual.${'x'.repeat(32)}.html`);
    expect(bilingualFileName('.md', 'English')).toBe('未命名.bilingual.English.html');
  });

  it('生成带 CSP 和转义标题/标签的静态 HTML，正文原样嵌入且无脚本', () => {
    const html = buildBilingualHtml({
      title: '标题 <b> & "c"',
      originalHtml: '<h1>原文 <em>标题</em></h1><p>hello</p>',
      translatedHtml: '<h1>Original <em>title</em></h1><p>hello</p>',
      originalLabel: '原文 <&>',
      translatedLabel: '译文 · "English"',
    });

    expect(html).toMatch(/^<!DOCTYPE html>/u);
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/script-src/u);
    expect(html).toContain('<title>标题 &lt;b&gt; &amp; &quot;c&quot;</title>');
    expect(html).toContain('<p class="bilingual-label">原文 &lt;&amp;&gt;</p>');
    expect(html).toContain('<p class="bilingual-label">译文 · &quot;English&quot;</p>');
    expect(html).toContain('<h1>原文 <em>标题</em></h1><p>hello</p>');
    expect(html).toContain('<h1>Original <em>title</em></h1><p>hello</p>');
    expect(html).not.toMatch(/<script/iu);
  });

  it('包含双语容器、两列网格与响应式/打印样式', () => {
    const html = buildBilingualHtml({
      title: 'Bilingual',
      originalHtml: '<p>one</p>',
      translatedHtml: '<p>二</p>',
      originalLabel: 'Original',
      translatedLabel: 'Translation',
    });
    expect(html).toContain('<main class="bilingual">');
    expect(html.match(/<section class="bilingual-col">/gu)).toHaveLength(2);
    expect(html).toContain(
      'main.bilingual{max-width:76rem;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:2.5rem;align-items:start}',
    );
    expect(html).toContain('.bilingual-col+.bilingual-col{border-left:1px solid var(--line)');
    expect(html).toContain('@media (max-width:900px)');
    expect(html).toContain('@media print');
    expect(html).toContain('bilingual-label');
  });
});
