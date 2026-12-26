import type {
  WorkspaceReplacePreview,
  WorkspaceReplaceResult,
  WorkspaceScanInfo,
  WorkspaceSearchOptions,
  WorkspaceSearchResult,
  WorkspaceTreeScan,
} from '../app/bridge.js';
import {
  joinPath,
  WorkspaceReplaceCancelledError,
  type WorkspaceReplaceProgress,
  type WorkspaceReplaceRunOptions,
  type WorkspaceSearchMatch,
} from '../app/bridge.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { baseName, normalizeFsPath, sameFsPath } from '../shared/paths.js';
import type { ContextMenuEntry } from '../ui/context-menu.js';

export interface WorkspaceNode {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  children?: WorkspaceNode[];
}

type WorkspaceNotifyKind = 'info' | 'success' | 'warning' | 'error';

const DRAG_MIME = 'application/x-mdleaf-workspace-path';

function emptyScanInfo(): WorkspaceScanInfo {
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

interface WorkspaceElements {
  panel: HTMLElement;
  title: HTMLElement;
  status: HTMLElement;
  tree: HTMLElement;
  refresh: HTMLButtonElement;
  close: HTMLButtonElement;
  searchInput: HTMLInputElement;
  caseToggle: HTMLInputElement;
  fileFilterInput: HTMLInputElement;
  regexToggle: HTMLInputElement;
  wholeWordToggle: HTMLInputElement;
  replaceBar: HTMLElement;
  replaceInput: HTMLInputElement;
  replaceAllButton: HTMLButtonElement;
  searchStatus: HTMLElement;
  searchResults: HTMLElement;
}

export interface WorkspacePromptOptions {
  title: string;
  label: string;
  initial: string;
  confirmLabel: string;
  /** 提交时的名称校验；返回错误文案时保持对话框打开并显示该错误。 */
  validate?: (value: string) => string | null;
}

export interface WorkspaceControllerOptions extends WorkspaceElements {
  pickFolder: () => Promise<string | null>;
  scanWorkspace?: (root: string) => Promise<WorkspaceTreeScan>;
  listFiles?: (root: string) => Promise<string[]>;
  listDirs?: (root: string) => Promise<string[]>;
  createFile?: (root: string, path: string) => Promise<void>;
  createDir?: (root: string, path: string) => Promise<void>;
  renameEntry?: (root: string, from: string, to: string) => Promise<void>;
  deleteEntry?: (root: string, path: string) => Promise<void>;
  promptText?: (options: WorkspacePromptOptions) => Promise<string | null>;
  confirmAction?: (message: string, okText?: string, title?: string) => Promise<boolean>;
  openMenu?: (x: number, y: number, entries: readonly ContextMenuEntry[]) => void;
  openFile: (path: string) => Promise<void> | void;
  searchWorkspace?: (
    root: string,
    options: WorkspaceSearchOptions,
  ) => Promise<WorkspaceSearchResult | readonly WorkspaceSearchMatch[]>;
  previewWorkspaceReplace?: (
    root: string,
    options: WorkspaceSearchOptions,
    replacement: string,
  ) => Promise<WorkspaceReplacePreview>;
  replaceWorkspace?: (
    root: string,
    options: WorkspaceSearchOptions,
    replacement: string,
    run?: WorkspaceReplaceRunOptions,
  ) => Promise<WorkspaceReplaceResult>;
  openFileAtLine?: (path: string, line: number) => Promise<void> | void;
  onFolderChange?: (root: string | null) => void;
  onChanged?: (root: string | null) => void;
  notify?: (message: string, kind?: WorkspaceNotifyKind) => void;
}

export interface WorkspaceController {
  openPicker(): Promise<boolean>;
  openFolder(root: string): Promise<boolean>;
  refresh(): Promise<void>;
  refreshIfChanged(): Promise<boolean>;
  close(): void;
  setActiveFile(path: string | null): void;
  root(): string | null;
  tree(): readonly WorkspaceNode[];
}

function normalizePath(path: string): string {
  const normalized = normalizeFsPath(path);
  return normalized === '' ? '/' : normalized;
}

function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/u.test(path) || path.startsWith('\\\\') || path.startsWith('//');
}

/** 返回文件相对 root 的 `/` 分隔路径；不在 root 内、等于 root 或含 `..` 时返回 null。 */
export function relativeToRoot(root: string, path: string): string | null {
  if (root.trim() === '' || path.trim() === '') return null;
  const windows = isWindowsPath(root) || isWindowsPath(path);
  const rootNormalized = normalizePath(root);
  const pathNormalized = normalizePath(path);
  const rootKey = windows ? rootNormalized.toLowerCase() : rootNormalized;
  const pathKey = windows ? pathNormalized.toLowerCase() : pathNormalized;
  const rawPrefix = rootNormalized.endsWith('/') ? rootNormalized : `${rootNormalized}/`;
  const prefixKey = windows ? rawPrefix.toLowerCase() : rawPrefix;
  if (pathKey === rootKey || !pathKey.startsWith(prefixKey)) return null;
  const relative = pathNormalized.slice(rawPrefix.length);
  if (relative === '') return null;
  const segments = relative.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return null;
  }
  return segments.join('/');
}

/** 返回 child 相对 parent 的 `/` 分隔路径；不在 parent 内返回 null，等于 parent 时返回空串。 */
function relativeUnder(parent: string, child: string): string | null {
  if (parent.trim() === '' || child.trim() === '') return null;
  const windows = isWindowsPath(parent) || isWindowsPath(child);
  const parentNormalized = normalizePath(parent);
  const childNormalized = normalizePath(child);
  const parentKey = windows ? parentNormalized.toLowerCase() : parentNormalized;
  const childKey = windows ? childNormalized.toLowerCase() : childNormalized;
  if (childKey === parentKey) return '';
  const prefix = parentNormalized.endsWith('/') ? parentNormalized : `${parentNormalized}/`;
  const prefixKey = windows ? prefix.toLowerCase() : prefix;
  if (!childKey.startsWith(prefixKey)) return null;
  return childNormalized.slice(prefix.length);
}

function replacePathPrefix(path: string, from: string, to: string): string | null {
  const remainder = relativeUnder(from, path);
  if (remainder === null) return null;
  if (remainder === '') return to;
  return joinPath(to, remainder);
}

