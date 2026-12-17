// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUiLanguage } from '../src/i18n.js';
import { createTranslateSettings, type TranslateTestOptions } from '../src/translate-settings.js';
import {
  CUSTOM_PROVIDER_ID,
  findProviderById,
  TRANSLATION_PROVIDERS,
  TranslationError,
} from '../src/translation.js';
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
  const { dialog } = fakeDialog();
  const baseUrlInput = document.createElement('input');
  const modelInput = document.createElement('input');
  const apiKeyInput = document.createElement('input');
  apiKeyInput.type = 'password';
  const apiKeyToggle = document.createElement('button');
  const configStatus = document.createElement('p');
  const testButton = document.createElement('button');
  const testStatus = document.createElement('span');
  testStatus.hidden = true;
  const presetButtons = [
    ...TRANSLATION_PROVIDERS.map((provider) => {
      const button = document.createElement('button');
      button.dataset.translatePreset = provider.id;
      return button;
    }),
    (() => {
      const button = document.createElement('button');
      button.dataset.translatePreset = CUSTOM_PROVIDER_ID;
      return button;
    })(),
  ];
  document.body.append(
    dialog,
    baseUrlInput,
    modelInput,
    apiKeyInput,
    apiKeyToggle,
    configStatus,
    testButton,
    testStatus,
    ...presetButtons,
  );

  const translate = vi.fn<(options: TranslateTestOptions) => Promise<string>>(async () => '你好');
  let providerId = '';
  const applyPreset = vi.fn((provider: { id: string }) => {
    providerId = provider.id;
  });
  const applyCustom = vi.fn((_baseUrl: string, _model: string) => {
    providerId = CUSTOM_PROVIDER_ID;
  });
  const onModelOptionsChange = vi.fn();

  const controller = createTranslateSettings({
    elements: {
      presetButtons,
      baseUrlInput,
      modelInput,
      apiKeyInput,
      apiKeyToggle,
      configStatus,
      testButton,
      testStatus,
      dialog,
    },
    applyPreset,
    applyCustom,
    getProviderId: () => providerId,
    getTarget: () => 'English',
    onModelOptionsChange,
    translate,
  });

  const buttonById = (id: string): HTMLButtonElement => {
    const button = presetButtons.find((candidate) => candidate.dataset.translatePreset === id);
    if (button === undefined) throw new Error(`missing preset button: ${id}`);
    return button;
  };

  return {
    controller,
    dialog,
    baseUrlInput,
    modelInput,
    apiKeyInput,
    apiKeyToggle,
    configStatus,
    testButton,
    testStatus,
    presetButtons,
    buttonById,
    translate,
    applyPreset,
    applyCustom,
    onModelOptionsChange,
    setProviderId: (id: string) => {
      providerId = id;
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  document.body.replaceChildren();
  setUiLanguage('zh');
});

