import { t } from '../shared/i18n.js';
import {
  type ChatMessage,
  chatCompletion,
  type FetchLike,
  streamChatCompletion,
  type TranslationConfig,
  TranslationError,
} from '../translation/translation.js';

export const AI_WRITING_ACTIONS = [
  'polish',
  'rewrite',
  'summarize',
  'proofread',
  'continue',
] as const;

export type AiWritingAction = (typeof AI_WRITING_ACTIONS)[number];

export const AI_WRITING_TEMPERATURE = 0.3;

const ACTION_LABELS: Record<AiWritingAction, string> = {
  polish: '润色',
  rewrite: '改写',
  summarize: '摘要',
  proofread: '校对',
  continue: '续写',
};

/** 动作的中文 / 英文（随界面语言）显示名。 */
export function aiWritingActionLabel(action: AiWritingAction): string {
  return t(ACTION_LABELS[action]);
}

const COMMON_RULES = [
  '只输出 Markdown 正文，不要解释，也不要把整个回答包在代码围栏里。',
  '保留标题、列表、表格、引用、代码块、行内代码、链接、图片、公式等 Markdown 结构，不要翻译成其他语言。',
].join('\n');

const ACTION_PROMPTS: Record<AiWritingAction, string> = {
  polish: [
    '你是一名专业写作助手。请润色用户提供的 Markdown 内容：保持原意与 Markdown 结构不变，使表达更通顺、专业、简洁。',
    COMMON_RULES,
  ].join('\n'),
  rewrite: [
    '你是一名专业写作助手。请换一种表达改写用户提供的 Markdown 内容：保持原意与 Markdown 结构不变，使行文更清晰自然。',
    COMMON_RULES,
  ].join('\n'),
  summarize: [
    '你是一名专业写作助手。请为用户提供的 Markdown 内容生成简明摘要：只概括原文，不编造事实，可适当使用标题或列表。',
    '只输出 Markdown 摘要，不要解释，也不要把整个回答包在代码围栏里。',
  ].join('\n'),
  proofread: [
    '你是一名专业校对。请校对用户提供的 Markdown 内容：只修正错别字、语法与标点错误，尽量少改动，保持原意与 Markdown 结构不变。',
    COMMON_RULES,
  ].join('\n'),
  continue: [
    '你是一名专业写作助手。请根据用户提供的前文上下文自然续写若干段落，保持语气、术语与 Markdown 风格一致。',
    '只输出续写的新增正文，不要重复前文，不要解释，也不要把整个回答包在代码围栏里。',
  ].join('\n'),
};

export function buildWritingMessages(action: AiWritingAction, text: string): ChatMessage[] {
  return [
    { role: 'system', content: ACTION_PROMPTS[action] },
    { role: 'user', content: text },
  ];
}

export interface PromptTemplate {
  name: string;
  prompt: string;
}

export const BUILTIN_PROMPT_TEMPLATES: readonly PromptTemplate[] = [
  {
    name: '要点提炼',
    prompt: '请将用户提供的 Markdown 内容提炼为简洁的要点列表，保留关键信息，不要编造。',
  },
  {
    name: '正式表达',
    prompt: '请将用户提供的 Markdown 内容改写为正式、专业的书面表达，保持原意与结构不变。',
  },
  {
    name: '通俗解释',
    prompt: '请用通俗易懂的语言解释用户提供的 Markdown 内容，必要时举例，保持原意。',
  },
  {
    name: '翻译成英文',
    prompt:
      "Translate the user's Markdown content into English. Preserve Markdown structure, code, links and formulas exactly.",
  },
];

/** 解析自定义提示词模板：每行一条 `名称=提示词`，忽略空行与 `#` 注释。 */
export function parsePromptTemplates(text: string): PromptTemplate[] {
  if (text === '') return [];
  const templates = new Map<string, string>();
  for (const rawLine of text.split(/\r\n|\r|\n/u)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const name = line.slice(0, separator).trim();
    const prompt = line.slice(separator + 1).trim();
    if (name === '' || prompt === '') continue;
    templates.set(name, prompt);
  }
  return [...templates].map(([name, prompt]) => ({ name, prompt }));
}

/** 内置模板在前；自定义模板同名覆盖内置（位置保持内置原位置），新名称追加在后。 */
export function listPromptTemplates(customText: string): PromptTemplate[] {
  const merged = new Map<string, string>();
  for (const template of BUILTIN_PROMPT_TEMPLATES) merged.set(template.name, template.prompt);
  for (const template of parsePromptTemplates(customText))
    merged.set(template.name, template.prompt);
  return [...merged].map(([name, prompt]) => ({ name, prompt }));
}

export function buildTemplateMessages(template: PromptTemplate, text: string): ChatMessage[] {
  return [
    { role: 'system', content: `${template.prompt}\n${COMMON_RULES}` },
    { role: 'user', content: text },
  ];
}

export interface RunWritingActionOptions {
  action: AiWritingAction;
  text: string;
  config: TranslationConfig;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
  onDelta?: (delta: string) => void;
}

export async function runWritingAction(options: RunWritingActionOptions): Promise<string> {
  if (options.text.trim() === '') {
    throw new TranslationError('empty', 'Writing input is empty');
  }
  const messages = buildWritingMessages(options.action, options.text);
  if (options.onDelta !== undefined) {
    return streamChatCompletion({
      config: options.config,
      messages,
      temperature: AI_WRITING_TEMPERATURE,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      onDelta: options.onDelta,
    });
  }
  return chatCompletion({
    config: options.config,
    messages,
    temperature: AI_WRITING_TEMPERATURE,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  });
}

export interface RunPromptTemplateOptions {
  template: PromptTemplate;
  text: string;
  config: TranslationConfig;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
  onDelta?: (delta: string) => void;
}

export async function runPromptTemplate(options: RunPromptTemplateOptions): Promise<string> {
  if (options.text.trim() === '') {
    throw new TranslationError('empty', 'Writing input is empty');
  }
  const messages = buildTemplateMessages(options.template, options.text);
  if (options.onDelta !== undefined) {
    return streamChatCompletion({
      config: options.config,
      messages,
      temperature: AI_WRITING_TEMPERATURE,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      onDelta: options.onDelta,
    });
  }
  return chatCompletion({
    config: options.config,
    messages,
    temperature: AI_WRITING_TEMPERATURE,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  });
}
