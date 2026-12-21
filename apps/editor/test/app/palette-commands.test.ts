import { describe, expect, it, vi } from 'vitest';
import { createPaletteCommands, type PaletteCommandsDeps } from '../../src/app/palette-commands.js';
import { t } from '../../src/shared/i18n.js';

function setup() {
  const deps: PaletteCommandsDeps = {
    routeMenu: vi.fn(() => true),
    openWorkspaceFolder: vi.fn(),
    closeWorkspace: vi.fn(),
    openHistoryDialog: vi.fn(),
    openTranslateDialog: vi.fn(),
    openBatchTranslateDialog: vi.fn(),
    toggleSpeech: vi.fn(),
    togglePauseSpeech: vi.fn(),
    runAiWriting: vi.fn(),
    openAiChat: vi.fn(),
    runPromptTemplateFlow: vi.fn(),
    openKnowledgeGraph: vi.fn(),
    toggleFocusMode: vi.fn(),
    toggleTone: vi.fn(),
    startPresentation: vi.fn(),
    openTableEditor: vi.fn(),
    checkUpdates: vi.fn(),
  };
  const commands = createPaletteCommands(deps);
  return { deps, commands };
}

describe('palette-commands', () => {
  it('命令列表按既有顺序提供核心入口', () => {
    const { commands } = setup();
    const list = commands();
    expect(list.length).toBeGreaterThan(40);
    expect(list.slice(0, 4).map((command) => command.label)).toEqual([
      t('新建标签页'),
      t('从模板新建…'),
      t('打开文件…'),
      t('新建工作区…'),
    ]);
    const labels = list.map((command) => command.label);
    expect(labels).toContain(t('导出双语对照…'));
    expect(labels).toContain(t('知识关系图…'));
    expect(labels).toContain(t('编辑表格…'));
    expect(labels.at(-1)).toBe(t('编辑表格…'));
  });

  it('执行命令会调用对应依赖，路由命令透传 id', () => {
    const { deps, commands } = setup();
    const list = commands();
    const find = (label: string) => {
      const command = list.find((item) => item.label === label);
      if (command === undefined) throw new Error(`missing ${label}`);
      return command;
    };
    find(t('新建标签页')).run();
    expect(deps.routeMenu).toHaveBeenCalledWith('new');
    find(t('打开文件夹…')).run();
    expect(deps.openWorkspaceFolder).toHaveBeenCalledTimes(1);
    find(t('AI 润色')).run();
    expect(deps.runAiWriting).toHaveBeenCalledWith('polish');
    find(t('检查更新…')).run();
    expect(deps.checkUpdates).toHaveBeenCalledTimes(1);
    find(t('编辑表格…')).run();
    expect(deps.openTableEditor).toHaveBeenCalledTimes(1);
  });
});
