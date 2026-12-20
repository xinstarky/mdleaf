import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AutosaveControllerOptions,
  createAutosaveController,
} from '../../src/workspace/autosave-controller.js';

function setup(overrides: Partial<AutosaveControllerOptions> = {}) {
  const save = vi.fn(async () => true);
  const state = {
    locked: false,
    enabled: true,
    dirty: true,
    saving: false,
    canSave: true,
  };
  const controller = createAutosaveController({
    delayMs: 1_400,
    retryMs: 200,
    isLocked: () => state.locked,
    isEnabled: () => state.enabled,
    isDirty: () => state.dirty,
    isSaving: () => state.saving,
    canSave: () => state.canSave,
    save,
    ...overrides,
  });
  return { controller, save, state };
}

describe('自动保存控制器', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('只对已启用、已修改且目标可保存的文档调度', async () => {
    const { controller, save, state } = setup();
    state.enabled = false;
    controller.schedule();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(save).not.toHaveBeenCalled();

    state.enabled = true;
    controller.schedule();
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledWith(true);
  });

  it('重复调度会取消旧计时器，只保存一次', async () => {
    const { controller, save } = setup();
    controller.schedule();
    await vi.advanceTimersByTimeAsync(1_000);
    controller.schedule();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('保存进行中触发时使用短延迟重试', async () => {
    const { controller, save, state } = setup();
    state.saving = true;
    controller.schedule(500);
    await vi.advanceTimersByTimeAsync(700);
    expect(save).not.toHaveBeenCalled();
    state.saving = false;
    await vi.advanceTimersByTimeAsync(200);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('flush 会吸收保存期间再次调度的修改，并在失败后停止', async () => {
    const { controller, save } = setup();
    save.mockImplementationOnce(async () => {
      controller.schedule(100);
      return true;
    });
    controller.schedule();
    await controller.flush();
    expect(save).toHaveBeenCalledTimes(2);
    expect(controller.hasPending()).toBe(false);

    save.mockResolvedValueOnce(false);
    controller.schedule();
    await controller.flush();
    expect(save).toHaveBeenCalledTimes(3);
  });
});
