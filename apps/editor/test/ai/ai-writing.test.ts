// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  AI_WRITING_ACTIONS,
  AI_WRITING_TEMPERATURE,
  BUILTIN_PROMPT_TEMPLATES,
  buildTemplateMessages,
  buildWritingMessages,
  listPromptTemplates,
  parsePromptTemplates,
  runPromptTemplate,
  runWritingAction,
} from '../../src/ai/ai-writing.js';
import { TranslationError } from '../../src/translation/translation.js';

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

function sseResponse(deltas: string[]): Response {
  const encoder = new TextEncoder();
  const body = [
    ...deltas.map(
      (delta) => `data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`,
    ),
    'data: [DONE]\n\n',
  ].join('');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(body));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('AI 写作提示词', () => {
  it('导出五种写作动作', () => {
    expect(AI_WRITING_ACTIONS).toEqual(['polish', 'rewrite', 'summarize', 'proofread', 'continue']);
  });

  it('每个动作构造 system + user 消息且提示词各不相同', () => {
    const systems = new Set<string>();
    for (const action of AI_WRITING_ACTIONS) {
      const messages = buildWritingMessages(action, '# 标题\n\n正文');
      expect(messages).toHaveLength(2);
      expect(messages[0]?.role).toBe('system');
      expect(messages[1]).toEqual({ role: 'user', content: '# 标题\n\n正文' });
      const system = messages[0]?.content ?? '';
      expect(system).toContain('Markdown');
      expect(system).toContain('不要解释');
      expect(system).toContain('代码围栏');
      systems.add(system);
    }
    expect(systems.size).toBe(AI_WRITING_ACTIONS.length);
  });

  it('润色 / 改写 / 校对强调保留结构与不翻译，校对强调最小改动', () => {
    for (const action of ['polish', 'rewrite', 'proofread'] as const) {
      const system = buildWritingMessages(action, 'x')[0]?.content ?? '';
      expect(system).toContain('标题、列表、表格');
      expect(system).toContain('代码块');
      expect(system).toContain('公式');
      expect(system).toContain('不要翻译成其他语言');
    }
    expect(buildWritingMessages('polish', 'x')[0]?.content).toContain('通顺');
    expect(buildWritingMessages('rewrite', 'x')[0]?.content).toContain('改写');
    expect(buildWritingMessages('proofread', 'x')[0]?.content).toContain('尽量少改动');
  });

  it('摘要不编造事实，续写只输出新增正文', () => {
    expect(buildWritingMessages('summarize', 'x')[0]?.content).toContain('不编造事实');
    const continuation = buildWritingMessages('continue', 'x')[0]?.content ?? '';
    expect(continuation).toContain('续写');
    expect(continuation).toContain('只输出续写');
  });
});

describe('runWritingAction', () => {
  it('温度默认 0.3', () => {
    expect(AI_WRITING_TEMPERATURE).toBe(0.3);
  });

  it('空输入抛 empty 且不发请求', async () => {
    const fetchImpl = vi.fn();
    await expect(
      runWritingAction({ action: 'polish', text: '   \n', config, fetchImpl }),
    ).rejects.toBeInstanceOf(TranslationError);
    await expect(
      runWritingAction({ action: 'polish', text: '', config, fetchImpl }),
    ).rejects.toMatchObject({ code: 'empty' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('发送模型参数、消息与 0.3 温度并返回清理后的 Markdown', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('```markdown\n# 润色后\n```'));
    const result = await runWritingAction({
      action: 'polish',
      text: '# 原文',
      config,
      fetchImpl,
    });
    expect(result).toBe('# 润色后');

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
    expect(body.temperature).toBe(0.3);
    expect(body.messages[0]?.role).toBe('system');
    expect(body.messages[0]?.content).toContain('润色');
    expect(body.messages[1]).toEqual({ role: 'user', content: '# 原文' });
  });

  it('finish_reason=length 视为截断', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('# partial', 'length'));
    await expect(
      runWritingAction({ action: 'rewrite', text: '# 原文', config, fetchImpl }),
    ).rejects.toMatchObject({ code: 'truncated' });
  });

  it('把鉴权与网络错误按 TranslationError 语义传递', async () => {
    const auth = vi.fn(async () => jsonResponse({ error: { message: 'invalid api key' } }, 401));
    await expect(
      runWritingAction({ action: 'summarize', text: '# 原文', config, fetchImpl: auth }),
    ).rejects.toMatchObject({ code: 'auth', status: 401, detail: 'invalid api key' });

    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      runWritingAction({ action: 'continue', text: '# 原文', config, fetchImpl: offline }),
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
      runWritingAction({
        action: 'proofread',
        text: '正文',
        config,
        fetchImpl,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'aborted' });
  });

  it('传入 onDelta 时改用流式请求并回调增量', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['## 流式', '输出']));
    const deltas: string[] = [];
    const result = await runWritingAction({
      action: 'polish',
      text: '# 原文',
      config,
      fetchImpl,
      onDelta: (delta) => deltas.push(delta),
    });
    expect(result).toBe('## 流式输出');
    expect(deltas).toEqual(['## 流式', '输出']);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { stream: boolean; temperature: number };
    expect(body.stream).toBe(true);
    expect(body.temperature).toBe(0.3);
  });
});

