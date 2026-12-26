import { desktopFetch, inDesktop } from '../app/bridge.js';
import { errorMessage, isAbortError } from '../shared/errors.js';
import { t } from '../shared/i18n.js';

export const COMMON_LANGUAGES = [
  '中文',
  'English',
  '日本語',
  '한국어',
  'Français',
  'Deutsch',
  'Español',
  'Русский',
] as const;

export type ProviderCategory = 'cn' | 'global' | 'local';

/** 「自定义接口」预设标识：不进入内置服务商目录，可连接任意 OpenAI 兼容端点。 */
export const CUSTOM_PROVIDER_ID = 'custom' as const;

export interface TranslationProvider {
  id:
    | 'deepseek'
    | 'qwen'
    | 'kimi'
    | 'glm'
    | 'ark'
    | 'qianfan'
    | 'hunyuan'
    | 'siliconflow'
    | 'openai'
    | 'gemini'
    | 'openrouter'
    | 'ollama'
    | 'lmstudio';
  /** 卡片名称（中文原文，可经 i18n 翻译）。 */
  label: string;
  category: ProviderCategory;
  /** OpenAI 兼容根路径（不含 /chat/completions）。 */
  baseUrl: string;
  /** API Key 输入框占位提示。 */
  keyPlaceholder: string;
  /** 服务商官网或 API 控制台，用于设置页快速打开。 */
  websiteUrl: string;
}

export const TRANSLATION_PROVIDERS: readonly TranslationProvider[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    category: 'cn',
    baseUrl: 'https://api.deepseek.com',
    keyPlaceholder: 'sk-…',
    websiteUrl: 'https://platform.deepseek.com/',
  },
  {
    id: 'qwen',
    label: '通义千问',
    category: 'cn',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyPlaceholder: 'sk-…',
    websiteUrl: 'https://bailian.console.aliyun.com/',
  },
  {
    id: 'kimi',
    label: 'Kimi',
    category: 'cn',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyPlaceholder: 'sk-…',
    websiteUrl: 'https://platform.moonshot.cn/',
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    category: 'cn',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyPlaceholder: 'id.secret',
    websiteUrl: 'https://open.bigmodel.cn/',
  },
  {
    id: 'ark',
    label: '火山方舟',
    category: 'cn',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyPlaceholder: 'API Key',
    websiteUrl: 'https://console.volcengine.com/ark',
  },
  {
    id: 'qianfan',
    label: '百度千帆',
    category: 'cn',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    keyPlaceholder: 'API Key',
    websiteUrl: 'https://console.bce.baidu.com/qianfan/overview',
  },
  {
    id: 'hunyuan',
    label: '腾讯混元',
    category: 'cn',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    keyPlaceholder: 'API Key',
    websiteUrl: 'https://console.cloud.tencent.com/hunyuan',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    category: 'cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyPlaceholder: 'sk-…',
    websiteUrl: 'https://cloud.siliconflow.cn/',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    category: 'global',
    baseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-…',
    websiteUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    category: 'global',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    keyPlaceholder: 'AIza…',
    websiteUrl: 'https://aistudio.google.com/app/apikey',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    category: 'global',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-…',
    websiteUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    category: 'local',
    baseUrl: 'http://127.0.0.1:11434/v1',
    keyPlaceholder: '本地可留空',
    websiteUrl: 'https://ollama.com/',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    category: 'local',
    baseUrl: 'http://127.0.0.1:1234/v1',
    keyPlaceholder: '本地可留空',
    websiteUrl: 'https://lmstudio.ai/',
  },
] as const;

export function findProviderById(id: string): TranslationProvider | undefined {
  return TRANSLATION_PROVIDERS.find((provider) => provider.id === id);
}

/** 规范化 API 地址用于服务商匹配：去空白、末尾 `/` 与 `/chat/completions`，忽略大小写。 */
export function normalizeTranslationBaseUrl(value: string): string {
  let normalized = value.trim().replace(/\/+$/u, '');
  if (/\/chat\/completions$/iu.test(normalized)) {
    normalized = normalized.slice(0, -'/chat/completions'.length).replace(/\/+$/u, '');
  }
  return normalized.toLowerCase();
}

