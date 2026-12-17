import { type AiWritingAction, aiWritingActionLabel, runWritingAction } from './ai-writing.js';
import { t } from './i18n.js';
import { describeTranslationError, type TranslationConfig } from './translation.js';

export type AiScopeLabel = 'selection' | 'document' | 'cursor';
export type AiApplyMode = 'replace-selection' | 'replace-document' | 'insert';

interface AiDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  metaEl: HTMLElement;
  sourceEl: HTMLElement;
  sourceLabelEl: HTMLElement;
  sourceTextEl: HTMLElement;
  loadingEl: HTMLElement;
  errorEl: HTMLElement;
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

export interface AiDialogOptions {
  elements: AiDialogElements;
  getConfig: () => TranslationConfig;
  generate?: (action: AiWritingAction, text: string, signal: AbortSignal) => Promise<string>;
  renderMarkdown: (markdown: string) => string;
  copyText: (text: string) => Promise<void> | void;
  onApply: (text: string, applyMode: AiApplyMode, action: AiWritingAction) => void;
  onOpenInNewTab: (text: string, action: AiWritingAction) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface AiDialogOpenPreset {
  action: AiWritingAction;
  text: string;
  scopeLabel: AiScopeLabel;
  applyMode: AiApplyMode;
}

export interface AiDialog {
  open(preset: AiDialogOpenPreset): void;
}

interface AiResult {
  text: string;
  action: AiWritingAction;
  applyMode: AiApplyMode;
}

const COPY_FEEDBACK_MS = 1500;

function scopeDisplay(scope: AiScopeLabel): string {
  switch (scope) {
    case 'selection':
      return t('选中内容');
    case 'document':
      return t('全文');
    case 'cursor':
      return t('上下文');
  }
}

function sourceLabel(scope: AiScopeLabel): string {
  if (scope === 'cursor') return t('续写上下文');
  return t('原文 · {scope}', { scope: scopeDisplay(scope) });
}

function applyLabel(action: AiWritingAction, applyMode: AiApplyMode): string {
  switch (applyMode) {
    case 'replace-selection':
      return t('替换选区');
    case 'replace-document':
      return t('替换全文');
    case 'insert':
      return action === 'continue' ? t('插入续写') : t('插入到光标后');
  }
}

export function createAiDialog(options: AiDialogOptions): AiDialog {
  const { elements } = options;
  let preset: AiDialogOpenPreset | null = null;
  let result: AiResult | null = null;
  let busy = false;
  let aborter: AbortController | null = null;
  let requestId = 0;
  let copyTimer = 0;

  const generate =
    options.generate ??
    ((action: AiWritingAction, text: string, signal: AbortSignal) =>
      runWritingAction({
        action,
        text,
        config: options.getConfig(),
        signal,
      }));

  function setError(message: string): void {
    elements.errorEl.textContent = message;
    elements.errorEl.hidden = message === '';
  }

  function setLoading(next: boolean): void {
    elements.loadingEl.hidden = !next;
  }

  function setBusy(next: boolean): void {
    busy = next;
    elements.runButton.disabled = next;
    elements.retryButton.disabled = next;
    elements.cancelButton.textContent = t(next ? '取消生成' : '取消');
  }

  function resetCopyFeedback(): void {
    if (copyTimer !== 0) {
      clearTimeout(copyTimer);
      copyTimer = 0;
    }
    elements.copyButton.textContent = t('复制');
  }

  function clearResult(): void {
    result = null;
    elements.resultPreviewEl.replaceChildren();
    elements.resultEl.hidden = true;
    elements.actionsEl.hidden = true;
  }

  function abortRequest(): void {
    requestId += 1;
    if (aborter !== null) {
      aborter.abort();
      aborter = null;
    }
    setBusy(false);
    setLoading(false);
    elements.runActionsEl.hidden = false;
  }

  function showResult(text: string, action: AiWritingAction, applyMode: AiApplyMode): void {
    result = { text, action, applyMode };
    elements.resultTitleEl.textContent = t('AI 结果 · {action}', {
      action: aiWritingActionLabel(action),
    });
    try {
      elements.resultPreviewEl.innerHTML = options.renderMarkdown(text);
    } catch {
      elements.resultPreviewEl.textContent = text;
    }
    elements.resultPreviewEl.scrollTop = 0;
    elements.resultEl.hidden = false;
    elements.actionsEl.hidden = false;
    elements.runActionsEl.hidden = true;
    resetCopyFeedback();
  }

  function startRequest(): void {
    const current = preset;
    if (current === null || busy) return;
    if (current.text.trim() === '') {
      clearResult();
      setError(
        t(current.action === 'continue' ? '没有可续写的上下文' : '编辑区为空，没有可写作的内容'),
      );
      elements.runActionsEl.hidden = false;
      return;
    }

    abortRequest();
    const controller = new AbortController();
    aborter = controller;
    const id = requestId;
    setError('');
    clearResult();
    setBusy(true);
    setLoading(true);
    elements.runActionsEl.hidden = false;

    void generate(current.action, current.text, controller.signal).then(
      (output) => {
        if (id !== requestId) return;
        aborter = null;
        setBusy(false);
        setLoading(false);
        showResult(output, current.action, current.applyMode);
      },
      (error: unknown) => {
        if (id !== requestId) return;
        aborter = null;
        setBusy(false);
        setLoading(false);
        if (controller.signal.aborted) return;
        clearResult();
        setError(describeTranslationError(error));
        elements.runActionsEl.hidden = false;
      },
    );
  }

  function regenerate(): void {
    const current = preset;
    if (current === null || busy || result === null) return;
    startRequest();
  }

  function open(nextPreset: AiDialogOpenPreset): void {
    abortRequest();
    clearResult();
    resetCopyFeedback();
    setError('');
    setLoading(false);
    preset = nextPreset;
    const count = Array.from(nextPreset.text).length;
    elements.metaEl.textContent = t('{action} · {scope} · {count} 字符', {
      action: aiWritingActionLabel(nextPreset.action),
      scope: scopeDisplay(nextPreset.scopeLabel),
      count,
    });
    elements.sourceEl.hidden = false;
    elements.sourceLabelEl.textContent = sourceLabel(nextPreset.scopeLabel);
    elements.sourceTextEl.textContent = nextPreset.text;
    elements.applyButton.textContent = applyLabel(nextPreset.action, nextPreset.applyMode);
    setBusy(false);
    elements.runActionsEl.hidden = false;
    if (!elements.dialog.open) elements.dialog.showModal();
    startRequest();
  }

  elements.dialog.addEventListener('close', () => {
    if (busy || aborter !== null) abortRequest();
    setLoading(false);
    resetCopyFeedback();
  });

  elements.dialog.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      regenerate();
    }
  });

  elements.closeButton.addEventListener('click', () => {
    abortRequest();
    elements.dialog.close();
  });

  elements.cancelButton.addEventListener('click', () => {
    if (busy) abortRequest();
    else elements.dialog.close();
  });

  elements.runButton.addEventListener('click', () => {
    startRequest();
  });

  elements.retryButton.addEventListener('click', () => {
    startRequest();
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
        options.notify?.(t('已复制 AI 结果'), 'success');
      },
      () => options.notify?.(t('复制失败'), 'error'),
    );
  });

  elements.newTabButton.addEventListener('click', () => {
    const current = result;
    if (current === null) return;
    abortRequest();
    elements.dialog.close();
    options.onOpenInNewTab(current.text, current.action);
  });

  elements.applyButton.addEventListener('click', () => {
    const current = result;
    if (current === null) return;
    abortRequest();
    elements.dialog.close();
    options.onApply(current.text, current.applyMode, current.action);
  });

  return { open };
}
