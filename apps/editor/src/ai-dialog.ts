import {
  type AiWritingAction,
  aiWritingActionLabel,
  type PromptTemplate,
  runPromptTemplate,
  runWritingAction,
} from './ai-writing.js';
import { diffLines } from './diff.js';
import { t } from './i18n.js';
import { describeTranslationError, type TranslationConfig } from './translation.js';

export type { PromptTemplate } from './ai-writing.js';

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
  viewTabs: HTMLElement;
  viewResult: HTMLButtonElement;
  viewDiff: HTMLButtonElement;
  resultPreviewEl: HTMLElement;
  diffEl: HTMLElement;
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
  generate?: (
    action: AiWritingAction,
    text: string,
    signal: AbortSignal,
    onDelta: (delta: string) => void,
  ) => Promise<string>;
  generateTemplate?: (
    template: PromptTemplate,
    text: string,
    signal: AbortSignal,
    onDelta: (delta: string) => void,
  ) => Promise<string>;
  renderMarkdown: (markdown: string) => string;
  copyText: (text: string) => Promise<void> | void;
  onApply: (text: string, applyMode: AiApplyMode, actionKey: string) => void;
  onOpenInNewTab: (text: string, actionKey: string) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface AiDialogOpenPreset {
  action?: AiWritingAction;
  template?: PromptTemplate;
  text: string;
  scopeLabel: AiScopeLabel;
  applyMode: AiApplyMode;
}

export interface AiDialog {
  open(preset: AiDialogOpenPreset): void;
}

interface AiResult {
  text: string;
  actionKey: string;
  applyMode: AiApplyMode;
}

const COPY_FEEDBACK_MS = 1500;
const STREAM_RENDER_INTERVAL_MS = 80;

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

function applyLabel(action: AiWritingAction | undefined, applyMode: AiApplyMode): string {
  switch (applyMode) {
    case 'replace-selection':
      return t('替换选区');
    case 'replace-document':
      return t('替换全文');
    case 'insert':
      return action === 'continue' ? t('插入续写') : t('插入到光标后');
  }
}

function presetDisplayName(preset: AiDialogOpenPreset): string {
  if (preset.template !== undefined) return preset.template.name;
  return preset.action === undefined ? '' : aiWritingActionLabel(preset.action);
}

