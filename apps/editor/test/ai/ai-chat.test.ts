// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AiChatOptions, createAiChat } from '../../src/ai/ai-chat.js';
import { listAiChatSessions } from '../../src/ai/ai-chat-history.js';
import {
  type ChatMessage,
  type ChatReasoningOptions,
  TranslationError,
} from '../../src/translation/translation.js';

let setupSequence = 0;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mockMetrics(el: HTMLElement) {
  let scrollHeight = 0;
  let clientHeight = 0;
  let scrollTop = 0;
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeight,
  });
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
  });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  return {
    setScrollHeight(value: number) {
      scrollHeight = value;
    },
    setClientHeight(value: number) {
      clientHeight = value;
    },
    setScrollTop(value: number) {
      scrollTop = value;
    },
    scrollTop() {
      return scrollTop;
    },
  };
}

function setup(
  overrides: Partial<Omit<AiChatOptions, 'stream'>> & { useDefaultStream?: boolean } = {},
) {
  const panel = document.createElement('aside');
  panel.hidden = true;
  const messagesEl = document.createElement('div');
  const inputEl = document.createElement('textarea');
  const sendButton = document.createElement('button');
  sendButton.disabled = true;
  const stopButton = document.createElement('button');
  stopButton.hidden = true;
  const clearButton = document.createElement('button');
  const closeButton = document.createElement('button');
  const statusEl = document.createElement('p');
  statusEl.hidden = true;

  const resizerEl = document.createElement('div');
  const docNameEl = document.createElement('span');
  const emptyEl = document.createElement('div');
  const suggestionsEl = document.createElement('div');
  const jumpButton = document.createElement('button');
  jumpButton.hidden = true;
  const selectionButton = document.createElement('button');
  selectionButton.id = 'ai-chat-selection-button';
  const selectionEl = document.createElement('div');
  selectionEl.id = 'ai-chat-selection';
  selectionEl.hidden = true;
  const scopeEl = document.createElement('span');
  scopeEl.id = 'ai-chat-scope';
  const selectionLabel = document.createElement('span');
  selectionLabel.id = 'ai-chat-selection-label';
  const selectionPreview = document.createElement('span');
  selectionPreview.id = 'ai-chat-selection-preview';
  const selectionClear = document.createElement('button');
  selectionClear.id = 'ai-chat-selection-clear';
  const historyButton = document.createElement('button');
  historyButton.id = 'ai-chat-history-button';
  const historyView = document.createElement('section');
  historyView.id = 'ai-chat-history-view';
  historyView.hidden = true;
  const historyClose = document.createElement('button');
  historyClose.id = 'ai-chat-history-close';
  const historyNew = document.createElement('button');
  historyNew.id = 'ai-chat-history-new';
  const historyClear = document.createElement('button');
  historyClear.id = 'ai-chat-history-clear';
  historyClear.hidden = true;
  const historySearch = document.createElement('input');
  historySearch.id = 'ai-chat-history-search';
  const historyMeta = document.createElement('p');
  historyMeta.id = 'ai-chat-history-meta';
  const historyList = document.createElement('div');
  historyList.id = 'ai-chat-history-list';
  const historyEmpty = document.createElement('div');
  historyEmpty.id = 'ai-chat-history-empty';
  const historyEmptyTitle = document.createElement('h3');
  historyEmptyTitle.id = 'ai-chat-history-empty-title';
  const historyEmptyDesc = document.createElement('p');
  historyEmptyDesc.id = 'ai-chat-history-empty-desc';
  historyEmpty.append(historyEmptyTitle, historyEmptyDesc);
  historyView.append(
    historyClose,
    historyNew,
    historyClear,
    historySearch,
    historyMeta,
    historyList,
    historyEmpty,
  );
  const reasoningControls = document.createElement('div');
  reasoningControls.id = 'ai-chat-reasoning-controls';
  const thinkingAlways = document.createElement('span');
  thinkingAlways.id = 'ai-chat-thinking-always';
  thinkingAlways.hidden = true;
  const thinkingToggle = document.createElement('button');
  thinkingToggle.id = 'ai-chat-thinking-toggle';
  thinkingToggle.setAttribute('role', 'switch');
  thinkingToggle.setAttribute('aria-checked', 'false');
  const thinkingConfig = document.createElement('button');
  thinkingConfig.id = 'ai-chat-thinking-config';
  thinkingConfig.hidden = true;
  const thinkingEffortLabel = document.createElement('span');
  thinkingEffortLabel.id = 'ai-chat-thinking-effort-label';
  const thinkingValue = document.createElement('span');
  thinkingValue.id = 'ai-chat-thinking-value';
  thinkingConfig.append(thinkingEffortLabel, thinkingValue);
  const thinkingMenu = document.createElement('div');
  thinkingMenu.id = 'ai-chat-thinking-menu';
  thinkingMenu.hidden = true;
  const thinkingOptions = document.createElement('div');
  thinkingOptions.id = 'ai-chat-thinking-options';
  thinkingMenu.append(thinkingOptions);
  const thinkingBudgetWrap = document.createElement('label');
  thinkingBudgetWrap.id = 'ai-chat-thinking-budget-wrap';
  thinkingBudgetWrap.hidden = true;
  const thinkingBudgetLabel = document.createElement('span');
  thinkingBudgetLabel.id = 'ai-chat-thinking-budget-label';
  const thinkingBudget = document.createElement('input');
  thinkingBudget.id = 'ai-chat-thinking-budget';
  thinkingBudget.type = 'number';
  thinkingBudgetWrap.append(thinkingBudgetLabel, thinkingBudget);
  reasoningControls.append(
    thinkingAlways,
    thinkingToggle,
    thinkingConfig,
    thinkingBudgetWrap,
    thinkingMenu,
  );
  panel.append(
    resizerEl,
    docNameEl,
    emptyEl,
    suggestionsEl,
    jumpButton,
    selectionButton,
    selectionEl,
    scopeEl,
    selectionLabel,
    selectionPreview,
    selectionClear,
    historyButton,
    historyView,
    reasoningControls,
  );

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
  let docName = '';
  let selection = '';
  let ready = true;
  const docKey = `test-doc-${++setupSequence}`;
  const stream = vi.fn(
    async (
      _messages: ChatMessage[],
      _signal: AbortSignal,
      _onDelta: (delta: string) => void,
      _reasoning?: ChatReasoningOptions,
    ) => '# 回答',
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
    emptyEl,
    suggestionsEl,
    jumpButton,
    resizerEl,
    docNameEl,
    getDocumentName: () => docName,
    getDocumentKey: () => docKey,
    getSelectionText: () => selection,
    ensureReady: () => ready,
    getDocumentText: () => doc,
    getConfig: () => ({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'gpt-5.5' }),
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
    resizerEl,
    docNameEl,
    selectionButton,
    selectionEl,
    scopeEl,
    selectionLabel,
    selectionPreview,
    selectionClear,
    historyButton,
    historyView,
    historyClose,
    historyNew,
    historyClear,
    historySearch,
    historyMeta,
    historyList,
    historyEmpty,
    historyEmptyTitle,
    historyEmptyDesc,
    reasoningControls,
    thinkingAlways,
    thinkingToggle,
    thinkingConfig,
    thinkingEffortLabel,
    thinkingValue,
    thinkingMenu,
    thinkingOptions,
    thinkingBudgetWrap,
    thinkingBudgetLabel,
    thinkingBudget,
    docKey,
    emptyEl,
    suggestionsEl,
    jumpButton,
    stream,
    renderAssistant,
    notify,
    setDoc(next: string) {
      doc = next;
    },
    setDocName(next: string) {
      docName = next;
    },
    setSelection(next: string) {
      selection = next;
    },
    setReady(next: boolean) {
      ready = next;
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-ai-chat');
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'clipboard');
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
    expect(ctx.messagesEl.querySelector('.ai-chat-thinking')?.textContent).toContain(
      '正在生成回答',
    );

    emit?.('第一段');
    expect(ctx.messagesEl.querySelector('.ai-chat-thinking')).toBeNull();
    expect(ctx.renderAssistant).toHaveBeenLastCalledWith('第一段', markdownEl);
    emit?.('第二段');
    expect(ctx.renderAssistant).not.toHaveBeenLastCalledWith('第一段第二段', markdownEl);

    pending.resolve('# 最终回答');
    await sent;
    expect(ctx.renderAssistant).toHaveBeenLastCalledWith('# 最终回答', markdownEl);
    expect(markdownEl?.innerHTML).toBe('# 最终回答');
    expect(ctx.sendButton.disabled).toBe(true);
    expect(ctx.stopButton.hidden).toBe(true);

    ctx.inputEl.value = '继续追问';
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.sendButton.disabled).toBe(false);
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

  it('思考开关与强度独立持久化，并按所选强度发送请求与更新占位', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    let captured: ChatReasoningOptions | undefined;
    ctx.stream.mockImplementationOnce((_messages, _signal, _onDelta, reasoning) => {
      captured = reasoning;
      return pending.promise;
    });

    expect(ctx.thinkingToggle.getAttribute('aria-checked')).toBe('false');
    expect(ctx.thinkingConfig.hidden).toBe(true);
    ctx.thinkingToggle.click();
    expect(ctx.thinkingToggle.getAttribute('aria-checked')).toBe('true');
    expect(ctx.thinkingConfig.hidden).toBe(false);
    expect(ctx.thinkingValue.textContent).toBe('中');
    expect(localStorage.getItem('mdleaf-ai-chat-thinking-mode')).toBe('on');

    ctx.thinkingConfig.click();
    expect(ctx.thinkingMenu.hidden).toBe(false);
    ctx.thinkingOptions.querySelector<HTMLButtonElement>('[data-thinking-option="high"]')?.click();
    expect(ctx.thinkingValue.textContent).toBe('高');
    expect(ctx.thinkingMenu.hidden).toBe(true);
    expect(localStorage.getItem('mdleaf-ai-chat-thinking-effort')).toBe('high');

    ctx.inputEl.value = '深入分析';
    const sent = ctx.controller.send();
    expect(ctx.messagesEl.querySelector('.ai-chat-thinking-text')?.textContent).toBe(
      '正在深入思考…',
    );
    pending.resolve('深入回答');
    await sent;
    expect(captured?.fields.reasoning_effort).toBe('high');

    ctx.thinkingToggle.click();
    expect(ctx.thinkingToggle.getAttribute('aria-checked')).toBe('false');
    expect(ctx.thinkingConfig.hidden).toBe(true);
    expect(localStorage.getItem('mdleaf-ai-chat-thinking-mode')).toBe('off');
    ctx.stream.mockResolvedValueOnce('普通回答');
    ctx.inputEl.value = '普通问题';
    await ctx.controller.send();
    expect(
      (ctx.stream.mock.calls[1]?.[3] as ChatReasoningOptions | undefined)?.fields.reasoning_effort,
    ).toBe('none');
  });

  it('服务端拒绝思考参数时自动关闭思考并回退普通回答', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'reasoning_effort is unsupported' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: '标准模式回答' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const ctx = setup({ useDefaultStream: true });
    ctx.thinkingToggle.click();
    ctx.inputEl.value = '需要兼容的问题';
    await ctx.controller.send();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    ) as Record<string, unknown>;
    const secondBody = JSON.parse(
      String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body),
    ) as Record<string, unknown>;
    expect(firstBody.reasoning_effort).toBe('medium');
    expect('reasoning_effort' in secondBody).toBe(false);
    expect(ctx.thinkingToggle.getAttribute('aria-checked')).toBe('false');
    expect(ctx.thinkingConfig.hidden).toBe(true);
    expect(ctx.notify).toHaveBeenCalledWith(
      '当前模型不支持思考参数，已关闭思考并回退到普通回答',
      'warning',
    );
    expect(ctx.messagesEl.textContent).toContain('标准模式回答');
  });

  it('兼容旧版 deep/standard 存储并恢复已选思考强度', () => {
    localStorage.setItem('mdleaf-ai-chat-thinking-mode', 'deep');
    localStorage.setItem('mdleaf-ai-chat-thinking-effort', 'low');
    const ctx = setup();
    expect(ctx.thinkingToggle.getAttribute('aria-checked')).toBe('true');
    expect(ctx.thinkingConfig.hidden).toBe(false);
    expect(ctx.thinkingValue.textContent).toBe('低');
  });

  it('按模型能力隐藏固定思考开关，并展示 Kimi K3 官方档位', () => {
    const ctx = setup({
      getConfig: () => ({
        baseUrl: 'https://api.moonshot.cn/v1',
        apiKey: 'k',
        model: 'kimi-k3.1-pro',
      }),
    });
    expect(ctx.thinkingToggle.hidden).toBe(true);
    expect(ctx.thinkingAlways.hidden).toBe(false);
    expect(ctx.thinkingConfig.hidden).toBe(false);
    expect(ctx.thinkingValue.textContent).toBe('最大');
    ctx.thinkingConfig.click();
    expect(
      [...ctx.thinkingOptions.querySelectorAll('[data-thinking-option]')].map(
        (option) => (option as HTMLElement).dataset.thinkingOption,
      ),
    ).toEqual(['low', 'high', 'max']);
  });

  it('硅基流动模型显示官方思考预算，并发送 enable_thinking 与 thinking_budget', async () => {
    const ctx = setup({
      getConfig: () => ({
        baseUrl: 'https://api.siliconflow.cn/v1',
        apiKey: 'k',
        model: 'Pro/deepseek-ai/DeepSeek-V3.2',
      }),
    });
    expect(ctx.thinkingToggle.hidden).toBe(false);
    expect(ctx.thinkingBudgetWrap.hidden).toBe(true);
    ctx.thinkingToggle.click();
    expect(ctx.thinkingBudgetWrap.hidden).toBe(false);
    ctx.thinkingBudget.value = '4096';
    ctx.thinkingBudget.dispatchEvent(new Event('change'));
    ctx.inputEl.value = '使用思考预算';
    await ctx.controller.send();
    const reasoning = ctx.stream.mock.calls[0]?.[3] as ChatReasoningOptions | undefined;
    expect(reasoning?.fields).toEqual({
      enable_thinking: true,
      thinking_budget: 4096,
    });
  });

  it('引用选区后只把选区加入上下文，移除引用后恢复全文', async () => {
    const ctx = setup();
    ctx.selectionButton.click();
    expect(ctx.notify).toHaveBeenLastCalledWith('请先在编辑器中选中要提问的文本', 'warning');
    expect(ctx.selectionEl.hidden).toBe(true);

    ctx.setSelection('  ## 重点\n需要保留的结论  ');
    ctx.selectionButton.click();
    expect(ctx.selectionEl.hidden).toBe(false);
    expect(ctx.selectionButton.textContent).toBe('更换选区');
    expect(ctx.scopeEl.textContent).toBe('仅根据选区回答');
    expect(ctx.scopeEl.dataset.active).toBe('true');
    expect(ctx.selectionPreview.textContent).toBe('## 重点 需要保留的结论');
    expect(ctx.inputEl.placeholder).toBe('针对选中的内容提问…');

    ctx.inputEl.value = '这段说了什么？';
    await ctx.controller.send();
    const selectedRequest = ctx.stream.mock.calls[0]?.[0] as ChatMessage[];
    expect(selectedRequest[0]?.content).toContain('当前选区');
    expect(selectedRequest[0]?.content).toContain('需要保留的结论');
    expect(selectedRequest[0]?.content).not.toContain('当前文档正文');

    ctx.selectionClear.click();
    expect(ctx.selectionEl.hidden).toBe(true);
    expect(ctx.selectionButton.textContent).toBe('引用选区');
    expect(ctx.scopeEl.textContent).toBe('基于全文回答');
    expect(ctx.inputEl.placeholder).toBe('针对当前文档提问…');

    ctx.inputEl.value = '整篇文档呢？';
    await ctx.controller.send();
    const documentRequest = ctx.stream.mock.calls[1]?.[0] as ChatMessage[];
    expect(documentRequest[0]?.content).toContain('当前文档正文');
    expect(documentRequest[0]?.content).not.toContain('当前选区');
  });

  it('完整回答自动保存到本机历史，可搜索、新建并恢复原对话', async () => {
    const ctx = setup();
    ctx.inputEl.value = '请解释核心结论';
    ctx.stream.mockResolvedValueOnce('这是完整回答。');
    await ctx.controller.send();

    await vi.waitFor(async () => {
      await expect(listAiChatSessions(ctx.docKey)).resolves.toHaveLength(1);
    });
    ctx.historyButton.click();
    await vi.waitFor(() => {
      expect(ctx.historyView.hidden).toBe(false);
      expect(ctx.historyList.querySelectorAll('.ai-chat-history-item')).toHaveLength(1);
    });
    expect(ctx.historyList.textContent).toContain('请解释核心结论');
    expect(ctx.historyList.textContent).toContain('2 条消息');

    ctx.historySearch.value = '不存在的问题';
    ctx.historySearch.dispatchEvent(new Event('input'));
    expect(ctx.historyEmpty.hidden).toBe(false);
    expect(ctx.historyEmptyTitle.textContent).toBe('没有匹配的对话');
    ctx.historySearch.value = '核心结论';
    ctx.historySearch.dispatchEvent(new Event('input'));
    expect(ctx.historyEmpty.hidden).toBe(true);
    expect(ctx.historyList.querySelectorAll('.ai-chat-history-item')).toHaveLength(1);

    ctx.historyNew.click();
    expect(ctx.messagesEl.childElementCount).toBe(0);
    expect(ctx.historyView.hidden).toBe(true);

    ctx.historyButton.click();
    await vi.waitFor(() => {
      expect(ctx.historyList.querySelectorAll('.ai-chat-history-item')).toHaveLength(1);
    });
    ctx.historyList.querySelector<HTMLButtonElement>('[data-history-open]')?.click();
    await vi.waitFor(() => {
      expect(ctx.historyView.hidden).toBe(true);
      expect(ctx.messagesEl.querySelectorAll('.ai-chat-msg')).toHaveLength(2);
    });
    expect(ctx.messagesEl.textContent).toContain('请解释核心结论');
    expect(ctx.messagesEl.textContent).toContain('这是完整回答。');
  });

  it('历史记录可确认删除单条和清空当前文档全部记录', async () => {
    const confirmDeleteHistory = vi.fn().mockResolvedValue(true);
    const confirmClearHistory = vi.fn().mockResolvedValue(true);
    const ctx = setup({ confirmDeleteHistory, confirmClearHistory });
    for (const question of ['第一条问题', '第二条问题']) {
      ctx.inputEl.value = question;
      ctx.stream.mockResolvedValueOnce(`回答：${question}`);
      await ctx.controller.send();
      ctx.controller.clear();
    }
    await vi.waitFor(async () => {
      await expect(listAiChatSessions(ctx.docKey)).resolves.toHaveLength(2);
    });

    ctx.historyButton.click();
    await vi.waitFor(() => {
      expect(ctx.historyList.querySelectorAll('.ai-chat-history-item')).toHaveLength(2);
    });
    ctx.historyList.querySelector<HTMLButtonElement>('[data-history-delete]')?.click();
    await vi.waitFor(async () => {
      expect(confirmDeleteHistory).toHaveBeenCalledTimes(1);
      await expect(listAiChatSessions(ctx.docKey)).resolves.toHaveLength(1);
    });

    ctx.historyClear.click();
    await vi.waitFor(async () => {
      expect(confirmClearHistory).toHaveBeenCalledTimes(1);
      await expect(listAiChatSessions(ctx.docKey)).resolves.toHaveLength(0);
    });
    expect(ctx.historyEmpty.hidden).toBe(false);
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
    expect(ctx.sendButton.disabled).toBe(true);
    expect(ctx.notify).not.toHaveBeenCalled();
    expect(ctx.messagesEl.querySelector('.ai-chat-error')).toBeNull();
    expect(ctx.messagesEl.querySelector('.ai-chat-thinking')).toBeNull();
    expect(ctx.messagesEl.querySelector('.ai-chat-msg.assistant')).toBeNull();

    ctx.stream.mockResolvedValueOnce('ok');
    ctx.inputEl.value = '新的问题';
    await ctx.controller.send();
    const request = ctx.stream.mock.calls[1]?.[0] as ChatMessage[];
    expect(request.map((message) => message.role)).toEqual(['system', 'user']);
    expect(request[1]?.content).toBe('新的问题');
  });

  it('resetForDocumentSwitch 清空历史并刷新文档名，后续请求不携带旧对话', async () => {
    const ctx = setup();
    ctx.setDocName('A.md');
    ctx.setSelection('A 的选区');
    ctx.selectionButton.click();
    ctx.inputEl.value = 'A 的问题';
    await ctx.controller.send();
    expect(ctx.messagesEl.textContent).toContain('A 的问题');

    ctx.setDocName('B.md');
    ctx.controller.resetForDocumentSwitch();
    expect(ctx.messagesEl.childElementCount).toBe(0);
    expect(ctx.docNameEl.textContent).toBe('B.md');
    expect(ctx.clearButton.disabled).toBe(true);
    expect(ctx.selectionEl.hidden).toBe(true);
    expect(ctx.scopeEl.textContent).toBe('基于全文回答');

    ctx.inputEl.value = 'B 的问题';
    await ctx.controller.send();
    const sent = ctx.stream.mock.calls.at(-1)?.[0] ?? [];
    expect(sent.map((message) => message.role)).toEqual(['system', 'user']);
    expect(JSON.stringify(sent)).not.toContain('A 的问题');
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
    expect(ctx.sendButton.disabled).toBe(true);
    expect(ctx.stopButton.hidden).toBe(true);
    expect(ctx.messagesEl.querySelector('.ai-chat-retry')).not.toBeNull();

    ctx.stream.mockResolvedValueOnce('ok');
    ctx.inputEl.value = '重试问题';
    await ctx.controller.send();
    const request = ctx.stream.mock.calls[1]?.[0] as ChatMessage[];
    expect(request.map((message) => message.role)).toEqual(['system', 'user']);
    expect(request[1]?.content).toBe('重试问题');
  });

  it('失败回答可原地重试，不重复显示用户问题或保留旧错误气泡', async () => {
    const ctx = setup();
    ctx.stream.mockRejectedValueOnce(new TranslationError('network', 'offline'));
    ctx.stream.mockResolvedValueOnce('重试后的回答');
    ctx.inputEl.value = '需要重试的问题';
    await ctx.controller.send();

    const retry = ctx.messagesEl.querySelector<HTMLButtonElement>('.ai-chat-retry');
    expect(retry).not.toBeNull();
    expect(retry?.textContent).toContain('重试');
    expect(ctx.messagesEl.querySelectorAll('.ai-chat-msg.user')).toHaveLength(1);

    retry?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(ctx.messagesEl.querySelectorAll('.ai-chat-msg.user')).toHaveLength(1);
    expect(ctx.messagesEl.querySelector('.ai-chat-retry')).toBeNull();
    expect(ctx.messagesEl.querySelector('.ai-chat-error')).toBeNull();
    expect(ctx.messagesEl.textContent).toContain('重试后的回答');
    expect(ctx.stream).toHaveBeenCalledTimes(2);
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
    expect(document.documentElement.dataset.aiChat).toBe('on');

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
    expect(document.documentElement.dataset.aiChat).toBe('off');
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

  it('空状态显隐与建议问题填充输入并聚焦', async () => {
    const ctx = setup();
    const chip = document.createElement('button');
    chip.className = 'ai-chat-suggestion';
    chip.dataset.question = '总结这篇文档的核心内容';
    chip.textContent = '总结这篇文档的核心内容';
    ctx.suggestionsEl.append(chip);
    let inputScrollHeight = 96;
    Object.defineProperty(ctx.inputEl, 'scrollHeight', {
      configurable: true,
      get: () => inputScrollHeight,
    });

    expect(ctx.emptyEl.hidden).toBe(false);
    expect(ctx.messagesEl.hidden).toBe(true);
    expect(ctx.clearButton.disabled).toBe(true);

    chip.click();
    expect(ctx.inputEl.value).toBe('总结这篇文档的核心内容');
    expect(ctx.sendButton.disabled).toBe(false);
    expect(ctx.inputEl.style.height).toBe('96px');
    expect(document.activeElement).toBe(ctx.inputEl);
    expect(ctx.stream).not.toHaveBeenCalled();

    inputScrollHeight = 0;
    ctx.inputEl.value = '真正的问题';
    await ctx.controller.send();
    expect(ctx.emptyEl.hidden).toBe(true);
    expect(ctx.messagesEl.hidden).toBe(false);
    expect(ctx.clearButton.disabled).toBe(false);

    ctx.controller.clear();
    expect(ctx.emptyEl.hidden).toBe(false);
    expect(ctx.messagesEl.hidden).toBe(true);
    expect(ctx.clearButton.disabled).toBe(true);
  });

  it('发送按钮随输入与 busy 状态即时切换 disabled', async () => {
    const ctx = setup();
    expect(ctx.sendButton.disabled).toBe(true);

    ctx.inputEl.value = '   ';
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.sendButton.disabled).toBe(true);

    ctx.inputEl.value = '可以发送';
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.sendButton.disabled).toBe(false);

    const pending = deferred<string>();
    ctx.stream.mockReturnValueOnce(pending.promise);
    const sent = ctx.controller.send();
    expect(ctx.sendButton.disabled).toBe(true);
    expect(ctx.stopButton.hidden).toBe(false);

    pending.resolve('回答');
    await sent;
    expect(ctx.sendButton.disabled).toBe(true);

    ctx.inputEl.value = '再问一次';
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.sendButton.disabled).toBe(false);
  });

  it('等待首个 token 时显示生成占位，完成后提供复制按钮', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    let emit: ((delta: string) => void) | undefined;
    ctx.stream.mockImplementationOnce((_messages, _signal, onDelta) => {
      emit = onDelta;
      return pending.promise;
    });
    ctx.inputEl.value = '等待回答';
    const sent = ctx.controller.send();

    const thinking = ctx.messagesEl.querySelector('.ai-chat-thinking');
    expect(thinking).not.toBeNull();
    expect(thinking?.textContent).toContain('正在生成回答');
    expect(ctx.messagesEl.querySelector('.ai-chat-markdown')?.hasAttribute('hidden')).toBe(true);
    expect(ctx.messagesEl.querySelector('.ai-chat-copy')).toBeNull();

    emit?.('第一段');
    expect(ctx.messagesEl.querySelector('.ai-chat-thinking')).toBeNull();
    expect(ctx.messagesEl.querySelector('.ai-chat-markdown')?.hasAttribute('hidden')).toBe(false);

    pending.resolve('最终回答');
    await sent;
    const copy = ctx.messagesEl.querySelector<HTMLButtonElement>('.ai-chat-copy');
    expect(copy).not.toBeNull();
    expect(copy?.textContent).toContain('复制');
  });

  it('复制按钮复制助手原始 markdown 并短暂显示已复制', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const ctx = setup();
    ctx.stream.mockResolvedValueOnce('# 标题\n\n- 要点');
    ctx.inputEl.value = '总结一下';
    await ctx.controller.send();

    const copy = ctx.messagesEl.querySelector<HTMLButtonElement>('.ai-chat-copy');
    expect(copy).not.toBeNull();
    vi.useFakeTimers();
    copy?.click();
    expect(writeText).toHaveBeenCalledWith('# 标题\n\n- 要点');
    expect(copy?.textContent).toContain('已复制');
    vi.advanceTimersByTime(1600);
    expect(copy?.textContent).toContain('复制');
    expect(copy?.textContent).not.toContain('已复制');
  });

  it('清空按钮按 confirmClear 回调确认，取消时保留消息', async () => {
    const confirmClear = vi.fn().mockResolvedValue(false);
    const ctx = setup({ confirmClear });
    ctx.inputEl.value = '保留的问题';
    await ctx.controller.send();
    expect(ctx.messagesEl.children.length).toBeGreaterThan(0);

    ctx.clearButton.click();
    expect(confirmClear).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.messagesEl.children.length).toBeGreaterThan(0);
    expect(ctx.emptyEl.hidden).toBe(true);

    confirmClear.mockResolvedValueOnce(true);
    ctx.clearButton.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(confirmClear).toHaveBeenCalledTimes(2);
    expect(ctx.messagesEl.children).toHaveLength(0);
    expect(ctx.emptyEl.hidden).toBe(false);
    expect(ctx.sendButton.disabled).toBe(true);
    expect(ctx.clearButton.disabled).toBe(true);
    expect(ctx.inputEl.style.height).toBe('');
  });

  it('输入框随内容自动增高，超过上限后内部滚动，发送或清空后重置', async () => {
    const ctx = setup();
    let scrollHeight = 60;
    Object.defineProperty(ctx.inputEl, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeight,
    });

    ctx.inputEl.value = '第一行';
    scrollHeight = 60;
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.inputEl.style.height).toBe('72px');

    ctx.inputEl.value = '第一行\n第二行\n第三行';
    scrollHeight = 120;
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.inputEl.style.height).toBe('120px');
    expect(ctx.inputEl.style.overflowY).toBe('hidden');

    scrollHeight = 320;
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.inputEl.style.height).toBe('160px');
    expect(ctx.inputEl.style.overflowY).toBe('auto');

    scrollHeight = 0;
    await ctx.controller.send();
    expect(ctx.inputEl.style.height).toBe('');
    expect(ctx.inputEl.style.overflowY).toBe('');

    scrollHeight = 110;
    ctx.inputEl.value = '清理前';
    ctx.inputEl.dispatchEvent(new Event('input'));
    expect(ctx.inputEl.style.height).toBe('110px');
    ctx.controller.clear();
    expect(ctx.inputEl.style.height).toBe('');
  });

  it('流式更新仅在接近底部时跟随，上翻后显示回到底部并可点击', async () => {
    const ctx = setup();
    const metrics = mockMetrics(ctx.messagesEl);
    metrics.setScrollHeight(1000);
    metrics.setClientHeight(400);
    metrics.setScrollTop(0);
    ctx.messagesEl.dispatchEvent(new Event('scroll'));
    expect(ctx.jumpButton.hidden).toBe(true);

    const pending = deferred<string>();
    let emit: ((delta: string) => void) | undefined;
    ctx.stream.mockImplementationOnce((_messages, _signal, onDelta) => {
      emit = onDelta;
      return pending.promise;
    });
    vi.useFakeTimers();
    ctx.inputEl.value = '长回答';
    const sent = ctx.controller.send();
    expect(metrics.scrollTop()).toBe(1000);
    expect(ctx.jumpButton.hidden).toBe(true);

    // 用户上翻离开底部：不再跟随流式输出，并显示回到底部按钮
    metrics.setScrollHeight(1000);
    metrics.setScrollTop(100);
    ctx.messagesEl.dispatchEvent(new Event('scroll'));
    expect(ctx.jumpButton.hidden).toBe(false);

    metrics.setScrollHeight(1200);
    emit?.('更多内容');
    expect(metrics.scrollTop()).toBe(100);
    expect(ctx.jumpButton.hidden).toBe(false);

    // 点击回到底部：滚到最新位置并隐藏按钮
    ctx.jumpButton.click();
    expect(metrics.scrollTop()).toBe(1200);
    expect(ctx.jumpButton.hidden).toBe(true);
    vi.advanceTimersByTime(400);

    // 贴近底部（距离 20px）时继续自动跟随
    metrics.setScrollHeight(1200);
    metrics.setScrollTop(780);
    metrics.setClientHeight(400);
    ctx.messagesEl.dispatchEvent(new Event('scroll'));
    expect(ctx.jumpButton.hidden).toBe(true);
    metrics.setScrollHeight(1400);
    emit?.('继续输出');
    expect(metrics.scrollTop()).toBe(1400);

    pending.resolve('完成');
    await sent;
    vi.useRealTimers();
  });

  it('发送新问题时即使上翻过也强制滚到底部', async () => {
    const ctx = setup();
    const metrics = mockMetrics(ctx.messagesEl);
    metrics.setScrollHeight(900);
    metrics.setClientHeight(300);
    metrics.setScrollTop(900);
    ctx.inputEl.value = '第一个问题';
    ctx.stream.mockResolvedValueOnce('先前的回答');
    await ctx.controller.send();
    expect(ctx.messagesEl.hidden).toBe(false);

    metrics.setScrollTop(100);
    ctx.messagesEl.dispatchEvent(new Event('scroll'));
    expect(ctx.jumpButton.hidden).toBe(false);

    ctx.inputEl.value = '新问题';
    ctx.stream.mockResolvedValueOnce('新回答');
    await ctx.controller.send();
    expect(metrics.scrollTop()).toBe(900);
    expect(ctx.jumpButton.hidden).toBe(true);
  });

  it('拖拽调整宽度并持久化到 localStorage，双击恢复默认 400px', () => {
    const ctx = setup();
    ctx.controller.open();
    expect(ctx.panel.style.width).toBe('');

    ctx.resizerEl.dispatchEvent(
      new PointerEvent('pointerdown', {
        button: 0,
        clientX: 500,
        pointerId: 1,
        bubbles: true,
      }),
    );
    expect(document.body.classList.contains('ai-chat-resizing')).toBe(true);
    window.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 400, pointerId: 1, bubbles: true }),
    );
    expect(ctx.panel.style.width).toBe('500px');

    window.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 2000, pointerId: 1, bubbles: true }),
    );
    expect(ctx.panel.style.width).toBe('320px');

    window.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 400, pointerId: 1, bubbles: true }),
    );
    expect(ctx.panel.style.width).toBe('500px');
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 400, pointerId: 1 }));
    expect(document.body.classList.contains('ai-chat-resizing')).toBe(false);
    expect(localStorage.getItem('mdleaf.aiChatWidth')).toBe('500');

    ctx.resizerEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(ctx.panel.style.width).toBe('400px');
    expect(localStorage.getItem('mdleaf.aiChatWidth')).toBeNull();

    ctx.resizerEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
    );
    expect(ctx.panel.style.width).toBe('416px');
    expect(localStorage.getItem('mdleaf.aiChatWidth')).toBe('416');
  });

  it('Esc 关闭面板并把焦点还给编辑器，composing 或对话框打开时不关闭', () => {
    const returnFocus = vi.fn();
    const ctx = setup({ returnFocus });
    ctx.controller.open();
    expect(ctx.inputEl).toBe(document.activeElement);
    ctx.controller.close();
    expect(returnFocus).toHaveBeenCalledTimes(1);
    returnFocus.mockClear();

    ctx.controller.open();
    const composing = new KeyboardEvent('keydown', {
      key: 'Escape',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    ctx.inputEl.dispatchEvent(composing);
    expect(ctx.controller.isOpen()).toBe(true);
    expect(composing.defaultPrevented).toBe(false);

    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    const blocked = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    ctx.inputEl.dispatchEvent(blocked);
    expect(ctx.controller.isOpen()).toBe(true);
    dialog.remove();

    const escapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    ctx.inputEl.dispatchEvent(escapeEvent);
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(ctx.controller.isOpen()).toBe(false);
    expect(ctx.panel.hidden).toBe(true);
    expect(returnFocus).toHaveBeenCalledTimes(1);
  });

  it('打开与关闭面板时通知外部入口同步状态', () => {
    const onOpenChange = vi.fn();
    const ctx = setup({ onOpenChange });

    ctx.controller.open();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    ctx.closeButton.click();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    ctx.controller.open();
    ctx.inputEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(onOpenChange).toHaveBeenCalledTimes(4);
  });

  it('头部文档名在打开与发送时刷新，缺失时使用兜底文案', async () => {
    const ctx = setup();
    ctx.controller.open();
    expect(ctx.docNameEl.textContent).toBe('未命名.md');

    ctx.setDocName('论文.md');
    ctx.controller.open();
    expect(ctx.docNameEl.textContent).toBe('论文.md');

    ctx.setDocName('论文-final.md');
    ctx.inputEl.value = '问题';
    await ctx.controller.send();
    expect(ctx.docNameEl.textContent).toBe('论文-final.md');

    ctx.setDocName('   ');
    ctx.inputEl.value = '问题2';
    await ctx.controller.send();
    expect(ctx.docNameEl.textContent).toBe('未命名.md');
  });
});
