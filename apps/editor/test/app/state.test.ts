// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addRecent,
  clearRecent,
  loadRecent,
  removeRecent,
  renameRecent,
} from '../../src/app/state.js';

const RECENT_KEY = 'mdleaf.recent';

beforeEach(() => {
  localStorage.clear();
});

describe('recent files', () => {
  it('addRecent 按统一路径去重并保留最近 8 条', () => {
    addRecent({ path: 'C:\\Docs\\A.md', name: 'A.md' });
    addRecent({ path: 'c:/docs/a.md', name: 'a.md' });
    expect(loadRecent()).toHaveLength(1);
    expect(loadRecent()[0]?.name).toBe('a.md');

    for (let index = 0; index < 10; index += 1) {
      addRecent({ path: `/docs/${index}.md`, name: `${index}.md` });
    }
    const recent = loadRecent();
    expect(recent).toHaveLength(8);
    expect(recent[0]?.path).toBe('/docs/9.md');
    expect(recent.at(-1)?.path).toBe('/docs/2.md');
  });

  it('loadRecent 读取时按统一路径去重并保留靠前的新记录', () => {
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([
        { path: '/Docs/A.md', name: 'new-A.md', at: 3 },
        { path: 'C:\\Docs\\B.md', name: 'B.md', at: 2 },
        { path: '/docs/a.md', name: 'old-A.md', at: 1 },
      ]),
    );
    const recent = loadRecent();
    expect(recent).toEqual([
      { path: '/Docs/A.md', name: 'new-A.md', at: 3 },
      { path: 'C:\\Docs\\B.md', name: 'B.md', at: 2 },
    ]);
  });

  it('renameRecent 重命名目录时改写子路径并持久化', () => {
    addRecent({ path: '/docs/other.md', name: 'other.md' });
    addRecent({ path: '/docs/notes/sub/b.md', name: 'b.md' });
    addRecent({ path: '/docs/notes/a.md', name: 'a.md' });

    const next = renameRecent('/docs/notes', '/docs/renamed');
    expect(next.map((entry) => entry.path)).toEqual([
      '/docs/renamed/a.md',
      '/docs/renamed/sub/b.md',
      '/docs/other.md',
    ]);
    expect(next[0]?.name).toBe('a.md');
    expect(next[1]?.name).toBe('b.md');
    expect(loadRecent().map((entry) => entry.path)).toEqual(next.map((entry) => entry.path));
  });

  it('renameRecent 重命名文件时只改写精确匹配项', () => {
    addRecent({ path: '/docs/a.md', name: 'a.md' });
    addRecent({ path: '/docs/a.md.bak', name: 'a.md.bak' });

    const next = renameRecent('/Docs/A.md', '/docs/renamed.md');
    expect(next.map((entry) => entry.path)).toEqual(['/docs/a.md.bak', '/docs/renamed.md']);
    expect(next[1]?.name).toBe('renamed.md');
  });

  it('renameRecent 去重并保留靠前的记录', () => {
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([
        { path: '/docs/old/a.md', name: 'a.md', at: 2 },
        { path: '/docs/new/a.md', name: 'a.md', at: 1 },
      ]),
    );
    const next = renameRecent('/docs/old', '/docs/new');
    expect(next).toHaveLength(1);
    expect(next[0]?.path).toBe('/docs/new/a.md');
    expect(loadRecent()).toHaveLength(1);
  });

  it('removeRecent 删除目录时移除其自身与子路径', () => {
    addRecent({ path: '/docs/other.md', name: 'other.md' });
    addRecent({ path: '/docs/notes/a.md', name: 'a.md' });
    addRecent({ path: '/docs/notes/sub/b.md', name: 'b.md' });
    addRecent({ path: '/docs/notes2/c.md', name: 'c.md' });

    const next = removeRecent('/docs/notes');
    expect(next.map((entry) => entry.path)).toEqual(['/docs/notes2/c.md', '/docs/other.md']);
    expect(loadRecent().map((entry) => entry.path)).toEqual([
      '/docs/notes2/c.md',
      '/docs/other.md',
    ]);
  });

  it('removeRecent 删除文件时只移除匹配项', () => {
    addRecent({ path: 'C:\\docs\\a.md', name: 'a.md' });
    addRecent({ path: 'C:\\docs\\b.md', name: 'b.md' });

    const next = removeRecent('c:/docs/A.md');
    expect(next.map((entry) => entry.path)).toEqual(['C:\\docs\\b.md']);
  });

  it('clearRecent 清空持久化记录', () => {
    addRecent({ path: '/docs/a.md', name: 'a.md' });
    clearRecent();
    expect(loadRecent()).toEqual([]);
  });
});
