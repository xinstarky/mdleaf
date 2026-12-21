import type { RecentFile } from '../app/state.js';
import { t } from '../shared/i18n.js';

/** 渲染「最近打开」弹出菜单；浏览器模式不记录本地路径，只显示说明。 */
export function renderRecentList(
  container: HTMLElement,
  files: readonly RecentFile[],
  desktop: boolean,
): void {
  container.replaceChildren();
  if (!desktop) {
    const note = document.createElement('p');
    note.className = 'popover-empty';
    note.textContent = t('浏览器模式不记录本地路径');
    container.append(note);
    return;
  }
  if (files.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'popover-empty';
    empty.textContent = t('还没有最近打开的文件');
    container.append(empty);
    return;
  }
  for (const entry of files) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'recent-item';
    button.dataset.recentPath = entry.path;
    const name = document.createElement('span');
    name.className = 'recent-name';
    name.textContent = entry.name;
    const path = document.createElement('span');
    path.className = 'recent-path';
    path.textContent = entry.path;
    path.title = entry.path;
    button.append(name, path);
    container.append(button);
  }
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'recent-clear';
  clear.dataset.clearRecent = 'true';
  clear.textContent = t('清除记录');
  container.append(clear);
}
