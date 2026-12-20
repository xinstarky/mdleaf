import type { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceSession,
  collectSessionHandles,
  findActiveTab,
  syncActiveTabMeta,
  type TabState,
} from '../../src/workspace/tab-session.js';

function handle(name: string): FileSystemFileHandle {
  return { name } as FileSystemFileHandle;
}

function tab(id: string, overrides: Partial<TabState> = {}): TabState {
  return {
    id,
    name: `${id}.md`,
    path: null,
    contents: `${id} contents`,
    dirty: false,
    persisted: false,
    cursor: 0,
    scrollTop: 0,
    previewScrollTop: 0,
    handle: null,
    ...overrides,
  };
}

describe('标签会话模型', () => {
  it('查找活动标签，但不会误命中同前缀 ID', () => {
    const tabs = [tab('tab-1'), tab('tab-10')];
    expect(findActiveTab(tabs, 'tab-1')).toBe(tabs[0]);
    expect(findActiveTab(tabs, 'missing')).toBeUndefined();
  });

  it('元数据同步只更新持久化信息，不覆盖正文和视口', () => {
    const value = tab('a');
    syncActiveTabMeta(value, {
      name: 'renamed.md',
      path: 'D:\\docs\\renamed.md',
      handle: handle('renamed.md'),
      dirty: true,
      persisted: true,
    });
    expect(value).toMatchObject({
      name: 'renamed.md',
      path: 'D:\\docs\\renamed.md',
      dirty: true,
      persisted: true,
      contents: 'a contents',
    });
  });

  it('会话快照以活动编辑器和视口为准，并排除 handle 与撤销历史', () => {
    const active = tab('active', {
      handle: handle('active.md'),
      editorState: {} as EditorState,
    });
    const background = tab('background', {
      path: 'D:\\docs\\background.md',
      dirty: true,
    });
    const session = buildWorkspaceSession(
      [active, background],
      'active',
      {
        name: '当前.md',
        path: null,
        handle: handle('ignored.md'),
        dirty: false,
        persisted: false,
        contents: '编辑器里的最新正文',
        cursor: 12,
        scrollTop: 34,
        previewScrollTop: 56,
      },
      1234,
    );

    expect(session).toEqual({
      activeId: 'active',
      updatedAt: 1234,
      tabs: [
        {
          id: 'active',
          name: '当前.md',
          path: null,
          contents: '编辑器里的最新正文',
          dirty: false,
          persisted: false,
          cursor: 12,
          scrollTop: 34,
          previewScrollTop: 56,
        },
        {
          id: 'background',
          name: 'background.md',
          path: 'D:\\docs\\background.md',
          contents: 'background contents',
          dirty: true,
          persisted: false,
          cursor: 0,
          scrollTop: 0,
          previewScrollTop: 0,
        },
      ],
    });
    expect(JSON.stringify(session)).not.toContain('ignored.md');
  });

  it('只收集非空文件句柄', () => {
    const first = handle('a.md');
    expect(collectSessionHandles([tab('a', { handle: first }), tab('b')])).toEqual({ a: first });
  });
});
