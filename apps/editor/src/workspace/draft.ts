import { t } from '../shared/i18n.js';
import { createIndexedDatabase } from '../shared/idb.js';

/**
 * 会话存储：IndexedDB 为主，localStorage 兜底。
 * 保存全部标签页的内容与元数据；旧版的单文档草稿会在首次读取时迁移成一个标签页。
 * localStorage 的 ~5MB 配额对长文档不够，而且写入是同步的；IndexedDB 不会在
 * 大文档输入时卡主线程。
 */

interface Draft {
  text: string;
  path: string | null;
  name: string;
  dirty: boolean;
  updatedAt: number;
}

export interface SessionTab {
  id: string;
  name: string;
  path: string | null;
  contents: string;
  dirty: boolean;
  persisted: boolean;
  cursor?: number | undefined;
  scrollTop?: number | undefined;
  /** 仅预览模式下记录的预览区滚动位置；编辑器隐藏时无法换算为像素 */
  previewScrollTop?: number | undefined;
}

export interface WorkspaceSession {
  tabs: SessionTab[];
  activeId: string;
  updatedAt: number;
}

export interface WorkspaceStorageUsage {
  drafts: number;
  draftBytes: number;
  sessionTabs: number;
  sessionBytes: number;
}

const DB_NAME = 'mdleaf';
const DB_VERSION = 1;
const STORE = 'drafts';
const KEY = 'current';
const SESSION_KEY = 'session';
const HANDLES_KEY = 'handles';
const SESSION_FALLBACK_KEY = 'mdleaf.session.v1';
const LEGACY_KEY = 'mdleaf.draft';
const FALLBACK_KEY = 'mdleaf.draft.v2';
/** localStorage 兜底只在正文较小时启用，避免反而不必要地占用配额 */
const FALLBACK_LIMIT = 1_000_000;

const database = createIndexedDatabase({
  name: DB_NAME,
  version: DB_VERSION,
  upgrade: (db) => {
    if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
  },
  unavailableMessage: () => t('IndexedDB 不可用'),
  openErrorMessage: () => t('无法打开草稿数据库'),
});

function readStoreValue(db: IDBDatabase, key: string): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readonly');
    const request = transaction.objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(t('读取会话失败')));
  });
}

function isDraft(value: unknown): value is Draft {
  if (value === null || typeof value !== 'object') return false;
  const draft = value as Partial<Draft>;
  return (
    typeof draft.text === 'string' &&
    (draft.path === null || typeof draft.path === 'string') &&
    typeof draft.name === 'string' &&
    typeof draft.dirty === 'boolean' &&
    typeof draft.updatedAt === 'number'
  );
}

function normalize(value: unknown): Draft | null {
  if (isDraft(value)) return value;
  return null;
}

function readFallback(): Draft | null {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (raw !== null) return normalize(JSON.parse(raw));
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy !== null && legacy !== '') {
      return {
        text: legacy,
        path: null,
        name: '未命名.md',
        dirty: true,
        updatedAt: Date.now(),
      };
    }
  } catch {
    /* 存储不可用或 JSON 损坏时按没有草稿处理 */
  }
  return null;
}

export async function loadDraft(): Promise<Draft | null> {
  try {
    const db = await database();
    const stored = await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readonly');
      const request = transaction.objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error(t('读取草稿失败')));
    });
    const draft = normalize(stored);
    if (draft !== null) return draft;
  } catch {
    /* 退回 localStorage */
  }
  return readFallback();
}

/** 测试与显式清理用 */
export async function clearDraft(): Promise<void> {
  try {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).delete(KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error(t('删除草稿失败')));
    });
  } catch {
    /* 忽略 */
  }
  try {
    localStorage.removeItem(FALLBACK_KEY);
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* 忽略 */
  }
}

function isSessionTab(value: unknown): value is SessionTab {
  if (value === null || typeof value !== 'object') return false;
  const tab = value as Partial<SessionTab>;
  return (
    typeof tab.id === 'string' &&
    tab.id !== '' &&
    typeof tab.name === 'string' &&
    (tab.path === null || typeof tab.path === 'string') &&
    typeof tab.contents === 'string' &&
    typeof tab.dirty === 'boolean' &&
    typeof tab.persisted === 'boolean' &&
    (tab.cursor === undefined || typeof tab.cursor === 'number') &&
    (tab.scrollTop === undefined || typeof tab.scrollTop === 'number') &&
    (tab.previewScrollTop === undefined || typeof tab.previewScrollTop === 'number')
  );
}

function normalizeSession(value: unknown): WorkspaceSession | null {
  if (value === null || typeof value !== 'object') return null;
  const session = value as Partial<WorkspaceSession>;
  if (!Array.isArray(session.tabs) || !session.tabs.every(isSessionTab)) return null;
  if (session.tabs.length === 0) return null;
  const activeId =
    typeof session.activeId === 'string' && session.tabs.some((tab) => tab.id === session.activeId)
      ? session.activeId
      : session.tabs[0]!.id;
  return {
    tabs: session.tabs,
    activeId,
    updatedAt: typeof session.updatedAt === 'number' ? session.updatedAt : Date.now(),
  };
}

