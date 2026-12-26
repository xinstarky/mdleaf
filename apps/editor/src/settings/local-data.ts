import {
  AI_CHAT_HISTORY_MAX_TOTAL_BYTES,
  AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS,
  getAiChatStorageUsage,
} from '../ai/ai-chat-history.js';
import { getTranslationCacheUsage } from '../translation/translation-cache.js';
import { getWorkspaceStorageUsage, type WorkspaceStorageUsage } from '../workspace/draft.js';
import {
  getHistoryStorageUsage,
  HISTORY_MAX_TOTAL_BYTES,
  HISTORY_MAX_TOTAL_ENTRIES,
} from '../workspace/history.js';

export interface LocalDataUsage {
  totalBytes: number;
  history: Awaited<ReturnType<typeof getHistoryStorageUsage>>;
  aiChats: Awaited<ReturnType<typeof getAiChatStorageUsage>>;
  translationCache: ReturnType<typeof getTranslationCacheUsage>;
  workspace: WorkspaceStorageUsage;
  unboundRecords: number;
  limits: {
    historyEntries: number;
    historyBytes: number;
    aiSessions: number;
    aiBytes: number;
  };
}

const EMPTY_WORKSPACE: WorkspaceStorageUsage = {
  drafts: 0,
  draftBytes: 0,
  sessionTabs: 0,
  sessionBytes: 0,
};

export async function getLocalDataUsage(): Promise<LocalDataUsage> {
  const [history, aiChats, workspace] = await Promise.all([
    getHistoryStorageUsage().catch(() => ({
      entries: 0,
      bytes: 0,
      documents: 0,
      unboundEntries: 0,
    })),
    getAiChatStorageUsage().catch(() => ({
      sessions: 0,
      bytes: 0,
      documents: 0,
      unboundSessions: 0,
    })),
    getWorkspaceStorageUsage().catch(() => EMPTY_WORKSPACE),
  ]);
  const translationCache = getTranslationCacheUsage();
  return {
    totalBytes:
      history.bytes +
      aiChats.bytes +
      translationCache.bytes +
      workspace.draftBytes +
      workspace.sessionBytes,
    history,
    aiChats,
    translationCache,
    workspace,
    unboundRecords: history.unboundEntries + aiChats.unboundSessions,
    limits: {
      historyEntries: HISTORY_MAX_TOTAL_ENTRIES,
      historyBytes: HISTORY_MAX_TOTAL_BYTES,
      aiSessions: AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS,
      aiBytes: AI_CHAT_HISTORY_MAX_TOTAL_BYTES,
    },
  };
}

export function formatLocalDataBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.max(0, bytes)} B`;
}
