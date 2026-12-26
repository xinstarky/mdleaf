// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { saveAiChatSession } from '../../src/ai/ai-chat-history.js';
import { formatLocalDataBytes, getLocalDataUsage } from '../../src/settings/local-data.js';
import {
  clearTranslationCache,
  setCachedTranslation,
  translationCacheSignature,
} from '../../src/translation/translation-cache.js';
import { addHistorySnapshot } from '../../src/workspace/history.js';

describe('local data usage', () => {
  it('汇总历史、AI 对话和翻译缓存，并保留全局上限说明', async () => {
    await addHistorySnapshot('tab:usage-history', '历史正文', 'auto', 10);
    await saveAiChatSession({
      id: 'usage-ai',
      docKey: 'tab:usage-ai',
      documentName: '未命名.md',
      createdAt: 10,
      updatedAt: 20,
      messages: [{ role: 'user', content: '问题', createdAt: 20 }],
    });
    clearTranslationCache();
    setCachedTranslation(
      '原文',
      'en',
      translationCacheSignature({ baseUrl: 'https://example.com', model: 'test' }),
      'translated',
    );

    const usage = await getLocalDataUsage();

    expect(usage.history.entries).toBeGreaterThanOrEqual(1);
    expect(usage.history.bytes).toBeGreaterThan(0);
    expect(usage.aiChats.sessions).toBeGreaterThanOrEqual(1);
    expect(usage.aiChats.bytes).toBeGreaterThan(0);
    expect(usage.translationCache.entries).toBe(1);
    expect(usage.totalBytes).toBeGreaterThanOrEqual(
      usage.history.bytes + usage.aiChats.bytes + usage.translationCache.bytes,
    );
    expect(usage.unboundRecords).toBeGreaterThanOrEqual(2);
    expect(usage.limits.historyEntries).toBe(600);
    expect(usage.limits.aiSessions).toBe(300);
  });

  it('使用易读单位格式化字节数', () => {
    expect(formatLocalDataBytes(512)).toBe('512 B');
    expect(formatLocalDataBytes(2048)).toBe('2 KB');
    expect(formatLocalDataBytes(2 * 1024 * 1024)).toBe('2.0 MB');
  });
});
