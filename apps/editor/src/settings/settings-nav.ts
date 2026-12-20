export interface SettingsNavElements {
  tabs: HTMLButtonElement[];
  panels: HTMLElement[];
  scrollContainer?: HTMLElement | null;
  /** 用户点击/键盘切换或外部 activate 成功应用某个分类后触发；初始化时的内部 apply 不触发 */
  onActivate?: (id: string) => void;
}

export interface SettingsNavController {
  activate(id: string, options?: { focus?: boolean }): void;
  readonly activeId: string;
}

interface SettingsNavTab {
  key: string;
  tab: HTMLButtonElement;
  panel: HTMLElement | undefined;
}

function resolveScrollContainer(
  elements: SettingsNavElements,
  panel: HTMLElement | undefined,
): HTMLElement | null {
  if (elements.scrollContainer !== undefined) return elements.scrollContainer;
  if (panel === undefined) return null;
  return panel.closest<HTMLElement>('.sheet-body') ?? panel.parentElement;
}

export function createSettingsNav(elements: SettingsNavElements): SettingsNavController {
  const panelByKey = new Map<string, HTMLElement>();
  for (const panel of elements.panels) {
    const key = panel.dataset.settingsPanel;
    if (key !== undefined && key !== '' && !panelByKey.has(key)) panelByKey.set(key, panel);
  }

  const entries: SettingsNavTab[] = [];
  const entryByKey = new Map<string, SettingsNavTab>();
  for (const tab of elements.tabs) {
    const key = tab.dataset.settingsTab;
    if (key === undefined || key === '' || entryByKey.has(key)) continue;
    const entry: SettingsNavTab = { key, tab, panel: panelByKey.get(key) };
    entries.push(entry);
    entryByKey.set(key, entry);
  }

  let currentId = '';

  function apply(id: string, focus: boolean): boolean {
    const entry = entryByKey.get(id);
    if (entry === undefined) return false;
    currentId = id;

    for (const item of entries) {
      const active = item.key === id;
      item.tab.classList.toggle('active', active);
      item.tab.setAttribute('aria-selected', String(active));
      item.tab.tabIndex = active ? 0 : -1;
    }
    for (const panel of elements.panels) panel.hidden = panel !== entry.panel;

    const scrollContainer = resolveScrollContainer(elements, entry.panel);
    if (scrollContainer !== null) scrollContainer.scrollTop = 0;

    if (focus) entry.tab.focus();
    return true;
  }

  function activate(id: string, options?: { focus?: boolean }): void {
    if (apply(id, options?.focus === true)) elements.onActivate?.(id);
  }

  function handleKeydown(event: KeyboardEvent): void {
    const target = event.target as Element | null;
    const tab = target?.closest<HTMLElement>('[data-settings-tab]') ?? null;
    const key = tab?.dataset.settingsTab;
    if (key === undefined) return;
    const index = entries.findIndex((entry) => entry.key === key);
    if (index === -1) return;

    let nextIndex: number;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        nextIndex = (index + 1) % entries.length;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        nextIndex = (index - 1 + entries.length) % entries.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = entries.length - 1;
        break;
      default:
        return;
    }

    const next = entries[nextIndex];
    if (next === undefined) return;
    event.preventDefault();
    activate(next.key, { focus: true });
  }

  for (const entry of entries) {
    entry.tab.addEventListener('click', () => activate(entry.key));
    entry.tab.addEventListener('keydown', handleKeydown);
  }

  const initial =
    entries.find(
      (entry) =>
        entry.tab.getAttribute('role') === 'tab' &&
        entry.tab.getAttribute('aria-selected') === 'true',
    ) ?? entries.find((entry) => entry.tab.getAttribute('aria-selected') === 'true');
  const initialId = initial?.key ?? entries[0]?.key;
  if (initialId !== undefined) apply(initialId, false);

  return {
    activate,
    get activeId(): string {
      return currentId;
    },
  };
}
