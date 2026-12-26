/**
 * 本地历史版本存储：独立 IndexedDB 数据库，与草稿 / 会话库互不影响。
 * 每个文档按 docKey（文件路径或标签页 id）保留最近若干条快照，供历史版本对话框预览与恢复。
 */

import { pad2 } from '../shared/format.js';
import { createIndexedDatabase } from '../shared/idb.js';
import { isPathSameOrInside, normalizeFsPath, renamePathPrefix } from '../shared/paths.js';

export type HistoryKind = 'auto' | 'save' | 'before-restore';

export interface HistorySnapshotMeta {
  id: string;
  docKey: string;
  createdAt: number;
  size: number;
  kind: HistoryKind;
}

export interface HistorySnapshot extends HistorySnapshotMeta {
  content: string;
}

export type AddHistoryResult = 'added' | 'duplicate' | 'empty' | 'too-large' | 'error';

export const HISTORY_MAX_PER_DOC: number = 30;
export const HISTORY_MAX_SNAPSHOT_BYTES: number = 512 * 1024;
export const HISTORY_MAX_TOTAL_ENTRIES: number = 600;
export const HISTORY_MAX_TOTAL_BYTES: number = 64 * 1024 * 1024;

export interface HistoryStorageUsage {
  entries: number;
  bytes: number;
  documents: number;
  unboundEntries: number;
}

const DB_NAME = 'mdleaf-history';
const DB_VERSION = 1;
const STORE = 'snapshots';
const INDEX = 'docKey';

const database = createIndexedDatabase({
  name: DB_NAME,
  version: DB_VERSION,
  upgrade: (db) => {
    if (!db.objectStoreNames.contains(STORE)) {
      const store = db.createObjectStore(STORE, { keyPath: 'id' });
      store.createIndex(INDEX, 'docKey', { unique: false });
    }
  },
  unavailableMessage: () => 'IndexedDB is unavailable',
  openErrorMessage: () => 'Could not open history database',
});

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('History request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('History transaction failed'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('History transaction aborted'));
  });
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** 升序：旧的在前面；相同时间按 id 稳定排序，最新一条始终是数组末尾。 */
function compareSnapshotsAsc(a: HistorySnapshotMeta, b: HistorySnapshotMeta): number {
  return a.createdAt - b.createdAt || compareIds(a.id, b.id);
}

function snapshotBytes(content: string): number {
  return new TextEncoder().encode(content).length;
}

function newSnapshotId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* 回退到时间戳 + 随机数 */
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** 有路径时按文件路径归一化，否则按标签页 id；同一文档跨重启保持稳定。 */
export function historyKeyForTab(tab: { path: string | null; id: string }): string {
  if (tab.path !== null) {
    const normalized = normalizeFsPath(tab.path);
    if (normalized !== '' && normalized !== '/') return `file:${normalized}`;
  }
  return `tab:${tab.id}`;
}

/** 本地时间 YYYY-MM-DD HH:mm:ss */
export function formatSnapshotTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export async function addHistorySnapshot(
  docKey: string,
  content: string,
  kind: HistoryKind,
  now: number = Date.now(),
): Promise<AddHistoryResult> {
  if (content.trim() === '') return 'empty';
  const byteLength = snapshotBytes(content);
  if (byteLength > HISTORY_MAX_SNAPSHOT_BYTES) return 'too-large';

  try {
    const db = await database();
    return await new Promise<AddHistoryResult>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      const index = store.index(INDEX);
      let outcome: AddHistoryResult = 'added';

      const request = index.getAll(docKey);
      request.onsuccess = () => {
        const existing = (request.result as HistorySnapshot[]).sort(compareSnapshotsAsc);
        const latest = existing[existing.length - 1];
        if (latest !== undefined && latest.content === content) {
          outcome = 'duplicate';
          return;
        }
        const record: HistorySnapshot = {
          id: newSnapshotId(),
          docKey,
          createdAt: now,
          size: Array.from(content).length,
          kind,
          content,
        };
        store.put(record);
        const overflow = existing.length + 1 - HISTORY_MAX_PER_DOC;
        for (let i = 0; i < overflow; i += 1) {
          const oldest = existing[i];
          if (oldest !== undefined) store.delete(oldest.id);
        }
        const allRequest = store.getAll();
        allRequest.onsuccess = () => {
          const all = (allRequest.result as HistorySnapshot[]).sort(compareSnapshotsAsc);
          let totalBytes = all.reduce((sum, item) => sum + snapshotBytes(item.content), 0);
          let totalEntries = all.length;
          for (const oldest of all) {
            if (
              totalEntries <= HISTORY_MAX_TOTAL_ENTRIES &&
              totalBytes <= HISTORY_MAX_TOTAL_BYTES
            ) {
              break;
            }
            // 新写入的记录必须保留；历史快照单条上限远小于全局预算。
            if (oldest.id === record.id) continue;
            store.delete(oldest.id);
            totalEntries -= 1;
            totalBytes -= snapshotBytes(oldest.content);
          }
        };
        allRequest.onerror = () =>
          reject(allRequest.error ?? new Error('Could not read history usage'));
      };
      request.onerror = () => reject(request.error ?? new Error('Could not read snapshots'));
      transaction.oncomplete = () => resolve(outcome);
      transaction.onerror = () =>
        reject(transaction.error ?? new Error('Could not write history snapshot'));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('History transaction aborted'));
    });
  } catch {
    return 'error';
  }
}

