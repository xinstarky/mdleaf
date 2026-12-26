// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  WorkspaceReplacePreview,
  WorkspaceReplaceResult,
  WorkspaceReplaceRunOptions,
  WorkspaceScanInfo,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceTreeScan,
} from '../../src/app/bridge.js';
import { WorkspaceReplaceCancelledError } from '../../src/app/bridge.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import type { ContextMenuEntry } from '../../src/ui/context-menu.js';
import {
  buildWorkspaceTree,
  createWorkspaceController,
  parentOfPath,
  relativeToRoot,
  validateWorkspaceEntryName,
  type WorkspaceNode,
  type WorkspacePromptOptions,
} from '../../src/workspace/workspace.js';

afterEach(() => {
  vi.useRealTimers();
  setUiLanguage('zh');
  document.body.replaceChildren();
});

function names(nodes: readonly WorkspaceNode[]): string[] {
  return nodes.map((node) => `${node.kind}:${node.name}`);
}

describe('buildWorkspaceTree', () => {
  it('嵌套目录、目录优先排序并忽略 root 外的路径', () => {
    const tree = buildWorkspaceTree('/docs', [
      '/docs/zeta.md',
      '/docs/notes/b.md',
      '/docs/alpha.md',
      '/docs/notes/deep/c.txt',
      '/docs/notes/a.md',
      '/other/out.md',
      '/docsearch/x.md',
      '/docs',
      '/docs',
    ]);

    expect(names(tree)).toEqual(['dir:notes', 'file:alpha.md', 'file:zeta.md']);
    const notes = tree[0]!;
    expect(notes.path).toBe('/docs/notes');
    expect(names(notes.children ?? [])).toEqual(['dir:deep', 'file:a.md', 'file:b.md']);
    const deep = notes.children?.[0];
    expect(deep?.path).toBe('/docs/notes/deep');
    expect(names(deep?.children ?? [])).toEqual(['file:c.txt']);
    expect(deep?.children?.[0]?.path).toBe('/docs/notes/deep/c.txt');
    expect(tree[1]?.children).toBeUndefined();
  });

  it('兼容 Windows 分隔符与大小写不同的盘符', () => {
    expect(relativeToRoot('C:\\Notes', 'c:\\notes\\sub\\a.md')).toBe('sub/a.md');
    expect(relativeToRoot('C:\\Notes\\', 'C:/Notes/b.md')).toBe('b.md');
    expect(relativeToRoot('C:\\Notes', 'C:\\Notes')).toBeNull();
    expect(relativeToRoot('C:\\Notes', 'C:\\NotesExtra\\a.md')).toBeNull();
    expect(relativeToRoot('/docs', '/docs/../secret.md')).toBeNull();

    const tree = buildWorkspaceTree('C:\\Notes', [
      'C:\\Notes\\sub\\a.md',
      'C:/Notes/b.md',
      'C:\\Other\\x.md',
    ]);
    expect(names(tree)).toEqual(['dir:sub', 'file:b.md']);
    expect(tree[0]?.path).toBe('C:\\Notes\\sub');
    expect(tree[0]?.children?.[0]?.path).toBe('C:\\Notes\\sub\\a.md');
    expect(tree[1]?.path).toBe('C:/Notes/b.md');
  });
});

function completeScan(): WorkspaceScanInfo {
  return {
    includedFiles: 0,
    includedDirs: 0,
    truncated: false,
    depthLimitReached: false,
    fileLimitReached: false,
    dirLimitReached: false,
    skippedHidden: 0,
    skippedIgnoredDirs: 0,
    skippedSymlinks: 0,
    unreadableEntries: 0,
  };
}