describe('translate-settings', () => {
  it('点击服务商填充地址与默认模型并激活，不改动 API Key', () => {
    const ctx = setup();
    ctx.apiKeyInput.value = 'sk-keep';
    const deepseek = ctx.buttonById('deepseek');
    const provider = findProviderById('deepseek');
    deepseek.click();

    expect(ctx.baseUrlInput.value).toBe('https://api.deepseek.com');
    expect(ctx.modelInput.value).toBe('deepseek-flash');
    expect(ctx.apiKeyInput.value).toBe('sk-keep');
    expect(ctx.applyPreset).toHaveBeenCalledWith(provider);
    expect(deepseek.classList.contains('active')).toBe(true);
    expect(deepseek.getAttribute('aria-pressed')).toBe('true');
    expect(ctx.configStatus.textContent).toBe('已配置');
    expect(ctx.configStatus.dataset.tone).toBe('success');
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith(provider?.models);
    expect(ctx.apiKeyInput.placeholder).toBe('sk-…');
    expect(ctx.modelInput.placeholder).toBe('deepseek-flash');
  });

  it('按 API 地址匹配服务商，同一服务商切换模型仍保持激活', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.deepseek.com/';
    ctx.modelInput.value = 'deepseek-v4-pro';
    ctx.controller.refresh();
    const deepseek = ctx.buttonById('deepseek');
    expect(deepseek.classList.contains('active')).toBe(true);
    expect(deepseek.getAttribute('aria-pressed')).toBe('true');
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith([
      'deepseek-flash',
      'deepseek-v4-pro',
    ]);
    expect(ctx.modelInput.placeholder).toBe('deepseek-flash');

    ctx.baseUrlInput.value = 'https://api.deepseek.com/chat/completions';
    ctx.controller.refresh();
    expect(deepseek.classList.contains('active')).toBe(true);
  });

  it('自定义地址激活自定义卡片，模型选项清空且使用通用占位', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.modelInput.value = 'custom-model';
    ctx.controller.refresh();
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(custom.classList.contains('active')).toBe(true);
    expect(custom.getAttribute('aria-pressed')).toBe('true');
    for (const button of ctx.presetButtons.filter((candidate) => candidate !== custom)) {
      expect(button.classList.contains('active')).toBe(false);
      expect(button.getAttribute('aria-pressed')).toBe('false');
    }
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith([]);
    expect(ctx.apiKeyInput.placeholder).toBe('sk-…');
    expect(ctx.modelInput.placeholder).toBe('输入模型 ID');
  });

  it('输入匹配内置服务商的地址会激活对应内置卡片而非自定义', () => {
    const ctx = setup();
    ctx.setProviderId(CUSTOM_PROVIDER_ID);
    ctx.baseUrlInput.value = 'https://api.deepseek.com';
    ctx.controller.refresh();
    const deepseek = ctx.buttonById('deepseek');
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(deepseek.classList.contains('active')).toBe(true);
    expect(deepseek.getAttribute('aria-pressed')).toBe('true');
    expect(custom.classList.contains('active')).toBe(false);
    expect(custom.getAttribute('aria-pressed')).toBe('false');
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith(findProviderById('deepseek')?.models);
  });

  it('清空地址且 providerId 非 custom 时没有激活卡片', () => {
    const ctx = setup();
    ctx.setProviderId('deepseek');
    ctx.controller.refresh();
    for (const button of ctx.presetButtons) {
      expect(button.classList.contains('active')).toBe(false);
      expect(button.getAttribute('aria-pressed')).toBe('false');
    }
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith([]);
  });

  it('providerId 为 custom 且地址为空时仍激活自定义卡片', () => {
    const ctx = setup();
    ctx.setProviderId(CUSTOM_PROVIDER_ID);
    ctx.controller.refresh();
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(custom.classList.contains('active')).toBe(true);
    expect(custom.getAttribute('aria-pressed')).toBe('true');
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith([]);
    expect(ctx.apiKeyInput.placeholder).toBe('sk-…');
    expect(ctx.modelInput.placeholder).toBe('输入模型 ID');
  });

  it('点击自定义从空白开始：调用 applyCustom，激活自定义卡片并使用通用占位', () => {
    const ctx = setup();
    ctx.buttonById(CUSTOM_PROVIDER_ID).click();
    expect(ctx.applyCustom).toHaveBeenCalledWith('', '');
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(custom.classList.contains('active')).toBe(true);
    expect(custom.getAttribute('aria-pressed')).toBe('true');
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith([]);
    expect(ctx.apiKeyInput.placeholder).toBe('sk-…');
    expect(ctx.modelInput.placeholder).toBe('输入模型 ID');
    expect(ctx.configStatus.textContent).toBe('未配置：缺少 API 地址、模型');
    expect(ctx.configStatus.dataset.tone).toBe('warning');
  });

  it('从内置服务商点击自定义会清空地址与模型但保留 API Key', () => {
    const ctx = setup();
    ctx.buttonById('deepseek').click();
    ctx.apiKeyInput.value = 'sk-keep';
    ctx.buttonById(CUSTOM_PROVIDER_ID).click();
    expect(ctx.baseUrlInput.value).toBe('');
    expect(ctx.modelInput.value).toBe('');
    expect(ctx.apiKeyInput.value).toBe('sk-keep');
    expect(ctx.applyCustom).toHaveBeenCalledWith('', '');
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(custom.classList.contains('active')).toBe(true);
    const deepseek = ctx.buttonById('deepseek');
    expect(deepseek.classList.contains('active')).toBe(false);
    expect(deepseek.getAttribute('aria-pressed')).toBe('false');
  });

  it('已是自定义值时再次点击自定义保留已填地址与模型', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.modelInput.value = 'my-model';
    ctx.setProviderId(CUSTOM_PROVIDER_ID);
    ctx.controller.refresh();
    ctx.buttonById(CUSTOM_PROVIDER_ID).click();
    expect(ctx.baseUrlInput.value).toBe('https://api.example.com/v1');
    expect(ctx.modelInput.value).toBe('my-model');
    expect(ctx.applyCustom).toHaveBeenCalledWith('https://api.example.com/v1', 'my-model');
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(custom.classList.contains('active')).toBe(true);
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith([]);
    expect(ctx.configStatus.textContent).toBe('已配置');
    expect(ctx.configStatus.dataset.tone).toBe('success');
  });

  it('占位提示随服务商更新（Gemini、Ollama 等）', () => {
    const ctx = setup();
    ctx.buttonById('gemini').click();
    expect(ctx.apiKeyInput.placeholder).toBe('AIza…');
    expect(ctx.modelInput.placeholder).toBe('gemini-3.8-flash');
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith(findProviderById('gemini')?.models);

    ctx.buttonById('ollama').click();
    expect(ctx.apiKeyInput.placeholder).toBe('本地可留空');
    expect(ctx.modelInput.placeholder).toBe('qwen3:8b');
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith([
      'qwen3:8b',
      'gpt-oss:20b',
      'llama3.1',
    ]);
  });

  it('切换界面语言后 refresh 会重新翻译占位提示', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'http://127.0.0.1:11434/v1';
    ctx.modelInput.value = 'qwen3:8b';
    setUiLanguage('en');
    ctx.controller.refresh();
    expect(ctx.apiKeyInput.placeholder).toBe('Leave empty for local services');
    ctx.baseUrlInput.value = '';
    ctx.controller.refresh();
    expect(ctx.modelInput.placeholder).toBe('Enter model ID');
    setUiLanguage('zh');
  });

  it('API Key 显示/隐藏切换类型与文案', () => {
    const ctx = setup();
    ctx.controller.refresh();
    expect(ctx.apiKeyInput.type).toBe('password');
    expect(ctx.apiKeyToggle.textContent).toBe('显示');
    expect(ctx.apiKeyToggle.getAttribute('aria-label')).toBe('显示 API Key');

    ctx.apiKeyToggle.click();
    expect(ctx.apiKeyInput.type).toBe('text');
    expect(ctx.apiKeyToggle.textContent).toBe('隐藏');
    expect(ctx.apiKeyToggle.getAttribute('aria-label')).toBe('隐藏 API Key');

    ctx.apiKeyToggle.click();
    expect(ctx.apiKeyInput.type).toBe('password');
    expect(ctx.apiKeyToggle.textContent).toBe('显示');
  });

  it('配置状态区分缺字段、非法地址与已配置', () => {
    const ctx = setup();
    ctx.controller.refresh();
    expect(ctx.configStatus.textContent).toBe('未配置：缺少 API 地址、模型');
    expect(ctx.configStatus.dataset.tone).toBe('warning');

    ctx.baseUrlInput.value = 'not a url';
    ctx.modelInput.value = 'gpt-4o-mini';
    ctx.controller.refresh();
    expect(ctx.configStatus.textContent).toBe('翻译 API 地址无效，仅支持 http:// 或 https://');
    expect(ctx.configStatus.dataset.tone).toBe('warning');

    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.controller.refresh();
    expect(ctx.configStatus.textContent).toBe('已配置');
    expect(ctx.configStatus.dataset.tone).toBe('success');
  });

  it('测试连接发送固定 Hello 并展示成功', async () => {
    const pending = deferred<string>();
    const ctx = setup();
    ctx.translate.mockReturnValueOnce(pending.promise);
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.modelInput.value = 'gpt-4o-mini';
    ctx.apiKeyInput.value = 'sk-test';

    ctx.testButton.click();
    expect(ctx.testButton.disabled).toBe(true);
    expect(ctx.testButton.textContent).toBe('测试中…');
    expect(ctx.testStatus.textContent).toBe('正在测试连接…');
    expect(ctx.translate).toHaveBeenCalledWith({
      config: { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'gpt-4o-mini' },
      targetLanguage: 'English',
      text: 'Hello',
      signal: expect.any(AbortSignal),
      timeoutMs: 20000,
    });

    pending.resolve('你好');
    await flush();
    expect(ctx.testButton.disabled).toBe(false);
    expect(ctx.testButton.textContent).toBe('测试连接');
    expect(ctx.testStatus.textContent).toBe('连接成功，翻译服务可用');
    expect(ctx.testStatus.dataset.tone).toBe('success');
  });

  it('测试连接失败展示分类文案', async () => {
    const ctx = setup();
    ctx.translate.mockRejectedValueOnce(new TranslationError('auth', 'bad key'));
    ctx.testButton.click();
    await flush();
    expect(ctx.testStatus.textContent).toContain('API Key');
    expect(ctx.testStatus.dataset.tone).toBe('error');
    expect(ctx.testButton.disabled).toBe(false);
  });

  it('关闭设置会中止测试并忽略结果', async () => {
    const pending = deferred<string>();
    let signal: AbortSignal | undefined;
    const ctx = setup();
    ctx.translate.mockImplementationOnce(
      (options: { signal: AbortSignal }) =>
        new Promise<string>((resolve) => {
          signal = options.signal;
          pending.promise.then(resolve);
        }),
    );
    ctx.testButton.click();
    ctx.dialog.dispatchEvent(new Event('close'));

    expect(signal?.aborted).toBe(true);
    expect(ctx.testButton.disabled).toBe(false);
    pending.resolve('你好');
    await flush();
    expect(ctx.testStatus.textContent).toBe('');
  });

  it('重复点击只保留最后一次测试结果', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const ctx = setup();
    ctx.translate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    ctx.testButton.click();
    // 按钮在测试中禁用，直接派发事件模拟竞态下的重复触发
    ctx.testButton.dispatchEvent(new Event('click'));
    second.resolve('你好');
    await flush();
    expect(ctx.testStatus.textContent).toBe('连接成功，翻译服务可用');

    first.reject(new TranslationError('network', 'offline'));
    await flush();
    expect(ctx.testStatus.textContent).toBe('连接成功，翻译服务可用');
    expect(ctx.testStatus.dataset.tone).toBe('success');
  });
});
