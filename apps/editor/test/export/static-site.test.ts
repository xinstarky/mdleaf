import { describe, expect, it, vi } from 'vitest';
import {
  buildStaticSite,
  relativeSiteLink,
  rewriteWikiLinkHref,
  type StaticSiteEntry,
  staticPageHtmlRelative,
} from '../../src/export/static-site.js';
import { createKnowledgeIndex } from '../../src/knowledge/knowledge.js';

describe('static-site', () => {
  describe('staticPageHtmlRelative', () => {
    it('把常见 Markdown 扩展名映射为 .html（大小写不敏感）', () => {
      expect(staticPageHtmlRelative('notes/a.md')).toBe('notes/a.html');
      expect(staticPageHtmlRelative('README.MD')).toBe('README.html');
      expect(staticPageHtmlRelative('docs/guide.markdown')).toBe('docs/guide.html');
      expect(staticPageHtmlRelative('deep/nested/page.mdx')).toBe('deep/nested/page.html');
      expect(staticPageHtmlRelative('plain.txt')).toBe('plain.html');
    });

    it('基名为空时回退为未命名', () => {
      expect(staticPageHtmlRelative('.md')).toBe('未命名.html');
      expect(staticPageHtmlRelative('notes/.md')).toBe('notes/未命名.html');
      expect(staticPageHtmlRelative('')).toBe('未命名.html');
    });
  });

  describe('relativeSiteLink', () => {
    it('处理跨目录、同目录与根目录链接', () => {
      expect(relativeSiteLink('notes/a.html', 'b.html')).toBe('../b.html');
      expect(relativeSiteLink('a.html', 'b.html')).toBe('./b.html');
      expect(relativeSiteLink('index.html', 'notes/a.html')).toBe('./notes/a.html');
      expect(relativeSiteLink('notes/a.html', 'notes/b.html')).toBe('./b.html');
      expect(relativeSiteLink('a/b/c.html', 'a/d/e.html')).toBe('../d/e.html');
      expect(relativeSiteLink('a/b/c.html', 'a/b/c.html')).toBe('./c.html');
    });

    it('对路径段做 URL 编码但保留 / 分隔符', () => {
      expect(relativeSiteLink('index.html', '笔记/我的 文档.html')).toBe(
        './%E7%AC%94%E8%AE%B0/%E6%88%91%E7%9A%84%20%E6%96%87%E6%A1%A3.html',
      );
      expect(relativeSiteLink('笔记/a.html', 'b#1.html')).toBe('../b%231.html');
    });
  });

  describe('rewriteWikiLinkHref', () => {
    const root = '/workspace';
    const entries = [
      { path: '/workspace/a.md', title: 'A', tags: [], links: [] },
      { path: '/workspace/notes/b.md', title: 'B', tags: [], links: [] },
      { path: '/workspace/notes/deep/c.md', title: 'C', tags: [], links: [] },
    ];
    const index = createKnowledgeIndex(entries, root);

    it('解析同目录、跨目录与带小节的链接', () => {
      expect(rewriteWikiLinkHref(index, root, '/workspace/notes/b.md', 'a', '')).toBe('../a.html');
      expect(rewriteWikiLinkHref(index, root, '/workspace/a.md', 'b', '')).toBe('./notes/b.html');
      expect(rewriteWikiLinkHref(index, root, '/workspace/notes/b.md', 'a', '小节 1')).toBe(
        '../a.html#%E5%B0%8F%E8%8A%82%201',
      );
      expect(rewriteWikiLinkHref(index, root, '/workspace/notes/deep/c.md', 'b', 'Top')).toBe(
        '../b.html#Top',
      );
    });

    it('未解析目标或来源不在工作区时返回 null', () => {
      expect(rewriteWikiLinkHref(index, root, '/workspace/a.md', 'missing', '')).toBeNull();
      expect(rewriteWikiLinkHref(index, root, '/elsewhere/a.md', 'b', '')).toBeNull();
    });
  });

  describe('buildStaticSite', () => {
    function entry(relative: string, title = relative): StaticSiteEntry {
      return {
        path: `/workspace/${relative}`,
        relative,
        htmlRelative: staticPageHtmlRelative(relative),
        title,
      };
    }

    it('按 htmlRelative 排序写入镜像文件并生成首页', async () => {
      const writes: { path: string; contents: string }[] = [];
      const order: string[] = [];
      const entries = [entry('notes/b.md', 'B'), entry('a.md', 'A')];
      const renderPage = vi.fn(async (item: StaticSiteEntry) => {
        order.push(item.relative);
        return `<p>${item.title}</p>`;
      });
      const renderHome = vi.fn(async (pages: readonly StaticSiteEntry[]) => {
        return `<h1>home</h1>${pages.map((page) => page.htmlRelative).join(',')}`;
      });
      const result = await buildStaticSite({
        entries,
        destDir: '/out',
        includeHome: true,
        renderPage,
        renderHome,
        writeText: async (path, contents) => {
          writes.push({ path, contents });
        },
      });
      expect(result).toEqual({ pages: 2, home: true, failed: [] });
      expect(order).toEqual(['a.md', 'notes/b.md']);
      expect(writes).toEqual([
        { path: '/out/a.html', contents: '<p>A</p>' },
        { path: '/out/notes/b.html', contents: '<p>B</p>' },
        { path: '/out/index.html', contents: '<h1>home</h1>a.html,notes/b.html' },
      ]);
      expect(renderHome).toHaveBeenCalledWith([
        expect.objectContaining({ htmlRelative: 'a.html' }),
        expect.objectContaining({ htmlRelative: 'notes/b.html' }),
      ]);
    });

    it('已有 index.html 页面时跳过自动首页', async () => {
      const writes: string[] = [];
      const renderHome = vi.fn(async () => '<h1>home</h1>');
      const result = await buildStaticSite({
        entries: [entry('index.md', 'Index'), entry('a.md', 'A')],
        destDir: '/out',
        includeHome: true,
        renderPage: async (item) => `<p>${item.title}</p>`,
        renderHome,
        writeText: async (path) => {
          writes.push(path);
        },
      });
      expect(result).toEqual({ pages: 2, home: false, failed: [] });
      expect(renderHome).not.toHaveBeenCalled();
      expect(writes).toEqual(['/out/a.html', '/out/index.html']);
    });

    it('单个页面失败不中断其余页面与首页', async () => {
      const writes: string[] = [];
      const result = await buildStaticSite({
        entries: [entry('a.md', 'A'), entry('bad.md', 'Bad'), entry('z.md', 'Z')],
        destDir: '/out',
        includeHome: true,
        renderPage: async (item) => {
          if (item.relative === 'bad.md') throw new Error('boom');
          return `<p>${item.title}</p>`;
        },
        renderHome: async () => '<h1>home</h1>',
        writeText: async (path) => {
          writes.push(path);
        },
      });
      expect(result).toEqual({ pages: 2, home: true, failed: ['bad.md'] });
      expect(writes).toEqual(['/out/a.html', '/out/z.html', '/out/index.html']);
    });

    it('首页渲染失败记录到 failed 且不影响页面结果', async () => {
      const result = await buildStaticSite({
        entries: [entry('a.md', 'A')],
        destDir: '/out',
        includeHome: true,
        renderPage: async () => '<p>A</p>',
        renderHome: async () => {
          throw new Error('home failed');
        },
        writeText: async () => undefined,
      });
      expect(result).toEqual({ pages: 1, home: false, failed: ['index.html'] });
    });

    it('includeHome 为 false 时不生成首页', async () => {
      const renderHome = vi.fn(async () => '<h1>home</h1>');
      const result = await buildStaticSite({
        entries: [entry('a.md', 'A')],
        destDir: '/out',
        includeHome: false,
        renderPage: async () => '<p>A</p>',
        renderHome,
        writeText: async () => undefined,
      });
      expect(result).toEqual({ pages: 1, home: false, failed: [] });
      expect(renderHome).not.toHaveBeenCalled();
    });
  });
});
