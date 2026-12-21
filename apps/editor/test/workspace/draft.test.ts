// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDraft,
  clearSession,
  loadDraft,
  loadSession,
  loadSessionHandles,
  saveSession,
  type WorkspaceSession,
} from '../../src/workspace/draft.js';

describe('draft storage', () => {
  beforeEach(async () => {
    await clearDraft();
    await clearSession();
    localStorage.clear();
  });

  it('没有记录时返回 null', async () => {
    await expect(loadDraft()).resolves.toBeNull();
  });

  it('迁移旧版只存正文的 localStorage 草稿', async () => {
    localStorage.setItem('mdleaf.draft', '旧内容');
    const draft = await loadDraft();
    expect(draft).not.toBeNull();
    expect(draft?.text).toBe('旧内容');
    expect(draft?.path).toBeNull();
    expect(draft?.name).toBe('未命名.md');
    expect(draft?.dirty).toBe(true);
  });

  it('读取损坏的兜底数据时返回 null 而不是抛错', async () => {
    localStorage.setItem('mdleaf.draft.v2', '{not json');
    await expect(loadDraft()).resolves.toBeNull();
  });
});

function session(overrides: Partial<WorkspaceSession> = {}): WorkspaceSession {
  return {
    activeId: 'b',
    updatedAt: 1_700_000_000_000,
    tabs: [
      {
        id: 'a',
        name: 'a.md',
        path: 'C:/notes/a.md',
        contents: '# A',
        dirty: false,
        persisted: true,
        cursor: 2,
        scrollTop: 10,
      },
      {
        id: 'b',
        name: '未命名.md',
        path: null,
        contents: '# B',
        dirty: true,
        persisted: false,
      },
    ],
    ...overrides,
  };
}

describe('session storage', () => {
  beforeEach(async () => {
    await clearDraft();
    await clearSession();
    localStorage.clear();
  });

  it('保存并读回多个标签页与活动标签', async () => {
    await expect(saveSession(session())).resolves.toBe(true);
    await expect(loadSession()).resolves.toEqual(session());
  });

  it('把旧版单文档草稿迁移成一个标签页', async () => {
    localStorage.setItem('mdleaf.draft', '# 草稿\n\n内容');
    const restored = await loadSession();
    expect(restored?.tabs).toHaveLength(1);
    expect(restored?.tabs[0]?.contents).toBe('# 草稿\n\n内容');
    expect(restored?.tabs[0]?.name).toBe('未命名.md');
    expect(restored?.tabs[0]?.path).toBeNull();
    expect(restored?.tabs[0]?.dirty).toBe(true);
    expect(restored?.activeId).toBe(restored?.tabs[0]?.id);
  });

  it('活动标签 id 失效时回退到第一个标签', async () => {
    const value = session({ activeId: 'missing' });
    await saveSession(value);
    const restored = await loadSession();
    expect(restored?.activeId).toBe('a');
  });

  it('没有会话也没有草稿时返回 null', async () => {
    await expect(loadSession()).resolves.toBeNull();
  });

  it('没有持久化句柄时返回空映射', async () => {
    await expect(loadSessionHandles()).resolves.toEqual({});
  });

  it('句柄无法结构化克隆时不影响会话保存', async () => {
    const handles = {
      a: {
        kind: 'file',
        getFile: () => Promise.resolve(new Blob()),
        createWritable: () => Promise.resolve({}),
      },
    } as unknown as Record<string, FileSystemFileHandle>;
    await expect(saveSession(session(), handles)).resolves.toBe(true);
    await expect(loadSession()).resolves.toEqual(session());
    await expect(loadSessionHandles()).resolves.toEqual({});
  });
});
