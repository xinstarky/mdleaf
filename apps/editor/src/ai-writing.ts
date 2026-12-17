import { t } from './i18n.js';
import {
  type ChatMessage,
  chatCompletion,
  type FetchLike,
  type TranslationConfig,
  TranslationError,
} from './translation.js';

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

export interface RunWritingActionOptions {
  action: AiWritingAction;
  text: string;
  config: TranslationConfig;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function runWritingAction(options: RunWritingActionOptions): Promise<string> {
  if (options.text.trim() === '') {
    throw new TranslationError('empty', 'Writing input is empty');
  }
  return chatCompletion({
    config: options.config,
    messages: buildWritingMessages(options.action, options.text),
    temperature: AI_WRITING_TEMPERATURE,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  });
}
