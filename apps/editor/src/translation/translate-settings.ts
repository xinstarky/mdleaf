import { t } from '../shared/i18n.js';
import {
  CUSTOM_PROVIDER_ID,
  chatCompletionsUrl,
  describeTranslationError,
  findProviderByBaseUrl,
  findProviderById,
  isLocalTranslationEndpoint,
  listModels,
  normalizeTranslationBaseUrl,
  type TranslationConfig,
  type TranslationProvider,
  translateMarkdown,
} from './translation.js';

interface TranslateSettingsElements {
  presetButtons: HTMLButtonElement[];
  websiteRow: HTMLElement;
  websiteLink: HTMLAnchorElement;
  baseUrlInput: HTMLInputElement;
  modelInput: HTMLInputElement;
  apiKeyInput: HTMLInputElement;
  apiKeyToggle: HTMLButtonElement;
  configStatus: HTMLElement;
  testButton: HTMLButtonElement;
  fetchModelsButton: HTMLButtonElement;
  testStatus: HTMLElement;
  dialog: HTMLDialogElement;
}

export interface TranslateTestOptions {
  config: TranslationConfig;
  targetLanguage: string;
  text: string;
  signal: AbortSignal;
  timeoutMs: number;
}

export interface FetchModelsOptions {
  baseUrl: string;
  apiKey: string;
  apiKeyStored?: boolean;
  signal: AbortSignal;
  timeoutMs: number;
}

export interface TranslateSettingsOptions {
  elements: TranslateSettingsElements;
  /** 把服务商预设写入设置并持久化；输入框已由控制器同步。 */
  applyPreset: (provider: TranslationProvider, model: string) => void;
  /** 持久化「自定义接口」选择（translateProvider='custom' 与当前地址/模型）。 */
  applyCustom: (baseUrl: string, model: string) => void;
  /** 读取设置中保存的预设 id（内置 provider id、'custom' 或空字符串）。 */
  getProviderId: () => string;
  /** 当前默认目标语言。 */
  getTarget: () => string;
  /** 桌面端当前来源是否已有原生密钥库保存的 API Key */
  hasStoredApiKey?: () => boolean;
  /** 模型选项变化时回调（清空或获取到新列表时）。 */
  onModelOptionsChange?: (models: readonly string[]) => void;
  /** 成功获取模型并同步模型选项后回调，供宿主打开下拉框。 */
  onModelsFetched?: (models: readonly string[]) => void;
  /** 打开当前服务商的官网或 API 控制台。 */
  openWebsite?: (url: string) => void;
  fetchModels?: (options: FetchModelsOptions) => Promise<string[]>;
  translate?: (options: TranslateTestOptions) => Promise<string>;
}

export interface TranslateSettingsController {
  /** 重新同步预设激活态、API Key 显隐与配置状态。 */
  refresh(): void;
  /** 恢复默认设置时调用：中止测试、清空结果并还原 API Key 显隐。 */
  reset(): void;
}

const TEST_TIMEOUT_MS = 20_000;

function readConfig(
  elements: TranslateSettingsElements,
  options: TranslateSettingsOptions,
): TranslationConfig {
  return {
    baseUrl: elements.baseUrlInput.value,
    apiKey: elements.apiKeyInput.value,
    model: elements.modelInput.value,
    ...(options.hasStoredApiKey?.() === true ? { apiKeyStored: true } : {}),
  };
}

function endpointIssue(value: string): string | null {
  try {
    chatCompletionsUrl(value);
    return null;
  } catch (error) {
    return describeTranslationError(error);
  }
}

