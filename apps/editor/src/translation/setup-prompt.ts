import type { SettingsPromptRequest } from '../settings/settings-prompt.js';
import { t } from '../shared/i18n.js';
import {
  type TranslationConfig,
  type TranslationMissingField,
  translationMissingFieldLabel,
  translationMissingFields,
} from './translation.js';

export type TranslationSetupPurpose = 'translation' | 'ai';

const FOCUS_BY_FIELD: Record<
  TranslationMissingField,
  'translateBaseUrl' | 'translateModel' | 'translateApiKey'
> = {
  baseUrl: 'translateBaseUrl',
  model: 'translateModel',
  apiKey: 'translateApiKey',
};

export function translationSetupPrompt(
  config: TranslationConfig,
  purpose: TranslationSetupPurpose = 'translation',
): SettingsPromptRequest {
  const missing = translationMissingFields(config);
  const onlyMissingApiKey = missing.length === 1 && missing[0] === 'apiKey';
  const title = onlyMissingApiKey
    ? t('需要设置 API Key')
    : t(purpose === 'ai' ? '需要配置 AI 服务' : '需要配置翻译服务');
  let message: string;
  if (onlyMissingApiKey) {
    message = t(
      purpose === 'ai'
        ? 'AI 功能需要使用 API Key，请先在设置中填写后再试。'
        : '翻译需要使用 API Key，请先在设置中填写后再试。',
    );
  } else {
    const fields = missing.map(translationMissingFieldLabel).join(t('、'));
    message = t(
      purpose === 'ai'
        ? '请先在设置中完成翻译 / AI 服务配置（缺少：{fields}）。'
        : '请先在设置中完成翻译服务配置（缺少：{fields}）。',
      { fields },
    );
  }
  const request: SettingsPromptRequest = { title, message, tab: 'translation' };
  const firstMissing = missing[0];
  if (firstMissing !== undefined) request.focus = FOCUS_BY_FIELD[firstMissing];
  return request;
}
