// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createConfirmDialog } from '../../src/ui/confirm-dialog.js';
import { fakeDialog } from '../helpers.js';

function setup() {
  const { dialog, showModal, close } = fakeDialog();

  const title = document.createElement('h2');
  const message = document.createElement('p');
  const okButton = document.createElement('button');
  const cancelButton = document.createElement('button');
  const confirm = createConfirmDialog({ dialog, title, message, okButton, cancelButton });
  return { confirm, dialog, showModal, close, title, message, okButton, cancelButton };
}

describe('confirm-dialog', () => {
  it('确认时返回 true 并写入标题与按钮文案', async () => {
    const { confirm, showModal, title, message, okButton, close } = setup();
    const result = confirm.ask('要删除吗？', '删除', '危险操作');

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(title.textContent).toBe('危险操作');
    expect(message.textContent).toBe('要删除吗？');
    expect(okButton.textContent).toBe('删除');

    okButton.click();
    await expect(result).resolves.toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('取消或关闭对话框都返回 false', async () => {
    const { confirm, cancelButton, dialog } = setup();

    const cancelled = confirm.ask('继续？');
    cancelButton.click();
    await expect(cancelled).resolves.toBe(false);

    const closed = confirm.ask('继续？');
    dialog.dispatchEvent(new Event('close'));
    await expect(closed).resolves.toBe(false);
  });

  it('连续询问时每次使用独立的监听器', async () => {
    const { confirm, okButton, cancelButton } = setup();
    const first = confirm.ask('第一次');
    cancelButton.click();
    await expect(first).resolves.toBe(false);

    const second = confirm.ask('第二次');
    okButton.click();
    await expect(second).resolves.toBe(true);
  });
});
