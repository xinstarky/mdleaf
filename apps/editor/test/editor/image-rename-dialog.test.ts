// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createImageRenameDialog,
  type ImageRenameDialogElements,
} from '../../src/editor/image-rename-dialog.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { fakeDialog } from '../helpers.js';

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const form = document.createElement('form');
  const input = document.createElement('input');
  const error = document.createElement('p');
  error.hidden = true;
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  form.append(input, error, closeButton, cancelButton);
  dialog.append(form);
  document.body.append(dialog);

  const focus = vi.spyOn(input, 'focus');
  const select = vi.spyOn(input, 'select');
  const elements: ImageRenameDialogElements = {
    dialog,
    form,
    input,
    error,
    closeButton,
    cancelButton,
  };
  const controller = createImageRenameDialog(elements);
  return {
    controller,
    dialog,
    form,
    input,
    error,
    closeButton,
    cancelButton,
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

describe('image-rename-dialog', () => {
  it('打开时预填文件名、显示模态框并选中输入', async () => {
    const ctx = setup();
    const promise = ctx.controller.open('pic.png');
    expect(ctx.input.value).toBe('pic.png');
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.focus).toHaveBeenCalled();
    expect(ctx.select).toHaveBeenCalled();
    expect(ctx.error.hidden).toBe(true);

    ctx.input.value = 'next.png';
    submit(ctx.form);
    await expect(promise).resolves.toBe('next.png');
  });

  it('提交返回 trim 后的文件名并关闭对话框', async () => {
    const ctx = setup();
    const promise = ctx.controller.open('pic.png');
    ctx.input.value = '  new name.png  ';
    submit(ctx.form);
    await expect(promise).resolves.toBe('new name.png');
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('空输入显示错误并保持打开，之后可正常提交', async () => {
    const ctx = setup();
    const promise = ctx.controller.open('pic.png');
    ctx.input.value = '   ';
    submit(ctx.form);
    expect(ctx.error.hidden).toBe(false);
    expect(ctx.error.textContent).toBe('请输入文件名');
    expect(ctx.close).not.toHaveBeenCalled();

    ctx.input.value = 'ok.png';
    submit(ctx.form);
    await expect(promise).resolves.toBe('ok.png');
    expect(ctx.error.hidden).toBe(true);
    expect(ctx.error.textContent).toBe('');
  });

  it('取消与关闭按钮返回 null 并关闭对话框', async () => {
    const ctx = setup();
    const cancelled = ctx.controller.open('pic.png');
    ctx.cancelButton.click();
    await expect(cancelled).resolves.toBeNull();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    const closed = ctx.controller.open('pic.png');
    ctx.closeButton.click();
    await expect(closed).resolves.toBeNull();
    expect(ctx.close).toHaveBeenCalledTimes(2);
  });

  it('Esc（cancel 事件）阻止默认行为并返回 null', async () => {
    const ctx = setup();
    const promise = ctx.controller.open('pic.png');
    const event = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await expect(promise).resolves.toBeNull();
    expect(ctx.close).toHaveBeenCalled();
  });

  it('对话框直接 close 事件也会结算为 null', async () => {
    const ctx = setup();
    const promise = ctx.controller.open('pic.png');
    ctx.dialog.close();
    await expect(promise).resolves.toBeNull();
  });

  it('重复打开正常且清除上一次的错误', async () => {
    const ctx = setup();
    const first = ctx.controller.open('pic.png');
    ctx.input.value = '';
    submit(ctx.form);
    expect(ctx.error.hidden).toBe(false);
    ctx.cancelButton.click();
    await expect(first).resolves.toBeNull();

    const second = ctx.controller.open('other.png');
    expect(ctx.input.value).toBe('other.png');
    expect(ctx.error.hidden).toBe(true);
    ctx.input.value = 'renamed.png';
    submit(ctx.form);
    await expect(second).resolves.toBe('renamed.png');
  });

  it('英文界面下错误文案使用翻译', async () => {
    setUiLanguage('en');
    const ctx = setup();
    const promise = ctx.controller.open('pic.png');
    ctx.input.value = '';
    submit(ctx.form);
    expect(ctx.error.textContent).toBe('Enter a file name');
    ctx.cancelButton.click();
    await expect(promise).resolves.toBeNull();
  });
});
