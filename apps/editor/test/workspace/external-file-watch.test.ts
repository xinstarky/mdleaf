// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileStamp } from '../../src/app/bridge.js';
import { createExternalFileWatch } from '../../src/workspace/external-file-watch.js';

function stamp(modifiedMs: number, size = 10): FileStamp {
  return { modifiedMs, size };
}

function setup(
  initial: {
    path?: string;
    dirty?: boolean;
    stamp?: FileStamp | null;
    contents?: string;
    paused?: boolean;
  } = {},
) {
  const state = {
    active: {
      path: initial.path ?? '/docs/a.md',
      dirty: initial.dirty ?? false,
    } as { path: string; dirty: boolean } | null,
    stamp: initial.stamp === undefined ? stamp(100) : initial.stamp,
    contents: initial.contents ?? 'new contents',
    paused: initial.paused ?? false,
  };
  const readStamp = vi.fn(async (_path: string): Promise<FileStamp | null> => state.stamp);
  const readContents = vi.fn(async (_path: string): Promise<string> => state.contents);
  const onReload = vi.fn((_path: string, _contents: string): void => {});
  const notify = vi.fn((_message: string, _kind?: 'info' | 'warning'): void => {});
  const watch = createExternalFileWatch({
    getActiveFile: () => state.active,
    readStamp,
    readContents,
    onReload,
    notify,
    isPaused: () => state.paused,
  });
  return { watch, state, readStamp, readContents, onReload, notify };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('external-file-watch', () => {
  it('首次见到文件只记录基线，不重载也不提示', async () => {
    const ctx = setup();
    await ctx.watch.check();
    expect(ctx.onReload).not.toHaveBeenCalled();
    expect(ctx.notify).not.toHaveBeenCalled();

    // 仍为相同 stamp 时也不动作
    await ctx.watch.check();
    expect(ctx.onReload).not.toHaveBeenCalled();
    expect(ctx.notify).not.toHaveBeenCalled();
  });

  it('stamp 变化且非脏时读取内容、重载并更新基线', async () => {
    const ctx = setup();
    await ctx.watch.check();
    ctx.state.stamp = stamp(200, 20);
    ctx.state.contents = 'external edit';
    await ctx.watch.check();

    expect(ctx.readContents).toHaveBeenCalledWith('/docs/a.md');
    expect(ctx.onReload).toHaveBeenCalledWith('/docs/a.md', 'external edit');
    expect(ctx.notify).toHaveBeenCalledWith('检测到文件外部修改，已自动重新载入', 'info');

    // 基线已更新：同 stamp 不再触发
    await ctx.watch.check();
    expect(ctx.onReload).toHaveBeenCalledTimes(1);
  });

  it('读取内容失败时忽略并保留旧基线', async () => {
    const ctx = setup();
    await ctx.watch.check();
    ctx.state.stamp = stamp(200, 20);
    ctx.readContents.mockRejectedValueOnce(new Error('boom'));
    await ctx.watch.check();
    expect(ctx.onReload).not.toHaveBeenCalled();
    expect(ctx.notify).not.toHaveBeenCalled();

    // 旧基线仍在，下一次同 stamp 仍会重试
    await ctx.watch.check();
    expect(ctx.onReload).toHaveBeenCalledTimes(1);
  });

  it('脏时不重载，同一变动只提示一次', async () => {
    const ctx = setup();
    await ctx.watch.check();
    if (ctx.state.active !== null) ctx.state.active.dirty = true;
    ctx.state.stamp = stamp(300, 15);
    await ctx.watch.check();
    expect(ctx.readContents).not.toHaveBeenCalled();
    expect(ctx.onReload).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenCalledTimes(1);
    expect(ctx.notify).toHaveBeenCalledWith('文件已在外部被修改，当前有未保存的修改', 'warning');

    await ctx.watch.check();
    expect(ctx.notify).toHaveBeenCalledTimes(1);

    // 外部又有新变动时再次提示
    ctx.state.stamp = stamp(400, 18);
    await ctx.watch.check();
    expect(ctx.notify).toHaveBeenCalledTimes(2);
  });

  it('noteSaved 更新基线并允许后续变化再次触发', async () => {
    const ctx = setup();
    await ctx.watch.check();
    if (ctx.state.active !== null) ctx.state.active.dirty = true;
    ctx.state.stamp = stamp(300, 15);
    await ctx.watch.check();
    expect(ctx.notify).toHaveBeenCalledTimes(1);

    // 应用内保存后 stamp 与基线一致，提示状态清除
    if (ctx.state.active !== null) ctx.state.active.dirty = false;
    await ctx.watch.noteSaved('/docs/a.md');
    await ctx.watch.check();
    expect(ctx.onReload).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenCalledTimes(1);

    ctx.state.stamp = stamp(500, 25);
    ctx.state.contents = 'after save';
    await ctx.watch.check();
    expect(ctx.onReload).toHaveBeenCalledWith('/docs/a.md', 'after save');
    expect(ctx.notify).toHaveBeenCalledTimes(2);
    expect(ctx.notify).toHaveBeenLastCalledWith('检测到文件外部修改，已自动重新载入', 'info');
  });

  it('文件缺失时仅提示一次，恢复存在后清除缺失状态', async () => {
    const ctx = setup();
    await ctx.watch.check();
    ctx.state.stamp = null;
    await ctx.watch.check();
    expect(ctx.notify).toHaveBeenCalledTimes(1);
    expect(ctx.notify).toHaveBeenCalledWith('当前文件已在外部被删除或移动', 'warning');
    expect(ctx.onReload).not.toHaveBeenCalled();

    await ctx.watch.check();
    expect(ctx.notify).toHaveBeenCalledTimes(1);

    // 文件恢复并变化：清缺失标记，非脏自动重载
    ctx.state.stamp = stamp(600, 30);
    ctx.state.contents = 'restored';
    await ctx.watch.check();
    expect(ctx.onReload).toHaveBeenCalledWith('/docs/a.md', 'restored');
    expect(ctx.notify).toHaveBeenLastCalledWith('检测到文件外部修改，已自动重新载入', 'info');

    // 再次缺失会重新提示一次
    ctx.state.stamp = null;
    await ctx.watch.check();
    expect(ctx.notify).toHaveBeenLastCalledWith('当前文件已在外部被删除或移动', 'warning');
  });

  it('没有活动文件或暂停时跳过检查', async () => {
    const ctx = setup();
    ctx.state.active = null;
    await ctx.watch.check();
    expect(ctx.readStamp).not.toHaveBeenCalled();

    ctx.state.active = { path: '/docs/a.md', dirty: false };
    ctx.state.paused = true;
    await ctx.watch.check();
    expect(ctx.readStamp).not.toHaveBeenCalled();
  });

  it('forget 清理基线，下次视为首次见到', async () => {
    const ctx = setup();
    await ctx.watch.check();
    ctx.watch.forget('/docs/a.md');
    ctx.state.stamp = stamp(700, 40);
    await ctx.watch.check();
    expect(ctx.onReload).not.toHaveBeenCalled();
    expect(ctx.notify).not.toHaveBeenCalled();

    // 新基线已记录，再次变化才触发
    ctx.state.stamp = stamp(800, 50);
    await ctx.watch.check();
    expect(ctx.onReload).toHaveBeenCalledTimes(1);
  });

  it('check 串行防重入', async () => {
    const ctx = setup();
    let release: (value: FileStamp | null) => void = () => {};
    ctx.readStamp.mockImplementationOnce(
      () =>
        new Promise<FileStamp | null>((resolve) => {
          release = resolve;
        }),
    );
    const first = ctx.watch.check();
    await ctx.watch.check();
    expect(ctx.readStamp).toHaveBeenCalledTimes(1);
    release(stamp(100));
    await first;
  });

  it('start 定时检查，stop 后不再触发且幂等', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    ctx.watch.start();
    ctx.watch.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(ctx.readStamp).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(ctx.readStamp).toHaveBeenCalledTimes(2);

    ctx.watch.stop();
    ctx.watch.stop();
    await vi.advanceTimersByTimeAsync(9000);
    expect(ctx.readStamp).toHaveBeenCalledTimes(2);
  });

  it('focus 事件触发检查', async () => {
    const ctx = setup();
    ctx.watch.start();
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.readStamp).toHaveBeenCalledTimes(1);
    ctx.watch.stop();
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    expect(ctx.readStamp).toHaveBeenCalledTimes(1);
  });

  it('自定义 intervalMs 生效', async () => {
    vi.useFakeTimers();
    const state = {
      getActiveFile: () => ({ path: '/docs/a.md', dirty: false }),
      readStamp: vi.fn(async () => stamp(100)),
      readContents: vi.fn(async () => ''),
      onReload: vi.fn(),
    };
    const watch = createExternalFileWatch({ ...state, intervalMs: 1000 });
    watch.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.readStamp).toHaveBeenCalledTimes(1);
    watch.stop();
  });
});
