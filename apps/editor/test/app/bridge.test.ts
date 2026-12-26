// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  desktopDiscardWorkspaceReplace,
  desktopDownloadUpdate,
  desktopFetch,
  desktopHideWindow,
  desktopInitialFile,
  desktopInstallUpdate,
  desktopListen,
  desktopListWorkspaceReplaceRecoveries,
  desktopOnFileDrop,
  desktopOpen,
  desktopPickFolder,
  desktopRead,
  desktopReadBinary,
  desktopRecoverWorkspaceReplace,
  desktopReplaceWorkspace,
  desktopSave,
  desktopScanWorkspaceFiles,
  desktopScanWorkspaceTree,
  desktopSearchWorkspace,
  desktopSetAlwaysOnTop,
  desktopSmokeFileOpened,
  desktopUpdateMode,
  desktopWriteBinary,
  directoryOf,
  HTML_FILTER,
  inDesktop,
  joinPath,
  openExternal,
  quitApp,
  WorkspaceReplaceCancelledError,
} from '../../src/app/bridge.js';

type Invoke = <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>;

interface DragDropPayload {
  type?: string;
  paths?: unknown;
}

type DragDropHandler = (event: { payload?: DragDropPayload }) => void;
type ListenHandler = (event: { payload: unknown }) => void;

interface TauriTestGlobal {
  core?: { invoke?: Invoke };
  event?: { listen?: (name: string, handler: ListenHandler) => Promise<unknown> };
  webview?: {
    getCurrentWebview?: () =>
      | { onDragDropEvent?: (handler: DragDropHandler) => Promise<unknown> }
      | null
      | undefined;
  };
  window?: {
    getCurrentWindow?: () =>
      | { setAlwaysOnTop?: (alwaysOnTop: boolean) => Promise<void> }
      | null
      | undefined;
  };
}

function setTauri(value: TauriTestGlobal | undefined): void {
  const target = window as unknown as { __TAURI__?: TauriTestGlobal };
  if (value === undefined) delete target.__TAURI__;
  else target.__TAURI__ = value;
}

function invokeOf(impl: (command: string, args?: Record<string, unknown>) => unknown): Invoke {
  return vi.fn(impl) as unknown as Invoke;
}

afterEach(() => {
  setTauri(undefined);
  vi.restoreAllMocks();
});

describe('bridge 路径工具', () => {
  it('处理 Windows 与 POSIX 路径', () => {
    expect(directoryOf('C:\\docs\\note.md')).toBe('C:\\docs');
    expect(directoryOf('/home/u/note.md')).toBe('/home/u');
    expect(directoryOf('note.md')).toBe('');

    expect(joinPath('C:\\docs', 'assets\\a.png')).toBe('C:\\docs\\assets\\a.png');
    expect(joinPath('/home/u/', 'assets/a.png')).toBe('/home/u/assets/a.png');
    expect(joinPath('', 'a.png')).toBe('a.png');
  });

  it('joinPath 剥掉 . 与 .. 段，拼不出文档目录之外的路径', () => {
    expect(joinPath('C:\\docs', '..\\secrets.md')).toBe('C:\\docs\\secrets.md');
    expect(joinPath('C:\\docs', '..\\..\\windows\\system32\\x.png')).toBe(
      'C:\\docs\\windows\\system32\\x.png',
    );
    expect(joinPath('/home/u/doc', './assets/./a.png')).toBe('/home/u/doc/assets/a.png');
    expect(joinPath('/home/u/doc', '../../etc/passwd')).toBe('/home/u/doc/etc/passwd');
  });
});

