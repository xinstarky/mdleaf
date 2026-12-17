import { errorMessage } from './errors.js';
import {
  createGist,
  describeGitHubShareError,
  type GitHubGistInput,
  type GitHubGistResult,
  normalizeGistFilename,
} from './github-gist.js';
import { t } from './i18n.js';

export interface ShareDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  filenameInput: HTMLInputElement;
  descriptionInput: HTMLInputElement;
  publicInput: HTMLInputElement;
  errorEl: HTMLElement;
  statusEl: HTMLElement;
  resultEl: HTMLElement;
  resultTitleEl: HTMLElement;
  resultUrlEl: HTMLElement;
  openLinkButton: HTMLButtonElement;
  copyLinkButton: HTMLButtonElement;
  actionsEl: HTMLElement;
  cancelButton: HTMLButtonElement;
  submitButton: HTMLButtonElement;
}

export interface ShareDialogOptions {
  elements: ShareDialogElements;
  getToken: () => string;
  getDefaultFileName: () => string;
  getContent: () => string;
  createGist?: (input: GitHubGistInput) => Promise<GitHubGistResult>;
  copyText: (text: string) => Promise<void> | void;
  openExternal: (url: string) => Promise<void> | void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface ShareDialog {
  open(): void;
}

export function createShareDialog(options: ShareDialogOptions): ShareDialog {
  const { elements } = options;
  const runCreateGist = options.createGist ?? createGist;
  let busy = false;
  let aborter: AbortController | null = null;
  let requestId = 0;
  let lastUrl: string | null = null;

  function setError(message: string): void {
    elements.errorEl.textContent = message;
    elements.errorEl.hidden = message === '';
  }

  function setStatus(message: string): void {
    elements.statusEl.textContent = message;
    elements.statusEl.hidden = message === '';
  }

  function setBusy(next: boolean): void {
    busy = next;
    elements.submitButton.disabled = next;
    elements.submitButton.textContent = t(next ? '创建中…' : '创建 Gist');
    elements.cancelButton.textContent = t(next ? '取消请求' : '取消');
  }

  function abortRequest(): void {
    requestId += 1;
    if (aborter !== null) {
      aborter.abort();
      aborter = null;
    }
  }

  function cancelInFlight(): void {
    abortRequest();
    if (busy) {
      setBusy(false);
      setStatus(t('已取消创建 Gist'));
    }
  }

  function resetResult(): void {
    lastUrl = null;
    elements.resultUrlEl.textContent = '';
    elements.resultEl.hidden = true;
  }

  function open(): void {
    abortRequest();
    busy = false;
    setError('');
    setStatus('');
    resetResult();
    elements.filenameInput.value = normalizeGistFilename(options.getDefaultFileName());
    elements.descriptionInput.value = '';
    elements.publicInput.checked = false;
    elements.actionsEl.hidden = false;
    setBusy(false);
    if (!elements.dialog.open) elements.dialog.showModal();
    elements.filenameInput.focus();
    elements.filenameInput.select();
  }

  function submit(): void {
    if (busy) return;
    const filename = normalizeGistFilename(elements.filenameInput.value);
    if (filename === '') {
      setError(t('请先在设置中配置 GitHub Token（需要 gist 权限）'));
      elements.filenameInput.focus();
      return;
    }
    elements.filenameInput.value = filename;
    const token = options.getToken().trim();
    if (token === '') {
      setError(t('请先在设置中配置 GitHub Token（需要 gist 权限）'));
      return;
    }

    setError('');
    setStatus(t('正在创建 Gist…'));
    resetResult();
    elements.actionsEl.hidden = false;
    requestId += 1;
    const id = requestId;
    const controller = new AbortController();
    aborter = controller;
    setBusy(true);

    void runCreateGist({
      token,
      filename,
      content: options.getContent(),
      description: elements.descriptionInput.value.trim(),
      isPublic: elements.publicInput.checked,
      signal: controller.signal,
    }).then(
      (result) => {
        if (id !== requestId) return;
        aborter = null;
        setBusy(false);
        setStatus('');
        elements.actionsEl.hidden = true;
        lastUrl = result.htmlUrl;
        elements.resultUrlEl.textContent = result.htmlUrl;
        elements.resultTitleEl.textContent = t('Gist 已创建');
        elements.resultEl.hidden = false;
        options.notify?.(t('已创建 Gist'), 'success');
      },
      (error: unknown) => {
        if (id !== requestId) return;
        aborter = null;
        setBusy(false);
        if (controller.signal.aborted) {
          setError('');
          setStatus(t('已取消创建 Gist'));
          return;
        }
        setStatus('');
        setError(describeGitHubShareError(error));
      },
    );
  }

  elements.submitButton.addEventListener('click', () => {
    submit();
  });

  elements.filenameInput.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    submit();
  });

  elements.cancelButton.addEventListener('click', () => {
    if (busy) {
      cancelInFlight();
      return;
    }
    elements.dialog.close();
  });

  elements.closeButton.addEventListener('click', () => {
    if (busy) {
      cancelInFlight();
      return;
    }
    elements.dialog.close();
  });

  elements.dialog.addEventListener('cancel', (event: Event) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    elements.dialog.close();
  });

  elements.dialog.addEventListener('close', () => {
    abortRequest();
    if (busy) {
      busy = false;
      setBusy(false);
    }
  });

  elements.openLinkButton.addEventListener('click', () => {
    const url = lastUrl;
    if (url === null) return;
    void Promise.resolve()
      .then(() => options.openExternal(url))
      .catch((error: unknown) => {
        options.notify?.(t('无法打开链接：{error}', { error: errorMessage(error) }), 'error');
      });
  });

  elements.copyLinkButton.addEventListener('click', () => {
    const url = lastUrl;
    if (url === null) return;
    void Promise.resolve()
      .then(() => options.copyText(url))
      .then(
        () => {
          options.notify?.(t('已复制链接'), 'success');
        },
        () => {
          options.notify?.(t('复制失败'), 'error');
        },
      );
  });

  return { open };
}
