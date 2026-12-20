import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import {
  formatSnapshotTime,
  type HistoryKind,
  type HistorySnapshot,
  type HistorySnapshotMeta,
} from './history.js';

export interface HistoryDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  metaEl: HTMLElement;
  emptyEl: HTMLElement;
  bodyEl: HTMLElement;
  listEl: HTMLElement;
  previewEl: HTMLElement;
  clearButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
  copyButton: HTMLButtonElement;
  restoreButton: HTMLButtonElement;
}

export interface HistoryDialogOptions {
  elements: HistoryDialogElements;
  listSnapshots: (docKey: string) => Promise<HistorySnapshotMeta[]>;
  loadSnapshot: (id: string) => Promise<HistorySnapshot | null>;
  renderMarkdown: (markdown: string) => string;
  copyText: (text: string) => Promise<void> | void;
  onRestore: (content: string, snapshot: HistorySnapshotMeta) => void;
  onClear: (docKey: string) => Promise<boolean>;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface HistoryDialog {
  open(preset: { docKey: string; title: string }): void;
}

export interface HistoryItemText {
  time: string;
  kind: string;
  size: string;
}

export function historyKindLabel(kind: HistoryKind): string {
  switch (kind) {
    case 'auto':
      return t('自动');
    case 'save':
      return t('保存');
    case 'before-restore':
      return t('恢复前');
  }
}

/** 列表项展示文案：时间、类型标签与字符数（纯函数便于单测）。 */
export function historyItemText(meta: HistorySnapshotMeta): HistoryItemText {
  return {
    time: formatSnapshotTime(meta.createdAt),
    kind: historyKindLabel(meta.kind),
    size: t('{count} 字符', { count: meta.size }),
  };
}

export function createHistoryDialog(options: HistoryDialogOptions): HistoryDialog {
  const { elements } = options;
  let currentDocKey = '';
  let currentTitle = '';
  let snapshots: HistorySnapshotMeta[] = [];
  let selectedId: string | null = null;
  let selectedMeta: HistorySnapshotMeta | null = null;
  let selectedContent: string | null = null;
  let listToken = 0;
  let previewToken = 0;
  let clearing = false;

  function setMeta(text: string): void {
    elements.metaEl.textContent = text;
  }

  function setBodyVisible(visible: boolean): void {
    elements.bodyEl.hidden = !visible;
  }

  function setEmptyVisible(visible: boolean): void {
    if (visible) {
      elements.emptyEl.textContent = t(
        '暂无历史版本。编辑停止约 30 秒、保存文件或打开此面板时会自动记录版本。',
      );
    }
    elements.emptyEl.hidden = !visible;
  }

  function syncActionStates(): void {
    const hasContent = selectedMeta !== null && selectedContent !== null;
    elements.restoreButton.disabled = !hasContent;
    elements.copyButton.disabled = !hasContent;
    elements.clearButton.disabled = snapshots.length === 0 || clearing;
  }

  function syncActiveItem(): void {
    for (const button of elements.listEl.querySelectorAll<HTMLButtonElement>(
      '[data-snapshot-id]',
    )) {
      const active = button.dataset.snapshotId === selectedId;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  }

  function createListItem(meta: HistorySnapshotMeta): HTMLElement {
    const entry = document.createElement('div');
    entry.className = 'history-entry';
    entry.setAttribute('role', 'listitem');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'history-item';
    button.dataset.snapshotId = meta.id;

    const text = historyItemText(meta);
    const timeEl = document.createElement('span');
    timeEl.className = 'history-item-time';
    timeEl.textContent = text.time;

    const metaRow = document.createElement('span');
    metaRow.className = 'history-item-meta';

    const kindEl = document.createElement('span');
    kindEl.className = 'history-item-kind';
    kindEl.dataset.kind = meta.kind;
    kindEl.textContent = text.kind;

    const sizeEl = document.createElement('span');
    sizeEl.className = 'history-item-size';
    sizeEl.textContent = text.size;

    metaRow.append(kindEl, sizeEl);
    button.append(timeEl, metaRow);
    button.addEventListener('click', () => {
      void selectSnapshot(meta);
    });
    entry.append(button);
    return entry;
  }

  function renderList(): void {
    elements.listEl.replaceChildren(...snapshots.map((meta) => createListItem(meta)));
    syncActiveItem();
  }

  function showPreviewError(error: unknown): void {
    elements.previewEl.textContent = t('加载历史版本失败：{error}', { error: errorMessage(error) });
  }

  async function selectSnapshot(meta: HistorySnapshotMeta): Promise<void> {
    selectedId = meta.id;
    selectedMeta = meta;
    selectedContent = null;
    syncActiveItem();
    syncActionStates();
    elements.previewEl.textContent = t('加载中…');

    const token = ++previewToken;
    try {
      const snapshot = await options.loadSnapshot(meta.id);
      if (token !== previewToken || selectedId !== meta.id) return;
      if (snapshot === null) {
        showPreviewError(t('未找到该版本'));
        return;
      }
      selectedContent = snapshot.content;
      try {
        elements.previewEl.innerHTML = options.renderMarkdown(snapshot.content);
      } catch {
        elements.previewEl.textContent = snapshot.content;
      }
      elements.previewEl.scrollTop = 0;
      syncActionStates();
    } catch (error) {
      if (token !== previewToken || selectedId !== meta.id) return;
      showPreviewError(error);
    }
  }

  function showListError(error: unknown): void {
    snapshots = [];
    selectedId = null;
    selectedMeta = null;
    selectedContent = null;
    previewToken += 1;
    elements.listEl.replaceChildren();
    elements.previewEl.replaceChildren();
    setBodyVisible(false);
    setEmptyVisible(false);
    setMeta(t('加载历史版本失败：{error}', { error: errorMessage(error) }));
    syncActionStates();
  }

  async function loadList(): Promise<void> {
    const token = ++listToken;
    const docKey = currentDocKey;
    snapshots = [];
    selectedId = null;
    selectedMeta = null;
    selectedContent = null;
    previewToken += 1;
    elements.listEl.replaceChildren();
    elements.previewEl.replaceChildren();
    setBodyVisible(false);
    setEmptyVisible(false);
    setMeta(`${currentTitle} · ${t('加载中…')}`);
    syncActionStates();

    try {
      const items = await options.listSnapshots(docKey);
      if (token !== listToken) return;
      snapshots = [...items];
      setMeta(t('{name} · {count} 个版本', { name: currentTitle, count: snapshots.length }));
      if (snapshots.length === 0) {
        setEmptyVisible(true);
        syncActionStates();
        return;
      }
      renderList();
      setBodyVisible(true);
      const latest = snapshots[0];
      if (latest !== undefined) await selectSnapshot(latest);
    } catch (error) {
      if (token !== listToken) return;
      showListError(error);
    }
  }

  async function clearHistory(): Promise<void> {
    if (clearing || snapshots.length === 0) return;
    const docKey = currentDocKey;
    clearing = true;
    syncActionStates();
    try {
      const cleared = await options.onClear(docKey);
      if (cleared !== true || docKey !== currentDocKey) return;
      if (elements.dialog.open) await loadList();
    } catch (error) {
      if (docKey === currentDocKey) {
        options.notify?.(t('清除历史版本失败：{error}', { error: errorMessage(error) }), 'error');
      }
    } finally {
      clearing = false;
      syncActionStates();
    }
  }

  function open(preset: { docKey: string; title: string }): void {
    currentDocKey = preset.docKey;
    currentTitle = preset.title;
    listToken += 1;
    previewToken += 1;
    snapshots = [];
    selectedId = null;
    selectedMeta = null;
    selectedContent = null;
    elements.listEl.replaceChildren();
    elements.previewEl.replaceChildren();
    setBodyVisible(false);
    setEmptyVisible(false);
    setMeta(`${currentTitle} · ${t('加载中…')}`);
    syncActionStates();
    if (!elements.dialog.open) elements.dialog.showModal();
    void loadList();
  }

  elements.dialog.addEventListener('close', () => {
    listToken += 1;
    previewToken += 1;
    selectedId = null;
    selectedMeta = null;
    selectedContent = null;
  });

  elements.closeButton.addEventListener('click', () => {
    elements.dialog.close();
  });

  elements.cancelButton.addEventListener('click', () => {
    elements.dialog.close();
  });

  elements.restoreButton.addEventListener('click', () => {
    const meta = selectedMeta;
    const content = selectedContent;
    if (meta === null || content === null) return;
    listToken += 1;
    previewToken += 1;
    elements.dialog.close();
    options.onRestore(content, meta);
  });

  elements.copyButton.addEventListener('click', () => {
    const content = selectedContent;
    if (content === null) return;
    void Promise.resolve()
      .then(() => options.copyText(content))
      .then(
        () => options.notify?.(t('已复制'), 'success'),
        (error: unknown) =>
          options.notify?.(t('复制失败：{error}', { error: errorMessage(error) }), 'error'),
      );
  });

  elements.clearButton.addEventListener('click', () => {
    void clearHistory();
  });

  return { open };
}
