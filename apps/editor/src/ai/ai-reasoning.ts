import { desktopFetch, inDesktop } from '../app/bridge.js';
import {
  type ChatReasoningOptions,
  NATIVE_STORED_API_KEY_HEADER,
  type TranslationConfig,
} from '../translation/translation.js';

type ReasoningControl = 'none' | 'toggle' | 'effort' | 'budget';

type ReasoningDialect =
  | 'effort'
  | 'deepseek'
  | 'glm'
  | 'kimi-k2'
  | 'kimi-k3'
  | 'qwen'
  | 'qwen-omni'
  | 'openrouter'
  | 'siliconflow'
  | 'thinking-effort'
  | 'enable-thinking-budget';

interface ReasoningOption {
  value: string;
  labelKey: string;
}

export interface ReasoningProfile {
  key: string;
  dialect: ReasoningDialect;
  control: ReasoningControl;
  allowDisable: boolean;
  options: ReasoningOption[];
  defaultOption?: string | undefined;
  onValue?: string | undefined;
  offValue?: string | undefined;
  budgetMin?: number | undefined;
  omitTemperature?: 'always' | 'when-thinking' | undefined;
}

export interface ReasoningState {
  enabled: boolean;
  option: string;
  budget?: number | undefined;
}

type ProviderId =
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
  | 'lmstudio'
  | 'custom';

interface ProfileOptions {
  allowDisable?: boolean | undefined;
  defaultOption?: string | undefined;
  onValue?: string | undefined;
  offValue?: string | undefined;
  budgetMin?: number | undefined;
  omitTemperature?: 'always' | 'when-thinking' | undefined;
}

const LABEL_KEYS: Record<string, string> = {
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
};

const ALL_GATEWAY_EFFORTS = ['max', 'xhigh', 'high', 'medium', 'low', 'minimal'] as const;

function options(values: readonly string[]): ReasoningOption[] {
  return values.map((value) => ({
    value,
    labelKey: LABEL_KEYS[value] ?? value,
  }));
}

function profile(
  key: string,
  dialect: ReasoningDialect,
  control: ReasoningControl,
  values: readonly string[] = [],
  settings: ProfileOptions = {},
): ReasoningProfile {
  const normalizedOptions = options(values);
  return {
    key,
    dialect,
    control,
    allowDisable: settings.allowDisable ?? true,
    options: normalizedOptions,
    defaultOption: settings.defaultOption ?? normalizedOptions[0]?.value,
    onValue: settings.onValue,
    offValue: settings.offValue,
    budgetMin: settings.budgetMin,
    omitTemperature: settings.omitTemperature ?? 'when-thinking',
  };
}

function none(key: string): ReasoningProfile {
  return profile(key, 'effort', 'none', [], { allowDisable: true });
}

function providerFromConfig(config: Pick<TranslationConfig, 'baseUrl'>): ProviderId {
  let host = '';
  try {
    host = new URL(config.baseUrl.trim()).hostname.toLowerCase();
  } catch {
    return 'custom';
  }
  if (host === 'api.deepseek.com') return 'deepseek';
  if (
    host === 'dashscope.aliyuncs.com' ||
    host.endsWith('.dashscope.aliyuncs.com') ||
    host === 'dashscope-intl.aliyuncs.com'
  ) {
    return 'qwen';
  }
  if (host === 'api.moonshot.cn' || host === 'api.moonshot.ai' || host === 'platform.kimi.com') {
    return 'kimi';
  }
  if (host === 'open.bigmodel.cn' || host === 'api.z.ai') return 'glm';
  if (host.endsWith('.volces.com')) return 'ark';
  if (host.includes('qianfan') && host.endsWith('.baidubce.com')) return 'qianfan';
  if (host === 'api.hunyuan.cloud.tencent.com' || host === 'tokenhub.tencentmaas.com') {
    return 'hunyuan';
  }
  if (host === 'api.siliconflow.cn') return 'siliconflow';
  if (host === 'api.openai.com') return 'openai';
  if (host === 'generativelanguage.googleapis.com') return 'gemini';
  if (host === 'openrouter.ai') return 'openrouter';
  if (host === '127.0.0.1' || host === 'localhost') {
    if (config.baseUrl.includes(':11434')) return 'ollama';
    if (config.baseUrl.includes(':1234')) return 'lmstudio';
  }
  return 'custom';
}

