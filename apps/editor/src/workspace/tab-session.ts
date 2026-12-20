import type { EditorState } from '@codemirror/state';
import type { SessionTab, WorkspaceSession } from './draft.js';

export interface TabState extends SessionTab {
  handle: FileSystemFileHandle | null;
  /** 只在内存里保留撤销历史；会话恢复时为空 */
  editorState?: EditorState | undefined;
}

export interface ActiveTabMeta {
  readonly name: string;
  readonly path: string | null;
  readonly handle: FileSystemFileHandle | null;
  readonly dirty: boolean;
  readonly persisted: boolean;
}

export interface ActiveTabView extends ActiveTabMeta {
  readonly contents: string;
  readonly cursor: number;
  readonly scrollTop: number;
  readonly previewScrollTop: number;
}

export function findActiveTab(tabs: readonly TabState[], activeId: string): TabState | undefined {
  return tabs.find((tab) => tab.id === activeId);
}

/** 只更新文件的持久化元数据，不复制编辑器正文。 */
export function syncActiveTabMeta(tab: TabState, meta: ActiveTabMeta): void {
  tab.name = meta.name;
  tab.path = meta.path;
  tab.handle = meta.handle;
  tab.dirty = meta.dirty;
  tab.persisted = meta.persisted;
}

/** 会话快照始终以活动标签当前的编辑器内容和视口为准，其他标签读取上次快照。 */
export function buildWorkspaceSession(
  tabs: readonly TabState[],
  activeId: string,
  active: ActiveTabView,
  updatedAt: number = Date.now(),
): WorkspaceSession {
  return {
    activeId,
    updatedAt,
    tabs: tabs.map((tab) =>
      tab.id === activeId
        ? {
            id: tab.id,
            name: active.name,
            path: active.path,
            contents: active.contents,
            dirty: active.dirty,
            persisted: active.persisted,
            cursor: active.cursor,
            scrollTop: active.scrollTop,
            previewScrollTop: active.previewScrollTop,
          }
        : {
            id: tab.id,
            name: tab.name,
            path: tab.path,
            contents: tab.contents,
            dirty: tab.dirty,
            persisted: tab.persisted,
            cursor: tab.cursor,
            scrollTop: tab.scrollTop,
            previewScrollTop: tab.previewScrollTop,
          },
    ),
  };
}

export function collectSessionHandles(
  tabs: readonly TabState[],
): Record<string, FileSystemFileHandle> {
  const handles: Record<string, FileSystemFileHandle> = {};
  for (const tab of tabs) {
    if (tab.handle !== null) handles[tab.id] = tab.handle;
  }
  return handles;
}