function readSessionFallback(): WorkspaceSession | null {
  try {
    const raw = localStorage.getItem(SESSION_FALLBACK_KEY);
    if (raw !== null) return normalizeSession(JSON.parse(raw));
  } catch {
    /* 忽略损坏的兜底数据 */
  }
  return null;
}

/** 读取上次会话；没有会话时把旧版单文档草稿迁移成一个标签页 */
export async function loadSession(): Promise<WorkspaceSession | null> {
  try {
    const db = await database();
    const stored = await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readonly');
      const request = transaction.objectStore(STORE).get(SESSION_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error(t('读取会话失败')));
    });
    const session = normalizeSession(stored);
    if (session !== null) return session;
  } catch {
    /* 退回 localStorage */
  }
  const fallback = readSessionFallback();
  if (fallback !== null) return fallback;

  const draft = await loadDraft();
  if (draft === null) return null;
  const tab: SessionTab = {
    id: 'legacy-draft',
    name: draft.name === '' ? '未命名.md' : draft.name,
    path: draft.path,
    contents: draft.text,
    dirty: draft.dirty,
    persisted: draft.path !== null,
  };
  return { tabs: [tab], activeId: tab.id, updatedAt: draft.updatedAt };
}

function isFileHandle(value: unknown): value is FileSystemFileHandle {
  if (value === null || typeof value !== 'object') return false;
  const handle = value as Partial<FileSystemFileHandle>;
  return (
    handle.kind === 'file' &&
    typeof handle.getFile === 'function' &&
    typeof handle.createWritable === 'function'
  );
}

/** 只保留可识别的文件句柄，避免旧数据或损坏条目影响恢复 */
function normalizeHandles(value: unknown): Record<string, FileSystemFileHandle> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const handles: Record<string, FileSystemFileHandle> = {};
  for (const [id, handle] of Object.entries(value)) {
    if (isFileHandle(handle)) handles[id] = handle;
  }
  return handles;
}

export async function loadSessionHandles(): Promise<Record<string, FileSystemFileHandle>> {
  try {
    const db = await database();
    const stored = await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readonly');
      const request = transaction.objectStore(STORE).get(HANDLES_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error(t('读取会话失败')));
    });
    return normalizeHandles(stored);
  } catch {
    return {};
  }
}

export async function saveSession(
  session: WorkspaceSession,
  handles: Record<string, FileSystemFileHandle> = {},
): Promise<boolean> {
  try {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(session, SESSION_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error(t('写入会话失败')));
      transaction.onabort = () => reject(transaction.error ?? new Error(t('写入会话被中止')));
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE, 'readwrite');
        const store = transaction.objectStore(STORE);
        if (Object.keys(handles).length > 0) store.put(handles, HANDLES_KEY);
        else store.delete(HANDLES_KEY);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error(t('写入会话失败')));
        transaction.onabort = () => reject(transaction.error ?? new Error(t('写入会话被中止')));
      });
    } catch {
      /* 句柄可能不可结构化克隆；会话本身已经保存，只丢失浏览器端的自动保存定位 */
    }
    return true;
  } catch {
    /* IndexedDB 不可用时尝试 localStorage，至少保住短文档 */
  }
  try {
    const total = session.tabs.reduce((sum, tab) => sum + tab.contents.length, 0);
    if (total <= FALLBACK_LIMIT) {
      localStorage.setItem(SESSION_FALLBACK_KEY, JSON.stringify(session));
      return true;
    }
  } catch {
    /* 隐私模式或配额耗尽 */
  }
  return false;
}

/** 测试与显式清理用 */
export async function clearSession(): Promise<void> {
  try {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      store.delete(SESSION_KEY);
      store.delete(HANDLES_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error(t('删除会话失败')));
    });
  } catch {
    /* 忽略 */
  }
  try {
    localStorage.removeItem(SESSION_FALLBACK_KEY);
  } catch {
    /* 忽略 */
  }
}

/** 统计草稿和当前会话的 JSON 字节数；不包含设置、凭据或其他本地记录。 */
export async function getWorkspaceStorageUsage(): Promise<WorkspaceStorageUsage> {
  let drafts = 0;
  let draftBytes = 0;
  let sessionTabs = 0;
  let sessionBytes = 0;
  try {
    const db = await database();
    const draft = normalize(await readStoreValue(db, KEY));
    if (draft !== null) {
      drafts = 1;
      draftBytes = new TextEncoder().encode(JSON.stringify(draft)).length;
    }
    const session = normalizeSession(await readStoreValue(db, SESSION_KEY));
    if (session !== null) {
      sessionTabs = session.tabs.length;
      sessionBytes = new TextEncoder().encode(JSON.stringify(session)).length;
    }
    return { drafts, draftBytes, sessionTabs, sessionBytes };
  } catch {
    /* IndexedDB 不可用时读取 localStorage 兜底 */
  }
  const draft = readFallback();
  if (draft !== null) {
    drafts = 1;
    draftBytes = new TextEncoder().encode(JSON.stringify(draft)).length;
  }
  const session = readSessionFallback();
  if (session !== null) {
    sessionTabs = session.tabs.length;
    sessionBytes = new TextEncoder().encode(JSON.stringify(session)).length;
  }
  return { drafts, draftBytes, sessionTabs, sessionBytes };
}
