import type { TranslationConfig } from '../translation/translation.js';

export type ReasoningControl = 'none' | 'toggle' | 'effort' | 'budget';

export type ReasoningDialect =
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

export interface ReasoningOption {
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

export type ProviderId =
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

interface ProfileSettings {
  allowDisable?: boolean | undefined;
  defaultOption?: string | undefined;
  onValue?: string | undefined;
  offValue?: string | undefined;
  budgetMin?: number | undefined;
  omitTemperature?: 'always' | 'when-thinking' | undefined;
}

interface CapabilityDescriptor extends ProfileSettings {
  key: string;
  dialect: ReasoningDialect;
  control: ReasoningControl;
  values?: readonly string[] | undefined;
}

interface CapabilityRule {
  match: RegExp;
  capability: CapabilityDescriptor;
}

const LABEL_KEYS: Record<string, string> = {
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
};

export const ALL_GATEWAY_EFFORTS: readonly string[] = [
  'max',
  'xhigh',
  'high',
  'medium',
  'low',
  'minimal',
];

export function reasoningOptions(values: readonly string[]): ReasoningOption[] {
  return values.map((value) => ({
    value,
    labelKey: LABEL_KEYS[value] ?? value,
  }));
}

export function reasoningProfile(
  key: string,
  dialect: ReasoningDialect,
  control: ReasoningControl,
  values: readonly string[] = [],
  settings: ProfileSettings = {},
): ReasoningProfile {
  const normalizedOptions = reasoningOptions(values);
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

export function noneReasoningProfile(key: string): ReasoningProfile {
  return reasoningProfile(key, 'effort', 'none', [], { allowDisable: true });
}

function fromDescriptor(descriptor: CapabilityDescriptor): ReasoningProfile {
  return reasoningProfile(
    descriptor.key,
    descriptor.dialect,
    descriptor.control,
    descriptor.values ?? [],
    descriptor,
  );
}

function fromRules(id: string, rules: readonly CapabilityRule[]): ReasoningProfile | null {
  const rule = rules.find((candidate) => candidate.match.test(id));
  return rule === undefined ? null : fromDescriptor(rule.capability);
}

function allowed(
  allowDisable: boolean,
  omitTemperature: 'always' | 'when-thinking' = 'always',
): ProfileSettings {
  return { allowDisable, omitTemperature };
}

const OPENAI_RULES: readonly CapabilityRule[] = [
  {
    match: /^gpt-6\.3(?:$|[-.])/u,
    capability: {
      key: 'openai-gpt-6.3',
      dialect: 'effort',
      control: 'effort',
      values: ['low', 'medium', 'high', 'xhigh'],
      ...allowed(false),
      defaultOption: 'medium',
    },
  },
  {
    match: /^gpt-6(?:\.\d+)?(?:[-.]|$)/u,
    capability: {
      key: 'openai-gpt-6',
      dialect: 'effort',
      control: 'effort',
      values: ['low', 'medium', 'high', 'xhigh'],
      ...allowed(false),
      defaultOption: 'medium',
    },
  },
  ...(['5.5', '5.4', '5.1'] as const).map(
    (version): CapabilityRule => ({
      match:
        version === '5.1'
          ? /^gpt-5\.[12](?:$|[-.])/u
          : new RegExp(`^gpt-${version.replace('.', '\\.')}(?:$|[-.])`, 'u'),
      capability: {
        key: `openai-gpt-${version === '5.1' ? '5.1' : version}`,
        dialect: 'effort',
        control: 'effort',
        values: ['low', 'medium', 'high', 'xhigh'],
        ...allowed(true),
        defaultOption: 'medium',
        offValue: 'none',
      },
    }),
  ),
  {
    match: /^gpt-5(?:$|[-.])/u,
    capability: {
      key: 'openai-gpt-5',
      dialect: 'effort',
      control: 'effort',
      values: ['minimal', 'low', 'medium', 'high'],
      ...allowed(false),
      defaultOption: 'medium',
    },
  },
  {
    match: /^o(?:1|3|4)(?:$|[-.])/u,
    capability: {
      key: 'openai-o-series',
      dialect: 'effort',
      control: 'effort',
      values: ['low', 'medium', 'high'],
      ...allowed(false),
      defaultOption: 'medium',
    },
  },
];

const GEMINI_EXACT_RULES: readonly CapabilityRule[] = [
  ['^gemini-4-carbon', 'gemini-4-carbon', ['low', 'medium', 'high'], 'medium'],
  ['^gemini-4-neon', 'gemini-4-neon', ['low', 'medium', 'high', 'xhigh'], 'high'],
  ['^gemini-helium', 'gemini-helium', ['minimal', 'low', 'medium', 'high', 'xhigh'], 'high'],
  ['^gemini-4-hydrogen', 'gemini-4-hydrogen', ['low', 'medium', 'high', 'xhigh'], 'high'],
  ['^gemini-3\\.8-flash', 'gemini-3.8-flash', ['low', 'medium', 'high'], 'medium'],
  ['^gemini-3\\.6-flash', 'gemini-3.6-flash', ['minimal', 'low', 'medium', 'high'], 'medium'],
  [
    '^gemini-3\\.5-flash-lite',
    'gemini-3.5-flash-lite',
    ['minimal', 'low', 'medium', 'high'],
    'minimal',
  ],
  ['^gemini-3\\.1-pro-preview', 'gemini-3.1-pro-preview', ['low', 'medium', 'high'], 'high'],
  ['^gemini-3\\.1-flash-lite-image', 'gemini-3.1-flash-lite-image', ['minimal', 'high'], 'minimal'],
  [
    '^gemini-3\\.1-flash-lite',
    'gemini-3.1-flash-lite',
    ['minimal', 'low', 'medium', 'high'],
    'minimal',
  ],
  [
    '^gemini-nano-banana-[23](?:\\.1)?',
    'gemini-nano-banana',
    ['minimal', 'medium', 'high'],
    'medium',
  ],
  [
    '^gemini-3-flash-preview',
    'gemini-3-flash-preview',
    ['minimal', 'low', 'medium', 'high'],
    'high',
  ],
  ['^gemini-3-pro-preview', 'gemini-3-pro-preview', ['low', 'high'], 'high'],
  [
    '^gemini-robotics-er-2-preview',
    'gemini-robotics-er-2-preview',
    ['minimal', 'low', 'medium', 'high'],
    'high',
  ],
].map(
  ([pattern, key, values, defaultOption]): CapabilityRule => ({
    match: new RegExp(pattern as string, 'u'),
    capability: {
      key: `google-${key as string}`,
      dialect: 'effort',
      control: 'effort',
      values: values as readonly string[],
      ...allowed(false),
      defaultOption: defaultOption as string,
    },
  }),
);

const GEMINI_RULES: readonly CapabilityRule[] = [
  ...GEMINI_EXACT_RULES,
  {
    match: /^gemini-2\.5/u,
    capability: {
      key: 'google-gemini-2.5',
      dialect: 'effort',
      control: 'effort',
      values: ['minimal', 'low', 'medium', 'high'],
      ...allowed(true),
      defaultOption: 'medium',
      offValue: 'none',
    },
  },
  {
    match: /^gemini-(?:3|4)/u,
    capability: {
      key: 'google-gemini-3-or-4',
      dialect: 'effort',
      control: 'effort',
      values: ['low', 'medium', 'high', 'xhigh'],
      ...allowed(false),
      defaultOption: 'high',
    },
  },
];

const KIMI_RULES: readonly CapabilityRule[] = [
  {
    match: /^kimi-k3(?:\.1)?(?:-|$)|^kimi-k3$/u,
    capability: {
      key: 'kimi-k3',
      dialect: 'kimi-k3',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(false),
      defaultOption: 'max',
    },
  },
  {
    match: /^kimi-k2\.7-code/u,
    capability: { key: 'kimi-k2.7-code-fixed-thinking', dialect: 'effort', control: 'none' },
  },
  {
    match: /^kimi-k2\.(?:5|6)(?:-|$)/u,
    capability: {
      key: 'kimi-k2-hybrid',
      dialect: 'kimi-k2',
      control: 'toggle',
      ...allowed(true),
    },
  },
  {
    match: /^kimi-k2-thinking|^kimi-thinking-preview/u,
    capability: { key: 'kimi-thinking-fixed', dialect: 'effort', control: 'none' },
  },
];

const GLM_RULES: readonly CapabilityRule[] = [
  {
    match: /^glm-5\.(?:3|4)/u,
    capability: {
      key: 'glm-5.3-or-5.4',
      dialect: 'glm',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(false),
      defaultOption: 'max',
    },
  },
  {
    match: /^glm-5\.2/u,
    capability: {
      key: 'glm-5.2',
      dialect: 'glm',
      control: 'effort',
      values: ['low', 'medium', 'high', 'xhigh', 'max'],
      ...allowed(true),
      defaultOption: 'max',
    },
  },
  {
    match: /^glm-(?:5|4\.(?:5|6|7)|4v|4\.5v)/u,
    capability: { key: 'glm-hybrid', dialect: 'glm', control: 'toggle', ...allowed(true) },
  },
];

const DEEPSEEK_RULES: readonly CapabilityRule[] = [
  {
    match: /^deepseek-(?:r1|reasoner)(?:-|$)/u,
    capability: { key: 'deepseek-fixed-reasoning', dialect: 'effort', control: 'none' },
  },
  {
    match: /^deepseek-(?:v(?:3|4)|chat|flash)/u,
    capability: {
      key: 'deepseek-v3-or-v4',
      dialect: 'deepseek',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
];

const QWEN_RULES: readonly CapabilityRule[] = [
  {
    match: /^qwen3\.8-omni/u,
    capability: {
      key: 'qwen3.8-omni',
      dialect: 'qwen-omni',
      control: 'effort',
      values: ['low', 'medium', 'xhigh'],
      ...allowed(true),
      defaultOption: 'xhigh',
      offValue: 'none',
    },
  },
  {
    match:
      /^qwen3\.8-2\.4t-a95b|^qwen3\.7-max-preview|^qwen3\.7-max-2026-05-17|^qwq|-thinking(?:-|$)/u,
    capability: { key: 'qwen-fixed-thinking', dialect: 'effort', control: 'none' },
  },
  {
    match: /^qwen(?:3|4)/u,
    capability: {
      key: 'qwen-hybrid',
      dialect: 'qwen',
      control: 'toggle',
      ...allowed(true, 'when-thinking'),
    },
  },
];

const ARK_RULES: readonly CapabilityRule[] = [
  {
    match: /^doubao-seed-evolving|^doubao-seed-2-2-turbo|^coze-2-2-turbo/u,
    capability: {
      key: 'ark-doubao-2.2',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
  {
    match: /^doubao-seed-2-1-/u,
    capability: {
      key: 'ark-doubao-2.1',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'medium', 'high'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
  {
    match: /^doubao-seed-2-0-|^doubao-seed-character/u,
    capability: {
      key: 'ark-doubao-2.0',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'medium', 'high'],
      ...allowed(true),
      defaultOption: 'medium',
    },
  },
  {
    match: /^glm-5-(?:3|4)/u,
    capability: {
      key: 'ark-glm-5.3-or-5.4',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(false),
      defaultOption: 'max',
    },
  },
  {
    match: /^glm-5-2-260617/u,
    capability: {
      key: 'ark-glm-5.2',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['high', 'max'],
      ...allowed(true),
      defaultOption: 'max',
    },
  },
  {
    match: /^deepseek-v4-1-flash-/u,
    capability: {
      key: 'ark-deepseek-v4.1',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
  {
    match: /^kimi-k3-1-pro-261024/u,
    capability: {
      key: 'ark-kimi-k3.1-pro',
      dialect: 'effort',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(false),
      defaultOption: 'max',
    },
  },
  {
    match: /^deepseek-v4-(?:pro|flash)-ga-/u,
    capability: {
      key: 'ark-deepseek-v4-ga',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'high'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
];

const QIANFAN_RULES: readonly CapabilityRule[] = [
  {
    match: /^ernie-light-dt-1\.0/u,
    capability: {
      key: 'qianfan-ernie-light-dt',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(true),
      defaultOption: 'max',
    },
  },
  {
    match: /^ernie-5\.5-flash-preview/u,
    capability: {
      key: 'qianfan-ernie-5.5',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'medium', 'high'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
  {
    match: /^ernie-5\.1/u,
    capability: {
      key: 'qianfan-ernie-5.1',
      dialect: 'enable-thinking-budget',
      control: 'budget',
      ...allowed(true),
      budgetMin: 100,
    },
  },
  {
    match: /^deepseek-v4(?:\.1|-pro|-flash)/u,
    capability: {
      key: 'qianfan-deepseek',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['high', 'max'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
  {
    match: /^glm-5\.(?:3|4)/u,
    capability: {
      key: 'qianfan-glm-5.3-or-5.4',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(false),
      defaultOption: 'max',
    },
  },
  {
    match: /^glm-5\.2/u,
    capability: {
      key: 'qianfan-glm-5.2',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'medium', 'high', 'xhigh', 'max'],
      ...allowed(true),
      defaultOption: 'max',
    },
  },
  {
    match: /^glm-(?:5|5\.1)/u,
    capability: {
      key: 'qianfan-glm-hybrid',
      dialect: 'thinking-effort',
      control: 'toggle',
      ...allowed(true),
    },
  },
  {
    match: /^kimi-k3/u,
    capability: {
      key: 'qianfan-kimi-k3',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['low', 'high', 'max'],
      ...allowed(false),
      defaultOption: 'max',
    },
  },
  {
    match: /^kimi-k2\.(?:5|6)/u,
    capability: {
      key: 'qianfan-kimi-k2',
      dialect: 'thinking-effort',
      control: 'toggle',
      ...allowed(true),
    },
  },
  {
    match: /^qwen3/u,
    capability: {
      key: 'qianfan-qwen3',
      dialect: 'qwen',
      control: 'toggle',
      ...allowed(true, 'when-thinking'),
    },
  },
  {
    match: /^deepseek-r1/u,
    capability: { key: 'qianfan-deepseek-r1-fixed', dialect: 'effort', control: 'none' },
  },
  {
    match: /^ernie-.*(?:thinking|x1)|^ernie-x1/u,
    capability: {
      key: 'qianfan-ernie-thinking',
      dialect: 'thinking-effort',
      control: 'effort',
      values: ['high', 'max'],
      ...allowed(true),
      defaultOption: 'high',
    },
  },
];

const HUNYUAN_RULES: readonly CapabilityRule[] = [
  {
    match: /^hy4(?:-|$)/u,
    capability: {
      key: 'hunyuan-hy4',
      dialect: 'effort',
      control: 'effort',
      values: ['high'],
      ...allowed(true),
      defaultOption: 'high',
      offValue: 'no_think',
    },
  },
  {
    match: /^hy3(?:-|$)/u,
    capability: {
      key: 'hunyuan-hy3',
      dialect: 'effort',
      control: 'effort',
      values: ['low', 'high'],
      ...allowed(true),
      defaultOption: 'high',
      offValue: 'no_think',
    },
  },
  {
    match: /^hunyuan-t1|^hunyuan-reasoner/u,
    capability: { key: 'hunyuan-fixed-thinking', dialect: 'effort', control: 'none' },
  },
];

const SILICONFLOW_REASONING =
  /qwen(?:3|4)|deepseek-(?:r1|v3\.2|v4)|glm-(?:4\.[5-9]|5)|kimi-k[23]|minimax-m[23]|gpt-oss/u;
const SILICONFLOW_MANDATORY =
  /deepseek-r1|(?:^|-)(?:thinking|reasoner)(?:-|$)|kimi-k2\.7|kimi-k3|glm-5\.[34]/u;

function siliconFlowProfile(id: string): ReasoningProfile | null {
  if (!SILICONFLOW_REASONING.test(id)) return null;
  return reasoningProfile('siliconflow-reasoning', 'siliconflow', 'budget', [], {
    allowDisable: !SILICONFLOW_MANDATORY.test(id),
    budgetMin: 100,
    omitTemperature: 'when-thinking',
  });
}

export function providerFromConfig(config: Pick<TranslationConfig, 'baseUrl'>): ProviderId {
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
  return lower.split('/').at(-1) ?? lower;
}

function genericModelProfile(model: string): ReasoningProfile | null {
  const id = modelId(model);
  return (
    fromRules(id, OPENAI_RULES) ??
    fromRules(id, GEMINI_RULES) ??
    fromRules(id, KIMI_RULES) ??
    fromRules(id, GLM_RULES) ??
    fromRules(id, DEEPSEEK_RULES) ??
    fromRules(id, QWEN_RULES) ??
    fromRules(id, HUNYUAN_RULES)
  );
}

function asOpenRouterProfile(base: ReasoningProfile | null): ReasoningProfile {
  if (base === null || base.control === 'none') {
    return reasoningProfile(
      'openrouter-fallback',
      'openrouter',
      'effort',
      ['low', 'medium', 'high'],
      {
        allowDisable: true,
        defaultOption: 'medium',
        omitTemperature: 'when-thinking',
      },
    );
  }
  const openRouterOptions =
    base.options.length > 0
      ? base.options
      : reasoningOptions(base.control === 'toggle' ? ['low', 'medium', 'high'] : []);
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
    return reasoningProfile('ollama-gpt-oss', 'effort', 'effort', ['low', 'medium', 'high'], {
      allowDisable: true,
      defaultOption: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  if (/qwen3|deepseek-r1/u.test(id)) {
    return reasoningProfile('ollama-thinking', 'effort', 'toggle', [], {
      allowDisable: true,
      onValue: 'medium',
      offValue: 'none',
      omitTemperature: 'always',
    });
  }
  return null;
}

function lmStudioProfile(model: string): ReasoningProfile | null {
  if (!/gpt-oss/u.test(modelId(model))) return null;
  return reasoningProfile('lmstudio-gpt-oss', 'effort', 'effort', ['low', 'medium', 'high'], {
    allowDisable: true,
    defaultOption: 'medium',
    offValue: 'none',
    omitTemperature: 'always',
  });
}

const PROVIDER_RULES: Partial<Record<ProviderId, readonly CapabilityRule[]>> = {
  openai: OPENAI_RULES,
  gemini: GEMINI_RULES,
  kimi: KIMI_RULES,
  glm: GLM_RULES,
  deepseek: DEEPSEEK_RULES,
  qwen: QWEN_RULES,
  ark: ARK_RULES,
  qianfan: QIANFAN_RULES,
  hunyuan: HUNYUAN_RULES,
};

export function resolveStaticReasoningProfile(
  config: Pick<TranslationConfig, 'baseUrl' | 'model'>,
): ReasoningProfile {
  const provider = providerFromConfig(config);
  const model = config.model.trim();
  const id = modelId(model);
  let resolved: ReasoningProfile | null;
  if (provider === 'openrouter') {
    resolved = asOpenRouterProfile(genericModelProfile(model));
  } else if (provider === 'ollama') {
    resolved = ollamaStaticProfile(model);
  } else if (provider === 'lmstudio') {
    resolved = lmStudioProfile(model);
  } else if (provider === 'siliconflow') {
    resolved = siliconFlowProfile(id);
  } else if (provider === 'custom') {
    resolved = genericModelProfile(model);
  } else {
    resolved = fromRules(id, PROVIDER_RULES[provider] ?? []);
  }
  return resolved ?? noneReasoningProfile(`${provider}-unsupported`);
}
