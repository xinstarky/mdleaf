import { describe, expect, it, vi } from 'vitest';
import {
  buildReasoningRequest,
  discoverReasoningProfile,
  resolveReasoningProfile,
} from '../../src/ai/ai-reasoning.js';

function config(baseUrl: string, model: string, apiKey = 'k') {
  return { baseUrl, model, apiKey };
}

describe('ai-reasoning profiles', () => {
  it('OpenAI 按具体模型给出官方档位，off 使用 none 或隐藏关闭开关', () => {
    const gpt55 = resolveReasoningProfile(config('https://api.openai.com/v1', 'gpt-5.5'));
    expect(gpt55.control).toBe('effort');
    expect(gpt55.allowDisable).toBe(true);
    expect(gpt55.options.map((option) => option.value)).toEqual(['low', 'medium', 'high', 'xhigh']);
    expect(buildReasoningRequest(gpt55, { enabled: false, option: 'high' })?.fields).toEqual({
      reasoning_effort: 'none',
    });

    const gpt63 = resolveReasoningProfile(config('https://api.openai.com/v1', 'gpt-6.3-astra'));
    expect(gpt63.allowDisable).toBe(false);
    const built = buildReasoningRequest(gpt63, { enabled: false, option: 'high' });
    expect(built?.fields.reasoning_effort).toBe('high');
    expect(built?.omitTemperature).toBe(true);
  });

  it('Kimi K3 固定思考、low/high/max，K2.6 仅发送 thinking 开关', () => {
    const k3 = resolveReasoningProfile(config('https://api.moonshot.cn/v1', 'kimi-k3.1-pro'));
    expect(k3.options.map((option) => option.value)).toEqual(['low', 'high', 'max']);
    expect(k3.allowDisable).toBe(false);
    expect(buildReasoningRequest(k3, { enabled: false, option: 'high' })?.fields).toEqual({
      reasoning_effort: 'high',
    });

    const k26 = resolveReasoningProfile(config('https://api.moonshot.cn/v1', 'kimi-k2.6'));
    expect(k26.control).toBe('toggle');
    expect(buildReasoningRequest(k26, { enabled: true, option: '' })?.fields).toEqual({
      thinking: { type: 'enabled' },
    });
    expect(buildReasoningRequest(k26, { enabled: false, option: '' })?.fields).toEqual({
      thinking: { type: 'disabled' },
    });
  });

  it('GLM-5.4 与 GLM-4.6、DeepSeek V4 使用各自官方字段', () => {
    const glm54 = resolveReasoningProfile(
      config('https://open.bigmodel.cn/api/paas/v4', 'glm-5.4'),
    );
    expect(glm54.allowDisable).toBe(false);
    expect(glm54.options.map((option) => option.value)).toEqual(['low', 'high', 'max']);
    expect(buildReasoningRequest(glm54, { enabled: true, option: 'max' })?.fields).toEqual({
      thinking: { type: 'enabled' },
      reasoning_effort: 'max',
    });

    const glm46 = resolveReasoningProfile(
      config('https://open.bigmodel.cn/api/paas/v4', 'glm-4.6'),
    );
    expect(glm46.control).toBe('toggle');
    expect(buildReasoningRequest(glm46, { enabled: false, option: '' })?.fields).toEqual({
      thinking: { type: 'disabled' },
    });

    const deepseek = resolveReasoningProfile(config('https://api.deepseek.com', 'deepseek-v4-pro'));
    expect(deepseek.options.map((option) => option.value)).toEqual(['low', 'high', 'max']);
    expect(buildReasoningRequest(deepseek, { enabled: true, option: 'high' })?.fields).toEqual({
      thinking: { type: 'enabled' },
      reasoning_effort: 'high',
    });
  });

  it('Qwen 文本模型使用 enable_thinking，Omni 使用 low/medium/xhigh', () => {
    const qwen = resolveReasoningProfile(
      config('https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen4-max'),
    );
    expect(qwen.control).toBe('toggle');
    expect(buildReasoningRequest(qwen, { enabled: true, option: '' })?.fields).toEqual({
      enable_thinking: true,
    });

    const omni = resolveReasoningProfile(
      config('https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen3.8-omni-flash'),
    );
    expect(omni.options.map((option) => option.value)).toEqual(['low', 'medium', 'xhigh']);
    expect(buildReasoningRequest(omni, { enabled: true, option: 'xhigh' })?.fields).toEqual({
      reasoning_effort: 'xhigh',
    });
    expect(buildReasoningRequest(omni, { enabled: false, option: 'xhigh' })?.fields).toEqual({
      reasoning_effort: 'none',
    });
  });

  it('Gemini 按具体代际和型号限制档位，2.5 可关闭而 3/4 固定思考', () => {
    const helium = resolveReasoningProfile(
      config('https://generativelanguage.googleapis.com/v1beta/openai/', 'gemini-helium'),
    );
    expect(helium.allowDisable).toBe(false);
    expect(helium.options.map((option) => option.value)).toEqual([
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
    ]);
    expect(buildReasoningRequest(helium, { enabled: true, option: 'xhigh' })?.fields).toEqual({
      reasoning_effort: 'xhigh',
    });

    const gemini25 = resolveReasoningProfile(
      config('https://generativelanguage.googleapis.com/v1beta/openai/', 'gemini-2.5-pro'),
    );
    expect(gemini25.allowDisable).toBe(true);
    expect(buildReasoningRequest(gemini25, { enabled: false, option: 'high' })?.fields).toEqual({
      reasoning_effort: 'none',
    });
  });

  it('硅基流动使用 enable_thinking 与 thinking_budget，官方固定思考模型隐藏开关', () => {
    const hybrid = resolveReasoningProfile(
      config('https://api.siliconflow.cn/v1', 'Pro/deepseek-ai/DeepSeek-V3.2'),
    );
    expect(hybrid.control).toBe('budget');
    expect(hybrid.allowDisable).toBe(true);
    expect(
      buildReasoningRequest(hybrid, { enabled: true, option: '', budget: 4096 })?.fields,
    ).toEqual({ enable_thinking: true, thinking_budget: 4096 });

    const fixed = resolveReasoningProfile(
      config('https://api.siliconflow.cn/v1', 'deepseek-ai/DeepSeek-R1'),
    );
    expect(fixed.allowDisable).toBe(false);
    expect(fixed.control).toBe('budget');
  });

  it('火山、千帆、腾讯按各自官方档位映射，不再共用三档', () => {
    const ark = resolveReasoningProfile(
      config('https://ark.cn-beijing.volces.com/api/v3', 'doubao-seed-2-2-turbo-261215'),
    );
    expect(ark.options.map((option) => option.value)).toEqual(['low', 'high', 'max']);
    expect(ark.defaultOption).toBe('high');

    const qianfan = resolveReasoningProfile(
      config('https://qianfan.baidubce.com/v2', 'ernie-5.5-flash-preview'),
    );
    expect(qianfan.options.map((option) => option.value)).toEqual(['low', 'medium', 'high']);
    expect(buildReasoningRequest(qianfan, { enabled: true, option: 'medium' })?.fields).toEqual({
      thinking: { type: 'enabled' },
      reasoning_effort: 'medium',
    });

    const hy3 = resolveReasoningProfile(config('https://api.hunyuan.cloud.tencent.com/v1', 'hy3'));
    expect(hy3.options.map((option) => option.value)).toEqual(['low', 'high']);
    expect(buildReasoningRequest(hy3, { enabled: false, option: 'high' })?.fields).toEqual({
      reasoning_effort: 'no_think',
    });

    const hy4 = resolveReasoningProfile(config('https://api.hunyuan.cloud.tencent.com/v1', 'hy4'));
    expect(hy4.options.map((option) => option.value)).toEqual(['high']);
    expect(buildReasoningRequest(hy4, { enabled: true, option: 'high' })?.fields).toEqual({
      reasoning_effort: 'high',
    });
  });

  it('已知服务商和自定来源的未知模型均回退为最小参数集', () => {
    const openaiUnknown = resolveReasoningProfile(
      config('https://api.openai.com/v1', 'future-unlisted-model'),
    );
    expect(openaiUnknown.key).toBe('openai-unsupported');
    expect(openaiUnknown.control).toBe('none');
    expect(buildReasoningRequest(openaiUnknown, { enabled: true, option: 'high' })).toBeUndefined();

    const customUnknown = resolveReasoningProfile(
      config('https://models.example.com/v1', 'custom-model'),
    );
    expect(customUnknown.key).toBe('custom-unsupported');
    expect(buildReasoningRequest(customUnknown, { enabled: true, option: 'high' })).toBeUndefined();
  });
});

