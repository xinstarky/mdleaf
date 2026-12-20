// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUiLanguage } from '../../src/shared/i18n.js';
import {
  formatSnapshotTime,
  type HistorySnapshot,
  type HistorySnapshotMeta,
} from '../../src/workspace/history.js';
import {
  createHistoryDialog,
  type HistoryDialogElements,
  historyItemText,
  historyKindLabel,
} from '../../src/workspace/history-dialog.js';
import { fakeDialog } from '../helpers.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function makeMeta(
  id: string,
  createdAt: number,
  overrides: Partial<HistorySnapshotMeta> = {},
): HistorySnapshotMeta {
  return {
    id,
    docKey: 'doc-1',
    createdAt,
    size: 5,
    kind: 'auto',
    ...overrides,
  };
}

interface SetupOverrides {
  listSnapshots?: (docKey: string) => Promise<HistorySnapshotMeta[]>;
  loadSnapshot?: (id: string) => Promise<HistorySnapshot | null>;
  renderMarkdown?: (markdown: string) => string;
  copyText?: (text: string) => Promise<void> | void;
  onRestore?: (content: string, snapshot: HistorySnapshotMeta) => void;
  onClear?: (docKey: string) => Promise<boolean>;
}

function setup(
  items: HistorySnapshotMeta[] = [],
  contents: Record<string, string> = {},
  overrides: SetupOverrides = {},
) {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const metaEl = document.createElement('p');
  const emptyEl = document.createElement('p');
  const bodyEl = document.createElement('div');
  const listEl = document.createElement('div');
  const previewEl = document.createElement('div');
  const clearButton = document.createElement('button');
  const cancelButton = document.createElement('button');
  const copyButton = document.createElement('button');
  const restoreButton = document.createElement('button');
  emptyEl.hidden = true;
  bodyEl.hidden = true;
  bodyEl.append(listEl, previewEl);
  dialog.append(
    closeButton,
    metaEl,
    emptyEl,
    bodyEl,
    clearButton,
    cancelButton,
    copyButton,
    restoreButton,
  );
  document.body.append(dialog);

  const elements: HistoryDialogElements = {
    dialog,
    closeButton,
    metaEl,
    emptyEl,
    bodyEl,
    listEl,
    previewEl,
    clearButton,
    cancelButton,
    copyButton,
    restoreButton,
  };

  const listSnapshots = vi.fn(
    overrides.listSnapshots ?? (async (_docKey: string): Promise<HistorySnapshotMeta[]> => items),
  );
  const loadSnapshot = vi.fn(
    overrides.loadSnapshot ??
      (async (id: string): Promise<HistorySnapshot | null> => {
        const meta = items.find((item) => item.id === id);
        return meta === undefined ? null : { ...meta, content: contents[id] ?? '' };
      }),
  );
  const renderMarkdown = vi.fn(
    overrides.renderMarkdown ?? ((markdown: string): string => `<p>${markdown}</p>`),
  );
  const copyText = vi.fn(overrides.copyText ?? (async () => undefined));
  const onRestore = vi.fn(overrides.onRestore ?? (() => undefined));
  const onClear = vi.fn(overrides.onClear ?? (async () => true));
  const notify = vi.fn();

  const controller = createHistoryDialog({
    elements,
    listSnapshots,
    loadSnapshot,
    renderMarkdown,
    copyText,
    onRestore,
    onClear,
    notify,
  });

  return {
    controller,
    dialog,
    showModal,
    close,
    elements,
    closeButton,
    metaEl,
    emptyEl,
    bodyEl,
    listEl,
    previewEl,
    clearButton,
    cancelButton,
    copyButton,
    restoreButton,
    listSnapshots,
    loadSnapshot,
    renderMarkdown,
    copyText,
    onRestore,
    onClear,
    notify,
  };
}

function itemButtons(listEl: HTMLElement): HTMLButtonElement[] {
  return [...listEl.querySelectorAll<HTMLButtonElement>('[data-snapshot-id]')];
}

afterEach(() => {
  setUiLanguage('zh');
  document.body.replaceChildren();
});

