import type { PromptTemplate } from './ai-writing.js';

export interface PromptTemplateDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  select: HTMLSelectElement;
  preview: HTMLElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
}

export interface PromptTemplateDialogOptions {
  elements: PromptTemplateDialogElements;
  onRun: (template: PromptTemplate) => void;
}

export interface PromptTemplateDialog {
  open(templates: readonly PromptTemplate[]): void;
}

export function createPromptTemplateDialog(
  options: PromptTemplateDialogOptions,
): PromptTemplateDialog {
  const { elements } = options;
  let templates: readonly PromptTemplate[] = [];

  function selectedTemplate(): PromptTemplate | undefined {
    const index = Number.parseInt(elements.select.value, 10);
    if (!Number.isInteger(index) || index < 0 || index >= templates.length) return undefined;
    return templates[index];
  }

  function syncPreview(): void {
    const template = selectedTemplate();
    elements.preview.textContent = template?.prompt ?? '';
  }

  elements.select.addEventListener('change', () => {
    syncPreview();
  });

  elements.closeButton.addEventListener('click', () => {
    elements.dialog.close();
  });

  elements.cancelButton.addEventListener('click', () => {
    elements.dialog.close();
  });

  elements.runButton.addEventListener('click', () => {
    const template = selectedTemplate();
    if (template === undefined) return;
    elements.dialog.close();
    options.onRun(template);
  });

  elements.dialog.addEventListener('cancel', (event: Event) => {
    event.preventDefault();
    elements.dialog.close();
  });

  return {
    open(nextTemplates: readonly PromptTemplate[]): void {
      templates = nextTemplates;
      elements.select.replaceChildren();
      nextTemplates.forEach((template, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = template.name;
        elements.select.append(option);
      });
      elements.select.value = nextTemplates.length > 0 ? '0' : '';
      syncPreview();
      if (!elements.dialog.open) elements.dialog.showModal();
      elements.select.focus();
    },
  };
}
