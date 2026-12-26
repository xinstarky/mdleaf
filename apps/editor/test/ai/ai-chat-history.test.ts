// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  AI_CHAT_HISTORY_MAX_MESSAGES,
  AI_CHAT_HISTORY_MAX_SESSIONS,
  AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS,
  clearAiChatSessions,
  clearAiChatSessionsForPath,
  clearAllAiChatSessions,
  deleteAiChatSession,
  getAiChatSession,
  getAiChatStorageUsage,
  listAiChatSessions,
  renameAiChatSessionsForPath,
  saveAiChatSession,
} from '../../src/ai/ai-chat-history.js';

let sequence = 0;
function uniqueKey(label: string): string {
  sequence += 1;
  return `${label}-${sequence}`;
}

function message(role: 'user' | 'assistant', content: string, createdAt: number) {
  return { role, content, createdAt };
}

describe('ai-chat-history', () => {
  it('保存对话标题、预览和时间，并用同一 id 更新而不是重复创建', async () => {
    const docKey = uniqueKey('meta');
    const saved = await saveAiChatSession({
      id: `${docKey}-session`,
      docKey,
      documentName: '方案.md',
      createdAt: 100,
      updatedAt: 200,
      messages: [
        message('user', '请总结  这篇文档的核心结论', 100),
        message('assistant', '# 核心结论\n\n第一条结论。', 200),
      ],
    });
    expect(saved?.title).toBe('请总结 这篇文档的核心结论');
    expect(saved?.documentName).toBe('方案.md');

    await saveAiChatSession({
      id: `${docKey}-session`,
      docKey,
      documentName: '方案.md',
      createdAt: 100,
      updatedAt: 300,
      messages: [
        message('user', '请总结  这篇文档的核心结论', 100),
        message('assistant', '# 核心结论\n\n第一条结论。', 200),
        message('user', '还有风险吗？', 250),
        message('assistant', '## 风险\n\n- 交付周期紧张', 300),
      ],
    });
    const sessions = await listAiChatSessions(docKey);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.updatedAt).toBe(300);
    expect(sessions[0]?.messageCount).toBe(4);
    expect(sessions[0]?.preview).toBe('风险 交付周期紧张');
    expect(sessions[0]?.searchText).toContain('交付周期');
  });

  it('按文档隔离历史，并支持删除单条与清空当前文档', async () => {
    const firstKey = uniqueKey('doc-a');
    const secondKey = uniqueKey('doc-b');
    for (const suffix of ['one', 'two']) {
      await saveAiChatSession({
        id: `${firstKey}-${suffix}`,
        docKey: firstKey,
        documentName: 'A.md',
        createdAt: suffix === 'one' ? 100 : 200,
        updatedAt: suffix === 'one' ? 100 : 200,
        messages: [message('user', suffix, 100), message('assistant', `answer ${suffix}`, 100)],
      });
    }
    await saveAiChatSession({
      id: `${secondKey}-only`,
      docKey: secondKey,
      documentName: 'B.md',
      createdAt: 300,
      updatedAt: 300,
      messages: [message('user', 'B', 300), message('assistant', 'answer B', 300)],
    });

    expect(await listAiChatSessions(firstKey)).toHaveLength(2);
    expect(await listAiChatSessions(secondKey)).toHaveLength(1);

    await deleteAiChatSession(`${firstKey}-one`);
    expect((await listAiChatSessions(firstKey)).map((session) => session.id)).toEqual([
      `${firstKey}-two`,
    ]);
    await clearAiChatSessions(firstKey);
    expect(await listAiChatSessions(firstKey)).toEqual([]);
    expect(await listAiChatSessions(secondKey)).toHaveLength(1);
  });

  it('只保留最近 30 个会话，并限制单个会话最多 80 条消息', async () => {
    const docKey = uniqueKey('limits');
    for (let index = 0; index <= AI_CHAT_HISTORY_MAX_SESSIONS; index += 1) {
      await saveAiChatSession({
        id: `${docKey}-${index}`,
        docKey,
        documentName: 'limits.md',
        createdAt: index,
        updatedAt: index,
        messages: [message('user', `q${index}`, index), message('assistant', `a${index}`, index)],
      });
    }
    const sessions = await listAiChatSessions(docKey);
    expect(sessions).toHaveLength(AI_CHAT_HISTORY_MAX_SESSIONS);
    expect(sessions.some((session) => session.id.endsWith('-0'))).toBe(false);

    const longId = `${docKey}-long`;
    const manyMessages = Array.from({ length: AI_CHAT_HISTORY_MAX_MESSAGES + 10 }, (_, index) =>
      message(index % 2 === 0 ? 'user' : 'assistant', `message-${index}`, index),
    );
    await saveAiChatSession({
      id: longId,
      docKey,
      documentName: 'limits.md',
      createdAt: 1000,
      updatedAt: 2000,
      messages: manyMessages,
    });
    const stored = await getAiChatSession(longId);
    expect(stored?.messages).toHaveLength(AI_CHAT_HISTORY_MAX_MESSAGES);
    expect(stored?.messages[0]?.content).toBe('message-10');
    expect(stored?.messages.at(-1)?.content).toBe(`message-${AI_CHAT_HISTORY_MAX_MESSAGES + 9}`);
  });

  it('忽略空会话和超过容量上限的会话', async () => {
    const docKey = uniqueKey('invalid');
    await expect(
      saveAiChatSession({
        id: `${docKey}-empty`,
        docKey,
        documentName: 'empty.md',
        createdAt: 1,
        updatedAt: 1,
        messages: [message('user', '   ', 1)],
      }),
    ).resolves.toBeNull();
    await expect(
      saveAiChatSession({
        id: `${docKey}-large`,
        docKey,
        documentName: 'large.md',
        createdAt: 1,
        updatedAt: 2,
        messages: [message('user', 'x', 1), message('assistant', '汉'.repeat(400_000), 2)],
      }),
    ).resolves.toBeNull();
    expect(await listAiChatSessions(docKey)).toEqual([]);
  });

  it('跨文档总会话数达到上限时淘汰全局最旧会话', async () => {
    await clearAllAiChatSessions();
    const prefix = uniqueKey('global-limit');
    for (let index = 0; index <= AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS; index += 1) {
      const docKey = `${prefix}-${index}`;
      await saveAiChatSession({
        id: `${docKey}-session`,
        docKey,
        documentName: `${docKey}.md`,
        createdAt: index + 1,
        updatedAt: index + 1,
        messages: [message('user', `q${index}`, index + 1)],
      });
    }
    const usage = await getAiChatStorageUsage();
    expect(usage.sessions).toBeLessThanOrEqual(AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS);
    expect(usage.sessions).toBeGreaterThanOrEqual(1);
    await expect(listAiChatSessions(`${prefix}-0`)).resolves.toEqual([]);
    expect(
      await listAiChatSessions(`${prefix}-${AI_CHAT_HISTORY_MAX_TOTAL_SESSIONS}`),
    ).toHaveLength(1);
    await clearAllAiChatSessions();
  });

  it('重命名和删除路径时同步迁移或清理关联的文档对话', async () => {
    const label = uniqueKey('path-lifecycle');
    const root = `C:\\Temp\\${label}`;
    const fromDir = `${root}\\folder`;
    const toDir = `${root}\\archive`;
    const deletedKey = `file:${root.replaceAll('\\', '/')}/folder/nested/a.md`;
    const siblingKey = `file:${root.replaceAll('\\', '/')}/folder-other/b.md`;
    const tabKey = uniqueKey('tab-doc');
    await saveAiChatSession({
      id: `${label}-deleted`,
      docKey: deletedKey,
      documentName: 'a.md',
      createdAt: 1,
      updatedAt: 2,
      messages: [message('user', 'A', 1), message('assistant', 'answer A', 2)],
    });
    await saveAiChatSession({
      id: `${label}-sibling`,
      docKey: siblingKey,
      documentName: 'b.md',
      createdAt: 3,
      updatedAt: 4,
      messages: [message('user', 'B', 3), message('assistant', 'answer B', 4)],
    });
    await saveAiChatSession({
      id: `${label}-tab`,
      docKey: tabKey,
      documentName: '未命名.md',
      createdAt: 5,
      updatedAt: 6,
      messages: [message('user', 'T', 5), message('assistant', 'answer T', 6)],
    });

    await expect(renameAiChatSessionsForPath(fromDir, toDir)).resolves.toBeGreaterThanOrEqual(1);
    const movedKey = `file:${root.replaceAll('\\', '/')}/archive/nested/a.md`;
    await expect(listAiChatSessions(deletedKey)).resolves.toEqual([]);
    const moved = await listAiChatSessions(movedKey);
    expect(moved).toHaveLength(1);
    expect(moved[0]?.documentName).toBe('a.md');

    await expect(clearAiChatSessionsForPath(toDir)).resolves.toBeGreaterThanOrEqual(1);
    await expect(listAiChatSessions(movedKey)).resolves.toEqual([]);
    expect(await listAiChatSessions(siblingKey)).toHaveLength(1);
    expect(await listAiChatSessions(tabKey)).toHaveLength(1);
  });

  it('可一次清空全部 AI 对话历史', async () => {
    const first = uniqueKey('clear-all-a');
    const second = uniqueKey('clear-all-b');
    for (const [docKey, index] of [
      [first, 1],
      [second, 2],
    ] as const) {
      await saveAiChatSession({
        id: `${docKey}-session`,
        docKey,
        documentName: `${docKey}.md`,
        createdAt: index,
        updatedAt: index,
        messages: [message('user', docKey, index), message('assistant', 'ok', index)],
      });
    }

    await expect(clearAllAiChatSessions()).resolves.toBeGreaterThanOrEqual(2);

    await expect(listAiChatSessions(first)).resolves.toEqual([]);
    await expect(listAiChatSessions(second)).resolves.toEqual([]);
  });
});
