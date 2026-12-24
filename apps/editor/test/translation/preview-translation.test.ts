// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPreviewTranslation } from '../../src/translation/preview-translation.js';
import { TranslationError } from '../../src/translation/translation.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(overrides: Partial<Parameters<typeof createPreviewTranslation>[0]> = {}) {
  const toolbar = document.createElement('div');
  const originalButton = document.createElement('button');
  const translatedButton = document.createElement('button');
  const entryButton = document.createElement('button');
  const languageInput = document.createElement('input');
  const statusEl = document.createElement('div');
  const retryButton = document.createElement('button');
  const exportButton = document.createElement('button');
  toolbar.dataset.mode = 'original';
  document.body.append(
    toolbar,
    originalButton,
    translatedButton,
    entryButton,
    languageInput,
    statusEl,
    retryButton,
    exportButton,
  );

  let source = '# 你好';
  let target = 'English';
  const translate = overrides.translate ?? vi.fn(async () => '# Hello');
  const renderTranslated = overrides.renderTranslated ?? vi.fn();
  const renderOriginal = overrides.renderOriginal ?? vi.fn();
  const notify = overrides.notify ?? vi.fn();
  const onNotConfigured = overrides.onNotConfigured ?? vi.fn();
  const setTarget =
    overrides.setTarget ??
    vi.fn((next: string) => {
      target = next;
    });
  const isConfigured = overrides.isConfigured ?? (() => true);

  const controller = createPreviewTranslation({
    elements: {
      toolbar,
      originalButton,
      translatedButton,
      entryButton,
      languageInput,
      statusEl,
      retryButton,
      exportButton,
    },
    getSource: () => source,
    getTarget: () => target,
    setTarget,
    isConfigured,
    onNotConfigured,
    translate,
    renderTranslated,
    renderOriginal,
    notify,
    ...(overrides.getCachedTranslation !== undefined
      ? { getCachedTranslation: overrides.getCachedTranslation }
      : {}),
    ...(overrides.storeTranslation !== undefined
      ? { storeTranslation: overrides.storeTranslation }
      : {}),
    ...(overrides.onExport !== undefined ? { onExport: overrides.onExport } : {}),
  });

  return {
    controller,
    toolbar,
    originalButton,
    translatedButton,
    entryButton,
    languageInput,
    statusEl,
    retryButton,
    exportButton,
    translate,
    renderTranslated,
    renderOriginal,
    notify,
    onNotConfigured,
    setTarget,
    getCachedTranslation: overrides.getCachedTranslation,
    storeTranslation: overrides.storeTranslation,
    onExport: overrides.onExport,
    setSource: (next: string) => {
      source = next;
    },
    setTargetValue: (next: string) => {
      target = next;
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

describe('preview-translation', () => {
  it('切换到译文时发起请求并渲染结果', async () => {
    const pending = deferred<string>();
    const ctx = setup({ translate: vi.fn(() => pending.promise) });
    ctx.controller.setMode(true);

    expect(ctx.controller.isTranslated()).toBe(true);
    expect(ctx.translatedButton.classList.contains('active')).toBe(true);
    expect(ctx.statusEl.textContent).toBe('翻译中…');
    expect(ctx.statusEl.hidden).toBe(false);
    expect(ctx.statusEl.dataset.state).toBe('loading');

    pending.resolve('# Hello');
    await flush();

    expect(ctx.translate).toHaveBeenCalledWith('# 你好', 'English', expect.any(AbortSignal));
    expect(ctx.renderTranslated).toHaveBeenCalledWith('# Hello');
    expect(ctx.statusEl.hidden).toBe(true);
    expect(ctx.statusEl.dataset.state).toBe('idle');
  });

  it('相同内容与目标语言命中缓存，不重复请求', async () => {
    const ctx = setup();
    ctx.controller.setMode(true);
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(1);

    ctx.controller.setMode(false);
    expect(ctx.renderOriginal).toHaveBeenCalledTimes(1);

    ctx.controller.setMode(true);
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.renderTranslated).toHaveBeenCalledTimes(2);
  });

  it('译文模式下源文变化只标过期，不自动请求，点重新翻译才请求', async () => {
    const ctx = setup();
    ctx.controller.setMode(true);
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(1);

    ctx.setSource('# 你好，世界');
    ctx.controller.onSourceChanged('# 你好，世界');
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.statusEl.textContent).toBe('原文或目标语言已变化，译文可能已过期');
    expect(ctx.statusEl.hidden).toBe(false);
    expect(ctx.statusEl.dataset.state).toBe('stale');
    expect(ctx.retryButton.hidden).toBe(false);
    expect(ctx.retryButton.textContent).toBe('重新翻译');

    vi.mocked(ctx.translate).mockResolvedValueOnce('# Hello, world');
    ctx.retryButton.click();
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(2);
    expect(ctx.renderTranslated).toHaveBeenLastCalledWith('# Hello, world');
    expect(ctx.retryButton.hidden).toBe(true);
  });

  it('切回原文会中止进行中的请求', async () => {
    const pending = deferred<string>();
    let receivedSignal: AbortSignal | undefined;
    const ctx = setup({
      translate: vi.fn((_text: string, _target: string, signal: AbortSignal) => {
        receivedSignal = signal;
        return pending.promise;
      }),
    });
    ctx.controller.setMode(true);
    ctx.controller.setMode(false);
    expect(receivedSignal?.aborted).toBe(true);
    pending.resolve('# stale');
    await flush();
    expect(ctx.renderTranslated).not.toHaveBeenCalled();
    expect(ctx.originalButton.classList.contains('active')).toBe(true);
  });

  it('请求失败展示错误并可重试', async () => {
    const translate = vi
      .fn()
      .mockRejectedValueOnce(new TranslationError('auth', 'bad key'))
      .mockResolvedValueOnce('# OK');
    const ctx = setup({ translate });
    ctx.controller.setMode(true);
    await flush();

    expect(ctx.statusEl.textContent).toContain('API Key');
    expect(ctx.statusEl.dataset.tone).toBe('error');
    expect(ctx.statusEl.dataset.state).toBe('error');
    expect(ctx.retryButton.hidden).toBe(false);
    expect(ctx.renderTranslated).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenCalled();

    ctx.retryButton.click();
    await flush();
    expect(ctx.renderTranslated).toHaveBeenCalledWith('# OK');
  });

  it('未配置时不切换并触发提示回调', () => {
    const ctx = setup({ isConfigured: () => false });
    ctx.controller.setMode(true);
    expect(ctx.controller.isTranslated()).toBe(false);
    expect(ctx.onNotConfigured).toHaveBeenCalledTimes(1);
    expect(ctx.translate).not.toHaveBeenCalled();
  });

  it('文档为空时不发起请求', () => {
    const ctx = setup();
    ctx.setSource('   ');
    ctx.controller.setMode(true);
    expect(ctx.controller.isTranslated()).toBe(false);
    expect(ctx.translate).not.toHaveBeenCalled();
  });

  it('修改目标语言会保存并重新请求', async () => {
    const ctx = setup();
    ctx.controller.setMode(true);
    await flush();
    ctx.languageInput.value = '日本語';
    ctx.languageInput.dispatchEvent(new Event('change'));
    await flush();

    expect(ctx.setTarget).toHaveBeenCalledWith('日本語');
    expect(ctx.translate).toHaveBeenLastCalledWith('# 你好', '日本語', expect.any(AbortSignal));
  });

  it('外部设置目标语言时同步输入框并按需刷新', async () => {
    const ctx = setup();
    ctx.controller.setMode(true);
    await flush();
    ctx.setTargetValue(' Français ');
    ctx.controller.syncTarget('Français');
    await flush();

    expect(ctx.languageInput.value).toBe('Français');
    expect(ctx.translate).toHaveBeenLastCalledWith('# 你好', 'Français', expect.any(AbortSignal));
  });

  it('切换文档时重置回原文且丢弃缓存', async () => {
    const ctx = setup();
    ctx.controller.setMode(true);
    await flush();
    ctx.controller.resetForDocumentSwitch();

    expect(ctx.controller.isTranslated()).toBe(false);
    expect(ctx.originalButton.classList.contains('active')).toBe(true);
    expect(ctx.renderOriginal).not.toHaveBeenCalled();

    ctx.controller.setMode(true);
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(2);
  });

  it('内存缓存未命中时命中持久缓存：不发请求并渲染译文', async () => {
    const getCachedTranslation = vi.fn(() => '# Cached');
    const ctx = setup({ getCachedTranslation });
    ctx.controller.setMode(true);
    await flush();

    expect(getCachedTranslation).toHaveBeenCalledWith('# 你好', 'English');
    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.statusEl.hidden).toBe(true);
    expect(ctx.renderTranslated).toHaveBeenCalledWith('# Cached');
    expect(ctx.controller.currentTranslation()).toEqual({
      source: '# 你好',
      target: 'English',
      markdown: '# Cached',
    });
  });

  it('翻译成功后调用 storeTranslation 持久化译文', async () => {
    const getCachedTranslation = vi.fn(() => null);
    const storeTranslation = vi.fn();
    const ctx = setup({ getCachedTranslation, storeTranslation });
    ctx.controller.setMode(true);
    await flush();

    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(storeTranslation).toHaveBeenCalledWith('# 你好', 'English', '# Hello');
  });

  it('currentTranslation 仅在译文有效时返回，过期或非译文模式为 null', async () => {
    const ctx = setup();
    expect(ctx.controller.currentTranslation()).toBeNull();

    ctx.controller.setMode(true);
    await flush();
    expect(ctx.controller.currentTranslation()).toEqual({
      source: '# 你好',
      target: 'English',
      markdown: '# Hello',
    });

    ctx.setSource('# 你好，世界');
    ctx.controller.onSourceChanged('# 你好，世界');
    expect(ctx.controller.currentTranslation()).toBeNull();

    ctx.setSource('# 你好');
    ctx.controller.onSourceChanged('# 你好');
    expect(ctx.controller.currentTranslation()).not.toBeNull();

    ctx.setTargetValue('日本語');
    expect(ctx.controller.currentTranslation()).toBeNull();
    ctx.setTargetValue('English');

    ctx.controller.setMode(false);
    expect(ctx.controller.currentTranslation()).toBeNull();
  });

  it('切换文档后再次进入译文会走持久缓存，不重复请求', async () => {
    const stored = new Map<string, string>();
    const getCachedTranslation = vi.fn(
      (source: string, target: string) => stored.get(`${source}|${target}`) ?? null,
    );
    const storeTranslation = vi.fn((source: string, target: string, markdown: string) => {
      stored.set(`${source}|${target}`, markdown);
    });
    const ctx = setup({ getCachedTranslation, storeTranslation });
    ctx.controller.setMode(true);
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(1);

    ctx.controller.resetForDocumentSwitch();
    expect(ctx.controller.isTranslated()).toBe(false);
    expect(ctx.controller.currentTranslation()).toBeNull();

    ctx.controller.setMode(true);
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.renderTranslated).toHaveBeenLastCalledWith('# Hello');
    expect(ctx.controller.currentTranslation()).toEqual({
      source: '# 你好',
      target: 'English',
      markdown: '# Hello',
    });
  });

  it('导出双语按钮仅在有效译文命中后显示，点击触发回调', async () => {
    const pending = deferred<string>();
    const onExport = vi.fn();
    const ctx = setup({ translate: vi.fn(() => pending.promise), onExport });
    expect(ctx.exportButton.hidden).toBe(true);

    ctx.controller.setMode(true);
    expect(ctx.exportButton.hidden).toBe(true);

    pending.resolve('# Hello');
    await flush();
    expect(ctx.exportButton.hidden).toBe(false);
    ctx.exportButton.click();
    expect(onExport).toHaveBeenCalledTimes(1);

    ctx.setSource('# 你好，世界');
    ctx.controller.onSourceChanged('# 你好，世界');
    expect(ctx.exportButton.hidden).toBe(true);

    ctx.controller.setMode(false);
    expect(ctx.exportButton.hidden).toBe(true);
  });

  it('原文阅读态切换为译文态时更新工具栏模式并交接焦点，切回原文回到入口按钮', async () => {
    const ctx = setup();
    expect(ctx.toolbar.dataset.mode).toBe('original');

    ctx.entryButton.focus();
    ctx.entryButton.click();
    expect(ctx.toolbar.dataset.mode).toBe('translated');
    expect(ctx.translatedButton.classList.contains('active')).toBe(true);
    await flush();
    expect(document.activeElement).toBe(ctx.translatedButton);

    ctx.originalButton.click();
    expect(ctx.toolbar.dataset.mode).toBe('original');
    expect(ctx.controller.isTranslated()).toBe(false);
    expect(document.activeElement).toBe(ctx.entryButton);

    ctx.entryButton.click();
    await flush();
    expect(ctx.toolbar.dataset.mode).toBe('translated');
    expect(ctx.translate).toHaveBeenCalledTimes(1);
  });
});
