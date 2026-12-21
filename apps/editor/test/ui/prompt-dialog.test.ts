// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { createPromptDialog, type PromptDialogElements } from '../../src/ui/prompt-dialog.js';
import { fakeDialog } from '../helpers.js';

const OPTIONS = {
  title: '重命名',
  label: '新名称',
  initial: '旧名称.md',
  confirmLabel: '重命名',
};

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const form = document.createElement('form');
  const title = document.createElement('h2');
  const label = document.createElement('label');
  const input = document.createElement('input');
  const error = document.createElement('p');
  error.hidden = true;
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  const confirmButton = document.createElement('button');
  confirmButton.type = 'submit';
  form.append(title, label, input, error, closeButton, cancelButton, confirmButton);
  dialog.append(form);
  document.body.append(dialog);

  const focus = vi.spyOn(input, 'focus');
  const select = vi.spyOn(input, 'select');
  const elements: PromptDialogElements = {
    dialog,
    form,
    title,
    label,
    input,
    error,
    closeButton,
    cancelButton,
    confirmButton,
  };
  const controller = createPromptDialog(elements);
  return {
    controller,
    dialog,
    form,
    title,
    label,
    input,
    error,
    closeButton,
    cancelButton,
    confirmButton,
    showModal,
    close,
    focus,
    select,
  };
}

function submit(form: HTMLFormElement): void {
  form.dispatchEvent(new Event('submit', { cancelable: true }));
}

afterEach(() => {
  document.body.replaceChildren();
  setUiLanguage('zh');
  vi.restoreAllMocks();
});

describe('prompt-dialog', () => {
  it('打开时设置标题、标签、初始值与确认文案，并聚焦选中输入', async () => {
    const ctx = setup();
    const promise = ctx.controller.open(OPTIONS);

    expect(ctx.title.textContent).toBe('重命名');
    expect(ctx.label.textContent).toBe('新名称');
    expect(ctx.input.value).toBe('旧名称.md');
    expect(ctx.confirmButton.textContent).toBe('重命名');
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.focus).toHaveBeenCalled();
    expect(ctx.select).toHaveBeenCalled();
    expect(ctx.error.hidden).toBe(true);

    ctx.input.value = '新名称.md';
    submit(ctx.form);
    await expect(promise).resolves.toBe('新名称.md');
  });

  it('提交返回 trim 后的文本并关闭对话框', async () => {
    const ctx = setup();
    const promise = ctx.controller.open(OPTIONS);
    ctx.input.value = '  笔记.md  ';
    submit(ctx.form);
    await expect(promise).resolves.toBe('笔记.md');
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('空输入显示错误并保持打开，之后可正常提交', async () => {
    const ctx = setup();
    const promise = ctx.controller.open(OPTIONS);
    ctx.input.value = '   ';
    submit(ctx.form);

    expect(ctx.error.hidden).toBe(false);
    expect(ctx.error.textContent).toBe('请输入内容');
    expect(ctx.close).not.toHaveBeenCalled();

    ctx.input.value = 'ok.md';
    submit(ctx.form);
    await expect(promise).resolves.toBe('ok.md');
    expect(ctx.error.hidden).toBe(true);
    expect(ctx.error.textContent).toBe('');
  });

  it('业务校验失败时显示错误并保持打开，修正后可提交', async () => {
    const ctx = setup();
    const validate = vi.fn((value: string) =>
      value.includes('/') ? '名称不能包含路径分隔符' : null,
    );
    const promise = ctx.controller.open({ ...OPTIONS, validate });
    ctx.input.value = '../escape.md';
    submit(ctx.form);

    expect(validate).toHaveBeenCalledWith('../escape.md');
    expect(ctx.error.hidden).toBe(false);
    expect(ctx.error.textContent).toBe('名称不能包含路径分隔符');
    expect(ctx.close).not.toHaveBeenCalled();

    ctx.input.value = 'safe.md';
    submit(ctx.form);
    await expect(promise).resolves.toBe('safe.md');
    expect(ctx.error.hidden).toBe(true);
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('取消与关闭按钮返回 null 并关闭对话框', async () => {
    const ctx = setup();
    const cancelled = ctx.controller.open(OPTIONS);
    ctx.cancelButton.click();
    await expect(cancelled).resolves.toBeNull();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    const closed = ctx.controller.open(OPTIONS);
    ctx.closeButton.click();
    await expect(closed).resolves.toBeNull();
    expect(ctx.close).toHaveBeenCalledTimes(2);
  });

  it('Esc（cancel 事件）阻止默认行为并返回 null', async () => {
    const ctx = setup();
    const promise = ctx.controller.open(OPTIONS);
    const event = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await expect(promise).resolves.toBeNull();
    expect(ctx.close).toHaveBeenCalled();
  });

  it('对话框直接 close 事件也会结算为 null', async () => {
    const ctx = setup();
    const promise = ctx.controller.open(OPTIONS);
    ctx.dialog.close();
    await expect(promise).resolves.toBeNull();
  });

  it('重复打开清除上一次错误，且前一个未结算的 Promise 返回 null', async () => {
    const ctx = setup();
    const first = ctx.controller.open(OPTIONS);
    ctx.input.value = '';
    submit(ctx.form);
    expect(ctx.error.hidden).toBe(false);
    ctx.cancelButton.click();
    await expect(first).resolves.toBeNull();

    const second = ctx.controller.open({ ...OPTIONS, title: '新建', initial: '' });
    expect(ctx.title.textContent).toBe('新建');
    expect(ctx.input.value).toBe('');
    expect(ctx.error.hidden).toBe(true);
    ctx.input.value = 'new.md';
    submit(ctx.form);
    await expect(second).resolves.toBe('new.md');

    const third = ctx.controller.open(OPTIONS);
    const fourth = ctx.controller.open({ ...OPTIONS, initial: 'next.md' });
    await expect(third).resolves.toBeNull();
    expect(ctx.input.value).toBe('next.md');
    ctx.cancelButton.click();
    await expect(fourth).resolves.toBeNull();
  });

  it('英文界面下错误文案使用翻译', async () => {
    setUiLanguage('en');
    const ctx = setup();
    const promise = ctx.controller.open(OPTIONS);
    ctx.input.value = '';
    submit(ctx.form);
    expect(ctx.error.textContent).toBe('Enter some text');
    ctx.cancelButton.click();
    await expect(promise).resolves.toBeNull();
  });
});
