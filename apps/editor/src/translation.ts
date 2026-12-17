import { errorMessage } from './errors.js';
import { t } from './i18n.js';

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
  id: 'deepseek' | 'qwen' | 'kimi' | 'glm' | 'openai' | 'gemini' | 'openrouter' | 'ollama';
  /** 卡片名称（中文原文，可经 i18n 翻译）。 */
  label: string;
  category: ProviderCategory;
  /** OpenAI 兼容根路径（不含 /chat/completions）。 */
  baseUrl: string;
  /** 点击服务商时填入的模型。 */
  defaultModel: string;
  /** 推荐模型，下拉展示顺序按此排列。 */
  models: readonly string[];
  /** API Key 输入框占位提示。 */
  keyPlaceholder: string;
}

/** 模型 ID 按 2026-12 各服务商公开文档整理；服务商更新时只需改此表，用户也可自定义输入。 */
export const TRANSLATION_PROVIDERS: readonly TranslationProvider[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    category: 'cn',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'qwen',
    label: '通义千问',
    category: 'cn',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen3.5-plus',
    models: ['qwen3.5-plus', 'qwen3.5-flash', 'qwen-plus', 'qwen-max'],
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'kimi',
    label: 'Kimi',
    category: 'cn',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k3',
    models: ['kimi-k3', 'kimi-k3.1-pro', 'kimi-k2.6', 'kimi-k2.7-code'],
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    category: 'cn',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-5.3-flash',
    models: ['glm-5.3-flash', 'glm-5.3', 'glm-5.2'],
    keyPlaceholder: 'id.secret',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    category: 'global',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    models: [
      'gpt-6.2-sol',
      'gpt-6.2-astra',
      'gpt-6.1-terra',
      'gpt-6-luna',
      'gpt-5.5',
      'gpt-5.4-mini',
    ],
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    category: 'global',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    defaultModel: 'gemini-3.8-flash',
    models: ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon'],
    keyPlaceholder: 'AIza…',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    category: 'global',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/auto',
    models: [
      'openrouter/auto',
      'openai/gpt-6.2-sol',
      'anthropic/claude-sonnet-5.5',
      'google/gemini-3.8-flash',
    ],
    keyPlaceholder: 'sk-or-…',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    category: 'local',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen3:8b',
    models: ['qwen3:8b', 'gpt-oss:20b', 'llama3.1'],
    keyPlaceholder: '本地可留空',
  },
] as const;

export function findProviderById(id: string): TranslationProvider | undefined {
  return TRANSLATION_PROVIDERS.find((provider) => provider.id === id);
}

/** 规范化 API 地址用于服务商匹配：去空白、末尾 `/` 与 `/chat/completions`，忽略大小写。 */
function normalizeProviderBaseUrl(value: string): string {
  let normalized = value.trim().replace(/\/+$/u, '');
  if (/\/chat\/completions$/iu.test(normalized)) {
    normalized = normalized.slice(0, -'/chat/completions'.length).replace(/\/+$/u, '');
  }
  return normalized.toLowerCase();
}

export function findProviderByBaseUrl(baseUrl: string): TranslationProvider | undefined {
  const normalized = normalizeProviderBaseUrl(baseUrl);
  if (normalized === '') return undefined;
  return TRANSLATION_PROVIDERS.find(
    (provider) => normalizeProviderBaseUrl(provider.baseUrl) === normalized,
  );
}

const DEFAULT_TRANSLATION_TIMEOUT_MS = 120_000;
export interface TranslationConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  glossary?: string;
}

export interface GlossaryTerm {
  source: string;
  target: string;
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
  | 'http'
  | 'auth'
  | 'rate-limit'
  | 'network'
  | 'empty'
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

export function effectiveTargetLanguage(preferred: string, ui: 'zh' | 'en'): string {
  const trimmed = preferred.trim();
  if (trimmed !== '') return trimmed;
  return ui === 'en' ? '中文' : 'English';
}

export function translationConfigured(config: TranslationConfig): boolean {
  return config.baseUrl.trim() !== '' && config.model.trim() !== '';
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
  const path = url.pathname.replace(/\/+$/u, '');
  if (!path.endsWith('/chat/completions')) {
    url.pathname = path === '' ? '/chat/completions' : `${path}/chat/completions`;
  } else {
    url.pathname = path;
  }
  url.hash = '';
  return url.toString();
}

export interface ChatMessage {
  role: 'system' | 'user';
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
  fetchImpl?: FetchLike | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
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

export async function chatCompletion(options: ChatCompletionOptions): Promise<string> {
  const {
    config,
    messages,
    temperature = DEFAULT_TEMPERATURE,
    signal,
    timeoutMs = DEFAULT_TRANSLATION_TIMEOUT_MS,
  } = options;
  const baseUrl = config.baseUrl.trim();
  const model = config.model.trim();
  const apiKey = config.apiKey.trim();
  if (baseUrl === '' || model === '') {
    throw new TranslationError('missing-config', 'Translation API base URL and model are required');
  }

  const endpoint = chatCompletionsUrl(baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey !== '') headers.Authorization = `Bearer ${apiKey}`;
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));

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
        body: JSON.stringify({
          model,
          messages,
          temperature,
          stream: false,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new TranslationError('timeout', 'Translation request timed out');
      }
      if (signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')) {
        throw new TranslationError('aborted', 'Translation request was cancelled');
      }
      throw new TranslationError('network', 'Could not reach the translation service');
    }

    const raw = await response.text();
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
