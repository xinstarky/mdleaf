import type { ViewMode } from './settings.js';

export interface ShortcutActions {
  cycleTab(delta: number): void;
  newFile(): void;
  closeActiveTab(): void;
  activateTabAt(index: number): void;
  toggleFullscreen(): void;
  openPalette(): void;
  toggleFocusMode(): void;
  openPrintPreview(): void;
  save(): void;
  saveAs(): void;
  openFile(): void;
  openSettings(): void;
  openShortcuts(): void;
  exportDocument(): void;
  openSearch(): void;
  toggleTone(): void;
  setView(mode: ViewMode): void;
  requestQuit(): void;
  /** 菜单打开时关闭并返回 true */
  closeMenu(): boolean;
  closePopovers(): void;
  isLightboxOpen(): boolean;
  closeLightbox(): void;
}

/** 编辑器全局快捷键；输入框/下拉框里的按键不拦截文件与查找类操作。 */
export function bindEditorShortcuts(
  actions: ShortcutActions,
  isDesktop: () => boolean,
): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) return;
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const target = event.target;
    const inField = target instanceof Element && target.closest('input, textarea, select') !== null;

    if (event.ctrlKey && event.key === 'Tab') {
      event.preventDefault();
      actions.cycleTab(event.shiftKey ? -1 : 1);
      return;
    }
    if (modifier && !event.shiftKey && !event.altKey && key === 't') {
      event.preventDefault();
      actions.newFile();
      return;
    }
    if (modifier && !event.shiftKey && !event.altKey && key === 'w') {
      event.preventDefault();
      actions.closeActiveTab();
      return;
    }
    if (modifier && !event.shiftKey && !event.altKey && /^[1-9]$/u.test(key)) {
      event.preventDefault();
      actions.activateTabAt(Number(key) - 1);
      return;
    }

    if (event.key === 'F11' && isDesktop()) {
      event.preventDefault();
      actions.toggleFullscreen();
      return;
    }
    if (modifier && event.shiftKey && key === 'p') {
      event.preventDefault();
      actions.openPalette();
      return;
    }
    if (modifier && event.shiftKey && key === 'f') {
      event.preventDefault();
      actions.toggleFocusMode();
      return;
    }
    if (modifier && key === 'p') {
      event.preventDefault();
      actions.openPrintPreview();
      return;
    }
    if (modifier && key === 's') {
      event.preventDefault();
      if (event.shiftKey) actions.saveAs();
      else actions.save();
      return;
    }
    if (modifier && key === 'o' && !inField) {
      event.preventDefault();
      actions.openFile();
      return;
    }
    if (modifier && key === 'n' && !inField) {
      event.preventDefault();
      actions.newFile();
      return;
    }
    if (modifier && key === ',') {
      event.preventDefault();
      actions.openSettings();
      return;
    }
    if (modifier && key === '/') {
      event.preventDefault();
      actions.openShortcuts();
      return;
    }
    if (modifier && event.shiftKey && key === 'e') {
      event.preventDefault();
      actions.exportDocument();
      return;
    }
    if (modifier && (key === 'f' || key === 'h') && !inField) {
      event.preventDefault();
      actions.openSearch();
      return;
    }
    if (modifier && event.shiftKey && key === 'l') {
      event.preventDefault();
      actions.toggleTone();
      return;
    }
    const viewByCode: Record<string, ViewMode | undefined> = {
      Digit1: 'edit',
      Digit2: 'split',
      Digit3: 'preview',
    };
    const viewMode = viewByCode[event.code];
    if (modifier && event.shiftKey && viewMode !== undefined) {
      event.preventDefault();
      actions.setView(viewMode);
      return;
    }
    if (modifier && key === 'q' && isDesktop()) {
      event.preventDefault();
      actions.requestQuit();
      return;
    }
    if (event.key === 'Escape') {
      if (actions.closeMenu()) return;
      actions.closePopovers();
      if (actions.isLightboxOpen()) actions.closeLightbox();
    }
  };

  const onEscape = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && actions.isLightboxOpen()) actions.closeLightbox();
  };

  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keydown', onEscape);
  return () => {
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('keydown', onEscape);
  };
}
