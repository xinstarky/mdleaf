// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addHistorySnapshot,
  clearAllHistorySnapshots,
  clearHistorySnapshots,
  clearHistorySnapshotsForPath,
  formatSnapshotTime,
  getHistorySnapshot,
  getHistoryStorageUsage,
  HISTORY_MAX_PER_DOC,
  HISTORY_MAX_SNAPSHOT_BYTES,
  HISTORY_MAX_TOTAL_ENTRIES,
  historyKeyForTab,
  listHistorySnapshots,
  renameHistoryKeys,
} from '../../src/workspace/history.js';

let sequence = 0;
function uniqueKey(label: string): string {
  sequence += 1;
  return `${label}-${sequence}`;
}

afterEach(() => {
  vi.resetModules();
});

describe('history key and time helpers', () => {
  it('按路径生成稳定的 docKey 并统一分隔符', () => {
    expect(historyKeyForTab({ path: 'C:\\notes\\a.md', id: 'tab-1' })).toBe('file:C:/notes/a.md');
    expect(historyKeyForTab({ path: 'C:/notes/a.md/', id: 'tab-2' })).toBe('file:C:/notes/a.md');
    expect(historyKeyForTab({ path: '  /notes/b.md  ', id: 'tab-3' })).toBe('file:  /notes/b.md  ');
  });

  it('无路径时使用标签页 id', () => {
    expect(historyKeyForTab({ path: null, id: 'tab-9' })).toBe('tab:tab-9');
    expect(historyKeyForTab({ path: '', id: 'tab-10' })).toBe('tab:tab-10');
    expect(historyKeyForTab({ path: '/', id: 'tab-11' })).toBe('tab:tab-11');
  });

  it('剥离 Windows 逐字前缀并归一化 UNC 路径', () => {
    const plain = historyKeyForTab({ path: 'C:\\notes\\a.md', id: 'tab-1' });
    expect(historyKeyForTab({ path: '\\\\?\\C:\\notes\\a.md', id: 'tab-2' })).toBe(plain);
    expect(historyKeyForTab({ path: '\\\\?\\C:\\notes\\a.md', id: 'tab-2' })).toBe(
      'file:C:/notes/a.md',
    );
    expect(historyKeyForTab({ path: '\\\\?\\UNC\\server\\share\\a.md', id: 'tab-3' })).toBe(
      'file://server/share/a.md',
    );
    expect(historyKeyForTab({ path: '//?/C:/notes/a.md', id: 'tab-4' })).toBe(plain);
  });

  it('按本地时间格式化快照时间并补零', () => {
    const timestamp = new Date(2026, 0, 2, 3, 4, 5).getTime();
    expect(formatSnapshotTime(timestamp)).toBe('2026-01-02 03:04:05');
    const later = new Date(2026, 11, 31, 23, 59, 9).getTime();
    expect(formatSnapshotTime(later)).toBe('2026-12-31 23:59:09');
  });
});

