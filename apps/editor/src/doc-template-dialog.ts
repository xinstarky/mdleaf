import {
  type DocTemplate,
  extractTemplateVariables,
  renderDocTemplate,
  templateVariableDefaults,
  templateVariableLabel,
} from './doc-templates.js';
import { t } from './i18n.js';

export interface DocTemplateDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  select: HTMLSelectElement;
  fields: HTMLElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
}

export interface DocTemplateDialogOptions {
  elements: DocTemplateDialogElements;
  onRun: (template: DocTemplate, content: string, title: string) => void;
}

export interface DocTemplateDialog {
  open(templates: readonly DocTemplate[]): void;
}

export function createDocTemplateDialog(options: DocTemplateDialogOptions): DocTemplateDialog {
  const { elements } = options;
  let templates: readonly DocTemplate[] = [];
  const values = new Map<string, string>();

  function selectedTemplate(): DocTemplate | undefined {
    const id = elements.select.value;
    return templates.find((template) => template.id === id);
  }

  function renderFields(template: DocTemplate): void {
    elements.fields.replaceChildren();
    const variables = extractTemplateVariables(template.content);
    if (variables.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'doc-template-no-vars';
      empty.textContent = t('该模板没有变量，点击「创建文档」直接生成');
      elements.fields.append(empty);
      return;
    }
    const defaults = templateVariableDefaults();
    variables.forEach((name, index) => {
      const field = document.createElement('div');
      field.className = 'field';

      const inputId = `doc-template-var-${index}`;
      const label = document.createElement('label');
      label.htmlFor = inputId;
      label.textContent = t(templateVariableLabel(name));

      const input = document.createElement('input');
      input.id = inputId;
      input.className = 'setting-input';
      input.type = 'text';
      input.autocomplete = 'off';
      input.dataset.docTemplateVar = name;
      input.value = values.has(name) ? (values.get(name) ?? '') : (defaults[name] ?? '');
      if (name === 'title') input.placeholder = t('未命名');
      input.addEventListener('input', () => {
        values.set(name, input.value);
      });

      field.append(label, input);
      elements.fields.append(field);
    });
  }

  elements.select.addEventListener('change', () => {
    const template = selectedTemplate();
    if (template !== undefined) renderFields(template);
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
    const fromInputs: Record<string, string> = {};
    for (const input of elements.fields.querySelectorAll<HTMLInputElement>(
      'input[data-doc-template-var]',
    )) {
      const name = input.dataset.docTemplateVar;
      if (name !== undefined) fromInputs[name] = input.value;
    }
    const merged = { ...templateVariableDefaults(), ...fromInputs };
    const content = renderDocTemplate(template, merged);
    const title = merged.title?.trim() ?? '';
    options.onRun(template, content, title);
    elements.dialog.close();
  });

  elements.dialog.addEventListener('cancel', (event: Event) => {
    event.preventDefault();
    elements.dialog.close();
  });

  return {
    open(nextTemplates: readonly DocTemplate[]): void {
      templates = nextTemplates;
      const first = nextTemplates[0];
      if (first === undefined) return;
      values.clear();
      elements.select.replaceChildren();
      for (const template of nextTemplates) {
        const option = document.createElement('option');
        option.value = template.id;
        option.textContent = t(template.name);
        elements.select.append(option);
      }
      elements.select.value = first.id;
      renderFields(first);
      if (!elements.dialog.open) elements.dialog.showModal();
      const firstInput = elements.fields.querySelector<HTMLInputElement>('input');
      (firstInput ?? elements.select).focus();
    },
  };
}