function setup(withOpenAtLine = true, withScanner = false, withPreview = false) {
  document.body.innerHTML = `
    <section id="workspace-panel" hidden>
      <div class="panel-head workspace-head">
        <h2 id="workspace-title">工作区</h2>
        <div class="workspace-actions">
          <button type="button" id="workspace-refresh">刷新</button>
          <button type="button" id="workspace-close">关闭</button>
        </div>
      </div>
      <div class="workspace-search">
        <input id="workspace-search-input" type="search" />
        <input id="workspace-file-filter-input" type="search" />
        <div class="workspace-search-options">
          <label class="workspace-case-toggle">
            <input id="workspace-case-toggle" type="checkbox" />
            <span>区分大小写</span>
          </label>
          <label class="workspace-case-toggle">
            <input id="workspace-regex-toggle" type="checkbox" />
            <span>正则</span>
          </label>
          <label class="workspace-case-toggle">
            <input id="workspace-whole-word-toggle" type="checkbox" />
            <span>全词</span>
          </label>
        </div>
      </div>
      <div id="workspace-replace-bar" hidden>
        <input id="workspace-replace-input" type="text" />
        <button type="button" id="workspace-replace-all">全部替换</button>
      </div>
      <p id="workspace-search-status" role="status" hidden></p>
      <div id="workspace-search-results" role="list" hidden></div>
      <p id="workspace-status" role="status" hidden></p>
      <div id="workspace-tree" role="tree"></div>
    </section>
  `;
  const panel = document.getElementById('workspace-panel')!;
  const title = document.getElementById('workspace-title')!;
  const status = document.getElementById('workspace-status')!;
  const tree = document.getElementById('workspace-tree')!;
  const refresh = document.getElementById('workspace-refresh') as HTMLButtonElement;
  const close = document.getElementById('workspace-close') as HTMLButtonElement;
  const searchInput = document.getElementById('workspace-search-input') as HTMLInputElement;
  const caseToggle = document.getElementById('workspace-case-toggle') as HTMLInputElement;
  const fileFilterInput = document.getElementById(
    'workspace-file-filter-input',
  ) as HTMLInputElement;
  const regexToggle = document.getElementById('workspace-regex-toggle') as HTMLInputElement;
  const wholeWordToggle = document.getElementById(
    'workspace-whole-word-toggle',
  ) as HTMLInputElement;
  const replaceBar = document.getElementById('workspace-replace-bar')!;
  const replaceInput = document.getElementById('workspace-replace-input') as HTMLInputElement;
  const replaceAllButton = document.getElementById('workspace-replace-all') as HTMLButtonElement;
  const searchStatus = document.getElementById('workspace-search-status')!;
  const searchResults = document.getElementById('workspace-search-results')!;
  const pickFolder = vi.fn(async (): Promise<string | null> => null);
  const listFiles = vi.fn(async (_root: string): Promise<string[]> => []);
  const scanWorkspace = vi.fn(
    async (_root: string): Promise<WorkspaceTreeScan> => ({
      files: [],
      dirs: [],
      scan: completeScan(),
    }),
  );
  const openFile = vi.fn((_path: string): void => {});
  const searchWorkspace = vi.fn(
    async (_root: string, _options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> => [],
  );
  const replaceWorkspace = vi.fn(
    async (
      _root: string,
      _options: WorkspaceSearchOptions,
      _replacement: string,
      _run?: WorkspaceReplaceRunOptions,
    ): Promise<WorkspaceReplaceResult> => ({
      filesChanged: 0,
      replacements: 0,
      files: [],
      failedFiles: [],
      scannedFiles: 0,
      skippedLargeFiles: 0,
      skippedUnreadableFiles: 0,
      scan: {
        includedFiles: 0,
        includedDirs: 0,
        truncated: false,
        depthLimitReached: false,
        fileLimitReached: false,
        dirLimitReached: false,
        skippedHidden: 0,
        skippedIgnoredDirs: 0,
        skippedSymlinks: 0,
        unreadableEntries: 0,
      },
    }),
  );
  const previewWorkspaceReplace = vi.fn(
    async (
      _root: string,
      _options: WorkspaceSearchOptions,
      _replacement: string,
    ): Promise<WorkspaceReplacePreview> => ({
      filesMatched: 0,
      replacements: 0,
      files: [],
      scannedFiles: 0,
      skippedLargeFiles: 0,
      skippedUnreadableFiles: 0,
      scan: completeScan(),
    }),
  );
  const openFileAtLine = vi.fn((_path: string, _line: number): void => {});
  const onFolderChange = vi.fn((_root: string | null): void => {});
  const notify = vi.fn((_message: string, _kind?: string): void => {});
  const listDirs = vi.fn(async (_root: string): Promise<string[]> => []);
  const createFile = vi.fn(async (_root: string, _path: string): Promise<void> => {});
  const createDir = vi.fn(async (_root: string, _path: string): Promise<void> => {});
  const renameEntry = vi.fn(async (_root: string, _from: string, _to: string): Promise<void> => {});
  const deleteEntry = vi.fn(async (_root: string, _path: string): Promise<void> => {});
  const promptText = vi.fn(
    async (_options: WorkspacePromptOptions): Promise<string | null> => null,
  );
  const confirmAction = vi.fn(
    async (_message: string, _okText?: string, _title?: string): Promise<boolean> => false,
  );
  const openMenu = vi.fn(
    (_x: number, _y: number, _entries: readonly ContextMenuEntry[]): void => {},
  );
  const controller = createWorkspaceController({
    panel,
    title,
    status,
    tree,
    refresh,
    close,
    searchInput,
    caseToggle,
    fileFilterInput,
    regexToggle,
    wholeWordToggle,
    replaceBar,
    replaceInput,
    replaceAllButton,
    searchStatus,
    searchResults,
    pickFolder,
    listFiles,
    listDirs,
    ...(withScanner ? { scanWorkspace } : {}),
    createFile,
    createDir,
    renameEntry,
    deleteEntry,
    promptText,
    confirmAction,
    openMenu,
    openFile,
    searchWorkspace,
    ...(withPreview ? { previewWorkspaceReplace } : {}),
    replaceWorkspace,
    ...(withOpenAtLine ? { openFileAtLine } : {}),
    onFolderChange,
    notify,
  });
  return {
    panel,
    title,
    status,
    tree,
    refresh,
    close,
    searchInput,
    caseToggle,
    fileFilterInput,
    regexToggle,
    wholeWordToggle,
    replaceBar,
    replaceInput,
    replaceAllButton,
    searchStatus,
    searchResults,
    pickFolder,
    listFiles,
    listDirs,
    scanWorkspace,
    createFile,
    createDir,
    renameEntry,
    deleteEntry,
    promptText,
    confirmAction,
    openMenu,
    openFile,
    searchWorkspace,
    previewWorkspaceReplace,
    replaceWorkspace,
    openFileAtLine,
    onFolderChange,
    notify,
    controller,
  };
}

function typeQuery(ctx: ReturnType<typeof setup>, value: string): void {
  ctx.searchInput.value = value;
  ctx.searchInput.dispatchEvent(new Event('input'));
}

function pressEnter(ctx: ReturnType<typeof setup>): void {
  ctx.searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
}

function searchOptions(
  query: string,
  overrides: Partial<Omit<WorkspaceSearchOptions, 'query'>> = {},
): WorkspaceSearchOptions {
  return {
    query,
    caseSensitive: false,
    regex: false,
    wholeWord: false,
    fileFilter: '',
    ...overrides,
  };
}

describe('createWorkspaceController', () => {
  it('选到文件夹后渲染文件树、标题、计数并记录 root', async () => {
    const ctx = setup();
    ctx.pickFolder.mockResolvedValue('/docs');
    ctx.listFiles.mockResolvedValue(['/docs/zeta.md', '/docs/notes/a.md', '/docs/notes/b.md']);

    await expect(ctx.controller.openPicker()).resolves.toBe(true);

    expect(ctx.panel.hidden).toBe(false);
    expect(ctx.controller.root()).toBe('/docs');
    expect(ctx.title.textContent).toBe('docs');
    expect(ctx.status.textContent).toBe('3 个文件');
    expect(ctx.status.hidden).toBe(false);
    expect(ctx.onFolderChange).toHaveBeenCalledWith('/docs');
    expect(ctx.listFiles).toHaveBeenCalledWith('/docs');

    const dirButton = ctx.tree.querySelector<HTMLButtonElement>('.workspace-dir');
    expect(dirButton?.getAttribute('aria-expanded')).toBe('true');
    const fileButtons = [...ctx.tree.querySelectorAll<HTMLButtonElement>('.workspace-file')];
    expect(fileButtons.map((button) => button.textContent)).toEqual(['a.md', 'b.md', 'zeta.md']);
    expect(fileButtons[0]?.title).toBe('notes/a.md');
    expect(fileButtons[1]?.title).toBe('notes/b.md');
    expect(fileButtons[2]?.title).toBe('zeta.md');
    expect(ctx.tree.querySelectorAll('[role="treeitem"]').length).toBe(4);
  });

  it('扫描被截断时明确标记工作区不完整', async () => {
    const ctx = setup(true, true);
    ctx.scanWorkspace.mockResolvedValue({
      files: ['/docs/a.md', '/docs/b.md'],
      dirs: [],
      scan: {
        ...completeScan(),
        includedFiles: 2,
        truncated: true,
        fileLimitReached: true,
        skippedHidden: 3,
      },
    });

    await expect(ctx.controller.openFolder('/docs')).resolves.toBe(true);

    expect(ctx.status.textContent).toBe('2 个文件（扫描不完整）');
    expect(ctx.status.dataset.tone).toBe('warning');
    expect(ctx.status.title).toContain('已达到 文件数量 上限');
    expect(ctx.status.title).toContain('已跳过隐藏项 3 个');
    expect(ctx.scanWorkspace).toHaveBeenCalledWith('/docs');
    expect(ctx.listFiles).not.toHaveBeenCalled();
  });

  it('取消选择时不做任何改动', async () => {
    const ctx = setup();
    ctx.pickFolder.mockResolvedValue(null);

    await expect(ctx.controller.openPicker()).resolves.toBe(false);

    expect(ctx.listFiles).not.toHaveBeenCalled();
    expect(ctx.panel.hidden).toBe(true);
    expect(ctx.controller.root()).toBeNull();
    expect(ctx.onFolderChange).not.toHaveBeenCalled();
  });

  it('空文件夹显示提示文案', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue([]);

    await expect(ctx.controller.openFolder('/empty')).resolves.toBe(true);

    expect(ctx.panel.hidden).toBe(false);
    expect(ctx.tree.querySelector('.workspace-empty')?.textContent).toBe(
      '该文件夹下没有 Markdown 文件',
    );
    expect(ctx.tree.querySelectorAll('[role="treeitem"]').length).toBe(0);
    expect(ctx.status.hidden).toBe(true);
  });

  it('点击目录切换展开/折叠并按路径记忆状态', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    await ctx.controller.openFolder('/docs');

    expect(ctx.tree.querySelector('.workspace-file')).not.toBeNull();
    ctx.tree.querySelector<HTMLButtonElement>('.workspace-dir')?.click();
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(0);
    expect(ctx.tree.querySelector('.workspace-dir')?.getAttribute('aria-expanded')).toBe('false');

    // 刷新会重绘，但折叠状态记住
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md', '/docs/top.md']);
    await ctx.controller.refresh();
    expect(ctx.tree.querySelector('.workspace-dir')?.getAttribute('aria-expanded')).toBe('false');
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(1);

    ctx.tree.querySelector<HTMLButtonElement>('.workspace-dir')?.click();
    expect(ctx.tree.querySelector('.workspace-dir')?.getAttribute('aria-expanded')).toBe('true');
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(2);
  });

  it('点击文件调用 openFile 回调', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    await ctx.controller.openFolder('/docs');

    ctx.tree.querySelector<HTMLButtonElement>('.workspace-file')?.click();
    expect(ctx.openFile).toHaveBeenCalledWith('/docs/notes/a.md');
  });

  it('setActiveFile 展开祖先目录并高亮当前文件', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/deep/a.md', '/docs/b.md']);
    await ctx.controller.openFolder('/docs');

    // 先全部折叠
    for (const button of ctx.tree.querySelectorAll<HTMLButtonElement>('.workspace-dir')) {
      button.click();
    }
    // 外层与内层目录都折叠后只剩根文件
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(1);

    ctx.controller.setActiveFile('/docs/notes/deep/a.md');
    const active = ctx.tree.querySelector<HTMLButtonElement>('.workspace-file.active');
    expect(active?.textContent).toBe('a.md');
    expect(active?.getAttribute('aria-current')).toBe('true');
    expect(active?.title).toBe('notes/deep/a.md');
    const dirs = [...ctx.tree.querySelectorAll<HTMLButtonElement>('.workspace-dir')];
    expect(dirs.every((button) => button.getAttribute('aria-expanded') === 'true')).toBe(true);
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(2);

    ctx.controller.setActiveFile(null);
    expect(ctx.tree.querySelector('.workspace-file[aria-current="true"]')).toBeNull();
  });

  it('刷新按钮重新读取文件列表', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(1);

    ctx.listFiles.mockResolvedValue(['/docs/a.md', '/docs/b.md']);
    ctx.refresh.click();
    await vi.waitFor(() => {
      expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(2);
    });
    expect(ctx.listFiles).toHaveBeenLastCalledWith('/docs');
    expect(ctx.status.textContent).toBe('2 个文件');
  });

  it('关闭按钮清空面板并通知设置', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');

    ctx.close.click();

    expect(ctx.panel.hidden).toBe(true);
    expect(ctx.controller.root()).toBeNull();
    expect(ctx.tree.childElementCount).toBe(0);
    expect(ctx.title.textContent).toBe('工作区');
    expect(ctx.onFolderChange).toHaveBeenLastCalledWith(null);
  });

  it('listFiles 失败时显示错误并返回 false，不破坏已有工作区', async () => {
    const ctx = setup();
    ctx.listFiles.mockRejectedValue(new Error('boom'));

    await expect(ctx.controller.openFolder('/bad')).resolves.toBe(false);
    expect(ctx.panel.hidden).toBe(true);
    expect(ctx.controller.root()).toBeNull();
    expect(ctx.status.textContent).toContain('打开文件夹失败');
    expect(ctx.status.textContent).toContain('boom');
    expect(ctx.onFolderChange).not.toHaveBeenCalled();

    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.listFiles.mockRejectedValue(new Error('again'));
    await expect(ctx.controller.openFolder('/broken')).resolves.toBe(false);
    expect(ctx.controller.root()).toBe('/docs');
    expect(ctx.panel.hidden).toBe(false);
    expect(ctx.status.textContent).toContain('again');
  });

  it('选择框抛错时通知用户', async () => {
    const ctx = setup();
    ctx.pickFolder.mockRejectedValue(new Error('dialog failed'));

    await expect(ctx.controller.openPicker()).resolves.toBe(false);
    expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining('dialog failed'), 'error');
  });
});

