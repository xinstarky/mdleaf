// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceReplaceRecovery } from '../../src/app/bridge.js';
import { promptWorkspaceReplaceRecoveries } from '../../src/workspace/replace-recovery.js';

function task(overrides: Partial<WorkspaceReplaceRecovery> = {}): WorkspaceReplaceRecovery {
  return {
    taskId: 'task-1',
    createdAt: 10,
    files: 2,
    problem: null,
    ...overrides,
  };
}

describe('promptWorkspaceReplaceRecoveries', () => {
  it('确认后恢复文件并报告成功数量', async () => {
    const recover = vi.fn(async () => 2);
    const discard = vi.fn(async () => true);
    const notify = vi.fn();
    const confirm = vi.fn(async () => true);

    await promptWorkspaceReplaceRecoveries({
      list: async () => [task()],
      recover,
      discard,
      confirm,
      notify,
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(recover).toHaveBeenCalledWith('task-1');
    expect(discard).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('已恢复 2'), 'success');
  });

  it('拒绝恢复后会再次确认放弃，取消放弃则保留备份', async () => {
    const discard = vi.fn(async () => true);
    const confirm = vi
      .fn<(_message: string, _ok: string, _title: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await promptWorkspaceReplaceRecoveries({
      list: async () => [task()],
      recover: vi.fn(async () => 2),
      discard,
      confirm,
      notify: vi.fn(),
    });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(discard).toHaveBeenCalledWith('task-1');

    discard.mockClear();
    confirm.mockReset().mockResolvedValue(false);
    await promptWorkspaceReplaceRecoveries({
      list: async () => [task()],
      recover: vi.fn(async () => 2),
      discard,
      confirm,
      notify: vi.fn(),
    });
    expect(discard).not.toHaveBeenCalled();
  });

  it('损坏日志只提供放弃清理入口', async () => {
    const discard = vi.fn(async () => true);
    const confirm = vi.fn(async () => true);
    await promptWorkspaceReplaceRecoveries({
      list: async () => [task({ files: 0, problem: 'journal damaged' })],
      recover: vi.fn(async () => 0),
      discard,
      confirm,
      notify: vi.fn(),
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(discard).toHaveBeenCalledWith('task-1');
  });

  it('恢复失败时保留任务并显示错误', async () => {
    const discard = vi.fn(async () => true);
    const notify = vi.fn();
    await promptWorkspaceReplaceRecoveries({
      list: async () => [task()],
      recover: vi.fn(async () => {
        throw new Error('授权已撤销');
      }),
      discard,
      confirm: async () => true,
      notify,
    });
    expect(discard).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('授权已撤销'), 'error');
  });
});
