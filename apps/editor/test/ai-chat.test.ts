// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AiChatOptions, createAiChat } from '../src/ai-chat.js';
import { type ChatMessage, TranslationError } from '../src/translation.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(
  overrides: Partial<Omit<AiChatOptions, 'stream'>> & { useDefaultStream?: boolean } = {},
) {
  const panel = document.createElement('aside');
  panel.hidden = true;
  const messagesEl = document.createElement('div');
  const inputEl = document.createElement('textarea');
  const sendButton = document.createElement('button');
  const stopButton = document.createElement('button');
  stopButton.hidden = true;
  const clearButton = document.createElement('button');
  const closeButton = document.createElement('button');
  const statusEl = document.createElement('p');
  statusEl.hidden = true;
  document.body.append(
    panel,
    messagesEl,
    inputEl,
    sendButton,
    stopButton,
    clearButton,
    closeButton,
    statusEl,
  );

  let doc = '当前文档正文。';
  let ready = true;
  const stream = vi.fn(
    async (_messages: ChatMessage[], _signal: AbortSignal, _onDelta: (delta: string) => void) =>
      '# 回答',
  );
  const renderAssistant = vi.fn((markdown: string, container: HTMLElement) => {
    container.innerHTML = markdown;
  });
  const notify = vi.fn();

  const { useDefaultStream = false, ...restOverrides } = overrides;
  const baseOptions: Omit<AiChatOptions, 'stream'> = {
    panel,
    messagesEl,
    inputEl,
    sendButton,
    stopButton,
    clearButton,
    closeButton,
    statusEl,
    ensureReady: () => ready,
    getDocumentText: () => doc,
    getConfig: () => ({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }),
    renderAssistant,
    notify,
    ...restOverrides,
  };
  const controller = useDefaultStream
    ? createAiChat(baseOptions)
    : createAiChat({ ...baseOptions, stream });

  return {
    controller,
    panel,
    messagesEl,
    inputEl,
    sendButton,
    stopButton,
    clearButton,
    closeButton,
    statusEl,
    stream,
    renderAssistant,
    notify,
    setDoc(next: string) {
      doc = next;
    },
    setReady(next: boolean) {
      ready = next;
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('ai-chat', () => {
  it('发送后流式渲染并最终写入回答，请求包含文档上下文', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    let emit: ((delta: string) => void) | undefined;
    ctx.stream.mockImplementationOnce((messages, _signal, onDelta) => {
      expect(messages[0]?.role).toBe('system');
      expect(messages[0]?.content).toContain('你是文档问答助手');
      expect(messages[0]?.content).toContain('当前文档正文。');
      emit = onDelta;
      return pending.promise;
    });
    ctx.inputEl.value = '  文档讲了什么？  ';
    const sent = ctx.controller.send();

    expect(ctx.inputEl.value).toBe('');
    expect(ctx.sendButton.disabled).toBe(true);
    expect(ctx.stopButton.hidden).toBe(false);
    const userBubble = ctx.messagesEl.querySelector('.ai-chat-msg.user');
    expect(userBubble?.textContent).toBe('文档讲了什么？');
    const markdownEl = ctx.messagesEl.querySelector('.ai-chat-markdown');
    expect(markdownEl).not.toBeNull();

    emit?.('第一段');
    expect(ctx.renderAssistant).toHaveBeenLastCalledWith('第一段', markdownEl);
    emit?.('第二段');
    expect(ctx.renderAssistant).not.toHaveBeenLastCalledWith('第一段第二段', markdownEl);

    pending.resolve('# 最终回答');
    await sent;
    expect(ctx.renderAssistant).toHaveBeenLastCalledWith('# 最终回答', markdownEl);
    expect(markdownEl?.innerHTML).toBe('# 最终回答');
    expect(ctx.sendButton.disabled).toBe(false);
    expect(ctx.stopButton.hidden).toBe(true);
  });

  it('多轮问答把历史对话加入后续请求', async () => {
    const ctx = setup();
    ctx.inputEl.value = '第一个问题';
    await ctx.controller.send();
    ctx.inputEl.value = '第二个问题';
    await ctx.controller.send();

    expect(ctx.stream).toHaveBeenCalledTimes(2);
    const second = ctx.stream.mock.calls[1]?.[0] as ChatMessage[];
    expect(second.map((message) => message.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(second[1]?.content).toBe('第一个问题');
    expect(second[2]?.content).toBe('# 回答');
    expect(second[3]?.content).toBe('第二个问题');
    expect(ctx.messagesEl.querySelectorAll('.ai-chat-msg')).toHaveLength(4);
  });

  it('ensureReady 为 false 时不清空输入也不发送', async () => {
    const ctx = setup();
    ctx.setReady(false);
    ctx.inputEl.value = '问题';
    await ctx.controller.send();
    expect(ctx.inputEl.value).toBe('问题');
    expect(ctx.stream).not.toHaveBeenCalled();
    expect(ctx.messagesEl.children).toHaveLength(0);
  });

  it('空输入或 busy 时不发送', async () => {
    const ctx = setup();
    ctx.inputEl.value = '   ';
    await ctx.controller.send();
    expect(ctx.stream).not.toHaveBeenCalled();

    const pending = deferred<string>();
    ctx.stream.mockReturnValueOnce(pending.promise);
    ctx.inputEl.value = '第一次';
    const first = ctx.controller.send();
    ctx.inputEl.value = '第二次';
    await ctx.controller.send();
    expect(ctx.stream).toHaveBeenCalledTimes(1);
    pending.resolve('ok');
    await first;
  });

  it('Enter 发送，Shift+Enter 换行，输入法 composing 时不发送', async () => {
    const ctx = setup();
    ctx.inputEl.value = '回车问题';
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    ctx.inputEl.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.stream).toHaveBeenCalledTimes(1);

    ctx.inputEl.value = '换行问题';
    const shiftEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      cancelable: true,
    });
    ctx.inputEl.dispatchEvent(shiftEnter);
    expect(shiftEnter.defaultPrevented).toBe(false);
    expect(ctx.inputEl.value).toBe('换行问题');
    expect(ctx.stream).toHaveBeenCalledTimes(1);

    const composing = new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      cancelable: true,
    });
    ctx.inputEl.dispatchEvent(composing);
    expect(composing.defaultPrevented).toBe(false);
    expect(ctx.stream).toHaveBeenCalledTimes(1);
  });

  it('停止按钮中止请求，不显示错误也不写入历史', async () => {
    const ctx = setup();
    let signal: AbortSignal | undefined;
    ctx.stream.mockImplementationOnce(
      (_messages, received) =>
        new Promise<string>((_resolve, reject) => {
          signal = received;
          received.addEventListener('abort', () => {
            reject(new TranslationError('aborted', 'cancelled'));
          });
        }),
    );
    ctx.inputEl.value = '会被中止的问题';
    const sent = ctx.controller.send();
    ctx.stopButton.click();
    expect(signal?.aborted).toBe(true);
    await sent;
    expect(ctx.stopButton.hidden).toBe(true);
    expect(ctx.sendButton.disabled).toBe(false);
    expect(ctx.notify).not.toHaveBeenCalled();
    expect(ctx.messagesEl.querySelector('.ai-chat-error')).toBeNull();

    ctx.stream.mockResolvedValueOnce('ok');
    ctx.inputEl.value = '新的问题';
    await ctx.controller.send();
    const request = ctx.stream.mock.calls[1]?.[0] as ChatMessage[];
    expect(request.map((message) => message.role)).toEqual(['system', 'user']);
    expect(request[1]?.content).toBe('新的问题');
  });

  it('clear 中止请求并清空消息与历史', async () => {
    const ctx = setup();
    let signal: AbortSignal | undefined;
    ctx.stream.mockImplementationOnce(
      (_messages, received) =>
        new Promise<string>((_resolve, reject) => {
          signal = received;
          received.addEventListener('abort', () => {
            reject(new TranslationError('aborted', 'cancelled'));
          });
        }),
    );
    ctx.inputEl.value = '历史问题';
    const sent = ctx.controller.send();
    ctx.clearButton.click();
    expect(signal?.aborted).toBe(true);
    expect(ctx.messagesEl.children).toHaveLength(0);
    await sent;
    expect(ctx.statusEl.hidden).toBe(true);

    ctx.stream.mockResolvedValueOnce('ok');
    ctx.inputEl.value = '清空后的问题';
    await ctx.controller.send();
    const request = ctx.stream.mock.calls[1]?.[0] as ChatMessage[];
    expect(request.map((message) => message.role)).toEqual(['system', 'user']);
  });

  it('请求失败时在气泡内显示错误并通知，不写入历史', async () => {
    const ctx = setup();
    ctx.stream.mockRejectedValueOnce(new TranslationError('network', 'offline'));
    ctx.inputEl.value = '失败问题';
    await ctx.controller.send();
    const markdownEl = ctx.messagesEl.querySelector('.ai-chat-markdown');
    expect(markdownEl?.textContent).toContain('无法连接翻译服务');
    expect(markdownEl?.classList.contains('ai-chat-error')).toBe(true);
    expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining('无法连接翻译服务'), 'error');
    expect(ctx.sendButton.disabled).toBe(false);
    expect(ctx.stopButton.hidden).toBe(true);

    ctx.stream.mockResolvedValueOnce('ok');
    ctx.inputEl.value = '重试问题';
    await ctx.controller.send();
    const request = ctx.stream.mock.calls[1]?.[0] as ChatMessage[];
    expect(request.map((message) => message.role)).toEqual(['system', 'user']);
    expect(request[1]?.content).toBe('重试问题');
  });

  it('文档为空与超长时给出合适上下文', async () => {
    const emptyCtx = setup();
    emptyCtx.setDoc('   \n');
    emptyCtx.inputEl.value = '问题';
    await emptyCtx.controller.send();
    const emptyMessages = (emptyCtx.stream.mock.calls[0]?.[0] ?? []) as ChatMessage[];
    const emptySystem = emptyMessages[0]?.content ?? '';
    expect(emptySystem).toContain('当前文档为空。');

    const longCtx = setup();
    longCtx.setDoc('文'.repeat(20_000));
    longCtx.inputEl.value = '问题';
    await longCtx.controller.send();
    const longMessages = (longCtx.stream.mock.calls[0]?.[0] ?? []) as ChatMessage[];
    const longSystem = longMessages[0]?.content ?? '';
    expect(longSystem).toContain('文'.repeat(16_000));
    expect(longSystem).not.toContain('文'.repeat(16_001));
    expect(longSystem).toContain('（文档过长，仅提供前 16000 字符）');
  });

  it('open / close 切换面板并中止进行中的请求', async () => {
    const ctx = setup();
    expect(ctx.controller.isOpen()).toBe(false);
    ctx.controller.open();
    expect(ctx.controller.isOpen()).toBe(true);
    expect(ctx.panel.hidden).toBe(false);

    let signal: AbortSignal | undefined;
    ctx.stream.mockImplementationOnce(
      (_messages, received) =>
        new Promise<string>((_resolve, reject) => {
          signal = received;
          received.addEventListener('abort', () => {
            reject(new TranslationError('aborted', 'cancelled'));
          });
        }),
    );
    ctx.inputEl.value = '进行中';
    const sent = ctx.controller.send();
    ctx.controller.close();
    expect(ctx.controller.isOpen()).toBe(false);
    expect(ctx.panel.hidden).toBe(true);
    expect(signal?.aborted).toBe(true);
    await sent;
  });

  it('默认 stream 使用流式 Chat Completions', async () => {
    const encoder = new TextEncoder();
    const sse = 'data: {"choices":[{"delta":{"content":"流式回答"}}]}\n\n' + 'data: [DONE]\n\n';
    const fetchMock = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(sse));
              controller.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const ctx = setup({ useDefaultStream: true });
    ctx.inputEl.value = '问题';
    await ctx.controller.send();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as { stream: boolean }).stream).toBe(true);
    expect(ctx.renderAssistant).toHaveBeenLastCalledWith(
      '流式回答',
      ctx.messagesEl.querySelector('.ai-chat-markdown'),
    );
  });
});
