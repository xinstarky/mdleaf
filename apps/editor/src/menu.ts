import type { ViewMode } from './settings.js';

/** 原生菜单项 id → 前端动作。纯映射，桌面与网页走同一套行为。 */
export interface MenuHandlers {
  onNew(): void;
  onOpen(): void;
  onOpenFolder(): void;
  onCloseTab(): void;
  onSave(): void;
  onSaveAs(): void;
  onHistory(): void;
  onExport(): void;
  onExportThemed(): void;
  onShareGist(): void;
  onExportBilingual(): void;
  onPrint(): void;
  onQuit(): void;
  onCut(): void;
  onCopy(): void;
  onPaste(): void;
  onBold(): void;
  onItalic(): void;
  onCode(): void;
  onLink(): void;
  onStrike(): void;
  onHeading(depth: number): void;
  onUnordered(): void;
  onOrdered(): void;
  onQuote(): void;
  onToggleOutline(): void;
  onToggleSync(): void;
  onToggleFocus(): void;
  onToggleGfm(): void;
  onToggleAllowHtml(): void;
  onToggleMath(): void;
  onToggleMermaid(): void;
  onToggleTheme(): void;
  onToggleFullscreen(): void;
  onPresent(): void;
  onFind(): void;
  onReplace(): void;
  onTranslate(): void;
  onBatchTranslate(): void;
  onCsvTable(): void;
  onLint(): void;
  onSpeak(): void;
  onToggleTranslatePreview(): void;
  onUndo(): void;
  onRedo(): void;
  onSelectAll(): void;
  onSettings(): void;
  onShortcuts(): void;
  onCommands(): void;
  onView(mode: ViewMode): void;
}

/** 设置类菜单项：勾选状态要跟前端设置同步 */
export const TOGGLE_IDS = [
  'outline',
  'sync',
  'focus',
  'gfm',
  'allow-html',
  'math',
  'mermaid',
] as const;
export type ToggleId = (typeof TOGGLE_IDS)[number];

/** 全部自定义菜单项 id（预置的撤销/复制等不经过这里） */
export const MENU_IDS = [
  'new',
  'open',
  'open-folder',
  'close-tab',
  'save',
  'save-as',
  'history',
  'export',
  'export-themed',
  'share-gist',
  'export-bilingual',
  'print',
  'quit',
  'find',
  'replace',
  'translate',
  'batch-translate',
  'csv-table',
  'lint',
  'speak',
  'undo',
  'redo',
  'cut',
  'copy',
  'paste',
  'select-all',
  'bold',
  'italic',
  'code',
  'link',
  'strike',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'quote',
  'outline',
  'sync',
  'focus',
  'gfm',
  'math',
  'mermaid',
  'allow-html',
  'theme',
  'fullscreen',
  'present',
  'view-edit',
  'view-split',
  'view-preview',
  'translate-preview',
  'settings',
  'shortcuts',
  'commands',
] as const;

export function createMenuRouter(handlers: MenuHandlers): (id: string) => boolean {
  // 用 Map 而不是对象字面量：菜单 id 来自外部，__proto__ / constructor 这类键不能撞上原型链
  const table = new Map<string, () => void>([
    ['new', handlers.onNew],
    ['open', handlers.onOpen],
    ['open-folder', handlers.onOpenFolder],
    ['close-tab', handlers.onCloseTab],
    ['save', handlers.onSave],
    ['save-as', handlers.onSaveAs],
    ['history', handlers.onHistory],
    ['export', handlers.onExport],
    ['export-themed', handlers.onExportThemed],
    ['share-gist', handlers.onShareGist],
    ['export-bilingual', handlers.onExportBilingual],
    ['print', handlers.onPrint],
    ['quit', handlers.onQuit],
    ['find', handlers.onFind],
    ['replace', handlers.onReplace],
    ['translate', handlers.onTranslate],
    ['batch-translate', handlers.onBatchTranslate],
    ['csv-table', handlers.onCsvTable],
    ['lint', handlers.onLint],
    ['speak', handlers.onSpeak],
    ['undo', handlers.onUndo],
    ['redo', handlers.onRedo],
    ['cut', handlers.onCut],
    ['copy', handlers.onCopy],
    ['paste', handlers.onPaste],
    ['select-all', handlers.onSelectAll],
    ['bold', handlers.onBold],
    ['italic', handlers.onItalic],
    ['code', handlers.onCode],
    ['link', handlers.onLink],
    ['strike', handlers.onStrike],
    ['h1', () => handlers.onHeading(1)],
    ['h2', () => handlers.onHeading(2)],
    ['h3', () => handlers.onHeading(3)],
    ['h4', () => handlers.onHeading(4)],
    ['h5', () => handlers.onHeading(5)],
    ['h6', () => handlers.onHeading(6)],
    ['ul', handlers.onUnordered],
    ['ol', handlers.onOrdered],
    ['quote', handlers.onQuote],
    ['outline', handlers.onToggleOutline],
    ['sync', handlers.onToggleSync],
    ['focus', handlers.onToggleFocus],
    ['gfm', handlers.onToggleGfm],
    ['math', handlers.onToggleMath],
    ['mermaid', handlers.onToggleMermaid],
    ['allow-html', handlers.onToggleAllowHtml],
    ['theme', handlers.onToggleTheme],
    ['fullscreen', handlers.onToggleFullscreen],
    ['present', handlers.onPresent],
    ['view-edit', () => handlers.onView('edit')],
    ['view-split', () => handlers.onView('split')],
    ['view-preview', () => handlers.onView('preview')],
    ['translate-preview', handlers.onToggleTranslatePreview],
    ['settings', handlers.onSettings],
    ['shortcuts', handlers.onShortcuts],
    ['commands', handlers.onCommands],
  ]);

  return (id: string): boolean => {
    const action = table.get(id);
    if (action === undefined) return false;
    action();
    return true;
  };
}
