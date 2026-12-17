import {
  type ChatMessage,
  describeTranslationError,
  streamChatCompletion,
  type TranslationConfig,
} from './translation.js';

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
}

export interface AiChatController {
  open(): void;
  close(): void;
  isOpen(): boolean;
  clear(): void;
  send(): Promise<void>;
}

interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

const AI_CHAT_TEMPERATURE = 0.3;
const AI_CHAT_CONTEXT_LIMIT = 16_000;
const STREAM_RENDER_INTERVAL_MS = 80;

function buildDocumentContext(markdown: string): string {
  const trimmed = markdown.trim();
  if (trimmed === '') return '当前文档为空。';
  const chars = Array.from(trimmed);
  if (chars.length > AI_CHAT_CONTEXT_LIMIT) {
    return `${chars.slice(0, AI_CHAT_CONTEXT_LIMIT).join('')}\n（文档过长，仅提供前 ${AI_CHAT_CONTEXT_LIMIT} 字符）`;
  }
  return trimmed;
}

function buildSystemPrompt(markdown: string): string {
  return `你是文档问答助手，请只根据下面提供的当前文档回答问题；文档中没有的信息请明确说明。\n\n当前文档：\n${buildDocumentContext(markdown)}`;
}

export function createAiChat(options: AiChatOptions): AiChatController {
  const { panel, messagesEl, inputEl, sendButton, stopButton, statusEl } = options;
  const messages: ChatHistoryMessage[] = [];
  let busy = false;
  let aborter: AbortController | null = null;
  let requestSeq = 0;
  let streamTimer = 0;

  function scrollToBottom(): void {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function clearStreamTimer(): void {
    if (streamTimer !== 0) {
      clearTimeout(streamTimer);
      streamTimer = 0;
    }
  }

  function setBusy(next: boolean): void {
    busy = next;
    sendButton.disabled = next;
    stopButton.hidden = !next;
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
    setBusy(false);
  }

  function renderAssistant(markdown: string, container: HTMLElement): void {
    try {
      options.renderAssistant(markdown, container);
    } catch {
      container.textContent = markdown;
    }
  }

  function appendBubble(role: 'user' | 'assistant', text: string): HTMLElement {
    const bubble = document.createElement('div');
    bubble.className = `ai-chat-msg ${role}`;
    if (role === 'user') {
      bubble.textContent = text;
    } else {
      const markdownEl = document.createElement('div');
      markdownEl.className = 'ai-chat-markdown';
      bubble.append(markdownEl);
    }
    messagesEl.append(bubble);
    return role === 'user' ? bubble : (bubble.firstElementChild as HTMLElement);
  }

  const defaultStream: NonNullable<AiChatOptions['stream']> = (chatMessages, signal, onDelta) =>
    streamChatCompletion({
      config: options.getConfig(),
      messages: chatMessages,
      temperature: AI_CHAT_TEMPERATURE,
      signal,
      onDelta,
    });

  function send(): Promise<void> {
    if (busy) return Promise.resolve();
    const question = inputEl.value.trim();
    if (question === '') return Promise.resolve();
    if (!options.ensureReady()) return Promise.resolve();

    inputEl.value = '';
    const requestId = ++requestSeq;
    const controller = new AbortController();
    aborter = controller;

    appendBubble('user', question);
    const markdownEl = appendBubble('assistant', '');
    setBusy(true);
    scrollToBottom();

    const requestMessages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt(options.getDocumentText()) },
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
      streamed += delta;
      if (!streamStarted) {
        streamStarted = true;
        scrollToBottom();
      }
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
            const content = finalText !== '' ? finalText : streamed;
            renderAssistant(content, markdownEl);
            messages.push({ role: 'user', content: question });
            messages.push({ role: 'assistant', content });
            scrollToBottom();
          },
          (error: unknown) => {
            clearStreamTimer();
            if (requestId !== requestSeq) return;
            if (controller.signal.aborted) return;
            const message = describeTranslationError(error);
            markdownEl.classList.add('ai-chat-error');
            markdownEl.textContent = message;
            options.notify?.(message, 'error');
            scrollToBottom();
          },
        )
        .finally(() => {
          if (requestId === requestSeq) {
            aborter = null;
            clearStreamTimer();
            setBusy(false);
          }
          resolve();
        });
    });
  }

  function open(): void {
    panel.hidden = false;
    inputEl.focus();
  }

  function close(): void {
    abortActive();
    panel.hidden = true;
  }

  function clear(): void {
    abortActive();
    messages.length = 0;
    messagesEl.replaceChildren();
    statusEl.textContent = '';
    statusEl.hidden = true;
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

  options.clearButton.addEventListener('click', () => {
    clear();
  });

  options.closeButton.addEventListener('click', () => {
    close();
  });

  inputEl.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    }
  });

  return { open, close, isOpen, clear, send };
}