describe('workspace search', () => {
  it('输入防抖 250ms 后搜索，按 Enter 立即搜索并显示加载态', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    let resolveSearch: (matches: WorkspaceSearchMatch[]) => void = () => {};
    ctx.searchWorkspace.mockImplementationOnce(
      () =>
        new Promise<WorkspaceSearchMatch[]>((resolve) => {
          resolveSearch = resolve;
        }),
    );

    typeQuery(ctx, 'needle');
    expect(ctx.searchWorkspace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(249);
    expect(ctx.searchWorkspace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    expect(ctx.searchWorkspace).toHaveBeenCalledWith('/docs', searchOptions('needle'));
    expect(ctx.tree.hidden).toBe(true);
    expect(ctx.searchResults.hidden).toBe(false);
    expect(ctx.searchStatus.hidden).toBe(false);
    expect(ctx.searchStatus.textContent).toBe('搜索中…');

    resolveSearch([{ path: '/docs/a.md', line: 3, preview: 'needle here' }]);
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(ctx.searchStatus.textContent).toBe('找到 1 处匹配');
    expect(ctx.searchStatus.hidden).toBe(false);

    // Enter 不等待防抖
    typeQuery(ctx, 'other');
    pressEnter(ctx);
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(2);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', searchOptions('other'));
  });

  it('按文件分组渲染结果，点击结果调用 openFileAtLine 并设置激活文件', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/b.md', '/docs/notes/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([
      { path: '/docs/notes/a.md', line: 2, preview: 'hello <b>world</b>' },
      { path: '/docs/notes/a.md', line: 5, preview: 'say hello' },
      { path: '/docs/b.md', line: 1, preview: 'hello' },
    ]);

    typeQuery(ctx, 'hello');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchStatus.textContent).toBe('找到 3 处匹配');
    });

    const headers = [...ctx.searchResults.querySelectorAll('.workspace-result-file')];
    expect(headers.map((node) => node.textContent)).toEqual(['notes/a.md', 'b.md']);
    expect(ctx.searchResults.querySelectorAll('.workspace-result-group').length).toBe(2);
    const items = [
      ...ctx.searchResults.querySelectorAll<HTMLButtonElement>('.workspace-result-item'),
    ];
    expect(items.length).toBe(3);
    expect(items[0]?.textContent).toContain('L2');
    expect(items[0]?.textContent).toContain('hello <b>world</b>');
    expect(items[0]?.querySelector('b')).toBeNull();
    expect(items[0]?.title).toBe('hello <b>world</b>');

    items[0]?.click();
    expect(ctx.openFileAtLine).toHaveBeenCalledWith('/docs/notes/a.md', 2);
    expect(ctx.tree.hidden).toBe(true);

    // 清空输入恢复树，此时树中应带上刚才点击后设置的激活文件
    typeQuery(ctx, '');
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    expect(ctx.tree.hidden).toBe(false);
    expect(ctx.searchResults.hidden).toBe(true);
    expect(ctx.searchResults.childElementCount).toBe(0);
    expect(ctx.searchStatus.hidden).toBe(true);
    expect(ctx.searchStatus.textContent).toBe('');
    const active = ctx.tree.querySelector<HTMLButtonElement>('.workspace-file.active');
    expect(active?.title).toBe('notes/a.md');
  });

  it('未提供 openFileAtLine 时回退到 openFile', async () => {
    const ctx = setup(false);
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 4, preview: 'hit' }]);

    typeQuery(ctx, 'hit');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchResults.querySelectorAll('.workspace-result-item').length).toBe(1);
    });
    ctx.searchResults.querySelector<HTMLButtonElement>('.workspace-result-item')?.click();
    expect(ctx.openFile).toHaveBeenCalledWith('/docs/a.md');
  });

  it('区分大小写切换时立即重搜；无查询不请求', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');

    ctx.caseToggle.checked = true;
    ctx.caseToggle.dispatchEvent(new Event('change'));
    expect(ctx.searchWorkspace).not.toHaveBeenCalled();
    ctx.caseToggle.checked = false;

    typeQuery(ctx, 'Hello');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    });
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', searchOptions('Hello'));

    ctx.caseToggle.checked = true;
    ctx.caseToggle.dispatchEvent(new Event('change'));
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(2);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith(
      '/docs',
      searchOptions('Hello', { caseSensitive: true }),
    );

    ctx.caseToggle.checked = false;
    ctx.caseToggle.dispatchEvent(new Event('change'));
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(3);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', searchOptions('Hello'));
  });

  it('无结果与失败时显示对应文案', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');

    ctx.searchWorkspace.mockResolvedValueOnce([]);
    typeQuery(ctx, 'missing');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchStatus.textContent).toBe('未找到匹配');
    });
    expect(ctx.searchResults.childElementCount).toBe(0);
    expect(ctx.searchResults.hidden).toBe(false);

    ctx.searchWorkspace.mockRejectedValueOnce(new Error('boom'));
    typeQuery(ctx, 'broken');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchStatus.textContent).toBe('搜索工作区失败：boom');
    });
    expect(ctx.searchStatus.dataset.tone).toBe('error');
    expect(ctx.searchResults.childElementCount).toBe(0);
  });

  it('忽略过期响应，不覆盖更新的搜索结果', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md', '/docs/b.md']);
    await ctx.controller.openFolder('/docs');
    const resolvers: Array<(matches: WorkspaceSearchMatch[]) => void> = [];
    ctx.searchWorkspace.mockImplementation(
      () =>
        new Promise<WorkspaceSearchMatch[]>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    typeQuery(ctx, 'old');
    pressEnter(ctx);
    typeQuery(ctx, 'new');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(resolvers.length).toBe(2);
    });

    resolvers[1]?.([{ path: '/docs/b.md', line: 1, preview: 'new result' }]);
    await vi.waitFor(() => {
      expect(ctx.searchResults.textContent).toContain('new result');
    });
    expect(ctx.searchStatus.textContent).toBe('找到 1 处匹配');

    resolvers[0]?.([{ path: '/docs/a.md', line: 1, preview: 'old result' }]);
    await Promise.resolve();
    expect(ctx.searchResults.textContent).toContain('new result');
    expect(ctx.searchResults.textContent).not.toContain('old result');
  });

  it('关闭或切换工作区时清空搜索输入、结果与状态并恢复文件树', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 1, preview: 'hit' }]);
    typeQuery(ctx, 'hit');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchResults.childElementCount).toBe(1);
    });
    ctx.caseToggle.checked = true;
    ctx.close.click();
    expect(ctx.panel.hidden).toBe(true);
    expect(ctx.searchInput.value).toBe('');
    expect(ctx.caseToggle.checked).toBe(true);
    expect(ctx.searchResults.hidden).toBe(true);
    expect(ctx.searchResults.childElementCount).toBe(0);
    expect(ctx.searchStatus.hidden).toBe(true);
    expect(ctx.searchStatus.textContent).toBe('');
    expect(ctx.tree.hidden).toBe(false);

    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    typeQuery(ctx, 'hit');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchResults.childElementCount).toBe(1);
    });
    ctx.listFiles.mockResolvedValue(['/other/b.md']);
    await ctx.controller.openFolder('/other');
    expect(ctx.searchInput.value).toBe('');
    expect(ctx.searchResults.hidden).toBe(true);
    expect(ctx.searchResults.childElementCount).toBe(0);
    expect(ctx.searchStatus.hidden).toBe(true);
    expect(ctx.tree.hidden).toBe(false);
    expect(ctx.tree.textContent).toContain('b.md');
  });

  it('刷新工作区时查询非空会自动重搜', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 1, preview: 'hit' }]);
    typeQuery(ctx, 'hit');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    });

    ctx.searchWorkspace.mockResolvedValue([
      { path: '/docs/a.md', line: 1, preview: 'hit' },
      { path: '/docs/a.md', line: 2, preview: 'hit again' },
    ]);
    ctx.refresh.click();
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(2);
    });
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', searchOptions('hit'));
    await vi.waitFor(() => {
      expect(ctx.searchStatus.textContent).toBe('找到 2 处匹配');
    });
    expect(ctx.tree.hidden).toBe(true);
  });

  it('无工作区时输入搜索不会发起请求', async () => {
    const ctx = setup();
    typeQuery(ctx, 'anything');
    pressEnter(ctx);
    expect(ctx.searchWorkspace).not.toHaveBeenCalled();
    expect(ctx.tree.hidden).toBe(false);
    expect(ctx.searchResults.hidden).toBe(true);
  });

  it('正则、全词、文件过滤与大小写选项会传给搜索并随切换重搜', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');

    ctx.regexToggle.checked = true;
    ctx.regexToggle.dispatchEvent(new Event('change'));
    expect(ctx.searchWorkspace).not.toHaveBeenCalled();

    ctx.wholeWordToggle.checked = true;
    ctx.caseToggle.checked = true;
    ctx.fileFilterInput.value = 'notes/*.md';
    typeQuery(ctx, 'h.*o');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    });
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', {
      query: 'h.*o',
      caseSensitive: true,
      regex: true,
      wholeWord: true,
      fileFilter: 'notes/*.md',
    });

    ctx.wholeWordToggle.checked = false;
    ctx.wholeWordToggle.dispatchEvent(new Event('change'));
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(2);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', {
      query: 'h.*o',
      caseSensitive: true,
      regex: true,
      wholeWord: false,
      fileFilter: 'notes/*.md',
    });
  });

  it('文件过滤输入防抖触发搜索，按 Enter 立即搜索', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([]);
    typeQuery(ctx, 'needle');
    pressEnter(ctx);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    ctx.searchWorkspace.mockClear();

    ctx.fileFilterInput.value = '*.md';
    ctx.fileFilterInput.dispatchEvent(new Event('input'));
    expect(ctx.searchWorkspace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(249);
    expect(ctx.searchWorkspace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith(
      '/docs',
      searchOptions('needle', { fileFilter: '*.md' }),
    );

    ctx.searchWorkspace.mockClear();
    ctx.fileFilterInput.value = 'docs/*';
    ctx.fileFilterInput.dispatchEvent(new Event('input'));
    ctx.fileFilterInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith(
      '/docs',
      searchOptions('needle', { fileFilter: 'docs/*' }),
    );
    await vi.advanceTimersByTimeAsync(300);
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
  });

  it('搜索时显示替换栏，无匹配仍显示，清空查询时隐藏', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    expect(ctx.replaceBar.hidden).toBe(true);

    ctx.searchWorkspace.mockResolvedValueOnce([]);
    typeQuery(ctx, 'missing');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchStatus.textContent).toBe('未找到匹配');
    });
    expect(ctx.replaceBar.hidden).toBe(false);

    typeQuery(ctx, '');
    expect(ctx.replaceBar.hidden).toBe(true);
    expect(ctx.tree.hidden).toBe(false);
  });

  it('全部替换：确认取消不调用，确认后替换、提示成功、刷新并重搜', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md', '/docs/b.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 1, preview: 'hello' }]);
    typeQuery(ctx, 'hello');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    });

    ctx.replaceInput.value = 'world';
    ctx.confirmAction.mockResolvedValueOnce(false);
    ctx.replaceAllButton.click();
    await vi.waitFor(() => {
      expect(ctx.confirmAction).toHaveBeenCalledTimes(1);
    });
    expect(ctx.confirmAction).toHaveBeenLastCalledWith(
      '确定将工作区中匹配「hello」的内容全部替换为「world」吗？此操作不可撤销。',
      '全部替换',
      '批量替换',
    );
    expect(ctx.replaceWorkspace).not.toHaveBeenCalled();
    expect(ctx.replaceAllButton.disabled).toBe(false);

    ctx.replaceInput.value = '';
    ctx.confirmAction.mockResolvedValueOnce(false);
    ctx.replaceAllButton.click();
    await vi.waitFor(() => {
      expect(ctx.confirmAction).toHaveBeenCalledTimes(2);
    });
    expect(ctx.confirmAction).toHaveBeenLastCalledWith(
      '确定将工作区中匹配「hello」的内容全部替换为「（空）」吗？此操作不可撤销。',
      '全部替换',
      '批量替换',
    );
    expect(ctx.replaceWorkspace).not.toHaveBeenCalled();

    ctx.replaceInput.value = 'world';
    ctx.confirmAction.mockResolvedValueOnce(true);
    let resolveReplace: (result: WorkspaceReplaceResult) => void = () => {};
    ctx.replaceWorkspace.mockImplementationOnce(
      () =>
        new Promise<WorkspaceReplaceResult>((resolve) => {
          resolveReplace = resolve;
        }),
    );
    ctx.replaceAllButton.click();
    await vi.waitFor(() => {
      expect(ctx.replaceWorkspace).toHaveBeenCalledTimes(1);
    });
    expect(ctx.replaceWorkspace).toHaveBeenCalledWith(
      '/docs',
      searchOptions('hello'),
      'world',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(ctx.replaceAllButton.disabled).toBe(false);
    expect(ctx.replaceAllButton.textContent).toBe('取消替换');
    ctx.replaceWorkspace.mock.calls[0]?.[3]?.onProgress?.({
      phase: 'replacing',
      processed: 1,
      total: 2,
      filesChanged: 1,
      replacements: 1,
    });
    expect(ctx.replaceAllButton.textContent).toBe('取消替换（1/2）');

    resolveReplace({
      filesChanged: 2,
      replacements: 3,
      files: ['/docs/a.md', '/docs/b.md'],
      failedFiles: [],
      scannedFiles: 2,
      skippedLargeFiles: 0,
      skippedUnreadableFiles: 0,
      scan: {
        includedFiles: 2,
        includedDirs: 0,
        truncated: false,
        depthLimitReached: false,
        fileLimitReached: false,
        dirLimitReached: false,
        skippedHidden: 0,
        skippedIgnoredDirs: 0,
        skippedSymlinks: 0,
        unreadableEntries: 0,
      },
    });
    await vi.waitFor(() => {
      expect(ctx.notify).toHaveBeenCalledWith('已替换 3 处（2 个文件）', 'success');
    });
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(2);
    });
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', searchOptions('hello'));
    await vi.waitFor(() => {
      expect(ctx.replaceAllButton.disabled).toBe(false);
    });
    expect(ctx.replaceAllButton.textContent).toBe('全部替换');
  });

  it('运行中可点击取消，等待原生任务恢复后再恢复按钮', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 1, preview: 'hit' }]);
    typeQuery(ctx, 'hit');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    });
    ctx.replaceInput.value = 'x';
    ctx.confirmAction.mockResolvedValueOnce(true);
    let rejectReplace: (error: unknown) => void = () => {};
    ctx.replaceWorkspace.mockImplementationOnce(
      () =>
        new Promise<WorkspaceReplaceResult>((_resolve, reject) => {
          rejectReplace = reject;
        }),
    );
    ctx.replaceAllButton.click();
    await vi.waitFor(() => {
      expect(ctx.replaceWorkspace).toHaveBeenCalledTimes(1);
    });
    const run = ctx.replaceWorkspace.mock.calls[0]?.[3];
    ctx.replaceAllButton.click();
    expect(run?.signal?.aborted).toBe(true);
    expect(ctx.replaceAllButton.disabled).toBe(true);
    expect(ctx.replaceAllButton.textContent).toBe('正在取消并恢复…');

    rejectReplace(new WorkspaceReplaceCancelledError());
    await vi.waitFor(() => {
      expect(ctx.notify).toHaveBeenCalledWith('已取消替换，已恢复所有已修改文件', 'info');
    });
    expect(ctx.replaceAllButton.disabled).toBe(false);
    expect(ctx.replaceAllButton.textContent).toBe('全部替换');
  });

  it('全部替换前核对完整范围，并说明不会处理的文件', async () => {
    const ctx = setup(true, false, true);
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 1, preview: 'hello' }]);
    typeQuery(ctx, 'hello');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchStatus.textContent).toBe('找到 1 处匹配');
    });

    ctx.previewWorkspaceReplace.mockResolvedValue({
      filesMatched: 4,
      replacements: 7,
      files: [],
      scannedFiles: 12,
      skippedLargeFiles: 2,
      skippedUnreadableFiles: 1,
      scan: completeScan(),
    });
    ctx.confirmAction.mockResolvedValueOnce(false);
    ctx.replaceInput.value = 'world';
    ctx.replaceAllButton.click();

    await vi.waitFor(() => {
      expect(ctx.confirmAction).toHaveBeenCalledTimes(1);
    });
    const message = ctx.confirmAction.mock.calls[0]?.[0] ?? '';
    expect(message).toContain('将扫描 12 个候选文件');
    expect(message).toContain('修改其中 4 个文件的 7 处匹配');
    expect(message).toContain('另有 3 个文件因过大或无法读取不会被修改');
    expect(ctx.replaceWorkspace).not.toHaveBeenCalled();
    expect(ctx.replaceAllButton.disabled).toBe(false);
  });

  it('全部替换失败时通知错误并恢复按钮', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 1, preview: 'hit' }]);
    typeQuery(ctx, 'hit');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
    });
    ctx.replaceInput.value = 'x';
    ctx.confirmAction.mockResolvedValueOnce(true);
    ctx.replaceWorkspace.mockRejectedValueOnce(new Error('boom'));

    ctx.replaceAllButton.click();
    await vi.waitFor(() => {
      expect(ctx.notify).toHaveBeenCalledWith('替换工作区失败：boom', 'error');
    });
    await vi.waitFor(() => {
      expect(ctx.replaceAllButton.disabled).toBe(false);
    });
    expect(ctx.replaceAllButton.textContent).toBe('全部替换');
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(1);
  });

  it('无工作区或查询为空时点击全部替换不执行', async () => {
    const ctx = setup();
    ctx.replaceInput.value = 'x';
    ctx.replaceAllButton.click();
    await Promise.resolve();
    expect(ctx.confirmAction).not.toHaveBeenCalled();
    expect(ctx.replaceWorkspace).not.toHaveBeenCalled();

    await ctx.controller.openFolder('/docs');
    ctx.replaceAllButton.click();
    await Promise.resolve();
    expect(ctx.confirmAction).not.toHaveBeenCalled();
    expect(ctx.replaceWorkspace).not.toHaveBeenCalled();
  });

  it('关闭工作区时重置文件过滤、正则/全词、替换输入并隐藏替换栏', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    ctx.searchWorkspace.mockResolvedValue([{ path: '/docs/a.md', line: 1, preview: 'hit' }]);
    ctx.fileFilterInput.value = '*.md';
    ctx.regexToggle.checked = true;
    ctx.wholeWordToggle.checked = true;
    ctx.replaceInput.value = 'replacement';
    typeQuery(ctx, 'hit');
    pressEnter(ctx);
    await vi.waitFor(() => {
      expect(ctx.replaceBar.hidden).toBe(false);
    });

    ctx.close.click();
    expect(ctx.fileFilterInput.value).toBe('');
    expect(ctx.regexToggle.checked).toBe(false);
    expect(ctx.wholeWordToggle.checked).toBe(false);
    expect(ctx.replaceInput.value).toBe('');
    expect(ctx.replaceBar.hidden).toBe(true);
  });
});

