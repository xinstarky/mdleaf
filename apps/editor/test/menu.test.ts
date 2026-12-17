import { describe, expect, it, vi } from 'vitest';
import type { MenuHandlers } from '../src/menu.js';
import { createMenuRouter, MENU_IDS, TOGGLE_IDS } from '../src/menu.js';

function spyHandlers(): { handlers: MenuHandlers; calls: string[] } {
  const calls: string[] = [];
  const record = (name: string) => (): void => {
    calls.push(name);
  };
  return {
    calls,
    handlers: {
      onNew: record('new'),
      onOpen: record('open'),
      onOpenFolder: record('open-folder'),
      onCloseTab: record('close-tab'),
      onSave: record('save'),
      onSaveAs: record('save-as'),
      onHistory: record('history'),
      onExport: record('export'),
      onExportThemed: record('export-themed'),
      onShareGist: record('share-gist'),
      onExportBilingual: record('export-bilingual'),
      onPrint: record('print'),
      onQuit: record('quit'),
      onCut: record('cut'),
      onCopy: record('copy'),
      onPaste: record('paste'),
      onBold: record('bold'),
      onItalic: record('italic'),
      onCode: record('code'),
      onLink: record('link'),
      onStrike: record('strike'),
      onHeading: (depth) => {
        calls.push(`h${depth}`);
      },
      onUnordered: record('ul'),
      onOrdered: record('ol'),
      onQuote: record('quote'),
      onToggleOutline: record('outline'),
      onToggleSync: record('sync'),
      onToggleFocus: record('focus'),
      onToggleGfm: record('gfm'),
      onToggleAllowHtml: record('allow-html'),
      onToggleMath: record('math'),
      onToggleMermaid: record('mermaid'),
      onToggleTheme: record('theme'),
      onToggleFullscreen: record('fullscreen'),
      onPresent: record('present'),
      onFind: record('find'),
      onReplace: record('replace'),
      onTranslate: record('translate'),
      onBatchTranslate: record('batch-translate'),
      onCsvTable: record('csv-table'),
      onLint: record('lint'),
      onSpeak: record('speak'),
      onToggleTranslatePreview: record('translate-preview'),
      onUndo: record('undo'),
      onRedo: record('redo'),
      onSelectAll: record('select-all'),
      onSettings: record('settings'),
      onShortcuts: record('shortcuts'),
      onCommands: record('commands'),
      onView: (mode) => {
        calls.push(`view-${mode}`);
      },
    },
  };
}

describe('原生菜单路由', () => {
  it('每个菜单 id 都能路由到对应动作', () => {
    const { handlers, calls } = spyHandlers();
    const route = createMenuRouter(handlers);
    for (const id of MENU_IDS) {
      expect(route(id), `${id} 应当被处理`).toBe(true);
    }
    expect(calls).toEqual([...MENU_IDS]);
  });

  it('未知 id 直接忽略', () => {
    const { handlers, calls } = spyHandlers();
    const route = createMenuRouter(handlers);
    expect(route('delete')).toBe(false);
    expect(route('')).toBe(false);
    expect(route('__proto__')).toBe(false);
    expect(calls).toEqual([]);
  });

  it('标题菜单项带层级', () => {
    const onHeading = vi.fn();
    const { handlers } = spyHandlers();
    const route = createMenuRouter({ ...handlers, onHeading });
    route('h1');
    route('h6');
    expect(onHeading).toHaveBeenNthCalledWith(1, 1);
    expect(onHeading).toHaveBeenNthCalledWith(2, 6);
  });

  it('设置类开关与菜单 id 一一对应', () => {
    expect([...TOGGLE_IDS].sort()).toEqual([
      'allow-html',
      'focus',
      'gfm',
      'math',
      'mermaid',
      'outline',
      'sync',
    ]);
    for (const id of TOGGLE_IDS) expect(MENU_IDS).toContain(id);
  });
});
