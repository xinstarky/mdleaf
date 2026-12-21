import { t } from '../shared/i18n.js';
import type { MarkdownIssue } from './markdown-lint.js';

export interface LintDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  metaEl: HTMLElement;
  emptyEl: HTMLElement;
  listEl: HTMLElement;
  cancelButton: HTMLButtonElement;
}

export interface LintDialogOptions {
  elements: LintDialogElements;
  getIssues: () => readonly MarkdownIssue[];
  onJump: (issue: MarkdownIssue) => void;
}

export interface LintDialog {
  open(): void;
}

function severityLabel(severity: MarkdownIssue['severity']): string {
  return severity === 'warning' ? t('警告') : t('提示');
}

export function createLintDialog(options: LintDialogOptions): LintDialog {
  const { elements } = options;

  function createItem(issue: MarkdownIssue): HTMLElement {
    const entry = document.createElement('div');
    entry.className = 'lint-entry';
    entry.setAttribute('role', 'listitem');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lint-item';
    button.dataset.rule = issue.rule;
    button.dataset.severity = issue.severity;

    const badge = document.createElement('span');
    badge.className = 'lint-severity';
    badge.dataset.severity = issue.severity;
    badge.textContent = severityLabel(issue.severity);

    const location = document.createElement('span');
    location.className = 'lint-location';
    location.textContent = `L${issue.line}:${issue.column}`;

    const message = document.createElement('span');
    message.className = 'lint-message';
    message.textContent = issue.message;

    button.append(badge, location, message);
    button.addEventListener('click', () => {
      options.onJump(issue);
      elements.dialog.close();
    });
    entry.append(button);
    return entry;
  }

  function open(): void {
    const issues = options.getIssues();
    elements.metaEl.textContent =
      issues.length === 0 ? t('未发现问题') : t('{count} 个问题', { count: issues.length });
    const empty = issues.length === 0;
    elements.emptyEl.textContent = t('未发现问题');
    elements.emptyEl.hidden = !empty;
    elements.listEl.hidden = empty;
    elements.listEl.replaceChildren(...issues.map(createItem));
    if (!elements.dialog.open) elements.dialog.showModal();
  }

  elements.cancelButton.addEventListener('click', () => {
    elements.dialog.close();
  });
  elements.closeButton.addEventListener('click', () => {
    elements.dialog.close();
  });
  elements.dialog.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      elements.dialog.close();
    }
  });

  return { open };
}
