import type { EditorCommand } from '../editor/editor.js';
import type { ViewMode } from '../settings/settings.js';
import { createMenuRouter } from './menu.js';

export interface MenuRoutesDeps {
  newFile(): void;
  openFile(): void;
  openWorkspaceFolder(): void;
  createWorkspaceFlow(): void;
  newFromTemplateFlow(): void;
  closeActiveTab(): void;
  saveFile(): void;
  saveAs(): void;
  openHistoryDialog(): void;
  exportDocument(): void;
  exportThemedDocument(): void;
  exportWord(): void;
  exportEpub(): void;
  batchExportWorkspace(): void;
  exportStaticSiteFlow(): void;
  startLanShareFlow(): void;
  exportBilingual(): void;
  openPrintPreview(): void;
  requestQuit(): void;
  cutSelection(): void;
  copySelection(): void;
  pasteClipboard(): void;
  openSearch(): void;
  openTranslateDialog(): void;
  openBatchTranslateDialog(): void;
  openCsvDialog(): void;
  openLintDialog(): void;
  toggleSpeech(): void;
  runEditorCommand(command: EditorCommand): void;
  selectAll(): void;
  openLinkDialog(): void;
  runHeading(depth: number): void;
  toggleOutlineDrawer(): void;
  toggleSyncScrollSetting(): void;
  toggleFocusMode(): void;
  toggleGfmSetting(): void;
  toggleAllowHtml(): void;
  toggleMath(): void;
  toggleMermaid(): void;
  toggleTone(): void;
  toggleFullscreen(): void;
  startPresentation(): void;
  openSettings(tab?: string): void;
  openShortcutsDialog(): void;
  openCommandPalette(): void;
  setView(mode: ViewMode): void;
  runPromptTemplateFlow(): void;
  openAiChat(): void;
  openKnowledgeGraph(): void;
}

export interface MenuRoutes {
  routeMenu(id: string): boolean;
}

export function createMenuRoutes(deps: MenuRoutesDeps): MenuRoutes {
  const baseRouteMenu = createMenuRouter({
    onNew: () => deps.newFile(),
    onOpen: () => deps.openFile(),
    onOpenFolder: () => deps.openWorkspaceFolder(),
    onCloseTab: () => deps.closeActiveTab(),
    onSave: () => deps.saveFile(),
    onSaveAs: () => deps.saveAs(),
    onHistory: () => deps.openHistoryDialog(),
    onExport: () => deps.exportDocument(),
    onExportThemed: () => deps.exportThemedDocument(),
    onExportBilingual: () => deps.exportBilingual(),
    onPrint: () => deps.openPrintPreview(),
    onQuit: () => deps.requestQuit(),
    onCut: () => deps.cutSelection(),
    onCopy: () => deps.copySelection(),
    onPaste: () => deps.pasteClipboard(),
    onFind: () => deps.openSearch(),
    onReplace: () => deps.openSearch(),
    onTranslate: () => deps.openTranslateDialog(),
    onBatchTranslate: () => deps.openBatchTranslateDialog(),
    onCsvTable: () => deps.openCsvDialog(),
    onLint: () => deps.openLintDialog(),
    onSpeak: () => deps.toggleSpeech(),
    onUndo: () => deps.runEditorCommand('undo'),
    onRedo: () => deps.runEditorCommand('redo'),
    onSelectAll: () => deps.selectAll(),
    onBold: () => deps.runEditorCommand('bold'),
    onItalic: () => deps.runEditorCommand('italic'),
    onCode: () => deps.runEditorCommand('code'),
    onLink: () => deps.openLinkDialog(),
    onStrike: () => deps.runEditorCommand('strike'),
    onHeading: (depth) => deps.runHeading(depth),
    onUnordered: () => deps.runEditorCommand('ul'),
    onOrdered: () => deps.runEditorCommand('ol'),
    onQuote: () => deps.runEditorCommand('quote'),
    onToggleOutline: () => deps.toggleOutlineDrawer(),
    onToggleSync: () => deps.toggleSyncScrollSetting(),
    onToggleFocus: () => deps.toggleFocusMode(),
    onToggleGfm: () => deps.toggleGfmSetting(),
    onToggleAllowHtml: () => deps.toggleAllowHtml(),
    onToggleMath: () => deps.toggleMath(),
    onToggleMermaid: () => deps.toggleMermaid(),
    onToggleTheme: () => deps.toggleTone(),
    onToggleFullscreen: () => deps.toggleFullscreen(),
    onPresent: () => deps.startPresentation(),
    onSettings: () => deps.openSettings(),
    onShortcuts: () => deps.openShortcutsDialog(),
    onCommands: () => deps.openCommandPalette(),
    onView: (mode) => deps.setView(mode),
  });

  function routeMenu(id: string): boolean {
    if (id === 'new-workspace') {
      deps.createWorkspaceFlow();
      return true;
    }
    if (id === 'new-from-template') {
      deps.newFromTemplateFlow();
      return true;
    }
    if (id === 'export-docx') {
      deps.exportWord();
      return true;
    }
    if (id === 'export-epub') {
      deps.exportEpub();
      return true;
    }
    if (id === 'export-folder') {
      deps.batchExportWorkspace();
      return true;
    }
    if (id === 'export-site') {
      deps.exportStaticSiteFlow();
      return true;
    }
    if (id === 'lan-share') {
      deps.startLanShareFlow();
      return true;
    }
    if (id === 'ai-template') {
      deps.runPromptTemplateFlow();
      return true;
    }
    if (id === 'ai-chat') {
      deps.openAiChat();
      return true;
    }
    if (id === 'knowledge-graph') {
      deps.openKnowledgeGraph();
      return true;
    }
    return baseRouteMenu(id);
  }

  return { routeMenu };
}
