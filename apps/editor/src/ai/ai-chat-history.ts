/**
 * AI 对话历史的本地持久化。
 *
 * 历史按文档 key 隔离，存放在独立 IndexedDB 数据库；不上传、不参与设置同步。
 * 每个文档最多保留 30 个会话，每个会话最多保存最近 80 条消息。
 */

import { createIndexedDatabase } from '../shared/idb.js';
import {
  baseName,
  isPathSameOrInside,
  normalizeFsPath,
  renamePathPrefix,
} from '../shared/paths.js';

export interface AiChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface AiChatSession {
  id: string;
  docKey: string;
  documentName: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: AiChatHistoryMessage[];
}

export interface AiChatSessionSummary {
  id: string;
  docKey: string;
  documentName: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  preview: string;
  searchText: string;
}

export interface SaveAiChatSessionInput {
  id: string;
  docKey: string;
  documentName: string;
  createdAt: number;
  updatedAt: number;
  messages: readonly AiChatHistoryMessage[];
}

export const AI_CHAT_HISTORY_MAX_SESSIONS: number = 30;
export const AI_CHAT_HISTORY_MAX_MESSAGES: number = 80;
export const AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS: number = 300;
export const AI_CHAT_HISTORY_MAX_TOTAL_BYTES: number = 32 * 1024 * 1024;
const AI_CHAT_HISTORY_MAX_BYTES: number = 1_000_000;

export interface AiChatStorageUsage {
  sessions: number;
  bytes: number;
  documents: number;
  unboundSessions: number;
}

const DB_NAME = 'mdleaf-ai-chat';
const DB_VERSION = 1;
const STORE = 'sessions';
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
  openErrorMessage: () => 'Could not open AI chat history database',
});

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('AI chat history request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('AI chat history transaction failed'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('AI chat history transaction aborted'));
  });
}

export function newAiChatSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* 回退到时间戳 + 随机数 */
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function compactText(text: string, limit: number): string {
  const compact = text.replace(/\s+/gu, ' ').trim();
  const chars = Array.from(compact);
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : compact;
}

