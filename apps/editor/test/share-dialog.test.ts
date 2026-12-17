// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitHubGistInput, GitHubGistResult } from '../src/github-gist.js';
import { GitHubShareError } from '../src/github-gist.js';
import { createShareDialog, type ShareDialogElements } from '../src/share-dialog.js';
import { fakeDialog } from './helpers.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const filenameInput = document.createElement('input');
  const descriptionInput = document.createElement('input');
  const publicInput = document.createElement('input');
  publicInput.type = 'checkbox';
  const errorEl = document.createElement('p');
  errorEl.hidden = true;
  const statusEl = document.createElement('p');
  statusEl.hidden = true;
  const resultEl = document.createElement('div');
  resultEl.hidden = true;
  const resultTitleEl = document.createElement('p');
  const resultUrlEl = document.createElement('p');
  const openLinkButton = document.createElement('button');
  const copyLinkButton = document.createElement('button');
  const actionsEl = document.createElement('div');
  const cancelButton = document.createElement('button');
  const submitButton = document.createElement('button');
  document.body.append(
    dialog,
    closeButton,
    filenameInput,
    descriptionInput,
    publicInput,
    errorEl,
    statusEl,
    resultEl,
    resultTitleEl,
    resultUrlEl,
    openLinkButton,
    copyLinkButton,
    actionsEl,
    cancelButton,
    submitButton,
  );

  const elements: ShareDialogElements = {
    dialog,
    closeButton,
    filenameInput,
    descriptionInput,
    publicInput,
    errorEl,
    statusEl,
    resultEl,
    resultTitleEl,
    resultUrlEl,
    openLinkButton,
    copyLinkButton,
    actionsEl,
    cancelButton,
    submitButton,
  };

  let token = 'ghp_test';
  let defaultFileName = '我的文档.md';
  let content = '# 正文';
  const createGist = vi.fn(
    async (_input: GitHubGistInput): Promise<GitHubGistResult> => ({
      id: 'g1',
      htmlUrl: 'https://gist.github.com/g1',
    }),
  );
  const copyText = vi.fn(async (_text: string) => undefined);
  const openExternal = vi.fn(async (_url: string) => undefined);
  const notify = vi.fn();

  const shareDialog = createShareDialog({
    elements,
    getToken: () => token,
    getDefaultFileName: () => defaultFileName,
    getContent: () => content,
    createGist,
    copyText,
    openExternal,
    notify,
  });

  return {
    shareDialog,
    dialog,
    showModal,
    close,
    elements,
    filenameInput,
    descriptionInput,
    publicInput,
    errorEl,
    statusEl,
    resultEl,
    resultTitleEl,
    resultUrlEl,
    openLinkButton,
    copyLinkButton,
    actionsEl,
    cancelButton,
    submitButton,
    closeButton,
    createGist,
    copyText,
    openExternal,
    notify,
    setToken: (value: string) => {
      token = value;
    },
    setDefaultFileName: (value: string) => {
      defaultFileName = value;
    },
    setContent: (value: string) => {
      content = value;
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('share-dialog', () => {
  it('打开时重置表单：规范化文件名、清空描述、默认秘密并显示操作行', () => {
    const ctx = setup();
    ctx.setDefaultFileName('dir\\notes');
    ctx.filenameInput.value = 'stale.md';
    ctx.descriptionInput.value = 'old';
    ctx.publicInput.checked = true;
    ctx.errorEl.hidden = false;
    ctx.statusEl.hidden = false;
    ctx.resultEl.hidden = false;
    ctx.actionsEl.hidden = true;

    ctx.shareDialog.open();
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.filenameInput.value).toBe('notes.md');
    expect(ctx.descriptionInput.value).toBe('');
    expect(ctx.publicInput.checked).toBe(false);
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.statusEl.hidden).toBe(true);
    expect(ctx.resultEl.hidden).toBe(true);
    expect(ctx.actionsEl.hidden).toBe(false);
    expect(ctx.submitButton.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
  });

  it('空 token 时显示错误且不调用创建接口', () => {
    const ctx = setup();
    ctx.setToken('  ');
    ctx.shareDialog.open();
    ctx.submitButton.click();
    expect(ctx.createGist).not.toHaveBeenCalled();
    expect(ctx.errorEl.hidden).toBe(false);
    expect(ctx.errorEl.textContent).toContain('GitHub Token');
    expect(ctx.submitButton.disabled).toBe(false);
  });

  it('提交时传入规范化文件名、描述、公开选项与当前内容，忙时禁用提交', () => {
    const pending = deferred<GitHubGistResult>();
    const ctx = setup();
    ctx.createGist.mockReturnValueOnce(pending.promise);
    ctx.setContent('# 最新正文');
    ctx.shareDialog.open();
    ctx.filenameInput.value = 'docs/子目录/My Note';
    ctx.descriptionInput.value = '  分享描述  ';
    ctx.publicInput.checked = true;

    ctx.submitButton.click();
    expect(ctx.createGist).toHaveBeenCalledWith({
      token: 'ghp_test',
      filename: 'My Note.md',
      content: '# 最新正文',
      description: '分享描述',
      isPublic: true,
      signal: expect.any(AbortSignal),
    });
    expect(ctx.filenameInput.value).toBe('My Note.md');
    expect(ctx.submitButton.disabled).toBe(true);
    expect(ctx.cancelButton.textContent).toBe('取消请求');
    expect(ctx.statusEl.hidden).toBe(false);
    expect(ctx.statusEl.textContent).toBe('正在创建 Gist…');
    expect(ctx.errorEl.hidden).toBe(true);

    ctx.submitButton.click();
    expect(ctx.createGist).toHaveBeenCalledTimes(1);
  });

  it('成功后显示结果链接、隐藏操作行并通知', async () => {
    const ctx = setup();
    ctx.shareDialog.open();
    ctx.submitButton.click();
    await flush();

    expect(ctx.resultEl.hidden).toBe(false);
    expect(ctx.resultTitleEl.textContent).toBe('Gist 已创建');
    expect(ctx.resultUrlEl.textContent).toBe('https://gist.github.com/g1');
    expect(ctx.actionsEl.hidden).toBe(true);
    expect(ctx.statusEl.hidden).toBe(true);
    expect(ctx.submitButton.disabled).toBe(false);
    expect(ctx.notify).toHaveBeenCalledWith('已创建 Gist', 'success');
  });

  it('结果操作：打开链接与复制链接（成功/失败）', async () => {
    const ctx = setup();
    ctx.shareDialog.open();
    ctx.submitButton.click();
    await flush();

    ctx.openLinkButton.click();
    await flush();
    expect(ctx.openExternal).toHaveBeenCalledWith('https://gist.github.com/g1');

    ctx.copyLinkButton.click();
    await flush();
    expect(ctx.copyText).toHaveBeenCalledWith('https://gist.github.com/g1');
    expect(ctx.notify).toHaveBeenCalledWith('已复制链接', 'success');

    ctx.copyText.mockRejectedValueOnce(new Error('denied'));
    ctx.copyLinkButton.click();
    await flush();
    expect(ctx.notify).toHaveBeenCalledWith('复制失败', 'error');
  });

  it('失败展示 GitHub 错误文案并可重试', async () => {
    const ctx = setup();
    ctx.createGist.mockRejectedValueOnce(new GitHubShareError('auth', 'bad'));
    ctx.shareDialog.open();
    ctx.submitButton.click();
    await flush();

    expect(ctx.errorEl.hidden).toBe(false);
    expect(ctx.errorEl.textContent).toContain('鉴权失败');
    expect(ctx.resultEl.hidden).toBe(true);
    expect(ctx.submitButton.disabled).toBe(false);
    expect(ctx.statusEl.hidden).toBe(true);

    ctx.submitButton.click();
    await flush();
    expect(ctx.resultEl.hidden).toBe(false);
  });

  it('busy 时取消会中止请求并恢复表单状态，不关闭对话框', async () => {
    const pending = deferred<GitHubGistResult>();
    let signal: AbortSignal | undefined;
    const ctx = setup();
    ctx.createGist.mockImplementationOnce((input: GitHubGistInput) => {
      signal = input.signal;
      return pending.promise;
    });
    ctx.shareDialog.open();
    ctx.submitButton.click();
    ctx.cancelButton.click();

    expect(signal?.aborted).toBe(true);
    expect(ctx.close).not.toHaveBeenCalled();
    expect(ctx.submitButton.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
    expect(ctx.statusEl.textContent).toBe('已取消创建 Gist');

    pending.resolve({ id: 'late', htmlUrl: 'https://gist.github.com/late' });
    await flush();
    expect(ctx.resultEl.hidden).toBe(true);
    expect(ctx.resultUrlEl.textContent).toBe('');
  });

  it('busy 时关闭按钮中止请求且不关闭；非 busy 时关闭', async () => {
    const pending = deferred<GitHubGistResult>();
    const ctx = setup();
    ctx.createGist.mockReturnValueOnce(pending.promise);
    ctx.shareDialog.open();
    ctx.submitButton.click();
    ctx.closeButton.click();
    expect(ctx.close).not.toHaveBeenCalled();
    expect(ctx.submitButton.disabled).toBe(false);

    // 对话框关闭事件也会中止并清理进行中的请求
    ctx.shareDialog.open();
    ctx.createGist.mockReturnValueOnce(pending.promise);
    ctx.submitButton.click();
    ctx.dialog.dispatchEvent(new Event('close'));
    expect(ctx.submitButton.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
    pending.resolve({ id: 'late2', htmlUrl: 'https://gist.github.com/late2' });
    await flush();
    expect(ctx.resultEl.hidden).toBe(true);

    ctx.shareDialog.open();
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('过期回调被忽略，不会覆盖后续打开或关闭后的状态', async () => {
    const first = deferred<GitHubGistResult>();
    const ctx = setup();
    ctx.createGist.mockReturnValueOnce(first.promise);
    ctx.shareDialog.open();
    ctx.submitButton.click();
    ctx.cancelButton.click();

    ctx.createGist.mockResolvedValueOnce({
      id: 'second',
      htmlUrl: 'https://gist.github.com/second',
    });
    ctx.submitButton.click();
    await flush();
    expect(ctx.resultUrlEl.textContent).toBe('https://gist.github.com/second');

    first.resolve({ id: 'first', htmlUrl: 'https://gist.github.com/first' });
    await flush();
    expect(ctx.resultUrlEl.textContent).toBe('https://gist.github.com/second');
    expect(ctx.notify).toHaveBeenCalledTimes(1);
  });

  it('文件名输入框内按 Enter 触发提交，Esc 关闭对话框', async () => {
    const ctx = setup();
    ctx.shareDialog.open();
    ctx.filenameInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    await flush();
    expect(ctx.createGist).toHaveBeenCalledTimes(1);

    ctx.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('busy 时 Esc 被忽略', async () => {
    const pending = deferred<GitHubGistResult>();
    const ctx = setup();
    ctx.createGist.mockReturnValueOnce(pending.promise);
    ctx.shareDialog.open();
    ctx.submitButton.click();

    const event = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(ctx.close).not.toHaveBeenCalled();
    pending.resolve({ id: 'x', htmlUrl: 'https://gist.github.com/x' });
    await flush();
  });
});
