// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAiDialog } from '../src/ai-dialog.js';
import type { AiWritingAction } from '../src/ai-writing.js';
import { TranslationError } from '../src/translation.js';
import { fakeDialog } from './helpers.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const metaEl = document.createElement('p');
  const sourceEl = document.createElement('div');
  sourceEl.hidden = true;
  const sourceLabelEl = document.createElement('span');
  const sourceTextEl = document.createElement('div');
  const loadingEl = document.createElement('div');
  loadingEl.hidden = true;
  const errorEl = document.createElement('p');
  errorEl.hidden = true;
  const resultEl = document.createElement('div');
  resultEl.hidden = true;
  const resultTitleEl = document.createElement('p');
  const resultPreviewEl = document.createElement('div');
  const runActionsEl = document.createElement('div');
  const actionsEl = document.createElement('div');
  actionsEl.hidden = true;
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  const retryButton = document.createElement('button');
  const copyButton = document.createElement('button');
  const newTabButton = document.createElement('button');
  const applyButton = document.createElement('button');
  document.body.append(
    dialog,
    closeButton,
    metaEl,
    sourceEl,
    sourceLabelEl,
    sourceTextEl,
    loadingEl,
    errorEl,
    resultEl,
    resultTitleEl,
    resultPreviewEl,
    runActionsEl,
    actionsEl,
    cancelButton,
    runButton,
    retryButton,
    copyButton,
    newTabButton,
    applyButton,
  );

  const generate = vi.fn(
    async (_action: AiWritingAction, _text: string, _signal: AbortSignal) => '# AI 结果',
  );
  const renderMarkdown = vi.fn((markdown: string) => `<p>${markdown}</p>`);
  const copyText = vi.fn(async () => undefined);
  const onApply = vi.fn();
  const onOpenInNewTab = vi.fn();
  const notify = vi.fn();

  const controller = createAiDialog({
    elements: {
      dialog,
      closeButton,
      metaEl,
      sourceEl,
      sourceLabelEl,
      sourceTextEl,
      loadingEl,
      errorEl,
      resultEl,
      resultTitleEl,
      resultPreviewEl,
      runActionsEl,
      actionsEl,
      cancelButton,
      runButton,
      retryButton,
      copyButton,
      newTabButton,
      applyButton,
    },
    getConfig: () => ({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }),
    generate,
    renderMarkdown,
    copyText,
    onApply,
    onOpenInNewTab,
    notify,
  });

  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    metaEl,
    sourceEl,
    sourceLabelEl,
    sourceTextEl,
    loadingEl,
    errorEl,
    resultEl,
    resultTitleEl,
    resultPreviewEl,
    runActionsEl,
    actionsEl,
    cancelButton,
    runButton,
    retryButton,
    copyButton,
    newTabButton,
    applyButton,
    generate,
    renderMarkdown,
    copyText,
    onApply,
    onOpenInNewTab,
    notify,
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('ai-dialog', () => {
  it('打开后立即显示元信息与原文并自动生成，成功后渲染结果', async () => {
    const ctx = setup();
    ctx.controller.open({
      action: 'polish',
      text: '选中段落',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });

    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.metaEl.textContent).toBe('润色 · 选中内容 · 4 字符');
    expect(ctx.sourceEl.hidden).toBe(false);
    expect(ctx.sourceLabelEl.textContent).toBe('原文 · 选中内容');
    expect(ctx.sourceTextEl.textContent).toBe('选中段落');
    expect(ctx.loadingEl.hidden).toBe(false);
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.runButton.disabled).toBe(true);
    expect(ctx.cancelButton.textContent).toBe('取消生成');
    expect(ctx.applyButton.textContent).toBe('替换选区');
    expect(ctx.generate).toHaveBeenCalledWith('polish', '选中段落', expect.any(AbortSignal));

    await flush();
    expect(ctx.loadingEl.hidden).toBe(true);
    expect(ctx.resultEl.hidden).toBe(false);
    expect(ctx.actionsEl.hidden).toBe(false);
    expect(ctx.runActionsEl.hidden).toBe(true);
    expect(ctx.resultTitleEl.textContent).toBe('AI 结果 · 润色');
    expect(ctx.resultPreviewEl.innerHTML).toBe('<p># AI 结果</p>');
    expect(ctx.renderMarkdown).toHaveBeenCalledWith('# AI 结果');
    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
    expect(ctx.sourceEl.hidden).toBe(false);
    expect(ctx.sourceTextEl.textContent).toBe('选中段落');
  });

  it('按 applyMode 与 scope 显示不同文案', () => {
    const documentCtx = setup();
    documentCtx.controller.open({
      action: 'rewrite',
      text: '全文内容',
      scopeLabel: 'document',
      applyMode: 'replace-document',
    });
    expect(documentCtx.metaEl.textContent).toBe('改写 · 全文 · 4 字符');
    expect(documentCtx.sourceLabelEl.textContent).toBe('原文 · 全文');
    expect(documentCtx.applyButton.textContent).toBe('替换全文');

    const summarizeCtx = setup();
    summarizeCtx.controller.open({
      action: 'summarize',
      text: '全文内容',
      scopeLabel: 'document',
      applyMode: 'insert',
    });
    expect(summarizeCtx.metaEl.textContent).toBe('摘要 · 全文 · 4 字符');
    expect(summarizeCtx.applyButton.textContent).toBe('插入到光标后');

    const continueCtx = setup();
    continueCtx.controller.open({
      action: 'continue',
      text: '前文内容',
      scopeLabel: 'cursor',
      applyMode: 'insert',
    });
    expect(continueCtx.metaEl.textContent).toBe('续写 · 上下文 · 4 字符');
    expect(continueCtx.sourceLabelEl.textContent).toBe('续写上下文');
    expect(continueCtx.applyButton.textContent).toBe('插入续写');
  });

  it('原文面板用纯文本显示 sentinel，不解析为 HTML', async () => {
    const ctx = setup();
    ctx.generate.mockResolvedValueOnce('# ok');
    ctx.controller.open({
      action: 'polish',
      text: '<img src=x onerror=alert(1)>',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });
    expect(ctx.sourceTextEl.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(ctx.sourceTextEl.querySelector('img')).toBeNull();
    await flush();
  });

  it('复制结果：按钮短暂显示已复制并 toast 提示', async () => {
    vi.useFakeTimers();
    try {
      const ctx = setup();
      ctx.controller.open({
        action: 'polish',
        text: '原文',
        scopeLabel: 'selection',
        applyMode: 'replace-selection',
      });
      await flush();

      ctx.copyButton.click();
      await flush();
      expect(ctx.copyText).toHaveBeenCalledWith('# AI 结果');
      expect(ctx.copyButton.textContent).toBe('已复制');
      expect(ctx.notify).toHaveBeenCalledWith('已复制 AI 结果', 'success');

      vi.advanceTimersByTime(1500);
      expect(ctx.copyButton.textContent).toBe('复制');

      ctx.copyButton.click();
      await flush();
      expect(ctx.copyButton.textContent).toBe('已复制');
      ctx.closeButton.click();
      expect(ctx.copyButton.textContent).toBe('复制');
    } finally {
      vi.useRealTimers();
    }
  });

  it('新标签页打开会关闭对话框并回传结果与动作', async () => {
    const ctx = setup();
    ctx.controller.open({
      action: 'continue',
      text: '前文',
      scopeLabel: 'cursor',
      applyMode: 'insert',
    });
    await flush();

    ctx.newTabButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(ctx.onOpenInNewTab).toHaveBeenCalledWith('# AI 结果', 'continue');
  });

  it('应用结果按 applyMode 回传并关闭', async () => {
    const selectionCtx = setup();
    selectionCtx.controller.open({
      action: 'polish',
      text: '原文',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });
    await flush();
    selectionCtx.applyButton.click();
    expect(selectionCtx.onApply).toHaveBeenCalledWith('# AI 结果', 'replace-selection', 'polish');
    expect(selectionCtx.close).toHaveBeenCalledTimes(1);

    const documentCtx = setup();
    documentCtx.controller.open({
      action: 'rewrite',
      text: '原文',
      scopeLabel: 'document',
      applyMode: 'replace-document',
    });
    await flush();
    documentCtx.applyButton.click();
    expect(documentCtx.onApply).toHaveBeenCalledWith('# AI 结果', 'replace-document', 'rewrite');

    const insertCtx = setup();
    insertCtx.controller.open({
      action: 'continue',
      text: '前文',
      scopeLabel: 'cursor',
      applyMode: 'insert',
    });
    await flush();
    insertCtx.applyButton.click();
    expect(insertCtx.onApply).toHaveBeenCalledWith('# AI 结果', 'insert', 'continue');
  });

  it('重新生成使用同一动作与原文，busy 时忽略', async () => {
    const ctx = setup();
    ctx.controller.open({
      action: 'polish',
      text: '原文',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });
    await flush();
    expect(ctx.generate).toHaveBeenCalledTimes(1);

    ctx.generate.mockResolvedValueOnce('# Again');
    ctx.retryButton.click();
    await flush();
    expect(ctx.generate).toHaveBeenCalledTimes(2);
    expect(ctx.generate).toHaveBeenLastCalledWith('polish', '原文', expect.any(AbortSignal));
    expect(ctx.resultPreviewEl.innerHTML).toBe('<p># Again</p>');

    const pending = deferred<string>();
    ctx.generate.mockReturnValueOnce(pending.promise);
    ctx.retryButton.click();
    expect(ctx.generate).toHaveBeenCalledTimes(3);
    ctx.retryButton.click();
    expect(ctx.generate).toHaveBeenCalledTimes(3);
    pending.resolve('# late');
    await flush();
  });

  it('Ctrl/Cmd+Enter 重新生成，无结果或 busy 时忽略', async () => {
    const pending = deferred<string>();
    const ctx = setup();
    ctx.generate.mockReturnValueOnce(pending.promise);
    ctx.controller.open({
      action: 'rewrite',
      text: '原文',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });

    ctx.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true }),
    );
    expect(ctx.generate).toHaveBeenCalledTimes(1);

    pending.resolve('# done');
    await flush();
    ctx.generate.mockResolvedValueOnce('# done again');
    ctx.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, cancelable: true }),
    );
    await flush();
    expect(ctx.generate).toHaveBeenCalledTimes(2);
    expect(ctx.generate).toHaveBeenLastCalledWith('rewrite', '原文', expect.any(AbortSignal));
  });

  it('无结果时 Ctrl+Enter 不触发请求', async () => {
    const ctx = setup();
    ctx.generate.mockRejectedValueOnce(new TranslationError('network', 'offline'));
    ctx.controller.open({
      action: 'polish',
      text: '原文',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });
    await flush();
    expect(ctx.errorEl.hidden).toBe(false);
    ctx.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true }),
    );
    expect(ctx.generate).toHaveBeenCalledTimes(1);
  });

  it('取消进行中的请求会中止并恢复界面，过期结果被忽略', async () => {
    const pending = deferred<string>();
    let signal: AbortSignal | undefined;
    const ctx = setup();
    ctx.generate.mockImplementationOnce(
      (_action: AiWritingAction, _text: string, received: AbortSignal) => {
        signal = received;
        return pending.promise;
      },
    );
    ctx.controller.open({
      action: 'proofread',
      text: '原文',
      scopeLabel: 'document',
      applyMode: 'replace-document',
    });
    expect(ctx.cancelButton.textContent).toBe('取消生成');
    ctx.cancelButton.click();

    expect(signal?.aborted).toBe(true);
    expect(ctx.loadingEl.hidden).toBe(true);
    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
    pending.resolve('# late');
    await flush();
    expect(ctx.resultEl.hidden).toBe(true);
  });

  it('关闭对话框会中止请求', () => {
    const pending = deferred<string>();
    let signal: AbortSignal | undefined;
    const ctx = setup();
    ctx.generate.mockImplementationOnce(
      (_action: AiWritingAction, _text: string, received: AbortSignal) => {
        signal = received;
        return pending.promise;
      },
    );
    ctx.controller.open({
      action: 'polish',
      text: '原文',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(signal?.aborted).toBe(true);
    expect(ctx.runButton.disabled).toBe(false);
  });

  it('失败时展示错误文案并可重试恢复', async () => {
    const ctx = setup();
    ctx.generate.mockRejectedValueOnce(new TranslationError('auth', 'bad key'));
    ctx.controller.open({
      action: 'polish',
      text: '原文',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });
    await flush();

    expect(ctx.errorEl.hidden).toBe(false);
    expect(ctx.errorEl.textContent).toContain('API Key');
    expect(ctx.resultEl.hidden).toBe(true);
    expect(ctx.actionsEl.hidden).toBe(true);
    expect(ctx.runActionsEl.hidden).toBe(false);
    expect(ctx.runButton.disabled).toBe(false);

    ctx.generate.mockResolvedValueOnce('# OK');
    ctx.runButton.click();
    await flush();
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.resultEl.hidden).toBe(false);
    expect(ctx.resultPreviewEl.innerHTML).toBe('<p># OK</p>');
  });

  it('空输入不调用请求并展示提示', () => {
    const ctx = setup();
    ctx.controller.open({
      action: 'polish',
      text: '   ',
      scopeLabel: 'document',
      applyMode: 'replace-document',
    });
    expect(ctx.generate).not.toHaveBeenCalled();
    expect(ctx.errorEl.hidden).toBe(false);
    expect(ctx.errorEl.textContent).toBe('编辑区为空，没有可写作的内容');

    const continueCtx = setup();
    continueCtx.controller.open({
      action: 'continue',
      text: '',
      scopeLabel: 'cursor',
      applyMode: 'insert',
    });
    expect(continueCtx.generate).not.toHaveBeenCalled();
    expect(continueCtx.errorEl.textContent).toBe('没有可续写的上下文');
  });
});
