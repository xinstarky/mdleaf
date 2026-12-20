import { t } from '../shared/i18n.js';
import { icon } from '../shared/icons.js';

export interface LanguageComboboxOptions {
  input: HTMLInputElement;
  toggle: HTMLButtonElement;
  languages: readonly string[];
  /** 菜单无匹配项时的提示文案；默认使用语言选择器的提示。 */
  emptyMessage?: string | (() => string);
}

export interface LanguageCombobox {
  open(): void;
  close(): void;
  destroy(): void;
}

let counter = 0;

/**
 * 目标语言选择框：常用语言下拉 + 自定义输入。
 * 菜单挂在最近的 dialog（没有则 body）里，fixed 定位避免被对话框 / 抽屉裁剪或遮挡。
 */
export function createLanguageCombobox(options: LanguageComboboxOptions): LanguageCombobox {
  const { input, toggle, languages } = options;
  const wrapper = input.closest<HTMLElement>('.language-picker') ?? input.parentElement ?? input;
  const dialog = input.closest('dialog');
  const host: HTMLElement = dialog ?? document.body;
  counter += 1;
  const id = `language-menu-${counter}`;

  const menu = document.createElement('div');
  menu.className = 'language-menu';
  menu.id = id;
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;
  host.append(menu);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', id);
  toggle.setAttribute('aria-haspopup', 'listbox');

  let isOpen = false;
  let filter = '';
  let activeIndex = -1;
  let visible: string[] = [];
  let suppressInput = false;

  function matches(): string[] {
    const query = filter.trim().toLowerCase();
    if (query === '') return [...languages];
    return languages.filter((language) => language.toLowerCase().includes(query));
  }

  function render(): void {
    visible = matches();
    if (activeIndex >= visible.length) activeIndex = visible.length - 1;
    if (isOpen && activeIndex < 0 && visible.length > 0) {
      const selectedIndex = visible.indexOf(input.value.trim());
      activeIndex = Math.max(selectedIndex, 0);
    }

    menu.replaceChildren();
    const selectedValue = input.value.trim();
    if (visible.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'language-menu-empty';
      const { emptyMessage } = options;
      empty.textContent =
        emptyMessage === undefined
          ? t('没有匹配的语言，可直接输入自定义语言')
          : typeof emptyMessage === 'function'
            ? emptyMessage()
            : emptyMessage;
      menu.append(empty);
      input.removeAttribute('aria-activedescendant');
      return;
    }

    visible.forEach((language, index) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.id = `${id}-option-${index}`;
      option.className = 'language-option';
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(language === selectedValue));
      option.tabIndex = -1;
      if (language === selectedValue) option.classList.add('selected');
      if (index === activeIndex) option.classList.add('active');

      const label = document.createElement('span');
      label.textContent = language;
      option.append(label);
      if (language === selectedValue) {
        const check = document.createElement('span');
        check.className = 'language-option-check';
        check.innerHTML = icon('check', 14);
        option.append(check);
      }
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => select(language));
      menu.append(option);
    });

    if (activeIndex >= 0) {
      input.setAttribute('aria-activedescendant', `${id}-option-${activeIndex}`);
      menu.querySelector(`#${id}-option-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function position(): void {
    const rect = wrapper.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;
    const width = Math.min(Math.max(rect.width, 180), Math.max(160, viewportWidth - 16));
    const left = Math.min(Math.max(8, rect.left), Math.max(8, viewportWidth - width - 8));
    menu.style.width = `${width}px`;
    menu.style.left = `${left}px`;
    menu.style.top = '0px';
    const height = Math.min(menu.scrollHeight || menu.offsetHeight || 220, 260);
    const spaceBelow = viewportHeight - rect.bottom;
    const placeAbove = spaceBelow < height + 8 && rect.top > height + 8;
    const top = placeAbove ? Math.max(8, rect.top - height - 4) : rect.bottom + 4;
    menu.style.top = `${top}px`;
  }

  function open(initialFilter = ''): void {
    const wasOpen = isOpen;
    isOpen = true;
    filter = initialFilter;
    if (!wasOpen) {
      activeIndex = -1;
      menu.hidden = false;
      toggle.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-expanded', 'true');
    } else if (initialFilter === '') {
      activeIndex = -1;
    }
    render();
    position();
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    filter = '';
    activeIndex = -1;
    menu.hidden = true;
    toggle.classList.remove('open');
    input.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function select(language: string): void {
    suppressInput = true;
    try {
      input.value = language;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } finally {
      suppressInput = false;
    }
    close();
    input.focus();
  }

  function move(delta: number): void {
    if (!isOpen) open('');
    if (visible.length === 0) return;
    activeIndex =
      activeIndex < 0
        ? delta > 0
          ? 0
          : visible.length - 1
        : (activeIndex + delta + visible.length) % visible.length;
    render();
  }

  function onInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (isOpen) move(1);
      else open('');
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (isOpen) move(-1);
      else open('');
      return;
    }
    if (isOpen && event.key === 'Home') {
      event.preventDefault();
      activeIndex = 0;
      render();
      return;
    }
    if (isOpen && event.key === 'End') {
      event.preventDefault();
      activeIndex = visible.length - 1;
      render();
      return;
    }
    if (event.key === 'Enter' && isOpen) {
      event.preventDefault();
      const picked = visible[activeIndex];
      if (picked !== undefined) select(picked);
      else close();
      return;
    }
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') close();
  }

  function onInputChange(): void {
    if (suppressInput) return;
    filter = input.value;
    if (!isOpen) {
      isOpen = true;
      menu.hidden = false;
      toggle.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-expanded', 'true');
    }
    activeIndex = -1;
    render();
    position();
  }

  function onInputClick(): void {
    if (!isOpen) open('');
  }

  function onToggleMouseDown(event: MouseEvent): void {
    event.preventDefault();
  }

  function onToggleClick(): void {
    if (isOpen) close();
    else open('');
  }

  function onDocumentMouseDown(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (wrapper.contains(target) || menu.contains(target)) return;
    close();
  }

  function onWindowResize(): void {
    close();
  }

  function onDocumentScroll(event: Event): void {
    const target = event.target;
    if (target instanceof Node && menu.contains(target)) return;
    close();
  }

  input.addEventListener('keydown', onInputKeydown);
  input.addEventListener('input', onInputChange);
  input.addEventListener('click', onInputClick);
  toggle.addEventListener('mousedown', onToggleMouseDown);
  toggle.addEventListener('click', onToggleClick);
  document.addEventListener('mousedown', onDocumentMouseDown);
  window.addEventListener('resize', onWindowResize);
  document.addEventListener('scroll', onDocumentScroll, true);
  dialog?.addEventListener('close', close);

  return {
    open: () => open(''),
    close,
    destroy(): void {
      close();
      input.removeEventListener('keydown', onInputKeydown);
      input.removeEventListener('input', onInputChange);
      input.removeEventListener('click', onInputClick);
      toggle.removeEventListener('mousedown', onToggleMouseDown);
      toggle.removeEventListener('click', onToggleClick);
      document.removeEventListener('mousedown', onDocumentMouseDown);
      window.removeEventListener('resize', onWindowResize);
      document.removeEventListener('scroll', onDocumentScroll, true);
      dialog?.removeEventListener('close', close);
      menu.remove();
    },
  };
}