function joinUnderRoot(root: string, segments: readonly string[]): string {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const trimmed = root.replace(/[\\/]+$/u, '');
  if (trimmed === '') return `${separator}${segments.join(separator)}`;
  return [trimmed, ...segments].join(separator);
}

/** 去掉路径最后一段；根目录等无父级的情况返回空串 / 原样。 */
export function parentOfPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '');
  if (trimmed === '') return '';
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (index < 0) return '';
  if (index === 0) return trimmed.slice(0, 1);
  if (index === 2 && /^[A-Za-z]:[\\/]/u.test(trimmed)) return trimmed.slice(0, 3);
  return trimmed.slice(0, index);
}

function extensionOfName(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot);
}

const WINDOWS_RESERVED_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/u;

/** Windows 保留设备名（大小写不敏感；`con.md` 这类带扩展名的基名同样拒绝）。 */
function isWindowsReservedName(name: string): boolean {
  const base = name.split('.')[0]?.trimEnd() ?? '';
  return WINDOWS_RESERVED_NAME.test(base.toUpperCase());
}

type WorkspaceEntryNameIssue = 'empty' | 'invalid-characters' | 'reserved' | 'extension';

type WorkspaceEntryNameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly issue: WorkspaceEntryNameIssue };

/**
 * 校验并规范化工作区条目名称，返回规范化结果或具体失败原因（供对话框内联提示使用）：
 * - 空名、`.` / `..`、路径分隔符、控制字符与 Windows 非法字符均拒绝；
 * - 去掉末尾的点与空格（仅由这些组成视为无效）；
 * - 拒绝 Windows 保留设备名（含以 `.` 分隔的基名，如 `con.md`）；
 * - 文件无扩展名时补 fallbackExtension（默认 `.md`），扩展名须在白名单内；
 * - 文件夹不强制扩展名。
 */
function checkWorkspaceEntryName(
  input: string,
  kind: 'file' | 'dir',
  fallbackExtension = '.md',
): WorkspaceEntryNameCheck {
  let name = input.trim().replace(/[. ]+$/u, '');
  if (name === '' || name === '.' || name === '..') return { ok: false, issue: 'empty' };
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 控制字符本来就要拒绝
  if (/[\\/:*?"<>|\u0000-\u001f\u007f]/u.test(name)) {
    return { ok: false, issue: 'invalid-characters' };
  }
  if (isWindowsReservedName(name)) return { ok: false, issue: 'reserved' };
  if (kind === 'dir') return { ok: true, name };

  const lastDot = name.lastIndexOf('.');
  const hasExtension = lastDot > 0 && lastDot < name.length - 1;
  let extension: string;
  if (!hasExtension) {
    const rawFallback = fallbackExtension.trim();
    const fallback =
      rawFallback === '' ? '.md' : rawFallback.startsWith('.') ? rawFallback : `.${rawFallback}`;
    name = `${name}${fallback}`;
    extension = fallback.slice(1);
  } else {
    extension = name.slice(lastDot + 1);
  }
  const lower = extension.toLowerCase();
  if (lower !== 'md' && lower !== 'markdown' && lower !== 'mdx' && lower !== 'txt') {
    return { ok: false, issue: 'extension' };
  }
  return { ok: true, name };
}

export function validateWorkspaceEntryName(
  input: string,
  kind: 'file' | 'dir',
  fallbackExtension = '.md',
): string | null {
  const result = checkWorkspaceEntryName(input, kind, fallbackExtension);
  return result.ok ? result.name : null;
}

/** 把名称校验失败原因翻成给用户看的具体错误文案；合法名称返回 null。 */
function workspaceEntryNameError(
  input: string,
  kind: 'file' | 'dir',
  fallbackExtension = '.md',
): string | null {
  const result = checkWorkspaceEntryName(input, kind, fallbackExtension);
  if (result.ok) return null;
  switch (result.issue) {
    case 'empty':
      return t('名称不能为空或仅由点组成');
    case 'invalid-characters':
      return t('名称不能包含路径分隔符或以下字符：\\ / : * ? " < > |');
    case 'reserved':
      return t('名称使用了系统保留名称，请更换');
    case 'extension':
      return t('文件名无效：请使用 .md / .markdown / .mdx / .txt 结尾');
  }
}

function sortNodes(nodes: WorkspaceNode[]): void {
  nodes.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'dir' ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
  for (const node of nodes) {
    if (node.children !== undefined) sortNodes(node.children);
  }
}

interface DirNode extends WorkspaceNode {
  kind: 'dir';
  children: WorkspaceNode[];
}

/**
 * 把工作区文件列表整理成按目录嵌套的树。
 * 只接受位于 root 内的文件与目录；中间目录自动补全；空目录由 dirs 显式补充；
 * 同层目录在前、文件在后，按名称排序。
 */
export function buildWorkspaceTree(
  root: string,
  files: readonly string[],
  dirs: readonly string[] = [],
): WorkspaceNode[] {
  const rootChildren: WorkspaceNode[] = [];
  const dirNodes = new Map<string, DirNode>();
  const seenFiles = new Set<string>();

  const ensureDirs = (segments: readonly string[]): WorkspaceNode[] => {
    let children = rootChildren;
    let key = '';
    for (const segment of segments) {
      key = key === '' ? segment : `${key}/${segment}`;
      let node = dirNodes.get(key);
      if (node === undefined) {
        node = {
          name: segment,
          path: joinUnderRoot(root, key.split('/')),
          kind: 'dir',
          children: [],
        };
        dirNodes.set(key, node);
        children.push(node);
      }
      children = node.children;
    }
    return children;
  };

  for (const dir of dirs) {
    const relative = relativeToRoot(root, dir);
    if (relative === null) continue;
    const segments = relative.split('/');
    if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) continue;
    ensureDirs(segments);
  }

  for (const file of files) {
    const relative = relativeToRoot(root, file);
    if (relative === null) continue;
    if (seenFiles.has(file)) continue;
    const segments = relative.split('/');
    const name = segments.pop();
    if (name === undefined || name === '') continue;
    seenFiles.add(file);
    const children = ensureDirs(segments);
    children.push({ name, path: file, kind: 'file' });
  }

  sortNodes(rootChildren);
  return rootChildren;
}

function folderTitle(root: string): string {
  const trimmed = root.replace(/[\\/]+$/u, '');
  return trimmed === '' ? root : baseName(trimmed);
}

