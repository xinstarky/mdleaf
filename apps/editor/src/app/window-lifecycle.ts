import type { Settings } from '../settings/settings.js';
import { docButton, headingMenu, headingTool, recentMenu } from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import { saveSession, type WorkspaceSession } from '../workspace/draft.js';
import type { TabState } from '../workspace/tab-session.js';
import { desktopHideWindow, inDesktop, quitApp } from './bridge.js';

export interface WindowLifecycleDeps {
  getSettings(): Settings;
  getTabs(): readonly TabState[];
  getActiveTabId(): string;
  isDirty(): boolean;
  anyDirtyTab(): boolean;
  confirmAsk(message: string, okText: string, title: string): Promise<boolean>;
  captureHistoryForExit(): Promise<void>;
  sessionSnapshot(): WorkspaceSession;
  sessionHandles(): Record<string, FileSystemFileHandle>;
  stopSpeech(): void;
  setAllowUnload(): void;
  flushAutosave(): Promise<void>;
  cancelHistorySnapshot(): void;
}

export interface WindowLifecycle {
  requestQuit(): Promise<void>;
  hideToTray(): Promise<void>;
  handleWindowClose(): void;
  closeRecent(): void;
  closeHeading(): void;
  closePopovers(): void;
}

export function createWindowLifecycle(deps: WindowLifecycleDeps): WindowLifecycle {
  async function requestQuit(): Promise<void> {
    if (!deps.anyDirtyTab()) {
      await deps.captureHistoryForExit();
      await saveSession(deps.sessionSnapshot(), deps.sessionHandles());
      deps.stopSpeech();
      deps.setAllowUnload();
      await quitApp();
      return;
    }
    const activeTabId = deps.getActiveTabId();
    const dirty = deps.isDirty();
    const count = deps
      .getTabs()
      .filter((tab) => (tab.id === activeTabId ? dirty : tab.dirty)).length;
    const ok = await deps.confirmAsk(
      count > 1
        ? t('还有 {count} 个标签页有未保存的修改，退出后会丢失。确定退出吗？', { count })
        : t('有未保存的修改，退出后会丢失。确定退出吗？'),
      t('退出'),
      t('退出 Mdleaf'),
    );
    if (!ok) return;
    await deps.captureHistoryForExit();
    await saveSession(deps.sessionSnapshot(), deps.sessionHandles());
    deps.stopSpeech();
    deps.setAllowUnload();
    await quitApp();
  }

  /** 关闭按钮在「关闭时最小化到托盘」开启时：保存现场后隐藏窗口，不退出应用 */
  async function hideToTray(): Promise<void> {
    deps.stopSpeech();
    deps.cancelHistorySnapshot();
    await deps.captureHistoryForExit();
    if (deps.getSettings().autosave) await deps.flushAutosave();
    await saveSession(deps.sessionSnapshot(), deps.sessionHandles());
    try {
      await desktopHideWindow();
    } catch (error) {
      toast(t('最小化到托盘失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  function handleWindowClose(): void {
    if (inDesktop() && deps.getSettings().closeToTray) {
      void hideToTray();
      return;
    }
    void requestQuit();
  }

  function closeRecent(): void {
    recentMenu.hidden = true;
    docButton.setAttribute('aria-expanded', 'false');
  }

  function closeHeading(): void {
    headingMenu.hidden = true;
    headingTool.setAttribute('aria-expanded', 'false');
  }

  function closePopovers(): void {
    closeRecent();
    closeHeading();
  }

  return {
    requestQuit,
    hideToTray,
    handleWindowClose,
    closeRecent,
    closeHeading,
    closePopovers,
  };
}
