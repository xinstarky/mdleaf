import { describe, expect, it } from 'vitest';
import { createSerialQueue } from '../../src/shared/async-queue.js';

describe('串行异步队列', () => {
  it('即使任务在微任务中等待，也严格按提交顺序执行', async () => {
    const run = createSerialQueue();
    const events: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = run(async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
      return 1;
    });
    const second = run(async () => {
      events.push('second:start');
      events.push('second:end');
      return 2;
    });

    await Promise.resolve();
    expect(events).toEqual(['first:start']);
    releaseFirst?.();

    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  it('失败任务把错误交还给调用方，但不会污染后续任务', async () => {
    const run = createSerialQueue();
    const failed = run(async () => {
      throw new Error('boom');
    });
    const recovered = run(async () => 'ok');

    await expect(failed).rejects.toThrow('boom');
    await expect(recovered).resolves.toBe('ok');
  });
});
