import {
  type DesktopUpdateKind,
  desktopDownloadUpdate,
  desktopInstallUpdate,
  desktopUpdateMode,
  inDesktop,
  openExternal,
  quitApp,
} from '../app/bridge.js';
import {
  updateBanner,
  updateBannerDownload,
  updateBannerIgnore,
  updateBannerText,
  updateCheckButton,
  updateCurrentVersion,
  updateDismissButton,
  updateDownloadButton,
  updateInstallButton,
  updateLastChecked,
  updateMessage,
  updateNotes,
  updateNotesWrap,
  updatePortableButton,
  updateProgress,
  updateProgressFill,
  updateProgressText,
  updateStatusCard,
  updateStatusNote,
} from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import {
  APP_VERSION,
  createUpdateManager,
  parseReleaseNotes,
  UPDATE_FEED_URL,
  type UpdateAsset,
  type UpdateCheckResult,
  type UpdateManifest,
} from './update.js';

export interface UpdatePanelDeps {
  isCheckUpdatesEnabled(): boolean;
  anyDirtyTab(): boolean;
  captureHistoryForExit(): Promise<void>;
  saveSessionForExit(): Promise<unknown>;
  stopSpeech(): void;
  setAllowUnload(): void;
}

export interface UpdatePanel {
  syncUpdateUI(): void;
  runInAppUpdate(): Promise<void>;
  runUpdateCheck(manual: boolean): Promise<void>;
  autoCheckUpdates(): Promise<void>;
  dismissUpdateVersion(manifest: UpdateManifest): void;
  openUpdateAsset(asset: UpdateAsset): void;
  syncUpdateProgress(): void;
  handleProgress(payload: unknown): void;
  bindEvents(): void;
}

export function formatUpdateTime(ms: number): string {
  try {
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (value: number): string => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  } catch {
    return '';
  }
}

export function formatAssetSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

export function updateErrorLabel(code: string): string {
  if (code === 'timeout') return t('连接更新服务超时，请检查网络后重试');
  if (code === 'network') return t('无法连接更新服务，请检查网络或代理设置');
  if (code === 'invalid_response') return t('更新服务返回的数据无效，请稍后重试');
  const httpMatch = /^http_(\d+)$/u.exec(code);
  if (httpMatch !== null) {
    return t('服务器返回错误（HTTP {status}），请稍后重试', { status: httpMatch[1] ?? '' });
  }
  return code;
}

export function updateDownloadLabel(label: string, asset: UpdateAsset): string {
  const size = formatAssetSize(asset.size);
  return size === '' ? label : t('{label}（{size}）', { label, size });
}

