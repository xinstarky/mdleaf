import { t } from '../shared/i18n.js';

const COPY_FEEDBACK_MS = 1500;

export interface CopyFeedback {
  flash(): void;
  reset(): void;
}

export function createCopyFeedback(button: HTMLElement): CopyFeedback {
  let timer = 0;

  function reset(): void {
    if (timer !== 0) {
      clearTimeout(timer);
      timer = 0;
    }
    button.textContent = t('复制');
  }

  function flash(): void {
    if (timer !== 0) clearTimeout(timer);
    button.textContent = t('已复制');
    timer = window.setTimeout(() => {
      timer = 0;
      button.textContent = t('复制');
    }, COPY_FEEDBACK_MS);
  }

  return { flash, reset };
}