function plainPreview(text: string): string {
  return compactText(
    text
      .replace(/```[\s\S]*?```/gu, ' ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
      .replace(/^#{1,6}\s+/gmu, '')
      .replace(/^[-*+]\s+/gmu, '')
      .replace(/^\d+[.)]\s+/gmu, '')
      .replace(/[`*_~>]/gu, ' '),
    88,
  );
}

function trimMessages(messages: readonly AiChatHistoryMessage[]): AiChatHistoryMessage[] | null {
  const cleaned = messages
    .filter((message) => message.content.trim() !== '')
    .slice(-AI_CHAT_HISTORY_MAX_MESSAGES)
    .map((message) => ({
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    }));
  if (cleaned.length === 0) return null;
  while (cleaned.length > 2) {
    const bytes = new TextEncoder().encode(JSON.stringify(cleaned)).length;
    if (bytes <= AI_CHAT_HISTORY_MAX_BYTES) break;
    cleaned.splice(0, 2);
  }
  if (new TextEncoder().encode(JSON.stringify(cleaned)).length > AI_CHAT_HISTORY_MAX_BYTES) {
    return null;
  }
  return cleaned;
}

function sessionTitle(messages: readonly AiChatHistoryMessage[]): string {
  const firstQuestion = messages.find((message) => message.role === 'user');
  const title = compactText(firstQuestion?.content ?? '', 42);
  return title === '' ? '未命名对话' : title;
}

function sessionPreview(messages: readonly AiChatHistoryMessage[]): string {
  const last = messages[messages.length - 1];
  return plainPreview(last?.content ?? '');
}

function sessionBytes(session: AiChatSession): number {
  return new TextEncoder().encode(JSON.stringify(session)).length;
}

function toSummary(session: AiChatSession): AiChatSessionSummary {
  return {
    id: session.id,
    docKey: session.docKey,
    documentName: session.documentName,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: session.messages.length,
    preview: sessionPreview(session.messages),
    searchText: session.messages
      .map((message) => message.content)
      .join('\n')
      .slice(0, 12_000)
      .toLocaleLowerCase(),
  };
}

export async function saveAiChatSession(
  input: SaveAiChatSessionInput,
): Promise<AiChatSession | null> {
  const messages = trimMessages(input.messages);
  if (messages === null) return null;
  const record: AiChatSession = {
    id: input.id,
    docKey: input.docKey,
    documentName: input.documentName,
    title: sessionTitle(messages),
    createdAt: input.createdAt,
    updatedAt: Math.max(input.updatedAt, messages[messages.length - 1]?.createdAt ?? 0),
    messages,
  };

  try {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      const index = store.index(INDEX);
      const request = index.getAll(record.docKey);
      request.onsuccess = () => {
        const existing = (request.result as AiChatSession[])
          .filter((session) => session.id !== record.id)
          .sort((left, right) => left.updatedAt - right.updatedAt);
        store.put(record);
        const overflow = existing.length + 1 - AI_CHAT_HISTORY_MAX_SESSIONS;
        for (let indexOffset = 0; indexOffset < overflow; indexOffset += 1) {
          const oldest = existing[indexOffset];
          if (oldest !== undefined) store.delete(oldest.id);
        }
        const allRequest = store.getAll();
        allRequest.onsuccess = () => {
          const all = (allRequest.result as AiChatSession[]).sort(
            (left, right) => left.updatedAt - right.updatedAt || left.id.localeCompare(right.id),
          );
          let totalBytes = all.reduce((sum, session) => sum + sessionBytes(session), 0);
          let totalSessions = all.length;
          for (const oldest of all) {
            if (
              totalSessions <= AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS &&
              totalBytes <= AI_CHAT_HISTORY_MAX_TOTAL_BYTES
            ) {
              break;
            }
            // 当前会话刚写入，保留它；单会话大小远小于全局预算。
            if (oldest.id === record.id) continue;
            store.delete(oldest.id);
            totalSessions -= 1;
            totalBytes -= sessionBytes(oldest);
          }
        };
        allRequest.onerror = () =>
          reject(allRequest.error ?? new Error('Could not read AI chat history usage'));
      };
      request.onerror = () => reject(request.error ?? new Error('Could not read AI chat sessions'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error('Could not save AI chat session'));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('AI chat session save aborted'));
    });
    return record;
  } catch {
    return null;
  }
}

export async function listAiChatSessions(docKey: string): Promise<AiChatSessionSummary[]> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readonly');
  const index = transaction.objectStore(STORE).index(INDEX);
  const records = (await requestValue(index.getAll(docKey))) as AiChatSession[];
  return records.map(toSummary).sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function getAiChatSession(id: string): Promise<AiChatSession | null> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readonly');
  const value = (await requestValue(transaction.objectStore(STORE).get(id))) as
    | AiChatSession
    | undefined;
  return value ?? null;
}

export async function deleteAiChatSession(id: string): Promise<void> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  transaction.objectStore(STORE).delete(id);
  await transactionDone(transaction);
}

export async function clearAiChatSessions(docKey: string): Promise<void> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  const keys = await requestValue(store.index(INDEX).getAllKeys(docKey));
  for (const key of keys) store.delete(key);
  await transactionDone(transaction);
}

/** 重命名文件或文件夹后，把关联的历史 AI 对话迁移到新路径。 */
export async function renameAiChatSessionsForPath(
  fromPath: string,
  toPath: string,
): Promise<number> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  const records = (await requestValue(store.getAll())) as AiChatSession[];
  let migrated = 0;
  for (const record of records) {
    if (!record.docKey.startsWith('file:')) continue;
    const path = record.docKey.slice(5);
    if (!isPathSameOrInside(path, fromPath)) continue;
    const nextPath = renamePathPrefix(path, fromPath, toPath);
    const nextKey = `file:${normalizeFsPath(nextPath)}`;
    if (nextKey === record.docKey) continue;
    record.docKey = nextKey;
    record.documentName = baseName(nextPath);
    store.put(record);
    migrated += 1;
  }
  await transactionDone(transaction);
  return migrated;
}

/** 删除文件或文件夹时清除关联的全部历史 AI 对话。 */
export async function clearAiChatSessionsForPath(deletedPath: string): Promise<number> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  const records = (await requestValue(store.getAll())) as AiChatSession[];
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

export async function clearAllAiChatSessions(): Promise<number> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  const count = await requestValue(store.count());
  store.clear();
  await transactionDone(transaction);
  return count;
}

export async function getAiChatStorageUsage(): Promise<AiChatStorageUsage> {
  const db = await database();
  const transaction = db.transaction(STORE, 'readonly');
  const records = (await requestValue(transaction.objectStore(STORE).getAll())) as AiChatSession[];
  const documents = new Set<string>();
  let bytes = 0;
  let unboundSessions = 0;
  for (const record of records) {
    documents.add(record.docKey);
    bytes += sessionBytes(record);
    if (record.docKey.startsWith('tab:')) unboundSessions += 1;
  }
  return {
    sessions: records.length,
    bytes,
    documents: documents.size,
    unboundSessions,
  };
}
