// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryKind } from '../../src/workspace/history.js';
import {
  createHistoryScheduler,
  type HistorySchedulerTab,
} from '../../src/workspace/history-scheduler.js';

interface Written {
  docKey: string;
  contents: string;
  kind: HistoryKind;
}

function setup(options: { delayMs?: number } = {}) {
  const written: Written[] = [];
  let activeId = 'tab-1';
  let activeContents = 'active body';
  let tabs: HistorySchedulerTab[] = [
    { id: 'tab-1', path: 'C:\\notes\\a.md', contents: 'stored body' },
    { id: 'tab-2', path: null, contents: 'second body' },
  ];
  const scheduler = createHistoryScheduler({
    delayMs: options.delayMs ?? 30_000,
    getActiveTab: () => tabs.find((tab) => tab.id === activeId),
    getFallbackTab: () => ({ id: 'fallback', path: null }),
    getActiveContents: () => activeContents,
    getTabs: () => tabs,
    writeSnapshot: async (docKey, contents, kind) => {
      written.push({ docKey, contents, kind });
    },
  });
  return {
    scheduler,
    written,
    setActive(id: string, contents?: string) {
      activeId = id;
      if (contents !== undefined) activeContents = contents;
    },
    setTabs(next: HistorySchedulerTab[]) {
      tabs = next;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('history scheduler', () => {
  it('按标签路径或 id 生成稳定的文档键，活动标签缺失时使用回退键', () => {
    const { scheduler, setTabs } = setup();
    expect(scheduler.activeKey()).toBe('file:C:/notes/a.md');
    setTabs([{ id: 'tab-2', path: null, contents: '' }]);
    expect(scheduler.activeKey()).toBe('tab:fallback');
  });

  it('schedule 会在延迟后只写一次自动快照，重复调用会重置计时', async () => {
    const { scheduler, written } = setup({ delayMs: 1000 });
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(600);
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(600);
    expect(written).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(written).toEqual([
      { docKey: 'file:C:/notes/a.md', contents: 'active body', kind: 'auto' },
    ]);
  });

  it('cancel 会取消尚未触发的快照', async () => {
    const { scheduler, written } = setup({ delayMs: 1000 });
    scheduler.schedule();
    scheduler.cancel();
    await vi.advanceTimersByTimeAsync(5000);
    expect(written).toEqual([]);
  });

  it('captureForExit 取消计时并把活动正文与其它标签的已存正文一并写入', async () => {
    const { scheduler, written } = setup({ delayMs: 1000 });
    scheduler.schedule();
    await scheduler.captureForExit();
    expect(written).toEqual([
      { docKey: 'file:C:/notes/a.md', contents: 'active body', kind: 'auto' },
      { docKey: 'tab:tab-2', contents: 'second body', kind: 'auto' },
    ]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(written).toHaveLength(2);
  });

  it('单个快照写入失败不会中断退出捕获', async () => {
    const scheduler = createHistoryScheduler({
      delayMs: 1000,
      getActiveTab: () => ({ id: 'tab-1', path: '/a.md' }),
      getFallbackTab: () => ({ id: 'fallback', path: null }),
      getActiveContents: () => 'active',
      getTabs: () => [
        { id: 'tab-1', path: '/a.md', contents: 'stale' },
        { id: 'tab-2', path: '/b.md', contents: 'second' },
      ],
      writeSnapshot: async (docKey) => {
        if (docKey === 'file:/a.md') throw new Error('disk full');
      },
    });
    await expect(scheduler.captureForExit()).resolves.toBeUndefined();
  });
});
