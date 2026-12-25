import { t } from '../shared/i18n.js';
import { icon } from '../shared/icons.js';
import { readLocal, removeLocal, writeLocal } from '../shared/storage.js';
import {
  type ChatMessage,
  describeTranslationError,
  streamChatCompletion,
  type TranslationConfig,
} from '../translation/translation.js';

export interface AiChatOptions {
  panel: HTMLElement;
  messagesEl: HTMLElement;
  inputEl: HTMLTextAreaElement;
  sendButton: HTMLButtonElement;
  stopButton: HTMLButtonElement;
  clearButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
  statusEl: HTMLElement;
  ensureReady: () => boolean;
  getDocumentText: () => string;
  getConfig: () => TranslationConfig;
  stream?: (
    messages: ChatMessage[],
    signal: AbortSignal,
    onDelta: (delta: string) => void,
  ) => Promise<string>;
  renderAssistant: (markdown: string, container: HTMLElement) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
  /** 空状态容器（可选） */
  emptyEl?: HTMLElement | null;
  /** 建议问题容器（可选） */
  suggestionsEl?: HTMLElement | null;
  /** 回到底部按钮（可选） */
  jumpButton?: HTMLButtonElement | null;
  /** 左侧宽度拖拽条（可选） */
  resizerEl?: HTMLElement | null;
  /** 当前文档名显示元素（可选） */
  docNameEl?: HTMLElement | null;
  /** 是否以选区作为本次提问的唯一文档上下文 */
  getSelectionText?: () => string;
  /** 引用选区按钮（可选） */
  selectionButton?: HTMLButtonElement | null;
  /** 当前选区信息条（可选） */
  selectionEl?: HTMLElement | null;
  /** 回答范围提示（可选） */
  scopeEl?: HTMLElement | null;
  /** 选区信息条标题（可选） */
  selectionLabel?: HTMLElement | null;
  /** 选区内容预览（可选） */
  selectionPreview?: HTMLElement | null;
  /** 移除选区引用按钮（可选） */
  selectionClear?: HTMLButtonElement | null;
  /** 读取当前文档名；缺省显示兜底文案 */
  getDocumentName?: () => string;
  /** 清空前的确认；缺省直接清空 */
  confirmClear?: () => Promise<boolean>;
  /** 关闭面板后把焦点还给编辑器 */
  returnFocus?: () => void;
  /** 面板打开或关闭后同步外部入口状态 */
  onOpenChange?: (open: boolean) => void;
  /** returnFocus 的别名 */
  focusEditor?: () => void;
}

export interface AiChatController {
  open(): void;
  close(): void;
  isOpen(): boolean;
  clear(): void;
  /** 切换文档时调用：中止当前请求并清空历史，避免上一份文档的内容被带入新文档的提问 */
  resetForDocumentSwitch(): void;
  send(): Promise<void>;
}

interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

const AI_CHAT_TEMPERATURE = 0.3;
const AI_CHAT_CONTEXT_LIMIT = 16_000;
const STREAM_RENDER_INTERVAL_MS = 80;
const DEFAULT_PANEL_WIDTH = 400;
const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 720;
const MAX_PANEL_WIDTH_RATIO = 0.5;
const WIDTH_STORAGE_KEY = 'mdleaf.aiChatWidth';
const SCROLL_STICK_THRESHOLD = 40;
const INPUT_MIN_HEIGHT = 72;
const INPUT_MAX_HEIGHT = 160;
const COPY_FEEDBACK_MS = 1500;
const SMOOTH_SCROLL_MS = 340;
const SELECTION_PREVIEW_LENGTH = 96;

function buildDocumentContext(markdown: string, emptyText: string): string {
  const trimmed = markdown.trim();
  if (trimmed === '') return emptyText;
  const chars = Array.from(trimmed);
  if (chars.length > AI_CHAT_CONTEXT_LIMIT) {
    return `${chars.slice(0, AI_CHAT_CONTEXT_LIMIT).join('')}\n（文档过长，仅提供前 ${AI_CHAT_CONTEXT_LIMIT} 字符）`;
  }
  return trimmed;
}