function presetActionKey(preset: AiDialogOpenPreset): string {
  if (preset.template !== undefined) return preset.template.name;
  return preset.action ?? '';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

function renderDiffHtml(previous: string, next: string): string {
  const lines = diffLines(previous, next);
  const html: string[] = [];
  for (const line of lines) {
    const sign = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
    const segments = line.segments
      .map((segment) =>
        segment.type === 'same'
          ? escapeHtml(segment.text)
          : `<span class="diff-seg diff-${segment.type}">${escapeHtml(segment.text)}</span>`,
      )
      .join('');
    html.push(
      `<div class="diff-line diff-${line.type}"><span class="diff-sign">${sign}</span><span class="diff-text">${segments}</span></div>`,
    );
  }
  return html.join('');
}

export function createAiDialog(options: AiDialogOptions): AiDialog {
  const { elements } = options;
  let preset: AiDialogOpenPreset | null = null;
  let result: AiResult | null = null;
  let busy = false;
  let aborter: AbortController | null = null;
  let requestId = 0;
  let copyTimer = 0;
  let streamTimer = 0;
  let streamText = '';

  const generate: NonNullable<AiDialogOptions['generate']> =
    options.generate ??
    ((action, text, signal, onDelta) =>
      runWritingAction({
        action,
        text,
        config: options.getConfig(),
        signal,
        onDelta,
      }));

  const generateTemplate: NonNullable<AiDialogOptions['generateTemplate']> =
    options.generateTemplate ??
    ((template, text, signal, onDelta) =>
      runPromptTemplate({
        template,
        text,
        config: options.getConfig(),
        signal,
        onDelta,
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

  function clearStreamTimer(): void {
    if (streamTimer !== 0) {
      clearTimeout(streamTimer);
      streamTimer = 0;
    }
  }

  function setActiveView(view: 'result' | 'diff'): void {
    const showDiff = view === 'diff';
    elements.resultPreviewEl.hidden = showDiff;
    elements.diffEl.hidden = !showDiff;
    elements.viewResult.classList.toggle('active', !showDiff);
    elements.viewDiff.classList.toggle('active', showDiff);
    elements.viewResult.setAttribute('aria-pressed', String(!showDiff));
    elements.viewDiff.setAttribute('aria-pressed', String(showDiff));
  }

  function clearResult(): void {
    clearStreamTimer();
    result = null;
    elements.resultPreviewEl.replaceChildren();
    elements.diffEl.replaceChildren();
    elements.resultEl.hidden = true;
    elements.actionsEl.hidden = true;
    elements.viewTabs.hidden = true;
    elements.diffEl.hidden = true;
    elements.resultPreviewEl.hidden = false;
    setActiveView('result');
  }

  function abortRequest(): void {
    requestId += 1;
    clearStreamTimer();
    if (aborter !== null) {
      aborter.abort();
      aborter = null;
    }
    setBusy(false);
    setLoading(false);
    elements.runActionsEl.hidden = false;
  }

  function applyStreamPreview(): void {
    try {
      elements.resultPreviewEl.innerHTML = options.renderMarkdown(streamText);
    } catch {
      elements.resultPreviewEl.textContent = streamText;
    }
  }

  function renderStreamPreview(id: number): void {
    if (streamTimer !== 0) return;
    applyStreamPreview();
    streamTimer = window.setTimeout(() => {
      streamTimer = 0;
      if (id !== requestId) return;
      applyStreamPreview();
    }, STREAM_RENDER_INTERVAL_MS);
  }

  function showResult(text: string, current: AiDialogOpenPreset, actionKey: string): void {
    clearStreamTimer();
    result = { text, actionKey, applyMode: current.applyMode };
    elements.resultTitleEl.textContent = t('AI 结果 · {action}', {
      action: presetDisplayName(current),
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
    if (current.applyMode === 'replace-selection' || current.applyMode === 'replace-document') {
      elements.diffEl.innerHTML = renderDiffHtml(current.text, text);
      elements.diffEl.scrollTop = 0;
      elements.viewTabs.hidden = false;
      setActiveView('diff');
    } else {
      elements.diffEl.replaceChildren();
      elements.viewTabs.hidden = true;
      setActiveView('result');
    }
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
    elements.resultTitleEl.textContent = t('AI 结果 · {action}', {
      action: presetDisplayName(current),
    });
    streamText = '';
    let streamStarted = false;

    const onDelta = (delta: string): void => {
      if (id !== requestId) return;
      if (delta === '') return;
      streamText += delta;
      if (!streamStarted) {
        streamStarted = true;
        setLoading(false);
        elements.resultEl.hidden = false;
        elements.actionsEl.hidden = true;
        elements.viewTabs.hidden = true;
        setActiveView('result');
      }
      renderStreamPreview(id);
    };

    const actionKey = presetActionKey(current);
    const promise =
      current.template !== undefined
        ? generateTemplate(current.template, current.text, controller.signal, onDelta)
        : generate(current.action ?? 'polish', current.text, controller.signal, onDelta);

    void promise.then(
      (output) => {
        if (id !== requestId) return;
        aborter = null;
        clearStreamTimer();
        setBusy(false);
        setLoading(false);
        showResult(output, current, actionKey);
      },
      (error: unknown) => {
        if (id !== requestId) return;
        aborter = null;
        clearStreamTimer();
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
      action: presetDisplayName(nextPreset),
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
    clearStreamTimer();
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

  elements.viewResult.addEventListener('click', () => {
    setActiveView('result');
  });

  elements.viewDiff.addEventListener('click', () => {
    if (result === null) return;
    if (result.applyMode !== 'replace-selection' && result.applyMode !== 'replace-document') return;
    setActiveView('diff');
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
    options.onOpenInNewTab(current.text, current.actionKey);
  });

  elements.applyButton.addEventListener('click', () => {
    const current = result;
    if (current === null) return;
    abortRequest();
    elements.dialog.close();
    options.onApply(current.text, current.applyMode, current.actionKey);
  });

  return { open };
}
