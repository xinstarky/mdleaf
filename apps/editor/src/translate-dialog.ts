import { t } from './i18n.js';
import {
  describeTranslationError,
  type TranslationConfig,
  translateMarkdown,
} from './translation.js';

export type TranslateScope = 'selection' | 'document';

interface TranslateDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  form: HTMLFormElement;
  languageInput: HTMLInputElement;
  scopeSelectionInput: HTMLInputElement;
  scopeDocumentInput: HTMLInputElement;
  scopeMetaEl: HTMLElement;
  sourceEl: HTMLElement;
  sourceLabelEl: HTMLElement;
  sourceTextEl: HTMLElement;
  statusEl: HTMLElement;
  errorEl: HTMLElement;
  loadingEl: HTMLElement;
  resultEl: HTMLElement;
  resultTitleEl: HTMLElement;
  resultPreviewEl: HTMLElement;
  runActionsEl: HTMLElement;
  actionsEl: HTMLElement;
  cancelButton: HTMLButtonElement;
  runButton: HTMLButtonElement;
  retryButton: HTMLButtonElement;
  copyButton: HTMLButtonElement;
  newTabButton: HTMLButtonElement;
  applyButton: HTMLButtonElement;
}

export interface TranslateDialogOptions {
  elements: TranslateDialogElements;
  getSelectedText: () => string;
  getDocumentText: () => string;
  getDefaultTarget: () => string;
  getConfig: () => TranslationConfig;
  translate?: (text: string, target: string, signal: AbortSignal) => Promise<string>;
  renderMarkdown: (markdown: string) => string;
  copyText: (text: string) => Promise<void> | void;
  onApply: (text: string, scope: TranslateScope) => void;
  onOpenInNewTab: (text: string, target: string) => void;
  onTargetUsed: (target: string) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface TranslateDialogOpenPreset {
  text: string;
  allowApply?: boolean;
}

export interface TranslateDialog {
  open(preset?: TranslateDialogOpenPreset): void;
}

interface TranslateResult {
  text: string;
  target: string;
  scope: TranslateScope;
}

const COPY_FEEDBACK_MS = 1500;

export function createTranslateDialog(options: TranslateDialogOptions): TranslateDialog {
  const { elements } = options;
  let scope: TranslateScope = 'document';
  let presetText: string | null = null;
  let result: TranslateResult | null = null;
  let busy = false;
  let aborter: AbortController | null = null;
  let requestId = 0;
  let copyTimer = 0;

  const runTranslation =
    options.translate ??
    ((text: string, target: string, signal: AbortSignal) =>
      translateMarkdown({
        config: options.getConfig(),
        targetLanguage: target,
        text,
        signal,
      }));

  function setError(message: string): void {
    elements.errorEl.textContent = message;
    elements.errorEl.hidden = message === '';
  }

  function setStatus(message: string): void {
    elements.statusEl.textContent = message;
    elements.statusEl.hidden = message === '';
  }

  function setLoading(next: boolean): void {
    elements.loadingEl.hidden = !next;
  }

  function setBusy(next: boolean): void {
    busy = next;
    elements.runButton.disabled = next;
    elements.runButton.textContent = t(next ? '翻译中…' : '翻译');
    elements.cancelButton.textContent = t(next ? '取消翻译' : '取消');
  }

  function resetCopyFeedback(): void {
    if (copyTimer !== 0) {
      clearTimeout(copyTimer);
      copyTimer = 0;
    }
    elements.copyButton.textContent = t('复制');
  }

  function scopeText(which: TranslateScope): string {
    return which === 'selection'
      ? (presetText ?? options.getSelectedText())
      : options.getDocumentText();
  }

  function syncScopeMeta(): void {
    const count = Array.from(scopeText(scope)).length;
    elements.scopeMetaEl.textContent = t(
      scope === 'selection' ? '选中内容 · {count} 字符' : '全文 · {count} 字符',
      { count },
    );
  }

  function syncSourcePanel(): void {
    const text = scopeText('selection');
    if (scope === 'selection' && text.trim() !== '') {
      elements.sourceEl.hidden = false;
      elements.sourceTextEl.textContent = text;
      elements.sourceLabelEl.textContent = t('原文 · 选中内容');
    } else {
      elements.sourceEl.hidden = true;
      elements.sourceTextEl.textContent = '';
    }
  }

  function syncScope(): void {
    elements.scopeSelectionInput.checked = scope === 'selection';
    elements.scopeDocumentInput.checked = scope === 'document';
    elements.applyButton.textContent = t(scope === 'selection' ? '替换选区' : '替换全文');
    syncScopeMeta();
    syncSourcePanel();
  }

  function abortRequest(): void {
    requestId += 1;
    if (aborter !== null) {
      aborter.abort();
      aborter = null;
    }
    if (busy) {
      setBusy(false);
      setStatus(t('已取消翻译'));
    }
    setLoading(false);
    elements.runActionsEl.hidden = false;
  }

  function clearResult(): void {
    result = null;
    elements.resultPreviewEl.replaceChildren();
    elements.resultEl.hidden = true;
    elements.actionsEl.hidden = true;
  }

  function open(preset?: TranslateDialogOpenPreset): void {
    abortRequest();
    clearResult();
    resetCopyFeedback();
    setError('');
    setStatus('');
    setLoading(false);
    const normalizedPreset = preset !== undefined && preset.text.trim() !== '' ? preset : undefined;
    presetText = normalizedPreset?.text ?? null;
    const allowApply = normalizedPreset?.allowApply !== false;
    const selected = presetText ?? options.getSelectedText();
    const hasSelection = selected.trim() !== '';
    scope = hasSelection ? 'selection' : 'document';
    elements.scopeSelectionInput.disabled = !hasSelection;
    elements.scopeDocumentInput.disabled = presetText !== null;
    elements.applyButton.hidden = !allowApply;
    syncScope();
    elements.languageInput.value = options.getDefaultTarget();
    setBusy(false);
    elements.runActionsEl.hidden = false;
    options.elements.dialog.addEventListener('close', onDialogClose);
    if (!elements.dialog.open) elements.dialog.showModal();
    requestAnimationFrame(() => elements.languageInput.focus());
  }

  function onDialogClose(): void {
    if (busy || aborter !== null) abortRequest();
    setLoading(false);
    resetCopyFeedback();
    elements.dialog.removeEventListener('close', onDialogClose);
  }

  function showResult(translated: string, target: string, usedScope: TranslateScope): void {
    result = { text: translated, target, scope: usedScope };
    elements.resultTitleEl.textContent = t('译文 · {language}', { language: target });
    try {
      elements.resultPreviewEl.innerHTML = options.renderMarkdown(translated);
    } catch {
      elements.resultPreviewEl.textContent = translated;
    }
    elements.resultPreviewEl.scrollTop = 0;
    elements.resultEl.hidden = false;
    elements.actionsEl.hidden = false;
    elements.runActionsEl.hidden = true;
    resetCopyFeedback();
    syncScope();
  }

  function submitTranslation(): void {
    if (busy) return;
    const target = elements.languageInput.value.trim();
    if (target === '') {
      setError(t('请先指定目标语言'));
      elements.languageInput.focus();
      return;
    }
    const textScope = scope;
    const text = scopeText(textScope);
    if (text.trim() === '') {
      setError(
        t(
          textScope === 'selection'
            ? '请先在编辑器中选中要翻译的内容'
            : '文档为空，没有可翻译的内容',
        ),
      );
      return;
    }

    abortRequest();
    const controller = new AbortController();
    aborter = controller;
    const id = requestId;
    setError('');
    setStatus('');
    clearResult();
    setBusy(true);
    setLoading(true);
    elements.runActionsEl.hidden = false;
    syncScopeMeta();

    void runTranslation(text, target, controller.signal).then(
      (translated) => {
        if (id !== requestId) return;
        aborter = null;
        setBusy(false);
        setLoading(false);
        setStatus('');
        elements.languageInput.value = target;
        options.onTargetUsed(target);
        showResult(translated, target, textScope);
      },
      (error: unknown) => {
        if (id !== requestId) return;
        aborter = null;
        setBusy(false);
        setLoading(false);
        if (controller.signal.aborted) return;
        setStatus('');
        setError(describeTranslationError(error));
        elements.runActionsEl.hidden = false;
      },
    );
  }

  elements.form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitTranslation();
  });

  elements.dialog.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submitTranslation();
    }
  });

  elements.scopeSelectionInput.addEventListener('change', () => {
    if (elements.scopeSelectionInput.checked) {
      scope = 'selection';
      syncScope();
    }
  });
  elements.scopeDocumentInput.addEventListener('change', () => {
    if (elements.scopeDocumentInput.checked) {
      scope = 'document';
      syncScope();
    }
  });

  elements.cancelButton.addEventListener('click', () => {
    if (busy) abortRequest();
    else elements.dialog.close();
  });

  elements.closeButton.addEventListener('click', () => {
    abortRequest();
    elements.dialog.close();
  });

  elements.retryButton.addEventListener('click', () => {
    submitTranslation();
  });

  elements.copyButton.addEventListener('click', () => {
    const current = result;
    if (current === null) return;
    void Promise.resolve(options.copyText(current.text)).then(
      () => {
        if (copyTimer !== 0) clearTimeout(copyTimer);
        elements.copyButton.textContent = t('已复制');
        copyTimer = window.setTimeout(() => {
          copyTimer = 0;
          elements.copyButton.textContent = t('复制');
        }, COPY_FEEDBACK_MS);
        options.notify?.(t('已复制译文'), 'success');
      },
      () => options.notify?.(t('复制失败'), 'error'),
    );
  });

  elements.newTabButton.addEventListener('click', () => {
    const current = result;
    if (current === null) return;
    abortRequest();
    elements.dialog.close();
    options.onOpenInNewTab(current.text, current.target);
  });

  elements.applyButton.addEventListener('click', () => {
    const current = result;
    if (current === null) return;
    abortRequest();
    elements.dialog.close();
    options.onApply(current.text, current.scope);
  });

  return { open };
}
