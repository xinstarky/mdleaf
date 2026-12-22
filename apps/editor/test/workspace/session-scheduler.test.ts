import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionScheduler } from '../../src/workspace/session-scheduler.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('session scheduler', () => {
  it('防抖后保存快照与句柄', async () => {
    const save = vi.fn(async () => true);
    const scheduler = createSessionScheduler({
      delayMs: 500,
      snapshot: () => ({ activeId: 'tab-1' }),
      handles: () => ({ 'tab-1': { name: 'a.md' } as unknown as FileSystemFileHandle }),
      save,
      onFailure: vi.fn(),
    });
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(300);
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(300);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ activeId: 'tab-1' }, { 'tab-1': { name: 'a.md' } });
  });

  it('cancel 会取消待执行的保存', async () => {
    const save = vi.fn(async () => true);
    const scheduler = createSessionScheduler({
      delayMs: 500,
      snapshot: () => null,
      handles: () => ({}),
      save,
      onFailure: vi.fn(),
    });
    scheduler.schedule();
    scheduler.cancel();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
  });

  it('写入失败只提示一次，恢复成功后可忽略后续成功', async () => {
    const onFailure = vi.fn();
    const save = vi.fn(async () => false);
    const scheduler = createSessionScheduler({
      delayMs: 100,
      snapshot: () => null,
      handles: () => ({}),
      save,
      onFailure,
    });
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(150);
    expect(onFailure).toHaveBeenCalledTimes(1);

    save.mockResolvedValue(true);
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(150);
    expect(onFailure).toHaveBeenCalledTimes(1);

    save.mockResolvedValue(false);
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(150);
    expect(onFailure).toHaveBeenCalledTimes(1);
  });
});
