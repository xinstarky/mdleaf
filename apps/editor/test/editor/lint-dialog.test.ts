// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLintDialog, type LintDialogElements } from '../../src/editor/lint-dialog.js';
import type { MarkdownIssue } from '../../src/editor/markdown-lint.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { fakeDialog } from '../helpers.js';

function issue(overrides: Partial<MarkdownIssue> = {}): MarkdownIssue {
  return {
    from: 4,
    to: 6,
    line: 2,
    column: 3,
    severity: 'warning',
    rule: 'heading-no-space',
    message: '标题 # 后应有一个空格',
    ...overrides,
  };
}

function setup(initial: MarkdownIssue[] = []) {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const metaEl = document.createElement('p');
  const emptyEl = document.createElement('p');
  const listEl = document.createElement('div');
  const cancelButton = document.createElement('button');
  emptyEl.hidden = true;
  dialog.append(closeButton, metaEl, emptyEl, listEl, cancelButton);
  document.body.append(dialog);

  const elements: LintDialogElements = {
    dialog,
    closeButton,
    metaEl,
    emptyEl,
    listEl,
    cancelButton,
  };
  let issues = initial;
  const getIssues = vi.fn(() => issues);
  const onJump = vi.fn();
  const controller = createLintDialog({ elements, getIssues, onJump });
  return {
    controller,
    elements,
    dialog,
    showModal,
    close,
    getIssues,
    onJump,
    setIssues(next: MarkdownIssue[]) {
      issues = next;
    },
  };
}

afterEach(() => {
  setUiLanguage('zh');
  document.body.replaceChildren();
});

describe('Markdown 检查对话框', () => {
  it('有问题时渲染计数、级别标签、位置与文案', () => {
    const issues = [
      issue(),
      issue({
        from: 20,
        to: 24,
        line: 5,
        column: 1,
        severity: 'info',
        rule: 'multiple-blank-lines',
        message: '存在连续的空行',
      }),
    ];
    const { controller, elements, showModal, getIssues } = setup(issues);
    controller.open();

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(getIssues).toHaveBeenCalledTimes(1);
    expect(elements.metaEl.textContent).toBe('2 个问题');
    expect(elements.emptyEl.hidden).toBe(true);
    expect(elements.listEl.hidden).toBe(false);
    expect(elements.listEl.children).toHaveLength(2);

    const buttons = elements.listEl.querySelectorAll<HTMLButtonElement>('.lint-item');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.textContent).toContain('警告');
    expect(buttons[0]?.textContent).toContain('L2:3');
    expect(buttons[0]?.textContent).toContain('标题 # 后应有一个空格');
    expect(buttons[0]?.dataset.severity).toBe('warning');
    expect(buttons[1]?.textContent).toContain('提示');
    expect(buttons[1]?.textContent).toContain('L5:1');
    expect(buttons[1]?.textContent).toContain('存在连续的空行');
    expect(buttons[1]?.dataset.severity).toBe('info');
    expect(buttons[0]?.querySelector('.lint-severity')?.textContent).toBe('警告');
    expect(buttons[1]?.querySelector('.lint-location')?.textContent).toBe('L5:1');
    expect(buttons[0]?.querySelector('.lint-message')?.textContent).toBe('标题 # 后应有一个空格');
    // 列表项为列表角色
    expect(elements.listEl.querySelectorAll('[role="listitem"]')).toHaveLength(2);
  });

  it('没有问题时显示空状态并隐藏列表', () => {
    const { controller, elements } = setup([]);
    controller.open();

    expect(elements.metaEl.textContent).toBe('未发现问题');
    expect(elements.emptyEl.textContent).toBe('未发现问题');
    expect(elements.emptyEl.hidden).toBe(false);
    expect(elements.listEl.hidden).toBe(true);
    expect(elements.listEl.children).toHaveLength(0);
  });

  it('点击列表项触发跳转并关闭对话框', () => {
    const target = issue();
    const { controller, elements, onJump, close } = setup([target]);
    controller.open();

    const button = elements.listEl.querySelector<HTMLButtonElement>('.lint-item');
    button?.click();

    expect(onJump).toHaveBeenCalledWith(target);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('关闭按钮、取消按钮与 Esc 都能关闭', () => {
    const { controller, elements, close, dialog } = setup([]);
    controller.open();
    elements.closeButton.click();
    expect(close).toHaveBeenCalledTimes(1);

    elements.cancelButton.click();
    expect(close).toHaveBeenCalledTimes(2);

    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    dialog.dispatchEvent(event);
    expect(close).toHaveBeenCalledTimes(3);
    expect(event.defaultPrevented).toBe(true);
  });

  it('每次打开都重新获取最新问题，对话框已打开时不重复 showModal', () => {
    const { controller, elements, showModal, setIssues, getIssues } = setup([issue()]);
    controller.open();
    setIssues([]);
    controller.open();

    expect(getIssues).toHaveBeenCalledTimes(2);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(elements.metaEl.textContent).toBe('未发现问题');
    expect(elements.emptyEl.hidden).toBe(false);
    expect(elements.listEl.hidden).toBe(true);
  });

  it('英文界面使用英文文案与级别标签', () => {
    setUiLanguage('en');
    const { controller, elements } = setup([issue()]);
    controller.open();

    expect(elements.metaEl.textContent).toBe('1 issues');
    const button = elements.listEl.querySelector<HTMLButtonElement>('.lint-item');
    expect(button?.textContent).toContain('Warning');
    expect(button?.querySelector('.lint-severity')?.textContent).toBe('Warning');

    controller.open();
    const { controller: emptyController, elements: emptyElements } = (() => {
      const s = setup([]);
      return { controller: s.controller, elements: s.elements };
    })();
    emptyController.open();
    expect(emptyElements.metaEl.textContent).toBe('No issues found');
    expect(emptyElements.emptyEl.textContent).toBe('No issues found');
  });
});