describe('ai-reasoning discovery', () => {
  it('OpenRouter 读取模型元数据中的 supported_efforts、默认值和 mandatory', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: [
          {
            id: 'openai/gpt-5.5',
            reasoning: {
              supported_efforts: ['high', 'medium', 'low'],
              default_effort: 'medium',
              mandatory: false,
            },
          },
        ],
      }),
    }));
    const discovered = await discoverReasoningProfile(
      config('https://openrouter.ai/api/v1', 'openai/gpt-5.5'),
      fetchImpl,
    );
    expect(discovered?.dialect).toBe('openrouter');
    expect(discovered?.options.map((option) => option.value)).toEqual(['high', 'medium', 'low']);
    expect(buildReasoningRequest(discovered!, { enabled: true, option: 'high' })?.fields).toEqual({
      reasoning: { enabled: true, effort: 'high' },
    });
  });

  it('Ollama 通过 /api/show 读取模型声明的思考等级', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        thinking: { values: ['low', 'medium', 'high'], default: 'medium' },
      }),
    }));
    const discovered = await discoverReasoningProfile(
      config('http://127.0.0.1:11434/v1', 'gpt-oss'),
      fetchImpl,
    );
    expect(discovered?.options.map((option) => option.value)).toEqual(['low', 'medium', 'high']);
    expect(discovered?.allowDisable).toBe(false);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:11434/api/show');
    expect(JSON.parse(String(init.body))).toEqual({ model: 'gpt-oss' });
  });
});
