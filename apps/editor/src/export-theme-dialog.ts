import {
  EXPORT_PAPER_SIZES,
  EXPORT_TEMPLATES,
  type ExportLayoutOptions,
  type ExportPaperId,
  type ExportTemplateId,
  findExportPaper,
} from './export-templates.js';
import { t } from './i18n.js';

export interface ExportThemeDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  select: HTMLSelectElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
  tocCheckbox: HTMLInputElement;
  headerInput: HTMLInputElement;
  footerInput: HTMLInputElement;
  paperSelect: HTMLSelectElement;
}

export interface ExportDialogConfig {
  templateId: ExportTemplateId;
  layout: ExportLayoutOptions;
}

export interface ExportThemeDialogOptions {
  elements: ExportThemeDialogElements;
  onExport: (config: ExportDialogConfig) => void;
}

export interface ExportThemeDialog {
  open(): void;
}

export function createExportThemeDialog(options: ExportThemeDialogOptions): ExportThemeDialog {
  const { elements } = options;

  function fillOptions(): void {
    elements.select.replaceChildren();
    for (const template of EXPORT_TEMPLATES) {
      const option = document.createElement('option');
      option.value = template.id;
      option.textContent = t(template.label);
      elements.select.append(option);
    }
    elements.select.value = 'default';

    elements.paperSelect.replaceChildren();
    for (const paper of EXPORT_PAPER_SIZES) {
      const option = document.createElement('option');
      option.value = paper.id;
      option.textContent = t(paper.label);
      elements.paperSelect.append(option);
    }
    elements.paperSelect.value = 'a4';
  }

  function run(): void {
    const id = elements.select.value;
    const template = EXPORT_TEMPLATES.find((candidate) => candidate.id === id);
    const templateId: ExportTemplateId = template?.id ?? 'default';
    const paper = findExportPaper(elements.paperSelect.value);
    options.onExport({
      templateId,
      layout: {
        includeToc: elements.tocCheckbox.checked,
        header: elements.headerInput.value.trim(),
        footer: elements.footerInput.value.trim(),
        paper: paper?.id ?? ('a4' as ExportPaperId),
      },
    });
    elements.dialog.close();
  }

  elements.closeButton.addEventListener('click', () => {
    elements.dialog.close();
  });

  elements.cancelButton.addEventListener('click', () => {
    elements.dialog.close();
  });

  elements.runButton.addEventListener('click', () => {
    run();
  });

  elements.dialog.addEventListener('cancel', (event: Event) => {
    event.preventDefault();
    elements.dialog.close();
  });

  return {
    open(): void {
      fillOptions();
      elements.tocCheckbox.checked = false;
      elements.headerInput.value = '';
      elements.footerInput.value = '';
      if (!elements.dialog.open) elements.dialog.showModal();
      elements.select.focus();
    },
  };
}
