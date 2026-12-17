import { EXPORT_TEMPLATES, type ExportTemplateId } from './export-templates.js';
import { t } from './i18n.js';
import type { StaticSiteConfig } from './static-site.js';

export interface StaticSiteDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  titleInput: HTMLInputElement;
  templateSelect: HTMLSelectElement;
  tocCheckbox: HTMLInputElement;
  homeCheckbox: HTMLInputElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
}

export interface StaticSiteDialogOptions {
  elements: StaticSiteDialogElements;
  onRun: (config: StaticSiteConfig) => void;
}

export interface StaticSiteDialog {
  open(defaultTitle: string): void;
}

function defaultSiteTitle(): string {
  return t('我的文档站点');
}

export function createStaticSiteDialog(options: StaticSiteDialogOptions): StaticSiteDialog {
  const { elements } = options;

  function fillTemplates(): void {
    elements.templateSelect.replaceChildren();
    for (const template of EXPORT_TEMPLATES) {
      const option = document.createElement('option');
      option.value = template.id;
      option.textContent = t(template.label);
      elements.templateSelect.append(option);
    }
    elements.templateSelect.value = 'default';
  }

  function selectedTemplateId(): ExportTemplateId {
    const id = elements.templateSelect.value;
    const template = EXPORT_TEMPLATES.find((candidate) => candidate.id === id);
    return template?.id ?? 'default';
  }

  function run(): void {
    const siteTitle = elements.titleInput.value.trim() || defaultSiteTitle();
    options.onRun({
      siteTitle,
      templateId: selectedTemplateId(),
      layout: {
        includeToc: elements.tocCheckbox.checked,
        paper: 'a4',
        header: '',
        footer: '',
      },
      includeHome: elements.homeCheckbox.checked,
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
    open(defaultTitle: string): void {
      fillTemplates();
      const title = defaultTitle.trim();
      elements.titleInput.value = title === '' ? defaultSiteTitle() : title;
      elements.tocCheckbox.checked = true;
      elements.homeCheckbox.checked = true;
      if (!elements.dialog.open) elements.dialog.showModal();
      elements.titleInput.focus();
    },
  };
}
