import { wireDialogDismiss } from '../shared/dialog.js';
import { t } from '../shared/i18n.js';
import type { BatchExportFormat } from './batch-export.js';

export interface BatchExportDialogElements {
  dialog: HTMLDialogElement;
  formatSelect: HTMLSelectElement;
  closeButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
}

export interface BatchExportDialogOptions {
  elements: BatchExportDialogElements;
  onExport: (format: BatchExportFormat) => void;
}

export interface BatchExportDialog {
  open(): void;
}

const FORMAT_OPTIONS: readonly { id: BatchExportFormat; label: string }[] = [
  { id: 'html', label: '仅 HTML' },
  { id: 'pdf', label: '仅 PDF' },
  { id: 'both', label: 'HTML + PDF' },
];

export function createBatchExportDialog(options: BatchExportDialogOptions): BatchExportDialog {
  const { elements } = options;

  function fillOptions(): void {
    elements.formatSelect.replaceChildren();
    for (const format of FORMAT_OPTIONS) {
      const option = document.createElement('option');
      option.value = format.id;
      option.textContent = t(format.label);
      elements.formatSelect.append(option);
    }
    elements.formatSelect.value = 'html';
  }

  function run(): void {
    const format = FORMAT_OPTIONS.find((candidate) => candidate.id === elements.formatSelect.value);
    options.onExport(format?.id ?? 'html');
    elements.dialog.close();
  }

  wireDialogDismiss(elements.dialog, elements.closeButton, elements.cancelButton);

  elements.runButton.addEventListener('click', () => {
    run();
  });

  return {
    open(): void {
      fillOptions();
      if (!elements.dialog.open) elements.dialog.showModal();
      elements.formatSelect.focus();
    },
  };
}
