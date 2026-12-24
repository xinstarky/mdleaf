// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  decoratePresentationSlide,
  decoratePreviewNodes,
  highlightAllCode,
  renderAllMermaid,
} from '../../src/editor/preview.js';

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

describe('renderAllMermaid', () => {
  it('离屏容器可渲染 Mermaid，且不会断开主预览的懒加载 observer', async () => {
    const host = window as unknown as { mermaid?: unknown };
    const originalMermaid = host.mermaid;
    const observers: { disconnected: boolean; targets: Element[] }[] = [];
    class FakeIntersectionObserver {
      private state = { disconnected: false, targets: [] as Element[] };
      constructor() {
        observers.push(this.state);
      }
      observe(target: Element): void {
        this.state.targets.push(target);
      }
      unobserve(): void {}
      disconnect(): void {
        this.state.disconnected = true;
      }
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
      root = null;
      rootMargin = '';
      thresholds = [];
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    host.mermaid = {
      initialize: () => undefined,
      render: async (_id: string, source: string) => ({
        svg: `<svg data-source="${source}"></svg>`,
      }),
    };
    try {
      const connected = element('<pre class="mermaid">graph TD; A-->B</pre>');
      decoratePreviewNodes([connected], { ...OPTIONS, mermaid: true });
      expect(observers).toHaveLength(1);
      expect(observers[0]?.targets).toHaveLength(1);

      const detached = document.createElement('div');
      detached.innerHTML = '<pre class="mermaid">graph LR; C-->D</pre>';
      await renderAllMermaid(detached, { ...OPTIONS, mermaid: true });
      const pre = detached.querySelector('pre.mermaid');
      expect(pre?.classList.contains('mermaid-rendered')).toBe(true);
      expect(pre?.innerHTML).toContain('<svg');

      expect(observers[0]?.disconnected).toBe(false);
      expect(observers[0]?.targets).toHaveLength(1);
    } finally {
      if (originalMermaid === undefined) delete host.mermaid;
      else host.mermaid = originalMermaid;
      vi.unstubAllGlobals();
    }
  });
});

describe('代码块懒高亮', () => {
  it('代码块较多时只观察视口附近块，滚入后高亮，导出前可一次补齐', () => {
    type Callback = (entries: { isIntersecting: boolean; target: Element }[]) => void;
    const callbacks: Callback[] = [];
    const observed: Element[] = [];
    class FakeIntersectionObserver {
      constructor(callback: Callback) {
        callbacks.push(callback);
      }
      observe(target: Element): void {
        observed.push(target);
      }
      unobserve(target: Element): void {
        const index = observed.indexOf(target);
        if (index >= 0) observed.splice(index, 1);
      }
      disconnect(): void {
        observed.length = 0;
      }
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
      root = null;
      rootMargin = '';
      thresholds = [];
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    try {
      const root = element(
        Array.from(
          { length: 30 },
          (_value, index) =>
            `<pre><code class="language-js">const value${index} = ${index};</code></pre>`,
        ).join(''),
      );
      decoratePreviewNodes([root], OPTIONS, { lazyCode: true });
      const codes = [...root.querySelectorAll<HTMLElement>('code')];
      expect(codes).toHaveLength(30);
      expect(codes.every((code) => !code.classList.contains('hljs'))).toBe(true);
      expect(observed).toHaveLength(30);

      const firstPre = codes[0]?.parentElement;
      expect(firstPre).not.toBeNull();
      for (const callback of callbacks) {
        callback([{ isIntersecting: true, target: firstPre as Element }]);
      }
      expect(codes[0]?.classList.contains('hljs')).toBe(true);
      expect(codes[1]?.classList.contains('hljs')).toBe(false);
      expect(observed).not.toContain(firstPre);

      highlightAllCode(root);
      expect(codes.every((code) => code.classList.contains('hljs'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('少量代码块即使开启懒高亮也立即高亮', () => {
    const root = element(
      '<pre><code class="language-js">const small = 1;</code></pre><pre><code class="language-js">const other = 2;</code></pre>',
    );
    decoratePreviewNodes([root], OPTIONS, { lazyCode: true });
    const codes = [...root.querySelectorAll<HTMLElement>('code')];
    expect(codes.every((code) => code.classList.contains('hljs'))).toBe(true);
  });
});
