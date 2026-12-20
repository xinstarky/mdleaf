// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLinkDialog } from '../../src/editor/link-dialog.js';
import { fakeDialog } from '../helpers.js';

function setup(selected = '') {
  const { dialog, showModal, close } = fakeDialog();

  const form = document.createElement('form');
  const textInput = document.createElement('input');
  const urlInput = document.createElement('input');
  const titleInput = document.createElement('input');
  const cancelButton = document.createElement('button');
  const closeButton = document.createElement('button');
  document.body.append(textInput, urlInput, titleInput);
  const insertLink = vi.fn();
  const focus = vi.fn();
  const editor = {
    getSelectedText: () => selected,
    insertLink,
    focus,
  };
  const linkDialog = createLinkDialog({
    dialog,
    form,
    textInput,
    urlInput,
    titleInput,
    cancelButton,
    closeButton,
    editor,
  });
  return {
    linkDialog,
    dialog,
    showModal,
    close,
    form,
    textInput,
    urlInput,
    titleInput,
    cancelButton,
    closeButton,
    insertLink,
    focus,
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('link-dialog', () => {
  it('打开时带入选中文本并清空 URL/标题', () => {
    const { linkDialog, textInput, urlInput, titleInput, showModal } = setup('文字');
    urlInput.value = 'old';
    titleInput.value = 'old';
    linkDialog.open();

    expect(textInput.value).toBe('文字');
    expect(urlInput.value).toBe('');
    expect(titleInput.value).toBe('');
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it('提交后插入链接并关闭', () => {
    const { linkDialog, form, textInput, urlInput, titleInput, insertLink, close } = setup('文字');
    linkDialog.open();
    textInput.value = '站点';
    urlInput.value = ' https://example.com ';
    titleInput.value = '示例';
    form.dispatchEvent(new Event('submit', { cancelable: true }));

    expect(insertLink).toHaveBeenCalledWith('站点', 'https://example.com', '示例');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('URL 为空时不插入', () => {
    const { linkDialog, form, urlInput, insertLink } = setup();
    linkDialog.open();
    urlInput.value = '   ';
    form.dispatchEvent(new Event('submit', { cancelable: true }));

    expect(insertLink).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(urlInput);
  });

  it('取消按钮关闭对话框', () => {
    const { linkDialog, cancelButton, close } = setup();
    linkDialog.open();
    cancelButton.click();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('右上角关闭按钮关闭对话框并把焦点还给编辑器', () => {
    const { linkDialog, closeButton, close, focus } = setup();
    linkDialog.open();
    closeButton.click();
    expect(close).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
