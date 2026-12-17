import { nameOf, type WorkspaceSearchMatch } from './bridge.js';
import { errorMessage } from './errors.js';
import { t } from './i18n.js';

export interface WorkspaceNode {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  children?: WorkspaceNode[];
}

type WorkspaceNotifyKind = 'info' | 'success' | 'warning' | 'error';

interface WorkspaceElements {
  panel: HTMLElement;
  title: HTMLElement;
  status: HTMLElement;
  tree: HTMLElement;
  refresh: HTMLButtonElement;
  close: HTMLButtonElement;
  searchInput: HTMLInputElement;
  caseToggle: HTMLInputElement;
  searchStatus: HTMLElement;
  searchResults: HTMLElement;
}

export interface WorkspaceControllerOptions extends WorkspaceElements {
  pickFolder: () => Promise<string | null>;
  listFiles: (root: string) => Promise<string[]>;
  openFile: (path: string) => Promise<void> | void;
  searchWorkspace?: (
    root: string,
    query: string,
    caseSensitive: boolean,
  ) => Promise<WorkspaceSearchMatch[]>;
  openFileAtLine?: (path: string, line: number) => Promise<void> | void;
  onFolderChange?: (root: string | null) => void;
  notify?: (message: string, kind?: WorkspaceNotifyKind) => void;
}

export interface WorkspaceController {
  openPicker(): Promise<boolean>;
  openFolder(root: string): Promise<boolean>;
  refresh(): Promise<void>;
  close(): void;
  setActiveFile(path: string | null): void;
  root(): string | null;
  tree(): readonly WorkspaceNode[];
}

function normalizePath(path: string): string {
  const slashes = path.replace(/\\/gu, '/');
  const unc = slashes.startsWith('//');
  let normalized = slashes.replace(/\/{2,}/gu, '/');
  if (unc) normalized = `/${normalized}`;
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.replace(/\/+$/u, '');
  }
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

function joinUnderRoot(root: string, segments: readonly string[]): string {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const trimmed = root.replace(/[\\/]+$/u, '');
  if (trimmed === '') return `${separator}${segments.join(separator)}`;
  return [trimmed, ...segments].join(separator);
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
 * 只接受位于 root 内的文件；中间目录自动补全；同层目录在前、文件在后，按名称排序。
 */
export function buildWorkspaceTree(root: string, files: readonly string[]): WorkspaceNode[] {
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
  return trimmed === '' ? root : nameOf(trimmed);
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
  const windows = isWindowsPath(left) || isWindowsPath(right);
  const a = normalizePath(left);
  const b = normalizePath(right);
  return windows ? a.toLowerCase() === b.toLowerCase() : a === b;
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
    searchStatus,
    searchResults,
  } = options;
  const SEARCH_DEBOUNCE_MS = 250;

  let rootPath: string | null = null;
  let nodes: WorkspaceNode[] = [];
  let activeFile: string | null = null;
  let fileCount = 0;
  let loadToken = 0;
  let searchToken = 0;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  const collapsed = new Set<string>();

  searchInput.value = '';
  searchResults.replaceChildren();
  searchResults.hidden = true;
  tree.hidden = false;
  searchStatus.hidden = true;
  searchStatus.textContent = '';

  function setStatus(message: string, tone: 'info' | 'error' = 'info'): void {
    status.textContent = message;
    status.hidden = message === '';
    if (tone === 'error') status.dataset.tone = 'error';
    else delete status.dataset.tone;
  }

  function setSearchStatus(message: string, tone: 'info' | 'error' = 'info'): void {
    searchStatus.textContent = message;
    searchStatus.hidden = message === '';
    if (tone === 'error') searchStatus.dataset.tone = 'error';
    else delete searchStatus.dataset.tone;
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
    tree.hidden = false;
    setSearchStatus('');
    if (rootPath !== null) render();
  }

  function renderSearchResults(root: string, matches: readonly WorkspaceSearchMatch[]): void {
    searchResults.replaceChildren();
    if (matches.length === 0) {
      setSearchStatus(t('未找到匹配'));
      return;
    }
    setSearchStatus(t('找到 {count} 处匹配', { count: matches.length }));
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
    const query = searchInput.value.trim();
    if (rootPath === null || query === '') {
      clearSearch(false);
      return;
    }
    const root = rootPath;
    const caseSensitive = caseToggle.checked;
    const token = ++searchToken;
    tree.hidden = true;
    searchResults.hidden = false;
    searchResults.replaceChildren();
    setSearchStatus(t('搜索中…'));
    try {
      const matches =
        options.searchWorkspace === undefined
          ? []
          : await options.searchWorkspace(root, query, caseSensitive);
      if (token !== searchToken || rootPath !== root) return;
      renderSearchResults(root, matches);
    } catch (error) {
      if (token !== searchToken || rootPath !== root) return;
      searchResults.replaceChildren();
      setSearchStatus(t('搜索工作区失败：{error}', { error: errorMessage(error) }), 'error');
    }
  }

  function scheduleSearch(): void {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void runSearch();
    }, SEARCH_DEBOUNCE_MS);
  }

  function updateCountStatus(): void {
    if (fileCount === 0) setStatus('');
    else setStatus(t('{count} 个文件', { count: fileCount }));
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

  async function loadFolder(nextRoot: string): Promise<boolean> {
    const request = ++loadToken;
    try {
      const files = await options.listFiles(nextRoot);
      if (request !== loadToken) return false;
      const changedRoot = rootPath !== nextRoot;
      rootPath = nextRoot;
      nodes = buildWorkspaceTree(nextRoot, files);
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
      const files = await options.listFiles(current);
      if (request !== loadToken || rootPath !== current) return;
      nodes = buildWorkspaceTree(current, files);
      fileCount = countFiles(nodes);
      render();
      updateCountStatus();
      if (searchInput.value.trim() !== '') await runSearch();
    } catch (error) {
      if (request !== loadToken || rootPath !== current) return;
      setStatus(t('刷新工作区失败：{error}', { error: errorMessage(error) }), 'error');
    }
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
    collapsed.clear();
    clearSearch(true);
    tree.replaceChildren();
    panel.hidden = true;
    title.textContent = t('工作区');
    title.removeAttribute('title');
    setStatus('');
    if (hadRoot) options.onFolderChange?.(null);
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
  caseToggle.addEventListener('change', () => {
    if (rootPath === null || searchInput.value.trim() === '') return;
    void runSearch();
  });
  refreshButton.addEventListener('click', () => void refresh());
  closeButton.addEventListener('click', () => close());

  return {
    openPicker,
    openFolder,
    refresh,
    close,
    setActiveFile,
    root: () => rootPath,
    tree: () => nodes,
  };
}