describe('历史版本展示辅助函数', () => {
  it('类型标签覆盖三种快照类型', () => {
    expect(historyKindLabel('auto')).toBe('自动');
    expect(historyKindLabel('save')).toBe('保存');
    expect(historyKindLabel('before-restore')).toBe('恢复前');
  });

  it('列表项文案包含时间、类型与字符数', () => {
    const meta = makeMeta('a', new Date(2026, 2, 4, 5, 6, 7).getTime(), {
      kind: 'before-restore',
      size: 123,
    });
    expect(historyItemText(meta)).toEqual({
      time: formatSnapshotTime(meta.createdAt),
      kind: '恢复前',
      size: '123 字符',
    });
  });

  it('英文界面下展示英文标签', () => {
    setUiLanguage('en');
    expect(historyKindLabel('auto')).toBe('Auto');
    expect(historyKindLabel('before-restore')).toBe('Before restore');
    expect(historyItemText(makeMeta('a', 1, { size: 3 })).size).toBe('3 characters');
  });
});

describe('历史版本对话框', () => {
  it('打开后加载列表并自动选中最新一条预览', async () => {
    const items = [
      makeMeta('new', 3000, { kind: 'save', size: 12 }),
      makeMeta('old', 2000, { kind: 'auto' }),
    ];
    const ui = setup(items, { new: '# New', old: '# Old' });
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });

    expect(ui.showModal).toHaveBeenCalledOnce();
    expect(ui.metaEl.textContent).toBe('note.md · 加载中…');
    expect(ui.restoreButton.disabled).toBe(true);
    expect(ui.copyButton.disabled).toBe(true);
    expect(ui.clearButton.disabled).toBe(true);

    await settle();

    expect(ui.listSnapshots).toHaveBeenCalledWith('doc-1');
    expect(ui.metaEl.textContent).toBe('note.md · 2 个版本');
    expect(ui.bodyEl.hidden).toBe(false);
    expect(ui.emptyEl.hidden).toBe(true);
    const buttons = itemButtons(ui.listEl);
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.dataset.snapshotId).toBe('new');
    expect(buttons[0]?.classList.contains('active')).toBe(true);
    expect(buttons[0]?.getAttribute('aria-current')).toBe('true');
    expect(buttons[1]?.classList.contains('active')).toBe(false);
    expect(buttons[1]?.getAttribute('aria-current')).toBeNull();
    expect(ui.listEl.querySelectorAll('[role="listitem"]')).toHaveLength(2);
    expect(ui.loadSnapshot).toHaveBeenCalledWith('new');
    expect(ui.previewEl.innerHTML).toBe('<p># New</p>');
    expect(ui.restoreButton.disabled).toBe(false);
    expect(ui.copyButton.disabled).toBe(false);
    expect(ui.clearButton.disabled).toBe(false);
  });

  it('列表项渲染时间、字符数与类型标签', async () => {
    const createdAt = new Date(2026, 5, 7, 8, 9, 10).getTime();
    const items = [
      makeMeta('a', createdAt + 2000, { kind: 'auto', size: 10 }),
      makeMeta('b', createdAt + 1000, { kind: 'save', size: 20 }),
      makeMeta('c', createdAt, { kind: 'before-restore', size: 30 }),
    ];
    const ui = setup(items, { a: 'a', b: 'b', c: 'c' });
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();

    const buttons = itemButtons(ui.listEl);
    expect(buttons[0]?.textContent).toContain(formatSnapshotTime(createdAt + 2000));
    expect(buttons[0]?.textContent).toContain('自动');
    expect(buttons[0]?.textContent).toContain('10 字符');
    expect(buttons[1]?.textContent).toContain('保存');
    expect(buttons[1]?.textContent).toContain('20 字符');
    expect(buttons[2]?.textContent).toContain('恢复前');
    expect(buttons[2]?.textContent).toContain('30 字符');
  });

  it('列表为空时显示空状态并禁用所有操作按钮', async () => {
    const ui = setup([], {});
    ui.controller.open({ docKey: 'doc-1', title: 'empty.md' });
    await settle();

    expect(ui.metaEl.textContent).toBe('empty.md · 0 个版本');
    expect(ui.emptyEl.hidden).toBe(false);
    expect(ui.emptyEl.textContent).toBe(
      '暂无历史版本。编辑停止约 30 秒、保存文件或打开此面板时会自动记录版本。',
    );
    expect(ui.bodyEl.hidden).toBe(true);
    expect(ui.listEl.children).toHaveLength(0);
    expect(ui.previewEl.children).toHaveLength(0);
    expect(ui.restoreButton.disabled).toBe(true);
    expect(ui.copyButton.disabled).toBe(true);
    expect(ui.clearButton.disabled).toBe(true);
  });

  it('选择列表项切换预览，并忽略过期响应', async () => {
    const items = [makeMeta('new', 3000), makeMeta('old', 2000)];
    const pending = new Map<string, ReturnType<typeof deferred<HistorySnapshot | null>>>();
    const ui = setup(
      items,
      {},
      {
        loadSnapshot: (id) => {
          const request = deferred<HistorySnapshot | null>();
          pending.set(id, request);
          return request.promise;
        },
      },
    );
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();
    expect(ui.restoreButton.disabled).toBe(true);
    expect(ui.copyButton.disabled).toBe(true);

    const buttons = itemButtons(ui.listEl);
    buttons[1]?.click();
    await settle();
    expect(buttons[1]?.classList.contains('active')).toBe(true);
    expect(buttons[0]?.classList.contains('active')).toBe(false);
    expect(ui.restoreButton.disabled).toBe(true);

    pending.get('old')?.resolve({ ...items[1]!, content: '# Old' });
    await settle();
    expect(ui.previewEl.innerHTML).toBe('<p># Old</p>');
    expect(ui.restoreButton.disabled).toBe(false);
    expect(ui.copyButton.disabled).toBe(false);

    pending.get('new')?.resolve({ ...items[0]!, content: '# New' });
    await settle();
    expect(ui.previewEl.innerHTML).toBe('<p># Old</p>');
    expect(ui.previewEl.textContent).toBe('# Old');

    ui.restoreButton.click();
    expect(ui.onRestore).toHaveBeenCalledWith('# Old', items[1]);
  });

  it('恢复按钮关闭对话框并回调选中的内容与元数据', async () => {
    const items = [makeMeta('a', 1000)];
    const ui = setup(items, { a: '# 恢复内容' });
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();

    ui.restoreButton.click();
    expect(ui.close).toHaveBeenCalledOnce();
    expect(ui.dialog.open).toBe(false);
    expect(ui.onRestore).toHaveBeenCalledWith('# 恢复内容', items[0]);
  });

  it('复制选中的原始 Markdown 并提示已复制', async () => {
    const items = [makeMeta('a', 1000)];
    const ui = setup(items, { a: '# 原文 **Markdown**' });
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();

    ui.copyButton.click();
    await settle();
    expect(ui.copyText).toHaveBeenCalledWith('# 原文 **Markdown**');
    expect(ui.notify).toHaveBeenCalledWith('已复制', 'success');
  });

  it('清除成功会刷新列表并回到空状态', async () => {
    const items = [makeMeta('a', 1000)];
    let calls = 0;
    const ui = setup(
      items,
      { a: '# A' },
      {
        listSnapshots: async () => {
          calls += 1;
          return calls === 1 ? items : [];
        },
        onClear: async () => true,
      },
    );
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();
    expect(itemButtons(ui.listEl)).toHaveLength(1);

    ui.clearButton.click();
    await settle();
    expect(ui.onClear).toHaveBeenCalledWith('doc-1');
    expect(calls).toBe(2);
    expect(ui.emptyEl.hidden).toBe(false);
    expect(ui.emptyEl.textContent).toBe(
      '暂无历史版本。编辑停止约 30 秒、保存文件或打开此面板时会自动记录版本。',
    );
    expect(ui.bodyEl.hidden).toBe(true);
    expect(ui.metaEl.textContent).toBe('note.md · 0 个版本');
    expect(ui.restoreButton.disabled).toBe(true);
    expect(ui.copyButton.disabled).toBe(true);
    expect(ui.clearButton.disabled).toBe(true);
  });

  it('清除取消时保持列表与选中状态不变', async () => {
    const items = [makeMeta('a', 1000), makeMeta('b', 2000)];
    const ui = setup(
      items,
      { a: '# A', b: '# B' },
      {
        onClear: async () => false,
      },
    );
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();

    ui.clearButton.click();
    await settle();
    expect(ui.onClear).toHaveBeenCalledWith('doc-1');
    expect(ui.listSnapshots).toHaveBeenCalledOnce();
    expect(itemButtons(ui.listEl)).toHaveLength(2);
    expect(ui.bodyEl.hidden).toBe(false);
    expect(ui.emptyEl.hidden).toBe(true);
    expect(ui.restoreButton.disabled).toBe(false);
    expect(ui.copyButton.disabled).toBe(false);
    expect(ui.clearButton.disabled).toBe(false);
  });

  it('关闭对话框后忽略未完成的列表与快照加载', async () => {
    const listPending = deferred<HistorySnapshotMeta[]>();
    const ui = setup([], {}, { listSnapshots: () => listPending.promise });
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    expect(ui.listSnapshots).toHaveBeenCalledWith('doc-1');

    ui.closeButton.click();
    expect(ui.close).toHaveBeenCalledOnce();
    listPending.resolve([makeMeta('a', 1000)]);
    await settle();
    expect(ui.listEl.children).toHaveLength(0);
    expect(ui.restoreButton.disabled).toBe(true);

    const meta = makeMeta('a', 2000);
    const snapshotPending = deferred<HistorySnapshot | null>();
    const second = setup([meta], {}, { loadSnapshot: () => snapshotPending.promise });
    second.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();
    expect(second.loadSnapshot).toHaveBeenCalledWith('a');
    second.cancelButton.click();
    expect(second.close).toHaveBeenCalledOnce();
    snapshotPending.resolve({ ...meta, content: '# 不应显示' });
    await settle();
    expect(second.previewEl.innerHTML).not.toContain('不应显示');
    expect(second.restoreButton.disabled).toBe(true);
  });

  it('加载列表失败时显示错误且仍可关闭', async () => {
    const ui = setup(
      [],
      {},
      {
        listSnapshots: async () => {
          throw new Error('boom');
        },
      },
    );
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();

    expect(ui.metaEl.textContent).toBe('加载历史版本失败：boom');
    expect(ui.bodyEl.hidden).toBe(true);
    expect(ui.emptyEl.hidden).toBe(true);
    expect(ui.restoreButton.disabled).toBe(true);
    expect(ui.copyButton.disabled).toBe(true);
    expect(ui.clearButton.disabled).toBe(true);

    ui.closeButton.click();
    expect(ui.close).toHaveBeenCalledOnce();
  });

  it('预览渲染失败时回退到纯文本，选中快照缺失时提示且禁用恢复', async () => {
    const items = [makeMeta('bad-render', 3000), makeMeta('missing', 2000)];
    const ui = setup(
      items,
      {},
      {
        loadSnapshot: async (id) =>
          id === 'missing' ? null : { ...items[0]!, content: '# 原始文本' },
        renderMarkdown: () => {
          throw new Error('render failed');
        },
      },
    );
    ui.controller.open({ docKey: 'doc-1', title: 'note.md' });
    await settle();

    expect(ui.previewEl.textContent).toBe('# 原始文本');
    expect(ui.restoreButton.disabled).toBe(false);

    itemButtons(ui.listEl)[1]?.click();
    await settle();
    expect(ui.previewEl.textContent).toBe('加载历史版本失败：未找到该版本');
    expect(ui.restoreButton.disabled).toBe(true);
    expect(ui.copyButton.disabled).toBe(true);
    expect(ui.clearButton.disabled).toBe(false);
  });
});
