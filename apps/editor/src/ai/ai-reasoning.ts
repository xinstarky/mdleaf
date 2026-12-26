import { desktopFetch, inDesktop } from '../app/bridge.js';
import {
  type ChatReasoningOptions,
  NATIVE_STORED_API_KEY_HEADER,
  type TranslationConfig,
} from '../translation/translation.js';
import {
  ALL_GATEWAY_EFFORTS,
  noneReasoningProfile,
  providerFromConfig,
  type ReasoningOption,
  type ReasoningProfile,
  reasoningOptions,
  reasoningProfile,
  resolveStaticReasoningProfile,
} from './ai-model-capabilities.js';

export interface ReasoningState {
  enabled: boolean;
  option: string;
  budget?: number | undefined;
}

export function resolveReasoningProfile(
  config: Pick<TranslationConfig, 'baseUrl' | 'model'>,
): ReasoningProfile {
  return resolveStaticReasoningProfile(config);
}

function selectedOption(profileValue: ReasoningProfile, state: ReasoningState): string | undefined {
  if (state.option !== '' && profileValue.options.some((option) => option.value === state.option)) {
    return state.option;
  }
  if (
    profileValue.defaultOption !== undefined &&
    profileValue.options.some((option) => option.value === profileValue.defaultOption)
  ) {
    return profileValue.defaultOption;
  }
  return profileValue.options[0]?.value;
}

export function buildReasoningRequest(
  profileValue: ReasoningProfile,
  state: ReasoningState,
): ChatReasoningOptions | undefined {
  if (profileValue.control === 'none') return undefined;
  const active = profileValue.allowDisable ? state.enabled : true;
  const selected = selectedOption(profileValue, state);
  const fields: Record<string, unknown> = {};
  let omitTemperature = false;

  switch (profileValue.dialect) {
    case 'effort': {
      if (active) {
        const value = profileValue.onValue ?? selected;
        if (value !== undefined) fields.reasoning_effort = value;
      } else if (profileValue.offValue !== undefined) {
        fields.reasoning_effort = profileValue.offValue;
      }
      omitTemperature = profileValue.omitTemperature === 'always' || active;
      break;
    }
    case 'deepseek':
    case 'glm':
    case 'kimi-k2':
    case 'thinking-effort': {
      fields.thinking = { type: active ? 'enabled' : 'disabled' };
      if (active && selected !== undefined) fields.reasoning_effort = selected;
      omitTemperature = profileValue.omitTemperature === 'always' || active;
      break;
    }
    case 'kimi-k3': {
      if (selected !== undefined) fields.reasoning_effort = selected;
      omitTemperature = true;
      break;
    }
    case 'qwen': {
      fields.enable_thinking = active;
      omitTemperature = active;
      break;
    }
    case 'qwen-omni': {
      fields.reasoning_effort = active ? (selected ?? 'xhigh') : 'none';
      omitTemperature = true;
      break;
    }
    case 'openrouter': {
      if (!active) {
        fields.reasoning = { enabled: false };
      } else if (profileValue.control === 'budget') {
        fields.reasoning = {
          enabled: true,
          ...(state.budget !== undefined &&
          Number.isFinite(state.budget) &&
          state.budget >= (profileValue.budgetMin ?? 1)
            ? { max_tokens: Math.round(state.budget) }
            : {}),
        };
      } else {
        fields.reasoning = {
          enabled: true,
          ...(selected !== undefined ? { effort: selected } : {}),
        };
      }
      omitTemperature = active;
      break;
    }
    case 'siliconflow':
    case 'enable-thinking-budget': {
      fields.enable_thinking = active;
      if (
        active &&
        state.budget !== undefined &&
        Number.isFinite(state.budget) &&
        state.budget >= (profileValue.budgetMin ?? 1)
      ) {
        fields.thinking_budget = Math.round(state.budget);
      }
      omitTemperature = active;
      break;
    }
  }
  return { fields, omitTemperature };
}

interface DiscoveryFetchResponse {
  ok: boolean;
  json(): Promise<unknown>;
}

type DiscoveryFetch = (input: string, init?: RequestInit) => Promise<DiscoveryFetchResponse>;

const defaultDiscoveryFetch: DiscoveryFetch = (input, init) =>
  inDesktop() ? desktopFetch(input, init) : fetch(input, init);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function uniqueOptions(values: readonly unknown[]): ReasoningOption[] {
  const seen = new Set<string>();
  const result: ReasoningOption[] = [];
  for (const value of values) {
    if (typeof value !== 'string' || value === '' || value === 'none' || seen.has(value)) continue;
    seen.add(value);
    result.push(reasoningOptions([value])[0] ?? { value, labelKey: value });
  }
  return result;
}

