import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import katex from 'katex';
import { t } from '../shared/i18n.js';
import { icon } from '../shared/icons.js';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('c', c);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('css', css);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('go', go);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('java', java);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('kotlin', kotlin);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('php', php);
hljs.registerLanguage('python', python);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('swift', swift);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);
hljs.registerAliases(['sh', 'shell', 'zsh'], { languageName: 'bash' });
hljs.registerAliases(['js', 'jsx', 'mjs'], { languageName: 'javascript' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['html', 'xhtml', 'vue', 'svg'], { languageName: 'xml' });
hljs.registerAliases(['yml'], { languageName: 'yaml' });
hljs.registerAliases(['md'], { languageName: 'markdown' });
hljs.registerAliases(['py'], { languageName: 'python' });
hljs.registerAliases(['rs'], { languageName: 'rust' });
hljs.registerAliases(['kt', 'kts'], { languageName: 'kotlin' });
hljs.registerAliases(['toml'], { languageName: 'ini' });
hljs.registerAliases(['docker'], { languageName: 'dockerfile' });

export interface PreviewOptions {
  theme: 'light' | 'dark';
  math: boolean;
  mermaid: boolean;
  /** 把 Markdown 里的图片地址解析成本地绝对路径；返回 null 表示保持原样 */
  resolveImage?: (src: string) => string | null;
  /** 读取本地图片并转成 WebView 可加载的 URL（桌面端用 Blob URL，避免 asset 协议） */
  loadImage?: (path: string) => Promise<string>;
}

interface MermaidElement extends HTMLElement {
  __mermaidSource?: string;
}

let mermaidPromise: Promise<MermaidApi> | null = null;
let mermaidCounter = 0;
let mermaidQueue: Promise<void> = Promise.resolve();
let mermaidObserver: IntersectionObserver | null = null;
let mermaidRenderOptions: PreviewOptions | null = null;
// 用强引用 Set 而不是 WeakSet：需要在后续调用里遍历出已从 DOM 移除的节点并 unobserve，
// 否则被替换掉的预览块会被 IntersectionObserver 一直持有
const observedMermaid = new Set<Element>();

/**
 * 高亮 / 公式结果按源码缓存：局部更新时同一段代码不必重新计算。
 * 条目数与单条源码长度都设上限，避免大段代码 / 公式的渲染结果长期占用数百 MB 内存。
 */
const CACHE_LIMIT = 128;
const HIGHLIGHT_CACHE_MAX_SOURCE = 20_000;
const MATH_CACHE_MAX_SOURCE = 4_000;
const highlightCache = new Map<string, string>();
const mathCache = new Map<string, string>();

function remember(cache: Map<string, string>, key: string, value: string): void {
  cache.set(key, value);
  if (cache.size <= CACHE_LIMIT) return;
  const oldest = cache.keys().next();
  if (oldest.done !== true) cache.delete(oldest.value);
}

function loadMermaid(): Promise<MermaidApi> {
  if (window.mermaid !== undefined) return Promise.resolve(window.mermaid);
  if (mermaidPromise !== null) return mermaidPromise;
  mermaidPromise = new Promise<MermaidApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/mermaid.min.js', document.baseURI).href;
    script.async = true;
    script.addEventListener('load', () => {
      if (window.mermaid !== undefined) resolve(window.mermaid);
      else reject(new Error(t('Mermaid 脚本未初始化')));
    });
    script.addEventListener('error', () => reject(new Error(t('无法加载 Mermaid'))));
    document.head.append(script);
  });
  return mermaidPromise;
}

function enqueueMermaid(task: () => Promise<void>): void {
  mermaidQueue = mermaidQueue.then(task, task).catch(() => undefined);
}

/** querySelectorAll 不包含根节点本身，而顶层块可能正好就是要增强的元素 */
function within<T extends Element>(root: HTMLElement, selector: string): T[] {
  const matches = root.matches(selector) ? [root as unknown as T] : [];
  return [...matches, ...root.querySelectorAll<T>(selector)];
}