describe('自定义提示词模板', () => {
  it('内置四个模板', () => {
    expect(BUILTIN_PROMPT_TEMPLATES.map((template) => template.name)).toEqual([
      '要点提炼',
      '正式表达',
      '通俗解释',
      '翻译成英文',
    ]);
    for (const template of BUILTIN_PROMPT_TEMPLATES) {
      expect(template.prompt).not.toBe('');
    }
  });

  it('parsePromptTemplates 忽略空行、注释与无效行，重复名称后者覆盖并保持首次顺序', () => {
    const parsed = parsePromptTemplates(
      [
        '# 注释',
        '',
        '  精简润色 = 请精简内容 = 保留等号  ',
        '无等号行',
        '=缺名称',
        '缺提示词=',
        '翻译成英文=自定义英文提示词',
        '精简润色=新提示词',
      ].join('\n'),
    );
    expect(parsed).toEqual([
      { name: '精简润色', prompt: '新提示词' },
      { name: '翻译成英文', prompt: '自定义英文提示词' },
    ]);
    expect(parsePromptTemplates('')).toEqual([]);
  });

  it('listPromptTemplates 内置在前，同名覆盖保持内置位置，新名称追加', () => {
    const merged = listPromptTemplates(['正式表达=自定义正式提示词', '新模板=新提示词'].join('\n'));
    expect(merged.map((template) => template.name)).toEqual([
      ...BUILTIN_PROMPT_TEMPLATES.map((template) => template.name),
      '新模板',
    ]);
    expect(merged[1]?.prompt).toBe('自定义正式提示词');
    expect(merged[4]).toEqual({ name: '新模板', prompt: '新提示词' });
  });

  it('buildTemplateMessages 拼上通用 Markdown 规则', () => {
    const template = { name: '测试', prompt: '请处理内容' };
    const messages = buildTemplateMessages(template, '# 正文');
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content.startsWith('请处理内容\n')).toBe(true);
    expect(messages[0]?.content).toContain('不要解释');
    expect(messages[0]?.content).toContain('代码块');
    expect(messages[1]).toEqual({ role: 'user', content: '# 正文' });
  });

  it('runPromptTemplate 空输入抛 empty 且不发请求', async () => {
    const fetchImpl = vi.fn();
    await expect(
      runPromptTemplate({
        template: { name: 't', prompt: 'p' },
        text: '  ',
        config,
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'empty' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('runPromptTemplate 非流式发送模板消息与 0.3 温度', async () => {
    const fetchImpl = vi.fn(async () => chatResponse('# 模板结果'));
    const result = await runPromptTemplate({
      template: { name: '精简润色', prompt: '请精简' },
      text: '# 原文',
      config,
      fetchImpl,
    });
    expect(result).toBe('# 模板结果');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(String(init.body)) as {
      model: string;
      stream: boolean;
      temperature: number;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(false);
    expect(body.temperature).toBe(0.3);
    expect(body.messages[0]?.content).toContain('请精简');
    expect(body.messages[1]).toEqual({ role: 'user', content: '# 原文' });
  });

  it('runPromptTemplate 传入 onDelta 时流式输出并透传错误', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['要点一\n', '要点二']));
    const deltas: string[] = [];
    await expect(
      runPromptTemplate({
        template: { name: '要点提炼', prompt: '请提炼' },
        text: '# 原文',
        config,
        fetchImpl,
        onDelta: (delta) => deltas.push(delta),
      }),
    ).resolves.toBe('要点一\n要点二');
    expect(deltas).toEqual(['要点一\n', '要点二']);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as { stream: boolean }).stream).toBe(true);

    const auth = vi.fn(async () => jsonResponse({ error: { message: 'invalid api key' } }, 401));
    await expect(
      runPromptTemplate({
        template: { name: '要点提炼', prompt: '请提炼' },
        text: '# 原文',
        config,
        fetchImpl: auth,
        onDelta: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'auth', status: 401 });
  });
});
