import { t } from '../shared/i18n.js';
export interface TabViewItem {
  id: string;
  name: string;
  path: string | null;
  dirty: boolean;
}

export interface TabsViewOptions {
  container: HTMLElement;
  getTabs: () => readonly TabViewItem[];
  getActiveId: () => string;
  getActiveFileName: () => string;
  getActiveDirty: () => boolean;
}

export interface TabsView {
  isDirty(tab: TabViewItem): boolean;
  render(): void;
  updateDirtyIndicator(): void;
}

/**
 * 标签栏只负责渲染；切换、关闭等动作仍由 `main.ts` 通过事件委托处理。
 * 活动标签的正文和脏状态在编辑器里，因此用 getter 读取而不是复制。
 */
export function createTabsView(options: TabsViewOptions): TabsView {
  const { container } = options;

  const isDirty = (tab: TabViewItem): boolean =>
    tab.id === options.getActiveId() ? options.getActiveDirty() : tab.dirty;

  function render(): void {
    container.replaceChildren();
    for (const tab of options.getTabs()) {
      const active = tab.id === options.getActiveId();
      const item = document.createElement('div');
      item.className = `tab${active ? ' active' : ''}${isDirty(tab) ? ' dirty' : ''}`;
      item.dataset.tabId = tab.id;

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'tab-main';
      main.dataset.tabId = tab.id;
      main.setAttribute('role', 'tab');
      main.setAttribute('aria-selected', String(active));
      main.tabIndex = active ? 0 : -1;
      main.title = tab.path ?? tab.name;
      const name = document.createElement('span');
      name.className = 'tab-name';
      name.textContent = tab.name === '' || tab.name === '未命名.md' ? t('未命名.md') : tab.name;
      main.append(name);

      const dot = document.createElement('span');
      dot.className = 'tab-dirty';
      dot.setAttribute('aria-hidden', 'true');
      dot.hidden = !isDirty(tab);

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'tab-close';
      close.dataset.closeTab = tab.id;
      close.setAttribute('aria-label', t('关闭 {name}', { name: tab.name }));
      close.title = t('关闭标签页 (Ctrl+W)');
      close.textContent = '×';

      item.append(main, dot, close);
      container.append(item);
    }

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'tab-new';
    add.dataset.newTab = 'true';
    add.setAttribute('aria-label', t('新建标签页'));
    add.title = t('新建标签页 (Ctrl+T)');
    add.textContent = '+';
    container.append(add);
  }

  function updateDirtyIndicator(): void {
    const activeId = options.getActiveId();
    const activeDirty = options.getActiveDirty();
    for (const item of container.querySelectorAll<HTMLElement>('.tab')) {
      if (item.dataset.tabId !== activeId) continue;
      item.classList.toggle('dirty', activeDirty);
      const dot = item.querySelector<HTMLElement>('.tab-dirty');
      if (dot !== null) dot.hidden = !activeDirty;
      const close = item.querySelector<HTMLButtonElement>('.tab-close');
      if (close !== null)
        close.setAttribute('aria-label', t('关闭 {name}', { name: options.getActiveFileName() }));
      return;
    }
  }

  return { isDirty, render, updateDirtyIndicator };
}
