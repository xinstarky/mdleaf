// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { exportFileName, standaloneHtml } from '../src/export.js';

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
});
