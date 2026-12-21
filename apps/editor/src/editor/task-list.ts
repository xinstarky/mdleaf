import { type ListItem, type Node, type Plugin, visit } from '@mdleaf/core';
import { t } from '../shared/i18n.js';

/**
 * 给任务列表项标上源码行号，让预览里的复选框知道该改哪一行。
 * 只标记 `checked` 为布尔的 listItem，普通列表不受影响。
 */
export function taskSourceLines(): Plugin {
  return {
    name: 'task-source-lines',
    sanitize: { attributes: { li: ['data-task-line'] } },
    transforms: [
      (tree) => {
        visit(tree, (node: Node) => {
          if (node.type !== 'listItem') return;
          const item = node as ListItem;
          if (typeof item.checked !== 'boolean') return;
          item.data = {
            ...item.data,
            hProperties: {
              ...item.data?.hProperties,
              'data-task-line': item.position.start.line,
            },
          };
        });
      },
    ],
  };
}

/**
 * 把预览里禁用的任务复选框变成可交互控件。
 * `onToggle` 返回 false 表示没找到对应源码行，此时把 UI 状态回滚。
 */
export function enhanceTaskCheckboxes(
  container: HTMLElement,
  onToggle: (line: number, checked: boolean) => boolean,
): void {
  for (const item of container.querySelectorAll<HTMLLIElement>('li[data-task-line]')) {
    const lineNumber = Number(item.dataset.taskLine);
    if (!Number.isInteger(lineNumber) || lineNumber < 1) continue;

    const box = item.querySelector<HTMLInputElement>(':scope > input[type="checkbox"]');
    if (box === null) continue;

    box.disabled = false;
    box.removeAttribute('disabled');
    box.classList.add('task-checkbox');
    const label = t(box.checked ? '标记为未完成' : '标记为已完成');
    box.title = label;
    box.setAttribute('aria-label', label);

    box.addEventListener('change', () => {
      if (!onToggle(lineNumber, box.checked)) box.checked = !box.checked;
    });
  }
}
