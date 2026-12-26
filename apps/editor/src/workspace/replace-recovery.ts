import type { WorkspaceReplaceRecovery } from '../app/bridge.js';
import { t } from '../shared/i18n.js';

export interface ReplaceRecoveryPromptDeps {
  list(): Promise<WorkspaceReplaceRecovery[]>;
  recover(taskId: string): Promise<number>;
  discard(taskId: string): Promise<boolean>;
  confirm(message: string, okText: string, title: string): Promise<boolean>;
  notify(message: string, kind?: 'success' | 'error'): void;
}

export async function promptWorkspaceReplaceRecoveries(
  deps: ReplaceRecoveryPromptDeps,
): Promise<void> {
  let recoveries: WorkspaceReplaceRecovery[];
  try {
    recoveries = await deps.list();
  } catch (error) {
    deps.notify(t('无法读取上次批量替换的恢复记录：{error}', { error: String(error) }), 'error');
    return;
  }

  for (const recovery of recoveries) {
    const title = t('发现未完成的批量替换');
    if (recovery.problem !== null) {
      const discard = await deps.confirm(
        t('上次批量替换的备份记录已损坏：{error}。可以放弃并清理这些备份。', {
          error: recovery.problem,
        }),
        t('放弃备份'),
        title,
      );
      if (!discard) continue;
      try {
        await deps.discard(recovery.taskId);
        deps.notify(t('已放弃上次批量替换的备份'), 'success');
      } catch (error) {
        deps.notify(t('放弃批量替换备份失败：{error}', { error: String(error) }), 'error');
      }
      continue;
    }

    const restore = await deps.confirm(
      t('检测到上次未完成的批量替换（{files} 个文件）。是否使用私有备份恢复这些文件？', {
        files: recovery.files,
      }),
      t('恢复'),
      title,
    );
    if (restore) {
      try {
        const restored = await deps.recover(recovery.taskId);
        deps.notify(t('已恢复 {count} 个上次批量替换修改的文件', { count: restored }), 'success');
      } catch (error) {
        deps.notify(t('恢复批量替换备份失败：{error}', { error: String(error) }), 'error');
      }
      continue;
    }

    const discard = await deps.confirm(
      t('放弃后会删除本次恢复备份，无法再自动还原这些文件。确定放弃吗？'),
      t('放弃备份'),
      title,
    );
    if (!discard) continue;
    try {
      await deps.discard(recovery.taskId);
      deps.notify(t('已放弃上次批量替换的备份'), 'success');
    } catch (error) {
      deps.notify(t('放弃批量替换备份失败：{error}', { error: String(error) }), 'error');
    }
  }
}
