import { describe, expect, it, vi } from 'vitest';
import { createMenuRoutes, type MenuRoutesDeps } from '../../src/app/menu-routes.js';

function makeRoutes(overrides: Partial<MenuRoutesDeps> = {}) {
  const deps: MenuRoutesDeps = {
    newFile: vi.fn(),
    openFile: vi.fn(),
    openWorkspaceFolder: vi.fn(),
    createWorkspaceFlow: vi.fn(),
    newFromTemplateFlow: vi.fn(),
    closeActiveTab: vi.fn(),
    saveFile: vi.fn(),
    saveAs: vi.fn(),
    openHistoryDialog: vi.fn(),
    exportDocument: vi.fn(),
    exportThemedDocument: vi.fn(),
    exportWord: vi.fn(),
    exportEpub: vi.fn(),
    batchExportWorkspace: vi.fn(),
    exportStaticSiteFlow: vi.fn(),
    startLanShareFlow: vi.fn(),
    exportBilingual: vi.fn(),
    openPrintPreview: vi.fn(),
    requestQuit: vi.fn(),
    cutSelection: vi.fn(),
    copySelection: vi.fn(),
    pasteClipboard: vi.fn(),
    openSearch: vi.fn(),
    openTranslateDialog: vi.fn(),
    openBatchTranslateDialog: vi.fn(),
    openCsvDialog: vi.fn(),
    openLintDialog: vi.fn(),
    toggleSpeech: vi.fn(),
    runEditorCommand: vi.fn(),
    selectAll: vi.fn(),
    openLinkDialog: vi.fn(),
    runHeading: vi.fn(),
    toggleOutlineDrawer: vi.fn(),
    toggleSyncScrollSetting: vi.fn(),
    toggleFocusMode: vi.fn(),
    toggleGfmSetting: vi.fn(),
    toggleAllowHtml: vi.fn(),
    toggleMath: vi.fn(),
    toggleMermaid: vi.fn(),
    toggleTone: vi.fn(),
    toggleFullscreen: vi.fn(),
    startPresentation: vi.fn(),
    openSettings: vi.fn(),
    openShortcutsDialog: vi.fn(),
    openCommandPalette: vi.fn(),
    setView: vi.fn(),
    runPromptTemplateFlow: vi.fn(),
    openAiChat: vi.fn(),
    openKnowledgeGraph: vi.fn(),
    ...overrides,
  };
  return { deps, routes: createMenuRoutes(deps) };
}

describe('menu-routes', () => {
  it('路由扩展菜单 id 并返回 true', () => {
    const { deps, routes } = makeRoutes();
    expect(routes.routeMenu('new-workspace')).toBe(true);
    expect(deps.createWorkspaceFlow).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('new-from-template')).toBe(true);
    expect(deps.newFromTemplateFlow).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('export-docx')).toBe(true);
    expect(deps.exportWord).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('export-epub')).toBe(true);
    expect(deps.exportEpub).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('export-folder')).toBe(true);
    expect(deps.batchExportWorkspace).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('export-site')).toBe(true);
    expect(deps.exportStaticSiteFlow).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('lan-share')).toBe(true);
    expect(deps.startLanShareFlow).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('ai-template')).toBe(true);
    expect(deps.runPromptTemplateFlow).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('ai-chat')).toBe(true);
    expect(deps.openAiChat).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('knowledge-graph')).toBe(true);
    expect(deps.openKnowledgeGraph).toHaveBeenCalledTimes(1);
  });

  it('基础菜单与未知 id 交给 createMenuRouter 处理', () => {
    const { deps, routes } = makeRoutes();
    expect(routes.routeMenu('new')).toBe(true);
    expect(deps.newFile).toHaveBeenCalledTimes(1);
    expect(routes.routeMenu('view-preview')).toBe(true);
    expect(deps.setView).toHaveBeenCalledWith('preview');
    expect(routes.routeMenu('unknown-id')).toBe(false);
  });

  it('标题与开关动作透传给依赖', () => {
    const { deps, routes } = makeRoutes();
    routes.routeMenu('h2');
    expect(deps.runHeading).toHaveBeenCalledWith(2);
    routes.routeMenu('allow-html');
    expect(deps.toggleAllowHtml).toHaveBeenCalledTimes(1);
    routes.routeMenu('export-bilingual');
    expect(deps.exportBilingual).toHaveBeenCalledTimes(1);
  });
});
