import { t } from '../shared/i18n.js';
import { icon } from '../shared/icons.js';
import { readLocal, removeLocal, writeLocal } from '../shared/storage.js';
import {
  type ChatMessage,
  type ChatReasoningOptions,
  describeTranslationError,
  streamChatCompletion,
  type TranslationConfig,
  TranslationError,
} from '../translation/translation.js';
import {
  type AiChatHistoryMessage,
  type AiChatSession,
  type AiChatSessionSummary,
  clearAiChatSessions,
  deleteAiChatSession,
  getAiChatSession,
  listAiChatSessions,
  newAiChatSessionId,
  saveAiChatSession,
} from './ai-chat-history.js';
import {
  buildReasoningRequest,
  discoverReasoningProfile,
  resolveReasoningProfile,
} from './ai-reasoning.js';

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
    reasoning?: ChatReasoningOptions,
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
  /** 历史记录使用的稳定文档标识；缺省按文档名归组 */
  getDocumentKey?: () => string;
  /** 清空前的确认；缺省直接清空 */
  confirmClear?: () => Promise<boolean>;
  /** 删除单条历史前的确认；缺省直接删除 */
  confirmDeleteHistory?: (title: string) => Promise<boolean>;
  /** 清空当前文档全部历史前的确认；缺省直接清空 */
  confirmClearHistory?: () => Promise<boolean>;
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
const THINKING_MODE_STORAGE_KEY = 'mdleaf-ai-chat-thinking-mode';
const THINKING_EFFORT_STORAGE_KEY = 'mdleaf-ai-chat-thinking-effort';
const THINKING_BUDGET_STORAGE_KEY = 'mdleaf-ai-chat-thinking-budget';

interface ChatRequestContext {
  selection: string;
  reasoning: ChatReasoningOptions | undefined;
  userCreatedAt: number;
}

