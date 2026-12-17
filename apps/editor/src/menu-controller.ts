export interface MenuControllerOptions {
  menubar: HTMLElement;
  groups: readonly HTMLElement[];
  triggers: readonly HTMLButtonElement[];
  rows: readonly HTMLButtonElement[];
  route: (id: string) => void;
  onViewGroupOpen?: (() => void) | undefined;
}

export interface MenuController {
  isOpen(): boolean;
  close(refocus?: boolean): void;
  setGroup(group: HTMLElement | null, focus?: 'first' | 'last' | null): void;
}

/** 应用菜单的展开、键盘导航与外部点击关闭。 */
export function createMenuController(options: MenuControllerOptions): MenuController {
  const { menubar, groups, triggers, rows } = options;
  let openGroup: HTMLElement | null = null;

  function visibleRows(group: HTMLElement): HTMLButtonElement[] {
    return [...group.querySelectorAll<HTMLButtonElement>('.menu-row')].filter(
      (row) => row.getClientRects().length > 0,
    );
  }

  function setGroup(group: HTMLElement | null, focus: 'first' | 'last' | null = null): void {
    if (group?.dataset.menuGroup === 'view') options.onViewGroupOpen?.();
    openGroup = group;
    for (const candidate of groups) {
      const trigger = candidate.querySelector<HTMLButtonElement>('.menu-trigger');
      const panel = candidate.querySelector<HTMLElement>('.menu-popover');
      const open = candidate === group;
      trigger?.setAttribute('aria-expanded', String(open));
      if (panel !== null) panel.hidden = !open;
    }
    menubar.dataset.open = String(group !== null);
    if (group !== null && focus !== null) {
      const items = visibleRows(group);
      (focus === 'first' ? items[0] : items[items.length - 1])?.focus();
    }
  }

  function close(refocus = false): void {
    const group = openGroup;
    if (group === null) return;
    const trigger = group.querySelector<HTMLButtonElement>('.menu-trigger');
    setGroup(null);
    if (refocus) trigger?.focus();
  }

  function moveGroup(current: HTMLElement, delta: number): void {
    const index = groups.indexOf(current);
    if (index < 0) return;
    const next = groups[(index + delta + groups.length) % groups.length];
    if (next !== undefined) setGroup(next, 'first');
  }

  for (const trigger of triggers) {
    trigger.addEventListener('click', () => {
      const group = trigger.closest<HTMLElement>('.menu-group');
      if (group === null) return;
      if (openGroup === group) close();
      else setGroup(group);
    });
    trigger.addEventListener('keydown', (event) => {
      const group = trigger.closest<HTMLElement>('.menu-group');
      if (group === null) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setGroup(group, 'first');
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        moveGroup(group, event.key === 'ArrowLeft' ? -1 : 1);
      }
    });
  }

  for (const group of groups) {
    group.addEventListener('mouseenter', () => {
      if (openGroup !== null && openGroup !== group) setGroup(group);
    });
  }

  for (const row of rows) {
    row.addEventListener('click', () => {
      const id = row.dataset.menuId;
      if (id === undefined) return;
      close();
      options.route(id);
    });
    row.addEventListener('keydown', (event) => {
      const group = row.closest<HTMLElement>('.menu-group');
      if (group === null) return;
      const items = visibleRows(group);
      const index = items.indexOf(row);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next =
          items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
        next?.focus();
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        (event.key === 'Home' ? items[0] : items[items.length - 1])?.focus();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        moveGroup(group, event.key === 'ArrowLeft' ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    });
  }

  document.addEventListener('click', (event) => {
    if (openGroup !== null && (event.target as Element).closest('#menubar') === null) {
      close();
    }
  });

  return { isOpen: () => openGroup !== null, close, setGroup };
}
