import { createTextPromptDialog } from '../shared/dialog.js';
import { t } from '../shared/i18n.js';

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
  const prompt = createTextPromptDialog(elements);
  return {
    open(initialName: string): Promise<string | null> {
      return prompt.open({ initial: initialName, emptyMessage: t('请输入文件名') });
    },
  };
}
