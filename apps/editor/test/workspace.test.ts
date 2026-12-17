// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSearchMatch } from '../src/bridge.js';
import { setUiLanguage } from '../src/i18n.js';
import {
  buildWorkspaceTree,
  createWorkspaceController,
  relativeToRoot,
  type WorkspaceNode,
} from '../src/workspace.js';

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

function setup(withOpenAtLine = true) {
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
        <label class="workspace-case-toggle">
          <input id="workspace-case-toggle" type="checkbox" />
          <span>区分大小写</span>
        </label>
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
  const searchStatus = document.getElementById('workspace-search-status')!;
  const searchResults = document.getElementById('workspace-search-results')!;
  const pickFolder = vi.fn(async (): Promise<string | null> => null);
  const listFiles = vi.fn(async (_root: string): Promise<string[]> => []);
  const openFile = vi.fn((_path: string): void => {});
  const searchWorkspace = vi.fn(
    async (
      _root: string,
      _query: string,
      _caseSensitive: boolean,
    ): Promise<WorkspaceSearchMatch[]> => [],
  );
  const openFileAtLine = vi.fn((_path: string, _line: number): void => {});
  const onFolderChange = vi.fn((_root: string | null): void => {});
  const notify = vi.fn((_message: string, _kind?: string): void => {});
  const controller = createWorkspaceController({
    panel,
    title,
    status,
    tree,
    refresh,
    close,
    searchInput,
    caseToggle,
    searchStatus,
    searchResults,
    pickFolder,
    listFiles,
    openFile,
    searchWorkspace,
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
    searchStatus,
    searchResults,
    pickFolder,
    listFiles,
    openFile,
    searchWorkspace,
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
    expect(ctx.searchWorkspace).toHaveBeenCalledWith('/docs', 'needle', false);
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
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', 'other', false);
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
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', 'Hello', false);

    ctx.caseToggle.checked = true;
    ctx.caseToggle.dispatchEvent(new Event('change'));
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(2);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', 'Hello', true);

    ctx.caseToggle.checked = false;
    ctx.caseToggle.dispatchEvent(new Event('change'));
    expect(ctx.searchWorkspace).toHaveBeenCalledTimes(3);
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', 'Hello', false);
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
    expect(ctx.searchWorkspace).toHaveBeenLastCalledWith('/docs', 'hit', false);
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
});
