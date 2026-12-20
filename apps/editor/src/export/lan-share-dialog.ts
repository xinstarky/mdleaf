import type { LanShareInfo } from '../app/bridge.js';
import { t } from '../shared/i18n.js';

export interface LanShareDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  statusEl: HTMLElement;
  urlsEl: HTMLElement;
  urlInput: HTMLInputElement;
  localUrlInput: HTMLInputElement;
  copyButton: HTMLButtonElement;
  openButton: HTMLButtonElement;
  stopButton: HTMLButtonElement;
}

export interface LanShareDialogOptions {
  elements: LanShareDialogElements;
  copyText: (text: string) => Promise<void> | void;
  openUrl: (url: string) => void;
  onStop: () => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface LanShareDialog {
  open(): void;
  setGenerating(): void;
  setInfo(info: LanShareInfo): void;
  setError(message: string): void;
  close(): void;
  isOpen(): boolean;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export function createLanShareDialog(options: LanShareDialogOptions): LanShareDialog {
  const { elements } = options;
  let stopNotified = false;

  function notifyStop(): void {
    if (stopNotified) return;
    stopNotified = true;
    options.onStop();
  }

  function closeDialog(): void {
    if (elements.dialog.open) elements.dialog.close();
  }

  function requestStop(): void {
    notifyStop();
    closeDialog();
  }

  function notifyCopied(result: unknown): void {
    if (isPromiseLike(result)) {
      void Promise.resolve(result).then(
        () => options.notify?.(t('已复制分享地址'), 'success'),
        () => options.notify?.(t('复制失败'), 'error'),
      );
      return;
    }
    options.notify?.(t('已复制分享地址'), 'success');
  }

  elements.copyButton.addEventListener('click', () => {
    try {
      notifyCopied(options.copyText(elements.urlInput.value));
    } catch {
      options.notify?.(t('复制失败'), 'error');
    }
  });

  elements.openButton.addEventListener('click', () => {
    const url = elements.localUrlInput.value;
    if (url === '') return;
    options.openUrl(url);
  });

  elements.stopButton.addEventListener('click', () => {
    requestStop();
  });

  elements.closeButton.addEventListener('click', () => {
    requestStop();
  });

  elements.dialog.addEventListener('cancel', (event: Event) => {
    event.preventDefault();
    requestStop();
  });

  elements.dialog.addEventListener('keydown', (event: Event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key !== 'Escape') return;
    keyboard.preventDefault();
    requestStop();
  });

  elements.dialog.addEventListener('close', () => {
    notifyStop();
  });

  return {
    open(): void {
      stopNotified = false;
      if (!elements.dialog.open) elements.dialog.showModal();
    },
    setGenerating(): void {
      elements.statusEl.hidden = false;
      elements.statusEl.dataset.tone = 'muted';
      elements.statusEl.textContent = t('正在生成站点…');
      elements.urlsEl.hidden = true;
      elements.urlInput.value = '';
      elements.localUrlInput.value = '';
      elements.stopButton.textContent = t('停止分享');
    },
    setInfo(info: LanShareInfo): void {
      elements.urlsEl.hidden = false;
      elements.statusEl.hidden = false;
      elements.statusEl.dataset.tone = 'success';
      elements.statusEl.textContent = t('分享中');
      elements.urlInput.value = info.url;
      elements.localUrlInput.value = info.localUrl;
      elements.stopButton.textContent = t('停止分享');
    },
    setError(message: string): void {
      elements.statusEl.hidden = false;
      elements.statusEl.dataset.tone = 'error';
      elements.statusEl.textContent = message;
      elements.urlsEl.hidden = true;
      elements.stopButton.textContent = t('停止分享');
    },
    close(): void {
      closeDialog();
    },
    isOpen(): boolean {
      return elements.dialog.open;
    },
  };
}
