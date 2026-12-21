// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createFrontmatterForm } from '../../src/editor/frontmatter-form.js';

function setup(initial: string) {
  const card = document.createElement('div');
  const container = document.createElement('div');
  card.append(container);
  document.body.append(card);
  let markdown = initial;
  const applyMarkdown = vi.fn((next: string) => {
    markdown = next;
  });
  const notify = vi.fn();
  const form = createFrontmatterForm({
    elements: { card, container },
    getMarkdown: () => markdown,
    applyMarkdown,
    notify,
  });
  return {
    card,
    container,
    form,
    applyMarkdown,
    notify,
    getMarkdown: () => markdown,
  };
}

function dispatchChange(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('frontmatter-form 空状态', () => {
  it('无 frontmatter 时只显示添加按钮，点击后创建空块并渲染表单', () => {
    const { container, form, applyMarkdown, getMarkdown } = setup('# Hello');
    form.render('# Hello');
    expect(container.querySelector('.frontmatter-empty')).toBeNull();
    expect(container.childElementCount).toBe(1);
    const button = container.querySelector<HTMLButtonElement>('.frontmatter-action');
    expect(button?.classList.contains('frontmatter-action-empty')).toBe(true);
    expect(button?.textContent).toBe('＋ 添加文档信息');
    button?.click();
    expect(applyMarkdown).toHaveBeenCalledTimes(1);
    expect(getMarkdown()).toBe('---\n---\n\n# Hello');
    expect(container.querySelector('.frontmatter-action')).toBeNull();
    expect(container.querySelector('[data-frontmatter-field="title"]')).not.toBeNull();
    expect(container.querySelector('[data-frontmatter-field="tags"]')).not.toBeNull();
    expect(container.querySelector('[data-frontmatter-field="date"]')).not.toBeNull();
  });
});

describe('frontmatter-form 编辑字段', () => {
  const doc = [
    '---',
    'title: Old',
    'tags: [a, b]',
    'date: 2024-01-01',
    'author: Alice',
    'keywords:',
    '  - one',
    '  - two',
    '---',
    '',
    '# Body',
  ].join('\n');

  it('渲染标题、标签、日期与自定义字段的输入框与值', () => {
    const { container, form } = setup(doc);
    form.render(doc);
    const title = container.querySelector<HTMLInputElement>('[data-frontmatter-field="title"]');
    const tags = container.querySelector<HTMLInputElement>('[data-frontmatter-field="tags"]');
    const date = container.querySelector<HTMLInputElement>('[data-frontmatter-field="date"]');
    const author = container.querySelector<HTMLInputElement>('[data-frontmatter-custom="author"]');
    const keywords = container.querySelector<HTMLInputElement>(
      '[data-frontmatter-custom="keywords"]',
    );
    expect(title?.value).toBe('Old');
    expect(tags?.value).toBe('a, b');
    expect(date?.value).toBe('2024-01-01');
    expect(author?.value).toBe('Alice');
    expect(keywords?.value).toBe('one, two');
    expect(container.querySelectorAll('.frontmatter-remove')).toHaveLength(2);
  });

  it('修改标题触发 change 更新 frontmatter 并保留其他字段', () => {
    const { container, form, applyMarkdown, getMarkdown } = setup(doc);
    form.render(doc);
    const title = container.querySelector<HTMLInputElement>('[data-frontmatter-field="title"]')!;
    dispatchChange(title, '  New Title  ');
    expect(applyMarkdown).toHaveBeenCalledTimes(1);
    expect(getMarkdown()).toContain('title: New Title');
    expect(getMarkdown()).toContain('tags: [a, b]');
    expect(getMarkdown()).toContain('author: Alice');
  });

  it('修改标签为数组，清空则删除字段', () => {
    const { container, form, getMarkdown } = setup(doc);
    form.render(doc);
    const tags = container.querySelector<HTMLInputElement>('[data-frontmatter-field="tags"]')!;
    dispatchChange(tags, 'x，y, , z');
    expect(getMarkdown()).toContain('tags: [x, y, z]');
    dispatchChange(tags, ' , ');
    expect(getMarkdown()).not.toContain('tags:');
  });

  it('修改与清空日期', () => {
    const { container, form, getMarkdown } = setup(doc);
    form.render(doc);
    const date = container.querySelector<HTMLInputElement>('[data-frontmatter-field="date"]')!;
    dispatchChange(date, '2025-12-31');
    expect(getMarkdown()).toContain('date: 2025-12-31');
    dispatchChange(date, '');
    expect(getMarkdown()).not.toContain('date:');
  });

  it('编辑与删除自定义字段', () => {
    const { container, form, getMarkdown } = setup(doc);
    form.render(doc);
    const author = container.querySelector<HTMLInputElement>('[data-frontmatter-custom="author"]')!;
    dispatchChange(author, 'Bob');
    expect(getMarkdown()).toContain('author: Bob');
    const keywords = document.querySelector<HTMLInputElement>(
      '[data-frontmatter-custom="keywords"]',
    );
    expect(keywords).not.toBeNull();

    const removeButtons = container.querySelectorAll<HTMLButtonElement>('.frontmatter-remove');
    removeButtons[0]!.click();
    expect(container.querySelector('[data-frontmatter-custom="author"]')).toBeNull();
    expect(getMarkdown()).not.toContain('author:');
    expect(getMarkdown()).toContain('keywords:');
  });

  it('新增字段行默认收起，点击展开按钮后显示并聚焦，再次点击收起', () => {
    const { container, form } = setup(doc);
    form.render(doc);
    const toggle = container.querySelector<HTMLButtonElement>('.frontmatter-add-toggle')!;
    const addRow = container.querySelector<HTMLDivElement>('.frontmatter-add-row')!;
    const keyInput = container.querySelector<HTMLInputElement>('.frontmatter-new-key')!;
    expect(toggle.textContent).toBe('＋ 添加字段');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(addRow.hidden).toBe(true);

    toggle.click();
    expect(addRow.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(keyInput);

    toggle.click();
    expect(addRow.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('添加新自定义字段：非法 key 不应用并提示，合法 key 写入后收起并清空输入', () => {
    const { container, form, applyMarkdown, notify, getMarkdown } = setup(doc);
    form.render(doc);
    container.querySelector<HTMLButtonElement>('.frontmatter-add-toggle')!.click();
    const keyInput = container.querySelector<HTMLInputElement>('.frontmatter-new-key')!;
    const valueInput = container.querySelector<HTMLInputElement>('.frontmatter-new-value')!;
    const addButton = container.querySelector<HTMLButtonElement>('.frontmatter-add')!;

    keyInput.value = '1bad key';
    valueInput.value = 'x';
    addButton.click();
    expect(applyMarkdown).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      '字段名无效：请使用字母、数字、下划线、点或短横线',
      'error',
    );
    expect(container.querySelector<HTMLDivElement>('.frontmatter-add-row')!.hidden).toBe(false);
    expect(container.querySelector('.frontmatter-add-toggle')?.getAttribute('aria-expanded')).toBe(
      'true',
    );

    keyInput.value = 'category';
    valueInput.value = 'Tech';
    valueInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(applyMarkdown).toHaveBeenCalledTimes(1);
    expect(getMarkdown()).toContain('category: Tech');

    // 添加成功后重新渲染为收起状态
    const freshRow = container.querySelector<HTMLDivElement>('.frontmatter-add-row')!;
    expect(freshRow.hidden).toBe(true);
    expect(container.querySelector('.frontmatter-add-toggle')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    container.querySelector<HTMLButtonElement>('.frontmatter-add-toggle')!.click();
    const freshKey = container.querySelector<HTMLInputElement>('.frontmatter-new-key')!;
    const freshValue = container.querySelector<HTMLInputElement>('.frontmatter-new-value')!;
    expect(freshKey).not.toBe(keyInput);
    expect(freshKey.value).toBe('');
    expect(freshValue.value).toBe('');
  });

  it('添加与保留字段同名的键时更新旧值', () => {
    const { container, form, getMarkdown } = setup(doc);
    form.render(doc);
    container.querySelector<HTMLButtonElement>('.frontmatter-add-toggle')!.click();
    const keyInput = container.querySelector<HTMLInputElement>('.frontmatter-new-key')!;
    const valueInput = container.querySelector<HTMLInputElement>('.frontmatter-new-value')!;
    const addButton = container.querySelector<HTMLButtonElement>('.frontmatter-add')!;
    keyInput.value = 'tags';
    valueInput.value = 'c, d';
    addButton.click();
    expect(getMarkdown()).toContain('tags: [c, d]');
    expect(getMarkdown()).not.toContain('tags: [a, b]');
  });
});

describe('frontmatter-form 聚焦保护', () => {
  it('聚焦容器内输入框时 render 不重建 DOM，失焦后补刷新', async () => {
    const { container, form } = setup('---\ntitle: One\n---\nbody');
    form.render('---\ntitle: One\n---\nbody');
    const title = container.querySelector<HTMLInputElement>('[data-frontmatter-field="title"]')!;
    title.focus();
    expect(document.activeElement).toBe(title);

    form.render('---\ntitle: Two\n---\nbody');
    expect(container.querySelector('[data-frontmatter-field="title"]')).toBe(title);
    expect(title.value).toBe('One');

    title.blur();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const next = container.querySelector<HTMLInputElement>('[data-frontmatter-field="title"]')!;
    expect(next).not.toBe(title);
    expect(next.value).toBe('Two');
  });
});