function buildSystemPrompt(markdown: string, selection = ''): string {
  const selected = selection.trim();
  if (selected !== '') {
    return `你是文档问答助手，请只根据下面提供的当前文档选区回答问题；选区中没有的信息请明确说明。\n\n当前选区：\n${buildDocumentContext(selected, '当前选区为空。')}`;
  }
  return `你是文档问答助手，请只根据下面提供的当前文档回答问题；文档中没有的信息请明确说明。\n\n当前文档：\n${buildDocumentContext(markdown, '当前文档为空。')}`;
}

export function createAiChat(options: AiChatOptions): AiChatController {
  const { panel, messagesEl, inputEl, sendButton, stopButton, statusEl, clearButton } = options;

  function resolveElement<T extends HTMLElement>(
    provided: T | null | undefined,
    selector: string,
    id: string,
  ): T | null {
    if (provided !== undefined && provided !== null) return provided;
    const inPanel = panel.querySelector<T>(selector);
    if (inPanel !== null) return inPanel;
    return document.getElementById(id) as T | null;
  }

  const emptyEl = resolveElement(options.emptyEl, '#ai-chat-empty', 'ai-chat-empty');
  const suggestionsEl = resolveElement(
    options.suggestionsEl,
    '#ai-chat-suggestions',
    'ai-chat-suggestions',
  );
  const jumpButton = resolveElement(options.jumpButton, '#ai-chat-jump', 'ai-chat-jump');
  const resizerEl = resolveElement(options.resizerEl, '#ai-chat-resizer', 'ai-chat-resizer');
  const docNameEl = resolveElement(options.docNameEl, '#ai-chat-doc-name', 'ai-chat-doc-name');
  const selectionButton = resolveElement(
    options.selectionButton,
    '#ai-chat-selection-button',
    'ai-chat-selection-button',
  );
  const selectionEl = resolveElement(
    options.selectionEl,
    '#ai-chat-selection',
    'ai-chat-selection',
  );
  const scopeEl = resolveElement(options.scopeEl, '#ai-chat-scope', 'ai-chat-scope');
  const selectionLabel = resolveElement(
    options.selectionLabel,
    '#ai-chat-selection-label',
    'ai-chat-selection-label',
  );
  const selectionPreview = resolveElement(
    options.selectionPreview,
    '#ai-chat-selection-preview',
    'ai-chat-selection-preview',
  );
  const selectionClear = resolveElement(
    options.selectionClear,
    '#ai-chat-selection-clear',
    'ai-chat-selection-clear',
  );

  const messages: ChatHistoryMessage[] = [];
  let busy = false;
  let aborter: AbortController | null = null;
  let requestSeq = 0;
  let streamTimer = 0;
  let activeThinking: HTMLElement | null = null;
  let stickToBottom = true;
  let jumping = false;
  let jumpTimer = 0;
  let confirmingClear = false;
  let selectedContext = '';

  /* ---------------- 面板宽度调整 ---------------- */

  function maxPanelWidth(): number {
    const viewport = window.innerWidth;
    if (!Number.isFinite(viewport) || viewport <= 0) return MAX_PANEL_WIDTH;
    const ratioMax = viewport * MAX_PANEL_WIDTH_RATIO;
    return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, ratioMax));
  }

  function clampWidth(width: number): number {
    const max = maxPanelWidth();
    const min = Math.min(MIN_PANEL_WIDTH, max);
    return Math.round(Math.min(Math.max(width, min), max));
  }

  function panelWidth(): number {
    const rectWidth = panel.getBoundingClientRect().width;
    if (Number.isFinite(rectWidth) && rectWidth > 0) return rectWidth;
    const styled = Number.parseFloat(panel.style.width);
    if (Number.isFinite(styled) && styled > 0) return styled;
    return DEFAULT_PANEL_WIDTH;
  }

  function updateResizerAria(): void {
    if (resizerEl === null) return;
    const width = Math.round(panelWidth());
    resizerEl.setAttribute('aria-valuenow', String(width));
    resizerEl.setAttribute('aria-valuemin', String(Math.min(MIN_PANEL_WIDTH, maxPanelWidth())));
    resizerEl.setAttribute('aria-valuemax', String(Math.round(maxPanelWidth())));
  }

  function applyPanelWidth(width: number): number {
    const next = clampWidth(width);
    panel.style.width = `${next}px`;
    updateResizerAria();
    return next;
  }

  function persistPanelWidth(): void {
    const width = Math.round(panelWidth());
    if (width > 0) writeLocal(WIDTH_STORAGE_KEY, String(width));
  }

  function restorePanelWidth(): void {
    const raw = readLocal(WIDTH_STORAGE_KEY);
    if (raw === null) return;
    const stored = Number.parseFloat(raw);
    if (Number.isFinite(stored) && stored > 0) applyPanelWidth(stored);
  }

  let dragState: { startX: number; startWidth: number; pointerId: number } | null = null;

  function onResizerPointerMove(event: PointerEvent): void {
    if (dragState === null) return;
    event.preventDefault();
    applyPanelWidth(dragState.startWidth + (dragState.startX - event.clientX));
  }

  function onResizerPointerUp(_event: PointerEvent): void {
    if (dragState === null) return;
    const { pointerId } = dragState;
    dragState = null;
    panel.classList.remove('resizing');
    document.body.classList.remove('ai-chat-resizing');
    if (resizerEl !== null) {
      try {
        resizerEl.releasePointerCapture(pointerId);
      } catch {
        /* 忽略未捕获指针的实现 */
      }
    }
    window.removeEventListener('pointermove', onResizerPointerMove);
    window.removeEventListener('pointerup', onResizerPointerUp);
    window.removeEventListener('pointercancel', onResizerPointerUp);
    persistPanelWidth();
  }

  function onResizerPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    dragState = { startX: event.clientX, startWidth: panelWidth(), pointerId: event.pointerId };
    panel.classList.add('resizing');
    document.body.classList.add('ai-chat-resizing');
    if (resizerEl !== null) {
      try {
        resizerEl.setPointerCapture(event.pointerId);
      } catch {
        /* 忽略未支持指针捕获的实现 */
      }
    }
    window.addEventListener('pointermove', onResizerPointerMove);
    window.addEventListener('pointerup', onResizerPointerUp);
    window.addEventListener('pointercancel', onResizerPointerUp);
  }

  function resetPanelWidth(): void {
    panel.style.width = `${DEFAULT_PANEL_WIDTH}px`;
    removeLocal(WIDTH_STORAGE_KEY);
    updateResizerAria();
  }

  if (resizerEl !== null) {
    resizerEl.addEventListener('pointerdown', onResizerPointerDown);
    resizerEl.addEventListener('dblclick', resetPanelWidth);
    resizerEl.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const step = event.shiftKey ? 48 : 16;
      const delta = event.key === 'ArrowLeft' ? step : -step;
      const next = applyPanelWidth(panelWidth() + delta);
      writeLocal(WIDTH_STORAGE_KEY, String(next));
    });
  }
  restorePanelWidth();
  updateResizerAria();
  window.addEventListener('resize', () => {
    if (panel.style.width !== '') applyPanelWidth(panelWidth());
    else updateResizerAria();
  });

  /* ---------------- 输入框与按钮状态 ---------------- */

  function resizeInput(): void {
    inputEl.style.height = 'auto';
    const scrollHeight = inputEl.scrollHeight;
    if (!Number.isFinite(scrollHeight) || scrollHeight <= 0) {
      inputEl.style.height = '';
      inputEl.style.overflowY = '';
      return;
    }
    const next = Math.min(Math.max(scrollHeight, INPUT_MIN_HEIGHT), INPUT_MAX_HEIGHT);
    inputEl.style.height = `${next}px`;
    inputEl.style.overflowY = scrollHeight > INPUT_MAX_HEIGHT ? 'auto' : 'hidden';
  }

  function resetInputHeight(): void {
    inputEl.style.height = '';
    inputEl.style.overflowY = '';
  }

  function updateSendButton(): void {
    sendButton.disabled = busy || inputEl.value.trim() === '';
  }

  function updateClearButton(): void {
    const hasMessages = messages.length > 0 || messagesEl.childElementCount > 0;
    clearButton.disabled = !busy && !hasMessages;
  }

  function updateDocumentName(): void {
    if (docNameEl === null) return;
    const raw = (options.getDocumentName?.() ?? '').trim();
    const fallback = t('未命名.md');
    docNameEl.textContent = raw === '' || raw === '未命名.md' ? fallback : raw;
  }

  function updateSelectionUi(): void {
    const active = selectedContext !== '';
    if (selectionEl !== null) selectionEl.hidden = !active;
    if (selectionButton !== null) {
      selectionButton.textContent = t(active ? '更换选区' : '引用选区');
    }
    if (scopeEl !== null) {
      scopeEl.textContent = t(active ? '仅根据选区回答' : '基于全文回答');
      scopeEl.dataset.active = String(active);
    }
    if (selectionLabel !== null) selectionLabel.textContent = t('已引用选区');
    if (selectionPreview !== null) {
      const compact = selectedContext.replace(/\s+/gu, ' ').trim();
      const chars = Array.from(compact);
      selectionPreview.textContent =
        chars.length > SELECTION_PREVIEW_LENGTH
          ? `${chars.slice(0, SELECTION_PREVIEW_LENGTH).join('')}…`
          : compact;
      selectionPreview.title = compact;
    }
    inputEl.placeholder = t(active ? '针对选中的内容提问…' : '针对当前文档提问…');
  }

  function useCurrentSelection(): void {
    const selection = (options.getSelectionText?.() ?? '').trim();
    if (selection === '') {
      options.notify?.(t('请先在编辑器中选中要提问的文本'), 'warning');
      options.focusEditor?.();
      return;
    }
    selectedContext = selection;
    updateSelectionUi();
    inputEl.focus();
  }

  function clearSelectedContext(): void {
    selectedContext = '';
    updateSelectionUi();
    inputEl.focus();
  }

  /* ---------------- 空状态与滚动 ---------------- */

  function bottomDistance(): number {
    return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
  }

  function isNearBottom(): boolean {
    return bottomDistance() <= SCROLL_STICK_THRESHOLD;
  }

  function updateJumpButton(): void {
    if (jumpButton === null) return;
    const show =
      !jumping &&
      !messagesEl.hidden &&
      messagesEl.childElementCount > 0 &&
      bottomDistance() > SCROLL_STICK_THRESHOLD;
    jumpButton.hidden = !show;
  }

  function syncEmptyState(): void {
    const empty = !busy && messages.length === 0 && messagesEl.childElementCount === 0;
    if (emptyEl !== null) {
      emptyEl.hidden = !empty;
      messagesEl.hidden = empty;
    }
    updateClearButton();
    updateJumpButton();
  }

  function scrollToBottom(force = false): void {
    if (!force && !stickToBottom) {
      updateJumpButton();
      return;
    }
    stickToBottom = true;
    messagesEl.scrollTop = messagesEl.scrollHeight;
    updateJumpButton();
  }

  function jumpToBottom(): void {
    stickToBottom = true;
    jumping = true;
    if (jumpButton !== null) jumpButton.hidden = true;
    messagesEl.classList.add('ai-chat-smooth');
    messagesEl.scrollTop = messagesEl.scrollHeight;
    if (jumpTimer !== 0) window.clearTimeout(jumpTimer);
    jumpTimer = window.setTimeout(() => {
      jumpTimer = 0;
      jumping = false;
      messagesEl.classList.remove('ai-chat-smooth');
      stickToBottom = isNearBottom();
      updateJumpButton();
    }, SMOOTH_SCROLL_MS);
  }

  messagesEl.addEventListener('scroll', () => {
    if (!jumping) stickToBottom = isNearBottom();
    updateJumpButton();
  });

  if (jumpButton !== null) {
    jumpButton.addEventListener('click', jumpToBottom);
  }

  if (suggestionsEl !== null) {
    suggestionsEl.addEventListener('click', (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const chip = target.closest<HTMLElement>('.ai-chat-suggestion');
      if (chip === null) return;
      const question = (chip.textContent ?? chip.dataset.question ?? '').trim();
      if (question === '') return;
      inputEl.value = question;
      resizeInput();
      updateSendButton();
      inputEl.focus();
    });
  }

  /* ---------------- 消息渲染 ---------------- */

  function clearStreamTimer(): void {
    if (streamTimer !== 0) {
      clearTimeout(streamTimer);
      streamTimer = 0;
    }
  }

  function removeThinking(element: HTMLElement | null = activeThinking): void {
    if (element === null) return;
    element.remove();
    if (activeThinking === element) activeThinking = null;
  }

  function setBusy(next: boolean): void {
    busy = next;
    updateSendButton();
    stopButton.hidden = !next;
    updateClearButton();
    if (next) {
      statusEl.textContent = '';
      statusEl.hidden = true;
    }
  }

  function abortActive(): void {
    requestSeq += 1;
    clearStreamTimer();
    if (aborter !== null) {
      aborter.abort();
      aborter = null;
    }
    removeThinking();
    setBusy(false);
  }

  function renderAssistant(markdown: string, container: HTMLElement): void {
    try {
      options.renderAssistant(markdown, container);
    } catch {
      container.textContent = markdown;
    }
  }

  function appendUserBubble(text: string): void {
    const bubble = document.createElement('div');
    bubble.className = 'ai-chat-msg user';
    bubble.textContent = text;
    messagesEl.append(bubble);
  }

  function appendAssistantBubble(): {
    root: HTMLElement;
    bubble: HTMLElement;
    markdownEl: HTMLElement;
  } {
    const root = document.createElement('div');
    root.className = 'ai-chat-msg assistant';
    const bubble = document.createElement('div');
    bubble.className = 'ai-chat-bubble';
    const markdownEl = document.createElement('div');
    markdownEl.className = 'ai-chat-markdown';
    markdownEl.hidden = true;
    bubble.append(markdownEl);
    root.append(bubble);
    messagesEl.append(root);
    return { root, bubble, markdownEl };
  }

  function createThinkingIndicator(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'ai-chat-thinking';
    wrap.setAttribute('role', 'status');
    const dots = document.createElement('span');
    dots.className = 'ai-chat-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 3; index += 1) dots.append(document.createElement('span'));
    const label = document.createElement('span');
    label.className = 'ai-chat-thinking-text';
    label.textContent = t('正在思考…');
    wrap.append(dots, label);
    return wrap;
  }

  function writeClipboard(text: string): void {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard === undefined || typeof clipboard.writeText !== 'function') return;
    try {
      void Promise.resolve(clipboard.writeText(text)).catch(() => {
        /* 剪贴板失败时静默 */
      });
    } catch {
      /* 剪贴板不可用时静默 */
    }
  }

  function createCopyTools(content: string): HTMLElement {
    const tools = document.createElement('div');
    tools.className = 'ai-chat-tools';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-chat-copy';
    button.title = t('复制');
    button.setAttribute('aria-label', t('复制'));
    button.innerHTML = icon('copy', 13);
    const label = document.createElement('span');
    label.className = 'ai-chat-copy-label';
    label.textContent = t('复制');
    button.append(label);
    let timer = 0;
    button.addEventListener('click', () => {
      writeClipboard(content);
      button.classList.add('copied');
      label.textContent = t('已复制');
      button.setAttribute('aria-label', t('已复制'));
      if (timer !== 0) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        button.classList.remove('copied');
        label.textContent = t('复制');
        button.setAttribute('aria-label', t('复制'));
      }, COPY_FEEDBACK_MS);
    });
    tools.append(button);
    return tools;
  }

  function disableRetryButtons(): void {
    for (const button of messagesEl.querySelectorAll<HTMLButtonElement>('.ai-chat-retry')) {
      button.disabled = true;
    }
  }

  function createRetryTools(
    question: string,
    selection: string,
    failedRoot: HTMLElement,
  ): HTMLElement {
    const tools = document.createElement('div');
    tools.className = 'ai-chat-tools';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-chat-copy ai-chat-retry';
    button.title = t('重试');
    button.setAttribute('aria-label', t('重试'));
    button.innerHTML = icon('refresh', 13);
    const label = document.createElement('span');
    label.className = 'ai-chat-copy-label';
    label.textContent = t('重试');
    button.append(label);
    button.addEventListener('click', () => {
      if (button.disabled || busy) return;
      if (!options.ensureReady()) return;
      disableRetryButtons();
      failedRoot.remove();
      void sendQuestion(question, selection, false);
    });
    tools.append(button);
    return tools;
  }

  const defaultStream: NonNullable<AiChatOptions['stream']> = (chatMessages, signal, onDelta) =>
    streamChatCompletion({
      config: options.getConfig(),
      messages: chatMessages,
      temperature: AI_CHAT_TEMPERATURE,
      signal,
      onDelta,
    });

  function sendQuestion(question: string, selection: string, appendUser: boolean): Promise<void> {
    const requestId = ++requestSeq;
    const controller = new AbortController();
    aborter = controller;

    if (appendUser) appendUserBubble(question);
    disableRetryButtons();
    const assistant = appendAssistantBubble();
    const { root: assistantRoot, bubble: assistantBubble, markdownEl } = assistant;
    const thinkingEl = createThinkingIndicator();
    activeThinking = thinkingEl;
    assistantBubble.prepend(thinkingEl);
    setBusy(true);
    syncEmptyState();
    scrollToBottom(true);

    const requestMessages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt(options.getDocumentText(), selection) },
      ...messages.map((message): ChatMessage => ({ role: message.role, content: message.content })),
      { role: 'user', content: question },
    ];

    const stream = options.stream ?? defaultStream;
    let streamed = '';
    let streamStarted = false;

    const renderStream = (): void => {
      renderAssistant(streamed, markdownEl);
    };

    const onDelta = (delta: string): void => {
      if (requestId !== requestSeq || controller.signal.aborted) return;
      if (!streamStarted) {
        streamStarted = true;
        markdownEl.hidden = false;
        removeThinking(thinkingEl);
        scrollToBottom();
      }
      streamed += delta;
      if (streamTimer !== 0) return;
      renderStream();
      scrollToBottom();
      streamTimer = window.setTimeout(() => {
        streamTimer = 0;
        if (requestId !== requestSeq) return;
        renderStream();
        scrollToBottom();
      }, STREAM_RENDER_INTERVAL_MS);
    };

    return new Promise<void>((resolve) => {
      void stream(requestMessages, controller.signal, onDelta)
        .then(
          (finalText) => {
            clearStreamTimer();
            if (requestId !== requestSeq) return;
            if (controller.signal.aborted) return;
            removeThinking(thinkingEl);
            markdownEl.hidden = false;
            const content = finalText !== '' ? finalText : streamed;
            renderAssistant(content, markdownEl);
            assistantRoot.append(createCopyTools(content));
            messages.push({ role: 'user', content: question });
            messages.push({ role: 'assistant', content });
            scrollToBottom();
            updateClearButton();
          },
          (error: unknown) => {
            clearStreamTimer();
            if (requestId !== requestSeq) return;
            if (controller.signal.aborted) return;
            removeThinking(thinkingEl);
            markdownEl.hidden = false;
            const message = describeTranslationError(error);
            markdownEl.classList.add('ai-chat-error');
            markdownEl.textContent = message;
            assistantRoot.append(createRetryTools(question, selection, assistantRoot));
            options.notify?.(message, 'error');
            scrollToBottom();
          },
        )
        .finally(() => {
          removeThinking(thinkingEl);
          if (controller.signal.aborted && !streamStarted) assistantRoot.remove();
          if (requestId === requestSeq) {
            aborter = null;
            clearStreamTimer();
            setBusy(false);
          }
          resolve();
        });
    });
  }

  function send(): Promise<void> {
    updateDocumentName();
    if (busy) return Promise.resolve();
    const question = inputEl.value.trim();
    if (question === '') return Promise.resolve();
    if (!options.ensureReady()) return Promise.resolve();

    inputEl.value = '';
    resetInputHeight();
    return sendQuestion(question, selectedContext, true);
  }

  function open(): void {
    updateDocumentName();
    panel.hidden = false;
    document.documentElement.dataset.aiChat = 'on';
    syncEmptyState();
    updateSendButton();
    options.onOpenChange?.(true);
    inputEl.focus();
  }

  function close(): void {
    abortActive();
    panel.hidden = true;
    document.documentElement.dataset.aiChat = 'off';
    options.onOpenChange?.(false);
    if (options.returnFocus !== undefined) options.returnFocus();
    else options.focusEditor?.();
  }

  function clear(): void {
    abortActive();
    messages.length = 0;
    messagesEl.replaceChildren();
    statusEl.textContent = '';
    statusEl.hidden = true;
    stickToBottom = true;
    jumping = false;
    if (jumpTimer !== 0) {
      window.clearTimeout(jumpTimer);
      jumpTimer = 0;
    }
    messagesEl.classList.remove('ai-chat-smooth');
    resetInputHeight();
    updateSendButton();
    updateClearButton();
    syncEmptyState();
  }

  function resetForDocumentSwitch(): void {
    confirmingClear = false;
    selectedContext = '';
    clear();
    updateSelectionUi();
    updateDocumentName();
  }

  function isOpen(): boolean {
    return !panel.hidden;
  }

  sendButton.addEventListener('click', () => {
    void send();
  });

  stopButton.addEventListener('click', () => {
    abortActive();
  });

  clearButton.addEventListener('click', () => {
    if (clearButton.disabled) return;
    if (options.confirmClear === undefined) {
      clear();
      return;
    }
    if (confirmingClear) return;
    confirmingClear = true;
    void options.confirmClear().then(
      (ok) => {
        confirmingClear = false;
        if (ok) clear();
      },
      () => {
        confirmingClear = false;
      },
    );
  });

  options.closeButton.addEventListener('click', () => {
    close();
  });

  selectionButton?.addEventListener('click', useCurrentSelection);

  selectionClear?.addEventListener('click', clearSelectedContext);

  inputEl.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    }
  });

  inputEl.addEventListener('input', () => {
    resizeInput();
    updateSendButton();
  });

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    if (event.defaultPrevented || event.isComposing) return;
    if (!isOpen() || !panel.isConnected) return;
    if (document.querySelector('dialog[open]') !== null) return;
    event.preventDefault();
    close();
  });

  updateDocumentName();
  updateSelectionUi();
  updateSendButton();
  updateClearButton();
  syncEmptyState();

  return { open, close, isOpen, clear, resetForDocumentSwitch, send };
}
