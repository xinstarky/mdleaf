// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { createKnowledgeFlow } = await import('../../src/workspace/knowledge-flow.js');

interface TauriGlobal {
  __TAURI__?: {
    core?: { invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  };
}

afterEach(() => {
  delete (window as unknown as TauriGlobal).__TAURI__;
  vi.useRealTimers();
});

describe('knowledge-flow', () => {
  it('非桌面环境清空索引并通知面板', async () => {
    const setIndex = vi.fn();
    const flow = createKnowledgeFlow({
      getWorkspaceController: () => ({ root: () => '/workspace' }) as never,
      getCurrentPath: () => '/workspace/a.md',
      setKnowledgePanelIndex: setIndex,
      openKnowledgeGraphDialog: vi.fn(),
    });
    await flow.refreshKnowledgeIndex();
    expect(flow.getIndex()).toBeNull();
    expect(flow.getRoot()).toBeNull();
    expect(setIndex).toHaveBeenCalledWith(null);
  });

  it('桌面端加载工作区知识索引并在根目录变化时丢弃过期结果', async () => {
    let root = '/workspace';
    const resolver: { resolve?: (value: unknown) => void } = {};
    const invoke = vi.fn((command: string) => {
      if (command === 'workspace_knowledge') {
        return new Promise((resolve) => {
          resolver.resolve = resolve;
        });
      }
      return Promise.resolve(null);
    });
    (window as unknown as TauriGlobal).__TAURI__ = { core: { invoke } };
    const setIndex = vi.fn();
    const flow = createKnowledgeFlow({
      getWorkspaceController: () => ({ root: () => root }) as never,
      getCurrentPath: () => null,
      setKnowledgePanelIndex: setIndex,
      openKnowledgeGraphDialog: vi.fn(),
    });
    const pending = flow.refreshKnowledgeIndex();
    await Promise.resolve();
    root = '/other';
    resolver.resolve?.({
      contract_version: 1,
      entries: [{ path: '/workspace/a.md', title: 'A', tags: [], links: [] }],
      skipped_large_files: 0,
      skipped_unreadable_files: 0,
    });
    await pending;
    expect(flow.getIndex()).toBeNull();
    expect(setIndex).not.toHaveBeenCalled();

    root = '/workspace';
    invoke.mockImplementation(async () => ({
      contract_version: 1,
      entries: [{ path: '/workspace/a.md', title: 'A', tags: ['tag'], links: [] }],
      skipped_large_files: 0,
      skipped_unreadable_files: 0,
    }));
    await flow.refreshKnowledgeIndex();
    expect(flow.getRoot()).toBe('/workspace');
    expect(flow.getIndex()?.entries).toHaveLength(1);
    expect(setIndex).toHaveBeenLastCalledWith(flow.getIndex());
  });

  it('拒绝契约版本不一致的桌面知识索引', async () => {
    const invoke = vi.fn(async () => ({
      contract_version: 999,
      entries: [{ path: '/workspace/a.md', title: 'A', tags: [], links: [] }],
      skipped_large_files: 0,
      skipped_unreadable_files: 0,
    }));
    (window as unknown as TauriGlobal).__TAURI__ = { core: { invoke } };
    const setIndex = vi.fn();
    const flow = createKnowledgeFlow({
      getWorkspaceController: () => ({ root: () => '/workspace' }) as never,
      getCurrentPath: () => null,
      setKnowledgePanelIndex: setIndex,
      openKnowledgeGraphDialog: vi.fn(),
    });
    await flow.refreshKnowledgeIndex();
    expect(flow.getIndex()).toBeNull();
    expect(setIndex).toHaveBeenLastCalledWith(null);
  });

  it('scheduleKnowledgeRefresh 延迟 400ms 刷新', async () => {
    vi.useFakeTimers();
    const setIndex = vi.fn();
    const flow = createKnowledgeFlow({
      getWorkspaceController: () => null,
      getCurrentPath: () => null,
      setKnowledgePanelIndex: setIndex,
      openKnowledgeGraphDialog: vi.fn(),
    });
    flow.scheduleKnowledgeRefresh();
    expect(setIndex).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(399);
    expect(setIndex).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(setIndex).toHaveBeenCalledWith(null);
  });
});