function parseBudget(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : undefined;
}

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

  function findElement<T extends HTMLElement>(selector: string): T | null {
    return panel.querySelector<T>(selector) ?? document.querySelector<T>(selector);
  }

  const historyButton = findElement<HTMLButtonElement>('#ai-chat-history-button');
  const historyView = findElement<HTMLElement>('#ai-chat-history-view');
  const historyClose = findElement<HTMLButtonElement>('#ai-chat-history-close');
  const historyNew = findElement<HTMLButtonElement>('#ai-chat-history-new');
  const historyClear = findElement<HTMLButtonElement>('#ai-chat-history-clear');
  const historySearch = findElement<HTMLInputElement>('#ai-chat-history-search');
  const historyMeta = findElement<HTMLElement>('#ai-chat-history-meta');
  const historyList = findElement<HTMLElement>('#ai-chat-history-list');
  const historyEmpty = findElement<HTMLElement>('#ai-chat-history-empty');
  const historyEmptyTitle = findElement<HTMLElement>('#ai-chat-history-empty-title');
  const historyEmptyDesc = findElement<HTMLElement>('#ai-chat-history-empty-desc');
  const reasoningControls = findElement<HTMLElement>('#ai-chat-reasoning-controls');
  const thinkingAlways = findElement<HTMLElement>('#ai-chat-thinking-always');
  const thinkingToggle = findElement<HTMLButtonElement>('#ai-chat-thinking-toggle');
  const thinkingConfig = findElement<HTMLButtonElement>('#ai-chat-thinking-config');
  const thinkingEffortLabel = findElement<HTMLElement>('#ai-chat-thinking-effort-label');
  const thinkingValue = findElement<HTMLElement>('#ai-chat-thinking-value');
  const thinkingMenu = findElement<HTMLElement>('#ai-chat-thinking-menu');
  const thinkingOptions = findElement<HTMLElement>('#ai-chat-thinking-options');
  const thinkingBudgetWrap = findElement<HTMLElement>('#ai-chat-thinking-budget-wrap');
  const thinkingBudgetLabel = findElement<HTMLElement>('#ai-chat-thinking-budget-label');
  const thinkingBudget = findElement<HTMLInputElement>('#ai-chat-thinking-budget');
  let currentProfile = resolveReasoningProfile(options.getConfig());
  let currentProfileConfigKey = `${options.getConfig().baseUrl}\n${options.getConfig().model}`;
  let reasoningFallbackKey = '';
  let reasoningDiscoverySeq = 0;
  let reasoningMenuOpen = false;

  const messages: AiChatHistoryMessage[] = [];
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
  const storedThinkingMode = readLocal(THINKING_MODE_STORAGE_KEY);
  let thinkingEnabled = storedThinkingMode === 'on' || storedThinkingMode === 'deep';
  let thinkingOption = readLocal(THINKING_EFFORT_STORAGE_KEY) ?? '';
  let thinkingBudgetValue = parseBudget(readLocal(THINKING_BUDGET_STORAGE_KEY));
  let sessionId = newAiChatSessionId();
  let sessionCreatedAt = Date.now();
  let historySessions: AiChatSessionSummary[] = [];
  let historyOpen = false;
  let historyFilter = '';
  let historyRequestSeq = 0;
  let historySaveQueue: Promise<void> = Promise.resolve();
  let historyStorageWarned = false;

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

  function currentDocumentKey(): string {
    const explicit = (options.getDocumentKey?.() ?? '').trim();
    if (explicit !== '') return explicit;
    const name = (options.getDocumentName?.() ?? '').trim() || t('未命名.md');
    return `document:${name}`;
  }

  function refreshReasoningProfile(): void {
    const config = options.getConfig();
    const key = `${config.baseUrl}\n${config.model}`;
    if (key === currentProfileConfigKey) return;
    currentProfileConfigKey = key;
    currentProfile = resolveReasoningProfile(config);
    reasoningFallbackKey = '';
  }

  function effectiveThinkingEnabled(): boolean {
    return currentProfile.allowDisable ? thinkingEnabled : true;
  }

  function profileOptionValue(): string | undefined {
    if (currentProfile.options.some((option) => option.value === thinkingOption)) {
      return thinkingOption;
    }
    if (
      currentProfile.defaultOption !== undefined &&
      currentProfile.options.some((option) => option.value === currentProfile.defaultOption)
    ) {
      return currentProfile.defaultOption;
    }
    return currentProfile.options[0]?.value;
  }

  function updateThinkingUi(): void {
    refreshReasoningProfile();
    const unsupported = reasoningFallbackKey === currentProfile.key;
    const hiddenByProfile = currentProfile.control === 'none' || unsupported;
    const active = effectiveThinkingEnabled();
    const showEffort =
      active && currentProfile.control === 'effort' && currentProfile.options.length > 1;
    const showBudget = active && currentProfile.control === 'budget';
    const showToggle = currentProfile.allowDisable;
    const showAlways = !hiddenByProfile && !showToggle && (showEffort || showBudget);
    const showControls = !hiddenByProfile && (showToggle || showAlways || showEffort || showBudget);
    if (!showEffort) reasoningMenuOpen = false;
    if (reasoningControls !== null) reasoningControls.hidden = !showControls;
    if (thinkingAlways !== null) thinkingAlways.hidden = !showAlways;
    if (thinkingToggle !== null) {
      thinkingToggle.hidden = hiddenByProfile || !showToggle;
      thinkingToggle.setAttribute('aria-checked', String(active));
      thinkingToggle.classList.toggle('active', active);
    }
    const selected = profileOptionValue();
    if (thinkingConfig !== null) {
      thinkingConfig.hidden = hiddenByProfile || !showEffort;
      thinkingConfig.setAttribute('aria-expanded', String(reasoningMenuOpen && showEffort));
      thinkingConfig.classList.toggle('active', reasoningMenuOpen && showEffort);
      thinkingConfig.title = t('模型官方支持的思考强度：{values}', {
        values: currentProfile.options.map((option) => option.value).join(' / '),
      });
    }
    if (thinkingEffortLabel !== null) thinkingEffortLabel.textContent = t('强度');
    if (thinkingValue !== null) {
      const selectedOption = currentProfile.options.find((option) => option.value === selected);
      thinkingValue.textContent = selectedOption === undefined ? '' : t(selectedOption.labelKey);
    }
    if (thinkingMenu !== null) thinkingMenu.hidden = !reasoningMenuOpen || !showEffort;
    if (thinkingOptions !== null) {
      const fragment = document.createDocumentFragment();
      for (const option of currentProfile.options) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ai-chat-thinking-option';
        button.dataset.thinkingOption = option.value;
        button.setAttribute('role', 'menuitemradio');
        button.setAttribute('aria-checked', String(option.value === selected));
        if (option.value === selected) button.classList.add('selected');
        const label = document.createElement('span');
        label.className = 'ai-chat-thinking-option-label';
        label.textContent = t(option.labelKey);
        const value = document.createElement('code');
        value.className = 'ai-chat-thinking-option-value';
        value.textContent = option.value;
        const check = document.createElement('span');
        check.className = 'ai-chat-thinking-option-check';
        check.innerHTML = icon('check', 14);
        button.append(label, value, check);
        fragment.append(button);
      }
      thinkingOptions.replaceChildren(fragment);
    }
    if (thinkingBudgetWrap !== null) thinkingBudgetWrap.hidden = hiddenByProfile || !showBudget;
    if (thinkingBudgetLabel !== null) thinkingBudgetLabel.textContent = t('预算');
    if (thinkingBudget !== null) {
      thinkingBudget.disabled = !showBudget;
      thinkingBudget.min = String(currentProfile.budgetMin ?? 1);
      thinkingBudget.value = thinkingBudgetValue === undefined ? '' : String(thinkingBudgetValue);
    }
  }

  function setThinkingEnabled(enabled: boolean, persist = true): void {
    thinkingEnabled = enabled;
    if (persist) writeLocal(THINKING_MODE_STORAGE_KEY, enabled ? 'on' : 'off');
    updateThinkingUi();
  }

  function setThinkingOption(value: string, persist = true): void {
    if (!currentProfile.options.some((option) => option.value === value)) return;
    thinkingOption = value;
    if (persist) writeLocal(THINKING_EFFORT_STORAGE_KEY, thinkingOption);
    updateThinkingUi();
  }

  function setThinkingBudget(raw: string, persist = true): void {
    const minimum = currentProfile.budgetMin ?? 1;
    const parsed = parseBudget(raw);
    thinkingBudgetValue = parsed !== undefined && parsed >= minimum ? parsed : undefined;
    if (persist) {
      if (thinkingBudgetValue === undefined) removeLocal(THINKING_BUDGET_STORAGE_KEY);
      else writeLocal(THINKING_BUDGET_STORAGE_KEY, String(thinkingBudgetValue));
    }
    updateThinkingUi();
  }

  function setReasoningMenuOpen(open: boolean, focusSelection = false): void {
    reasoningMenuOpen = open;
    updateThinkingUi();
    if (open && focusSelection) {
      thinkingOptions?.querySelector<HTMLButtonElement>('.selected')?.focus();
    }
  }

  async function discoverCurrentReasoningProfile(): Promise<void> {
    const requestId = ++reasoningDiscoverySeq;
    const config = options.getConfig();
    const configKey = `${config.baseUrl}\n${config.model}`;
    const discovered = await discoverReasoningProfile(config);
    if (requestId !== reasoningDiscoverySeq) return;
    if (`${options.getConfig().baseUrl}\n${options.getConfig().model}` !== configKey) return;
    if (discovered === null) return;
    currentProfile = discovered;
    updateThinkingUi();
  }

  function reasoningRequest(): ChatReasoningOptions | undefined {
    refreshReasoningProfile();
    if (reasoningFallbackKey === currentProfile.key) return undefined;
    return buildReasoningRequest(currentProfile, {
      enabled: thinkingEnabled,
      option: profileOptionValue() ?? '',
      budget: thinkingBudgetValue,
    });
  }

  function historyDateLabel(timestamp: number): string {
    const target = new Date(timestamp);
    const today = new Date();
    const targetStart = new Date(
      target.getFullYear(),
      target.getMonth(),
      target.getDate(),
    ).getTime();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const dayDiff = Math.round((todayStart - targetStart) / 86_400_000);
    if (dayDiff === 0) return t('今天');
    if (dayDiff === 1) return t('昨天');
    return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(
      target.getDate(),
    ).padStart(2, '0')}`;
  }

  function historyTimeLabel(timestamp: number): string {
    const date = new Date(timestamp);
    return `${historyDateLabel(timestamp)} ${String(date.getHours()).padStart(2, '0')}:${String(
      date.getMinutes(),
    ).padStart(2, '0')}`;
  }

  function setHistoryEmptyState(title: string, description: string, show = true): void {
    if (historyEmpty !== null) historyEmpty.hidden = !show;
    if (historyList !== null) historyList.hidden = show;
    if (historyEmptyTitle !== null) historyEmptyTitle.textContent = title;
    if (historyEmptyDesc !== null) historyEmptyDesc.textContent = description;
  }

  function createHistoryItem(session: AiChatSessionSummary): HTMLElement {
    const item = document.createElement('article');
    item.className = 'ai-chat-history-item';
    item.dataset.sessionId = session.id;
    item.setAttribute('role', 'listitem');
    if (session.id === sessionId) item.classList.add('current');

    const openButton = document.createElement('button');
    openButton.type = 'button';
    openButton.className = 'ai-chat-history-open';
    openButton.dataset.historyOpen = session.id;
    openButton.setAttribute('aria-label', t('打开对话“{title}”', { title: session.title }));

    const titleRow = document.createElement('span');
    titleRow.className = 'ai-chat-history-item-title-row';
    const title = document.createElement('strong');
    title.className = 'ai-chat-history-item-title';
    title.textContent = session.title;
    const time = document.createElement('time');
    time.className = 'ai-chat-history-item-time';
    time.dateTime = new Date(session.updatedAt).toISOString();
    time.textContent = historyTimeLabel(session.updatedAt);
    titleRow.append(title, time);

    const preview = document.createElement('span');
    preview.className = 'ai-chat-history-item-preview';
    preview.textContent = session.preview;

    const meta = document.createElement('span');
    meta.className = 'ai-chat-history-item-meta';
    meta.textContent = t('{count} 条消息', { count: session.messageCount });
    if (session.id === sessionId) {
      const current = document.createElement('span');
      current.className = 'ai-chat-history-current-badge';
      current.textContent = t('当前对话');
      meta.append(' · ', current);
    }
    openButton.append(titleRow, preview, meta);

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'ai-chat-history-delete';
    deleteButton.dataset.historyDelete = session.id;
    deleteButton.title = t('删除对话');
    deleteButton.setAttribute('aria-label', t('删除对话'));
    deleteButton.innerHTML = icon('trash', 14);

    item.append(openButton, deleteButton);
    return item;
  }

  function renderHistoryList(): void {
    if (historyList === null) return;
    historyList.replaceChildren();
    const query = historyFilter.trim().toLocaleLowerCase();
    const filtered =
      query === ''
        ? historySessions
        : historySessions.filter(
            (session) =>
              session.title.toLocaleLowerCase().includes(query) ||
              session.preview.toLocaleLowerCase().includes(query) ||
              session.searchText.includes(query),
          );
    if (historyClear !== null) historyClear.hidden = historySessions.length === 0;
    if (historyMeta !== null) {
      historyMeta.textContent =
        historySessions.length === 0
          ? t('当前文档 · 仅保存在本机')
          : t('当前文档 · {count} 个对话 · 仅保存在本机', { count: historySessions.length });
    }
    if (filtered.length === 0) {
      const hasSessions = historySessions.length > 0;
      setHistoryEmptyState(
        t(hasSessions ? '没有匹配的对话' : '还没有对话记录'),
        t(
          hasSessions
            ? '换个关键词试试，或清空搜索框。'
            : '完成一次问答后会自动保存在本机，便于继续之前的讨论。',
        ),
      );
      return;
    }
    setHistoryEmptyState('', '', false);
    const fragment = document.createDocumentFragment();
    for (const session of filtered) fragment.append(createHistoryItem(session));
    historyList.append(fragment);
  }

  async function refreshHistoryView(): Promise<void> {
    const requestId = ++historyRequestSeq;
    if (historyMeta !== null) historyMeta.textContent = t('当前文档 · 仅保存在本机');
    if (historyClear !== null) historyClear.hidden = true;
    setHistoryEmptyState(t('正在读取历史…'), '');
    try {
      const sessions = await listAiChatSessions(currentDocumentKey());
      if (requestId !== historyRequestSeq) return;
      historySessions = sessions;
      renderHistoryList();
    } catch {
      if (requestId !== historyRequestSeq) return;
      historySessions = [];
      setHistoryEmptyState(
        t('无法读取本地对话历史'),
        t('本地存储可能不可用，当前问答仍可正常使用。'),
      );
    }
  }

  async function openHistoryView(): Promise<void> {
    if (historyView === null) return;
    setReasoningMenuOpen(false);
    historyOpen = true;
    historyFilter = '';
    if (historySearch !== null) historySearch.value = '';
    historyView.hidden = false;
    historyButton?.setAttribute('aria-expanded', 'true');
    await historySaveQueue.catch(() => undefined);
    await refreshHistoryView();
    historySearch?.focus();
  }

  function closeHistoryView(returnFocus = true): void {
    if (historyView !== null) historyView.hidden = true;
    historyOpen = false;
    historyButton?.setAttribute('aria-expanded', 'false');
    if (returnFocus) historyButton?.focus();
  }

  function queueCurrentSessionSave(): void {
    if (messages.length === 0) return;
    const snapshot = messages.map((message) => ({ ...message }));
    const id = sessionId;
    const docKey = currentDocumentKey();
    const documentName = (options.getDocumentName?.() ?? '').trim() || t('未命名.md');
    const createdAt = sessionCreatedAt;
    const updatedAt = Date.now();
    historySaveQueue = historySaveQueue
      .catch(() => undefined)
      .then(async () => {
        const saved = await saveAiChatSession({
          id,
          docKey,
          documentName,
          createdAt,
          updatedAt,
          messages: snapshot,
        });
        if (saved === null) {
          if (!historyStorageWarned) {
            historyStorageWarned = true;
            options.notify?.(t('无法保存本地对话历史'), 'warning');
          }
        } else {
          historyStorageWarned = false;
        }
        if (historyOpen) await refreshHistoryView();
      });
  }

  function renderStoredConversation(): void {
    messagesEl.replaceChildren();
    for (const message of messages) {
      if (message.role === 'user') {
        appendUserBubble(message.content);
        continue;
      }
      const assistant = appendAssistantBubble();
      assistant.markdownEl.hidden = false;
      renderAssistant(message.content, assistant.markdownEl);
      assistant.root.append(createCopyTools(message.content));
    }
    stickToBottom = true;
    syncEmptyState();
    updateClearButton();
    scrollToBottom(true);
  }

  async function restoreHistorySession(id: string): Promise<void> {
    await historySaveQueue.catch(() => undefined);
    let session: AiChatSession | null = null;
    try {
      session = await getAiChatSession(id);
    } catch {
      options.notify?.(t('无法读取本地对话历史'), 'error');
      return;
    }
    if (session === null) {
      options.notify?.(t('找不到这条对话历史'), 'warning');
      await refreshHistoryView();
      return;
    }
    abortActive();
    messages.splice(0, messages.length, ...session.messages.map((message) => ({ ...message })));
    sessionId = session.id;
    sessionCreatedAt = session.createdAt;
    selectedContext = '';
    updateSelectionUi();
    renderStoredConversation();
    closeHistoryView(false);
    inputEl.focus();
  }

  async function deleteHistorySession(id: string): Promise<void> {
    const summary = historySessions.find((session) => session.id === id);
    if (summary === undefined) return;
    if (options.confirmDeleteHistory !== undefined) {
      const confirmed = await options.confirmDeleteHistory(summary.title);
      if (!confirmed) return;
    }
    await historySaveQueue.catch(() => undefined);
    try {
      await deleteAiChatSession(id);
    } catch {
      options.notify?.(t('删除对话历史失败'), 'error');
      return;
    }
    if (id === sessionId) clear();
    await refreshHistoryView();
    historySearch?.focus();
  }

  async function clearAllHistory(): Promise<void> {
    if (historySessions.length === 0) return;
    if (options.confirmClearHistory !== undefined) {
      const confirmed = await options.confirmClearHistory();
      if (!confirmed) return;
    }
    await historySaveQueue.catch(() => undefined);
    try {
      await clearAiChatSessions(currentDocumentKey());
    } catch {
      options.notify?.(t('清空对话历史失败'), 'error');
      return;
    }
    historySessions = [];
    clear();
    renderHistoryList();
    historySearch?.focus();
  }

  function startNewConversation(): void {
    clear();
    closeHistoryView(false);
    inputEl.focus();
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

  function thinkingIsActive(reasoning: ChatReasoningOptions | undefined): boolean {
    if (reasoning === undefined) return false;
    const fields = reasoning.fields;
    const thinking =
      fields.thinking !== null && typeof fields.thinking === 'object'
        ? (fields.thinking as Record<string, unknown>)
        : null;
    if (thinking?.type === 'disabled') return false;
    if (fields.enable_thinking === false) return false;
    if (fields.reasoning_effort === 'none' || fields.reasoning_effort === 'no_think') return false;
    const nested =
      fields.reasoning !== null && typeof fields.reasoning === 'object'
        ? (fields.reasoning as Record<string, unknown>)
        : null;
    if (nested?.enabled === false) return false;
    return true;
  }

  function requestedEffort(reasoning: ChatReasoningOptions | undefined): string | undefined {
    if (reasoning === undefined) return undefined;
    if (typeof reasoning.fields.reasoning_effort === 'string') {
      return reasoning.fields.reasoning_effort;
    }
    const nested =
      reasoning.fields.reasoning !== null && typeof reasoning.fields.reasoning === 'object'
        ? (reasoning.fields.reasoning as Record<string, unknown>)
        : null;
    return typeof nested?.effort === 'string' ? nested.effort : undefined;
  }

  function createThinkingIndicator(reasoning: ChatReasoningOptions | undefined): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'ai-chat-thinking';
    wrap.setAttribute('role', 'status');
    const dots = document.createElement('span');
    dots.className = 'ai-chat-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 3; index += 1) dots.append(document.createElement('span'));
    const label = document.createElement('span');
    label.className = 'ai-chat-thinking-text';
    const effort = requestedEffort(reasoning);
    label.textContent = t(
      !thinkingIsActive(reasoning)
        ? '正在生成回答…'
        : effort === 'high' || effort === 'xhigh' || effort === 'max'
          ? '正在深入思考…'
          : effort === 'low' || effort === 'minimal'
            ? '正在快速思考…'
            : '正在思考…',
    );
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
    context: ChatRequestContext,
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
      void sendQuestion(question, context, false);
    });
    tools.append(button);
    return tools;
  }

  const defaultStream: NonNullable<AiChatOptions['stream']> = async (
    chatMessages,
    signal,
    onDelta,
    reasoning,
  ) => {
    const config = options.getConfig();
    try {
      return await streamChatCompletion({
        config,
        messages: chatMessages,
        temperature: AI_CHAT_TEMPERATURE,
        ...(reasoning !== undefined ? { reasoning } : {}),
        signal,
        onDelta,
      });
    } catch (error) {
      if (
        !thinkingIsActive(reasoning) ||
        !(error instanceof TranslationError) ||
        error.code !== 'http' ||
        (error.status !== 400 && error.status !== 422)
      ) {
        throw error;
      }
      refreshReasoningProfile();
      reasoningFallbackKey = currentProfile.key;
      setThinkingEnabled(false);
      options.notify?.(t('当前模型不支持思考参数，已关闭思考并回退到普通回答'), 'warning');
      return streamChatCompletion({
        config,
        messages: chatMessages,
        temperature: AI_CHAT_TEMPERATURE,
        signal,
        onDelta,
      });
    }
  };

  function sendQuestion(
    question: string,
    context: ChatRequestContext,
    appendUser: boolean,
  ): Promise<void> {
    const requestId = ++requestSeq;
    const controller = new AbortController();
    aborter = controller;

    if (appendUser) appendUserBubble(question);
    disableRetryButtons();
    const assistant = appendAssistantBubble();
    const { root: assistantRoot, bubble: assistantBubble, markdownEl } = assistant;
    const thinkingEl = createThinkingIndicator(context.reasoning);
    activeThinking = thinkingEl;
    assistantBubble.prepend(thinkingEl);
    setBusy(true);
    syncEmptyState();
    scrollToBottom(true);

    const requestMessages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt(options.getDocumentText(), context.selection) },
      ...messages.map((message): ChatMessage => ({ role: message.role, content: message.content })),
      { role: 'user', content: question },
    ];

    const stream = options.stream ?? defaultStream;
    const reasoning = context.reasoning;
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
      void stream(requestMessages, controller.signal, onDelta, reasoning)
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
            messages.push({
              role: 'user',
              content: question,
              createdAt: context.userCreatedAt,
            });
            messages.push({ role: 'assistant', content, createdAt: Date.now() });
            queueCurrentSessionSave();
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
            assistantRoot.append(createRetryTools(question, context, assistantRoot));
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
    return sendQuestion(
      question,
      {
        selection: selectedContext,
        reasoning: reasoningRequest(),
        userCreatedAt: Date.now(),
      },
      true,
    );
  }

  function open(): void {
    updateDocumentName();
    panel.hidden = false;
    document.documentElement.dataset.aiChat = 'on';
    syncEmptyState();
    updateSendButton();
    updateThinkingUi();
    void discoverCurrentReasoningProfile();
    options.onOpenChange?.(true);
    inputEl.focus();
  }

  function close(): void {
    abortActive();
    reasoningMenuOpen = false;
    updateThinkingUi();
    closeHistoryView(false);
    panel.hidden = true;
    document.documentElement.dataset.aiChat = 'off';
    options.onOpenChange?.(false);
    if (options.returnFocus !== undefined) options.returnFocus();
    else options.focusEditor?.();
  }

  function clear(): void {
    abortActive();
    messages.length = 0;
    sessionId = newAiChatSessionId();
    sessionCreatedAt = Date.now();
    selectedContext = '';
    updateSelectionUi();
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
    clear();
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

  thinkingToggle?.addEventListener('click', () => {
    setThinkingEnabled(!thinkingEnabled);
  });

  thinkingConfig?.addEventListener('click', () => {
    setReasoningMenuOpen(!reasoningMenuOpen, !reasoningMenuOpen);
  });

  thinkingOptions?.addEventListener('click', (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const option = target.closest<HTMLButtonElement>('[data-thinking-option]');
    if (option === null) return;
    reasoningMenuOpen = false;
    setThinkingOption(option.dataset.thinkingOption ?? '');
    thinkingConfig?.focus();
  });

  thinkingBudget?.addEventListener('change', () => {
    setThinkingBudget(thinkingBudget.value);
  });

  historyButton?.addEventListener('click', () => {
    if (historyOpen) closeHistoryView();
    else void openHistoryView();
  });

  historyClose?.addEventListener('click', () => closeHistoryView());

  historyNew?.addEventListener('click', startNewConversation);

  historyClear?.addEventListener('click', () => {
    void clearAllHistory();
  });

  historySearch?.addEventListener('input', () => {
    historyFilter = historySearch.value;
    renderHistoryList();
  });

  historyList?.addEventListener('click', (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const deleteButton = target.closest<HTMLButtonElement>('[data-history-delete]');
    if (deleteButton !== null) {
      const id = deleteButton.dataset.historyDelete;
      if (id !== undefined) void deleteHistorySession(id);
      return;
    }
    const openButton = target.closest<HTMLButtonElement>('[data-history-open]');
    if (openButton !== null) {
      const id = openButton.dataset.historyOpen;
      if (id !== undefined) void restoreHistorySession(id);
    }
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
    if (reasoningMenuOpen) {
      setReasoningMenuOpen(false);
      thinkingConfig?.focus();
      return;
    }
    if (historyOpen) {
      closeHistoryView();
      return;
    }
    close();
  });

  document.addEventListener('pointerdown', (event: PointerEvent) => {
    if (!reasoningMenuOpen) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (reasoningControls?.contains(target)) return;
    setReasoningMenuOpen(false);
  });

  updateDocumentName();
  updateSelectionUi();
  updateThinkingUi();
  historyButton?.setAttribute('aria-expanded', String(historyOpen));
  updateSendButton();
  updateClearButton();
  syncEmptyState();

  return { open, close, isOpen, clear, resetForDocumentSwitch, send };
}