function openRouterProfileFromModel(value: unknown): ReasoningProfile | null {
  const record = asRecord(value);
  if (record === null) return null;
  const reasoning = asRecord(record.reasoning);
  if (reasoning === null) {
    return reasoningProfile('openrouter-no-reasoning', 'openrouter', 'none');
  }
  const rawEfforts = reasoning.supported_efforts;
  const efforts =
    rawEfforts === null
      ? reasoningOptions(ALL_GATEWAY_EFFORTS)
      : Array.isArray(rawEfforts)
        ? uniqueOptions(rawEfforts)
        : [];
  const allowDisable = reasoning.mandatory !== true;
  let defaultOption =
    typeof reasoning.default_effort === 'string' ? reasoning.default_effort : undefined;
  if (defaultOption === 'none' || !efforts.some((option) => option.value === defaultOption)) {
    defaultOption = efforts.find((option) => option.value === 'medium')?.value ?? efforts[0]?.value;
  }
  if (efforts.length > 0) {
    return {
      key: 'openrouter-discovered',
      dialect: 'openrouter',
      control: 'effort',
      allowDisable,
      options: efforts,
      defaultOption,
      omitTemperature: 'when-thinking',
    };
  }
  if (reasoning.supports_max_tokens === true) {
    return reasoningProfile('openrouter-budget', 'openrouter', 'budget', [], {
      allowDisable,
      budgetMin: 1,
      omitTemperature: 'when-thinking',
    });
  }
  return reasoningProfile('openrouter-toggle', 'openrouter', 'toggle', [], {
    allowDisable,
    omitTemperature: 'when-thinking',
  });
}

function ollamaProfileFromShow(value: unknown): ReasoningProfile | null {
  const root = asRecord(value);
  const thinking = asRecord(root?.thinking);
  if (thinking === null || !Array.isArray(thinking.values)) return null;
  const values = thinking.values;
  const hasFalse = values.includes(false);
  const hasTrue = values.includes(true);
  const named = uniqueOptions(values);
  if (named.length > 0) {
    const defaultOption =
      typeof thinking.default === 'string' &&
      named.some((option) => option.value === thinking.default)
        ? thinking.default
        : named[0]?.value;
    return {
      key: 'ollama-discovered',
      dialect: 'effort',
      control: 'effort',
      allowDisable: hasFalse,
      options: named,
      defaultOption,
      offValue: hasFalse ? 'none' : undefined,
      omitTemperature: 'always',
    };
  }
  if (values.length === 1 && values[0] === false) {
    return noneReasoningProfile('ollama-no-thinking');
  }
  if (hasTrue) {
    return reasoningProfile('ollama-boolean-thinking', 'effort', 'toggle', [], {
      allowDisable: hasFalse,
      onValue: 'medium',
      offValue: hasFalse ? 'none' : undefined,
      omitTemperature: 'always',
    });
  }
  return null;
}

export async function discoverReasoningProfile(
  config: Pick<TranslationConfig, 'baseUrl' | 'model' | 'apiKey' | 'apiKeyStored'>,
  fetchImpl: DiscoveryFetch = defaultDiscoveryFetch,
  timeoutMs = 6000,
): Promise<ReasoningProfile | null> {
  const provider = providerFromConfig(config);
  if (provider !== 'openrouter' && provider !== 'ollama') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (provider === 'openrouter') {
      const base = config.baseUrl
        .trim()
        .replace(/\/+$/u, '')
        .replace(/\/chat\/completions$/iu, '');
      const headers: Record<string, string> = {};
      if (config.apiKey.trim() !== '') headers.Authorization = `Bearer ${config.apiKey.trim()}`;
      else if (config.apiKeyStored === true) headers[NATIVE_STORED_API_KEY_HEADER] = '1';
      const response = await fetchImpl(`${base}/models`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const body = asRecord(await response.json());
      const data = Array.isArray(body?.data) ? body.data : [];
      const requested = config.model.trim().toLowerCase();
      const entry =
        data.find((item) => String(asRecord(item)?.id ?? '').toLowerCase() === requested) ??
        data.find(
          (item) =>
            String(asRecord(item)?.id ?? '').toLowerCase() === requested.replace(/:free$/u, ''),
        );
      if (entry === undefined) return null;
      return openRouterProfileFromModel(entry);
    }

    const endpoint = new URL(config.baseUrl.trim());
    endpoint.pathname = '/api/show';
    endpoint.search = '';
    endpoint.hash = '';
    const response = await fetchImpl(endpoint.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.model.trim() }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return ollamaProfileFromShow(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
