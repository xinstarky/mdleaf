/** 对话框通用的关闭与文本输入逻辑。 */

/** 绑定关闭/取消按钮，并拦截 Esc（cancel 事件）后关闭。 */
export function wireDialogDismiss(
  dialog: HTMLDialogElement,
  closeButton: HTMLButtonElement,
  cancelButton?: HTMLButtonElement,
): void {
  closeButton.addEventListener('click', () => dialog.close());
  cancelButton?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event: Event) => {
    event.preventDefault();
    dialog.close();
  });
}

export interface TextPromptElements {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  input: HTMLInputElement;
  error: HTMLElement;
  closeButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
}

interface TextPromptOpenOptions {
  initial: string;
  emptyMessage: string;
  /** 提交时的业务校验；返回错误文案时保持对话框打开并在表单内显示该错误。 */
  validate?: ((value: string) => string | null) | undefined;
  /** 展示对话框前设置标题、标签等文案。 */
  onOpen?: () => void;
}

export interface TextPromptDialog {
  open(options: TextPromptOpenOptions): Promise<string | null>;
}

/** 单行文本输入对话框；提交返回 trim 后的文本，关闭、取消或 Esc 均返回 null。 */
export function createTextPromptDialog(elements: TextPromptElements): TextPromptDialog {
  const { dialog, form, input, error, closeButton, cancelButton } = elements;
  let pending: ((value: string | null) => void) | null = null;
  let activeEmptyMessage = '';
  let activeValidate: ((value: string) => string | null) | undefined;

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
      showError(activeEmptyMessage);
      input.focus();
      return;
    }
    const validationError = activeValidate?.(value) ?? null;
    if (validationError !== null) {
      showError(validationError);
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
    open(options: TextPromptOpenOptions): Promise<string | null> {
      return new Promise<string | null>((resolve) => {
        const previous = pending;
        pending = resolve;
        activeEmptyMessage = options.emptyMessage;
        activeValidate = options.validate;
        if (previous !== null) previous(null);
        options.onOpen?.();
        input.value = options.initial;
        hideError();
        if (!dialog.open) dialog.showModal();
        input.focus();
        input.select();
      });
    },
  };
}