export function createTranslateSettings(
  options: TranslateSettingsOptions,
): TranslateSettingsController {
  const { elements } = options;
  let aborter: AbortController | null = null;
  let opId = 0;
  let busy: 'test' | 'models' | null = null;
  let fetchedModels: readonly string[] = [];
  let fetchedBaseUrl = '';

  function syncProviderWebsite(provider: TranslationProvider | undefined): void {
    const websiteUrl = provider?.websiteUrl ?? '';
    elements.websiteRow.hidden = websiteUrl === '';
    if (websiteUrl === '') {
      elements.websiteLink.removeAttribute('href');
      elements.websiteLink.removeAttribute('title');
      elements.websiteLink.textContent = '';
      return;
    }
    elements.websiteLink.href = websiteUrl;
    elements.websiteLink.title = websiteUrl;
    elements.websiteLink.textContent = t('打开 {provider} 官网 ↗', {
      provider: t(provider?.label ?? ''),
    });
  }

  const runTest =
    options.translate ?? ((testOptions: TranslateTestOptions) => translateMarkdown(testOptions));
  const fetchModelsImpl =
    options.fetchModels ??
    ((fetchOptions: FetchModelsOptions) =>
      listModels({
        baseUrl: fetchOptions.baseUrl,
        apiKey: fetchOptions.apiKey,
        apiKeyStored: fetchOptions.apiKeyStored,
        signal: fetchOptions.signal,
        timeoutMs: fetchOptions.timeoutMs,
      }));

  function syncPresets(): void {
    const provider = findProviderByBaseUrl(elements.baseUrlInput.value);
    const isCustom =
      provider === undefined &&
      (elements.baseUrlInput.value.trim() !== '' || options.getProviderId() === CUSTOM_PROVIDER_ID);
    const activeId =
      provider !== undefined ? provider.id : isCustom ? CUSTOM_PROVIDER_ID : undefined;
    for (const button of elements.presetButtons) {
      const active = activeId !== undefined && activeId === button.dataset.translatePreset;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    elements.apiKeyInput.placeholder =
      elements.apiKeyInput.value === '' && options.hasStoredApiKey?.() === true
        ? t('已安全保存；输入新 Key 可替换')
        : t(provider?.keyPlaceholder ?? 'sk-…');
    elements.modelInput.placeholder = t('输入模型 ID');
    syncProviderWebsite(provider);
    if (
      fetchedBaseUrl !== '' &&
      normalizeTranslationBaseUrl(elements.baseUrlInput.value) !== fetchedBaseUrl
    ) {
      fetchedModels = [];
      fetchedBaseUrl = '';
      options.onModelOptionsChange?.([]);
    }
  }

  function syncKeyToggle(): void {
    const hidden = elements.apiKeyInput.type === 'password';
    elements.apiKeyToggle.textContent = t(hidden ? '显示' : '隐藏');
    elements.apiKeyToggle.setAttribute('aria-label', t(hidden ? '显示 API Key' : '隐藏 API Key'));
    elements.apiKeyToggle.setAttribute('aria-pressed', String(!hidden));
  }

  function syncConfigStatus(): void {
    const baseUrl = elements.baseUrlInput.value.trim();
    const model = elements.modelInput.value.trim();
    const apiKey = elements.apiKeyInput.value.trim();
    const missing: string[] = [];
    if (baseUrl === '') missing.push(t('API 地址'));
    if (model === '') missing.push(t('模型'));
    if (missing.length > 0) {
      elements.configStatus.textContent = t('未配置：缺少 {fields}', {
        fields: missing.join(t('、')),
      });
      elements.configStatus.dataset.tone = 'warning';
      return;
    }
    const issue = endpointIssue(baseUrl);
    if (issue !== null) {
      elements.configStatus.textContent = issue;
      elements.configStatus.dataset.tone = 'warning';
      return;
    }
    if (
      apiKey === '' &&
      options.hasStoredApiKey?.() !== true &&
      !isLocalTranslationEndpoint(baseUrl)
    ) {
      elements.configStatus.textContent = t('未配置：缺少 {fields}', {
        fields: t('API Key'),
      });
      elements.configStatus.dataset.tone = 'warning';
      return;
    }
    elements.configStatus.textContent = t('已配置');
    elements.configStatus.dataset.tone = 'success';
  }

  function refresh(): void {
    syncPresets();
    syncKeyToggle();
    syncConfigStatus();
  }

  function setBusy(kind: 'test' | 'models' | null): void {
    busy = kind;
    const active = kind !== null;
    elements.testButton.disabled = active;
    elements.fetchModelsButton.disabled = active;
    elements.testButton.textContent = t(kind === 'test' ? '测试中…' : '测试连接');
    elements.fetchModelsButton.textContent = t(kind === 'models' ? '获取中…' : '获取模型');
  }

  function setTestStatus(message: string, tone: 'info' | 'success' | 'error'): void {
    elements.testStatus.textContent = message;
    elements.testStatus.dataset.tone = tone;
    elements.testStatus.hidden = message === '';
  }

  function cancelOperation(): void {
    opId += 1;
    if (aborter !== null) {
      aborter.abort();
      aborter = null;
    }
    if (busy !== null) setBusy(null);
  }

  function runConnectionTest(): void {
    cancelOperation();
    const id = opId;
    const controller = new AbortController();
    aborter = controller;
    setBusy('test');
    setTestStatus(t('正在测试连接…'), 'info');

    void runTest({
      config: readConfig(elements, options),
      targetLanguage: options.getTarget(),
      text: 'Hello',
      signal: controller.signal,
      timeoutMs: TEST_TIMEOUT_MS,
    }).then(
      () => {
        if (id !== opId) return;
        aborter = null;
        setBusy(null);
        setTestStatus(t('连接成功，翻译服务可用'), 'success');
      },
      (error: unknown) => {
        if (id !== opId) return;
        aborter = null;
        if (controller.signal.aborted) return;
        setBusy(null);
        setTestStatus(describeTranslationError(error), 'error');
      },
    );
  }

  function runFetchModels(): void {
    cancelOperation();
    const baseUrl = elements.baseUrlInput.value.trim();
    if (baseUrl === '') {
      setTestStatus(t('请先填写 API 地址'), 'error');
      return;
    }
    const id = opId;
    const controller = new AbortController();
    aborter = controller;
    setBusy('models');
    setTestStatus(t('正在获取模型…'), 'info');

    void fetchModelsImpl({
      baseUrl,
      apiKey: elements.apiKeyInput.value,
      signal: controller.signal,
      timeoutMs: TEST_TIMEOUT_MS,
      ...(options.hasStoredApiKey?.() === true ? { apiKeyStored: true } : {}),
    }).then(
      (models) => {
        if (id !== opId) return;
        aborter = null;
        setBusy(null);
        fetchedModels = [...models];
        fetchedBaseUrl = normalizeTranslationBaseUrl(baseUrl);
        options.onModelOptionsChange?.(fetchedModels);
        setTestStatus(t('已获取 {count} 个模型', { count: String(models.length) }), 'success');
        options.onModelsFetched?.(fetchedModels);
      },
      (error: unknown) => {
        if (id !== opId) return;
        aborter = null;
        if (controller.signal.aborted) return;
        setBusy(null);
        setTestStatus(describeTranslationError(error), 'error');
      },
    );
  }

  for (const button of elements.presetButtons) {
    button.addEventListener('click', () => {
      const presetId = button.dataset.translatePreset ?? '';
      const provider = findProviderById(presetId);
      if (provider !== undefined) {
        const previousBaseUrl = normalizeTranslationBaseUrl(elements.baseUrlInput.value);
        const nextBaseUrl = normalizeTranslationBaseUrl(provider.baseUrl);
        elements.baseUrlInput.value = provider.baseUrl;
        if (previousBaseUrl !== nextBaseUrl) {
          elements.modelInput.value = '';
          // 从一个已配置的服务商切到另一个：旧服务商的 Key 不能继续发给新端点
          if (previousBaseUrl !== '') elements.apiKeyInput.value = '';
        }
        options.applyPreset(provider, elements.modelInput.value);
        refresh();
        return;
      }
      if (presetId !== CUSTOM_PROVIDER_ID) return;
      // 从内置预设切到自定义时清空预设地址与模型，避免误用内置端点
      if (findProviderByBaseUrl(elements.baseUrlInput.value) !== undefined) {
        elements.baseUrlInput.value = '';
        elements.modelInput.value = '';
      }
      options.applyCustom(elements.baseUrlInput.value, elements.modelInput.value);
      elements.baseUrlInput.focus();
      refresh();
    });
  }

  elements.apiKeyToggle.addEventListener('click', () => {
    elements.apiKeyInput.type = elements.apiKeyInput.type === 'password' ? 'text' : 'password';
    syncKeyToggle();
  });

  elements.testButton.addEventListener('click', () => {
    runConnectionTest();
  });

  elements.fetchModelsButton.addEventListener('click', () => {
    runFetchModels();
  });

  elements.websiteLink.addEventListener('click', (event) => {
    const provider = findProviderByBaseUrl(elements.baseUrlInput.value);
    if (provider === undefined) return;
    event.preventDefault();
    options.openWebsite?.(provider.websiteUrl);
  });

  elements.dialog.addEventListener('close', () => {
    cancelOperation();
    setTestStatus('', 'info');
  });

  return {
    refresh,
    reset(): void {
      cancelOperation();
      setTestStatus('', 'info');
      elements.apiKeyInput.type = 'password';
      syncKeyToggle();
      fetchedModels = [];
      fetchedBaseUrl = '';
      options.onModelOptionsChange?.([]);
      refresh();
    },
  };
}