describe('buildWorkspaceTree 显式目录列表', () => {
  it('包含空目录、嵌套目录并忽略 root 外与重复目录', () => {
    const tree = buildWorkspaceTree(
      '/docs',
      ['/docs/a.md'],
      ['/docs/empty', '/docs/notes/deep', '/docs/empty', '/other/out', '/docs/../bad', '/docs'],
    );
    expect(names(tree)).toEqual(['dir:empty', 'dir:notes', 'file:a.md']);
    const empty = tree[0]!;
    expect(empty.path).toBe('/docs/empty');
    expect(empty.children).toEqual([]);
    const notes = tree[1]!;
    expect(notes.path).toBe('/docs/notes');
    expect(names(notes.children ?? [])).toEqual(['dir:deep']);
    expect(notes.children?.[0]?.path).toBe('/docs/notes/deep');
    expect(notes.children?.[0]?.children).toEqual([]);
  });
});

describe('validateWorkspaceEntryName 与 parentOfPath', () => {
  it('拒绝空值、非法字符、路径分隔符与点号', () => {
    expect(validateWorkspaceEntryName('', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('   ', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('.', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('..', 'dir')).toBeNull();
    expect(validateWorkspaceEntryName('a/b', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('a\\b', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('a<b>.md', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('a:b.md', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('a|b.md', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('a\u0001.md', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('...', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('folder/', 'dir')).toBeNull();
  });

  it('文件补全默认扩展名并校验白名单，保留已有合法扩展名', () => {
    expect(validateWorkspaceEntryName('笔记', 'file')).toBe('笔记.md');
    expect(validateWorkspaceEntryName('笔记', 'file', '.markdown')).toBe('笔记.markdown');
    expect(validateWorkspaceEntryName('笔记', 'file', 'mdx')).toBe('笔记.mdx');
    expect(validateWorkspaceEntryName('notes.MD', 'file')).toBe('notes.MD');
    expect(validateWorkspaceEntryName('notes.txt', 'file')).toBe('notes.txt');
    expect(validateWorkspaceEntryName('notes.markdown', 'file')).toBe('notes.markdown');
    expect(validateWorkspaceEntryName('notes.exe', 'file')).toBeNull();
    expect(validateWorkspaceEntryName('notes.', 'file')).toBe('notes.md');
    expect(validateWorkspaceEntryName('notes.  ', 'file')).toBe('notes.md');
  });

  it('目录不强制扩展名', () => {
    expect(validateWorkspaceEntryName('我的文件夹', 'dir')).toBe('我的文件夹');
    expect(validateWorkspaceEntryName('folder.name', 'dir')).toBe('folder.name');
    expect(validateWorkspaceEntryName('folder. ', 'dir')).toBe('folder');
  });

  it('拒绝 Windows 保留设备名（含基名与大小写），不误伤普通名称', () => {
    for (const reserved of [
      'CON',
      'con.md',
      'Prn.md',
      'aux.txt',
      'NUL',
      'COM1.md',
      'com9',
      'LPT1.txt',
      'lpt9',
    ]) {
      expect(validateWorkspaceEntryName(reserved, 'file')).toBeNull();
      expect(validateWorkspaceEntryName(reserved, 'dir')).toBeNull();
    }
    expect(validateWorkspaceEntryName('console.md', 'file')).toBe('console.md');
    expect(validateWorkspaceEntryName('com10.md', 'file')).toBe('com10.md');
    expect(validateWorkspaceEntryName('notes-lpt1.md', 'file')).toBe('notes-lpt1.md');
    expect(validateWorkspaceEntryName('console', 'dir')).toBe('console');
  });

  it('parentOfPath 支持 / 与 \\', () => {
    expect(parentOfPath('/docs/notes/a.md')).toBe('/docs/notes');
    expect(parentOfPath('/docs')).toBe('/');
    expect(parentOfPath('C:\\Notes\\a.md')).toBe('C:\\Notes');
    expect(parentOfPath('a.md')).toBe('');
  });
});

type MenuItem = Extract<ContextMenuEntry, { label: string }>;

function menuItems(entries: readonly ContextMenuEntry[]): MenuItem[] {
  return entries.filter((entry): entry is MenuItem => 'label' in entry);
}

function menuLabels(entries: readonly ContextMenuEntry[]): string[] {
  return menuItems(entries).map((entry) => entry.label);
}

async function runMenu(entries: readonly ContextMenuEntry[], label: string): Promise<void> {
  const item = menuItems(entries).find((entry) => entry.label === label);
  expect(item).toBeDefined();
  await item?.run();
}

function contextMenuAt(
  ctx: ReturnType<typeof setup>,
  target: Element,
): readonly ContextMenuEntry[] {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 12,
    clientY: 34,
  });
  target.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  const call = ctx.openMenu.mock.calls.at(-1);
  expect(call?.[0]).toBe(12);
  expect(call?.[1]).toBe(34);
  return call?.[2] ?? [];
}

interface FakeDataTransfer {
  readonly types: string[];
  effectAllowed: string;
  dropEffect: string;
  setData(type: string, value: string): void;
  getData(type: string): string;
}

function fakeDataTransfer(): FakeDataTransfer {
  const store = new Map<string, string>();
  return {
    get types(): string[] {
      return [...store.keys()];
    },
    effectAllowed: 'none',
    dropEffect: 'none',
    setData(type: string, value: string): void {
      store.set(type, value);
    },
    getData(type: string): string {
      return store.get(type) ?? '';
    },
  };
}

function dragEvent(type: string, dataTransfer: FakeDataTransfer): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer, configurable: true });
  return event;
}

function dirButton(ctx: ReturnType<typeof setup>, path: string): HTMLButtonElement {
  const button = ctx.tree.querySelector<HTMLButtonElement>(
    `button.workspace-row[data-workspace-dir="${path}"]`,
  );
  expect(button).not.toBeNull();
  return button!;
}

function fileButton(ctx: ReturnType<typeof setup>, path: string): HTMLButtonElement {
  const button = ctx.tree.querySelector<HTMLButtonElement>(
    `button.workspace-row[data-workspace-file="${path}"]`,
  );
  expect(button).not.toBeNull();
  return button!;
}

describe('workspace 右键菜单', () => {
  it('目录、文件与空白区域展示各自的菜单项', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md', '/docs/zeta.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes', '/docs/empty']);
    await ctx.controller.openFolder('/docs');

    const dirEntries = contextMenuAt(ctx, dirButton(ctx, '/docs/notes'));
    expect(menuLabels(dirEntries)).toEqual([
      '新建 Markdown 文件…',
      '新建文件夹…',
      '重命名…',
      '删除文件夹',
      '刷新',
    ]);
    expect(menuItems(dirEntries).find((entry) => entry.label === '删除文件夹')?.danger).toBe(true);

    const fileEntries = contextMenuAt(ctx, fileButton(ctx, '/docs/zeta.md'));
    expect(menuLabels(fileEntries)).toEqual(['打开', '重命名…', '删除文件']);
    expect(menuItems(fileEntries).find((entry) => entry.label === '删除文件')?.danger).toBe(true);

    const rootEntries = contextMenuAt(ctx, ctx.tree);
    expect(menuLabels(rootEntries)).toEqual(['新建 Markdown 文件…', '新建文件夹…', '刷新']);
  });
});

describe('workspace 文件管理操作', () => {
  it('新建 Markdown 文件：补全 .md、调用后端、刷新并打开', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes', '/docs/empty']);
    ctx.promptText.mockResolvedValue('笔记');
    await ctx.controller.openFolder('/docs');
    const callsBefore = ctx.listFiles.mock.calls.length;

    const entries = contextMenuAt(ctx, dirButton(ctx, '/docs/notes'));
    await runMenu(entries, '新建 Markdown 文件…');

    expect(ctx.promptText).toHaveBeenCalledWith({
      title: '新建 Markdown 文件',
      label: '文件名',
      initial: '未命名.md',
      confirmLabel: '创建',
      validate: expect.any(Function),
    });
    const validate = ctx.promptText.mock.calls[0]?.[0]?.validate;
    expect(validate?.('笔记')).toBeNull();
    expect(validate?.('../escape.md')).toBe('名称不能包含路径分隔符或以下字符：\\ / : * ? " < > |');
    expect(ctx.createFile).toHaveBeenCalledWith('/docs', '/docs/notes/笔记.md');
    expect(ctx.listFiles.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(ctx.openFile).toHaveBeenCalledWith('/docs/notes/笔记.md');
  });

  it('新建 Markdown 文件：非法名称不调用后端并提示具体原因', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    ctx.promptText.mockResolvedValue('bad.exe');
    await ctx.controller.openFolder('/docs');

    let entries = contextMenuAt(ctx, ctx.tree);
    await runMenu(entries, '新建 Markdown 文件…');

    expect(ctx.createFile).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenLastCalledWith(
      '文件名无效：请使用 .md / .markdown / .mdx / .txt 结尾',
      'error',
    );

    ctx.promptText.mockResolvedValue('../escape.md');
    entries = contextMenuAt(ctx, ctx.tree);
    await runMenu(entries, '新建 Markdown 文件…');
    expect(ctx.createFile).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenLastCalledWith(
      '名称不能包含路径分隔符或以下字符：\\ / : * ? " < > |',
      'error',
    );

    ctx.promptText.mockResolvedValue('CON.md');
    entries = contextMenuAt(ctx, ctx.tree);
    await runMenu(entries, '新建 Markdown 文件…');
    expect(ctx.createFile).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenLastCalledWith('名称使用了系统保留名称，请更换', 'error');
  });

  it('新建 Markdown 文件：取消提示不操作', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    ctx.promptText.mockResolvedValue(null);
    await ctx.controller.openFolder('/docs');

    await runMenu(contextMenuAt(ctx, ctx.tree), '新建 Markdown 文件…');
    expect(ctx.createFile).not.toHaveBeenCalled();
  });

  it('新建文件夹：调用 createDir 并刷新列表', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    ctx.listDirs.mockResolvedValue([]);
    ctx.promptText.mockResolvedValue('子目录');
    await ctx.controller.openFolder('/docs');
    const callsBefore = ctx.listDirs.mock.calls.length;

    await runMenu(contextMenuAt(ctx, ctx.tree), '新建文件夹…');

    expect(ctx.promptText).toHaveBeenCalledWith({
      title: '新建文件夹',
      label: '文件夹名',
      initial: '新建文件夹',
      confirmLabel: '创建',
      validate: expect.any(Function),
    });
    expect(ctx.createDir).toHaveBeenCalledWith('/docs', '/docs/子目录');
    expect(ctx.listDirs.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('新建文件夹成功后自动展开目标父目录', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes']);
    await ctx.controller.openFolder('/docs');
    dirButton(ctx, '/docs/notes').click();
    expect(dirButton(ctx, '/docs/notes').getAttribute('aria-expanded')).toBe('false');

    ctx.promptText.mockResolvedValue('child');
    ctx.listDirs.mockResolvedValue(['/docs/notes', '/docs/notes/child']);
    await runMenu(contextMenuAt(ctx, dirButton(ctx, '/docs/notes')), '新建文件夹…');

    expect(ctx.createDir).toHaveBeenCalledWith('/docs', '/docs/notes/child');
    await vi.waitFor(() => {
      expect(dirButton(ctx, '/docs/notes').getAttribute('aria-expanded')).toBe('true');
    });
    expect(dirButton(ctx, '/docs/notes/child')).not.toBeNull();
  });

  it('目录行支持 F2 重命名与 Delete 删除，输入区和普通按键不受影响', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes']);
    await ctx.controller.openFolder('/docs');

    const ignored = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
    });
    ctx.tree.dispatchEvent(ignored);
    expect(ignored.defaultPrevented).toBe(false);

    const otherKey = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    dirButton(ctx, '/docs/notes').dispatchEvent(otherKey);
    expect(otherKey.defaultPrevented).toBe(false);

    ctx.promptText.mockResolvedValueOnce('renamed');
    ctx.listDirs.mockResolvedValue(['/docs/renamed']);
    ctx.listFiles.mockResolvedValue(['/docs/renamed/a.md']);
    const f2 = new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true });
    dirButton(ctx, '/docs/notes').dispatchEvent(f2);
    expect(f2.defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      expect(ctx.renameEntry).toHaveBeenCalledWith('/docs', '/docs/notes', '/docs/renamed');
    });

    ctx.confirmAction.mockResolvedValueOnce(true);
    await vi.waitFor(() => {
      expect(dirButton(ctx, '/docs/renamed')).not.toBeNull();
    });
    const del = new KeyboardEvent('keydown', {
      key: 'Delete',
      bubbles: true,
      cancelable: true,
    });
    dirButton(ctx, '/docs/renamed').dispatchEvent(del);
    expect(del.defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      expect(ctx.confirmAction).toHaveBeenCalledWith(
        '确定删除文件夹「renamed」及其中的所有内容吗？此操作不可恢复，并会清除其中文件在本机的历史版本和 AI 对话。',
        '删除',
        '删除',
      );
      expect(ctx.deleteEntry).toHaveBeenCalledWith('/docs', '/docs/renamed');
    });
  });

  it('文件行支持 F2 重命名与 Delete 删除', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md', '/docs/b.md']);
    await ctx.controller.openFolder('/docs');

    ctx.promptText.mockResolvedValueOnce('renamed');
    ctx.listFiles.mockResolvedValue(['/docs/renamed.md', '/docs/b.md']);
    const f2 = new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true });
    fileButton(ctx, '/docs/a.md').dispatchEvent(f2);
    expect(f2.defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      expect(ctx.renameEntry).toHaveBeenCalledWith('/docs', '/docs/a.md', '/docs/renamed.md');
    });
    await vi.waitFor(() => {
      expect(fileButton(ctx, '/docs/b.md')).not.toBeNull();
    });

    ctx.confirmAction.mockResolvedValueOnce(true);
    ctx.listFiles.mockResolvedValue(['/docs/renamed.md']);
    const del = new KeyboardEvent('keydown', {
      key: 'Delete',
      bubbles: true,
      cancelable: true,
    });
    fileButton(ctx, '/docs/b.md').dispatchEvent(del);
    expect(del.defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      expect(ctx.deleteEntry).toHaveBeenCalledWith('/docs', '/docs/b.md');
    });
  });

  it('新建文件夹与重命名文件夹：非法名称提示具体原因', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes']);
    await ctx.controller.openFolder('/docs');
    ctx.promptText.mockResolvedValueOnce('bad/name');

    await runMenu(contextMenuAt(ctx, ctx.tree), '新建文件夹…');
    expect(ctx.createDir).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenLastCalledWith(
      '名称不能包含路径分隔符或以下字符：\\ / : * ? " < > |',
      'error',
    );

    ctx.promptText.mockResolvedValueOnce('bad*name');
    await runMenu(contextMenuAt(ctx, dirButton(ctx, '/docs/notes')), '重命名…');
    expect(ctx.renameEntry).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenLastCalledWith(
      '名称不能包含路径分隔符或以下字符：\\ / : * ? " < > |',
      'error',
    );
  });

  it('重命名文件：无扩展名自动补原扩展名并更新 activeFile 前缀', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md', '/docs/zeta.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes']);
    await ctx.controller.openFolder('/docs');
    ctx.controller.setActiveFile('/docs/notes/a.md');
    ctx.promptText.mockResolvedValue('renamed');
    ctx.listFiles.mockResolvedValue(['/docs/notes/renamed.md', '/docs/zeta.md']);

    const entries = contextMenuAt(ctx, fileButton(ctx, '/docs/notes/a.md'));
    await runMenu(entries, '重命名…');

    expect(ctx.promptText).toHaveBeenCalledWith({
      title: '重命名',
      label: '新名称',
      initial: 'a.md',
      confirmLabel: '重命名',
      validate: expect.any(Function),
    });
    expect(ctx.renameEntry).toHaveBeenCalledWith(
      '/docs',
      '/docs/notes/a.md',
      '/docs/notes/renamed.md',
    );
    const active = ctx.tree.querySelector<HTMLButtonElement>('.workspace-file.active');
    expect(active?.dataset.workspaceFile).toBe('/docs/notes/renamed.md');
  });

  it('重命名目录：更新 activeFile 与折叠前缀', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes']);
    await ctx.controller.openFolder('/docs');
    ctx.controller.setActiveFile('/docs/notes/a.md');
    // 折叠 notes 目录，重命名后仍保持折叠
    dirButton(ctx, '/docs/notes').click();
    expect(dirButton(ctx, '/docs/notes').getAttribute('aria-expanded')).toBe('false');
    ctx.promptText.mockResolvedValue('renamed');
    ctx.listFiles.mockResolvedValue(['/docs/renamed/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/renamed']);

    const entries = contextMenuAt(ctx, dirButton(ctx, '/docs/notes'));
    await runMenu(entries, '重命名…');

    expect(ctx.renameEntry).toHaveBeenCalledWith('/docs', '/docs/notes', '/docs/renamed');
    expect(dirButton(ctx, '/docs/renamed').getAttribute('aria-expanded')).toBe('false');
    // 展开后可见且 active 状态保留
    dirButton(ctx, '/docs/renamed').click();
    const active = ctx.tree.querySelector<HTMLButtonElement>('.workspace-file.active');
    expect(active?.dataset.workspaceFile).toBe('/docs/renamed/a.md');
  });

  it('重命名输入未变化时不调用后端', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    ctx.promptText.mockResolvedValue('a.md');
    await ctx.controller.openFolder('/docs');

    await runMenu(contextMenuAt(ctx, fileButton(ctx, '/docs/a.md')), '重命名…');
    expect(ctx.renameEntry).not.toHaveBeenCalled();
  });

  it('删除文件：取消不操作，确认后删除、刷新并清除 activeFile', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md', '/docs/zeta.md']);
    await ctx.controller.openFolder('/docs');
    ctx.controller.setActiveFile('/docs/a.md');

    ctx.confirmAction.mockResolvedValueOnce(false);
    await runMenu(contextMenuAt(ctx, fileButton(ctx, '/docs/a.md')), '删除文件');
    expect(ctx.deleteEntry).not.toHaveBeenCalled();
    expect(ctx.confirmAction).toHaveBeenLastCalledWith(
      '确定删除文件「a.md」吗？此操作不可恢复，并会清除该文件在本机的历史版本和 AI 对话。',
      '删除',
      '删除',
    );

    ctx.confirmAction.mockResolvedValueOnce(true);
    ctx.listFiles.mockResolvedValue(['/docs/zeta.md']);
    await runMenu(contextMenuAt(ctx, fileButton(ctx, '/docs/a.md')), '删除文件');
    expect(ctx.deleteEntry).toHaveBeenCalledWith('/docs', '/docs/a.md');
    expect(ctx.tree.querySelector('.workspace-file.active')).toBeNull();
  });

  it('删除文件夹：确认文案包含目录名并调用 deleteEntry', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes']);
    await ctx.controller.openFolder('/docs');
    ctx.confirmAction.mockResolvedValueOnce(true);
    ctx.listFiles.mockResolvedValue([]);
    ctx.listDirs.mockResolvedValue([]);

    await runMenu(contextMenuAt(ctx, dirButton(ctx, '/docs/notes')), '删除文件夹');

    expect(ctx.confirmAction).toHaveBeenCalledWith(
      '确定删除文件夹「notes」及其中的所有内容吗？此操作不可恢复，并会清除其中文件在本机的历史版本和 AI 对话。',
      '删除',
      '删除',
    );
    expect(ctx.deleteEntry).toHaveBeenCalledWith('/docs', '/docs/notes');
  });

  it('删除文件夹后清理折叠状态中位于其下的路径', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/deep/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes', '/docs/notes/deep']);
    await ctx.controller.openFolder('/docs');
    // 先折叠 deep 再折叠 notes，两者都进入 collapsed
    dirButton(ctx, '/docs/notes/deep').click();
    dirButton(ctx, '/docs/notes').click();
    expect(dirButton(ctx, '/docs/notes').getAttribute('aria-expanded')).toBe('false');

    ctx.confirmAction.mockResolvedValueOnce(true);
    ctx.listFiles.mockResolvedValue([]);
    ctx.listDirs.mockResolvedValue([]);
    await runMenu(contextMenuAt(ctx, dirButton(ctx, '/docs/notes')), '删除文件夹');
    expect(ctx.deleteEntry).toHaveBeenCalledWith('/docs', '/docs/notes');

    // 同名目录再次出现时应默认展开，说明旧的折叠记录已被清理
    ctx.listFiles.mockResolvedValue(['/docs/notes/deep/a.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes', '/docs/notes/deep']);
    await expect(ctx.controller.refreshIfChanged()).resolves.toBe(true);
    expect(dirButton(ctx, '/docs/notes').getAttribute('aria-expanded')).toBe('true');
    expect(dirButton(ctx, '/docs/notes/deep').getAttribute('aria-expanded')).toBe('true');
  });

  it('操作失败时通知错误而不抛出', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    ctx.promptText.mockResolvedValue('b');
    ctx.createFile.mockRejectedValueOnce(new Error('boom'));
    await ctx.controller.openFolder('/docs');

    await runMenu(contextMenuAt(ctx, ctx.tree), '新建 Markdown 文件…');
    expect(ctx.notify).toHaveBeenCalledWith('操作失败：boom', 'error');
  });
});

