import { desktopSave, inDesktop, nameOf } from '../app/bridge.js';
import type { EditorHandle } from '../editor/editor.js';
import { downloadFile } from '../export/export.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import type { WorkspaceFileFlow } from './file-flow.js';

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export interface SaveFlowDeps {
  editor: Pick<EditorHandle, 'getValue'>;
  getFileName(): string;
  setFileName(name: string): void;
  getCurrentPath(): string | null;
  setCurrentPath(path: string | null): void;
  getCurrentHandle(): FileSystemFileHandle | null;
  setCurrentHandle(handle: FileSystemFileHandle | null): void;
  setDirty(dirty: boolean): void;
  setPersistedToFile(persisted: boolean): void;
  isSaving(): boolean;
  setSaving(saving: boolean): void;
  updateFileName(): void;
  updateSaveState(): void;
  onPersistedChange(): void;
  cancelAutosave(): void;
  captureHistorySave(): void;
  rememberRecent(path: string, name: string): void;
  saveFilePicker: WorkspaceFileFlow['saveFilePicker'];
  writeHandle: WorkspaceFileFlow['writeHandle'];
}

export interface SaveFlow {
  saveFile(silent?: boolean): Promise<boolean>;
  saveAs(): Promise<boolean>;
}

/** 保存/另存为流程：桌面端走原生对话框，浏览器端走 File System Access API 或下载。 */
export function createSaveFlow(deps: SaveFlowDeps): SaveFlow {
  const { editor } = deps;

  function markSaved(savedContents: string, silent: boolean): void {
    const dirty = editor.getValue() !== savedContents;
    deps.setDirty(dirty);
    if (!dirty) deps.cancelAutosave();
    deps.setPersistedToFile(true);
    deps.onPersistedChange();
    if (!silent) {
      deps.captureHistorySave();
      toast(t('已保存'), 'success');
    }
  }

  async function saveAsInternal(contents: string, silent: boolean): Promise<boolean> {
    if (inDesktop()) {
      const target = await desktopSave(null, contents, deps.getFileName());
      if (target === null) return false;
      deps.setCurrentPath(target);
      deps.setCurrentHandle(null);
      const name = nameOf(target);
      deps.setFileName(name);
      deps.updateFileName();
      markSaved(contents, silent);
      deps.rememberRecent(target, name);
      return true;
    }

    const picker = deps.saveFilePicker();
    if (picker !== null) {
      const handle = await picker({
        suggestedName: deps.getFileName(),
        types: [
          {
            description: 'Markdown',
            accept: { 'text/markdown': ['.md', '.markdown', '.mdx'], 'text/plain': ['.txt'] },
          },
        ],
      });
      await deps.writeHandle(handle, contents);
      deps.setCurrentHandle(handle);
      deps.setCurrentPath(null);
      deps.setFileName(handle.name);
      deps.updateFileName();
      markSaved(contents, silent);
      return true;
    }

    downloadFile(deps.getFileName(), contents, 'text/markdown');
    markSaved(contents, silent);
    if (!silent) toast(t('已下载 Markdown 文件'), 'success');
    return true;
  }

  async function saveFile(silent = false): Promise<boolean> {
    if (deps.isSaving()) return false;
    const contents = editor.getValue();

    if (!inDesktop() && deps.getCurrentHandle() === null && deps.saveFilePicker() === null) {
      downloadFile(deps.getFileName(), contents, 'text/markdown');
      markSaved(contents, silent);
      if (!silent) toast(t('已下载 Markdown 文件'), 'success');
      return true;
    }

    deps.setSaving(true);
    deps.updateSaveState();
    try {
      if (inDesktop()) {
        const target = await desktopSave(deps.getCurrentPath(), contents, deps.getFileName());
        if (target === null) return false;
        deps.setCurrentPath(target);
        deps.setCurrentHandle(null);
        const name = nameOf(target);
        deps.setFileName(name);
        deps.updateFileName();
        markSaved(contents, silent);
        deps.rememberRecent(target, name);
        return true;
      }
      const handle = deps.getCurrentHandle();
      if (handle !== null) {
        await deps.writeHandle(handle, contents);
        markSaved(contents, silent);
        return true;
      }
      return await saveAsInternal(contents, silent);
    } catch (error) {
      toast(t('保存失败：{error}', { error: errorMessage(error) }), 'error', 4200);
      return false;
    } finally {
      deps.setSaving(false);
      deps.updateSaveState();
    }
  }

  async function saveAs(): Promise<boolean> {
    if (deps.isSaving()) return false;
    deps.setSaving(true);
    deps.updateSaveState();
    const contents = editor.getValue();
    try {
      return await saveAsInternal(contents, false);
    } catch (error) {
      if (!isAbort(error))
        toast(t('保存失败：{error}', { error: errorMessage(error) }), 'error', 4200);
      return false;
    } finally {
      deps.setSaving(false);
      deps.updateSaveState();
    }
  }

  return { saveFile, saveAs };
}
