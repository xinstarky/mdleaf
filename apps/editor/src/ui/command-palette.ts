import { t } from '../shared/i18n.js';
export interface PaletteCommand {
  readonly label: string;
  readonly hint: string;
  readonly keywords: string;
  readonly run: () => void;
}

export function filterPalette(
  commands: readonly PaletteCommand[],
  query: string,
): readonly PaletteCommand[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return commands;
  return commands.filter((command) =>
    `${command.label} ${command.keywords}`.toLowerCase().includes(needle),
  );
}

export interface CommandPaletteOptions {
  dialog: HTMLDialogElement;
  input: HTMLInputElement;
  list: HTMLDivElement;
  getCommands: () => readonly PaletteCommand[];
  onBeforeOpen?: (() => void) | undefined;
  onAfterClose?: (() => void) | undefined;
}

export interface CommandPalette {
  open(): void;
}

/** Ctrl+Shift+P 命令面板：渲染、键盘导航与执行都在这里。 */
export function createCommandPalette(options: CommandPaletteOptions): CommandPalette {
  const { dialog, input, list } = options;
  let items: readonly PaletteCommand[] = [];
  let index = 0;

  function render(): void {
    items = filterPalette(options.getCommands(), input.value);
    if (index >= items.length) index = Math.max(0, items.length - 1);
    list.replaceChildren();
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'command-empty';
      empty.textContent = t('没有匹配的命令');
      list.append(empty);
      list.removeAttribute('aria-activedescendant');
      return;
    }

    items.forEach((command, rowIndex) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.id = `command-row-${rowIndex}`;
      row.className = 'command-row';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(rowIndex === index));
      row.tabIndex = -1;
      const label = document.createElement('span');
      label.textContent = command.label;
      const hint = document.createElement('span');
      hint.className = 'command-hint';
      hint.textContent = command.hint;
      row.append(label, hint);
      row.addEventListener('click', () => run(command));
      list.append(row);
    });
    list.setAttribute('aria-activedescendant', `command-row-${index}`);
    list.querySelector(`#command-row-${index}`)?.scrollIntoView({ block: 'nearest' });
  }

  function move(delta: number): void {
    if (items.length === 0) return;
    index = (index + delta + items.length) % Math.max(1, items.length);
    render();
  }

  function run(command: PaletteCommand): void {
    dialog.close();
    // 等原生 dialog 的 close 事件走完，再打开设置等下一个模态框
    window.setTimeout(() => command.run(), 0);
  }

  function open(): void {
    options.onBeforeOpen?.();
    input.value = '';
    index = 0;
    render();
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => input.focus());
  }

  input.addEventListener('input', () => {
    index = 0;
    render();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      index = event.key === 'Home' ? 0 : items.length - 1;
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const command = items[index];
      if (command !== undefined) run(command);
    }
  });

  dialog.addEventListener('close', () => {
    if (document.activeElement === document.body) options.onAfterClose?.();
  });

  return { open };
}
