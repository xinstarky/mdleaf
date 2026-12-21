import { t } from '../shared/i18n.js';
export interface ConfirmDialogElements {
  dialog: HTMLDialogElement;
  title: HTMLElement;
  message: HTMLElement;
  okButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
}

export interface ConfirmDialog {
  ask(message: string, okText?: string, title?: string): Promise<boolean>;
}

/** 应用内确认框；关闭对话框等同于取消。 */
export function createConfirmDialog(elements: ConfirmDialogElements): ConfirmDialog {
  const { dialog, title, message, okButton, cancelButton } = elements;

  function ask(text: string, okText = t('继续'), heading = t('未保存的修改')): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean): void => {
        if (settled) return;
        settled = true;
        okButton.removeEventListener('click', onOk);
        cancelButton.removeEventListener('click', onCancel);
        dialog.close();
        resolve(value);
      };
      const onOk = (): void => finish(true);
      const onCancel = (): void => finish(false);
      title.textContent = heading;
      message.textContent = text;
      okButton.textContent = okText;
      okButton.addEventListener('click', onOk);
      cancelButton.addEventListener('click', onCancel);
      dialog.addEventListener('close', () => finish(false), { once: true });
      dialog.showModal();
    });
  }

  return { ask };
}
