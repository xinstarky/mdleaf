// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { renderRecentList } from '../../src/workspace/recent-view.js';

const FILES = [
  { path: 'C:\\docs\\a.md', name: 'a.md', at: 1 },
  { path: '/tmp/b.md', name: 'b.md', at: 2 },
];

describe('recent-view', () => {
  it('浏览器模式只显示说明', () => {
    const container = document.createElement('div');
    renderRecentList(container, FILES, false);
    expect(container.querySelector('.popover-empty')?.textContent).toBe('浏览器模式不记录本地路径');
    expect(container.querySelectorAll('.recent-item')).toHaveLength(0);
  });

  it('没有记录时显示空状态', () => {
    const container = document.createElement('div');
    renderRecentList(container, [], true);
    expect(container.querySelector('.popover-empty')?.textContent).toBe('还没有最近打开的文件');
  });

  it('按顺序渲染文件名与路径，并提供清除按钮', () => {
    const container = document.createElement('div');
    renderRecentList(container, FILES, true);

    const items = [...container.querySelectorAll<HTMLButtonElement>('.recent-item')];
    expect(items.map((item) => item.dataset.recentPath)).toEqual(['C:\\docs\\a.md', '/tmp/b.md']);
    expect(items.map((item) => item.querySelector('.recent-name')?.textContent)).toEqual([
      'a.md',
      'b.md',
    ]);
    expect(items[0]?.querySelector('.recent-path')?.textContent).toBe('C:\\docs\\a.md');
    expect(items[0]?.querySelector('.recent-path')?.getAttribute('title')).toBe('C:\\docs\\a.md');
    expect(container.querySelector('.recent-clear')?.getAttribute('data-clear-recent')).toBe(
      'true',
    );
  });

  it('重新渲染会替换旧内容', () => {
    const container = document.createElement('div');
    renderRecentList(container, FILES, true);
    renderRecentList(container, [FILES[0]!], true);
    expect(container.querySelectorAll('.recent-item')).toHaveLength(1);
    expect(container.querySelectorAll('.recent-clear')).toHaveLength(1);
  });
});
