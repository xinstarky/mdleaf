import { errorMessage } from './errors.js';
import { t } from './i18n.js';
import type { FetchLike } from './translation.js';

export const GIST_API_URL = 'https://api.github.com/gists';
const GIST_TIMEOUT_MS = 30_000;

export interface GitHubGistInput {
  token: string;
  filename: string;
  content: string;
  description: string;
  isPublic: boolean;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface GitHubGistResult {
  id: string;
  htmlUrl: string;
}

export type GitHubShareErrorCode =
  | 'missing-token'
  | 'auth'
  | 'rate-limit'
  | 'validation'
  | 'network'
  | 'http'
  | 'invalid-response'
  | 'timeout'
  | 'aborted'
  | 'unknown';

export class GitHubShareError extends Error {
  readonly code: GitHubShareErrorCode;
  readonly status: number | undefined;
  readonly detail: string | undefined;

  constructor(
    code: GitHubShareErrorCode,
    message: string,
    options: { status?: number; detail?: string } = {},
  ) {
    super(message);
    this.name = 'GitHubShareError';
    this.code = code;
    this.status = options.status;
    this.detail = options.detail;
  }
}

const MAX_FILENAME_LENGTH = 100;
const FALLBACK_FILENAME = 'note.md';

function cleanFilename(name: string): string {
  const lastSegment = name.split(/[\\/]/u).pop() ?? '';
  return lastSegment.replace(/[\\/:*?"<>|]/gu, '').replace(/^[\s.]+|[\s.]+$/gu, '');
}

/** 规范化 Gist 文件名：取路径最后一段、去掉非法字符与首尾空白/点，缺扩展名补 .md，限制长度。 */
export function normalizeGistFilename(name: string, fallback: string = FALLBACK_FILENAME): string {
  let result = cleanFilename(name);
  if (result === '') result = cleanFilename(fallback);
  if (result === '') result = FALLBACK_FILENAME;
  if (!result.includes('.')) result = `${result}.md`;
  if (result.length > MAX_FILENAME_LENGTH) {
    const dot = result.lastIndexOf('.');
    if (dot > 0 && result.length - dot < MAX_FILENAME_LENGTH) {
      const ext = result.slice(dot);
      result = `${result.slice(0, MAX_FILENAME_LENGTH - ext.length)}${ext}`;
    } else {
      result = result.slice(0, MAX_FILENAME_LENGTH);
    }
  }
  return result;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function extractMessage(body: unknown): string {
  const record = asRecord(body);
  const message = record?.message;
  if (typeof message !== 'string') return '';
  return message.replace(/\s+/gu, ' ').trim().slice(0, 160);
}

function isRateLimitMessage(detail: string): boolean {
  return /rate\s*limit/iu.test(detail);
}

export async function createGist(input: GitHubGistInput): Promise<GitHubGistResult> {
  const token = input.token.trim();
  if (token === '') {
    throw new GitHubShareError('missing-token', 'GitHub token is required');
  }
  const filename = normalizeGistFilename(input.filename);
  const fetchImpl = input.fetchImpl ?? ((url, init) => fetch(url, init));

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = (): void => controller.abort();
  if (input.signal !== undefined) {
    if (input.signal.aborted) controller.abort();
    else input.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timeoutMs = input.timeoutMs ?? GIST_TIMEOUT_MS;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  try {
    let response: Response;
    try {
      response = await fetchImpl(GIST_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          description: input.description.trim(),
          public: input.isPublic,
          files: { [filename]: { content: input.content } },
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new GitHubShareError('timeout', 'GitHub request timed out');
      }
      if (
        input.signal?.aborted === true ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw new GitHubShareError('aborted', 'GitHub request was cancelled');
      }
      throw new GitHubShareError('network', 'Could not reach GitHub');
    }

    const raw = await response.text();
    if (!response.ok) {
      let detail = '';
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(raw);
        detail = extractMessage(parsed);
      } catch {
        /* 非 JSON 错误体只保留状态码 */
      }
      const status = response.status;
      if (status === 401) {
        throw new GitHubShareError('auth', 'GitHub authentication failed', { status, detail });
      }
      if (status === 403) {
        const remaining = response.headers.get('x-ratelimit-remaining');
        if (remaining === '0' || isRateLimitMessage(detail)) {
          throw new GitHubShareError('rate-limit', 'GitHub rate limit exceeded', {
            status,
            detail,
          });
        }
        throw new GitHubShareError('auth', 'GitHub authentication failed', { status, detail });
      }
      if (status === 422) {
        throw new GitHubShareError('validation', 'GitHub rejected the Gist payload', {
          status,
          detail,
        });
      }
      throw new GitHubShareError('http', `GitHub returned HTTP ${status}`, { status, detail });
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new GitHubShareError('invalid-response', 'GitHub response is not valid JSON');
    }
    const record = asRecord(body);
    const id = record?.id;
    const htmlUrl = record?.html_url;
    if (typeof id !== 'string' || id === '' || typeof htmlUrl !== 'string' || htmlUrl === '') {
      throw new GitHubShareError('invalid-response', 'GitHub response is missing Gist fields');
    }
    return { id, htmlUrl };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    input.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export function describeGitHubShareError(error: unknown): string {
  if (error instanceof GitHubShareError) {
    switch (error.code) {
      case 'missing-token':
        return t('请先在设置中配置 GitHub Token（需要 gist 权限）');
      case 'auth':
        return t('GitHub 鉴权失败，请检查 Token 是否有效且具备 gist 权限');
      case 'rate-limit':
        return t('GitHub 请求过于频繁，请稍后重试');
      case 'validation':
        return t('GitHub 拒绝了 Gist 内容，请检查文件名、描述与内容');
      case 'http': {
        const status = String(error.status ?? '');
        const detail = error.detail ?? '';
        if (detail !== '') {
          return t('GitHub 返回错误（HTTP {status}）：{detail}', { status, detail });
        }
        return t('GitHub 返回错误（HTTP {status}）', { status });
      }
      case 'network':
        return t('无法连接 GitHub，请检查网络连接');
      case 'invalid-response':
        return t('GitHub 返回了无法解析的结果');
      case 'timeout':
        return t('GitHub 请求超时，请稍后重试');
      case 'aborted':
        return t('已取消创建 Gist');
      default:
        return t('分享失败：{error}', { error: errorMessage(error) });
    }
  }
  return t('分享失败：{error}', { error: errorMessage(error) });
}
