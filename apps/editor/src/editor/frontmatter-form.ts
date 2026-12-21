import { t } from '../shared/i18n.js';
import {
  ensureFrontmatter,
  type FrontmatterField,
  type ParsedFrontmatter,
  parseFrontmatter,
  removeFrontmatterField,
  setFrontmatterField,
} from './frontmatter-model.js';

interface FrontmatterFormElements {
  card: HTMLElement;
  container: HTMLElement;
}

export interface FrontmatterFormOptions {
  elements: FrontmatterFormElements;
  getMarkdown: () => string;
  applyMarkdown: (nextMarkdown: string) => void;
  notify?: (message: string, kind?: 'error') => void;
}

export interface FrontmatterForm {
  /** 按当前 markdown 同步表单；在容器内输入框聚焦时跳过 DOM 重建，失焦后补渲染 */
  render(markdown: string): void;
}

const NO_BLOCK_SIGNATURE = '\u0000no-frontmatter';
const RESERVED_FIELDS = new Set(['title', 'tags', 'date']);
const FIELD_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/u;

function splitList(value: string): string[] {
  return value
    .split(/[,，]/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

function fieldText(field: FrontmatterField | undefined): string {
  if (field === undefined) return '';
  return Array.isArray(field.value) ? field.value.join(', ') : field.value;
}

function createInput(className: string, placeholder: string, value: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = className;
  input.placeholder = placeholder;
  input.value = value;
  return input;
}

export function createFrontmatterForm(options: FrontmatterFormOptions): FrontmatterForm {
  const { elements } = options;
  const { container } = elements;

  let pendingMarkdown = '';
  let renderedSignature: string | null = null;
  let needsRender = false;
  let flushQueued = false;

  const signatureOf = (markdown: string): string => {
    const parsed = parseFrontmatter(markdown);
    return parsed === null
      ? NO_BLOCK_SIGNATURE
      : markdown.slice(parsed.block.start, parsed.block.end);
  };

  const isFocused = (): boolean =>
    container.contains(document.activeElement) || elements.card.contains(document.activeElement);

  const applyField = (key: string, value: string | string[]): void => {
    const current = options.getMarkdown();
    const next = setFrontmatterField(current, key, value);
    if (next === current) return;
    options.applyMarkdown(next);
    pendingMarkdown = next;
    render(pendingMarkdown);
  };

  const applyRemove = (key: string): void => {
    const current = options.getMarkdown();
    const next = removeFrontmatterField(current, key);
    if (next === current) return;
    options.applyMarkdown(next);
    renderNow(next);
  };

  const buildEmpty = (): void => {
    // 空状态只保留一个紧凑按钮，不再显示占位文案
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'frontmatter-action frontmatter-action-empty';
    button.textContent = `＋ ${t('添加文档信息')}`;
    button.addEventListener('click', () => {
      const next = ensureFrontmatter(options.getMarkdown());
      options.applyMarkdown(next);
      renderNow(next);
    });
    container.replaceChildren(button);
  };

  const buildForm = (parsed: ParsedFrontmatter): void => {
    const dl = document.createElement('dl');
    const fields = parsed.fields;

    const appendRow = (labelText: string, control: HTMLElement): void => {
      const dt = document.createElement('dt');
      dt.textContent = labelText;
      const dd = document.createElement('dd');
      dd.append(control);
      dl.append(dt, dd);
    };

    // 标题
    const titleInput = createInput(
      'frontmatter-input',
      t('未设置'),
      fieldText(fields.find((field) => field.key === 'title')),
    );
    titleInput.dataset.frontmatterField = 'title';
    titleInput.addEventListener('change', () => {
      applyField('title', titleInput.value.trim());
    });
    appendRow(t('标题'), titleInput);

    // 标签
    const tagsInput = createInput(
      'frontmatter-input',
      t('用逗号分隔'),
      fieldText(fields.find((field) => field.key === 'tags')),
    );
    tagsInput.dataset.frontmatterField = 'tags';
    tagsInput.addEventListener('change', () => {
      applyField('tags', splitList(tagsInput.value));
    });
    appendRow(t('标签'), tagsInput);

    // 日期
    const dateInput = createInput(
      'frontmatter-input',
      'YYYY-MM-DD',
      fieldText(fields.find((field) => field.key === 'date')),
    );
    dateInput.dataset.frontmatterField = 'date';
    dateInput.addEventListener('change', () => {
      applyField('date', dateInput.value.trim());
    });
    appendRow(t('日期'), dateInput);

    // 自定义字段
    for (const field of fields) {
      if (RESERVED_FIELDS.has(field.key)) continue;
      const dt = document.createElement('dt');
      dt.textContent = field.key;
      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'frontmatter-remove';
      removeButton.title = t('删除字段');
      removeButton.textContent = '×';
      removeButton.addEventListener('click', () => {
        applyRemove(field.key);
      });
      dt.append(removeButton);

      const input = createInput('frontmatter-input', '', fieldText(field));
      input.dataset.frontmatterCustom = field.key;
      input.addEventListener('change', () => {
        if (field.kind === 'list') {
          applyField(field.key, splitList(input.value));
        } else {
          applyField(field.key, input.value.trim());
        }
      });

      const dd = document.createElement('dd');
      dd.append(input);
      dl.append(dt, dd);
    }

    // 新增自定义字段：默认收起，点击小按钮展开
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'frontmatter-add-toggle';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.textContent = `＋ ${t('添加字段')}`;
    const addRow = document.createElement('div');
    addRow.className = 'frontmatter-add-row';
    addRow.hidden = true;
    const keyInput = createInput('frontmatter-new-key', t('字段名'), '');
    const valueInput = createInput('frontmatter-new-value', t('字段值'), '');
    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'frontmatter-add';
    addButton.textContent = t('添加');

    const commitAdd = (): void => {
      const key = keyInput.value.trim();
      if (!FIELD_KEY_PATTERN.test(key)) {
        options.notify?.(t('字段名无效：请使用字母、数字、下划线、点或短横线'), 'error');
        return;
      }
      const rawValue = valueInput.value;
      const current = options.getMarkdown();
      const existing = parseFrontmatter(current)?.fields.find((field) => field.key === key);
      let value: string | string[];
      if (key === 'tags' || existing?.kind === 'list') {
        value = splitList(rawValue);
      } else {
        value = rawValue.trim();
      }
      const next = setFrontmatterField(current, key, value);
      if (next !== current) {
        options.applyMarkdown(next);
        renderNow(next);
        return;
      }
      keyInput.value = '';
      valueInput.value = '';
    };

    toggle.addEventListener('click', () => {
      const expanding = addRow.hidden;
      addRow.hidden = !expanding;
      toggle.setAttribute('aria-expanded', String(expanding));
      if (expanding) keyInput.focus();
    });
    addButton.addEventListener('click', commitAdd);
    valueInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      commitAdd();
    });

    addRow.append(keyInput, valueInput, addButton);
    container.replaceChildren(dl, toggle, addRow);
  };

  const renderNow = (markdown: string): void => {
    pendingMarkdown = markdown;
    const parsed = parseFrontmatter(markdown);
    renderedSignature =
      parsed === null ? NO_BLOCK_SIGNATURE : markdown.slice(parsed.block.start, parsed.block.end);
    needsRender = false;
    if (parsed === null) {
      buildEmpty();
      return;
    }
    buildForm(parsed);
  };

  const render = (markdown: string): void => {
    pendingMarkdown = markdown;
    if (renderedSignature !== null && signatureOf(markdown) === renderedSignature) {
      needsRender = false;
      return;
    }
    if (isFocused()) {
      needsRender = true;
      return;
    }
    renderNow(markdown);
  };

  container.addEventListener('focusout', () => {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      if (renderedSignature === null || isFocused()) return;
      if (needsRender || signatureOf(pendingMarkdown) !== renderedSignature) {
        renderNow(pendingMarkdown);
      }
    });
  });

  return { render };
}
