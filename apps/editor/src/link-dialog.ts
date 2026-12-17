import type { EditorHandle } from './editor.js';

type LinkEditor = Pick<EditorHandle, 'getSelectedText' | 'insertLink'>;

export interface LinkDialogOptions {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  textInput: HTMLInputElement;
  urlInput: HTMLInputElement;
  titleInput: HTMLInputElement;
  cancelButton: HTMLButtonElement;
  editor: LinkEditor;
}

export interface LinkDialog {
  open(): void;
}

/** 插入链接对话框：选中文本作为链接文字，提交后写回编辑器。 */
export function createLinkDialog(options: LinkDialogOptions): LinkDialog {
  const { dialog, form, textInput, urlInput, titleInput, cancelButton, editor } = options;

  function open(): void {
    const selected = editor.getSelectedText();
    textInput.value = selected;
    urlInput.value = '';
    titleInput.value = '';
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => {
      if (selected === '') textInput.focus();
      else urlInput.focus();
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const url = urlInput.value.trim();
    if (url === '') {
      urlInput.focus();
      return;
    }
    editor.insertLink(textInput.value, url, titleInput.value.trim());
    dialog.close();
  });
  cancelButton.addEventListener('click', () => dialog.close());

  return { open };
}
