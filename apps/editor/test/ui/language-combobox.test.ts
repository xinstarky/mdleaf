// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLanguageCombobox,
  type LanguageCombobox,
  type LanguageComboboxOptions,
} from '../../src/ui/language-combobox.js';

const LANGUAGES = ['中文', 'English', '日本語', 'Français'] as const;

function setup(initial = 'English', extra: Partial<LanguageComboboxOptions> = {}) {
  const wrapper = document.createElement('div');
  wrapper.className = 'language-picker';
  const input = document.createElement('input');
  input.value = initial;
  const toggle = document.createElement('button');
  wrapper.append(input, toggle);
  document.body.append(wrapper);
  const combobox = createLanguageCombobox({
    input,
    toggle,
    languages: LANGUAGES,
    ...extra,
  });
  return { wrapper, input, toggle, combobox };
}

const cleanups: { combobox: LanguageCombobox; wrapper: HTMLElement }[] = [];

function track(ctx: ReturnType<typeof setup>) {
  cleanups.push({ combobox: ctx.combobox, wrapper: ctx.wrapper });
  return ctx;
}

afterEach(() => {
  for (const entry of cleanups.splice(0)) {
    entry.combobox.destroy();
    entry.wrapper.remove();
  }
  document.body.replaceChildren();
});

describe('language-combobox', () => {
  it('点击开关展开全部语言并标记当前语言', () => {
    const { toggle, input, combobox } = track(setup('English'));
    toggle.click();
    const menu = document.getElementById(input.getAttribute('aria-controls') ?? '');
    expect(menu?.hidden).toBe(false);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.classList.contains('open')).toBe(true);
    const options = menu?.querySelectorAll('.language-option') ?? [];
    expect(options).toHaveLength(LANGUAGES.length);
    const selected = menu?.querySelector('.language-option.selected');
    expect(selected?.textContent).toContain('English');
    expect(selected?.querySelector('.language-option-check')).not.toBeNull();

    combobox.close();
    expect(menu?.hidden).toBe(true);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('选择选项写回输入框并派发 input / change 事件', () => {
    const { input, toggle } = track(setup());
    const onInput = vi.fn();
    const onChange = vi.fn();
    input.addEventListener('input', onInput);
    input.addEventListener('change', onChange);
    toggle.click();
    const option = [...document.querySelectorAll<HTMLButtonElement>('.language-option')].find(
      (button) => button.textContent?.includes('日本語'),
    );
    option?.click();
    expect(input.value).toBe('日本語');
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('输入过滤后回车选中匹配项', () => {
    const { input } = track(setup(''));
    const onChange = vi.fn();
    input.addEventListener('change', onChange);
    input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    input.value = 'fran';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const options = [...document.querySelectorAll<HTMLButtonElement>('.language-option')];
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain('Français');

    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(input.value).toBe('Français');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('方向键导航并回车选择', () => {
    const { input, toggle } = track(setup(''));
    toggle.click();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    );
    const active = document.querySelector('.language-option.active');
    expect(active?.textContent).toContain('English');
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(input.value).toBe('English');

    input.value = '';
    toggle.click();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    );
    const last = document.querySelector('.language-option.active');
    expect(last?.textContent).toContain('Français');
  });

  it('Esc 关闭菜单并阻止事件冒泡', () => {
    const { input, toggle } = track(setup());
    toggle.click();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('无匹配项时显示提示，回车只关闭菜单并保留自定义输入', () => {
    const { input } = track(setup(''));
    input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    input.value = 'Klingon';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.querySelector('.language-menu-empty')?.textContent).toContain('自定义');
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(input.value).toBe('Klingon');
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('点击外部区域关闭菜单', () => {
    const { input, toggle } = track(setup());
    const outside = document.createElement('div');
    document.body.append(outside);
    toggle.click();
    expect(input.getAttribute('aria-expanded')).toBe('true');
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('菜单挂在最近的 dialog 内而不是 body，避免被模态框遮挡', () => {
    const dialog = document.createElement('dialog');
    const wrapper = document.createElement('div');
    wrapper.className = 'language-picker';
    const input = document.createElement('input');
    const toggle = document.createElement('button');
    wrapper.append(input, toggle);
    dialog.append(wrapper);
    document.body.append(dialog);
    const combobox = createLanguageCombobox({ input, toggle, languages: LANGUAGES });
    cleanups.push({ combobox, wrapper });
    toggle.click();
    const menu = document.getElementById(input.getAttribute('aria-controls') ?? '');
    expect(menu?.parentElement).toBe(dialog);

    dialog.dispatchEvent(new Event('close'));
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('Tab 键关闭菜单', () => {
    const { input, toggle } = track(setup());
    toggle.click();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('emptyMessage 支持字符串与函数，且原文不变时保持默认提示', () => {
    const menuFor = (input: HTMLInputElement): HTMLElement | null =>
      document.getElementById(input.getAttribute('aria-controls') ?? '');
    const str = track(setup('', { emptyMessage: '没有匹配的模型，可直接输入自定义模型' }));
    str.input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    str.input.value = 'no-such';
    str.input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(menuFor(str.input)?.querySelector('.language-menu-empty')?.textContent).toBe(
      '没有匹配的模型，可直接输入自定义模型',
    );
    str.combobox.close();
    str.wrapper.remove();

    const fn = vi.fn(() => 'custom empty hint');
    const dynamic = track(setup('', { emptyMessage: fn }));
    dynamic.input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    dynamic.input.value = 'no-such';
    dynamic.input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(menuFor(dynamic.input)?.querySelector('.language-menu-empty')?.textContent).toBe(
      'custom empty hint',
    );
    expect(fn).toHaveBeenCalled();

    const fallback = track(setup(''));
    fallback.input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fallback.input.value = 'no-such';
    fallback.input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(menuFor(fallback.input)?.querySelector('.language-menu-empty')?.textContent).toContain(
      '自定义语言',
    );
  });

  it('按引用读取 languages，支持调用方就地增删选项', () => {
    const languages: string[] = ['alpha'];
    const { input, toggle } = track(setup('', { languages }));
    toggle.click();
    expect(document.querySelectorAll('.language-option')).toHaveLength(1);

    languages.push('beta');
    toggle.click();
    toggle.click();
    expect(document.querySelectorAll('.language-option')).toHaveLength(2);
    expect(document.body.textContent).toContain('beta');

    languages.length = 0;
    toggle.click();
    input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.querySelectorAll('.language-option')).toHaveLength(0);
    expect(document.querySelector('.language-menu-empty')).not.toBeNull();
  });
});
