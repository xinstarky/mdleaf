import { clearAiChatSessionsForPath, renameAiChatSessionsForPath } from '../ai/ai-chat-history.js';
import { desktopRead, inDesktop } from '../app/bridge.js';
import { type RecentFile, removeRecent, renameRecent } from '../app/state.js';
import type { EditorHandle } from '../editor/editor.js';
import { recentList } from '../shared/dom.js';
import { t } from '../shared/i18n.js';
import { baseName, isPathSameOrInside, renamePathPrefix } from '../shared/paths.js';
import { toast } from '../ui/toast.js';
import type { ExternalFileWatch } from './external-file-watch.js';
import { clearHistorySnapshotsForPath, renameHistoryKeys } from './history.js';
import { renderRecentList } from './recent-view.js';
import type { TabState } from './tab-session.js';
import type { WorkspaceController } from './workspace.js';

export interface WorkspaceSyncDeps {
  getTabs(): TabState[];
  getActiveTabId(): string;
  getDirty(): boolean;
  setDirty(dirty: boolean): void;
  getCurrentPath(): string | null;
  setCurrentPath(path: string | null): void;
  setCurrentHandle(handle: FileSystemFileHandle | null): void;
  setPersistedToFile(persisted: boolean): void;
  getRecentFiles(): RecentFile[];
  setRecentFiles(files: RecentFile[]): void;
  getWorkspaceController(): WorkspaceController | null;
  getExternalWatch(): ExternalFileWatch | null;
  cancelAutosave(): void;
  cancelTimers(): void;
  updateFileName(): void;
  syncActiveTabMeta(): void;
  renderTabs(): void;
  scheduleSession(): void;
  updateSaveState(): void;
  createTab(
    name: string,
    contents: string,
    path: string | null,
    handle: FileSystemFileHandle | null,
    persisted: boolean,
  ): TabState;
  applyTab(tab: TabState, resetHistory: boolean): Promise<void>;
  enqueue(operation: () => Promise<void>): Promise<void>;
  editor: Pick<EditorHandle, 'setDoc'>;
  clearPreviousSource(): void;
  renderNow(): void;
  refreshKnowledge(): Promise<void>;
}

export interface WorkspaceSync {
  handleWorkspacePathRename(from: string, to: string): void;
  handleWorkspacePathDelete(deletedPath: string): Promise<void>;
  handleWorkspaceFilesReplaced(paths: readonly string[]): Promise<void>;
}

