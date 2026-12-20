import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';

export interface BatchTranslateTab {
  id: string;
  name: string;
  contents: string;
}

export interface BatchTranslatePreset {
  tabs: readonly BatchTranslateTab[];
  defaultTarget: string;
}

export interface BatchTranslateElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  languageInput: HTMLInputElement;
  selectAllInput: HTMLInputElement;
  listEl: HTMLElement;
  errorEl: HTMLElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
}

export interface BatchTranslateOptions {
  elements: BatchTranslateElements;
  translate: (text: string, target: string, signal: AbortSignal) => Promise<string>;
  onTranslated: (tab: BatchTranslateTab, markdown: string, target: string) => Promise<void> | void;
  onTargetUsed?: (target: string) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface BatchTranslateDialog {
  open(preset: BatchTranslatePreset): void;
}

interface RowState {
  tab: BatchTranslateTab;
  checkbox: HTMLInputElement;
  statusEl: HTMLSpanElement;
  empty: boolean;
}

export function createBatchTranslateDialog(options: BatchTranslateOptions): BatchTranslateDialog {
  const { elements } = options;
  let rows: RowState[] = [];
  let busy = false;
  let runToken = 0;
  let activeAborter: AbortController | null = null;
  let activeRow: RowState | null = null;
  let activeTarget = '';
  let runSuccess = 0;

  function setError(message: string): void {
    elements.errorEl.textContent = message;
    elements.errorEl.hidden = message === '';
  }

  function setRowStatus(
    row: RowState,
    message: string,
    tone?: 'success' | 'error' | 'warning',
  ): void {
    row.statusEl.textContent = message;
    if (tone === undefined) delete row.statusEl.dataset.tone;
    else row.statusEl.dataset.tone = tone;
  }

  function selectableRows(): RowState[] {
    return rows.filter((row) => !row.empty);
  }

  function syncSelectAll(): void {
    const selectable = selectableRows();
    const checked = selectable.filter((row) => row.checkbox.checked).length;
    elements.selectAllInput.disabled = busy || selectable.length === 0;
    elements.selectAllInput.checked = selectable.length > 0 && checked === selectable.length;
    elements.selectAllInput.indeterminate = checked > 0 && checked < selectable.length;
  }

  function syncControls(): void {
    elements.runButton.disabled = busy;
    elements.languageInput.disabled = busy;
    elements.cancelButton.textContent = t(busy ? '取消翻译' : '取消');
    for (const row of rows) {
      row.checkbox.disabled = busy || row.empty;
    }
    syncSelectAll();
  }

  function renderRows(tabs: readonly BatchTranslateTab[]): void {
    elements.listEl.replaceChildren();
    rows = tabs.map((tab) => {
      const empty = tab.contents.trim() === '';
      const rowEl = document.createElement('label');
      rowEl.className = 'batch-row';
      rowEl.setAttribute('role', 'listitem');
      if (empty) rowEl.dataset.empty = 'true';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.batchTabId = tab.id;
      checkbox.checked = !empty;
      checkbox.disabled = empty;
      checkbox.addEventListener('change', () => {
        if (!busy) syncSelectAll();
      });

      const nameEl = document.createElement('span');
      nameEl.className = 'batch-name';
      nameEl.textContent = tab.name;

      const sizeEl = document.createElement('span');
      sizeEl.className = 'batch-size';
      sizeEl.textContent = t('{count} 字符', { count: Array.from(tab.contents).length });

      const statusEl = document.createElement('span');
      statusEl.className = 'batch-status';
      statusEl.textContent = empty ? t('空文档') : t('等待中');

      rowEl.append(checkbox, nameEl, sizeEl, statusEl);
      elements.listEl.append(rowEl);
      return { tab, checkbox, statusEl, empty };
    });
  }

  function resetRowStatuses(): void {
    for (const row of rows) {
      if (row.empty) setRowStatus(row, t('空文档'));
      else if (row.checkbox.checked) setRowStatus(row, t('等待中'));
      else setRowStatus(row, t('未选择'));
    }
  }

  function open(preset: BatchTranslatePreset): void {
    runToken += 1;
    if (activeAborter !== null) {
      activeAborter.abort();
      activeAborter = null;
    }
    activeRow = null;
    runSuccess = 0;
    busy = false;
    setError('');
    elements.languageInput.value = preset.defaultTarget;
    elements.runButton.textContent = t('开始翻译');
    renderRows(preset.tabs);
    syncControls();
    if (!elements.dialog.open) elements.dialog.showModal();
    requestAnimationFrame(() => elements.languageInput.focus());
  }

  async function runBatch(
    selected: readonly RowState[],
    target: string,
    token: number,
  ): Promise<void> {
    let success = 0;
    let failed = 0;
    let cancelled = false;

    for (const row of selected) {
      if (token !== runToken) return;
      activeRow = row;
      setRowStatus(row, t('翻译中…'));
      const controller = new AbortController();
      activeAborter = controller;

      try {
        const markdown = await options.translate(row.tab.contents, target, controller.signal);
        if (token !== runToken) return;
        activeAborter = null;
        setRowStatus(row, t('已完成'), 'success');
        await options.onTranslated(row.tab, markdown, target);
        if (token !== runToken) return;
        success += 1;
        runSuccess = success;
      } catch (error) {
        if (token !== runToken) return;
        activeAborter = null;
        if (controller.signal.aborted) {
          setRowStatus(row, t('已取消'), 'warning');
          cancelled = true;
          break;
        }
        setRowStatus(row, t('失败：{error}', { error: errorMessage(error) }), 'error');
        failed += 1;
      }
    }

    if (token !== runToken) return;
    activeRow = null;
    activeAborter = null;
    busy = false;
    syncControls();

    if (cancelled) {
      if (success > 0) options.onTargetUsed?.(target);
      options.notify?.(t('已取消批量翻译'), 'info');
      return;
    }

    if (success > 0) options.onTargetUsed?.(target);
    options.notify?.(
      t('批量翻译完成：成功 {success}，失败 {failed}', { success, failed }),
      'success',
    );
  }

  function start(): void {
    if (busy) return;
    const target = elements.languageInput.value.trim();
    if (target === '') {
      setError(t('请先指定目标语言'));
      elements.languageInput.focus();
      return;
    }
    const selected = rows.filter((row) => !row.empty && row.checkbox.checked);
    if (selected.length === 0) {
      setError(t('请至少选择一个标签页'));
      return;
    }

    setError('');
    runToken += 1;
    const token = runToken;
    busy = true;
    activeRow = null;
    activeTarget = target;
    runSuccess = 0;
    resetRowStatuses();
    syncControls();
    void runBatch(selected, target, token);
  }

  function cancelRunning(): void {
    if (!busy) return;
    runToken += 1;
    if (activeAborter !== null) {
      activeAborter.abort();
      activeAborter = null;
    }
    const row = activeRow;
    activeRow = null;
    if (row !== null) setRowStatus(row, t('已取消'), 'warning');
    busy = false;
    syncControls();
    if (runSuccess > 0) options.onTargetUsed?.(activeTarget);
    options.notify?.(t('已取消批量翻译'), 'info');
  }

  elements.runButton.addEventListener('click', () => {
    start();
  });

  elements.languageInput.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (busy) return;
    start();
  });

  elements.selectAllInput.addEventListener('change', () => {
    if (busy) return;
    const next = elements.selectAllInput.checked;
    for (const row of rows) {
      if (!row.empty) row.checkbox.checked = next;
    }
    syncSelectAll();
  });

  elements.cancelButton.addEventListener('click', () => {
    if (busy) cancelRunning();
    else elements.dialog.close();
  });

  elements.closeButton.addEventListener('click', () => {
    if (busy) cancelRunning();
    else elements.dialog.close();
  });

  elements.dialog.addEventListener('cancel', (event: Event) => {
    if (busy) event.preventDefault();
  });

  elements.dialog.addEventListener('close', () => {
    runToken += 1;
    if (activeAborter !== null) {
      activeAborter.abort();
      activeAborter = null;
    }
    activeRow = null;
    if (busy) {
      busy = false;
      syncControls();
    }
  });

  return { open };
}