export function findProviderByBaseUrl(baseUrl: string): TranslationProvider | undefined {
  const normalized = normalizeTranslationBaseUrl(baseUrl);
  if (normalized === '') return undefined;
  return TRANSLATION_PROVIDERS.find(
    (provider) => normalizeTranslationBaseUrl(provider.baseUrl) === normalized,
  );
}

const DEFAULT_TRANSLATION_TIMEOUT_MS = 120_000;
export interface TranslationConfig {
  baseUrl: string;
  apiKey: string;
  /** 桌面端已由原生密钥库持有当前来源的 Key，渲染进程不保留明文 */
  apiKeyStored?: boolean;
  model: string;
  glossary?: string;
}

export interface GlossaryTerm {
  source: string;
  target: string;
}

export const NATIVE_STORED_API_KEY_HEADER = 'X-Mdleaf-Stored-Key';

function applyAuthorization(
  headers: Record<string, string>,
  config: { apiKey: string; apiKeyStored?: boolean | undefined },
): void {
  const apiKey = config.apiKey.trim();
  if (apiKey !== '') headers.Authorization = `Bearer ${apiKey}`;
  else if (config.apiKeyStored === true) headers[NATIVE_STORED_API_KEY_HEADER] = '1';
}

/**
 * 解析术语表：每行一条 `原文=译文`；空行与 `#` 注释忽略，
 * 没有 `=` 或任一侧为空的行忽略，重复的原文由后一条覆盖。
 */
export function parseGlossary(text: string | undefined): GlossaryTerm[] {
  if (text === undefined || text === '') return [];
  const terms = new Map<string, string>();
  for (const rawLine of text.split(/\r\n|\r|\n/u)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const source = line.slice(0, separator).trim();
    const target = line.slice(separator + 1).trim();
    if (source === '' || target === '') continue;
    terms.set(source, target);
  }
  return [...terms].map(([source, target]) => ({ source, target }));
}

export type TranslationErrorCode =
  | 'missing-config'
  | 'invalid-url'
  | 'unsupported-endpoint'
  | 'http'
  | 'auth'
  | 'rate-limit'
  | 'network'
  | 'empty'
  | 'empty-models'
  | 'truncated'
  | 'invalid-response'
  | 'timeout'
  | 'aborted'
  | 'unknown';

export class TranslationError extends Error {
  readonly code: TranslationErrorCode;
  readonly status: number | undefined;
  readonly detail: string | undefined;

