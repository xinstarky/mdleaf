import { vi } from 'vitest';

export interface FakeDialog {
  dialog: HTMLDialogElement;
  showModal: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

/** happy-dom 的 dialog 不会真的切换 open；用最小桩模拟 showModal/close 与 close 事件。 */
export function fakeDialog(): FakeDialog {
  const dialog = document.createElement('dialog');
  const showModal = vi.fn(() => {
    Object.defineProperty(dialog, 'open', { value: true, configurable: true });
  });
  const close = vi.fn(() => {
    Object.defineProperty(dialog, 'open', { value: false, configurable: true });
    dialog.dispatchEvent(new Event('close'));
  });
  dialog.showModal = showModal;
  dialog.close = close;
  return { dialog, showModal, close };
}
