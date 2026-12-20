interface ContextMenuItem {
  type?: 'item';
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  run: () => void | Promise<void>;
}

interface ContextMenuSeparator {
  type: 'separator';
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator;

export interface ContextMenuOptions {
  onOpen?: () => void;
  onClose?: () => void;
}

export interface ContextMenuController {
  open(clientX: number, clientY: number, entries: readonly ContextMenuEntry[]): void;
  close(): void;
  isOpen(): boolean;
}

const VIEWPORT_MARGIN = 8;

function isSeparator(entry: ContextMenuEntry): entry is ContextMenuSeparator {
  return entry.type === 'separator';
}

/** 自定义右键菜单：定位避让视口、键盘导航、焦点恢复与外部点击关闭。 */
export function createContextMenu(options: ContextMenuOptions = {}): ContextMenuController {
  const root = document.createElement('div');
  root.className = 'context-menu';
  root.setAttribute('role', 'menu');
  root.tabIndex = -1;
  root.hidden = true;
  document.body.append(root);

  let open = false;
  let returnFocus: HTMLElement | null = null;

  function enabledItems(): HTMLButtonElement[] {
    return [...root.querySelectorAll<HTMLButtonElement>('.context-menu-item:not(:disabled)')];
  }

  function close(restoreFocus = true): void {
    if (!open) return;
    open = false;
    root.hidden = true;
    root.replaceChildren();
    document.removeEventListener('mousedown', onDocumentMouseDown, true);
    window.removeEventListener('resize', onWindowResize);
    window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('scroll', onDocumentScroll, true);
    options.onClose?.();
    if (restoreFocus && returnFocus !== null && document.contains(returnFocus)) {
      returnFocus.focus({ preventScroll: true });
    }
    returnFocus = null;
  }

  function onDocumentMouseDown(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (root.contains(target)) return;
    close();
  }

  function onWindowResize(): void {
    close(false);
  }

  function onWindowBlur(): void {
    close(false);
  }

  function onDocumentScroll(event: Event): void {
    const target = event.target;
    if (target instanceof Node && root.contains(target)) return;
    close(false);
  }

  function moveFocus(delta: number): void {
    const items = enabledItems();
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) {
      items[delta > 0 ? 0 : items.length - 1]?.focus({ preventScroll: true });
      return;
    }
    const next = (index + delta + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocus(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(-1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      enabledItems()[0]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      const items = enabledItems();
      items[items.length - 1]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      close();
    }
  }

  function render(entries: readonly ContextMenuEntry[]): void {
    root.replaceChildren();
    const normalized: ContextMenuEntry[] = [];
    for (const entry of entries) {
      if (isSeparator(entry)) {
        const last = normalized[normalized.length - 1];
        if (last === undefined || isSeparator(last)) continue;
        normalized.push(entry);
        continue;
      }
      normalized.push(entry);
    }
    while (normalized.length > 0 && isSeparator(normalized[normalized.length - 1]!))
      normalized.pop();

    for (const entry of normalized) {
      if (isSeparator(entry)) {
        const sep = document.createElement('div');
        sep.className = 'context-menu-sep';
        sep.setAttribute('role', 'separator');
        root.append(sep);
        continue;
      }
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `context-menu-item${entry.danger === true ? ' danger' : ''}`;
      item.setAttribute('role', 'menuitem');
      item.disabled = entry.disabled === true;
      const label = document.createElement('span');
      label.className = 'context-menu-label';
      label.textContent = entry.label;
      item.append(label);
      if (entry.shortcut !== undefined) {
        const shortcut = document.createElement('span');
        shortcut.className = 'context-menu-shortcut';
        shortcut.textContent = entry.shortcut;
        item.append(shortcut);
      }
      item.addEventListener('mousedown', (event) => event.preventDefault());
      item.addEventListener('click', () => {
        if (entry.disabled === true) return;
        close();
        entry.run();
      });
      root.append(item);
    }
  }

  function position(clientX: number, clientY: number): void {
    root.style.left = '0px';
    root.style.top = '0px';
    const rect = root.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - rect.width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - rect.height - VIEWPORT_MARGIN);
    let left = clientX;
    let top = clientY;
    if (left > maxLeft) left = Math.max(VIEWPORT_MARGIN, clientX - rect.width);
    if (top > maxTop) top = Math.max(VIEWPORT_MARGIN, clientY - rect.height);
    root.style.left = `${Math.min(Math.max(VIEWPORT_MARGIN, left), maxLeft)}px`;
    root.style.top = `${Math.min(Math.max(VIEWPORT_MARGIN, top), maxTop)}px`;
  }

  root.addEventListener('keydown', onKeyDown);

  return {
    open(clientX: number, clientY: number, entries: readonly ContextMenuEntry[]): void {
      const previousFocus = open && returnFocus !== null ? returnFocus : document.activeElement;
      if (open) close(false);
      returnFocus = previousFocus instanceof HTMLElement ? previousFocus : null;
      render(entries);
      if (root.childElementCount === 0) {
        returnFocus = null;
        return;
      }
      options.onOpen?.();
      root.hidden = false;
      open = true;
      position(clientX, clientY);
      document.addEventListener('mousedown', onDocumentMouseDown, true);
      window.addEventListener('resize', onWindowResize);
      window.addEventListener('blur', onWindowBlur);
      document.addEventListener('scroll', onDocumentScroll, true);
      enabledItems()[0]?.focus({ preventScroll: true });
    },
    close(): void {
      close();
    },
    isOpen: () => open,
  };
}