function modelId(model: string): string {
  const lower = model.trim().toLowerCase();
  const leaf = lower.split('/').at(-1) ?? lower;
  return leaf;
}

function openAIProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/^gpt-6\.3(?:$|[-.])/u.test(id)) {
    return profile('openai-gpt-6.3', 'effort', 'effort', ['low', 'medium', 'high', 'xhigh'], {
      allowDisable: false,
      defaultOption: 'medium',
      omitTemperature: 'always',
    });
  }
  if (/^gpt-6(?:\.\d+)?(?:[-.]|$)/u.test(id)) {
    return profile('openai-gpt-6', 'effort', 'effort', ['low', 'medium', 'high', 'xhigh'], {
      allowDisable: false,
      defaultOption: 'medium',
      omitTemperature: 'always',
    });
  }
  if (/^gpt-5\.5(?:$|[-.])/u.test(id)) {
    return profile('openai-gpt-5.5', 'effort', 'effort', ['low', 'medium', 'high', 'xhigh'], {
      allowDisable: true,
      defaultOption: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  if (/^gpt-5\.4(?:$|[-.])/u.test(id)) {
    return profile('openai-gpt-5.4', 'effort', 'effort', ['low', 'medium', 'high', 'xhigh'], {
      allowDisable: true,
      defaultOption: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  if (/^gpt-5\.[12](?:$|[-.])/u.test(id)) {
    return profile('openai-gpt-5.1', 'effort', 'effort', ['low', 'medium', 'high', 'xhigh'], {
      allowDisable: true,
      defaultOption: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  if (/^gpt-5(?:$|[-.])/u.test(id)) {
    return profile('openai-gpt-5', 'effort', 'effort', ['minimal', 'low', 'medium', 'high'], {
      allowDisable: false,
      defaultOption: 'medium',
      omitTemperature: 'always',
    });
  }
  if (/^o(?:1|3|4)(?:$|[-.])/u.test(id)) {
    return profile('openai-o-series', 'effort', 'effort', ['low', 'medium', 'high'], {
      allowDisable: false,
      defaultOption: 'medium',
      omitTemperature: 'always',
    });
  }
  return null;
}

function geminiProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  const exact: Array<[RegExp, string, string[], string]> = [
    [/^gemini-4-carbon/u, 'gemini-4-carbon', ['low', 'medium', 'high'], 'medium'],
    [/^gemini-4-neon/u, 'gemini-4-neon', ['low', 'medium', 'high', 'xhigh'], 'high'],
    [/^gemini-helium/u, 'gemini-helium', ['minimal', 'low', 'medium', 'high', 'xhigh'], 'high'],
    [/^gemini-4-hydrogen/u, 'gemini-4-hydrogen', ['low', 'medium', 'high', 'xhigh'], 'high'],
    [/^gemini-3\.8-flash/u, 'gemini-3.8-flash', ['low', 'medium', 'high'], 'medium'],
    [/^gemini-3\.6-flash/u, 'gemini-3.6-flash', ['minimal', 'low', 'medium', 'high'], 'medium'],
    [
      /^gemini-3\.5-flash-lite/u,
      'gemini-3.5-flash-lite',
      ['minimal', 'low', 'medium', 'high'],
      'minimal',
    ],
    [/^gemini-3\.1-pro-preview/u, 'gemini-3.1-pro-preview', ['low', 'medium', 'high'], 'high'],
    [
      /^gemini-3\.1-flash-lite-image/u,
      'gemini-3.1-flash-lite-image',
      ['minimal', 'high'],
      'minimal',
    ],
    [
      /^gemini-3\.1-flash-lite/u,
      'gemini-3.1-flash-lite',
      ['minimal', 'low', 'medium', 'high'],
      'minimal',
    ],
    [
      /^gemini-nano-banana-[23](?:\.1)?/u,
      'gemini-nano-banana',
      ['minimal', 'medium', 'high'],
      'medium',
    ],
    [
      /^gemini-3-flash-preview/u,
      'gemini-3-flash-preview',
      ['minimal', 'low', 'medium', 'high'],
      'high',
    ],
    [/^gemini-3-pro-preview/u, 'gemini-3-pro-preview', ['low', 'high'], 'high'],
    [
      /^gemini-robotics-er-2-preview/u,
      'gemini-robotics-er-2-preview',
      ['minimal', 'low', 'medium', 'high'],
      'high',
    ],
  ];
  for (const [pattern, key, values, defaultOption] of exact) {
    if (pattern.test(id)) {
      return profile(`google-${key}`, 'effort', 'effort', values, {
        allowDisable: false,
        defaultOption,
        omitTemperature: 'always',
      });
    }
  }
  if (/^gemini-2\.5/u.test(id)) {
    return profile('google-gemini-2.5', 'effort', 'effort', ['minimal', 'low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  if (/^gemini-(?:3|4)/u.test(id)) {
    return profile('google-gemini-3-or-4', 'effort', 'effort', ['low', 'medium', 'high', 'xhigh'], {
      allowDisable: false,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  return null;
}

function kimiProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/^kimi-k3(?:\.1)?(?:-|$)|^kimi-k3$/u.test(id)) {
    return profile('kimi-k3', 'kimi-k3', 'effort', ['low', 'high', 'max'], {
      allowDisable: false,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^kimi-k2\.7-code/u.test(id)) {
    return none('kimi-k2.7-code-fixed-thinking');
  }
  if (/^kimi-k2\.(?:5|6)(?:-|$)/u.test(id)) {
    return profile('kimi-k2-hybrid', 'kimi-k2', 'toggle', [], {
      allowDisable: true,
      omitTemperature: 'always',
    });
  }
  if (/^kimi-k2-thinking|^kimi-thinking-preview/u.test(id)) {
    return none('kimi-thinking-fixed');
  }
  return null;
}

function glmProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/^glm-5\.(?:3|4)/u.test(id)) {
    return profile('glm-5.3-or-5.4', 'glm', 'effort', ['low', 'high', 'max'], {
      allowDisable: false,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^glm-5\.2/u.test(id)) {
    return profile('glm-5.2', 'glm', 'effort', ['low', 'medium', 'high', 'xhigh', 'max'], {
      allowDisable: true,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^glm-(?:5|4\.(?:5|6|7)|4v|4\.5v)/u.test(id)) {
    return profile('glm-hybrid', 'glm', 'toggle', [], {
      allowDisable: true,
      omitTemperature: 'always',
    });
  }
  return null;
}

function deepSeekProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/^deepseek-(?:r1|reasoner)(?:-|$)/u.test(id)) return none('deepseek-fixed-reasoning');
  if (/^deepseek-(?:v(?:3|4)|chat|flash)/u.test(id)) {
    return profile('deepseek-v3-or-v4', 'deepseek', 'effort', ['low', 'high', 'max'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  return null;
}

function qwenProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/^qwen3\.8-omni/u.test(id)) {
    return profile('qwen3.8-omni', 'qwen-omni', 'effort', ['low', 'medium', 'xhigh'], {
      allowDisable: true,
      defaultOption: 'xhigh',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  if (
    /^qwen3\.8-2\.4t-a95b/u.test(id) ||
    /^qwen3\.7-max-preview/u.test(id) ||
    /^qwen3\.7-max-2026-05-17/u.test(id) ||
    /^qwq/u.test(id) ||
    /-thinking(?:-|$)/u.test(id)
  ) {
    return none('qwen-fixed-thinking');
  }
  if (/^qwen(?:3|4)/u.test(id)) {
    return profile('qwen-hybrid', 'qwen', 'toggle', [], {
      allowDisable: true,
      omitTemperature: 'when-thinking',
    });
  }
  return null;
}

function arkProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (
    /^doubao-seed-evolving/u.test(id) ||
    /^doubao-seed-2-2-turbo/u.test(id) ||
    /^coze-2-2-turbo/u.test(id)
  ) {
    return profile('ark-doubao-2.2', 'thinking-effort', 'effort', ['low', 'high', 'max'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  if (/^doubao-seed-2-1-/u.test(id)) {
    return profile('ark-doubao-2.1', 'thinking-effort', 'effort', ['low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  if (/^doubao-seed-2-0-|^doubao-seed-character/u.test(id)) {
    return profile('ark-doubao-2.0', 'thinking-effort', 'effort', ['low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'medium',
      omitTemperature: 'always',
    });
  }
  if (/^glm-5-(?:3|4)/u.test(id)) {
    return profile('ark-glm-5.3-or-5.4', 'thinking-effort', 'effort', ['low', 'high', 'max'], {
      allowDisable: false,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^glm-5-2-260617/u.test(id)) {
    return profile('ark-glm-5.2', 'thinking-effort', 'effort', ['high', 'max'], {
      allowDisable: true,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^deepseek-v4-1-flash-/u.test(id)) {
    return profile('ark-deepseek-v4.1', 'thinking-effort', 'effort', ['low', 'high', 'max'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  if (/^kimi-k3-1-pro-261024/u.test(id)) {
    return profile('ark-kimi-k3.1-pro', 'effort', 'effort', ['low', 'high', 'max'], {
      allowDisable: false,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^deepseek-v4-(?:pro|flash)-ga-/u.test(id)) {
    return profile('ark-deepseek-v4-ga', 'thinking-effort', 'effort', ['low', 'high'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  return null;
}

function qianfanProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/^ernie-light-dt-1\.0/u.test(id)) {
    return profile('qianfan-ernie-light-dt', 'thinking-effort', 'effort', ['low', 'high', 'max'], {
      allowDisable: true,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^ernie-5\.5-flash-preview/u.test(id)) {
    return profile('qianfan-ernie-5.5', 'thinking-effort', 'effort', ['low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  if (/^ernie-5\.1/u.test(id)) {
    return profile('qianfan-ernie-5.1', 'enable-thinking-budget', 'budget', [], {
      allowDisable: true,
      budgetMin: 100,
      omitTemperature: 'always',
    });
  }
  if (/^deepseek-v4(?:\.1|-pro|-flash)/u.test(id)) {
    return profile('qianfan-deepseek', 'thinking-effort', 'effort', ['high', 'max'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  if (/^glm-5\.(?:3|4)/u.test(id)) {
    return profile('qianfan-glm-5.3-or-5.4', 'thinking-effort', 'effort', ['low', 'high', 'max'], {
      allowDisable: false,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^glm-5\.2/u.test(id)) {
    return profile(
      'qianfan-glm-5.2',
      'thinking-effort',
      'effort',
      ['low', 'medium', 'high', 'xhigh', 'max'],
      {
        allowDisable: true,
        defaultOption: 'max',
        omitTemperature: 'always',
      },
    );
  }
  if (/^glm-(?:5|5\.1)/u.test(id)) {
    return profile('qianfan-glm-hybrid', 'thinking-effort', 'toggle', [], {
      allowDisable: true,
      omitTemperature: 'always',
    });
  }
  if (/^kimi-k3/u.test(id)) {
    return profile('qianfan-kimi-k3', 'thinking-effort', 'effort', ['low', 'high', 'max'], {
      allowDisable: false,
      defaultOption: 'max',
      omitTemperature: 'always',
    });
  }
  if (/^kimi-k2\.(?:5|6)/u.test(id)) {
    return profile('qianfan-kimi-k2', 'thinking-effort', 'toggle', [], {
      allowDisable: true,
      omitTemperature: 'always',
    });
  }
  if (/^qwen3/u.test(id)) {
    return profile('qianfan-qwen3', 'qwen', 'toggle', [], {
      allowDisable: true,
      omitTemperature: 'when-thinking',
    });
  }
  if (/^deepseek-r1/u.test(id)) return none('qianfan-deepseek-r1-fixed');
  if (/^ernie-.*(?:thinking|x1)|^ernie-x1/u.test(id)) {
    return profile('qianfan-ernie-thinking', 'thinking-effort', 'effort', ['high', 'max'], {
      allowDisable: true,
      defaultOption: 'high',
      omitTemperature: 'always',
    });
  }
  return null;
}

function hunyuanProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/^hy4(?:-|$)/u.test(id)) {
    return profile('hunyuan-hy4', 'effort', 'effort', ['high'], {
      allowDisable: true,
      defaultOption: 'high',
      offValue: 'no_think',
      omitTemperature: 'always',
    });
  }
  if (/^hy3(?:-|$)/u.test(id)) {
    return profile('hunyuan-hy3', 'effort', 'effort', ['low', 'high'], {
      allowDisable: true,
      defaultOption: 'high',
      offValue: 'no_think',
      omitTemperature: 'always',
    });
  }
  if (/^hunyuan-t1|^hunyuan-reasoner/u.test(id)) return none('hunyuan-fixed-thinking');
  return null;
}

function siliconFlowProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  const reasoningModel =
    /qwen(?:3|4)|deepseek-(?:r1|v3\.2|v4)|glm-(?:4\.[5-9]|5)|kimi-k[23]|minimax-m[23]|gpt-oss/u.test(
      id,
    );
  if (!reasoningModel) return null;
  const mandatory =
    /deepseek-r1|(?:^|-)(?:thinking|reasoner)(?:-|$)|kimi-k2\.7|kimi-k3|glm-5\.[34]/u.test(id);
  return profile('siliconflow-reasoning', 'siliconflow', 'budget', [], {
    allowDisable: !mandatory,
    budgetMin: 100,
    omitTemperature: 'when-thinking',
  });
}

function genericModelProfile(model: string): ReasoningProfile | null {
  return (
    openAIProfile(model) ??
    geminiProfile(model) ??
    kimiProfile(model) ??
    glmProfile(model) ??
    deepSeekProfile(model) ??
    qwenProfile(model) ??
    hunyuanProfile(model)
  );
}

function asOpenRouterProfile(base: ReasoningProfile | null): ReasoningProfile {
  if (base === null || base.control === 'none') {
    return profile('openrouter-fallback', 'openrouter', 'effort', ['low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'medium',
      omitTemperature: 'when-thinking',
    });
  }
  const openRouterOptions =
    base.options.length > 0
      ? base.options
      : options(base.control === 'toggle' ? ['low', 'medium', 'high'] : []);
  return {
    ...base,
    key: `openrouter-${base.key}`,
    dialect: 'openrouter',
    options: base.control === 'toggle' ? [] : openRouterOptions,
    defaultOption:
      base.control === 'toggle' ? undefined : (base.defaultOption ?? openRouterOptions[0]?.value),
    omitTemperature: 'when-thinking',
  };
}

function ollamaStaticProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  if (/gpt-oss/u.test(id)) {
    return profile('ollama-gpt-oss', 'effort', 'effort', ['low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  if (/qwen3|deepseek-r1|gpt-oss/u.test(id)) {
    return profile('ollama-thinking', 'effort', 'toggle', [], {
      allowDisable: true,
      onValue: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  return null;
}

function lmStudioProfile(model: string): ReasoningProfile | null {
  if (/gpt-oss/u.test(modelId(model))) {
    return profile('lmstudio-gpt-oss', 'effort', 'effort', ['low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  return null;
}

export function resolveReasoningProfile(
  config: Pick<TranslationConfig, 'baseUrl' | 'model'>,
): ReasoningProfile {
  const provider = providerFromConfig(config);
  const model = config.model.trim();
  const resolved =
    provider === 'openai'
      ? openAIProfile(model)
      : provider === 'gemini'
        ? geminiProfile(model)
        : provider === 'kimi'
          ? kimiProfile(model)
          : provider === 'glm'
            ? glmProfile(model)
            : provider === 'deepseek'
              ? deepSeekProfile(model)
              : provider === 'qwen'
                ? qwenProfile(model)
                : provider === 'ark'
                  ? arkProfile(model)
                  : provider === 'qianfan'
                    ? qianfanProfile(model)
                    : provider === 'hunyuan'
                      ? hunyuanProfile(model)
                      : provider === 'siliconflow'
                        ? siliconFlowProfile(model)
                        : provider === 'openrouter'
                          ? asOpenRouterProfile(genericModelProfile(model))
                          : provider === 'ollama'
                            ? ollamaStaticProfile(model)
                            : provider === 'lmstudio'
                              ? lmStudioProfile(model)
                              : genericModelProfile(model);
  return resolved ?? none(`${provider}-unsupported`);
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
    result.push({ value, labelKey: LABEL_KEYS[value] ?? value });
  }
  return result;
}

function openRouterProfileFromModel(value: unknown): ReasoningProfile | null {
  const record = asRecord(value);
  if (record === null) return null;
  const reasoning = asRecord(record.reasoning);
  if (reasoning === null) return profile('openrouter-no-reasoning', 'openrouter', 'none');
  const rawEfforts = reasoning.supported_efforts;
  const efforts =
    rawEfforts === null
      ? options(ALL_GATEWAY_EFFORTS)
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
    return profile('openrouter-budget', 'openrouter', 'budget', [], {
      allowDisable,
      budgetMin: 1,
      omitTemperature: 'when-thinking',
    });
  }
  return profile('openrouter-toggle', 'openrouter', 'toggle', [], {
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
  if (values.length === 1 && values[0] === false) return none('ollama-no-thinking');
  if (hasTrue) {
    return profile('ollama-boolean-thinking', 'effort', 'toggle', [], {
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
