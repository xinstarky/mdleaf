import { t } from './i18n.js';

export interface PromptDialogElements {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  title: HTMLElement;
  label: HTMLElement;
  input: HTMLInputElement;
  error: HTMLElement;
  closeButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
  confirmButton: HTMLButtonElement;
}

interface PromptDialogOptions {
  title: string;
  label: string;
  initial: string;
  confirmLabel: string;
}

export interface PromptDialog {
  open(options: PromptDialogOptions): Promise<string | null>;
}

/** 通用文本输入对话框；关闭、取消或 Esc 均返回 null。 */
export function createPromptDialog(elements: PromptDialogElements): PromptDialog {
  const { dialog, form, title, label, input, error, closeButton, cancelButton, confirmButton } =
    elements;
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
      showError(t('请输入内容'));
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
    open(options: PromptDialogOptions): Promise<string | null> {
      return new Promise<string | null>((resolve) => {
        const previous = pending;
        pending = resolve;
        if (previous !== null) previous(null);
        title.textContent = options.title;
        label.textContent = options.label;
        input.value = options.initial;
        confirmButton.textContent = options.confirmLabel;
        hideError();
        if (!dialog.open) dialog.showModal();
        input.focus();
        input.select();
      });
    },
  };
}
