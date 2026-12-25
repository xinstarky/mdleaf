// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import domSource from '../src/shared/dom.ts?raw';

function referencedIds(source: string): string[] {
  return [...source.matchAll(/byId(?:<[^>]+>)?\('([^']+)'\)/gu)]
    .map((match) => match[1])
    .filter((id): id is string => id !== undefined);
}

/** happy-dom 解析时会尝试加载外部样式表，先移除 <link> 避免无关报错 */
function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html.replace(/<link\b[^>]*>/giu, ''), 'text/html');
}

describe('编辑器 DOM 契约', () => {
  it('dom.ts 里 byId 引用的元素都存在于 index.html', () => {
    const ids = new Set(referencedIds(domSource));
    expect(ids.size).toBeGreaterThan(50);

    const doc = parseHtml(indexHtml);
    const missing = [...ids].filter((id) => doc.getElementById(id) === null);
    expect(missing).toEqual([]);
  });

  it('index.html 加载打包后的入口脚本与样式', () => {
    const doc = parseHtml(indexHtml);
    const script = doc.querySelector('script[type="module"]');
    expect(script?.getAttribute('src')).toMatch(/main\.js$/u);
    const stylesheets = [...indexHtml.matchAll(/<link[^>]+href="(\.\/styles\/[^"]+\.css)"/gu)].map(
      (match) => match[1],
    );
    expect(stylesheets).toHaveLength(11);
    expect(stylesheets).toContain('./styles/print-presentation.css');
    expect(stylesheets).not.toContain('./styles/tail.css');
    expect(indexHtml).not.toContain('./styles.css');
  });
});