/** 按 createdAt 降序（相同时间按 id 降序稳定排序）返回元数据，不含正文。 */
export async function listHistorySnapshots(docKey: string): Promise<HistorySnapshotMeta[]> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readonly');
  const index = transaction.objectStore(STORE).index(INDEX);
  const records = (await requestValue(index.getAll(docKey))) as HistorySnapshot[];
  return records
    .map(
      (record): HistorySnapshotMeta => ({
        id: record.id,
        docKey: record.docKey,
        createdAt: record.createdAt,
        size: record.size,
        kind: record.kind,
      }),
    )
    .sort((a, b) => compareSnapshotsAsc(b, a));
}

export async function getHistorySnapshot(id: string): Promise<HistorySnapshot | null> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readonly');
  const value = (await requestValue(transaction.objectStore(STORE).get(id))) as
    | HistorySnapshot
    | undefined;
  return value ?? null;
}

export async function clearHistorySnapshots(docKey: string): Promise<void> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  const keys = await requestValue(store.index(INDEX).getAllKeys(docKey));
  for (const key of keys) store.delete(key);
  await transactionDone(transaction);
}

/** 删除文件或文件夹时清除对应路径下的全部本机历史快照。 */
export async function clearHistorySnapshotsForPath(deletedPath: string): Promise<number> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  const records = (await requestValue(store.getAll())) as HistorySnapshot[];
  let removed = 0;
  for (const record of records) {
    if (!record.docKey.startsWith('file:')) continue;
    if (!isPathSameOrInside(record.docKey.slice(5), deletedPath)) continue;
    store.delete(record.id);
    removed += 1;
  }
  await transactionDone(transaction);
  return removed;
}

export async function clearAllHistorySnapshots(): Promise<number> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  const count = await requestValue(store.count());
  store.clear();
  await transactionDone(transaction);
  return count;
}

export async function getHistoryStorageUsage(): Promise<HistoryStorageUsage> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readonly');
  const records = (await requestValue(
    transaction.objectStore(STORE).getAll(),
  )) as HistorySnapshot[];
  const documents = new Set<string>();
  let bytes = 0;
  let unboundEntries = 0;
  for (const record of records) {
    documents.add(record.docKey);
    bytes += snapshotBytes(record.content);
    if (record.docKey.startsWith('tab:')) unboundEntries += 1;
  }
  return { entries: records.length, bytes, documents: documents.size, unboundEntries };
}

/** 工作区重命名文件/文件夹后，把受影响的历史快照迁移到新路径的 docKey。 */
export async function renameHistoryKeys(fromPath: string, toPath: string): Promise<void> {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const request = store.getAll();
    request.onsuccess = () => {
      const records = request.result as HistorySnapshot[];
      for (const record of records) {
        if (!record.docKey.startsWith('file:')) continue;
        const path = record.docKey.slice(5);
        if (!isPathSameOrInside(path, fromPath)) continue;
        const nextPath = renamePathPrefix(path, fromPath, toPath);
        const nextKey = `file:${normalizeFsPath(nextPath)}`;
        if (nextKey === record.docKey) continue;
        record.docKey = nextKey;
        store.put(record);
      }
    };
    request.onerror = () => reject(request.error ?? new Error('Could not read snapshots'));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('Could not migrate history snapshots'));
    transaction.onabort = () => reject(transaction.error ?? new Error('History migration aborted'));
  });
}
