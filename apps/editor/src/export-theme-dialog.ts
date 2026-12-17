import { EXPORT_TEMPLATES, type ExportTemplateId } from './export-templates.js';
import { t } from './i18n.js';

export interface ExportThemeDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  select: HTMLSelectElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
}

export interface ExportThemeDialogOptions {
  elements: ExportThemeDialogElements;
  onExport: (templateId: ExportTemplateId) => void;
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
  }

  function run(): void {
    const id = elements.select.value;
    const template = EXPORT_TEMPLATES.find((candidate) => candidate.id === id);
    const templateId: ExportTemplateId = template?.id ?? 'default';
    options.onExport(templateId);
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
      if (!elements.dialog.open) elements.dialog.showModal();
      elements.select.focus();
    },
  };
}