describe('bridge 桌面调用', () => {
  it('通过 __TAURI__ 判断是否运行在桌面壳里', () => {
    expect(inDesktop()).toBe(false);
    setTauri({ core: { invoke: invokeOf(async () => undefined) } });
    expect(inDesktop()).toBe(true);
  });

  it('打开文件时先弹对话框再读取内容', async () => {
    // 对话框改由 Rust 侧弹出（pick_open_path 内部会登记授权目录），
    // 断言的时序与内容不变：先拿到用户选中的路径，再调 read_text
    const invoke = invokeOf(async (command) =>
      command === 'pick_open_path' ? 'C:\\d\\a.md' : '# hi',
    );
    setTauri({ core: { invoke } });

    await expect(desktopOpen()).resolves.toEqual({
      path: 'C:\\d\\a.md',
      name: 'a.md',
      contents: '# hi',
    });
    expect(invoke).toHaveBeenNthCalledWith(1, 'pick_open_path');
    expect(invoke).toHaveBeenNthCalledWith(2, 'read_text', { path: 'C:\\d\\a.md' });
    // 关键：不再让页面自己调插件对话框拿路径，授权只能由 Rust 侧记录
    expect(invoke).not.toHaveBeenCalledWith('plugin:dialog|open', expect.anything());
  });

  it('取消打开对话框时返回 null', async () => {
    setTauri({ core: { invoke: invokeOf(async () => '') } });
    await expect(desktopOpen()).resolves.toBeNull();
  });

  it('非桌面环境读取文件会报错', async () => {
    await expect(desktopRead('/a.md')).rejects.toThrow('当前不是桌面环境');
  });

  it('另存为时对话框返回路径后写入文件', async () => {
    const invoke = invokeOf(async (command) =>
      command === 'pick_save_path' ? 'C:\\d\\out.md' : undefined,
    );
    setTauri({ core: { invoke } });

    await expect(desktopSave(null, '# x')).resolves.toBe('C:\\d\\out.md');
    expect(invoke).toHaveBeenNthCalledWith(1, 'pick_save_path', {
      kind: 'markdown',
      defaultName: '未命名.md',
    });
    expect(invoke).toHaveBeenNthCalledWith(2, 'write_text', {
      path: 'C:\\d\\out.md',
      contents: '# x',
    });
    expect(invoke).not.toHaveBeenCalledWith('plugin:dialog|save', expect.anything());
  });

  it('导出 HTML 时按 html 类型请求保存路径', async () => {
    const invoke = invokeOf(async (command) =>
      command === 'pick_save_path' ? 'C:\\d\\page.html' : undefined,
    );
    setTauri({ core: { invoke } });

    await expect(desktopSave(null, '<html></html>', 'page.html', HTML_FILTER)).resolves.toBe(
      'C:\\d\\page.html',
    );
    expect(invoke).toHaveBeenNthCalledWith(1, 'pick_save_path', {
      kind: 'html',
      defaultName: 'page.html',
    });
  });

  it('已有路径时直接写入，不再弹对话框', async () => {
    const invoke = invokeOf(async () => undefined);
    setTauri({ core: { invoke } });

    await expect(desktopSave('/a.md', 'x')).resolves.toBe('/a.md');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('write_text', { path: '/a.md', contents: 'x' });
  });

  it('二进制读写转换字节数组', async () => {
    const invoke = invokeOf(async () => [1, 2, 255]);
    setTauri({ core: { invoke } });

    const bytes = await desktopReadBinary('/a.bin');
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes)).toEqual([1, 2, 255]);

    await desktopWriteBinary('/a.bin', new Uint8Array([9, 8]));
    expect(invoke).toHaveBeenCalledWith('write_binary', { path: '/a.bin', bytes: [9, 8] });
  });

  it('选择文件夹走 pick_folder_path，取消返回 null', async () => {
    const invoke = invokeOf(async (command) =>
      command === 'pick_folder_path' ? 'C:\\docs' : undefined,
    );
    setTauri({ core: { invoke } });
    await expect(desktopPickFolder()).resolves.toBe('C:\\docs');
    expect(invoke).toHaveBeenCalledWith('pick_folder_path');

    setTauri({ core: { invoke: invokeOf(async () => '') } });
    await expect(desktopPickFolder()).resolves.toBeNull();
    setTauri({ core: { invoke: invokeOf(async () => null) } });
    await expect(desktopPickFolder()).resolves.toBeNull();
    setTauri(undefined);
    await expect(desktopPickFolder()).resolves.toBeNull();
  });

  it('扫描工作区走带状态的树与完整文件命令', async () => {
    const invoke = invokeOf(async (command) => ({
      files: ['/docs/a.md', 1, '/docs/b.md'],
      dirs: ['/docs/sub', null],
      scan: {
        included_files: 2,
        included_dirs: 1,
        truncated: command === 'scan_workspace_tree',
        file_limit_reached: true,
        skipped_hidden: 3,
      },
    }));
    setTauri({ core: { invoke } });
    await expect(desktopScanWorkspaceTree('/docs')).resolves.toMatchObject({
      files: ['/docs/a.md', '/docs/b.md'],
      dirs: ['/docs/sub'],
      scan: {
        includedFiles: 2,
        includedDirs: 1,
        truncated: true,
        fileLimitReached: true,
        skippedHidden: 3,
      },
    });
    await expect(desktopScanWorkspaceFiles('/docs')).resolves.toMatchObject({
      files: ['/docs/a.md', '/docs/b.md'],
      scan: { truncated: false, fileLimitReached: true },
    });
    expect(invoke).toHaveBeenCalledWith('scan_workspace_tree', { root: '/docs' });
    expect(invoke).toHaveBeenCalledWith('scan_workspace_files', { root: '/docs' });

    setTauri(undefined);
    await expect(desktopScanWorkspaceTree('/docs')).rejects.toThrow('当前不是桌面环境');
  });

  it('搜索工作区走 search_workspace 并过滤非法条目', async () => {
    const invoke = invokeOf(async () => ({
      matches: [
        { path: '/docs/a.md', line: 2, preview: 'hello' },
        { path: '/docs/b.md', line: 0, preview: 'bad line' },
        { path: '/docs/c.md', line: -1, preview: 'bad line' },
        { path: '/docs/d.md', line: '2', preview: 'bad line' },
        { path: 42, line: 1, preview: 'bad path' },
        { path: '/docs/e.md', line: 1, preview: null },
        { path: '/docs/f.md', line: 3, preview: 'world' },
        null,
        'not an object',
      ],
      files_scanned: 7,
      skipped_large_files: 1,
      skipped_unreadable_files: 2,
      match_limit_reached: true,
    }));
    setTauri({ core: { invoke } });
    const options = {
      query: 'hello',
      caseSensitive: true,
      regex: false,
      wholeWord: true,
      fileFilter: '*.md',
    };
    await expect(desktopSearchWorkspace('/docs', options)).resolves.toMatchObject({
      matches: [
        { path: '/docs/a.md', line: 2, preview: 'hello' },
        { path: '/docs/f.md', line: 3, preview: 'world' },
      ],
      filesScanned: 7,
      skippedLargeFiles: 1,
      skippedUnreadableFiles: 2,
      matchLimitReached: true,
    });
    expect(invoke).toHaveBeenCalledWith('search_workspace', {
      root: '/docs',
      query: 'hello',
      caseSensitive: true,
      regex: false,
      wholeWord: true,
      fileFilter: '*.md',
    });

    const fallback = {
      query: 'x',
      caseSensitive: false,
      regex: true,
      wholeWord: false,
      fileFilter: '',
    };
    setTauri({ core: { invoke: invokeOf(async () => 'not an array') } });
    await expect(desktopSearchWorkspace('/docs', fallback)).resolves.toMatchObject({
      matches: [],
      filesScanned: 0,
    });

    setTauri(undefined);
    await expect(desktopSearchWorkspace('/docs', fallback)).rejects.toThrow('当前不是桌面环境');
  });

  it('批量替换启动任务并轮询完成结果', async () => {
    const invoke = invokeOf(async (command) => {
      if (command === 'start_workspace_replace') return 'job-1';
      if (command === 'workspace_replace_status') {
        return {
          job_id: 'job-1',
          state: 'completed',
          progress: {
            phase: 'completed',
            processed: 2,
            total: 2,
            files_changed: 2,
            replacements: 3,
          },
          result: {
            filesChanged: 2,
            replacements: 3,
            files: ['/docs/a.md', 42, '/docs/b.md', null],
            failed_files: ['/docs/c.md', 42],
            scanned_files: 8,
            skipped_large_files: 1,
            skipped_unreadable_files: 2,
          },
          error: null,
          rollback_failures: [],
        };
      }
      return null;
    });
    setTauri({ core: { invoke } });
    const options = {
      query: 'hello',
      caseSensitive: true,
      regex: false,
      wholeWord: false,
      fileFilter: 'notes/*.md',
    };
    const progress = vi.fn();
    await expect(
      desktopReplaceWorkspace('/docs', options, 'world', { onProgress: progress }),
    ).resolves.toMatchObject({
      filesChanged: 2,
      replacements: 3,
      files: ['/docs/a.md', '/docs/b.md'],
      failedFiles: ['/docs/c.md'],
      scannedFiles: 8,
      skippedLargeFiles: 1,
      skippedUnreadableFiles: 2,
    });
    expect(invoke).toHaveBeenCalledWith('start_workspace_replace', {
      root: '/docs',
      query: 'hello',
      replacement: 'world',
      caseSensitive: true,
      regex: false,
      wholeWord: false,
      fileFilter: 'notes/*.md',
    });
    expect(invoke).toHaveBeenCalledWith('workspace_replace_status', { jobId: 'job-1' });
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'completed', processed: 2, total: 2 }),
    );

    setTauri({ core: { invoke: invokeOf(async () => null) } });
    await expect(desktopReplaceWorkspace('/docs', options, 'world')).rejects.toThrow(
      '无法启动批量替换任务',
    );

    setTauri(undefined);
    await expect(desktopReplaceWorkspace('/docs', options, 'world')).rejects.toThrow(
      '当前不是桌面环境',
    );
  });

  it('取消信号会调用原生取消命令并等待回滚完成', async () => {
    const invoke = invokeOf(async (command) => {
      if (command === 'start_workspace_replace') return 'job-cancel';
      if (command === 'cancel_workspace_replace') return true;
      if (command === 'workspace_replace_status') {
        return {
          job_id: 'job-cancel',
          state: 'cancelled',
          progress: { phase: 'rolling-back', processed: 1, total: 1 },
          result: null,
          error: null,
          rollback_failures: [],
        };
      }
      return null;
    });
    setTauri({ core: { invoke } });
    const controller = new AbortController();
    controller.abort();
    const options = {
      query: 'x',
      caseSensitive: false,
      regex: false,
      wholeWord: false,
      fileFilter: '',
    };
    await expect(
      desktopReplaceWorkspace('/docs', options, 'y', { signal: controller.signal }),
    ).rejects.toBeInstanceOf(WorkspaceReplaceCancelledError);
    expect(invoke).toHaveBeenCalledWith('cancel_workspace_replace', { jobId: 'job-cancel' });
  });

  it('读取、恢复并放弃未完成的批量替换任务', async () => {
    const invoke = invokeOf(async (command) => {
      if (command === 'list_workspace_replace_recoveries') {
        return [
          { task_id: 'task-1', created_at: 10, files: 2, problem: null },
          { taskId: 'task-2', createdAt: 20, files: 0, problem: 'journal damaged' },
          { task_id: '', files: 1 },
        ];
      }
      if (command === 'recover_workspace_replace') return { restored_files: 2 };
      if (command === 'discard_workspace_replace') return true;
      return null;
    });
    setTauri({ core: { invoke } });

    await expect(desktopListWorkspaceReplaceRecoveries()).resolves.toEqual([
      { taskId: 'task-1', createdAt: 10, files: 2, problem: null },
      { taskId: 'task-2', createdAt: 20, files: 0, problem: 'journal damaged' },
    ]);
    await expect(desktopRecoverWorkspaceReplace('task-1')).resolves.toBe(2);
    await expect(desktopDiscardWorkspaceReplace('task-2')).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith('recover_workspace_replace', { taskId: 'task-1' });
    expect(invoke).toHaveBeenCalledWith('discard_workspace_replace', { taskId: 'task-2' });

    setTauri(undefined);
    await expect(desktopListWorkspaceReplaceRecoveries()).resolves.toEqual([]);
    await expect(desktopRecoverWorkspaceReplace('task-1')).rejects.toThrow('当前不是桌面环境');
    await expect(desktopDiscardWorkspaceReplace('task-1')).resolves.toBe(false);
  });

  it('桌面网络代理以流式 Response 暴露原生任务结果', async () => {
    let polls = 0;
    const invoke = invokeOf(async (command) => {
      if (command === 'start_native_http') return 'http-job';
      if (command === 'poll_native_http') {
        polls += 1;
        if (polls === 1) {
          return {
            state: 'streaming',
            status: 200,
            content_type: 'text/event-stream',
            chunk: 'hel',
          };
        }
        if (polls === 2) {
          return { state: 'streaming', status: 200, chunk: 'lo' };
        }
        return { state: 'completed', status: 200, chunk: '' };
      }
      if (command === 'release_native_http') return true;
      return null;
    });
    setTauri({ core: { invoke } });
    const response = await desktopFetch('https://api.example.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
      body: '{"stream":true}',
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    await expect(response.text()).resolves.toBe('hello');
    expect(invoke).toHaveBeenCalledWith('start_native_http', {
      method: 'POST',
      url: 'https://api.example.com/v1/chat/completions',
      headers: [
        { name: 'Authorization', value: ['Bearer', 'test'].join(' ') },
        { name: 'Content-Type', value: 'application/json' },
      ],
      body: '{"stream":true}',
      useStoredKey: false,
    });
    expect(invoke).toHaveBeenCalledWith('release_native_http', { jobId: 'http-job' });

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      desktopFetch('https://api.example.com/v1/models', { signal: aborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('渲染进程只发送已保存密钥引用，不把标记头泄漏给原生请求', async () => {
    let startArgs: Record<string, unknown> | undefined;
    let polls = 0;
    const invoke = invokeOf(async (command, args) => {
      if (command === 'start_native_http') {
        startArgs = args;
        return 'stored-key-job';
      }
      if (command === 'poll_native_http') {
        polls += 1;
        return polls === 1
          ? { state: 'streaming', status: 200, chunk: '{}' }
          : { state: 'completed', status: 200, chunk: '' };
      }
      if (command === 'release_native_http') return true;
      return null;
    });
    setTauri({ core: { invoke } });
    const response = await desktopFetch('https://api.example.com/v1/models', {
      headers: { 'X-Mdleaf-Stored-Key': '1' },
    });
    await response.text();
    expect(startArgs).toMatchObject({
      headers: [],
      useStoredKey: true,
    });
  });

  it('首次启动读取命令行里的文件路径', async () => {
    setTauri({ core: { invoke: invokeOf(async () => 'C:\\a.md') } });
    await expect(desktopInitialFile()).resolves.toBe('C:\\a.md');

    setTauri({ core: { invoke: invokeOf(async () => '') } });
    await expect(desktopInitialFile()).resolves.toBeNull();
  });

  it('桌面端切换窗口置顶，非桌面环境直接忽略', async () => {
    const setAlwaysOnTop = vi.fn(async (_alwaysOnTop: boolean) => undefined);
    setTauri({
      core: { invoke: invokeOf(async () => undefined) },
      window: { getCurrentWindow: () => ({ setAlwaysOnTop }) },
    });

    await desktopSetAlwaysOnTop(true);
    expect(setAlwaysOnTop).toHaveBeenCalledWith(true);
    await desktopSetAlwaysOnTop(false);
    expect(setAlwaysOnTop).toHaveBeenLastCalledWith(false);

    setTauri(undefined);
    await expect(desktopSetAlwaysOnTop(true)).resolves.toBeUndefined();
    expect(setAlwaysOnTop).toHaveBeenCalledTimes(2);
  });

  it('退出应用调用 quit_app', async () => {
    const invoke = invokeOf(async () => undefined);
    setTauri({ core: { invoke } });
    await quitApp();
    expect(invoke).toHaveBeenCalledWith('quit_app');
  });

  it('应用内更新桥接检测模式、下载并安装', async () => {
    const invoke = invokeOf(async (command) =>
      command === 'update_target_mode' ? 'installed' : null,
    );
    setTauri({ core: { invoke } });
    await expect(desktopUpdateMode()).resolves.toBe('installed');
    await desktopDownloadUpdate(
      'https://updates.example.com/updates/files/a.exe',
      10,
      'a'.repeat(64),
    );
    await desktopInstallUpdate('installer');
    expect(invoke).toHaveBeenCalledWith('update_target_mode');
    expect(invoke).toHaveBeenCalledWith('download_update', {
      url: 'https://updates.example.com/updates/files/a.exe',
      size: 10,
      sha256: 'a'.repeat(64),
    });
    expect(invoke).toHaveBeenCalledWith('install_update', { kind: 'installer' });

    setTauri(undefined);
    await expect(desktopUpdateMode()).rejects.toThrow('当前不是桌面环境');
    await expect(
      desktopDownloadUpdate('https://example.com/a.exe', 1, 'a'.repeat(64)),
    ).rejects.toThrow('当前不是桌面环境');
    await expect(desktopInstallUpdate('portable')).rejects.toThrow('当前不是桌面环境');
  });

  it('隐藏窗口到托盘调用 hide_main_window，非桌面环境直接忽略', async () => {
    const invoke = invokeOf(async () => undefined);
    setTauri({ core: { invoke } });
    await desktopHideWindow();
    expect(invoke).toHaveBeenCalledWith('hide_main_window');

    setTauri(undefined);
    await expect(desktopHideWindow()).resolves.toBeUndefined();
  });

  it('单实例验收仅在桌面端通知已打开路径', () => {
    const invoke = invokeOf(async () => undefined);
    setTauri({ core: { invoke } });
    desktopSmokeFileOpened('/docs/a.md');
    expect(invoke).toHaveBeenCalledWith('smoke_file_opened', { path: '/docs/a.md' });

    setTauri(undefined);
    expect(() => desktopSmokeFileOpened('/docs/a.md')).not.toThrow();
  });
});

describe('bridge 外部链接', () => {
  it('浏览器里用 window.open 打开白名单链接', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await openExternal('  https://example.com  ');
    expect(open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
  });

  it('拒绝非 http(s) / mailto 协议', async () => {
    await expect(openExternal('javascript:alert(1)')).rejects.toThrow('只允许打开');
    await expect(openExternal('ftp://example.com')).rejects.toThrow('只允许打开');
  });

  it('桌面端交给 Rust 侧打开，协议大小写不敏感', async () => {
    const invoke = invokeOf(async () => undefined);
    setTauri({ core: { invoke } });
    await openExternal('HTTPS://Example.com');
    expect(invoke).toHaveBeenCalledWith('open_external', { url: 'HTTPS://Example.com' });
  });
});

describe('bridge 事件订阅', () => {
  it('原生拖放只转发合法的字符串路径', () => {
    let drop: DragDropHandler | undefined;
    const onDragDropEvent = vi.fn(async (handler: DragDropHandler) => {
      drop = handler;
    });
    setTauri({ webview: { getCurrentWebview: () => ({ onDragDropEvent }) } });

    const received: string[][] = [];
    desktopOnFileDrop((paths) => received.push(paths));
    expect(onDragDropEvent).toHaveBeenCalledTimes(1);

    drop?.({ payload: { type: 'drop', paths: ['a.md', 1, 'b.md'] } });
    expect(received).toEqual([['a.md', 'b.md']]);

    drop?.({ payload: { type: 'over', paths: ['c.md'] } });
    expect(received).toHaveLength(1);
  });

  it('Rust 事件只转发 payload', () => {
    let listener: ListenHandler | undefined;
    const listen = vi.fn(async (_name: string, handler: ListenHandler) => {
      listener = handler;
    });
    setTauri({ event: { listen } });

    const payloads: unknown[] = [];
    desktopListen('menu', (payload) => payloads.push(payload));
    expect(listen).toHaveBeenCalledWith('menu', expect.any(Function));

    listener?.({ payload: 'open' });
    expect(payloads).toEqual(['open']);
  });
});