function countFiles(nodes: readonly WorkspaceNode[]): number {
  let count = 0;
  for (const node of nodes) {
    if (node.kind === 'file') count += 1;
    else if (node.children !== undefined) count += countFiles(node.children);
  }
  return count;
}

function samePath(left: string, right: string): boolean {
  if (isWindowsPath(left) || isWindowsPath(right)) return sameFsPath(left, right);
  return normalizePath(left) === normalizePath(right);
}

function findAncestors(
  nodes: readonly WorkspaceNode[],
  target: string,
  trail: readonly string[],
): string[] | null {
  for (const node of nodes) {
    if (node.kind === 'file') {
      if (samePath(node.path, target)) return [...trail];
    } else if (node.children !== undefined) {
      const found = findAncestors(node.children, target, [...trail, node.path]);
      if (found !== null) return found;
    }
  }
  return null;
}

function findNodeKind(nodes: readonly WorkspaceNode[], target: string): 'dir' | 'file' | null {
  for (const node of nodes) {
    if (samePath(node.path, target)) return node.kind;
    if (node.children !== undefined) {
      const found = findNodeKind(node.children, target);
      if (found !== null) return found;
    }
  }
  return null;
}

function collectTreePaths(nodes: readonly WorkspaceNode[]): string[] {
  const paths: string[] = [];
  const walk = (items: readonly WorkspaceNode[]): void => {
    for (const node of items) {
      paths.push(node.path);
      if (node.children !== undefined) walk(node.children);
    }
  };
  walk(nodes);
  return paths.sort();
}

