// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUiLanguage } from '../../src/shared/i18n.js';
import {
  createTranslateSettings,
  type FetchModelsOptions,
  type TranslateTestOptions,
} from '../../src/translation/translate-settings.js';
import {
  CUSTOM_PROVIDER_ID,
  findProviderById,
  TRANSLATION_PROVIDERS,
  TranslationError,
} from '../../src/translation/translation.js';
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

function setup(storedApiKey = false) {
  const { dialog } = fakeDialog();
  const websiteRow = document.createElement('div');
  websiteRow.hidden = true;
  const websiteLink = document.createElement('a');
  const baseUrlInput = document.createElement('input');
  const modelInput = document.createElement('input');
  const apiKeyInput = document.createElement('input');
  apiKeyInput.type = 'password';
  const apiKeyToggle = document.createElement('button');
  const configStatus = document.createElement('p');
  const testButton = document.createElement('button');
  const fetchModelsButton = document.createElement('button');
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
    websiteRow,
    websiteLink,
    baseUrlInput,
    modelInput,
    apiKeyInput,
    apiKeyToggle,
    configStatus,
    testButton,
    fetchModelsButton,
    testStatus,
    ...presetButtons,
  );

  const translate = vi.fn<(options: TranslateTestOptions) => Promise<string>>(async () => '你好');
  const fetchModels = vi.fn<(options: FetchModelsOptions) => Promise<string[]>>(async () => [
    'm1',
    'm2',
  ]);
  const openWebsite = vi.fn();
  let providerId = '';
  const applyPreset = vi.fn((provider: { id: string }, _model: string) => {
    providerId = provider.id;
  });
  const applyCustom = vi.fn((_baseUrl: string, _model: string) => {
    providerId = CUSTOM_PROVIDER_ID;
  });
  const onModelOptionsChange = vi.fn();
  const onModelsFetched = vi.fn();

  const controller = createTranslateSettings({
    elements: {
      presetButtons,
      websiteRow,
      websiteLink,
      baseUrlInput,
      modelInput,
      apiKeyInput,
      apiKeyToggle,
      configStatus,
      testButton,
      fetchModelsButton,
      testStatus,
      dialog,
    },
    applyPreset,
    applyCustom,
    getProviderId: () => providerId,
    getTarget: () => 'English',
    hasStoredApiKey: () => storedApiKey,
    onModelOptionsChange,
    onModelsFetched,
    fetchModels,
    translate,
    openWebsite,
  });

  const buttonById = (id: string): HTMLButtonElement => {
    const button = presetButtons.find((candidate) => candidate.dataset.translatePreset === id);
    if (button === undefined) throw new Error(`missing preset button: ${id}`);
    return button;
  };

  return {
    controller,
    dialog,
    websiteRow,
    websiteLink,
    baseUrlInput,
    modelInput,
    apiKeyInput,
    apiKeyToggle,
    configStatus,
    testButton,
    fetchModelsButton,
    testStatus,
    presetButtons,
    buttonById,
    translate,
    fetchModels,
    openWebsite,
    applyPreset,
    applyCustom,
    onModelOptionsChange,
    onModelsFetched,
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
  it('为每个内置服务商配置 HTTPS 官网或控制台链接', () => {
    for (const provider of TRANSLATION_PROVIDERS) {
      expect(provider.websiteUrl).toMatch(/^https:\/\//u);
    }
  });

  it('按当前服务更新下方快速链接，可打开对应官网', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.deepseek.com';
    ctx.controller.refresh();

    expect(ctx.websiteRow.hidden).toBe(false);
    expect(ctx.websiteLink.getAttribute('href')).toBe('https://platform.deepseek.com/');
    expect(ctx.websiteLink.title).toBe('https://platform.deepseek.com/');
    expect(ctx.websiteLink.textContent).toBe('打开 DeepSeek 官网 ↗');

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    ctx.websiteLink.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(ctx.openWebsite).toHaveBeenCalledWith('https://platform.deepseek.com/');

    ctx.baseUrlInput.value = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
    ctx.controller.refresh();
    expect(ctx.websiteLink.getAttribute('href')).toBe('https://bailian.console.aliyun.com/');
    expect(ctx.websiteLink.textContent).toBe('打开 通义千问 官网 ↗');

    ctx.baseUrlInput.value = 'https://example.com/v1';
    ctx.setProviderId(CUSTOM_PROVIDER_ID);
    ctx.controller.refresh();
    expect(ctx.websiteRow.hidden).toBe(true);
    expect(ctx.websiteLink.hasAttribute('href')).toBe(false);
    expect(ctx.websiteLink.textContent).toBe('');
  });

  it('点击服务商只填充地址并激活，不填入固定模型也不改动 API Key', () => {
    const ctx = setup();
    ctx.apiKeyInput.value = 'sk-keep';
    const deepseek = ctx.buttonById('deepseek');
    const provider = findProviderById('deepseek');
    deepseek.click();

    expect(ctx.baseUrlInput.value).toBe('https://api.deepseek.com');
    expect(ctx.modelInput.value).toBe('');
    expect(ctx.apiKeyInput.value).toBe('sk-keep');
    expect(ctx.applyPreset).toHaveBeenCalledWith(provider, '');
    expect(deepseek.classList.contains('active')).toBe(true);
    expect(deepseek.getAttribute('aria-pressed')).toBe('true');
    expect(ctx.configStatus.textContent).toBe('未配置：缺少 模型');
    expect(ctx.configStatus.dataset.tone).toBe('warning');
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
    expect(ctx.apiKeyInput.placeholder).toBe('sk-…');
    expect(ctx.modelInput.placeholder).toBe('输入模型 ID');
  });

  it('从一个已配置的服务商切换到另一个时清空旧 API Key', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.deepseek.com';
    ctx.modelInput.value = 'deepseek-chat';
    ctx.apiKeyInput.value = 'sk-deepseek';
    ctx.buttonById('openai').click();
    expect(ctx.baseUrlInput.value).toBe('https://api.openai.com/v1');
    expect(ctx.apiKeyInput.value).toBe('');
    expect(ctx.modelInput.value).toBe('');
  });

  it('按 API 地址匹配服务商，同一服务商切换模型仍保持激活', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.deepseek.com/';
    ctx.modelInput.value = 'deepseek-v4-pro';
    ctx.controller.refresh();
    const deepseek = ctx.buttonById('deepseek');
    expect(deepseek.classList.contains('active')).toBe(true);
    expect(deepseek.getAttribute('aria-pressed')).toBe('true');
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
    expect(ctx.modelInput.placeholder).toBe('输入模型 ID');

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
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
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
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
  });

  it('清空地址且 providerId 非 custom 时没有激活卡片', () => {
    const ctx = setup();
    ctx.setProviderId('deepseek');
    ctx.controller.refresh();
    for (const button of ctx.presetButtons) {
      expect(button.classList.contains('active')).toBe(false);
      expect(button.getAttribute('aria-pressed')).toBe('false');
    }
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
  });

  it('providerId 为 custom 且地址为空时仍激活自定义卡片', () => {
    const ctx = setup();
    ctx.setProviderId(CUSTOM_PROVIDER_ID);
    ctx.controller.refresh();
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(custom.classList.contains('active')).toBe(true);
    expect(custom.getAttribute('aria-pressed')).toBe('true');
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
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
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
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
    ctx.apiKeyInput.value = 'sk-test';
    ctx.setProviderId(CUSTOM_PROVIDER_ID);
    ctx.controller.refresh();
    ctx.buttonById(CUSTOM_PROVIDER_ID).click();
    expect(ctx.baseUrlInput.value).toBe('https://api.example.com/v1');
    expect(ctx.modelInput.value).toBe('my-model');
    expect(ctx.applyCustom).toHaveBeenCalledWith('https://api.example.com/v1', 'my-model');
    const custom = ctx.buttonById(CUSTOM_PROVIDER_ID);
    expect(custom.classList.contains('active')).toBe(true);
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
    expect(ctx.configStatus.textContent).toBe('已配置');
    expect(ctx.configStatus.dataset.tone).toBe('success');
  });

  it('同一服务商再次点击保留已填模型并持久化', () => {
    const ctx = setup();
    const deepseek = ctx.buttonById('deepseek');
    const provider = findProviderById('deepseek');
    deepseek.click();
    ctx.modelInput.value = 'my-model';
    deepseek.click();

    expect(ctx.baseUrlInput.value).toBe('https://api.deepseek.com');
    expect(ctx.modelInput.value).toBe('my-model');
    expect(ctx.applyPreset).toHaveBeenLastCalledWith(provider, 'my-model');
    expect(deepseek.classList.contains('active')).toBe(true);
  });

  it('切换到不同服务商时清空模型', () => {
    const ctx = setup();
    ctx.buttonById('deepseek').click();
    ctx.modelInput.value = 'my-model';
    ctx.buttonById('openai').click();

    const openaiProvider = findProviderById('openai');
    expect(ctx.modelInput.value).toBe('');
    expect(ctx.baseUrlInput.value).toBe('https://api.openai.com/v1');
    expect(ctx.applyPreset).toHaveBeenLastCalledWith(openaiProvider, '');
  });

  it('占位提示随服务商更新（API Key），模型占位始终为通用提示', () => {
    const ctx = setup();
    ctx.buttonById('gemini').click();
    expect(ctx.apiKeyInput.placeholder).toBe('AIza…');
    expect(ctx.modelInput.placeholder).toBe('输入模型 ID');
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();

    ctx.buttonById('ollama').click();
    expect(ctx.apiKeyInput.placeholder).toBe('本地可留空');
    expect(ctx.modelInput.placeholder).toBe('输入模型 ID');
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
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

  it('配置状态区分缺字段、非法地址、缺 API Key 与已配置', () => {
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
    expect(ctx.configStatus.textContent).toBe('未配置：缺少 API Key');
    expect(ctx.configStatus.dataset.tone).toBe('warning');

    ctx.apiKeyInput.value = 'sk-test';
    ctx.controller.refresh();
    expect(ctx.configStatus.textContent).toBe('已配置');
    expect(ctx.configStatus.dataset.tone).toBe('success');
  });

  it('本地与私有网段服务留空 API Key 视为已配置', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'http://127.0.0.1:11434/v1';
    ctx.modelInput.value = 'qwen3:8b';
    ctx.controller.refresh();
    expect(ctx.configStatus.textContent).toBe('已配置');
    expect(ctx.configStatus.dataset.tone).toBe('success');

    ctx.baseUrlInput.value = 'http://192.168.1.10:1234/v1';
    ctx.controller.refresh();
    expect(ctx.configStatus.textContent).toBe('已配置');
    expect(ctx.configStatus.dataset.tone).toBe('success');

    ctx.baseUrlInput.value = 'https://api.deepseek.com';
    ctx.controller.refresh();
    expect(ctx.configStatus.textContent).toBe('未配置：缺少 API Key');
    expect(ctx.configStatus.dataset.tone).toBe('warning');
  });

  it('桌面端对会被 CSP 阻止的明文私网服务给出明确提示', () => {
    const target = window as unknown as {
      __TAURI__?: { core?: { invoke?: () => Promise<unknown> } };
    };
    target.__TAURI__ = { core: { invoke: async () => null } };
    try {
      const ctx = setup();
      ctx.baseUrlInput.value = 'http://192.168.1.10:1234/v1';
      ctx.modelInput.value = 'local-model';
      ctx.controller.refresh();
      expect(ctx.configStatus.textContent).toBe(
        '桌面端仅支持 HTTPS，或使用 localhost / 127.0.0.1 的本机 HTTP 服务；其他地址请启用 HTTPS',
      );
      expect(ctx.configStatus.dataset.tone).toBe('warning');

      ctx.baseUrlInput.value = 'http://localhost:1234/v1';
      ctx.controller.refresh();
      expect(ctx.configStatus.textContent).toBe('已配置');
    } finally {
      delete target.__TAURI__;
    }
  });

  it('原生密钥库已保存当前来源时留空输入框仍视为已配置', () => {
    const ctx = setup(true);
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.modelInput.value = 'gpt-test';
    ctx.controller.refresh();
    expect(ctx.apiKeyInput.value).toBe('');
    expect(ctx.apiKeyInput.placeholder).toBe('已安全保存；输入新 Key 可替换');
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

  it('点击获取模型：调用 fetchModels、禁用两个按钮并展示结果', async () => {
    const pending = deferred<string[]>();
    const ctx = setup();
    ctx.fetchModels.mockReturnValueOnce(pending.promise);
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.apiKeyInput.value = 'sk-test';

    ctx.fetchModelsButton.click();
    expect(ctx.fetchModels).toHaveBeenCalledWith({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      signal: expect.any(AbortSignal),
      timeoutMs: 20000,
    });
    expect(ctx.testButton.disabled).toBe(true);
    expect(ctx.fetchModelsButton.disabled).toBe(true);
    expect(ctx.fetchModelsButton.textContent).toBe('获取中…');
    expect(ctx.testStatus.textContent).toBe('正在获取模型…');
    expect(ctx.testStatus.dataset.tone).toBe('info');

    pending.resolve(['m1', 'm2']);
    await flush();
    expect(ctx.testButton.disabled).toBe(false);
    expect(ctx.fetchModelsButton.disabled).toBe(false);
    expect(ctx.fetchModelsButton.textContent).toBe('获取模型');
    expect(ctx.testStatus.textContent).toBe('已获取 2 个模型');
    expect(ctx.testStatus.dataset.tone).toBe('success');
    expect(ctx.onModelOptionsChange).toHaveBeenCalledWith(['m1', 'm2']);
    expect(ctx.onModelsFetched).toHaveBeenCalledWith(['m1', 'm2']);
    const changeOrder = ctx.onModelOptionsChange.mock.invocationCallOrder[0] ?? 0;
    const fetchedOrder = ctx.onModelsFetched.mock.invocationCallOrder[0] ?? 0;
    expect(fetchedOrder).toBeGreaterThan(changeOrder);
  });

  it('API 地址为空时点击获取模型只提示错误', () => {
    const ctx = setup();
    ctx.baseUrlInput.value = '   ';
    ctx.fetchModelsButton.click();
    expect(ctx.fetchModels).not.toHaveBeenCalled();
    expect(ctx.testStatus.textContent).toBe('请先填写 API 地址');
    expect(ctx.testStatus.dataset.tone).toBe('error');
    expect(ctx.fetchModelsButton.disabled).toBe(false);
  });

  it('获取模型失败时展示错误文案并恢复按钮', async () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.fetchModels.mockRejectedValueOnce(new TranslationError('auth', 'bad key'));
    ctx.fetchModelsButton.click();
    await flush();
    expect(ctx.testStatus.textContent).toContain('API Key');
    expect(ctx.testStatus.dataset.tone).toBe('error');
    expect(ctx.testButton.disabled).toBe(false);
    expect(ctx.fetchModelsButton.disabled).toBe(false);
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
    expect(ctx.onModelsFetched).not.toHaveBeenCalled();
  });

  it('刷新保留已获取模型，地址变化或 reset 时清空', async () => {
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.fetchModelsButton.click();
    await flush();
    expect(ctx.onModelOptionsChange).toHaveBeenLastCalledWith(['m1', 'm2']);
    ctx.onModelOptionsChange.mockClear();

    ctx.apiKeyInput.value = 'sk-other';
    ctx.modelInput.value = 'm2';
    ctx.controller.refresh();
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();

    ctx.baseUrlInput.value = 'https://other.example.com/v1';
    ctx.controller.refresh();
    expect(ctx.onModelOptionsChange).toHaveBeenCalledWith([]);
    ctx.onModelOptionsChange.mockClear();
    ctx.controller.refresh();
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();

    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.controller.refresh();
    ctx.fetchModelsButton.click();
    await flush();
    ctx.onModelOptionsChange.mockClear();
    ctx.controller.reset();
    expect(ctx.onModelOptionsChange).toHaveBeenCalledWith([]);
  });

  it('关闭设置会中止获取模型并忽略迟到结果', async () => {
    const pending = deferred<string[]>();
    let signal: AbortSignal | undefined;
    const ctx = setup();
    ctx.baseUrlInput.value = 'https://api.example.com/v1';
    ctx.fetchModels.mockImplementationOnce(
      (options: FetchModelsOptions) =>
        new Promise<string[]>((resolve, reject) => {
          signal = options.signal;
          options.signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
          pending.promise.then(resolve);
        }),
    );
    ctx.fetchModelsButton.click();
    ctx.dialog.dispatchEvent(new Event('close'));

    expect(signal?.aborted).toBe(true);
    expect(ctx.fetchModelsButton.disabled).toBe(false);
    expect(ctx.fetchModelsButton.textContent).toBe('获取模型');
    pending.resolve(['m1', 'm2']);
    await flush();
    expect(ctx.testStatus.textContent).toBe('');
    expect(ctx.onModelOptionsChange).not.toHaveBeenCalled();
    expect(ctx.onModelsFetched).not.toHaveBeenCalled();
  });
});