  constructor(
    code: TranslationErrorCode,
    message: string,
    options: { status?: number; detail?: string } = {},
  ) {
    super(message);
    this.name = 'TranslationError';
    this.code = code;
    this.status = options.status;
    this.detail = options.detail;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchLike = (input, init) =>
  inDesktop() ? desktopFetch(input, init) : fetch(input, init);

export function effectiveTargetLanguage(preferred: string, ui: 'zh' | 'en'): string {
  const trimmed = preferred.trim();
  if (trimmed !== '') return trimmed;
  return ui === 'en' ? '中文' : 'English';
}

export type TranslationMissingField = 'baseUrl' | 'model' | 'apiKey';

/** 本地/局域网端点不需要 API Key（Ollama、LM Studio、本机与私有网段）。 */
export function isLocalTranslationEndpoint(baseUrl: string): boolean {
  const provider = findProviderByBaseUrl(baseUrl);
  if (provider?.category === 'local') return true;
  let hostname: string;
  try {
    hostname = new URL(baseUrl.trim()).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (hostname === '') return false;
  const bare =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (bare === 'localhost' || bare.endsWith('.localhost') || bare.endsWith('.local')) return true;
  if (bare === '0.0.0.0' || bare === '::1') return true;
  if (bare.startsWith('127.')) return true;
  if (bare.startsWith('10.') || bare.startsWith('192.168.')) return true;
  if (/^172\.(?:1[6-9]|2\d|3[01])\./u.test(bare)) return true;
  if (/^f[cd][0-9a-f]{0,2}:/u.test(bare)) return true;
  if (/^fe80[0-9a-f]{0,3}:/u.test(bare)) return true;
  return false;
}

/** 按 baseUrl、model、apiKey 顺序返回缺失字段。空 baseUrl 时不把 apiKey 列入缺失字段。 */
export function translationMissingFields(config: TranslationConfig): TranslationMissingField[] {
  const baseUrl = config.baseUrl.trim();
  const model = config.model.trim();
  const apiKey = config.apiKey.trim();
  const missing: TranslationMissingField[] = [];
  if (baseUrl === '') missing.push('baseUrl');
  if (model === '') missing.push('model');
  if (
    baseUrl !== '' &&
    apiKey === '' &&
    config.apiKeyStored !== true &&
    !isLocalTranslationEndpoint(baseUrl)
  ) {
    missing.push('apiKey');
  }
  return missing;
}

export function translationMissingFieldLabel(field: TranslationMissingField): string {
  switch (field) {
    case 'baseUrl':
      return t('API 地址');
    case 'model':
      return t('模型');
    case 'apiKey':
      return t('API Key');
  }
}

export function translationConfigured(config: TranslationConfig): boolean {
  return translationMissingFields(config).length === 0;
}

/** 与服务端密钥库一致：仅保留 scheme、主机与小写规范化，省略默认端口。 */
export function translationEndpointOrigin(baseUrl: string): string {
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin.toLowerCase();
  } catch {
    return '';
  }
}

function ensureDesktopTransport(url: URL): void {
  if (!inDesktop() || url.protocol !== 'http:') return;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') return;
  throw new TranslationError(
    'unsupported-endpoint',
    'Desktop HTTP endpoints must use localhost or 127.0.0.1; use HTTPS for other hosts',
  );
}

/** 允许用户填 `https://host/v1` 或完整的 `https://host/v1/chat/completions`。 */
export function chatCompletionsUrl(baseUrl: string): string {
  const raw = baseUrl.trim();
  if (raw === '') {
    throw new TranslationError('missing-config', 'Translation API base URL is required');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TranslationError('invalid-url', 'Translation API base URL is invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TranslationError('invalid-url', 'Only http and https endpoints are supported');
  }
  ensureDesktopTransport(url);
  const path = url.pathname.replace(/\/+$/u, '');
  if (!path.endsWith('/chat/completions')) {
    url.pathname = path === '' ? '/chat/completions' : `${path}/chat/completions`;
  } else {
    url.pathname = path;
  }
  url.hash = '';
  return url.toString();
}

/** 允许用户填 `https://host/v1` 或完整的 `https://host/v1/chat/completions`，返回同根路径下的 `/models`。 */
export function modelsUrl(baseUrl: string): string {
  const raw = baseUrl.trim();
  if (raw === '') {
    throw new TranslationError('missing-config', 'Translation API base URL is required');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TranslationError('invalid-url', 'Translation API base URL is invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TranslationError('invalid-url', 'Only http and https endpoints are supported');
  }
  ensureDesktopTransport(url);
  let path = url.pathname.replace(/\/+$/u, '');
  if (path.endsWith('/chat/completions')) {
    path = path.slice(0, -'/chat/completions'.length).replace(/\/+$/u, '');
  }
  url.pathname = path === '' ? '/models' : `${path}/models`;
  url.hash = '';
  return url.toString();
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function buildTranslationMessages(
  text: string,
  targetLanguage: string,
  glossary?: string,
): ChatMessage[] {
  const base = [
    `You are a professional translator. Translate the user's Markdown document into ${targetLanguage}.`,
    'Output only the translated Markdown. Do not wrap the whole answer in a code fence and do not add explanations.',
    'Preserve all Markdown syntax and structure exactly: headings, lists, tables, blockquotes, task lists, emphasis, links, images, HTML tags, footnotes, math ($...$ and $$...$$), Mermaid blocks, and YAML frontmatter.',
    'Do not translate: code blocks, inline code, URLs, image paths, link targets, HTML attributes, math expressions, Mermaid source, or YAML frontmatter keys.',
    'Keep the original line structure where possible. If the content is already in the target language, return it unchanged.',
  ].join('\n');
  const terms = parseGlossary(glossary);
  const system =
    terms.length === 0
      ? base
      : `${base}\n\nAlways use these glossary translations for the specified terms:\n${terms
          .map((term) => `- ${term.source} => ${term.target}`)
          .join('\n')}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: text },
  ];
}

/** 有些模型会把整篇译文包在 ```markdown 围栏里；只剥掉包住全文的那层。 */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:markdown|md)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(trimmed);
  if (fenced !== null) return fenced[1] ?? '';
  return text.replace(/^(?:[ \t]*\r?\n)+/u, '').replace(/\s+$/u, '');
}

export interface TranslateMarkdownOptions {
  config: TranslationConfig;
  targetLanguage: string;
  text: string;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ChatCompletionOptions {
  config: TranslationConfig;
  messages: ChatMessage[];
  temperature?: number;
  /** 服务商/模型对应的思考字段；由模型能力配置统一生成 */
  reasoning?: ChatReasoningOptions;
  fetchImpl?: FetchLike | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
}

export interface ChatReasoningOptions {
  fields: Record<string, unknown>;
  omitTemperature?: boolean;
}

export interface ChatStreamOptions extends ChatCompletionOptions {
  onDelta: (delta: string) => void;
}

const DEFAULT_TEMPERATURE = 0.2;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function extractApiError(body: unknown): string {
  const record = asRecord(body);
  if (record === null) return '';
  const error = asRecord(record.error);
  const message = error?.message ?? record.message;
  if (typeof message !== 'string') return '';
  return message.replace(/\s+/gu, ' ').trim().slice(0, 160);
}

function extractContent(body: unknown): { content: string; finishReason: string } {
  const record = asRecord(body);
  const choices = record?.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new TranslationError('invalid-response', 'Translation response has no choices');
  }
  const first = asRecord(choices[0]);
  const message = asRecord(first?.message);
  let content = message?.content;
  if (Array.isArray(content)) {
    content = content
      .map((part) => {
        if (typeof part === 'string') return part;
        const text = asRecord(part)?.text;
        return typeof text === 'string' ? text : '';
      })
      .join('');
  }
  if (typeof content !== 'string') {
    throw new TranslationError('invalid-response', 'Translation response has no message content');
  }
  const finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : '';
  return { content, finishReason };
}

function chatRequestBody(
  model: string,
  messages: ChatMessage[],
  temperature: number,
  stream: boolean,
  reasoning: ChatReasoningOptions | undefined,
): Record<string, unknown> {
  return {
    model,
    messages,
    ...(reasoning?.omitTemperature === true ? {} : { temperature }),
    ...(reasoning?.fields ?? {}),
    stream,
  };
}

export async function chatCompletion(options: ChatCompletionOptions): Promise<string> {
  const {
    config,
    messages,
    temperature = DEFAULT_TEMPERATURE,
    reasoning,
    signal,
    timeoutMs = DEFAULT_TRANSLATION_TIMEOUT_MS,
  } = options;
  const baseUrl = config.baseUrl.trim();
  const model = config.model.trim();
  if (baseUrl === '' || model === '') {
    throw new TranslationError('missing-config', 'Translation API base URL and model are required');
  }

  const endpoint = chatCompletionsUrl(baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  applyAuthorization(headers, config);
  const fetchImpl = options.fetchImpl ?? defaultFetch;

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = (): void => controller.abort();
  if (signal !== undefined) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  try {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(chatRequestBody(model, messages, temperature, false, reasoning)),
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new TranslationError('timeout', 'Translation request timed out');
      }
      if (signal?.aborted === true || isAbortError(error)) {
        throw new TranslationError('aborted', 'Translation request was cancelled');
      }
      throw new TranslationError('network', 'Could not reach the translation service');
    }

    let raw: string;
    try {
      raw = await response.text();
    } catch (error) {
      if (timedOut) {
        throw new TranslationError('timeout', 'Translation request timed out');
      }
      if (signal?.aborted === true || isAbortError(error)) {
        throw new TranslationError('aborted', 'Translation request was cancelled');
      }
      throw new TranslationError('network', 'Could not read the translation response');
    }
    if (!response.ok) {
      let detail = '';
      try {
        detail = extractApiError(JSON.parse(raw));
      } catch {
        /* 非 JSON 错误体只保留状态码 */
      }
      if (response.status === 401 || response.status === 403) {
        throw new TranslationError('auth', 'Translation service rejected the API key', {
          status: response.status,
          detail,
        });
      }
      if (response.status === 429) {
        throw new TranslationError('rate-limit', 'Translation service rate limit exceeded', {
          status: response.status,
          detail,
        });
      }
      throw new TranslationError('http', `Translation service returned HTTP ${response.status}`, {
        status: response.status,
        detail,
      });
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new TranslationError('invalid-response', 'Translation response is not valid JSON');
    }
    const { content, finishReason } = extractContent(body);
    if (finishReason === 'length') {
      throw new TranslationError('truncated', 'Translation was truncated at the output limit');
    }
    const cleaned = stripCodeFence(content);
    if (cleaned.trim() === '') {
      throw new TranslationError('empty', 'Translation service returned empty content');
    }
    return cleaned;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

const DEFAULT_LIST_MODELS_TIMEOUT_MS = 20_000;

function extractDeltaChunk(body: unknown): { delta: string; finishReason: string } {
  const record = asRecord(body);
  const choices = record?.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return { delta: '', finishReason: '' };
  }
  const first = asRecord(choices[0]);
  const delta = asRecord(first?.delta);
  let content = delta?.content;
  if (Array.isArray(content)) {
    content = content
      .map((part) => {
        if (typeof part === 'string') return part;
        const text = asRecord(part)?.text;
        return typeof text === 'string' ? text : '';
      })
      .join('');
  }
  const text = typeof content === 'string' ? content : '';
  const finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : '';
  return { delta: text, finishReason };
}

export async function streamChatCompletion(options: ChatStreamOptions): Promise<string> {
  const {
    config,
    messages,
    temperature = DEFAULT_TEMPERATURE,
    reasoning,
    onDelta,
    signal,
    timeoutMs = DEFAULT_TRANSLATION_TIMEOUT_MS,
  } = options;
  const baseUrl = config.baseUrl.trim();
  const model = config.model.trim();
  if (baseUrl === '' || model === '') {
    throw new TranslationError('missing-config', 'Translation API base URL and model are required');
  }

  const endpoint = chatCompletionsUrl(baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  applyAuthorization(headers, config);
  const fetchImpl = options.fetchImpl ?? defaultFetch;

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = (): void => controller.abort();
  if (signal !== undefined) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  const mapAbort = (error: unknown): TranslationError | null => {
    if (error instanceof TranslationError) return error;
    if (timedOut) return new TranslationError('timeout', 'Translation request timed out');
    if (signal?.aborted === true || isAbortError(error)) {
      return new TranslationError('aborted', 'Translation request was cancelled');
    }
    return null;
  };

  const readText = async (target: Response): Promise<string> => {
    try {
      return await target.text();
    } catch (error) {
      const mapped = mapAbort(error);
      if (mapped !== null) throw mapped;
      throw new TranslationError('network', 'Could not reach the translation service');
    }
  };

  try {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(chatRequestBody(model, messages, temperature, true, reasoning)),
        signal: controller.signal,
      });
    } catch (error) {
      const mapped = mapAbort(error);
      if (mapped !== null) throw mapped;
      throw new TranslationError('network', 'Could not reach the translation service');
    }

    if (!response.ok) {
      const raw = await readText(response);
      let detail = '';
      try {
        detail = extractApiError(JSON.parse(raw));
      } catch {
        /* 非 JSON 错误体只保留状态码 */
      }
      if (response.status === 401 || response.status === 403) {
        throw new TranslationError('auth', 'Translation service rejected the API key', {
          status: response.status,
          detail,
        });
      }
      if (response.status === 429) {
        throw new TranslationError('rate-limit', 'Translation service rate limit exceeded', {
          status: response.status,
          detail,
        });
      }
      throw new TranslationError('http', `Translation service returned HTTP ${response.status}`, {
        status: response.status,
        detail,
      });
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('text/event-stream') || response.body === null) {
      const raw = await readText(response);
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new TranslationError('invalid-response', 'Translation response is not valid JSON');
      }
      const { content, finishReason } = extractContent(body);
      if (finishReason === 'length') {
        throw new TranslationError('truncated', 'Translation was truncated at the output limit');
      }
      const cleaned = stripCodeFence(content);
      if (cleaned.trim() === '') {
        throw new TranslationError('empty', 'Translation service returned empty content');
      }
      onDelta(cleaned);
      return cleaned;
    }

    let fullText = '';
    let finishReason = '';
    let streamDone = false;
    let lineBuffer = '';
    let pendingData: string[] = [];
    const decoder = new TextDecoder('utf-8');

    const dispatchEvent = (): boolean => {
      if (pendingData.length === 0) return false;
      const payload = pendingData.join('\n');
      pendingData = [];
      if (payload.trim() === '[DONE]') return true;
      if (payload.trim() === '') return false;
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload);
      } catch {
        return false;
      }
      const chunk = extractDeltaChunk(parsed);
      if (chunk.finishReason !== '') finishReason = chunk.finishReason;
      if (chunk.delta !== '') {
        fullText += chunk.delta;
        onDelta(chunk.delta);
      }
      return false;
    };

