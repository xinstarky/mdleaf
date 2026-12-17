// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { decoratePresentationSlide, decoratePreviewNodes } from '../src/preview.js';

const OPTIONS = { theme: 'light' as const, math: true, mermaid: false };

function element(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  // 图片增强会检查节点是否仍在文档里，测试也按真实用法挂到 body
  document.body.append(root);
  return root;
}

describe('preview decorations', () => {
  it('给代码块加语言标签、复制按钮并高亮', () => {
    const root = element('<pre><code class="language-js">const answer = 42;</code></pre>');
    decoratePreviewNodes([root], OPTIONS);

    const block = root.querySelector('.code-block');
    expect(block).not.toBeNull();
    expect(block?.querySelector('.code-head .code-lang')?.textContent).toBe('JS');
    expect(block?.querySelector('.code-copy')).not.toBeNull();
    expect(block?.querySelector('code')?.classList.contains('hljs')).toBe(true);
  });

  it('高亮结果按源码缓存，重复渲染同一段代码仍然正确', () => {
    const first = element('<pre><code class="language-ts">const n: number = 1;</code></pre>');
    const second = element('<pre><code class="language-ts">const n: number = 1;</code></pre>');
    decoratePreviewNodes([first], OPTIONS);
    decoratePreviewNodes([second], OPTIONS);
    expect(second.querySelector('code')?.classList.contains('hljs')).toBe(true);
    expect(second.querySelector('code')?.innerHTML).toContain('hljs');
  });

  it('渲染行内公式并缓存结果', () => {
    const first = element('<span data-tex="x^2"></span>');
    const second = element('<span data-tex="x^2"></span>');
    decoratePreviewNodes([first], OPTIONS);
    decoratePreviewNodes([second], OPTIONS);
    expect(first.querySelector('[data-tex]')?.classList.contains('math-rendered')).toBe(true);
    expect(first.innerHTML).toContain('katex');
    expect(second.innerHTML).toContain('katex');
  });

  it('表格包一层横向滚动容器', () => {
    const root = element('<table><tr><td>1</td></tr></table>');
    decoratePreviewNodes([root], OPTIONS);
    expect(root.querySelector('.table-wrap > table')).not.toBeNull();
  });

  it('给带 id 的标题补锚点，外链加安全属性', () => {
    const root = element('<h2 id="intro">简介</h2><p><a href="https://example.com">外链</a></p>');
    decoratePreviewNodes([root], OPTIONS);
    expect(root.querySelector('h2 .heading-anchor')?.getAttribute('href')).toBe('#intro');
    const link = root.querySelector('a.external-link');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('本地图片通过 loadImage 异步换成 Blob URL', async () => {
    const root = element('<img src="pic.png" alt="图" />');
    const image = root.querySelector('img')!;
    let resolve!: (url: string) => void;
    const loaded = new Promise<string>((done) => {
      resolve = done;
    });
    decoratePreviewNodes([root], {
      ...OPTIONS,
      resolveImage: (src) => (src === 'pic.png' ? 'C:/docs/pic.png' : null),
      loadImage: () => loaded,
    });
    expect(image.dataset.originalSrc).toBe('pic.png');

    resolve('data:image/png;base64,AA==');
    await loaded;
    await Promise.resolve();
    expect(image.src).toBe('data:image/png;base64,AA==');
  });

  it('顶层块本身就是要增强的元素时也能命中', () => {
    const heading = document.createElement('h1');
    heading.id = 'top';
    heading.textContent = '标题';
    document.body.append(heading);
    decoratePreviewNodes([heading], OPTIONS);
    expect(heading.querySelector('.heading-anchor')).not.toBeNull();
  });

  it('演示幻灯片增强渲染公式与表格，但不加标题锚点与图片缩放', () => {
    const root = element(
      '<h2 id="intro">简介</h2><span class="math inline" data-tex="x^2"></span><table><tr><td>1</td></tr></table><img src="pic.png" alt="图" />',
    );
    decoratePresentationSlide(root, OPTIONS);
    const math = root.querySelector('[data-tex]');
    expect(math?.classList.contains('math-rendered')).toBe(true);
    expect(math?.querySelector('.katex')).not.toBeNull();
    expect(root.querySelector('.table-wrap > table')).not.toBeNull();
    expect(root.querySelector('.heading-anchor')).toBeNull();
    expect(root.querySelector('img')?.classList.contains('zoomable')).toBe(false);
  });
});