/** 同步文件夹工作区操作到已打开标签、最近文件、历史版本与知识索引。 */
export function createWorkspaceSync(deps: WorkspaceSyncDeps): WorkspaceSync {
  function handleWorkspacePathRename(from: string, to: string): void {
    const tabs = deps.getTabs();
    let currentPath = deps.getCurrentPath();
    for (const tab of tabs) {
      if (tab.path === null || !isPathSameOrInside(tab.path, from)) continue;
      const nextPath = renamePathPrefix(tab.path, from, to);
      tab.path = nextPath;
      tab.name = baseName(nextPath);
    }
    if (currentPath !== null && isPathSameOrInside(currentPath, from)) {
      currentPath = renamePathPrefix(currentPath, from, to);
      deps.setCurrentPath(currentPath);
      deps.updateFileName();
    } else {
      deps.syncActiveTabMeta();
      deps.renderTabs();
    }
    deps.scheduleSession();
    deps.getWorkspaceController()?.setActiveFile(currentPath);
    const externalWatch = deps.getExternalWatch();
    externalWatch?.forget(from);
    if (currentPath !== null) void externalWatch?.noteSaved(currentPath);
    void Promise.all([renameHistoryKeys(from, to), renameAiChatSessionsForPath(from, to)]).catch(
      () => {
        toast(t('文件已重命名，但部分本机历史和 AI 对话未能迁移'), 'warning', 4200);
      },
    );
    const recent = renameRecent(from, to);
    deps.setRecentFiles(recent);
    renderRecentList(recentList, recent, inDesktop());
  }

  async function handleWorkspacePathDeleteNow(deletedPath: string): Promise<void> {
    const [historyCleanup, aiCleanup] = await Promise.allSettled([
      clearHistorySnapshotsForPath(deletedPath),
      clearAiChatSessionsForPath(deletedPath),
    ]);
    if (historyCleanup.status === 'rejected' || aiCleanup.status === 'rejected') {
      toast(t('文件已删除，但部分本机历史或 AI 对话未能清理'), 'warning', 4200);
    }
    const tabs = deps.getTabs();
    const activeTabId = deps.getActiveTabId();
    const externalWatch = deps.getExternalWatch();
    const affected = tabs.filter(
      (tab) => tab.path !== null && isPathSameOrInside(tab.path, deletedPath),
    );
    externalWatch?.forget(deletedPath);
    for (const tab of affected) {
      if (tab.path !== null) externalWatch?.forget(tab.path);
    }
    const recent = removeRecent(deletedPath);
    deps.setRecentFiles(recent);
    renderRecentList(recentList, recent, inDesktop());
    if (affected.length === 0) {
      deps.renderTabs();
      deps.scheduleSession();
      return;
    }
    const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId);
    let retainedDirty = false;
    for (const tab of affected) {
      const isActive = tab.id === activeTabId;
      const tabDirty = isActive ? deps.getDirty() : tab.dirty;
      if (tabDirty) {
        retainedDirty = true;
        tab.path = null;
        tab.handle = null;
        tab.persisted = false;
        if (isActive) {
          deps.cancelAutosave();
          deps.setCurrentPath(null);
          deps.setCurrentHandle(null);
          deps.setPersistedToFile(false);
          deps.updateFileName();
          deps.updateSaveState();
        }
        continue;
      }
      const index = tabs.indexOf(tab);
      if (index >= 0) tabs.splice(index, 1);
    }
    if (retainedDirty) {
      toast(t('文件已被删除，未保存的修改保留在标签页中'), 'warning', 4200);
    }
    const activeStillExists = tabs.some((tab) => tab.id === activeTabId);
    if (activeStillExists) {
      deps.renderTabs();
      deps.scheduleSession();
    } else {
      const next = tabs[Math.min(activeIndex, tabs.length - 1)];
      if (next === undefined) {
        const fresh = deps.createTab('未命名.md', '', null, null, false);
        tabs.push(fresh);
        await deps.applyTab(fresh, true);
      } else {
        await deps.applyTab(next, false);
      }
    }
    const currentPath = deps.getCurrentPath();
    const root = deps.getWorkspaceController()?.root() ?? null;
    if (currentPath !== null && root !== null && isPathSameOrInside(currentPath, root)) {
      deps.getWorkspaceController()?.setActiveFile(currentPath);
    } else {
      deps.getWorkspaceController()?.setActiveFile(null);
    }
  }

  function handleWorkspacePathDelete(deletedPath: string): Promise<void> {
    return deps.enqueue(() => handleWorkspacePathDeleteNow(deletedPath));
  }

  /** 批量替换后刷新已打开的标签：清洁标签重新读取，脏标签保留并提示。 */
  async function handleWorkspaceFilesReplaced(paths: readonly string[]): Promise<void> {
    const tabs = deps.getTabs();
    let hadDirty = false;
    for (const path of paths) {
      for (const tab of tabs) {
        if (
          tab.path === null ||
          !isPathSameOrInside(path, tab.path) ||
          !isPathSameOrInside(tab.path, path)
        ) {
          continue;
        }
        const activeNow = tab.id === deps.getActiveTabId();
        if (activeNow ? deps.getDirty() : tab.dirty) {
          hadDirty = true;
          continue;
        }
        let file: Awaited<ReturnType<typeof desktopRead>>;
        try {
          file = await desktopRead(path);
        } catch {
          continue;
        }
        const stillActive = tab.id === deps.getActiveTabId();
        if (stillActive && deps.getDirty()) {
          hadDirty = true;
          continue;
        }
        if (stillActive) {
          deps.cancelTimers();
          deps.editor.setDoc(file.contents);
          deps.setDirty(false);
          deps.setPersistedToFile(true);
          deps.clearPreviousSource();
          tab.contents = file.contents;
          tab.dirty = false;
          tab.editorState = undefined;
          deps.updateFileName();
          deps.renderNow();
          deps.updateSaveState();
        } else {
          tab.contents = file.contents;
          tab.editorState = undefined;
          tab.dirty = false;
        }
        void deps.getExternalWatch()?.noteSaved(path);
      }
    }
    if (hadDirty) {
      toast(t('部分已打开的文件有未保存修改，未自动刷新，请手动检查'), 'warning', 4200);
    }
    deps.renderTabs();
    deps.scheduleSession();
    if (inDesktop() && deps.getWorkspaceController()?.root() != null) void deps.refreshKnowledge();
  }

  return { handleWorkspacePathRename, handleWorkspacePathDelete, handleWorkspaceFilesReplaced };
}