export function appendReleaseInline(parent: HTMLElement, text: string): void {
  const tokenPattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/gu;
  let last = 0;
  for (const match of text.matchAll(tokenPattern)) {
    const index = match.index ?? 0;
    if (index > last) parent.append(text.slice(last, index));
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const strong = document.createElement('strong');
      appendReleaseInline(strong, token.slice(2, -2));
      parent.append(strong);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      parent.append(code);
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/u.exec(token);
      parent.append(link === null ? token : `${link[1] ?? ''} (${link[2] ?? ''})`);
    }
    last = index + token.length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

export function renderReleaseNotes(container: HTMLElement, markdown: string): void {
  container.replaceChildren();
  for (const block of parseReleaseNotes(markdown)) {
    if (block.kind === 'heading') {
      const heading = document.createElement('h5');
      heading.className = 'update-notes-heading';
      appendReleaseInline(heading, block.text);
      container.append(heading);
    } else if (block.kind === 'list') {
      const list = document.createElement('ul');
      list.className = 'update-notes-list';
      for (const item of block.items) {
        const entry = document.createElement('li');
        appendReleaseInline(entry, item);
        list.append(entry);
      }
      container.append(list);
    } else {
      const paragraph = document.createElement('p');
      paragraph.className = 'update-notes-paragraph';
      appendReleaseInline(paragraph, block.text);
      container.append(paragraph);
    }
  }
}

export function createUpdatePanel(deps: UpdatePanelDeps): UpdatePanel {
  const updateManager = createUpdateManager({
    currentVersion: APP_VERSION,
    feedUrl: UPDATE_FEED_URL,
  });
  let updateChecking = false;
  let updateDownloading = false;
  let updateInstalling = false;
  let updateProgressDownloaded = 0;
  let updateProgressTotal = 0;
  let updateResult: UpdateCheckResult | null = null;

  function setUpdateMessage(text: string, tone: 'success' | 'error' | 'warning'): void {
    updateMessage.textContent = text;
    updateMessage.dataset.tone = tone;
    updateMessage.hidden = text === '';
  }

  function clearUpdateMessage(): void {
    updateMessage.textContent = '';
    delete updateMessage.dataset.tone;
    updateMessage.hidden = true;
  }

  function syncUpdateProgress(): void {
    const busy = updateDownloading || updateInstalling;
    if (!busy) {
      updateProgress.hidden = true;
      updateProgressFill.style.width = '0%';
      updateProgressText.textContent = '';
      return;
    }
    updateProgress.hidden = false;
    const total = updateProgressTotal;
    const downloaded = updateInstalling ? total : Math.min(updateProgressDownloaded, total);
    const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
    updateProgressFill.style.width = `${percent}%`;
    updateProgressText.textContent = updateInstalling
      ? t('正在安装更新，应用即将重启…')
      : t('正在下载更新 {downloaded} / {total}（{percent}%）', {
          downloaded: formatAssetSize(downloaded),
          total: formatAssetSize(total),
          percent,
        });
  }

  function syncUpdateUI(): void {
    const available = updateManager.getAvailableUpdate();
    const desktop = inDesktop();
    const busy = updateDownloading || updateInstalling;
    updateCurrentVersion.textContent = t('当前版本：v{version}', { version: APP_VERSION });
    const last = updateManager.lastCheckedAt();
    updateLastChecked.textContent =
      last > 0 ? t('上次检查：{time}', { time: formatUpdateTime(last) }) : t('尚未检查更新');
    let note: string;
    let tone: 'available' | 'idle' | 'error' = 'idle';
    if (updateDownloading) {
      note = t('正在下载更新…');
    } else if (updateInstalling) {
      note = t('正在安装更新，应用即将重启…');
    } else if (updateChecking) {
      note = t('正在检查更新…');
    } else if (available !== null) {
      note = t('发现新版本 v{version}', { version: available.version });
      tone = 'available';
    } else if (updateResult?.status === 'up-to-date') {
      note = t('已是最新版本');
    } else if (updateResult?.status === 'error') {
      note = t('检查更新失败');
      tone = 'error';
    } else if (updateResult?.status === 'unconfigured') {
      note = t('当前版本未配置更新服务地址');
      tone = 'error';
    } else {
      note = t('检查更新可获取最新版本与更新说明');
    }
    updateStatusNote.textContent = note;
    updateStatusNote.dataset.state = tone;
    updateStatusCard.dataset.state = tone;
    const showInstall = desktop && available !== null;
    updateCheckButton.disabled = updateChecking || busy;
    updateCheckButton.textContent = updateChecking ? t('检查中…') : t('检查更新');
    updateCheckButton.classList.toggle('primary', !showInstall);
    updateInstallButton.hidden = !showInstall;
    updateInstallButton.disabled = busy || updateChecking;
    updateInstallButton.textContent = updateDownloading
      ? t('下载中…')
      : updateInstalling
        ? t('正在安装…')
        : t('立即更新');
    updateDownloadButton.hidden = desktop || available === null;
    updatePortableButton.hidden = desktop || available?.portable === undefined;
    updateDismissButton.hidden = available === null;
    updateDownloadButton.disabled = busy;
    updatePortableButton.disabled = busy;
    updateDismissButton.disabled = busy;
    updateBannerDownload.disabled = busy;
    updateBannerDownload.textContent = desktop ? t('立即更新') : t('下载更新');
    updateBannerIgnore.disabled = busy;
    if (available !== null) {
      updateDownloadButton.textContent = updateDownloadLabel(t('下载安装包'), available.installer);
      if (available.portable !== undefined) {
        updatePortableButton.textContent = updateDownloadLabel(t('下载便携版'), available.portable);
      }
      renderReleaseNotes(updateNotes, available.notes);
      updateNotesWrap.hidden = updateNotes.childElementCount === 0;
    } else {
      updateNotes.replaceChildren();
      updateNotesWrap.hidden = true;
    }
    const showBanner = available !== null && !updateManager.isDismissed(available.version);
    updateBanner.hidden = !showBanner;
    updateBannerText.textContent =
      showBanner && available !== null
        ? t('发现新版本 v{version}', { version: available.version })
        : '';
    syncUpdateProgress();
  }

  function openUpdateAsset(asset: UpdateAsset): void {
    void openExternal(asset.url).catch((error: unknown) => {
      toast(t('打开下载链接失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    });
  }

  function updateFailed(error: unknown): void {
    updateDownloading = false;
    updateInstalling = false;
    updateProgressDownloaded = 0;
    updateProgressTotal = 0;
    setUpdateMessage(t('无法更新：{error}', { error: errorMessage(error) }), 'error');
    syncUpdateUI();
  }

  /** 桌面端应用内更新：下载到临时目录校验后覆盖当前程序并重启；浏览器端回退为打开下载链接 */
  async function runInAppUpdate(): Promise<void> {
    if (updateChecking || updateDownloading || updateInstalling) return;
    const available = updateManager.getAvailableUpdate();
    if (available === null) return;
    if (!inDesktop()) {
      openUpdateAsset(available.installer);
      return;
    }
    if (deps.anyDirtyTab()) {
      toast(t('请先保存未保存的修改，再更新应用'), 'warning', 3800);
      return;
    }
    clearUpdateMessage();
    let kind: DesktopUpdateKind = 'installer';
    let asset = available.installer;
    try {
      const mode = await desktopUpdateMode();
      if (mode === 'portable' && available.portable !== undefined) {
        kind = 'portable';
        asset = available.portable;
      }
    } catch (error) {
      updateFailed(error);
      return;
    }
    updateDownloading = true;
    updateInstalling = false;
    updateProgressDownloaded = 0;
    updateProgressTotal = asset.size;
    syncUpdateUI();
    try {
      await desktopDownloadUpdate(asset.url, asset.size, asset.sha256);
    } catch (error) {
      updateFailed(error);
      return;
    }
    updateDownloading = false;
    updateInstalling = true;
    updateProgressDownloaded = asset.size;
    syncUpdateUI();
    try {
      await desktopInstallUpdate(kind);
    } catch (error) {
      updateFailed(error);
      return;
    }
    await deps.captureHistoryForExit();
    await deps.saveSessionForExit();
    deps.stopSpeech();
    deps.setAllowUnload();
    await quitApp();
  }

  async function runUpdateCheck(manual: boolean): Promise<void> {
    if (updateChecking || updateDownloading || updateInstalling) return;
    updateChecking = true;
    if (manual) clearUpdateMessage();
    syncUpdateUI();
    let result: UpdateCheckResult;
    try {
      result = await updateManager.check();
    } catch {
      result = { status: 'error', currentVersion: APP_VERSION, error: 'network' };
    } finally {
      updateChecking = false;
    }
    updateResult = result;
    if (manual) {
      if (result.status === 'available') {
        toast(t('发现新版本 v{version}', { version: result.manifest.version }), 'success');
      } else if (result.status === 'up-to-date') {
        toast(t('已是最新版本'), 'success');
      } else if (result.status === 'error') {
        setUpdateMessage(updateErrorLabel(result.error), 'error');
      }
    }
    syncUpdateUI();
  }

  async function autoCheckUpdates(): Promise<void> {
    if (!deps.isCheckUpdatesEnabled() || updateChecking || updateDownloading || updateInstalling) {
      return;
    }
    if (!updateManager.shouldAutoCheck()) return;
    await runUpdateCheck(false);
  }

  function dismissUpdateVersion(manifest: UpdateManifest): void {
    if (updateDownloading || updateInstalling) return;
    updateManager.dismiss(manifest.version);
    syncUpdateUI();
  }

  function handleProgress(payload: unknown): void {
    if (!updateDownloading || typeof payload !== 'object' || payload === null) return;
    const { downloaded, total } = payload as { downloaded?: unknown; total?: unknown };
    if (typeof downloaded !== 'number' || !Number.isFinite(downloaded) || downloaded < 0) return;
    if (typeof total === 'number' && Number.isFinite(total) && total > 0) {
      updateProgressTotal = total;
    }
    updateProgressDownloaded = downloaded;
    syncUpdateProgress();
  }

  function bindEvents(): void {
    updateBannerDownload.addEventListener('click', () => {
      if (inDesktop()) {
        void runInAppUpdate();
        return;
      }
      const available = updateManager.getAvailableUpdate();
      if (available !== null) openUpdateAsset(available.installer);
    });
    updateBannerIgnore.addEventListener('click', () => {
      const available = updateManager.getAvailableUpdate();
      if (available !== null) dismissUpdateVersion(available);
    });
    updateCheckButton.addEventListener('click', () => void runUpdateCheck(true));
    updateInstallButton.addEventListener('click', () => void runInAppUpdate());
    updateDownloadButton.addEventListener('click', () => {
      const available = updateManager.getAvailableUpdate();
      if (available !== null) openUpdateAsset(available.installer);
    });
    updatePortableButton.addEventListener('click', () => {
      const available = updateManager.getAvailableUpdate();
      if (available?.portable !== undefined) openUpdateAsset(available.portable);
    });
    updateDismissButton.addEventListener('click', () => {
      const available = updateManager.getAvailableUpdate();
      if (available !== null) dismissUpdateVersion(available);
    });
  }

  return {
    syncUpdateUI,
    runInAppUpdate,
    runUpdateCheck,
    autoCheckUpdates,
    dismissUpdateVersion,
    openUpdateAsset,
    syncUpdateProgress,
    handleProgress,
    bindEvents,
  };
}