describe('history snapshot storage', () => {
  it('跳过空内容', async () => {
    const key = uniqueKey('empty');
    await expect(addHistorySnapshot(key, '   \n\t', 'auto', 1)).resolves.toBe('empty');
    await expect(listHistorySnapshots(key)).resolves.toEqual([]);
  });

  it('跳过超过字节上限的快照', async () => {
    const key = uniqueKey('large');
    await expect(
      addHistorySnapshot(key, 'a'.repeat(HISTORY_MAX_SNAPSHOT_BYTES + 1), 'auto', 1),
    ).resolves.toBe('too-large');
    // 多字节字符按 UTF-8 字节数判定，而不是字符数
    const multibyte = '汉'.repeat(Math.floor(HISTORY_MAX_SNAPSHOT_BYTES / 3) + 1);
    expect(Array.from(multibyte).length).toBeLessThan(HISTORY_MAX_SNAPSHOT_BYTES);
    await expect(addHistorySnapshot(key, multibyte, 'auto', 2)).resolves.toBe('too-large');
    await expect(listHistorySnapshots(key)).resolves.toEqual([]);
  });

  it('跳过与最新一条内容相同的快照，但与更早版本相同仍可写入', async () => {
    const key = uniqueKey('dup');
    await expect(addHistorySnapshot(key, 'A', 'auto', 10)).resolves.toBe('added');
    await expect(addHistorySnapshot(key, 'A', 'auto', 20)).resolves.toBe('duplicate');
    await expect(addHistorySnapshot(key, 'B', 'save', 30)).resolves.toBe('added');
    await expect(addHistorySnapshot(key, 'A', 'auto', 40)).resolves.toBe('added');
    const list = await listHistorySnapshots(key);
    expect(list).toHaveLength(3);
    expect(list.map((item) => item.createdAt)).toEqual([40, 30, 10]);
  });

  it('写入后可按元数据列表和 id 读取，正文只出现在完整快照里', async () => {
    const key = uniqueKey('read');
    await expect(addHistorySnapshot(key, '# 标题\n正文', 'save', 100)).resolves.toBe('added');
    const list = await listHistorySnapshots(key);
    expect(list).toHaveLength(1);
    const meta = list[0]!;
    expect(meta).toMatchObject({ docKey: key, createdAt: 100, kind: 'save', size: 7 });
    expect(meta).not.toHaveProperty('content');
    expect(typeof meta.id).toBe('string');
    expect(meta.id.length).toBeGreaterThan(0);

    const snapshot = await getHistorySnapshot(meta.id);
    expect(snapshot).toEqual({ ...meta, content: '# 标题\n正文' });
    await expect(getHistorySnapshot('missing-id')).resolves.toBeNull();
  });

  it('列表按 createdAt 降序返回且不含 content', async () => {
    const key = uniqueKey('order');
    await addHistorySnapshot(key, 'one', 'auto', 1000);
    await addHistorySnapshot(key, 'two', 'auto', 3000);
    await addHistorySnapshot(key, 'three', 'before-restore', 2000);
    const list = await listHistorySnapshots(key);
    expect(list.map((item) => item.createdAt)).toEqual([3000, 2000, 1000]);
    for (const item of list) expect('content' in item).toBe(false);
  });

  it('超过上限时淘汰最旧的快照', async () => {
    const key = uniqueKey('limit');
    const total = HISTORY_MAX_PER_DOC + 3;
    for (let i = 0; i < total; i += 1) {
      await expect(addHistorySnapshot(key, `内容 ${i}`, 'auto', 1000 + i)).resolves.toBe('added');
    }
    const list = await listHistorySnapshots(key);
    expect(list).toHaveLength(HISTORY_MAX_PER_DOC);
    expect(list[0]?.createdAt).toBe(1000 + total - 1);
    expect(list[list.length - 1]?.createdAt).toBe(1000 + 3);
    const contents = await Promise.all(list.map((item) => getHistorySnapshot(item.id)));
    expect(contents.map((item) => item?.content)).not.toContain('内容 0');
    expect(contents.map((item) => item?.content)).toContain(`内容 ${total - 1}`);
  });

  it('不同 docKey 相互隔离', async () => {
    const first = uniqueKey('doc-a');
    const second = uniqueKey('doc-b');
    await addHistorySnapshot(first, 'A 文档', 'auto', 10);
    await addHistorySnapshot(second, 'B 文档', 'auto', 20);
    const firstList = await listHistorySnapshots(first);
    const secondList = await listHistorySnapshots(second);
    expect(firstList).toHaveLength(1);
    expect(secondList).toHaveLength(1);
    expect(await getHistorySnapshot(firstList[0]!.id)).toMatchObject({ content: 'A 文档' });
    expect(await getHistorySnapshot(secondList[0]!.id)).toMatchObject({ content: 'B 文档' });
  });

  it('跨文档总条数达到上限时淘汰全局最旧记录', async () => {
    await clearAllHistorySnapshots();
    const prefix = uniqueKey('global-limit');
    for (let index = 0; index <= HISTORY_MAX_TOTAL_ENTRIES; index += 1) {
      await expect(
        addHistorySnapshot(`${prefix}-${index}`, `内容 ${index}`, 'auto', index + 1),
      ).resolves.toBe('added');
    }
    const usage = await getHistoryStorageUsage();
    expect(usage.entries).toBeLessThanOrEqual(HISTORY_MAX_TOTAL_ENTRIES);
    expect(usage.entries).toBeGreaterThanOrEqual(1);
    await expect(listHistorySnapshots(`${prefix}-0`)).resolves.toEqual([]);
    expect(await listHistorySnapshots(`${prefix}-${HISTORY_MAX_TOTAL_ENTRIES}`)).toHaveLength(1);
    await clearAllHistorySnapshots();
  });

  it('清除历史只删除当前文档的快照', async () => {
    const first = uniqueKey('clear-a');
    const second = uniqueKey('clear-b');
    await addHistorySnapshot(first, 'A1', 'auto', 10);
    await addHistorySnapshot(first, 'A2', 'auto', 20);
    await addHistorySnapshot(second, 'B1', 'auto', 30);
    await clearHistorySnapshots(first);
    await expect(listHistorySnapshots(first)).resolves.toEqual([]);
    await expect(listHistorySnapshots(second)).resolves.toHaveLength(1);
  });

  it('重新加载模块并打开数据库后数据仍在', async () => {
    const key = uniqueKey('persist');
    await expect(addHistorySnapshot(key, '持久化内容', 'auto', 42)).resolves.toBe('added');
    vi.resetModules();
    const reopened = await import('../../src/workspace/history.js');
    const list = await reopened.listHistorySnapshots(key);
    expect(list).toHaveLength(1);
    expect(await reopened.getHistorySnapshot(list[0]!.id)).toMatchObject({
      content: '持久化内容',
      createdAt: 42,
    });
  });
});