function sameTreePaths(left: readonly WorkspaceNode[], right: readonly WorkspaceNode[]): boolean {
  const a = collectTreePaths(left);
  const b = collectTreePaths(right);
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

/** 侧栏工作区面板的渲染与交互；所有路径只通过 textContent 写入 DOM。 */
export function createWorkspaceController(
  options: WorkspaceControllerOptions,
): WorkspaceController {
  const {
    panel,
    title,
    status,
    tree,
    refresh: refreshButton,
    close: closeButton,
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
  } = options;
  const SEARCH_DEBOUNCE_MS = 250;

  let rootPath: string | null = null;
  let nodes: WorkspaceNode[] = [];
  let activeFile: string | null = null;
  let fileCount = 0;
  let scanInfo: WorkspaceScanInfo | null = null;
  let loadToken = 0;
  let searchToken = 0;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let replaceRunning = false;
  let replaceAbort: AbortController | null = null;
  const collapsed = new Set<string>();

  searchInput.value = '';
  fileFilterInput.value = '';
  replaceInput.value = '';
  replaceBar.hidden = true;
  searchResults.replaceChildren();
  searchResults.hidden = true;
  tree.hidden = false;
  searchStatus.hidden = true;
  searchStatus.textContent = '';

  function currentSearchOptions(): WorkspaceSearchOptions {
    return {
      query: searchInput.value.trim(),
      caseSensitive: caseToggle.checked,
      regex: regexToggle.checked,
      wholeWord: wholeWordToggle.checked,
      fileFilter: fileFilterInput.value.trim(),
    };
  }

  function setStatus(message: string, tone: 'info' | 'warning' | 'error' = 'info'): void {
    status.textContent = message;
    status.hidden = message === '';
    if (tone === 'info') delete status.dataset.tone;
    else status.dataset.tone = tone;
  }

  function setSearchStatus(message: string, tone: 'info' | 'warning' | 'error' = 'info'): void {
    searchStatus.textContent = message;
    searchStatus.hidden = message === '';
    if (tone === 'info') delete searchStatus.dataset.tone;
    else searchStatus.dataset.tone = tone;
  }

  function notifyFailure(error: unknown): void {
    options.notify?.(t('操作失败：{error}', { error: errorMessage(error) }), 'error');
  }

  function searchViewShown(): boolean {
    return !searchResults.hidden;
  }

  function clearSearch(clearInput: boolean): void {
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    searchToken += 1;
    if (clearInput) searchInput.value = '';
    searchResults.replaceChildren();
    searchResults.hidden = true;
    replaceBar.hidden = true;
    tree.hidden = false;
    setSearchStatus('');
    if (rootPath !== null) render();
  }

  function renderSearchResults(root: string, result: WorkspaceSearchResult): void {
    const matches = result.matches;
    searchResults.replaceChildren();
    if (matches.length === 0) {
      const notes: string[] = [];
      if (result.skippedLargeFiles > 0) {
        notes.push(t('跳过 {count} 个大文件', { count: String(result.skippedLargeFiles) }));
      }
      if (result.skippedUnreadableFiles > 0) {
        notes.push(
          t('跳过 {count} 个无法读取的文件', {
            count: String(result.skippedUnreadableFiles),
          }),
        );
      }
      setSearchStatus(
        notes.length === 0 ? t('未找到匹配') : `${t('未找到匹配')}；${notes.join('；')}`,
        notes.length === 0 ? 'info' : 'warning',
      );
      return;
    }
    const notes: string[] = [];
    if (result.matchLimitReached) {
      notes.push(t('已达到 {count} 条显示上限，可能还有更多', { count: String(matches.length) }));
    }
    if (result.skippedLargeFiles > 0) {
      notes.push(t('跳过 {count} 个大文件', { count: String(result.skippedLargeFiles) }));
    }
    if (result.skippedUnreadableFiles > 0) {
      notes.push(
        t('跳过 {count} 个无法读取的文件', {
          count: String(result.skippedUnreadableFiles),
        }),
      );
    }
    setSearchStatus(
      notes.length === 0
        ? t('找到 {count} 处匹配', { count: matches.length })
        : `${t('找到 {count} 处匹配', { count: matches.length })}；${notes.join('；')}`,
      notes.length === 0 ? 'info' : 'warning',
    );
    const groups = new Map<string, WorkspaceSearchMatch[]>();
    for (const match of matches) {
      const existing = groups.get(match.path);
      if (existing === undefined) groups.set(match.path, [match]);
      else existing.push(match);
    }
    for (const [path, items] of groups) {
      const group = document.createElement('div');
      group.className = 'workspace-result-group';
      group.setAttribute('role', 'listitem');
      const header = document.createElement('div');
      header.className = 'workspace-result-file';
      const relative = relativeToRoot(root, path);
      header.textContent = relative ?? path;
      header.title = relative ?? path;
      group.append(header);
      for (const match of items) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'workspace-result-item';
        button.dataset.workspaceResultPath = path;
        button.dataset.workspaceResultLine = String(match.line);
        button.title = match.preview;
        button.setAttribute(
          'aria-label',
          `${t('第 {line} 行', { line: match.line })}: ${match.preview}`,
        );
        const lineLabel = document.createElement('span');
        lineLabel.className = 'workspace-result-line';
        lineLabel.textContent = `L${match.line}`;
        const preview = document.createElement('span');
        preview.className = 'workspace-result-preview';
        preview.textContent = match.preview;
        button.append(lineLabel, preview);
        button.addEventListener('click', () => {
          const openAt = options.openFileAtLine ?? ((target: string) => options.openFile(target));
          try {
            void Promise.resolve(openAt(match.path, match.line)).catch(() => {
              /* 打开失败由调用方提示，这里只避免未处理的 Promise 拒绝 */
            });
          } catch {
            /* 同步抛错同样交给调用方提示 */
          }
          setActiveFile(match.path);
        });
        group.append(button);
      }
      searchResults.append(group);
    }
  }

  async function runSearch(): Promise<void> {
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    const searchOptions = currentSearchOptions();
    if (rootPath === null || searchOptions.query === '') {
      clearSearch(false);
      return;
    }
    const root = rootPath;
    const token = ++searchToken;
    tree.hidden = true;
    searchResults.hidden = false;
    replaceBar.hidden = false;
    searchResults.replaceChildren();
    setSearchStatus(t('搜索中…'));
    try {
      const rawResult =
        options.searchWorkspace === undefined
          ? {
              matches: [],
              filesScanned: 0,
              skippedLargeFiles: 0,
              skippedUnreadableFiles: 0,
              matchLimitReached: false,
              scan: emptyScanInfo(),
            }
          : await options.searchWorkspace(root, searchOptions);
      if (token !== searchToken || rootPath !== root) return;
      const result: WorkspaceSearchResult = Array.isArray(rawResult)
        ? {
            matches: [...(rawResult as readonly WorkspaceSearchMatch[])],
            filesScanned: (rawResult as readonly WorkspaceSearchMatch[]).length,
            skippedLargeFiles: 0,
            skippedUnreadableFiles: 0,
            matchLimitReached: false,
            scan: emptyScanInfo(),
          }
        : (rawResult as WorkspaceSearchResult);
      renderSearchResults(root, result);
    } catch (error) {
      if (token !== searchToken || rootPath !== root) return;
      searchResults.replaceChildren();
      setSearchStatus(t('搜索工作区失败：{error}', { error: errorMessage(error) }), 'error');
    }
  }

  async function replaceAllInWorkspace(): Promise<void> {
    if (replaceRunning) {
      replaceAbort?.abort();
      replaceAllButton.disabled = true;
      replaceAllButton.textContent = t('正在取消并恢复…');
      return;
    }
    const root = rootPath;
    const searchOptions = currentSearchOptions();
    const replaceWorkspace = options.replaceWorkspace;
    if (root === null || searchOptions.query === '' || replaceWorkspace === undefined) {
      return;
    }
    const replacement = replaceInput.value;
    let preview: WorkspaceReplacePreview | null = null;
    if (options.previewWorkspaceReplace !== undefined) {
      replaceAllButton.disabled = true;
      replaceAllButton.textContent = t('正在核对范围…');
      try {
        preview = await options.previewWorkspaceReplace(root, searchOptions, replacement);
      } catch (error) {
        replaceAllButton.disabled = false;
        replaceAllButton.textContent = t('全部替换');
        options.notify?.(t('无法核对替换范围：{error}', { error: errorMessage(error) }), 'error');
        return;
      }
      replaceAllButton.disabled = false;
      replaceAllButton.textContent = t('全部替换');
      if (preview.filesMatched === 0) {
        options.notify?.(t('没有可替换的内容'), 'info');
        return;
      }
    }
    if (options.confirmAction !== undefined) {
      let confirmed = false;
      try {
        const baseMessage = t(
          '确定将工作区中匹配「{query}」的内容全部替换为「{replacement}」吗？此操作不可撤销。',
          {
            query: searchOptions.query,
            replacement: replacement === '' ? t('（空）') : replacement,
          },
        );
        let scopeMessage = '';
        if (preview !== null) {
          const skipped = preview.skippedLargeFiles + preview.skippedUnreadableFiles;
          const excludedByPolicy =
            preview.scan.skippedHidden +
            preview.scan.skippedIgnoredDirs +
            preview.scan.skippedSymlinks;
          scopeMessage =
            skipped === 0
              ? t(
                  '将扫描 {count} 个候选文件，并修改其中 {files} 个文件的 {replacements} 处匹配。',
                  {
                    count: String(preview.scannedFiles),
                    files: String(preview.filesMatched),
                    replacements: String(preview.replacements),
                  },
                )
              : t(
                  '将扫描 {count} 个候选文件，并修改其中 {files} 个文件的 {replacements} 处匹配；另有 {skipped} 个文件因过大或无法读取不会被修改。',
                  {
                    count: String(preview.scannedFiles),
                    files: String(preview.filesMatched),
                    replacements: String(preview.replacements),
                    skipped: String(skipped),
                  },
                );
          if (excludedByPolicy > 0) {
            scopeMessage += t(
              ' 按工作区规则还会跳过 {count} 个隐藏项、依赖或构建目录及符号链接。',
              { count: String(excludedByPolicy) },
            );
          }
        }
        confirmed = await options.confirmAction(
          scopeMessage === '' ? baseMessage : `${baseMessage}\n\n${scopeMessage}`,
          t('全部替换'),
          t('批量替换'),
        );
      } catch (error) {
        notifyFailure(error);
        return;
      }
      if (!confirmed) return;
    }
    const abortController = new AbortController();
    replaceRunning = true;
    replaceAbort = abortController;
    replaceAllButton.disabled = false;
    replaceAllButton.textContent = t('取消替换');
    try {
      const result = await replaceWorkspace(root, searchOptions, replacement, {
        signal: abortController.signal,
        onProgress: (progress) => {
          if (!replaceRunning || replaceAbort !== abortController) return;
          replaceAllButton.textContent = replaceProgressLabel(progress);
        },
        onWarning: (message) => options.notify?.(message, 'warning'),
      });
      const skipped = result.skippedLargeFiles + result.skippedUnreadableFiles;
      const failed = result.failedFiles.length;
      let summary = t('已替换 {count} 处（{files} 个文件）', {
        count: String(result.replacements),
        files: String(result.filesChanged),
      });
      if (skipped > 0) {
        summary = t('{summary}；另有 {skipped} 个文件因过大或无法读取未处理', {
          summary,
          skipped: String(skipped),
        });
      }
      if (failed > 0) {
        summary = t('{summary}；{failed} 个文件写入失败', {
          summary,
          failed: String(failed),
        });
      }
      options.notify?.(summary, skipped === 0 && failed === 0 ? 'success' : 'warning');
      await refresh();
    } catch (error) {
      if (error instanceof WorkspaceReplaceCancelledError) {
        options.notify?.(t('已取消替换，已恢复所有已修改文件'), 'info');
      } else {
        options.notify?.(t('替换工作区失败：{error}', { error: errorMessage(error) }), 'error');
      }
    } finally {
      replaceRunning = false;
      replaceAbort = null;
      replaceAllButton.disabled = false;
      replaceAllButton.textContent = t('全部替换');
    }
  }

  function replaceProgressLabel(progress: WorkspaceReplaceProgress): string {
    if (progress.phase === 'rolling-back') return t('正在恢复已修改文件…');
    if (progress.phase === 'replacing' && progress.total > 0) {
      return t('取消替换（{processed}/{total}）', {
        processed: String(progress.processed),
        total: String(progress.total),
      });
    }
    return t('取消替换（扫描中）');
  }

  function scheduleSearch(): void {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void runSearch();
    }, SEARCH_DEBOUNCE_MS);
  }

  function updateCountStatus(): void {
    const scan = scanInfo ?? emptyScanInfo();
    const reasons: string[] = [];
    if (scan.depthLimitReached) reasons.push(t('目录深度'));
    if (scan.fileLimitReached) reasons.push(t('文件数量'));
    if (scan.dirLimitReached) reasons.push(t('目录数量'));
    const incomplete = scan.truncated || scan.unreadableEntries > 0;
    const policyNotes = t(
      '已跳过隐藏项 {hidden} 个、依赖或构建目录 {ignored} 个、符号链接 {symlinks} 个；{unreadable} 项无法读取',
      {
        hidden: String(scan.skippedHidden),
        ignored: String(scan.skippedIgnoredDirs),
        symlinks: String(scan.skippedSymlinks),
        unreadable: String(scan.unreadableEntries),
      },
    );
    status.title =
      reasons.length > 0
        ? `${t('已达到 {reasons} 上限，以下内容不是完整工作区', { reasons: reasons.join(t('、')) })}。${policyNotes}`
        : policyNotes;
    if (incomplete) {
      setStatus(t('{count} 个文件（扫描不完整）', { count: fileCount }), 'warning');
    } else if (fileCount === 0) {
      setStatus('');
    } else {
      setStatus(t('{count} 个文件', { count: fileCount }));
    }
  }

  function focusRow(path: string): void {
    for (const button of tree.querySelectorAll<HTMLButtonElement>('button.workspace-row')) {
      if (button.dataset.workspaceDir === path || button.dataset.workspaceFile === path) {
        button.focus();
        return;
      }
    }
  }

  function toggleDirectory(path: string): void {
    if (collapsed.has(path)) collapsed.delete(path);
    else collapsed.add(path);
    render();
    focusRow(path);
  }

  function clearDropHighlight(): void {
    tree.classList.remove('workspace-drop-target');
    for (const element of tree.querySelectorAll<HTMLElement>('.workspace-drop-target')) {
      element.classList.remove('workspace-drop-target');
    }
  }

  function clearDragging(): void {
    for (const element of tree.querySelectorAll<HTMLElement>('.dragging')) {
      element.classList.remove('dragging');
    }
  }

  function bindRowDrag(button: HTMLButtonElement, node: WorkspaceNode): void {
    if (options.renameEntry === undefined) return;
    button.draggable = true;
    button.addEventListener('dragstart', (event) => {
      const drag = event as DragEvent;
      const dataTransfer = drag.dataTransfer;
      if (dataTransfer === null || dataTransfer === undefined) return;
      const relative =
        rootPath === null ? node.name : (relativeToRoot(rootPath, node.path) ?? node.name);
      dataTransfer.setData(DRAG_MIME, node.path);
      dataTransfer.setData('text/plain', relative);
      dataTransfer.effectAllowed = 'move';
      button.classList.add('dragging');
    });
    button.addEventListener('dragend', () => {
      button.classList.remove('dragging');
      clearDropHighlight();
    });
  }

  function makeDirItem(node: WorkspaceNode, level: number): HTMLLIElement {
    const expanded = !collapsed.has(node.path);
    const item = document.createElement('li');
    item.className = 'workspace-item workspace-item-dir';
    item.setAttribute('role', 'treeitem');
    item.setAttribute('aria-level', String(level));
    item.setAttribute('aria-expanded', String(expanded));

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'workspace-row workspace-dir';
    button.dataset.workspaceDir = node.path;
    button.setAttribute('aria-expanded', String(expanded));

    const caret = document.createElement('span');
    caret.className = 'workspace-caret';
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = expanded ? '▾' : '▸';

    const label = document.createElement('span');
    label.className = 'workspace-label';
    label.textContent = node.name;

    const relative = rootPath === null ? null : relativeToRoot(rootPath, node.path);
    button.title = relative ?? node.path;
    button.append(caret, label);
    button.addEventListener('click', () => toggleDirectory(node.path));
    bindRowDrag(button, node);
    item.append(button);

    if (expanded && node.children !== undefined && node.children.length > 0) {
      item.append(makeList(node.children, level + 1));
    }
    return item;
  }

  function makeFileItem(node: WorkspaceNode, level: number): HTMLLIElement {
    const active = activeFile !== null && samePath(node.path, activeFile);
    const item = document.createElement('li');
    item.className = 'workspace-item workspace-item-file';
    item.setAttribute('role', 'treeitem');
    item.setAttribute('aria-level', String(level));
    if (active) item.setAttribute('aria-current', 'true');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = `workspace-row workspace-file${active ? ' active' : ''}`;
    button.dataset.workspaceFile = node.path;
    if (active) button.setAttribute('aria-current', 'true');

    const relative = rootPath === null ? null : relativeToRoot(rootPath, node.path);
    button.title = relative ?? node.path;

    const label = document.createElement('span');
    label.className = 'workspace-label';
    label.textContent = node.name;
    button.append(label);
    button.addEventListener('click', () => {
      void Promise.resolve(options.openFile(node.path)).catch(() => {
        /* 打开失败由调用方提示，这里只避免未处理的 Promise 拒绝 */
      });
    });
    bindRowDrag(button, node);
    item.append(button);
    return item;
  }

  function makeList(items: readonly WorkspaceNode[], level: number): HTMLUListElement {
    const list = document.createElement('ul');
    list.className = 'workspace-list';
    list.setAttribute('role', 'group');
    for (const node of items) {
      list.append(node.kind === 'dir' ? makeDirItem(node, level) : makeFileItem(node, level));
    }
    return list;
  }

  function render(): void {
    clearDropHighlight();
    tree.replaceChildren();
    if (rootPath === null) return;
    if (nodes.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'workspace-empty';
      empty.textContent = t('该文件夹下没有 Markdown 文件');
      tree.append(empty);
      return;
    }
    tree.append(makeList(nodes, 1));
  }

  async function listWorkspace(root: string): Promise<WorkspaceTreeScan> {
    if (options.scanWorkspace !== undefined) return options.scanWorkspace(root);
    if (options.listFiles === undefined) {
      return { files: [], dirs: [], scan: emptyScanInfo() };
    }
    const dirsPromise: Promise<string[]> =
      options.listDirs === undefined ? Promise.resolve([]) : options.listDirs(root);
    const [files, dirs] = await Promise.all([options.listFiles(root), dirsPromise]);
    return { files, dirs, scan: emptyScanInfo() };
  }

  async function loadFolder(nextRoot: string): Promise<boolean> {
    const request = ++loadToken;
    try {
      const { files, dirs, scan } = await listWorkspace(nextRoot);
      if (request !== loadToken) return false;
      const changedRoot = rootPath !== nextRoot;
      rootPath = nextRoot;
      scanInfo = scan;
      nodes = buildWorkspaceTree(nextRoot, files, dirs);
      if (changedRoot) {
        collapsed.clear();
        if (activeFile !== null && relativeToRoot(nextRoot, activeFile) === null) {
          activeFile = null;
        }
        clearSearch(true);
      }
      fileCount = countFiles(nodes);
      panel.hidden = false;
      title.textContent = folderTitle(nextRoot);
      title.title = nextRoot;
      render();
      updateCountStatus();
      options.onFolderChange?.(nextRoot);
      options.onChanged?.(nextRoot);
      return true;
    } catch (error) {
      if (request !== loadToken) return false;
      setStatus(t('打开文件夹失败：{error}', { error: errorMessage(error) }), 'error');
      return false;
    }
  }

  async function openPicker(): Promise<boolean> {
    let picked: string | null;
    try {
      picked = await options.pickFolder();
    } catch (error) {
      const message = t('打开文件夹失败：{error}', { error: errorMessage(error) });
      setStatus(message, 'error');
      options.notify?.(message, 'error');
      return false;
    }
    if (picked === null || picked.trim() === '') return false;
    const opened = await loadFolder(picked);
    if (!opened && panel.hidden) {
      const message = status.textContent ?? '';
      if (message !== '') options.notify?.(message, 'error');
    }
    return opened;
  }

  async function openFolder(nextRoot: string): Promise<boolean> {
    const trimmed = nextRoot.trim();
    if (trimmed === '') return false;
    return loadFolder(trimmed);
  }

  async function refresh(): Promise<void> {
    const current = rootPath;
    if (current === null) return;
    const request = ++loadToken;
    try {
      const { files, dirs, scan } = await listWorkspace(current);
      if (request !== loadToken || rootPath !== current) return;
      scanInfo = scan;
      nodes = buildWorkspaceTree(current, files, dirs);
      fileCount = countFiles(nodes);
      render();
      updateCountStatus();
      if (searchInput.value.trim() !== '') await runSearch();
      options.onChanged?.(current);
    } catch (error) {
      if (request !== loadToken || rootPath !== current) return;
      setStatus(t('刷新工作区失败：{error}', { error: errorMessage(error) }), 'error');
    }
  }

  async function refreshIfChanged(): Promise<boolean> {
    const current = rootPath;
    if (current === null) return false;
    const request = loadToken;
    try {
      const { files, dirs, scan } = await listWorkspace(current);
      if (request !== loadToken || rootPath !== current) return false;
      const nextNodes = buildWorkspaceTree(current, files, dirs);
      if (sameTreePaths(nodes, nextNodes) && JSON.stringify(scanInfo) === JSON.stringify(scan)) {
        return false;
      }
      nodes = nextNodes;
      scanInfo = scan;
      fileCount = countFiles(nodes);
      render();
      updateCountStatus();
      if (searchInput.value.trim() !== '') await runSearch();
      options.onChanged?.(current);
      return true;
    } catch {
      return false;
    }
  }

  async function createMarkdownFile(targetDir: string): Promise<void> {
    const root = rootPath;
    if (root === null || options.promptText === undefined || options.createFile === undefined) {
      return;
    }
    const validate = (value: string) => workspaceEntryNameError(value, 'file', '.md');
    let input: string | null;
    try {
      input = await options.promptText({
        title: t('新建 Markdown 文件'),
        label: t('文件名'),
        initial: t('未命名.md'),
        confirmLabel: t('创建'),
        validate,
      });
    } catch (error) {
      notifyFailure(error);
      return;
    }
    if (input === null) return;
    const name = validateWorkspaceEntryName(input, 'file', '.md');
    if (name === null) {
      options.notify?.(
        validate(input) ?? t('文件名无效：请使用 .md / .markdown / .mdx / .txt 结尾'),
        'error',
      );
      return;
    }
    const targetPath = joinPath(targetDir, name);
    try {
      await options.createFile(root, targetPath);
      await refresh();
      try {
        await Promise.resolve(options.openFile(targetPath));
      } catch {
        /* 打开失败由调用方提示 */
      }
    } catch (error) {
      notifyFailure(error);
    }
  }

  async function createFolder(targetDir: string): Promise<void> {
    const root = rootPath;
    if (root === null || options.promptText === undefined || options.createDir === undefined) {
      return;
    }
    const validate = (value: string) => workspaceEntryNameError(value, 'dir');
    let input: string | null;
    try {
      input = await options.promptText({
        title: t('新建文件夹'),
        label: t('文件夹名'),
        initial: t('新建文件夹'),
        confirmLabel: t('创建'),
        validate,
      });
    } catch (error) {
      notifyFailure(error);
      return;
    }
    if (input === null) return;
    const name = validateWorkspaceEntryName(input, 'dir');
    if (name === null) {
      options.notify?.(validate(input) ?? t('名称不能为空或仅由点组成'), 'error');
      return;
    }
    const targetPath = joinPath(targetDir, name);
    try {
      await options.createDir(root, targetPath);
      expandTargetDirectory(targetDir);
      await refresh();
    } catch (error) {
      notifyFailure(error);
    }
  }

  async function renameNode(kind: 'dir' | 'file', path: string): Promise<void> {
    const root = rootPath;
    if (root === null || options.promptText === undefined || options.renameEntry === undefined) {
      return;
    }
    const oldName = baseName(path);
    const originalExtension = extensionOfName(oldName);
    const fallbackExtension = originalExtension === '' ? '.md' : originalExtension;
    const validate = (value: string) => workspaceEntryNameError(value, kind, fallbackExtension);
    let input: string | null;
    try {
      input = await options.promptText({
        title: t('重命名'),
        label: t('新名称'),
        initial: oldName,
        confirmLabel: t('重命名'),
        validate,
      });
    } catch (error) {
      notifyFailure(error);
      return;
    }
    if (input === null) return;
    const name = validateWorkspaceEntryName(input, kind, fallbackExtension);
    if (name === null) {
      options.notify?.(validate(input) ?? t('名称不能为空或仅由点组成'), 'error');
      return;
    }
    if (name === oldName) return;
    const parent = parentOfPath(path);
    const newPath = joinPath(parent, name);
    if (newPath === path) return;
    try {
      await options.renameEntry(root, path, newPath);
      updateActiveAfterRename(path, newPath);
      updateCollapsedAfterRename(path, newPath);
      await refresh();
    } catch (error) {
      notifyFailure(error);
    }
  }

  function updateActiveAfterRename(from: string, to: string): void {
    if (activeFile === null) return;
    const next = replacePathPrefix(activeFile, from, to);
    if (next !== null) activeFile = next;
  }

  function updateCollapsedAfterRename(from: string, to: string): void {
    const changes: Array<[string, string]> = [];
    for (const dir of collapsed) {
      const next = replacePathPrefix(dir, from, to);
      if (next !== null && next !== dir) changes.push([dir, next]);
    }
    for (const [oldPath, newPath] of changes) {
      collapsed.delete(oldPath);
      collapsed.add(newPath);
    }
  }

  async function deleteNode(kind: 'dir' | 'file', path: string): Promise<void> {
    const root = rootPath;
    if (root === null || options.confirmAction === undefined || options.deleteEntry === undefined) {
      return;
    }
    const name = baseName(path);
    const message =
      kind === 'file'
        ? t(
            '确定删除文件「{name}」吗？此操作不可恢复，并会清除该文件在本机的历史版本和 AI 对话。',
            { name },
          )
        : t(
            '确定删除文件夹「{name}」及其中的所有内容吗？此操作不可恢复，并会清除其中文件在本机的历史版本和 AI 对话。',
            { name },
          );
    let confirmed = false;
    try {
      confirmed = await options.confirmAction(message, t('删除'), t('删除'));
    } catch (error) {
      notifyFailure(error);
      return;
    }
    if (!confirmed) return;
    try {
      await options.deleteEntry(root, path);
      if (activeFile !== null && relativeUnder(path, activeFile) !== null) {
        activeFile = null;
      }
      for (const dir of [...collapsed]) {
        if (relativeUnder(path, dir) !== null) collapsed.delete(dir);
      }
      await refresh();
    } catch (error) {
      notifyFailure(error);
    }
  }

  function expandTargetDirectory(targetDir: string): void {
    for (const dir of [...collapsed]) {
      if (relativeUnder(dir, targetDir) !== null) collapsed.delete(dir);
    }
  }

  async function moveEntry(sourcePath: string, targetDir: string): Promise<void> {
    const root = rootPath;
    if (root === null || options.renameEntry === undefined) return;
    if (relativeToRoot(root, sourcePath) === null) return;
    if (!samePath(root, targetDir) && relativeToRoot(root, targetDir) === null) return;
    const sourceParent = parentOfPath(sourcePath);
    if (samePath(sourceParent, targetDir)) return;
    const sourceKind = findNodeKind(nodes, sourcePath);
    if (
      sourceKind === 'dir' &&
      (samePath(targetDir, sourcePath) || relativeUnder(sourcePath, targetDir) !== null)
    ) {
      return;
    }
    const name = baseName(sourcePath);
    const newPath = joinPath(targetDir, name);
    if (samePath(newPath, sourcePath)) return;
    try {
      await options.renameEntry(root, sourcePath, newPath);
      updateActiveAfterRename(sourcePath, newPath);
      updateCollapsedAfterRename(sourcePath, newPath);
      expandTargetDirectory(targetDir);
      clearDropHighlight();
      clearDragging();
      await refresh();
    } catch (error) {
      clearDropHighlight();
      clearDragging();
      notifyFailure(error);
    }
  }

  function directoryMenu(path: string): ContextMenuEntry[] {
    return [
      { label: t('新建 Markdown 文件…'), run: () => createMarkdownFile(path) },
      { label: t('新建文件夹…'), run: () => createFolder(path) },
      { label: t('重命名…'), run: () => renameNode('dir', path) },
      { label: t('删除文件夹'), danger: true, run: () => deleteNode('dir', path) },
      { label: t('刷新'), run: () => refresh() },
    ];
  }

  function fileMenu(path: string): ContextMenuEntry[] {
    return [
      {
        label: t('打开'),
        run: () => {
          try {
            return Promise.resolve(options.openFile(path)).catch(() => {
              /* 打开失败由调用方提示 */
            });
          } catch {
            /* 同步抛错同样交给调用方提示 */
            return undefined;
          }
        },
      },
      { label: t('重命名…'), run: () => renameNode('file', path) },
      { label: t('删除文件'), danger: true, run: () => deleteNode('file', path) },
    ];
  }

  function rootMenu(): ContextMenuEntry[] {
    const root = rootPath;
    return [
      {
        label: t('新建 Markdown 文件…'),
        run: () => (root === null ? undefined : createMarkdownFile(root)),
      },
      {
        label: t('新建文件夹…'),
        run: () => (root === null ? undefined : createFolder(root)),
      },
      { label: t('刷新'), run: () => refresh() },
    ];
  }

  function contextTarget(target: EventTarget | null): {
    kind: 'dir' | 'file' | 'root';
    path: string | null;
  } {
    if (!(target instanceof Element)) return { kind: 'root', path: null };
    const row = target.closest<HTMLButtonElement>('button.workspace-row');
    if (row === null) return { kind: 'root', path: null };
    const dir = row.dataset.workspaceDir;
    if (dir !== undefined) return { kind: 'dir', path: dir };
    const file = row.dataset.workspaceFile;
    if (file !== undefined) return { kind: 'file', path: file };
    return { kind: 'root', path: null };
  }

  function dragHasWorkspaceData(event: DragEvent): boolean {
    const dataTransfer = event.dataTransfer;
    if (dataTransfer === null || dataTransfer === undefined) return false;
    const types = dataTransfer.types;
    if (types === undefined || types === null) return false;
    try {
      return Array.from(types).includes(DRAG_MIME);
    } catch {
      return false;
    }
  }

  function dropRow(target: EventTarget | null): HTMLButtonElement | null {
    if (!(target instanceof Element)) return null;
    return target.closest<HTMLButtonElement>('button.workspace-row');
  }

  function setActiveFile(path: string | null): void {
    activeFile = path;
    if (path !== null && rootPath !== null) {
      const ancestors = findAncestors(nodes, path, []);
      if (ancestors !== null) {
        for (const dir of ancestors) collapsed.delete(dir);
      }
    }
    if (rootPath !== null && !searchViewShown()) render();
  }

  function close(): void {
    const hadRoot = rootPath !== null;
    loadToken += 1;
    rootPath = null;
    nodes = [];
    activeFile = null;
    fileCount = 0;
    scanInfo = null;
    collapsed.clear();
    clearDropHighlight();
    clearDragging();
    clearSearch(true);
    fileFilterInput.value = '';
    regexToggle.checked = false;
    wholeWordToggle.checked = false;
    replaceInput.value = '';
    replaceBar.hidden = true;
    tree.replaceChildren();
    panel.hidden = true;
    title.textContent = t('工作区');
    title.removeAttribute('title');
    setStatus('');
    if (hadRoot) {
      options.onFolderChange?.(null);
      options.onChanged?.(null);
    }
  }

  searchInput.addEventListener('input', () => {
    if (rootPath === null || searchInput.value.trim() === '') {
      clearSearch(false);
      return;
    }
    scheduleSearch();
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void runSearch();
  });
  fileFilterInput.addEventListener('input', () => {
    if (rootPath === null || searchInput.value.trim() === '') {
      clearSearch(false);
      return;
    }
    scheduleSearch();
  });
  fileFilterInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void runSearch();
  });
  for (const toggle of [caseToggle, regexToggle, wholeWordToggle]) {
    toggle.addEventListener('change', () => {
      if (rootPath === null || searchInput.value.trim() === '') return;
      void runSearch();
    });
  }
  replaceAllButton.addEventListener('click', () => void replaceAllInWorkspace());
  refreshButton.addEventListener('click', () => void refresh());
  closeButton.addEventListener('click', () => close());

  tree.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (rootPath === null) return;
    const target = contextTarget(event.target);
    const entries =
      target.kind === 'dir' && target.path !== null
        ? directoryMenu(target.path)
        : target.kind === 'file' && target.path !== null
          ? fileMenu(target.path)
          : rootMenu();
    options.openMenu?.(event.clientX, event.clientY, entries);
  });

  tree.addEventListener('keydown', (event) => {
    if (event.key !== 'F2' && event.key !== 'Delete') return;
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLButtonElement>('button.workspace-row');
    if (row === null || !tree.contains(row)) return;
    const dir = row.dataset.workspaceDir;
    const file = row.dataset.workspaceFile;
    if (dir === undefined && file === undefined) return;
    event.preventDefault();
    if (dir !== undefined) {
      if (event.key === 'F2') void renameNode('dir', dir);
      else void deleteNode('dir', dir);
      return;
    }
    if (file !== undefined) {
      if (event.key === 'F2') void renameNode('file', file);
      else void deleteNode('file', file);
    }
  });

  tree.addEventListener('dragover', (event) => {
    if (!dragHasWorkspaceData(event)) return;
    const row = dropRow(event.target);
    if (row !== null && row.dataset.workspaceDir === undefined) {
      clearDropHighlight();
      return;
    }
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move';
    clearDropHighlight();
    if (row !== null) row.classList.add('workspace-drop-target');
    else tree.classList.add('workspace-drop-target');
  });

  tree.addEventListener('dragleave', (event) => {
    const related = event.relatedTarget;
    if (related instanceof Node && tree.contains(related)) return;
    clearDropHighlight();
  });

  tree.addEventListener('drop', (event) => {
    if (!dragHasWorkspaceData(event)) return;
    event.preventDefault();
    const row = dropRow(event.target);
    const droppingOnFile = row !== null && row.dataset.workspaceDir === undefined;
    const targetDir = droppingOnFile ? null : (row?.dataset.workspaceDir ?? rootPath);
    const dataTransfer = event.dataTransfer;
    clearDropHighlight();
    clearDragging();
    if (droppingOnFile || targetDir === null || targetDir === '' || rootPath === null) return;
    let sourcePath = dataTransfer?.getData(DRAG_MIME) ?? '';
    if (sourcePath === '') {
      const relative = dataTransfer?.getData('text/plain') ?? '';
      if (relative !== '') sourcePath = joinPath(rootPath, relative);
    }
    if (sourcePath === '') return;
    void moveEntry(sourcePath, targetDir);
  });

  return {
    openPicker,
    openFolder,
    refresh,
    refreshIfChanged,
    close,
    setActiveFile,
    root: () => rootPath,
    tree: () => nodes,
  };
}
