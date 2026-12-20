import { createTextPromptDialog } from '../shared/dialog.js';
import { t } from '../shared/i18n.js';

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
  /** 提交时的业务校验；返回错误文案时保持对话框打开并显示该错误。 */
  validate?: ((value: string) => string | null) | undefined;
}

export interface PromptDialog {
  open(options: PromptDialogOptions): Promise<string | null>;
}

/** 通用文本输入对话框；关闭、取消或 Esc 均返回 null。 */
export function createPromptDialog(elements: PromptDialogElements): PromptDialog {
  const prompt = createTextPromptDialog(elements);
  return {
    open(options: PromptDialogOptions): Promise<string | null> {
      return prompt.open({
        initial: options.initial,
        emptyMessage: t('请输入内容'),
        validate: options.validate,
        onOpen: () => {
          elements.title.textContent = options.title;
          elements.label.textContent = options.label;
          elements.confirmButton.textContent = options.confirmLabel;
        },
      });
    },
  };
}
