import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { csvToMarkdownTable } from './csv-table.js';

interface CsvDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  input: HTMLTextAreaElement;
  headerInput: HTMLInputElement;
  errorEl: HTMLElement;
  previewEl: HTMLElement;
  cancelButton: HTMLButtonElement;
  insertButton: HTMLButtonElement;
}

export interface CsvDialogOptions {
  elements: CsvDialogElements;
  convert?: (text: string, header: boolean) => string;
  renderMarkdown: (markdown: string) => string;
  onInsert: (table: string) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface CsvDialog {
  open(): void;
}

export function createCsvDialog(options: CsvDialogOptions): CsvDialog {
  const { elements } = options;
  const convert =
    options.convert ?? ((text: string, header: boolean) => csvToMarkdownTable(text, { header }));
  let currentTable: string | null = null;

  function setError(message: string): void {
    elements.errorEl.textContent = message;
    elements.errorEl.hidden = message === '';
  }

  function disableInsert(): void {
    currentTable = null;
    elements.insertButton.disabled = true;
  }

  function clearPreview(): void {
    elements.previewEl.replaceChildren();
    elements.previewEl.hidden = true;
    disableInsert();
  }

  function updatePreview(): void {
    const text = elements.input.value;
    if (text.trim() === '') {
      setError('');
      clearPreview();
      return;
    }

    let table: string;
    try {
      table = convert(text, elements.headerInput.checked);
    } catch (error) {
      setError(t('CSV 转换失败：{error}', { error: errorMessage(error) }));
      clearPreview();
      return;
    }

    if (table.trim() === '') {
      setError('');
      clearPreview();
      return;
    }

    currentTable = table;
    setError('');
    try {
      elements.previewEl.innerHTML = options.renderMarkdown(table);
    } catch {
      elements.previewEl.textContent = table;
    }
    elements.previewEl.hidden = false;
    elements.insertButton.disabled = false;
  }

  function open(): void {
    elements.input.value = '';
    elements.headerInput.checked = true;
    setError('');
    elements.previewEl.replaceChildren();
    elements.previewEl.hidden = true;
    disableInsert();
    if (!elements.dialog.open) elements.dialog.showModal();
    requestAnimationFrame(() => elements.input.focus());
  }

  elements.input.addEventListener('input', () => updatePreview());
  elements.headerInput.addEventListener('change', () => updatePreview());

  elements.insertButton.addEventListener('click', () => {
    const table = currentTable;
    if (table === null) return;
    options.onInsert(table);
    elements.dialog.close();
  });

  elements.cancelButton.addEventListener('click', () => {
    elements.dialog.close();
  });
  elements.closeButton.addEventListener('click', () => {
    elements.dialog.close();
  });
  elements.dialog.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      elements.dialog.close();
    }
  });

  return { open };
}