describe('renameHistoryKeys', () => {
  it('重命名单个文件时迁移其全部历史快照', async () => {
    const label = uniqueKey('rename-file');
    const fromFile = `C:\\Temp\\${label}\\a.md`;
    const toFile = `C:\\Temp\\${label}\\b.md`;
    const fromKey = historyKeyForTab({ path: fromFile, id: 'tab-a' });
    const toKey = historyKeyForTab({ path: toFile, id: 'tab-a' });
    await addHistorySnapshot(fromKey, '第一版', 'auto', 10);
    await addHistorySnapshot(fromKey, '第二版', 'save', 20);

    await renameHistoryKeys(fromFile, toFile);

    await expect(listHistorySnapshots(fromKey)).resolves.toEqual([]);
    const migrated = await listHistorySnapshots(toKey);
    expect(migrated).toHaveLength(2);
    expect(migrated.map((item) => item.kind)).toEqual(['save', 'auto']);
    expect(await getHistorySnapshot(migrated[0]!.id)).toMatchObject({
      docKey: toKey,
      content: '第二版',
    });
    expect(await getHistorySnapshot(migrated[1]!.id)).toMatchObject({
      docKey: toKey,
      content: '第一版',
    });
  });

  it('重命名目录时迁移其下多个文件，无关路径与标签页记录不变', async () => {
    const label = uniqueKey('rename-dir');
    const base = `C:\\Base\\${label}`;
    const fromDir = `\\\\?\\${base}`;
    const toDir = `C:\\Archive\\${label}`;
    const fileA = `${base}\\a.md`;
    const fileB = `${base}\\sub\\b.md`;
    const sibling = `C:\\Base\\${label}-other\\c.md`;
    const keyA = historyKeyForTab({ path: fileA, id: 'a' });
    const keyB = historyKeyForTab({ path: fileB, id: 'b' });
    const siblingKey = historyKeyForTab({ path: sibling, id: 'c' });
    const tabKey = uniqueKey('tab');
    await addHistorySnapshot(keyA, 'A 内容', 'auto', 10);
    await addHistorySnapshot(keyB, 'B 内容', 'auto', 20);
    await addHistorySnapshot(siblingKey, '无关内容', 'auto', 30);
    await addHistorySnapshot(tabKey, '标签页内容', 'auto', 40);

    await renameHistoryKeys(fromDir, toDir);

    const expectedA = historyKeyForTab({ path: `${toDir}\\a.md`, id: 'a' });
    const expectedB = historyKeyForTab({ path: `${toDir}\\sub\\b.md`, id: 'b' });
    await expect(listHistorySnapshots(keyA)).resolves.toEqual([]);
    await expect(listHistorySnapshots(keyB)).resolves.toEqual([]);
    const migratedA = await listHistorySnapshots(expectedA);
    const migratedB = await listHistorySnapshots(expectedB);
    expect(migratedA).toHaveLength(1);
    expect(migratedB).toHaveLength(1);
    expect((await getHistorySnapshot(migratedA[0]!.id))?.content).toBe('A 内容');
    expect((await getHistorySnapshot(migratedB[0]!.id))?.content).toBe('B 内容');
    expect(await listHistorySnapshots(siblingKey)).toHaveLength(1);
    expect(await listHistorySnapshots(tabKey)).toHaveLength(1);
  });

  it('没有匹配记录时正常完成且不改动已有数据', async () => {
    const key = historyKeyForTab({ path: 'D:\\Elsewhere\\keep.md', id: 'keep' });
    await addHistorySnapshot(key, '保留内容', 'auto', 50);
    await expect(
      renameHistoryKeys('C:\\NoSuch\\folder', 'C:\\NoSuch\\renamed'),
    ).resolves.toBeUndefined();
    expect(await listHistorySnapshots(key)).toHaveLength(1);
  });
});