describe('workspace 拖拽移动', () => {
  it('把文件拖到目录调用 renameEntry 并刷新', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md', '/docs/notes/b.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes', '/docs/empty']);
    await ctx.controller.openFolder('/docs');
    const source = fileButton(ctx, '/docs/a.md');
    const target = dirButton(ctx, '/docs/notes');
    expect(source.draggable).toBe(true);
    expect(target.draggable).toBe(true);

    const dataTransfer = fakeDataTransfer();
    source.dispatchEvent(dragEvent('dragstart', dataTransfer));
    expect(dataTransfer.getData('application/x-mdleaf-workspace-path')).toBe('/docs/a.md');
    expect(dataTransfer.getData('text/plain')).toBe('a.md');
    expect(dataTransfer.effectAllowed).toBe('move');
    expect(source.classList.contains('dragging')).toBe(true);

    const over = dragEvent('dragover', dataTransfer);
    target.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(dataTransfer.dropEffect).toBe('move');
    expect(target.classList.contains('workspace-drop-target')).toBe(true);

    ctx.listFiles.mockResolvedValue(['/docs/notes/a.md', '/docs/notes/b.md']);
    const drop = dragEvent('drop', dataTransfer);
    target.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      expect(ctx.renameEntry).toHaveBeenCalledWith('/docs', '/docs/a.md', '/docs/notes/a.md');
    });
    await vi.waitFor(() => {
      expect(ctx.listFiles.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    expect(ctx.tree.querySelector('.workspace-drop-target')).toBeNull();
  });

  it('拖到空白区域移动到 root', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/b.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes']);
    await ctx.controller.openFolder('/docs');
    const source = fileButton(ctx, '/docs/notes/b.md');
    const dataTransfer = fakeDataTransfer();
    source.dispatchEvent(dragEvent('dragstart', dataTransfer));

    const over = dragEvent('dragover', dataTransfer);
    ctx.tree.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(ctx.tree.classList.contains('workspace-drop-target')).toBe(true);

    ctx.tree.dispatchEvent(dragEvent('drop', dataTransfer));
    await vi.waitFor(() => {
      expect(ctx.renameEntry).toHaveBeenCalledWith('/docs', '/docs/notes/b.md', '/docs/b.md');
    });
  });

  it('拖到原目录或文件行不触发移动', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    await ctx.controller.openFolder('/docs');
    const source = fileButton(ctx, '/docs/a.md');
    const dataTransfer = fakeDataTransfer();
    source.dispatchEvent(dragEvent('dragstart', dataTransfer));

    const overRoot = dragEvent('dragover', dataTransfer);
    ctx.tree.dispatchEvent(overRoot);
    ctx.tree.dispatchEvent(dragEvent('drop', dataTransfer));
    await Promise.resolve();
    expect(ctx.renameEntry).not.toHaveBeenCalled();

    const overFile = dragEvent('dragover', dataTransfer);
    source.dispatchEvent(overFile);
    expect(overFile.defaultPrevented).toBe(false);
  });

  it('拖目录进自身或子孙目录被忽略', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/notes/b.md']);
    ctx.listDirs.mockResolvedValue(['/docs/notes', '/docs/notes/deep']);
    await ctx.controller.openFolder('/docs');
    const notes = dirButton(ctx, '/docs/notes');
    const deep = dirButton(ctx, '/docs/notes/deep');
    const dataTransfer = fakeDataTransfer();
    notes.dispatchEvent(dragEvent('dragstart', dataTransfer));

    notes.dispatchEvent(dragEvent('dragover', dataTransfer));
    notes.dispatchEvent(dragEvent('drop', dataTransfer));
    deep.dispatchEvent(dragEvent('dragover', dataTransfer));
    deep.dispatchEvent(dragEvent('drop', dataTransfer));
    await Promise.resolve();
    expect(ctx.renameEntry).not.toHaveBeenCalled();
  });
});

