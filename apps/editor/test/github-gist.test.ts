// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  createGist,
  describeGitHubShareError,
  GIST_API_URL,
  GitHubShareError,
  normalizeGistFilename,
} from '../src/github-gist.js';
import { setUiLanguage } from '../src/i18n.js';

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  const status = init.status ?? 200;
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
}

describe('normalizeGistFilename', () => {
  it('取路径最后一段并去掉非法字符与首尾空白/点', () => {
    expect(normalizeGistFilename('C:\\docs\\note.md')).toBe('note.md');
    expect(normalizeGistFilename('folder/sub/notes.markdown')).toBe('notes.markdown');
    expect(normalizeGistFilename('  a:b*c?d"e<f>g|h.md  ')).toBe('abcdefgh.md');
    expect(normalizeGistFilename('..name..')).toBe('name.md');
    expect(normalizeGistFilename('My Note')).toBe('My Note.md');
  });

  it('缺扩展名补 .md，空名使用 fallback，超长限制到 100 字符', () => {
    expect(normalizeGistFilename('readme')).toBe('readme.md');
    expect(normalizeGistFilename('   ')).toBe('note.md');
    expect(normalizeGistFilename('///')).toBe('note.md');
    expect(normalizeGistFilename('', 'custom.txt')).toBe('custom.txt');
    const long = normalizeGistFilename(`${'a'.repeat(200)}.md`);
    expect(long).toHaveLength(100);
    expect(long.endsWith('.md')).toBe(true);
  });
});

describe('createGist', () => {
  it('空 token 直接失败，不发请求', async () => {
    const fetchImpl = vi.fn();
    await expect(
      createGist({
        token: '   ',
        filename: 'note.md',
        content: '# hi',
        description: '',
        isPublic: false,
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'missing-token' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('发送 POST 请求及 headers/body，公开与秘密两种模式', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ id: 'abc123', html_url: 'https://gist.github.com/abc123' }),
    );
    const result = await createGist({
      token: ' ghp_secret ',
      filename: 'dir/my note',
      content: '# 你好\n',
      description: '  我的分享  ',
      isPublic: false,
      fetchImpl,
    });
    expect(result).toEqual({ id: 'abc123', htmlUrl: 'https://gist.github.com/abc123' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    if (init === undefined) throw new Error('missing request init');
    expect(url).toBe(GIST_API_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      Authorization: 'Bearer ghp_secret',
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      description: '我的分享',
      public: false,
      files: { 'my note.md': { content: '# 你好\n' } },
    });

    await createGist({
      token: 'tok',
      filename: 'note.md',
      content: 'x',
      description: '',
      isPublic: true,
      fetchImpl,
    });
    const second = JSON.parse(String(fetchImpl.mock.calls[1]![1]?.body ?? ''));
    expect(second.public).toBe(true);
    expect(second.description).toBe('');
  });

  it('401 归类为 auth 并提取 message detail', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ message: 'Bad   credentials\n' }, { status: 401 }),
    );
    const error = await createGist({
      token: 'bad',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitHubShareError);
    expect((error as GitHubShareError).code).toBe('auth');
    expect((error as GitHubShareError).status).toBe(401);
    expect((error as GitHubShareError).detail).toBe('Bad credentials');
  });

  it('403 根据限流头/消息区分 rate-limit 与 auth', async () => {
    const rateLimited = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () =>
        jsonResponse(
          { message: 'API rate limit exceeded' },
          { status: 403, headers: { 'x-ratelimit-remaining': '0' } },
        ),
      ),
    }).catch((e: unknown) => e);
    expect((rateLimited as GitHubShareError).code).toBe('rate-limit');

    const secondary = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () =>
        jsonResponse({ message: 'You have exceeded a secondary rate limit' }, { status: 403 }),
      ),
    }).catch((e: unknown) => e);
    expect((secondary as GitHubShareError).code).toBe('rate-limit');

    const forbidden = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () =>
        jsonResponse({ message: 'Resource not accessible' }, { status: 403 }),
      ),
    }).catch((e: unknown) => e);
    expect((forbidden as GitHubShareError).code).toBe('auth');
  });

  it('422 → validation，500 → http，并保留状态码与 detail', async () => {
    const validation = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () => jsonResponse({ message: 'Validation Failed' }, { status: 422 })),
    }).catch((e: unknown) => e);
    expect((validation as GitHubShareError).code).toBe('validation');
    expect((validation as GitHubShareError).detail).toBe('Validation Failed');

    const http = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () => new Response('not json', { status: 500 })),
    }).catch((e: unknown) => e);
    expect((http as GitHubShareError).code).toBe('http');
    expect((http as GitHubShareError).status).toBe(500);
    expect((http as GitHubShareError).detail).toBe('');
  });

  it('网络错误、超时、取消分别归类', async () => {
    const network = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () => {
        throw new Error('offline');
      }),
    }).catch((e: unknown) => e);
    expect((network as GitHubShareError).code).toBe('network');

    const timeout = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      timeoutMs: 5,
      fetchImpl: vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }),
      ),
    }).catch((e: unknown) => e);
    expect((timeout as GitHubShareError).code).toBe('timeout');

    const controller = new AbortController();
    const abortedPromise = createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      signal: controller.signal,
      fetchImpl: vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }),
      ),
    });
    controller.abort();
    const aborted = await abortedPromise.catch((e: unknown) => e);
    expect((aborted as GitHubShareError).code).toBe('aborted');
  });

  it('响应缺少 id 或 html_url 时抛 invalid-response', async () => {
    const missing = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () => jsonResponse({ id: 'only-id' })),
    }).catch((e: unknown) => e);
    expect((missing as GitHubShareError).code).toBe('invalid-response');

    const badJson = await createGist({
      token: 't',
      filename: 'a.md',
      content: 'x',
      description: '',
      isPublic: false,
      fetchImpl: vi.fn(async () => new Response('not json', { status: 201 })),
    }).catch((e: unknown) => e);
    expect((badJson as GitHubShareError).code).toBe('invalid-response');
  });
});

describe('describeGitHubShareError', () => {
  it('返回中文可读文案，并可通过语言切换英文', () => {
    expect(describeGitHubShareError(new GitHubShareError('missing-token', 'x'))).toContain(
      'GitHub Token',
    );
    expect(describeGitHubShareError(new GitHubShareError('auth', 'x'))).toContain('鉴权失败');
    expect(describeGitHubShareError(new GitHubShareError('rate-limit', 'x'))).toContain('频繁');
    expect(
      describeGitHubShareError(new GitHubShareError('http', 'x', { status: 500, detail: 'Boom' })),
    ).toContain('HTTP 500');
    expect(describeGitHubShareError(new GitHubShareError('timeout', 'x'))).toContain('超时');
    expect(describeGitHubShareError(new Error('oops'))).toContain('oops');

    setUiLanguage('en');
    try {
      expect(describeGitHubShareError(new GitHubShareError('missing-token', 'x'))).toBe(
        'Configure a GitHub Token first (gist scope required)',
      );
    } finally {
      setUiLanguage('zh');
    }
  });
});