function enhanceCodeBlocks(container: HTMLElement): void {
  for (const pre of within<HTMLPreElement>(container, 'pre')) {
    if (pre.closest('.code-block') !== null) continue;
    const code = pre.querySelector<HTMLElement>('code');
    if (code === null) continue;

    const languageClass = [...code.classList].find((name) => name.startsWith('language-'));
    const language = languageClass?.slice('language-'.length) ?? '';
    if (language !== '' && hljs.getLanguage(language) !== undefined) {
      const source = code.textContent ?? '';
      const cacheKey = `${language}\u0000${source}`;
      const cached =
        source.length <= HIGHLIGHT_CACHE_MAX_SOURCE ? highlightCache.get(cacheKey) : undefined;
      if (cached !== undefined) {
        code.innerHTML = cached;
        code.classList.add('hljs');
      } else {
        try {
          hljs.highlightElement(code);
          if (source.length <= HIGHLIGHT_CACHE_MAX_SOURCE) {
            remember(highlightCache, cacheKey, code.innerHTML);
          }
        } catch {
          /* 高亮失败时保留转义文本 */
        }
      }
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    const head = document.createElement('div');
    head.className = 'code-head';

    const label = document.createElement('span');
    label.className = 'code-lang';
    label.textContent = language === '' ? 'TEXT' : language.toUpperCase();

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'code-copy';
    copy.title = t('复制代码');
    copy.setAttribute('aria-label', t('复制代码'));
    copy.innerHTML = icon('copy', 14);

    copy.addEventListener('click', () => {
      const text = code.textContent ?? '';
      const done = (): void => {
        copy.classList.add('copied');
        copy.innerHTML = icon('check', 14);
        setTimeout(() => {
          copy.classList.remove('copied');
          copy.innerHTML = icon('copy', 14);
        }, 1200);
      };
      if (navigator.clipboard !== undefined) {
        void navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    });

    head.append(label, copy);
    pre.before(wrapper);
    wrapper.append(head, pre);
  }
}

function fallbackCopy(text: string, done: () => void): void {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  try {
    document.execCommand('copy');
    done();
  } catch {
    /* 忽略复制失败 */
  } finally {
    area.remove();
  }
}

function enhanceTables(container: HTMLElement): void {
  for (const table of within<HTMLTableElement>(container, 'table')) {
    if (table.parentElement?.classList.contains('table-wrap') === true) continue;
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    table.before(wrap);
    wrap.append(table);
  }
}

function enhanceLinks(container: HTMLElement): void {
  for (const anchor of within<HTMLAnchorElement>(container, 'a[href]')) {
    const href = anchor.getAttribute('href') ?? '';
    if (/^(?:https?:\/\/|mailto:)/iu.test(href)) {
      anchor.classList.add('external-link');
      anchor.dataset.external = 'true';
      if (anchor.target === '') {
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
      }
    }
  }
}

function addHeadingAnchors(container: HTMLElement): void {
  for (const heading of within<HTMLHeadingElement>(container, 'h1, h2, h3, h4, h5, h6')) {
    const id = heading.id;
    if (id === '') continue;
    const anchor = document.createElement('a');
    anchor.className = 'heading-anchor';
    anchor.href = `#${encodeURIComponent(id)}`;
    anchor.setAttribute('aria-label', t('复制标题的 Markdown 链接'));
    anchor.title = t('复制标题链接');
    anchor.textContent = '#';
    heading.append(anchor);
  }
}

function enhanceImages(container: HTMLElement, options: PreviewOptions): void {
  for (const image of within<HTMLImageElement>(container, 'img')) {
    image.loading = 'lazy';
    image.decoding = 'async';
    image.classList.add('zoomable');
    const src = image.getAttribute('src');
    if (src === null) continue;
    image.dataset.originalSrc = src;
    if (options.resolveImage === undefined) continue;
    const resolved = options.resolveImage(src);
    if (resolved === null) continue;
    if (options.loadImage === undefined) {
      image.src = resolved;
      continue;
    }
    void options
      .loadImage(resolved)
      .then((url) => {
        // 文档可能在图片读取完成前又被编辑，确认节点仍然显示同一张图
        if (image.isConnected && image.dataset.originalSrc === src) image.src = url;
      })
      .catch(() => {
        /* 读取失败时保留原始地址，交给浏览器处理 */
      });
  }
}

function renderMath(container: HTMLElement): void {
  for (const element of within<HTMLElement>(container, '[data-tex]')) {
    const source = element.getAttribute('data-tex') ?? '';
    if (source === '') continue;
    const display = element.classList.contains('display') || element.tagName === 'DIV';
    const cacheKey = `${display ? 'block' : 'inline'}\u0000${source}`;
    const cached = source.length <= MATH_CACHE_MAX_SOURCE ? mathCache.get(cacheKey) : undefined;
    if (cached !== undefined) {
      element.innerHTML = cached;
      element.classList.add('math-rendered');
      continue;
    }
    try {
      const html = katex.renderToString(source, {
        displayMode: display,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      element.innerHTML = html;
      element.classList.add('math-rendered');
      if (source.length <= MATH_CACHE_MAX_SOURCE) remember(mathCache, cacheKey, html);
    } catch {
      element.classList.add('math-error');
      element.textContent = source;
    }
  }
}

function renderMermaidElement(
  element: MermaidElement,
  options: PreviewOptions,
  allowDetached = false,
): Promise<void> {
  if (!allowDetached && !element.isConnected) return Promise.resolve();
  const source = element.textContent ?? '';
  if (source.trim() === '') return Promise.resolve();
  element.__mermaidSource = source;

  return loadMermaid().then(
    (api) =>
      new Promise<void>((resolve) => {
        enqueueMermaid(async () => {
          if (!allowDetached && !element.isConnected) {
            resolve();
            return;
          }
          // observer 回调与 renderAllMermaid 可能先后入队同一个节点，先渲染者生效
          if (
            element.classList.contains('mermaid-rendered') ||
            element.classList.contains('mermaid-error')
          ) {
            resolve();
            return;
          }
          api.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: options.theme === 'dark' ? 'dark' : 'default',
            fontFamily:
              'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif',
          });
          mermaidCounter += 1;
          const id = `mermaid-${Date.now()}-${mermaidCounter}`;
          try {
            const result = await api.render(id, source);
            if (!allowDetached && !element.isConnected) return;
            const pane = allowDetached ? null : element.closest<HTMLElement>('.preview-pane');
            const beforeRect = element.getBoundingClientRect();
            const paneTop = pane?.getBoundingClientRect().top ?? 0;
            const oldScrollTop = pane?.scrollTop ?? 0;
            element.classList.add('mermaid-rendered');
            element.innerHTML = result.svg;
            if (pane !== null) {
              const delta = element.getBoundingClientRect().height - beforeRect.height;
              if (beforeRect.bottom <= paneTop && delta !== 0) {
                pane.scrollTo({ top: Math.max(0, oldScrollTop + delta), behavior: 'instant' });
              }
            }
            result.bindFunctions?.(element);
          } catch {
            element.classList.add('mermaid-error');
            const note = document.createElement('p');
            note.className = 'diagram-error';
            note.textContent = t('图表渲染失败，已显示原始定义。');
            element.after(note);
          } finally {
            resolve();
          }
        });
      }),
    () => {
      if (!element.isConnected) return;
      element.classList.add('mermaid-error');
      const note = document.createElement('p');
      note.className = 'diagram-error';
      note.textContent = t('Mermaid 资源加载失败，图表以源码显示。');
      element.after(note);
    },
  );
}

/**
 * 立即渲染容器内所有尚未渲染的图表，供导出 / 打印使用。
 * 导出/静态站点使用游离（未挂载）的容器，因此这里允许渲染不可见节点；
 * 同时绝不能断开全局懒加载 observer——否则主预览里已观察但尚未滚入视口的图表
 * 会永远停留在源码状态（它们仍记录在 observedMermaid 中，不会再次被 observe）。
 */
export async function renderAllMermaid(
  container: HTMLElement,
  options: PreviewOptions,
): Promise<void> {
  if (!options.mermaid) return;
  const pending = within<MermaidElement>(container, 'pre.mermaid:not(.mermaid-rendered)');
  if (pending.length === 0) return;
  await Promise.all(pending.map((element) => renderMermaidElement(element, options, true)));
}

function observeMermaid(container: HTMLElement, options: PreviewOptions): void {
  mermaidRenderOptions = options;
  for (const element of observedMermaid) {
    if (element.isConnected) continue;
    mermaidObserver?.unobserve(element);
    observedMermaid.delete(element);
  }
  const elements = within<MermaidElement>(container, 'pre.mermaid:not(.mermaid-rendered)').filter(
    (element) => !observedMermaid.has(element),
  );
  if (elements.length === 0) return;

  if (typeof IntersectionObserver === 'undefined') {
    for (const element of elements) {
      observedMermaid.add(element);
      void renderMermaidElement(element, options);
    }
    return;
  }

  // Mermaid 运行时体积较大。图表滚动到视口附近时再加载并渲染，
  // 避免启动时为了屏幕外的图表额外占用几十 MB 内存。
  if (mermaidObserver === null) {
    mermaidObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          mermaidObserver?.unobserve(entry.target);
          observedMermaid.delete(entry.target);
          const target = entry.target;
          if (target.classList.contains('mermaid-rendered')) continue;
          if (target.classList.contains('mermaid-error')) continue;
          void renderMermaidElement(target as MermaidElement, mermaidRenderOptions ?? options);
        }
      },
      { rootMargin: '120px 0px' },
    );
  }
  for (const element of elements) {
    observedMermaid.add(element);
    mermaidObserver.observe(element);
  }
}

/**
 * 对一批顶层块做渐进增强。局部更新时只传入发生变化的块；
 * 缓存与图表观察器跨调用复用，不会重复高亮或重复渲染。
 */
export function decoratePreviewNodes(nodes: readonly HTMLElement[], options: PreviewOptions): void {
  for (const node of nodes) {
    enhanceCodeBlocks(node);
    enhanceTables(node);
    enhanceLinks(node);
    addHeadingAnchors(node);
    enhanceImages(node, options);
    if (options.math) renderMath(node);
    if (options.mermaid) observeMermaid(node, options);
  }
}

/** 演示幻灯片增强：表格包裹、代码高亮、外链、数学公式与 Mermaid。 */
export function decoratePresentationSlide(root: HTMLElement, options: PreviewOptions): void {
  enhanceCodeBlocks(root);
  enhanceTables(root);
  enhanceLinks(root);
  if (options.math) renderMath(root);
  if (options.mermaid) observeMermaid(root, options);
}

/** 判断链接是否指向外部网站，预览点击与导出共用同一规则 */
export function isExternalHref(href: string): boolean {
  return /^(?:https?:\/\/|mailto:)/iu.test(href);
}