describe('workspace history cleanup', () => {
  it('删除目录时清除其下全部历史，但保留相邻路径与无路径标签页', async () => {
    const label = uniqueKey('delete-dir');
    const base = `C:\\Temp\\${label}`;
    const deleted = `${base}\\folder`;
    const nestedKey = historyKeyForTab({ path: `${deleted}\\nested\\a.md`, id: 'a' });
    const siblingKey = historyKeyForTab({ path: `${base}\\folder-other\\b.md`, id: 'b' });
    const tabKey = uniqueKey('tab-delete');
    await addHistorySnapshot(nestedKey, '删除内容', 'auto', 1);
    await addHistorySnapshot(siblingKey, '保留内容', 'auto', 2);
    await addHistorySnapshot(tabKey, '标签页内容', 'auto', 3);

    await expect(clearHistorySnapshotsForPath(deleted)).resolves.toBeGreaterThanOrEqual(1);

    await expect(listHistorySnapshots(nestedKey)).resolves.toEqual([]);
    expect(await listHistorySnapshots(siblingKey)).toHaveLength(1);
    expect(await listHistorySnapshots(tabKey)).toHaveLength(1);
  });

  it('可一次清空全部历史记录', async () => {
    const first = historyKeyForTab({ path: `C:\\Temp\\${uniqueKey('all')}\\a.md`, id: 'a' });
    const second = historyKeyForTab({ path: `C:\\Temp\\${uniqueKey('all')}\\b.md`, id: 'b' });
    await addHistorySnapshot(first, 'A', 'auto', 1);
    await addHistorySnapshot(second, 'B', 'auto', 2);

    await expect(clearAllHistorySnapshots()).resolves.toBeGreaterThanOrEqual(2);

    await expect(listHistorySnapshots(first)).resolves.toEqual([]);
    await expect(listHistorySnapshots(second)).resolves.toEqual([]);
  });
});
