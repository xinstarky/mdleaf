// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTranslateDialog } from '../../src/translation/translate-dialog.js';
import { TranslationError } from '../../src/translation/translation.js';
import { fakeDialog } from '../helpers.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(selected = '') {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const form = document.createElement('form');
  const languageInput = document.createElement('input');
  const scopeSelectionInput = document.createElement('input');
  const scopeDocumentInput = document.createElement('input');
  scopeSelectionInput.type = 'radio';
  scopeDocumentInput.type = 'radio';
  const scopeMetaEl = document.createElement('p');
  const sourceEl = document.createElement('div');
  const sourceLabelEl = document.createElement('span');
  const sourceTextEl = document.createElement('div');
  sourceEl.hidden = true;
  const statusEl = document.createElement('p');
  const errorEl = document.createElement('p');
  const loadingEl = document.createElement('div');
  const resultEl = document.createElement('div');
  const resultTitleEl = document.createElement('p');
  const resultPreviewEl = document.createElement('div');
  const runActionsEl = document.createElement('div');
  const actionsEl = document.createElement('div');
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  const retryButton = document.createElement('button');
  const copyButton = document.createElement('button');
  const newTabButton = document.createElement('button');
  const applyButton = document.createElement('button');
  document.body.append(
    dialog,
    form,
    closeButton,
    languageInput,
    scopeSelectionInput,
    scopeDocumentInput,
    scopeMetaEl,
    sourceEl,
    sourceLabelEl,
    sourceTextEl,
    statusEl,
    errorEl,
    loadingEl,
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

  let selection = selected;
  let documentText = '# 原始文档';
  let defaultTarget = 'English';
  const translate = vi.fn(
    async (_text: string, _target: string, _signal: AbortSignal) => '# Translated',
  );
  const renderMarkdown = vi.fn((markdown: string) => `<p>${markdown}</p>`);
  const copyText = vi.fn(async () => undefined);
  const onApply = vi.fn();
  const onOpenInNewTab = vi.fn();
  const onTargetUsed = vi.fn();
  const notify = vi.fn();

  const translateDialog = createTranslateDialog({
    elements: {
      dialog,
      closeButton,
      form,
      languageInput,
      scopeSelectionInput,
      scopeDocumentInput,
      scopeMetaEl,
      sourceEl,
      sourceLabelEl,
      sourceTextEl,
      statusEl,
      errorEl,
      loadingEl,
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
    getSelectedText: () => selection,
    getDocumentText: () => documentText,
    getDefaultTarget: () => defaultTarget,
    getConfig: () => ({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }),
    translate,
    renderMarkdown,
    copyText,
    onApply,
    onOpenInNewTab,
    onTargetUsed,
    notify,
  });

  return {
    translateDialog,
    dialog,
    showModal,
    close,
    form,
    closeButton,
    languageInput,
    scopeSelectionInput,
    scopeDocumentInput,
    scopeMetaEl,
    sourceEl,
    sourceLabelEl,
    sourceTextEl,
    statusEl,
    errorEl,
    loadingEl,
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
    translate,
    renderMarkdown,
    copyText,
    onApply,
    onOpenInNewTab,
    onTargetUsed,
    notify,
    setSelection: (next: string) => {
      selection = next;
    },
    setDocumentText: (next: string) => {
      documentText = next;
    },
    setDefaultTarget: (next: string) => {
      defaultTarget = next;
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('translate-dialog', () => {
  it('打开时有选区默认翻译选中内容', () => {
    const ctx = setup('选中段落');
    ctx.translateDialog.open();
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.languageInput.value).toBe('English');
    expect(ctx.scopeSelectionInput.disabled).toBe(false);
    expect(ctx.scopeSelectionInput.checked).toBe(true);
    expect(ctx.scopeDocumentInput.checked).toBe(false);
    expect(ctx.applyButton.textContent).toBe('替换选区');
    expect(ctx.resultEl.hidden).toBe(true);
    expect(ctx.actionsEl.hidden).toBe(true);
  });

  it('没有选区时只能翻译全文', () => {
    const ctx = setup('');
    ctx.translateDialog.open();
    expect(ctx.scopeSelectionInput.disabled).toBe(true);
    expect(ctx.scopeSelectionInput.checked).toBe(false);
    expect(ctx.scopeDocumentInput.checked).toBe(true);
    expect(ctx.applyButton.textContent).toBe('替换全文');
  });

  it('翻译成功后渲染结果并展示操作', async () => {
    const ctx = setup('选中段落');
    ctx.translateDialog.open();
    ctx.languageInput.value = ' 日本語 ';
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));

    expect(ctx.statusEl.hidden).toBe(true);
    expect(ctx.loadingEl.hidden).toBe(false);
    expect(ctx.runButton.disabled).toBe(true);
    expect(ctx.runActionsEl.hidden).toBe(false);
    expect(ctx.translate).toHaveBeenCalledWith('选中段落', '日本語', expect.any(AbortSignal));

    await flush();
    expect(ctx.resultEl.hidden).toBe(false);
    expect(ctx.actionsEl.hidden).toBe(false);
    expect(ctx.runActionsEl.hidden).toBe(true);
    expect(ctx.loadingEl.hidden).toBe(true);
    expect(ctx.resultTitleEl.textContent).toBe('译文 · 日本語');
    expect(ctx.resultPreviewEl.innerHTML).toBe('<p># Translated</p>');
    expect(ctx.renderMarkdown).toHaveBeenCalledWith('# Translated');
    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.statusEl.hidden).toBe(true);
    expect(ctx.onTargetUsed).toHaveBeenCalledWith('日本語');
  });

  it('目标语言为空或内容为空时不发请求', () => {
    const ctx = setup('');
    ctx.setDocumentText('   ');
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.errorEl.hidden).toBe(false);

    ctx.setDocumentText('# 内容');
    ctx.languageInput.value = '  ';
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.errorEl.textContent).toBe('请先指定目标语言');
  });

  it('翻译失败展示错误文案并可重新翻译', async () => {
    const ctx = setup('');
    ctx.translate.mockRejectedValueOnce(new TranslationError('auth', 'bad key'));
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();

    expect(ctx.errorEl.hidden).toBe(false);
    expect(ctx.errorEl.textContent).toContain('API Key');
    expect(ctx.resultEl.hidden).toBe(true);
    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.statusEl.hidden).toBe(true);

    ctx.translate.mockResolvedValueOnce('# OK');
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(ctx.resultEl.hidden).toBe(false);
  });

  it('取消进行中的请求会中止并恢复界面', async () => {
    const pending = deferred<string>();
    let signal: AbortSignal | undefined;
    const ctx = setup('');
    ctx.translate.mockImplementationOnce(
      (_text: string, _target: string, received: AbortSignal) => {
        signal = received;
        return pending.promise;
      },
    );
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(ctx.cancelButton.textContent).toBe('取消翻译');
    ctx.cancelButton.click();

    expect(signal?.aborted).toBe(true);
    expect(ctx.statusEl.textContent).toBe('已取消翻译');
    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
    pending.resolve('# late');
    await flush();
    expect(ctx.resultEl.hidden).toBe(true);
  });

  it('结果操作：复制 / 新标签页 / 替换', async () => {
    const ctx = setup('');
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();

    ctx.copyButton.click();
    await flush();
    expect(ctx.copyText).toHaveBeenCalledWith('# Translated');
    expect(ctx.notify).toHaveBeenCalledWith('已复制译文', 'success');

    ctx.applyButton.click();
    expect(ctx.onApply).toHaveBeenCalledWith('# Translated', 'document');
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('选中范围翻译后应用的是选区', async () => {
    const ctx = setup('选中段落');
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(ctx.applyButton.textContent).toBe('替换选区');
    ctx.applyButton.click();
    expect(ctx.onApply).toHaveBeenCalledWith('# Translated', 'selection');
  });

  it('新标签页打开会关闭对话框并回传译文与目标语言', async () => {
    const ctx = setup('');
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();

    ctx.newTabButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(ctx.onOpenInNewTab).toHaveBeenCalledWith('# Translated', 'English');
  });

  it('预设文本模式只翻译给定文本，且隐藏替换按钮', async () => {
    const ctx = setup('');
    ctx.translateDialog.open({ text: '预览里选中的一段话', allowApply: false });
    expect(ctx.scopeSelectionInput.checked).toBe(true);
    expect(ctx.scopeDocumentInput.disabled).toBe(true);
    expect(ctx.applyButton.hidden).toBe(true);
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(ctx.translate).toHaveBeenCalledWith(
      '预览里选中的一段话',
      'English',
      expect.any(AbortSignal),
    );
    expect(ctx.resultEl.hidden).toBe(false);
    expect(ctx.applyButton.hidden).toBe(true);

    ctx.translateDialog.open();
    expect(ctx.scopeDocumentInput.disabled).toBe(false);
    expect(ctx.applyButton.hidden).toBe(false);
    expect(ctx.scopeDocumentInput.checked).toBe(true);
  });

  it('关闭对话框会中止请求', () => {
    const pending = deferred<string>();
    const ctx = setup('');
    ctx.translate.mockReturnValueOnce(pending.promise);
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(ctx.runButton.disabled).toBe(false);
  });

  it('范围下方显示将发送的字符数', () => {
    const ctx = setup('选中');
    ctx.setDocumentText('全文内容 abc');
    ctx.translateDialog.open();
    expect(ctx.scopeMetaEl.textContent).toBe('选中内容 · 2 字符');
    ctx.scopeDocumentInput.checked = true;
    ctx.scopeDocumentInput.dispatchEvent(new Event('change'));
    expect(ctx.scopeMetaEl.textContent).toBe('全文 · 8 字符');
  });

  it('有选区打开时显示原文面板与选区文本', () => {
    const ctx = setup('选中段落');
    ctx.translateDialog.open();
    expect(ctx.sourceEl.hidden).toBe(false);
    expect(ctx.sourceTextEl.textContent).toBe('选中段落');
    expect(ctx.sourceLabelEl.textContent).toBe('原文 · 选中内容');
  });

  it('切换到全文隐藏原文面板并清空，切回选区恢复', () => {
    const ctx = setup('选中段落');
    ctx.translateDialog.open();
    expect(ctx.sourceEl.hidden).toBe(false);

    ctx.scopeDocumentInput.checked = true;
    ctx.scopeDocumentInput.dispatchEvent(new Event('change'));
    expect(ctx.sourceEl.hidden).toBe(true);
    expect(ctx.sourceTextEl.textContent).toBe('');

    ctx.scopeSelectionInput.checked = true;
    ctx.scopeSelectionInput.dispatchEvent(new Event('change'));
    expect(ctx.sourceEl.hidden).toBe(false);
    expect(ctx.sourceTextEl.textContent).toBe('选中段落');
  });

  it('无选区打开时原文面板保持隐藏', () => {
    const ctx = setup('');
    ctx.translateDialog.open();
    expect(ctx.sourceEl.hidden).toBe(true);
    expect(ctx.sourceTextEl.textContent).toBe('');
  });

  it('预设文本打开时原文面板显示预设内容', () => {
    const ctx = setup('');
    ctx.translateDialog.open({ text: '预览里选中的一段话' });
    expect(ctx.sourceEl.hidden).toBe(false);
    expect(ctx.sourceTextEl.textContent).toBe('预览里选中的一段话');
  });

  it('翻译完成后原文面板仍然可见', async () => {
    const ctx = setup('选中段落');
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(ctx.resultEl.hidden).toBe(false);
    expect(ctx.sourceEl.hidden).toBe(false);
    expect(ctx.sourceTextEl.textContent).toBe('选中段落');
  });

  it('结果操作行的重新翻译按当前语言与范围再次提交', async () => {
    const ctx = setup('选中段落');
    ctx.translateDialog.open();
    ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(1);

    ctx.translate.mockResolvedValueOnce('# Again');
    ctx.retryButton.click();
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(2);
    expect(ctx.translate).toHaveBeenLastCalledWith('选中段落', 'English', expect.any(AbortSignal));
    expect(ctx.resultPreviewEl.innerHTML).toBe('<p># Again</p>');
  });

  it('Ctrl+Enter 触发翻译，busy 时忽略', async () => {
    const ctx = setup('');
    ctx.translateDialog.open();
    ctx.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true }),
    );
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    ctx.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, cancelable: true }),
    );
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    await flush();
  });

  it('复制成功后按钮短暂显示已复制，关闭时恢复', async () => {
    vi.useFakeTimers();
    try {
      const ctx = setup('');
      ctx.translateDialog.open();
      ctx.form.dispatchEvent(new Event('submit', { cancelable: true }));
      await flush();

      ctx.copyButton.click();
      await flush();
      expect(ctx.copyButton.textContent).toBe('已复制');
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
});