describe('workspace 外部刷新与目录列表', () => {
  it('loadFolder 与 refresh 共用 listDirs 并渲染空目录', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue([]);
    ctx.listDirs.mockResolvedValue(['/docs/empty']);
    await ctx.controller.openFolder('/docs');

    expect(ctx.listDirs).toHaveBeenCalledWith('/docs');
    const dir = dirButton(ctx, '/docs/empty');
    expect(dir.querySelector('.workspace-label')?.textContent).toBe('empty');
    expect(dir.title).toBe('empty');
    expect(ctx.tree.querySelector('.workspace-empty')).toBeNull();
    expect(ctx.status.hidden).toBe(true);

    await ctx.controller.refresh();
    expect(ctx.listDirs).toHaveBeenCalledTimes(2);
  });

  it('refreshIfChanged 在列表不变时返回 false 且不重绘，变化时更新树', async () => {
    const ctx = setup();
    ctx.listFiles.mockResolvedValue(['/docs/a.md']);
    ctx.listDirs.mockResolvedValue([]);
    await ctx.controller.openFolder('/docs');
    const firstButton = fileButton(ctx, '/docs/a.md');

    await expect(ctx.controller.refreshIfChanged()).resolves.toBe(false);
    expect(fileButton(ctx, '/docs/a.md')).toBe(firstButton);

    ctx.listFiles.mockResolvedValue(['/docs/a.md', '/docs/b.md']);
    await expect(ctx.controller.refreshIfChanged()).resolves.toBe(true);
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(2);
    expect(ctx.status.textContent).toBe('2 个文件');

    ctx.listDirs.mockResolvedValue(['/docs/empty']);
    await expect(ctx.controller.refreshIfChanged()).resolves.toBe(true);
    expect(dirButton(ctx, '/docs/empty')).not.toBeNull();

    ctx.listFiles.mockResolvedValue(['/docs/b.md']);
    ctx.listDirs.mockResolvedValue([]);
    await expect(ctx.controller.refreshIfChanged()).resolves.toBe(true);
    expect(ctx.tree.querySelectorAll('.workspace-file').length).toBe(1);
    expect(ctx.tree.querySelector('.workspace-dir')).toBeNull();
  });

  it('没有工作区时 refreshIfChanged 返回 false', async () => {
    const ctx = setup();
    await expect(ctx.controller.refreshIfChanged()).resolves.toBe(false);
    expect(ctx.listFiles).not.toHaveBeenCalled();
  });
});
