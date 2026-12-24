import { t } from '../shared/i18n.js';
import { describeTranslationError } from './translation.js';

interface PreviewTranslationElements {
  toolbar?: HTMLElement;
  originalButton: HTMLButtonElement;
  translatedButton: HTMLButtonElement;
  entryButton?: HTMLButtonElement;
  languageInput: HTMLInputElement;
  statusEl: HTMLElement;
  retryButton: HTMLButtonElement;
  exportButton: HTMLButtonElement;
}

type PreviewNotify = (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;

export interface PreviewTranslationOptions {
  elements: PreviewTranslationElements;
  getSource: () => string;
  getTarget: () => string;
  setTarget: (target: string) => void;
  isConfigured: () => boolean;
  onNotConfigured: () => void;
  translate: (text: string, target: string, signal: AbortSignal) => Promise<string>;
  renderTranslated: (markdown: string) => void;
  renderOriginal: () => void;
  onModeChange?: (translated: boolean) => void;
  notify?: PreviewNotify;
  getCachedTranslation?: (source: string, target: string) => string | null;
  storeTranslation?: (source: string, target: string, markdown: string) => void;
  onExport?: () => void;
}

export interface PreviewTranslationController {
  isTranslated(): boolean;
  setMode(translated: boolean): void;
  onSourceChanged(source: string): void;
  refresh(): void;
  resetForDocumentSwitch(): void;
  syncTarget(target: string, autoRefresh?: boolean): void;
  currentTarget(): string;
  currentTranslation(): { source: string; target: string; markdown: string } | null;
  destroy(): void;
}

interface CachedTranslation {
  source: string;
  target: string;
  markdown: string;
}

type Status = 'idle' | 'loading' | 'error';

export function createPreviewTranslation(
  options: PreviewTranslationOptions,
): PreviewTranslationController {
  const { elements } = options;
  let active = false;
  let status: Status = 'idle';
  let errorMessage = '';
  let cached: CachedTranslation | null = null;
  let aborter: AbortController | null = null;
  let requestId = 0;

  elements.languageInput.value = options.getTarget();

  function abort(): void {
    requestId += 1;
    if (aborter !== null) {
      aborter.abort();
      aborter = null;
    }
  }

  function syncUi(): void {
    elements.toolbar?.setAttribute('data-mode', active ? 'translated' : 'original');
    elements.originalButton.classList.toggle('active', !active);
    elements.originalButton.setAttribute('aria-selected', String(!active));
    elements.originalButton.tabIndex = active ? -1 : 0;
    elements.translatedButton.classList.toggle('active', active);
    elements.translatedButton.setAttribute('aria-selected', String(active));
    elements.translatedButton.tabIndex = active ? 0 : -1;

    let statusText = '';
    let retryLabel = '';
    let tone = 'info';
    let state: 'idle' | 'loading' | 'stale' | 'error' = 'idle';
    if (status === 'loading') {
      statusText = t('翻译中…');
      state = 'loading';
    } else if (status === 'error') {
      statusText = errorMessage;
      retryLabel = t('重试');
      tone = 'error';
      state = 'error';
    } else if (active && cached !== null) {
      const source = options.getSource();
      const target = options.getTarget().trim();
      if (source !== cached.source || target !== cached.target) {
        statusText = t('原文或目标语言已变化，译文可能已过期');
        retryLabel = t('重新翻译');
        tone = 'warning';
        state = 'stale';
      }
    }

    elements.statusEl.textContent = statusText;
    elements.statusEl.dataset.tone = tone;
    elements.statusEl.dataset.state = state;
    elements.statusEl.hidden = statusText === '';
    elements.retryButton.textContent = retryLabel;
    elements.retryButton.hidden = retryLabel === '';
    const canExport =
      active &&
      status === 'idle' &&
      cached !== null &&
      cached.source === options.getSource() &&
      cached.target === options.getTarget().trim();
    elements.exportButton.hidden = !canExport;
  }

  function currentTranslation(): { source: string; target: string; markdown: string } | null {
    if (!active || cached === null) return null;
    if (cached.source !== options.getSource()) return null;
    if (cached.target !== options.getTarget().trim()) return null;
    return {
      source: cached.source,
      target: cached.target,
      markdown: cached.markdown,
    };
  }

  function refresh(): void {
    if (!active) return;
    const source = options.getSource();
    const target = options.getTarget().trim();
    if (source.trim() === '') {
      status = 'error';
      errorMessage = t('文档为空，没有可翻译的内容');
      syncUi();
      return;
    }
    if (target === '') {
      status = 'error';
      errorMessage = t('请先指定目标语言');
      syncUi();
      return;
    }

    abort();
    const controller = new AbortController();
    aborter = controller;
    const id = requestId;
    status = 'loading';
    errorMessage = '';
    syncUi();

    void options.translate(source, target, controller.signal).then(
      (markdown) => {
        if (id !== requestId || !active) return;
        aborter = null;
        cached = { source, target, markdown };
        status = 'idle';
        errorMessage = '';
        options.storeTranslation?.(source, target, markdown);
        syncUi();
        options.renderTranslated(markdown);
      },
      (error: unknown) => {
        if (id !== requestId || !active) return;
        aborter = null;
        if (controller.signal.aborted) return;
        status = 'error';
        errorMessage = describeTranslationError(error);
        syncUi();
        options.notify?.(errorMessage, 'error');
      },
    );
  }

  function setMode(translated: boolean): void {
    if (translated === active) {
      syncUi();
      return;
    }
    if (!translated) {
      abort();
      active = false;
      status = 'idle';
      errorMessage = '';
      syncUi();
      options.onModeChange?.(false);
      options.renderOriginal();
      return;
    }
    if (!options.isConfigured()) {
      options.onNotConfigured();
      syncUi();
      return;
    }
    const source = options.getSource();
    if (source.trim() === '') {
      options.notify?.(t('文档为空，没有可翻译的内容'), 'info');
      syncUi();
      return;
    }
    active = true;
    status = 'idle';
    errorMessage = '';
    options.onModeChange?.(true);
    const target = options.getTarget().trim();
    if (cached !== null && cached.source === source && cached.target === target) {
      syncUi();
      options.renderTranslated(cached.markdown);
      return;
    }
    const stored = options.getCachedTranslation?.(source, target) ?? null;
    if (stored !== null) {
      cached = { source, target, markdown: stored };
      syncUi();
      options.renderTranslated(stored);
      return;
    }
    syncUi();
    refresh();
  }

  function onSourceChanged(_source: string): void {
    if (!active) return;
    if (status === 'idle') syncUi();
  }

  function resetForDocumentSwitch(): void {
    abort();
    const wasActive = active;
    active = false;
    status = 'idle';
    errorMessage = '';
    cached = null;
    syncUi();
    if (wasActive) options.onModeChange?.(false);
  }

  function syncTarget(target: string, autoRefresh = true): void {
    elements.languageInput.value = target;
    if (!active) {
      syncUi();
      return;
    }
    if (autoRefresh && (status === 'loading' || cached?.target !== target.trim())) refresh();
    else syncUi();
  }

  elements.originalButton.addEventListener('click', () => {
    setMode(false);
    elements.entryButton?.focus();
  });
  elements.translatedButton.addEventListener('click', () => setMode(true));
  elements.entryButton?.addEventListener('click', () => {
    setMode(true);
    if (active) elements.translatedButton.focus();
  });
  elements.retryButton.addEventListener('click', () => refresh());
  elements.exportButton.addEventListener('click', () => options.onExport?.());
  elements.languageInput.addEventListener('change', () => {
    const target = elements.languageInput.value.trim();
    if (target === '') {
      elements.languageInput.value = options.getTarget();
      return;
    }
    options.setTarget(target);
    if (active) refresh();
  });

  syncUi();

  return {
    isTranslated: () => active,
    setMode,
    onSourceChanged,
    refresh,
    resetForDocumentSwitch,
    syncTarget,
    currentTarget: () => options.getTarget().trim(),
    currentTranslation,
    destroy(): void {
      abort();
    },
  };
}
