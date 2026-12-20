// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  buildExportDocument,
  exportFileName,
  renderExportFragment,
  standaloneHtml,
} from '../../src/export/export.js';

function preview(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = `
    <div class="code-block">
      <div class="code-head"><span class="code-lang">JS</span><button class="code-copy"></button></div>
      <pre><code class="hljs"><span class="hljs-keyword">const</span> a = 1;</code></pre>
    </div>
    <div class="table-wrap"><table><tr><td>1</td></tr></table></div>
    <h2 id="top">标题<a class="heading-anchor" href="#top">#</a></h2>
    <ul><li data-task-line="1"><input type="checkbox" class="task-checkbox" checked disabled></li></ul>
    <img src="blob:preview" data-original-src="assets/pic.png" class="zoomable" loading="lazy" />
    <div data-tex="x^2"></div>
  `;
  return root;
}

describe('standalone HTML export', () => {
  it('去掉编辑器的交互装饰，保留内容', async () => {
    const html = await standaloneHtml('标题', preview());
    expect(html).not.toContain('code-head');
    expect(html).not.toContain('code-copy');
    expect(html).not.toContain('heading-anchor');
    expect(html).not.toContain('class="table-wrap"');
    expect(html).toContain('<pre><code class="hljs">');
    expect(html).toContain('<table>');
    expect(html).toContain('disabled');
    expect(html).toContain('src="assets/pic.png"');
    expect(html).not.toContain('class="zoomable"');
    expect(html).toContain('class="katex"');
  });

  it('转义文档标题', async () => {
    const html = await standaloneHtml('a <b> & "c"', document.createElement('div'));
    expect(html).toContain('<title>a &lt;b&gt; &amp; &quot;c&quot;</title>');
  });

  it('传入解析器时把本地图片内嵌为 data URL', async () => {
    const html = await standaloneHtml('标题', preview(), async (src) =>
      src === 'assets/pic.png' ? 'data:image/png;base64,AA==' : null,
    );
    expect(html).toContain('src="data:image/png;base64,AA=="');
    expect(html).not.toContain('assets/pic.png');
  });

  it('默认模板输出保持不变，主题模板附加对应样式', async () => {
    const defaultHtml = await standaloneHtml('标题', preview());
    expect(defaultHtml).toContain('--bg:#fff');
    expect(defaultHtml).not.toContain('--bg:#f6f1e7');
    expect(defaultHtml).not.toContain('--bg:#0f1115');

    const paperHtml = await standaloneHtml('标题', preview(), undefined, 'paper');
    expect(paperHtml).toContain('--bg:#f6f1e7');
    expect(paperHtml).toContain('--fg:#3b3126');
    expect(paperHtml).toContain('main{max-width:44rem}');
    expect(paperHtml).toContain("default-src 'none'");
    expect(paperHtml).not.toMatch(/<script|script-src/iu);

    const darkHtml = await standaloneHtml('标题', preview(), undefined, 'dark');
    expect(darkHtml).toContain('--bg:#0f1115');
    expect(darkHtml).toContain('--fg:#e8e6e1');
    expect(darkHtml).toContain("default-src 'none'");
    expect(darkHtml).not.toMatch(/<script|script-src/iu);

    // 未知模板回落到默认输出
    const fallbackHtml = await standaloneHtml('标题', preview(), undefined, 'unknown' as never);
    expect(fallbackHtml).toBe(defaultHtml);
  });

  it('导出文件名去掉 Markdown 扩展名', () => {
    expect(exportFileName('note.md')).toBe('note.html');
    expect(exportFileName('note.MARKDOWN')).toBe('note.html');
    expect(exportFileName('未命名')).toBe('未命名.html');
  });

  it('导出布局选项生成目录、页眉页脚与纸张样式', async () => {
    const html = await standaloneHtml('标题', preview(), undefined, 'default', {
      includeToc: true,
      header: '我的页眉',
      footer: '页脚',
      paper: 'a4',
    });
    expect(html).toContain('class="export-toc"');
    expect(html).toContain('<strong>目录</strong>');
    expect(html).toContain('<li class="toc-level-2"><a href="#top">标题</a></li>');
    expect(html).toContain('<header class="export-header">我的页眉</header>');
    expect(html).toContain('<footer class="export-footer">页脚</footer>');
    expect(html.indexOf('class="export-header"')).toBeLessThan(html.indexOf('<main>'));
    expect(html.indexOf('class="export-footer"')).toBeGreaterThan(html.indexOf('</main>'));
    expect(html).toContain('@page{size:A4 portrait;margin:16mm 15mm 18mm}');
    const tocIndex = html.indexOf('class="export-toc"');
    const headingIndex = html.indexOf('<h2 id="top">');
    expect(tocIndex).toBeLessThan(headingIndex);

    const letter = await standaloneHtml('标题', preview(), undefined, 'default', {
      paper: 'letter',
    });
    expect(letter).toContain('@page{size:Letter portrait');
    const landscape = await standaloneHtml('标题', preview(), undefined, 'default', {
      paper: 'a4-landscape',
    });
    expect(landscape).toContain('@page{size:A4 landscape');
    const a5 = await standaloneHtml('标题', preview(), undefined, 'default', { paper: 'a5' });
    expect(a5).toContain('@page{size:A5 portrait');
  });

  it('目录为缺失 id 的标题补锚点并转义页眉页脚', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<h1>无 id 标题</h1><h3>三级</h3><p>正文</p>';
    const html = await standaloneHtml('标题', root, undefined, 'default', {
      includeToc: true,
      header: '<b>页眉</b> & "引号"',
      footer: '页脚 <i>',
    });
    expect(html).toContain('id="export-heading-1"');
    expect(html).toContain('href="#export-heading-1"');
    expect(html).toContain('<li class="toc-level-3"><a href="#export-heading-2">三级</a></li>');
    expect(html).toContain('&lt;b&gt;页眉&lt;/b&gt; &amp; &quot;引号&quot;');
    expect(html).toContain('&lt;i&gt;');
    expect(html).not.toContain('<b>页眉</b>');
  });

  it('不传 layout 或传空 layout 时输出保持不变', async () => {
    const withoutLayout = await standaloneHtml('标题', preview());
    expect(withoutLayout).not.toContain('export-header');
    expect(withoutLayout).not.toContain('export-toc');
    expect(withoutLayout).not.toContain('@page{');
    const emptyLayout = await standaloneHtml('标题', preview(), undefined, 'default', {});
    expect(emptyLayout).toBe(withoutLayout);
    expect(buildExportDocument('标题', '<main>x</main>')).toContain('<main>x</main>');
  });

  it('移除原始 HTML 夹带的 meta refresh，避免导出文件被跳转', async () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<p>正文</p><meta http-equiv="Refresh" content="0;url=https://evil.example/"><meta name="x" content="y">';
    const html = await standaloneHtml('标题', root);
    expect(html).not.toMatch(/http-equiv="?refresh/i);
    expect(html).not.toContain('evil.example');
    expect(html).toContain('<p>正文</p>');
  });

  it('renderExportFragment 可清理离屏容器并展开公式、内嵌图片', async () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<span data-tex="x^2"></span><img src="assets/pic.png" data-original-src="assets/pic.png" class="zoomable"><meta http-equiv="refresh" content="0;url=https://evil.example/">';
    const html = await renderExportFragment(root, async (src) =>
      src === 'assets/pic.png' ? 'data:image/png;base64,AA==' : null,
    );
    expect(html).toContain('class="katex"');
    expect(html).toContain('src="data:image/png;base64,AA=="');
    expect(html).not.toMatch(/http-equiv="?refresh/i);
    expect(html).not.toContain('class="zoomable"');
  });
});

