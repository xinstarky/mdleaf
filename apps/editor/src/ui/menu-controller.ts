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

/** 应用菜单的展开、子菜单、键盘导航与外部点击关闭。 */
export function createMenuController(options: MenuControllerOptions): MenuController {
  const { menubar, groups, triggers, rows } = options;
  let openGroup: HTMLElement | null = null;
  // 记录靠悬停展开的子菜单：指针移上去后首次点击保持展开，第二次点击再收起
  let hoverOpenedSub: HTMLElement | null = null;

  function isVisibleRow(row: HTMLButtonElement): boolean {
    return row.closest('[hidden]') === null && row.getClientRects().length > 0;
  }

  /** 返回某个 popover 自身（不含嵌套子菜单）里的可见行。 */
  function rowsIn(popover: HTMLElement): HTMLButtonElement[] {
    return [...popover.querySelectorAll<HTMLButtonElement>('.menu-row')].filter(
      (row) => row.closest('.menu-popover') === popover && isVisibleRow(row),
    );
  }

  function topPopover(group: HTMLElement): HTMLElement | null {
    for (const child of group.children) {
      if (child.classList.contains('menu-popover')) return child as HTMLElement;
    }
    return null;
  }

  function topLevelRows(group: HTMLElement): HTMLButtonElement[] {
    const popover = topPopover(group);
    return popover === null ? [] : rowsIn(popover);
  }

  function subPopoverOf(trigger: HTMLButtonElement): HTMLElement | null {
    const sub = trigger.closest<HTMLElement>('.menu-sub');
    return sub?.querySelector<HTMLElement>('.menu-sub-popover') ?? null;
  }

  function subTriggerOf(popover: HTMLElement): HTMLButtonElement | null {
    return (
      popover
        .closest<HTMLElement>('.menu-sub')
        ?.querySelector<HTMLButtonElement>('.menu-sub-trigger') ?? null
    );
  }

  function setSubmenu(trigger: HTMLButtonElement, open: boolean): void {
    const popover = subPopoverOf(trigger);
    trigger.setAttribute('aria-expanded', String(open));
    if (popover !== null) popover.hidden = !open;
  }

  /** 收起全部子菜单；传入 except 时保留该 .menu-sub 不动。 */
  function closeSubmenus(except?: HTMLElement): void {
    hoverOpenedSub = null;
    for (const trigger of menubar.querySelectorAll<HTMLButtonElement>('.menu-sub-trigger')) {
      const sub = trigger.closest<HTMLElement>('.menu-sub');
      if (except !== undefined && sub === except) continue;
      setSubmenu(trigger, false);
    }
  }

  function setGroup(group: HTMLElement | null, focus: 'first' | 'last' | null = null): void {
    // 打开/切换/关闭任意顶层菜单前，先收起所有子菜单
    closeSubmenus();
    if (group?.dataset.menuGroup === 'view') options.onViewGroupOpen?.();
    openGroup = group;
    for (const candidate of groups) {
      const trigger = candidate.querySelector<HTMLButtonElement>('.menu-trigger');
      const panel = topPopover(candidate);
      const open = candidate === group;
      trigger?.setAttribute('aria-expanded', String(open));
      if (panel !== null) panel.hidden = !open;
    }
    menubar.dataset.open = String(group !== null);
    if (group !== null && focus !== null) {
      const items = topLevelRows(group);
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

  function openSubmenu(trigger: HTMLButtonElement, focusFirst: boolean): void {
    const sub = trigger.closest<HTMLElement>('.menu-sub');
    if (sub !== null) closeSubmenus(sub);
    setSubmenu(trigger, true);
    if (focusFirst) {
      const popover = subPopoverOf(trigger);
      if (popover !== null) rowsIn(popover)[0]?.focus();
    }
  }

  function closeSubmenuFrom(trigger: HTMLButtonElement): void {
    setSubmenu(trigger, false);
    trigger.focus();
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
    // 指针移入其它顶层菜单触发器时收起子菜单（同组内交给 menubar 的 mouseenter）
    trigger.addEventListener('mouseenter', () => closeSubmenus());
  }

  for (const group of groups) {
    group.addEventListener('mouseenter', () => {
      if (openGroup !== null && openGroup !== group) setGroup(group);
    });
  }

  for (const sub of menubar.querySelectorAll<HTMLElement>('.menu-sub')) {
    const trigger = sub.querySelector<HTMLButtonElement>('.menu-sub-trigger');
    if (trigger === null) continue;
    const expand = (): void => {
      const group = sub.closest<HTMLElement>('.menu-group');
      if (openGroup === null || group !== openGroup) return;
      openSubmenu(trigger, false);
      hoverOpenedSub = sub;
    };
    sub.addEventListener('mouseenter', expand);
    trigger.addEventListener('mouseenter', expand);
  }

  for (const row of rows) {
    const isSubTrigger = row.classList.contains('menu-sub-trigger');
    if (!isSubTrigger && row.closest('.menu-sub') === null) {
      // 移入同级普通行时收起已打开的子菜单
      row.addEventListener('mouseenter', () => {
        if (openGroup !== null) closeSubmenus();
      });
    }

    row.addEventListener('click', () => {
      if (isSubTrigger) {
        const popover = subPopoverOf(row);
        const open = popover !== null && !popover.hidden;
        const sub = row.closest<HTMLElement>('.menu-sub');
        if (open && sub !== null && hoverOpenedSub === sub) {
          // 悬停已经展开时，第一次点击不收起
          hoverOpenedSub = null;
          return;
        }
        hoverOpenedSub = null;
        if (sub !== null) closeSubmenus(sub);
        setSubmenu(row, !open);
        return;
      }
      const id = row.dataset.menuId;
      if (id === undefined) return;
      close();
      options.route(id);
    });

    row.addEventListener('keydown', (event) => {
      const group = row.closest<HTMLElement>('.menu-group');
      if (group === null) return;
      const submenuPopover = row.closest<HTMLElement>('.menu-sub-popover');

      if (submenuPopover !== null) {
        const items = rowsIn(submenuPopover);
        const index = items.indexOf(row);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const next =
            items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
          next?.focus();
        } else if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          (event.key === 'Home' ? items[0] : items[items.length - 1])?.focus();
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          event.stopPropagation();
          const subTrigger = subTriggerOf(submenuPopover);
          if (subTrigger !== null) closeSubmenuFrom(subTrigger);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          const subTrigger = subTriggerOf(submenuPopover);
          if (subTrigger !== null) closeSubmenuFrom(subTrigger);
        }
        return;
      }

      const items = topLevelRows(group);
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
        if (isSubTrigger && event.key === 'ArrowRight') {
          openSubmenu(row, true);
        } else {
          moveGroup(group, event.key === 'ArrowLeft' ? -1 : 1);
        }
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