    const processLine = (rawLine: string): boolean => {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line === '') return dispatchEvent();
      if (line.startsWith(':')) return false;
      if (line.startsWith('data:')) {
        let value = line.slice(5);
        if (value.startsWith(' ')) value = value.slice(1);
        pendingData.push(value);
      }
      return false;
    };

    const feed = (text: string): boolean => {
      lineBuffer += text;
      for (;;) {
        const index = lineBuffer.indexOf('\n');
        if (index < 0) return false;
        const line = lineBuffer.slice(0, index);
        lineBuffer = lineBuffer.slice(index + 1);
        if (processLine(line)) return true;
      }
    };

    try {
      const reader = response.body.getReader();
      try {
        while (!streamDone) {
          if (timedOut) {
            throw new TranslationError('timeout', 'Translation request timed out');
          }
          if (signal?.aborted === true) {
            throw new TranslationError('aborted', 'Translation request was cancelled');
          }
          const result = await reader.read();
          if (result.done) {
            lineBuffer += decoder.decode();
            if (lineBuffer !== '') {
              const stopped = feed('\n');
              if (!stopped) dispatchEvent();
            } else {
              dispatchEvent();
            }
            break;
          }
          const chunkText = decoder.decode(result.value, { stream: true });
          if (feed(chunkText)) streamDone = true;
        }
      } finally {
        if (streamDone) {
          try {
            await reader.cancel();
          } catch {
            /* 忽略取消底层流的错误 */
          }
        }
      }
    } catch (error) {
      if (error instanceof TranslationError) throw error;
      const mapped = mapAbort(error);
      if (mapped !== null) throw mapped;
      throw new TranslationError('network', 'Could not reach the translation service');
    }

    if (finishReason === 'length') {
      throw new TranslationError('truncated', 'Translation was truncated at the output limit');
    }
    const cleaned = stripCodeFence(fullText);
    if (cleaned.trim() === '') {
      throw new TranslationError('empty', 'Translation service returned empty content');
    }
    return cleaned;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export interface ListModelsOptions {
  baseUrl: string;
  apiKey: string;
  apiKeyStored?: boolean | undefined;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function parseModelIds(body: unknown): string[] {
  const record = asRecord(body);
  if (record === null) return [];
  const data = Array.isArray(record.data) ? record.data : null;
  const models = Array.isArray(record.models) ? record.models : null;
  const source = data ?? models ?? [];
  const ids = new Set<string>();
  for (const entry of source) {
    let raw: unknown;
    if (typeof entry === 'string') {
      raw = entry;
    } else {
      const item = asRecord(entry);
      raw = item?.id;
      if (data === null) {
        const name = item?.name;
        if (typeof raw !== 'string' && typeof name === 'string') raw = name;
      }
    }
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (id !== '') ids.add(id);
  }
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export async function listModels(options: ListModelsOptions): Promise<string[]> {
  const endpoint = modelsUrl(options.baseUrl);
  const headers: Record<string, string> = { Accept: 'application/json' };
  applyAuthorization(headers, options);
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const { signal, timeoutMs = DEFAULT_LIST_MODELS_TIMEOUT_MS } = options;

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = (): void => controller.abort();
  if (signal !== undefined) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  try {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new TranslationError('timeout', 'Translation request timed out');
      }
      if (signal?.aborted === true || isAbortError(error)) {
        throw new TranslationError('aborted', 'Translation request was cancelled');
      }
      throw new TranslationError('network', 'Could not reach the translation service');
    }

    let raw: string;
    try {
      raw = await response.text();
    } catch (error) {
      if (timedOut) {
        throw new TranslationError('timeout', 'Translation request timed out');
      }
      if (signal?.aborted === true || isAbortError(error)) {
        throw new TranslationError('aborted', 'Translation request was cancelled');
      }
      throw new TranslationError('network', 'Could not read the translation response');
    }
    if (!response.ok) {
      let detail = '';
      try {
        detail = extractApiError(JSON.parse(raw));
      } catch {
        /* 非 JSON 错误体只保留状态码 */
      }
      if (response.status === 401 || response.status === 403) {
        throw new TranslationError('auth', 'Translation service rejected the API key', {
          status: response.status,
          detail,
        });
      }
      if (response.status === 429) {
        throw new TranslationError('rate-limit', 'Translation service rate limit exceeded', {
          status: response.status,
          detail,
        });
      }
      throw new TranslationError('http', `Translation service returned HTTP ${response.status}`, {
        status: response.status,
        detail,
      });
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new TranslationError('invalid-response', 'Model list response is not valid JSON');
    }
    const models = parseModelIds(body);
    if (models.length === 0) {
      throw new TranslationError('empty-models', 'Model list is empty');
    }
    return models;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function translateMarkdown(options: TranslateMarkdownOptions): Promise<string> {
  if (options.config.baseUrl.trim() === '' || options.config.model.trim() === '') {
    throw new TranslationError('missing-config', 'Translation API base URL and model are required');
  }
  const targetLanguage = options.targetLanguage.trim();
  if (targetLanguage === '') {
    throw new TranslationError('missing-config', 'Target language is required');
  }
  return chatCompletion({
    config: options.config,
    messages: buildTranslationMessages(options.text, targetLanguage, options.config.glossary),
    temperature: 0.2,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  });
}

export function describeTranslationError(error: unknown): string {
  if (error instanceof TranslationError) {
    switch (error.code) {
      case 'missing-config':
        return t('请先在设置中配置翻译服务（API 地址、模型与目标语言）');
      case 'invalid-url':
        return t('翻译 API 地址无效，仅支持 http:// 或 https://');
      case 'unsupported-endpoint':
        return t(
          '桌面端仅支持 HTTPS，或使用 localhost / 127.0.0.1 的本机 HTTP 服务；其他地址请启用 HTTPS',
        );
      case 'auth':
        return t('翻译服务鉴权失败，请检查 API Key');
      case 'rate-limit':
        return t('翻译服务请求过于频繁，请稍后重试');
      case 'http': {
        const status = String(error.status ?? '');
        const detail = error.detail ?? '';
        if (detail !== '') {
          return t('翻译服务返回错误（HTTP {status}）：{detail}', { status, detail });
        }
        return t('翻译服务返回错误（HTTP {status}）', { status });
      }
      case 'network':
        return t('无法连接翻译服务，请检查网络、API 地址或跨域（CORS）设置');
      case 'empty':
        return t('翻译服务返回了空译文');
      case 'empty-models':
        return t('未从服务获取到任何可用模型');
      case 'truncated':
        return t('译文过长被截断，请分段翻译或换用输出上限更大的模型');
      case 'invalid-response':
        return t('翻译服务返回了无法解析的结果');
      case 'timeout':
        return t('翻译请求超时，请稍后重试');
      case 'aborted':
        return t('已取消翻译');
      default:
        return t('翻译失败：{error}', { error: errorMessage(error) });
    }
  }
  return t('翻译失败：{error}', { error: errorMessage(error) });
}