describe('导出物的 CSP', () => {
  /** 取出 head 里的 CSP 声明内容 */
  const policyOf = async (html: string): Promise<string> => {
    const match = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/u.exec(html);
    expect(match, '导出物必须带 CSP 元标签').not.toBeNull();
    return match?.[1] ?? '';
  };

  it('禁止脚本，同时保留排版需要的样式与图片来源', async () => {
    const policy = await policyOf(await standaloneHtml('标题', preview()));
    // 没有 script-src 时由 default-src 'none' 兜住，内联事件处理器属性因此失效
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toMatch(/script-src/u);
    // 排版依赖：内联 <style>、文档渲染出的 style 属性、KaTeX 的 data: 字体。
    // 'unsafe-inline' 只允许出现在 style-src 里，脚本侧一个都不给。
    expect(policy).toContain("style-src 'unsafe-inline'");
    expect(policy.match(/unsafe-(inline|eval)/gu)).toEqual(['unsafe-inline']);
    expect(policy).toMatch(/img-src[^;]*(data:|blob:)/u);
    expect(policy).toContain("base-uri 'none'");
    expect(policy).toContain("form-action 'none'");
  });

  it('CSP 元标签排在内容之前', async () => {
    const html = await standaloneHtml('标题', preview());
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<body>'));
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<style>'));
  });

  it('原始 HTML 载荷照原样写进导出物，靠 CSP 而不是删内容来防执行', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<img src="x" onerror="window.__pwned=1">';
    const html = await standaloneHtml('载荷', root);
    // 导出不是消毒环节：内容保留，执行由策略拦截（e2e 里有浏览器实测）
    expect(html).toContain('onerror="window.__pwned=1"');
    expect(await policyOf(html)).not.toMatch(/script-src/u);
  });

  it('按界面语言输出文档 lang 与目录标题', async () => {
    const zh = await standaloneHtml('标题', preview(), undefined, 'default', {
      includeToc: true,
    });
    expect(zh).toContain('<html lang="zh-CN">');
    expect(zh).toContain('<strong>目录</strong>');

    const en = await standaloneHtml(
      'Title',
      preview(),
      undefined,
      'default',
      { includeToc: true },
      'en',
    );
    expect(en).toContain('<html lang="en">');
    expect(en).toContain('<strong>Contents</strong>');
    expect(en).not.toContain('目录');
    expect(buildExportDocument('T', '<main>x</main>', undefined, undefined, 'en')).toContain(
      '<html lang="en">',
    );
  });
});
