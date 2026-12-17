import { t } from './i18n.js';

export interface ImageRenameDialogElements {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  input: HTMLInputElement;
  error: HTMLElement;
  closeButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
}

export interface ImageRenameDialog {
  open(initialName: string): Promise<string | null>;
}

/** 预览区图片重命名对话框；关闭、取消或 Esc 均返回 null。 */
export function createImageRenameDialog(elements: ImageRenameDialogElements): ImageRenameDialog {
  const { dialog, form, input, error, closeButton, cancelButton } = elements;
  let pending: ((value: string | null) => void) | null = null;

  function hideError(): void {
    error.textContent = '';
    error.hidden = true;
  }

  function showError(message: string): void {
    error.textContent = message;
    error.hidden = false;
  }

  function settle(value: string | null): void {
    const resolve = pending;
    pending = null;
    if (dialog.open) dialog.close();
    if (resolve !== null) resolve(value);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (value === '') {
      showError(t('请输入文件名'));
      input.focus();
      return;
    }
    hideError();
    settle(value);
  });

  closeButton.addEventListener('click', () => {
    settle(null);
  });

  cancelButton.addEventListener('click', () => {
    settle(null);
  });

  dialog.addEventListener('cancel', (event: Event) => {
    event.preventDefault();
    settle(null);
  });

  dialog.addEventListener('close', () => {
    if (pending !== null) {
      const resolve = pending;
      pending = null;
      resolve(null);
    }
  });

  return {
    open(initialName: string): Promise<string | null> {
      return new Promise<string | null>((resolve) => {
        const previous = pending;
        pending = resolve;
        if (previous !== null) previous(null);
        input.value = initialName;
        hideError();
        if (!dialog.open) dialog.showModal();
        input.focus();
        input.select();
      });
    },
  };
}
