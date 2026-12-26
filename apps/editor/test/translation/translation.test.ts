// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { ProviderCategory } from '../../src/translation/translation.js';
import {
  buildTranslationMessages,
  CUSTOM_PROVIDER_ID,
  chatCompletion,
  chatCompletionsUrl,
  describeTranslationError,
  effectiveTargetLanguage,
  findProviderByBaseUrl,
  findProviderById,
  isLocalTranslationEndpoint,
  listModels,
  modelsUrl,
  NATIVE_STORED_API_KEY_HEADER,
  normalizeTranslationBaseUrl,
  parseGlossary,
  streamChatCompletion,
  stripCodeFence,
  TRANSLATION_PROVIDERS,
  TranslationError,
  translateMarkdown,
  translationConfigured,
  translationMissingFieldLabel,
  translationMissingFields,
} from '../../src/translation/translation.js';

const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'test-model' };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function chatResponse(content: string, finishReason = 'stop'): Response {
  return jsonResponse({
    choices: [{ message: { role: 'assistant', content }, finish_reason: finishReason }],
  });
}

describe('translation config', () => {
  it('配置完整性检查地址、模型与远程端点 API Key', () => {
    expect(translationConfigured({ baseUrl: '', apiKey: 'k', model: 'm' })).toBe(false);
    expect(translationConfigured({ baseUrl: 'https://a', apiKey: 'k', model: '' })).toBe(false);
    expect(translationConfigured({ baseUrl: 'https://a', apiKey: '', model: 'm' })).toBe(false);
    expect(translationConfigured({ baseUrl: 'https://a', apiKey: '  ', model: 'm' })).toBe(false);
    expect(translationConfigured({ baseUrl: ' https://a ', apiKey: 'sk', model: 'm' })).toBe(true);
    expect(
      translationConfigured({ baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'm' }),
    ).toBe(true);
  });

  it('translationMissingFields 按地址、模型、API Key 顺序返回，空地址不列 API Key', () => {
    expect(translationMissingFields({ baseUrl: '', apiKey: '', model: '' })).toEqual([
      'baseUrl',
      'model',
    ]);
    expect(translationMissingFields({ baseUrl: '  ', apiKey: '', model: 'm' })).toEqual([
      'baseUrl',
    ]);
    expect(
      translationMissingFields({ baseUrl: 'https://api.example.com/v1', apiKey: '', model: '' }),
    ).toEqual(['model', 'apiKey']);
    expect(
      translationMissingFields({ baseUrl: 'https://api.example.com/v1', apiKey: '  ', model: 'm' }),
    ).toEqual(['apiKey']);
    expect(
      translationMissingFields({ baseUrl: 'https://api.example.com/v1', apiKey: 'sk', model: 'm' }),
    ).toEqual([]);
    expect(
      translationMissingFields({ baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'm' }),
    ).toEqual([]);
  });

  it('isLocalTranslationEndpoint 识别本机、私有网段与内置本地服务商', () => {
    for (const url of [
      'http://127.0.0.1:11434/v1',
      'http://127.0.0.1:1234/v1',
      'http://localhost:11434/v1',
      'http://app.localhost/v1',
      'http://myhost.local/v1',
      'http://0.0.0.0:8080/v1',
      'http://[::1]:11434/v1',
      'http://10.0.0.5/v1',
      'http://192.168.1.20:8000/v1',
      'http://172.16.0.1/v1',
      'http://172.31.255.1/v1',
      'http://[fc00::1]/v1',
      'http://[fd12:3456::1]:8080/v1',
      'http://[fe80::1]:8080/v1',
    ]) {
      expect(isLocalTranslationEndpoint(url), url).toBe(true);
    }
    for (const url of [
      'https://api.example.com/v1',
      'https://api.deepseek.com',
      'http://172.15.0.1/v1',
      'http://172.32.0.1/v1',
      'http://192.169.1.1/v1',
      'http://11.0.0.1/v1',
      'not a url',
      '',
    ]) {
      expect(isLocalTranslationEndpoint(url), url).toBe(false);
    }
  });

  it('translationMissingFieldLabel 返回中文字段标签', () => {
    expect(translationMissingFieldLabel('baseUrl')).toBe('API 地址');
    expect(translationMissingFieldLabel('model')).toBe('模型');
    expect(translationMissingFieldLabel('apiKey')).toBe('API Key');
  });

  it('目标语言留空时按界面语言给默认值', () => {
    expect(effectiveTargetLanguage('', 'zh')).toBe('English');
    expect(effectiveTargetLanguage('', 'en')).toBe('中文');
    expect(effectiveTargetLanguage(' 日本語 ', 'zh')).toBe('日本語');
  });

  it('补齐 /chat/completions，已带后缀时不重复拼接', () => {
    expect(chatCompletionsUrl('https://api.example.com/v1')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(chatCompletionsUrl('https://api.example.com/v1/')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(chatCompletionsUrl('https://api.example.com/v1/chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(chatCompletionsUrl('http://127.0.0.1:11434')).toBe(
      'http://127.0.0.1:11434/chat/completions',
    );
  });

  it('各内置服务商的 baseUrl 均拼接到正确的 /chat/completions', () => {
    expect(chatCompletionsUrl('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/chat/completions',
    );
    expect(chatCompletionsUrl('https://open.bigmodel.cn/api/paas/v4')).toBe(
      'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    );
    expect(chatCompletionsUrl('https://generativelanguage.googleapis.com/v1beta/openai/')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    );
    expect(chatCompletionsUrl('https://openrouter.ai/api/v1')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
    expect(chatCompletionsUrl('http://127.0.0.1:11434/v1')).toBe(
      'http://127.0.0.1:11434/v1/chat/completions',
    );
    expect(chatCompletionsUrl('https://api.moonshot.cn/v1')).toBe(
      'https://api.moonshot.cn/v1/chat/completions',
    );
  });

  it('桌面端在请求前拒绝会被 CSP 阻止的明文私网地址', () => {
    const target = window as unknown as {
      __TAURI__?: { core?: { invoke?: () => Promise<unknown> } };
    };
    target.__TAURI__ = { core: { invoke: async () => null } };
    try {
      for (const baseUrl of [
        'http://192.168.1.20:11434/v1',
        'http://models.local/v1',
        'http://0.0.0.0:11434/v1',
      ]) {
        expect(() => chatCompletionsUrl(baseUrl)).toThrow(TranslationError);
        try {
          chatCompletionsUrl(baseUrl);
        } catch (error) {
          expect((error as TranslationError).code).toBe('unsupported-endpoint');
        }
      }
      expect(chatCompletionsUrl('http://localhost:11434/v1')).toBe(
        'http://localhost:11434/v1/chat/completions',
      );
      expect(chatCompletionsUrl('https://192.168.1.20:11434/v1')).toBe(
        'https://192.168.1.20:11434/v1/chat/completions',
      );
    } finally {
      delete target.__TAURI__;
    }
  });

  it('自定义接口标识不在内置服务商目录中', () => {
    expect(CUSTOM_PROVIDER_ID).toBe('custom');
    const ids: readonly string[] = TRANSLATION_PROVIDERS.map((provider) => provider.id);
    expect(ids.includes(CUSTOM_PROVIDER_ID)).toBe(false);
    expect(findProviderById(CUSTOM_PROVIDER_ID)).toBeUndefined();
    expect(findProviderById('deepseek')?.id).toBe('deepseek');
  });

  it('规范化 API 地址用于服务商匹配', () => {
    expect(normalizeTranslationBaseUrl(' HTTPS://API.Example.com/v1/chat/completions/ ')).toBe(
      'https://api.example.com/v1',
    );
    expect(normalizeTranslationBaseUrl('http://127.0.0.1:11434/v1//')).toBe(
      'http://127.0.0.1:11434/v1',
    );
  });

  it('modelsUrl 拼接 /models，兼容 /chat/completions 后缀', () => {
    expect(modelsUrl('https://api.deepseek.com')).toBe('https://api.deepseek.com/models');
    expect(modelsUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1/models');
    expect(modelsUrl('https://x/v1/chat/completions')).toBe('https://x/v1/models');
    expect(modelsUrl('https://generativelanguage.googleapis.com/v1beta/openai/')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/models',
    );
    expect(modelsUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1/models');
    expect(modelsUrl('https://api.example.com/v1/#frag')).toBe('https://api.example.com/v1/models');
  });

  it('modelsUrl 拒绝空地址与非法地址', () => {
    expect(() => modelsUrl('')).toThrow(TranslationError);
    try {
      modelsUrl('');
    } catch (error) {
      expect((error as TranslationError).code).toBe('missing-config');
    }
    for (const bad of ['not a url', 'file:///tmp/x', 'javascript:alert(1)']) {
      expect(() => modelsUrl(bad)).toThrow(TranslationError);
    }
    try {
      modelsUrl('file:///tmp/x');
    } catch (error) {
      expect((error as TranslationError).code).toBe('invalid-url');
    }
  });

  it('服务商目录包含 13 家主流服务商且字段完整', () => {
    expect(TRANSLATION_PROVIDERS).toHaveLength(13);
    const ids = TRANSLATION_PROVIDERS.map((provider) => provider.id);
    expect(new Set(ids).size).toBe(ids.length);
    const baseUrls = TRANSLATION_PROVIDERS.map((provider) => provider.baseUrl);
    expect(new Set(baseUrls).size).toBe(baseUrls.length);
    expect(ids).toEqual([
      'deepseek',
      'qwen',
      'kimi',
      'glm',
      'ark',
      'qianfan',
      'hunyuan',
      'siliconflow',
      'openai',
      'gemini',
      'openrouter',
      'ollama',
      'lmstudio',
    ]);
    const expectedCategories: ProviderCategory[] = [
      'cn',
      'cn',
      'cn',
      'cn',
      'cn',
      'cn',
      'cn',
      'cn',
      'global',
      'global',
      'global',
      'local',
      'local',
    ];
    expect(TRANSLATION_PROVIDERS.map((provider) => provider.category)).toEqual(expectedCategories);
    const expected: Record<string, { label: string; baseUrl: string }> = {
      deepseek: {
        label: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com',
      },
      qwen: {
        label: '通义千问',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      },
      kimi: {
        label: 'Kimi',
        baseUrl: 'https://api.moonshot.cn/v1',
      },
      glm: {
        label: '智谱 GLM',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      },
      ark: {
        label: '火山方舟',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      },
      qianfan: {
        label: '百度千帆',
        baseUrl: 'https://qianfan.baidubce.com/v2',
      },
      hunyuan: {
        label: '腾讯混元',
        baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
      },
      siliconflow: {
        label: '硅基流动',
        baseUrl: 'https://api.siliconflow.cn/v1',
      },
      openai: {
        label: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
      },
      gemini: {
        label: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      },
      openrouter: {
        label: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
      },
      ollama: {
        label: 'Ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
      },
      lmstudio: {
        label: 'LM Studio',
        baseUrl: 'http://127.0.0.1:1234/v1',
      },
    };
    for (const provider of TRANSLATION_PROVIDERS) {
      expect(provider.label).toBe(expected[provider.id]?.label);
      expect(provider.baseUrl).toBe(expected[provider.id]?.baseUrl);
      expect('defaultModel' in provider).toBe(false);
      expect('models' in provider).toBe(false);
      expect(provider.keyPlaceholder).not.toBe('');
      expect(TRANSLATION_PROVIDERS.find((p) => p.baseUrl === provider.baseUrl)).toBe(provider);
    }
    expect(findProviderById('unknown')).toBeUndefined();
  });

  it('按 baseUrl 匹配服务商：忽略大小写、尾部斜杠与 /chat/completions，自定义地址不匹配', () => {
    expect(findProviderByBaseUrl('https://api.deepseek.com')?.id).toBe('deepseek');
    expect(findProviderByBaseUrl('  https://API.DeepSeek.com/  ')?.id).toBe('deepseek');
    expect(findProviderByBaseUrl('https://api.deepseek.com/chat/completions')?.id).toBe('deepseek');
    expect(findProviderByBaseUrl('https://api.deepseek.com/v1')?.id).toBeUndefined();
    expect(
      findProviderByBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai/')?.id,
    ).toBe('gemini');
    expect(
      findProviderByBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai')?.id,
    ).toBe('gemini');
    expect(
      findProviderByBaseUrl(
        'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      )?.id,
    ).toBe('gemini');
    expect(findProviderByBaseUrl('https://ark.cn-beijing.volces.com/api/v3')?.id).toBe('ark');
    expect(findProviderByBaseUrl('http://127.0.0.1:1234/v1')?.id).toBe('lmstudio');
    expect(findProviderByBaseUrl('https://api.example.com/v1')).toBeUndefined();
    expect(findProviderByBaseUrl('')).toBeUndefined();
  });

  it('拒绝非法地址和非 http(s) 协议', () => {
    for (const bad of ['', 'not a url', 'file:///tmp/x', 'javascript:alert(1)']) {
      expect(() => chatCompletionsUrl(bad)).toThrow(TranslationError);
    }
    try {
      chatCompletionsUrl('file:///tmp/x');
    } catch (error) {
      expect((error as TranslationError).code).toBe('invalid-url');
    }
  });

  it('提示词包含目标语言与 Markdown 保真要求', () => {
    const messages = buildTranslationMessages('# Hi', '日本語');
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('日本語');
    expect(messages[0]?.content).toContain('Do not translate: code blocks');
    expect(messages[1]).toEqual({ role: 'user', content: '# Hi' });
  });

  it('解析术语表：忽略空行、注释、无等号与空侧，重复原文后者覆盖', () => {
    expect(parseGlossary(undefined)).toEqual([]);
    expect(parseGlossary('')).toEqual([]);
    expect(parseGlossary('\n  # 注释\n没有等号\n=空原文\n空译文=\n')).toEqual([]);
    expect(
      parseGlossary(
        ' OpenAI = OpenAI \r\n\r\n提示块 = callout\n# 注释=忽略\nfoo=bar\n提示块=admonition\n',
      ),
    ).toEqual([
      { source: 'OpenAI', target: 'OpenAI' },
      { source: '提示块', target: 'admonition' },
      { source: 'foo', target: 'bar' },
    ]);
    expect(parseGlossary('A=B\rC=D')).toEqual([
      { source: 'A', target: 'B' },
      { source: 'C', target: 'D' },
    ]);
  });

  it('提示词按需追加术语表约束，不含术语表时保持原样', () => {
    const plain = buildTranslationMessages('# Hi', 'English')[0]?.content ?? '';
    const commented = buildTranslationMessages('# Hi', 'English', '# 注释\n\n')[0]?.content ?? '';
    expect(commented).toBe(plain);
    expect(plain).not.toContain('glossary translations');

    const withTerms = buildTranslationMessages(
      '# Hi',
      'English',
      '提示块=callout\nOpenAI=OpenAI',
    )[0]?.content;
    expect(withTerms).toContain(plain);
    expect(withTerms).toContain('Always use these glossary translations for the specified terms:');
    expect(withTerms).toContain('- 提示块 => callout');
    expect(withTerms).toContain('- OpenAI => OpenAI');
  });
});

describe('stripCodeFence', () => {
  it('剥掉包住全文的 markdown 围栏', () => {
    expect(stripCodeFence('```markdown\n# 标题\n\n正文\n```')).toBe('# 标题\n\n正文');
    expect(stripCodeFence('```\nhello\n```')).toBe('hello');
  });

  it('保留正文里的代码块与首行缩进', () => {
    const doc = '    缩进代码\n\n```ts\nconst x = 1;\n```';
    expect(stripCodeFence(doc)).toBe(doc);
    expect(stripCodeFence('\n\n# 标题\n')).toBe('# 标题');
  });
});

describe('translateMarkdown', () => {
  it('发送 OpenAI 兼容请求并返回译文', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('# Hello'));
    const result = await translateMarkdown({
      config,
      targetLanguage: 'English',
      text: '# 你好',
      fetchImpl,
    });
    expect(result).toBe('# Hello');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(String(init.body)) as {
      model: string;
      stream: boolean;
      temperature: number;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(false);
    expect(body.temperature).toBe(0.2);
    expect(body.messages[1]).toEqual({ role: 'user', content: '# 你好' });
  });

  it('配置术语表时请求体 system 包含术语约束', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('# Callout'));
    await translateMarkdown({
      config: { ...config, glossary: '提示块=callout' },
      targetLanguage: 'English',
      text: '# 提示块',
      fetchImpl,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]?.role).toBe('system');
    expect(body.messages[0]?.content).toContain('- 提示块 => callout');
  });

  it('API Key 为空时不发送 Authorization（本地服务）', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('ok'));
    await translateMarkdown({
      config: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'qwen' },
      targetLanguage: 'English',
      text: '你好',
      fetchImpl,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('桌面密钥库已配置时只发送原生凭据引用，不携带明文 Key', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('ok'));
    await translateMarkdown({
      config: {
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        apiKeyStored: true,
        model: 'model',
      },
      targetLanguage: 'English',
      text: '你好',
      fetchImpl,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers[NATIVE_STORED_API_KEY_HEADER]).toBe('1');
    expect(
      translationMissingFields({
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        apiKeyStored: true,
        model: 'model',
      }),
    ).toEqual([]);
  });

  it('缺少配置时不发请求', async () => {
    const fetchImpl = vi.fn();
    await expect(
      translateMarkdown({
        config: { baseUrl: '', apiKey: '', model: '' },
        targetLanguage: 'English',
        text: 'x',
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'missing-config' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('剥掉整体围栏并保留正文', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('```markdown\n# Title\n```'));
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: '# 标题', fetchImpl }),
    ).resolves.toBe('# Title');
  });

  it('finish_reason=length 视为截断', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('# partial', 'length'));
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl }),
    ).rejects.toMatchObject({ code: 'truncated' });
  });

  it('空译文报错', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('   \n'));
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl }),
    ).rejects.toMatchObject({ code: 'empty' });
  });

  it('401/403 归为鉴权错误并带上服务端消息', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { message: 'invalid api key' } }, 401),
    );
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl }),
    ).rejects.toMatchObject({ code: 'auth', status: 401, detail: 'invalid api key' });
  });

  it('429 与其它 HTTP 错误分类', async () => {
    const rate = vi.fn(async () => jsonResponse({ error: { message: 'slow down' } }, 429));
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl: rate }),
    ).rejects.toMatchObject({ code: 'rate-limit' });
    const http = vi.fn(async () => new Response('bad gateway', { status: 502 }));
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl: http }),
    ).rejects.toMatchObject({ code: 'http', status: 502 });
  });

  it('非 JSON 或缺少 choices 的响应归为 invalid-response', async () => {
    const badJson = vi.fn(async () => new Response('<html>oops</html>', { status: 200 }));
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl: badJson }),
    ).rejects.toMatchObject({ code: 'invalid-response' });
    const noChoices = vi.fn(async () => jsonResponse({ choices: [] }));
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl: noChoices }),
    ).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('网络失败归为 network', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      translateMarkdown({ config, targetLanguage: 'English', text: 'x', fetchImpl }),
    ).rejects.toMatchObject({ code: 'network' });
  });

  it('外部取消归为 aborted', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
          controller.abort();
        }),
    );
    await expect(
      translateMarkdown({
        config,
        targetLanguage: 'English',
        text: 'x',
        fetchImpl,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'aborted' });
  });

  it('超时归为 timeout', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    await expect(
      translateMarkdown({
        config,
        targetLanguage: 'English',
        text: 'x',
        fetchImpl,
        timeoutMs: 10,
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('错误文案按 code 映射为可读提示', () => {
    expect(describeTranslationError(new TranslationError('auth', 'x'))).toContain('API Key');
    expect(describeTranslationError(new TranslationError('rate-limit', 'x'))).toContain('频繁');
    expect(describeTranslationError(new TranslationError('empty-models', 'x'))).toBe(
      '未从服务获取到任何可用模型',
    );
    expect(
      describeTranslationError(
        new TranslationError('http', 'x', { status: 404, detail: 'no model' }),
      ),
    ).toBe('翻译服务返回错误（HTTP 404）：no model');
    expect(describeTranslationError(new Error('boom'))).toBe('翻译失败：boom');
  });
});

describe('listModels', () => {
  it('请求 GET /models 并去重、排序模型 ID', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ data: [{ id: 'b' }, { id: 'a' }, { id: 'a' }, { id: '' }, { foo: 1 }] }),
    );
    const result = await listModels({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      fetchImpl,
    });
    expect(result).toEqual(['a', 'b']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/models');
    expect(init.method).toBe('GET');
    const headers = init.headers as Record<string, string>;
    expect(headers.Accept).toBe('application/json');
    expect(headers.Authorization).toBe('Bearer sk-test');
  });

  it('API Key 为空时不带 Authorization', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: [{ id: 'm' }] }));
    await listModels({ baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '  ', fetchImpl });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('兼容 models 数组与字符串项、name 字段', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ models: [{ name: 'x' }, { id: 'y' }, ' z ', { id: '' }, 42] }),
    );
    await expect(
      listModels({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', fetchImpl }),
    ).resolves.toEqual(['x', 'y', 'z']);

    const stringsFetch = vi.fn(async () => jsonResponse({ data: ['b', 'a'] }));
    await expect(
      listModels({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', fetchImpl: stringsFetch }),
    ).resolves.toEqual(['a', 'b']);
  });

  it('401/429/500 错误分类并带上服务端消息', async () => {
    const auth = vi.fn(async () => jsonResponse({ error: { message: 'bad key' } }, 401));
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: auth }),
    ).rejects.toMatchObject({ code: 'auth', status: 401, detail: 'bad key' });

    const rate = vi.fn(async () => jsonResponse({ error: { message: 'slow down' } }, 429));
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: rate }),
    ).rejects.toMatchObject({ code: 'rate-limit', status: 429 });

    const server = vi.fn(async () => jsonResponse({ error: { message: 'boom' } }, 500));
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: server }),
    ).rejects.toMatchObject({ code: 'http', status: 500, detail: 'boom' });
  });

  it('非 JSON、空列表与网络失败分别报错', async () => {
    const badJson = vi.fn(async () => new Response('<html>oops</html>', { status: 200 }));
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: badJson }),
    ).rejects.toMatchObject({ code: 'invalid-response' });

    const empty = vi.fn(async () => jsonResponse({ data: [{ id: ' ' }, { foo: 1 }] }));
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: empty }),
    ).rejects.toMatchObject({ code: 'empty-models' });

    const invalidShape = vi.fn(async () => jsonResponse({ nope: [] }));
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: invalidShape }),
    ).rejects.toMatchObject({ code: 'empty-models' });

    const network = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: network }),
    ).rejects.toMatchObject({ code: 'network' });
  });

  it('外部取消归为 aborted，超时归为 timeout', async () => {
    const controller = new AbortController();
    const abortFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
          controller.abort();
        }),
    );
    await expect(
      listModels({
        baseUrl: 'https://x/v1',
        apiKey: 'k',
        fetchImpl: abortFetch,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'aborted' });

    const timeoutFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    await expect(
      listModels({ baseUrl: 'https://x/v1', apiKey: 'k', fetchImpl: timeoutFetch, timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('chatCompletion', () => {
  it('发送自定义消息与温度并剥离整体围栏', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('```md\n# 完成\n```'));
    const messages = [
      { role: 'system' as const, content: 'system prompt' },
      { role: 'user' as const, content: '请润色' },
    ];
    await expect(chatCompletion({ config, messages, temperature: 0.3, fetchImpl })).resolves.toBe(
      '# 完成',
    );

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(String(init.body)) as {
      model: string;
      stream: boolean;
      temperature: number;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('test-model');
    expect(body.temperature).toBe(0.3);
    expect(body.stream).toBe(false);
    expect(body.messages).toEqual(messages);
  });

  it('缺少配置时不发请求', async () => {
    const fetchImpl = vi.fn();
    await expect(
      chatCompletion({
        config: { baseUrl: ' ', apiKey: '', model: 'm' },
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'missing-config' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

function sseResponse(chunks: (string | Uint8Array)[], contentType = 'text/event-stream'): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': contentType } });
}

function deltaEvent(content: unknown): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
}

describe('streamChatCompletion', () => {
  it('深度思考请求发送 reasoning_effort 且不携带 temperature', async () => {
    const fetchImpl = vi.fn(async () => sseResponse([deltaEvent('深入回答'), 'data: [DONE]\n\n']));
    const deltas: string[] = [];
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: '分析一下' }],
        temperature: 0.4,
        reasoning: { fields: { reasoning_effort: 'medium' }, omitTemperature: true },
        fetchImpl,
        onDelta: (delta) => deltas.push(delta),
      }),
    ).resolves.toBe('深入回答');
    expect(deltas).toEqual(['深入回答']);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.reasoning_effort).toBe('medium');
    expect(body.stream).toBe(true);
    expect('temperature' in body).toBe(false);
  });

  it('解析跨 chunk、多行 data、忽略注释与空事件并按顺序回调 onDelta', async () => {
    const chunks = [
      ': keep-alive\n\n',
      'data: {"choices":[{"delta":{"content":"你',
      '好"}}]}\n\n',
      'data: {"choices":[{"delta":\ndata: {"content":" world"}}]}\n\n',
      deltaEvent([{ type: 'text', text: '!' }, { text: '?' }]),
      'data: {not json}\n\n',
      'data: [DO',
      'NE]\n\n',
      'data: {"choices":[{"delta":{"content":"ignored"}}]}\n\n',
    ];
    const fetchImpl = vi.fn(async () => sseResponse(chunks));
    const deltas: string[] = [];
    const result = await streamChatCompletion({
      config,
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.4,
      fetchImpl,
      onDelta: (delta) => deltas.push(delta),
    });
    expect(deltas).toEqual(['你好', ' world', '!?']);
    expect(result).toBe('你好 world!?');

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(String(init.body)) as {
      model: string;
      stream: boolean;
      temperature: number;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(true);
    expect(body.temperature).toBe(0.4);
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('正确解码跨 chunk 拆分的多字节 UTF-8 字符并处理结尾无空行事件', async () => {
    const encoder = new TextEncoder();
    const prefix = encoder.encode('data: {"choices":[{"delta":{"content":"');
    const chinese = encoder.encode('中文');
    const suffix = encoder.encode('"}}]}\n');
    const chunks: Uint8Array[] = [
      prefix,
      chinese.slice(0, 2),
      chinese.slice(2, 4),
      chinese.slice(4),
      suffix,
    ];
    const fetchImpl = vi.fn(async () => sseResponse(chunks));
    const deltas: string[] = [];
    const result = await streamChatCompletion({
      config,
      messages: [{ role: 'user', content: 'x' }],
      fetchImpl,
      onDelta: (delta) => deltas.push(delta),
    });
    expect(deltas).toEqual(['中文']);
    expect(result).toBe('中文');
  });

  it('流结束时剥离整体代码围栏', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([
        deltaEvent('```markdown\n# 标题\n'),
        'data: {"choices":[{"delta":{"content":"正文\\n```"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const result = await streamChatCompletion({
      config,
      messages: [{ role: 'user', content: 'x' }],
      fetchImpl,
      onDelta: () => undefined,
    });
    expect(result).toBe('# 标题\n正文');
  });

  it('finish_reason=length 归为 truncated', async () => {
    const deltas: string[] = [];
    const fetchImpl = vi.fn(async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl,
        onDelta: (delta) => deltas.push(delta),
      }),
    ).rejects.toMatchObject({ code: 'truncated' });
    expect(deltas).toEqual(['partial']);
  });

  it('空内容归为 empty', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['data: [DONE]\n\n']));
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'empty' });
  });

  it('非 SSE 响应回退为普通 JSON 并回调一次完整结果', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('```md\n# 完整结果\n```'));
    const deltas: string[] = [];
    const result = await streamChatCompletion({
      config,
      messages: [{ role: 'user', content: 'x' }],
      fetchImpl,
      onDelta: (delta) => deltas.push(delta),
    });
    expect(result).toBe('# 完整结果');
    expect(deltas).toEqual(['# 完整结果']);
  });

  it('非 SSE 的普通 JSON 也检查截断与空内容', async () => {
    const truncated = vi.fn(async () => chatResponse('# partial', 'length'));
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: truncated,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'truncated' });

    const empty = vi.fn(async () => chatResponse('   '));
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: empty,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'empty' });

    const invalid = vi.fn(
      async () => new Response('oops', { status: 200, headers: { 'Content-Type': 'text/plain' } }),
    );
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: invalid,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('HTTP 错误按 401/403/429/其他分类并带 detail，非 JSON 错误体容错', async () => {
    const make = (status: number, body: string) =>
      vi.fn(async () => new Response(body, { status }));
    const run = (fetchImpl: ReturnType<typeof make>) =>
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl,
        onDelta: () => undefined,
      });

    await expect(run(make(401, '{"error":{"message":"bad key"}}'))).rejects.toMatchObject({
      code: 'auth',
      status: 401,
      detail: 'bad key',
    });
    await expect(run(make(403, 'forbidden'))).rejects.toMatchObject({
      code: 'auth',
      status: 403,
      detail: '',
    });
    await expect(run(make(429, '{"message":"slow down"}'))).rejects.toMatchObject({
      code: 'rate-limit',
      status: 429,
      detail: 'slow down',
    });
    await expect(run(make(500, '<html>oops</html>'))).rejects.toMatchObject({
      code: 'http',
      status: 500,
      detail: '',
    });
  });

  it('网络失败与超时分别归为 network 与 timeout', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: offline,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'network' });

    const timeoutFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: timeoutFetch,
        timeoutMs: 10,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('外部取消与读取中止归为 aborted', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
          controller.abort();
        }),
    );
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl,
        signal: controller.signal,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'aborted' });

    const erroringStream = new Response(
      new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.error(new DOMException('Aborted', 'AbortError'));
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    );
    const failingRead = vi.fn(async () => erroringStream);
    await expect(
      streamChatCompletion({
        config,
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: failingRead,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'aborted' });
  });

  it('缺少配置时不发请求', async () => {
    const fetchImpl = vi.fn();
    await expect(
      streamChatCompletion({
        config: { baseUrl: '', apiKey: '', model: 'm' },
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'missing-config' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
