import {
  desktopIsFullscreen,
  desktopIsMaximized,
  desktopListen,
  desktopMinimize,
  desktopOnResized,
  desktopSetFullscreen,
  desktopToggleMaximize,
  inDesktop,
} from '../app/bridge.js';
import { t } from '../shared/i18n.js';
import { icon } from '../shared/icons.js';
import { toast } from './toast.js';

export interface WindowControlsOptions {
  minimizeButton: HTMLButtonElement;
  maximizeButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
  menubar: HTMLElement;
  onClose: () => void;
}

export interface WindowControls {
  refresh(): Promise<void>;
  refreshFullscreen(): Promise<void>;
  toggleFullscreen(): Promise<void>;
  bindDesktop(): void;
}

/** 自绘标题栏的最小化/最大化/关闭，以及全屏与窗口状态刷新。 */
export function createWindowControls(options: WindowControlsOptions): WindowControls {
  const { minimizeButton, maximizeButton, closeButton, menubar, onClose } = options;

  async function refresh(): Promise<void> {
    const maximized = await desktopIsMaximized();
    maximizeButton.innerHTML = icon(maximized ? 'restore' : 'maximize', 12);
    maximizeButton.title = t(maximized ? '还原' : '最大化');
    maximizeButton.setAttribute('aria-label', t(maximized ? '还原' : '最大化'));
  }

  async function refreshFullscreen(): Promise<void> {
    if (!inDesktop()) return;
    const fullscreen = await desktopIsFullscreen();
    for (const row of menubar.querySelectorAll<HTMLElement>('[data-menu-check="fullscreen"]')) {
      row.dataset.checked = String(fullscreen);
      row.setAttribute('aria-checked', String(fullscreen));
    }
  }

  async function toggleFullscreen(): Promise<void> {
    if (!inDesktop()) return;
    const next = !(await desktopIsFullscreen());
    await desktopSetFullscreen(next);
    await refreshFullscreen();
    toast(t(next ? '已进入全屏，按 F11 退出' : '已退出全屏'), 'info', 1600);
  }

  minimizeButton.addEventListener('click', () => desktopMinimize());
  maximizeButton.addEventListener('click', () => {
    desktopToggleMaximize();
    window.setTimeout(() => void refresh(), 140);
  });
  closeButton.addEventListener('click', onClose);

  function bindDesktop(): void {
    if (!inDesktop()) return;
    desktopListen('close-requested', onClose);
    desktopOnResized(() => {
      void refresh();
      void refreshFullscreen();
    });
    void refresh();
    void refreshFullscreen();
  }

  return { refresh, refreshFullscreen, toggleFullscreen, bindDesktop };
}
