import type { PrintSettings } from '../editor/print-settings.js';
import { KNOWLEDGE_CONTRACT_VERSION, type KnowledgeEntry } from '../knowledge/knowledge.js';
import { t } from '../shared/i18n.js';
import { baseName } from '../shared/paths.js';

type Invoke = <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>;
type Listen = (name: string, handler: (event: { payload: unknown }) => void) => Promise<unknown>;

interface DragDropPayload {
  type?: string;
  paths?: unknown;
}
interface WebviewHandle {
  onDragDropEvent?: (handler: (event: { payload?: DragDropPayload }) => void) => Promise<unknown>;
}
interface WindowHandle {
  minimize?: () => Promise<void>;
  toggleMaximize?: () => Promise<void>;
  isMaximized?: () => Promise<boolean>;
  setFullscreen?: (fullscreen: boolean) => Promise<void>;
  setAlwaysOnTop?: (alwaysOnTop: boolean) => Promise<void>;
  isFullscreen?: () => Promise<boolean>;
  setTheme?: (theme: 'light' | 'dark' | null) => Promise<void>;
  theme?: () => Promise<'light' | 'dark' | null>;
  onThemeChanged?: (handler: (event: { payload?: unknown }) => void) => Promise<unknown>;
  onResized?: (handler: () => void) => Promise<unknown>;
}
interface TauriGlobal {
  __TAURI__?: {
    core?: { invoke?: Invoke };
    event?: { listen?: Listen };
    webview?: { getCurrentWebview?: () => WebviewHandle | null | undefined };
    window?: { getCurrentWindow?: () => WindowHandle | null | undefined };
  };
}

interface FileFilter {
  name: string;
  extensions: string[];
}

const MARKDOWN_FILTER: FileFilter[] = [
  { name: 'Markdown', extensions: ['md', 'markdown', 'mdx', 'txt'] },
];
export const HTML_FILTER: FileFilter[] = [{ name: 'HTML', extensions: ['html', 'htm'] }];

const invoke = (): Invoke | null => {
  const fn = (window as TauriGlobal).__TAURI__?.core?.invoke;
  return typeof fn === 'function' ? fn : null;
};

/** 运行在 Tauri 壳里时走原生文件对话框与读写，浏览器里仍走 File System Access API */
export function inDesktop(): boolean {
  return invoke() !== null;
}

interface DesktopFile {
  path: string;
  name: string;
  contents: string;
}

export function directoryOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return index >= 0 ? path.slice(0, index) : '';
}

export function joinPath(directory: string, relative: string): string {
  if (directory === '') return relative;
  const separator = directory.includes('\\') && !directory.includes('/') ? '\\' : '/';
  // 剥掉 . 与 .. 段：拼出来的路径必须留在文档目录里。
  // 绝对路径与符号链接不靠这里挡，Rust 侧 read_binary 有目录授权范围。
  const cleaned = relative
    .split(/[/\\]/u)
    .filter((segment) => segment !== '' && segment !== '.' && segment !== '..')
    .join(separator);
  return `${directory.replace(/[\\/]+$/u, '')}${separator}${cleaned}`;
}

/** 另存为的过滤器种类，由 Rust 固定成两组白名单 */
function saveKind(filters: FileFilter[]): 'html' | 'markdown' {
  return filters.some((filter) => filter.extensions.includes('html')) ? 'html' : 'markdown';
}

export async function desktopOpen(): Promise<DesktopFile | null> {
  const call = invoke();
  if (call === null) return null;
  // 对话框由 Rust 弹：只有用户在原生对话框里真的选过的目录才会被授权，
  // 页面上的脚本无法用任意路径扩表，也就无法把 read_text 当文件读取接口用。
  const picked = await call<string | null>('pick_open_path');
  if (typeof picked !== 'string' || picked === '') return null;
  const contents = await call<string>('read_text', { path: picked });
  return { path: picked, name: baseName(picked), contents: String(contents ?? '') };
}

/** 弹出原生文件夹选择框；目录由 Rust 侧授权为读写工作区 */
export async function desktopPickFolder(): Promise<string | null> {
  const call = invoke();
  if (call === null) return null;
  const picked = await call<string | null>('pick_folder_path');
  return typeof picked === 'string' && picked !== '' ? picked : null;
}

/** 弹出原生文件夹选择框选父目录，并在其中创建名为 name 的工作区文件夹，返回新目录路径 */
export async function desktopCreateWorkspace(name: string): Promise<string | null> {
  const call = invoke();
  if (call === null) return null;
  const created = await call<string | null>('pick_new_workspace_path', { name });
  return typeof created === 'string' && created !== '' ? created : null;
}

export interface WorkspaceScanInfo {
  includedFiles: number;
  includedDirs: number;
  truncated: boolean;
  depthLimitReached: boolean;
  fileLimitReached: boolean;
  dirLimitReached: boolean;
  skippedHidden: number;
  skippedIgnoredDirs: number;
  skippedSymlinks: number;
  unreadableEntries: number;
}

export interface WorkspaceTreeScan {
  files: string[];
  dirs: string[];
  scan: WorkspaceScanInfo;
}

export interface WorkspaceFileScan {
  files: string[];
  scan: WorkspaceScanInfo;
}

function numberField(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function booleanField(record: Record<string, unknown>, key: string): boolean {
  return record[key] === true;
}

function parseWorkspaceScanInfo(value: unknown): WorkspaceScanInfo {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    includedFiles: numberField(record, 'includedFiles') || numberField(record, 'included_files'),
    includedDirs: numberField(record, 'includedDirs') || numberField(record, 'included_dirs'),
    truncated: booleanField(record, 'truncated'),
    depthLimitReached:
      booleanField(record, 'depthLimitReached') || booleanField(record, 'depth_limit_reached'),
    fileLimitReached:
      booleanField(record, 'fileLimitReached') || booleanField(record, 'file_limit_reached'),
    dirLimitReached:
      booleanField(record, 'dirLimitReached') || booleanField(record, 'dir_limit_reached'),
    skippedHidden: numberField(record, 'skippedHidden') || numberField(record, 'skipped_hidden'),
    skippedIgnoredDirs:
      numberField(record, 'skippedIgnoredDirs') || numberField(record, 'skipped_ignored_dirs'),
    skippedSymlinks:
      numberField(record, 'skippedSymlinks') || numberField(record, 'skipped_symlinks'),
    unreadableEntries:
      numberField(record, 'unreadableEntries') || numberField(record, 'unreadable_entries'),
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

export async function desktopScanWorkspaceTree(root: string): Promise<WorkspaceTreeScan> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const listed = await call<unknown>('scan_workspace_tree', { root });
  const record =
    typeof listed === 'object' && listed !== null ? (listed as Record<string, unknown>) : {};
  return {
    files: stringArray(record.files),
    dirs: stringArray(record.dirs),
    scan: parseWorkspaceScanInfo(record.scan),
  };
}

export async function desktopScanWorkspaceFiles(root: string): Promise<WorkspaceFileScan> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const listed = await call<unknown>('scan_workspace_files', { root });
  const record =
    typeof listed === 'object' && listed !== null ? (listed as Record<string, unknown>) : {};
  return {
    files: stringArray(record.files),
    scan: parseWorkspaceScanInfo(record.scan),
  };
}

export interface WorkspaceKnowledgeScan {
  contractVersion: number;
  entries: KnowledgeEntry[];
  skippedLargeFiles: number;
  skippedUnreadableFiles: number;
  scan: WorkspaceScanInfo;
}

export async function desktopWorkspaceKnowledge(root: string): Promise<WorkspaceKnowledgeScan> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const found = await call<unknown>('workspace_knowledge', { root });
  const resultRecord =
    typeof found === 'object' && found !== null ? (found as Record<string, unknown>) : {};
  const contractVersion =
    numberField(resultRecord, 'contractVersion') || numberField(resultRecord, 'contract_version');
  if (contractVersion !== KNOWLEDGE_CONTRACT_VERSION) {
    throw new Error(
      t('知识解析契约版本不一致：前端 {frontend}，桌面端 {desktop}', {
        frontend: KNOWLEDGE_CONTRACT_VERSION,
        desktop: contractVersion,
      }),
    );
  }
  const rawEntries = Array.isArray(resultRecord.entries) ? resultRecord.entries : [];
  const entries: KnowledgeEntry[] = [];
  for (const item of rawEntries) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const { path, title, tags, links } = record;
    if (typeof path !== 'string' || typeof title !== 'string') continue;
    entries.push({
      path,
      title,
      tags: Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === 'string') : [],
      links: Array.isArray(links)
        ? links.filter((link): link is string => typeof link === 'string')
        : [],
    });
  }
  return {
    contractVersion,
    entries,
    skippedLargeFiles:
      numberField(resultRecord, 'skippedLargeFiles') ||
      numberField(resultRecord, 'skipped_large_files'),
    skippedUnreadableFiles:
      numberField(resultRecord, 'skippedUnreadableFiles') ||
      numberField(resultRecord, 'skipped_unreadable_files'),
    scan: parseWorkspaceScanInfo(resultRecord.scan),
  };
}

export async function desktopCreateWorkspaceFile(
  root: string,
  path: string,
  contents = '',
): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('workspace_create_file', { root, path, contents });
}

export async function desktopCreateWorkspaceDir(root: string, path: string): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('workspace_create_dir', { root, path });
}

export async function desktopRenameWorkspaceEntry(
  root: string,
  from: string,
  to: string,
): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('workspace_rename_entry', { root, from, to });
}

export async function desktopDeleteWorkspaceEntry(root: string, path: string): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('workspace_delete_entry', { root, path });
}

export async function desktopApiKeyStatus(baseUrl: string): Promise<boolean> {
  const call = invoke();
  if (call === null) return false;
  return (await call<unknown>('api_key_status', { baseUrl })) === true;
}

export async function desktopStoreApiKey(baseUrl: string, apiKey: string): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('api_key_store', { baseUrl, apiKey });
}

export async function desktopImportApiKeyCiphertext(
  baseUrl: string,
  ciphertext: string,
): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('api_key_import_ciphertext', { baseUrl, ciphertext });
}

export async function desktopClearApiKey(): Promise<void> {
  const call = invoke();
  if (call === null) return;
  await call('api_key_clear');
}

export interface FileStamp {
  modifiedMs: number;
  size: number;
}

export async function desktopFileStamp(path: string): Promise<FileStamp | null> {
  const call = invoke();
  if (call === null) return null;
  try {
    const stamp = await call<unknown>('file_stamp', { path });
    if (typeof stamp !== 'object' || stamp === null) return null;
    const record = stamp as Record<string, unknown>;
    const rawModified = record.modified_ms ?? record.modifiedMs;
    const size = record.size;
    if (typeof rawModified !== 'number' || !Number.isFinite(rawModified)) return null;
    if (typeof size !== 'number' || !Number.isFinite(size)) return null;
    return { modifiedMs: rawModified, size };
  } catch {
    return null;
  }
}

export interface WorkspaceSearchMatch {
  path: string;
  line: number;
  preview: string;
}

export interface WorkspaceSearchOptions {
  query: string;
  caseSensitive: boolean;
  regex: boolean;
  wholeWord: boolean;
  fileFilter: string;
}

export interface WorkspaceReplaceResult {
  filesChanged: number;
  replacements: number;
  files: string[];
  failedFiles: string[];
  scannedFiles: number;
  skippedLargeFiles: number;
  skippedUnreadableFiles: number;
  scan: WorkspaceScanInfo;
}

export interface WorkspaceReplaceProgress {
  phase: 'scanning' | 'replacing' | 'rolling-back' | 'completed' | string;
  processed: number;
  total: number;
  filesChanged: number;
  replacements: number;
}

interface WorkspaceReplaceJobStatus {
  jobId: string;
  state: 'running' | 'completed' | 'cancelled' | 'rolled-back' | 'failed' | string;
  progress: WorkspaceReplaceProgress;
  result: WorkspaceReplaceResult | null;
  error: string | null;
  rollbackFailures: string[];
}

export interface WorkspaceReplaceRunOptions {
  signal?: AbortSignal;
  onProgress?: (progress: WorkspaceReplaceProgress) => void;
  onWarning?: (message: string) => void;
}

export class WorkspaceReplaceCancelledError extends Error {
  constructor() {
    super(t('批量替换已取消，已恢复所有已修改文件'));
    this.name = 'WorkspaceReplaceCancelledError';
  }
}

export interface WorkspaceSearchResult {
  matches: WorkspaceSearchMatch[];
  filesScanned: number;
  skippedLargeFiles: number;
  skippedUnreadableFiles: number;
  matchLimitReached: boolean;
  scan: WorkspaceScanInfo;
}

export interface WorkspaceReplacePreview {
  filesMatched: number;
  replacements: number;
  files: string[];
  scannedFiles: number;
  skippedLargeFiles: number;
  skippedUnreadableFiles: number;
  scan: WorkspaceScanInfo;
}

export interface WorkspaceReplaceRecovery {
  taskId: string;
  createdAt: number;
  files: number;
  problem: string | null;
}

export async function desktopSearchWorkspace(
  root: string,
  options: WorkspaceSearchOptions,
): Promise<WorkspaceSearchResult> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const found = await call<unknown>('search_workspace', {
    root,
    query: options.query,
    caseSensitive: options.caseSensitive,
    regex: options.regex,
    wholeWord: options.wholeWord,
    fileFilter: options.fileFilter,
  });
  const record =
    typeof found === 'object' && found !== null ? (found as Record<string, unknown>) : {};
  const rawMatches = Array.isArray(record.matches) ? record.matches : [];
  const matches: WorkspaceSearchMatch[] = [];
  for (const entry of rawMatches) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const { path, line, preview } = record;
    if (typeof path !== 'string' || typeof preview !== 'string') continue;
    if (typeof line !== 'number' || !Number.isFinite(line) || line <= 0) continue;
    matches.push({ path, line, preview });
  }
  return {
    matches,
    filesScanned: numberField(record, 'filesScanned') || numberField(record, 'files_scanned'),
    skippedLargeFiles:
      numberField(record, 'skippedLargeFiles') || numberField(record, 'skipped_large_files'),
    skippedUnreadableFiles:
      numberField(record, 'skippedUnreadableFiles') ||
      numberField(record, 'skipped_unreadable_files'),
    matchLimitReached:
      booleanField(record, 'matchLimitReached') || booleanField(record, 'match_limit_reached'),
    scan: parseWorkspaceScanInfo(record.scan),
  };
}

function parseWorkspaceReplaceResult(value: unknown): WorkspaceReplaceResult {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    filesChanged: numberField(record, 'filesChanged') || numberField(record, 'files_changed'),
    replacements: numberField(record, 'replacements'),
    files: stringArray(record.files),
    failedFiles: stringArray(record.failedFiles ?? record.failed_files),
    scannedFiles: numberField(record, 'scannedFiles') || numberField(record, 'scanned_files'),
    skippedLargeFiles:
      numberField(record, 'skippedLargeFiles') || numberField(record, 'skipped_large_files'),
    skippedUnreadableFiles:
      numberField(record, 'skippedUnreadableFiles') ||
      numberField(record, 'skipped_unreadable_files'),
    scan: parseWorkspaceScanInfo(record.scan),
  };
}

export async function desktopReplaceWorkspace(
  root: string,
  options: WorkspaceSearchOptions,
  replacement: string,
  run: WorkspaceReplaceRunOptions = {},
): Promise<WorkspaceReplaceResult> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const jobId = await call<string>('start_workspace_replace', {
    root,
    query: options.query,
    replacement,
    caseSensitive: options.caseSensitive,
    regex: options.regex,
    wholeWord: options.wholeWord,
    fileFilter: options.fileFilter,
  });
  if (typeof jobId !== 'string' || jobId === '') {
    throw new Error(t('无法启动批量替换任务'));
  }
  let cancelRequested = false;
  const cancelJob = (): void => {
    if (cancelRequested) return;
    cancelRequested = true;
    void Promise.resolve(call('cancel_workspace_replace', { jobId })).catch(() => undefined);
  };
  if (run.signal?.aborted === true) cancelJob();
  else run.signal?.addEventListener('abort', cancelJob, { once: true });
  try {
    for (;;) {
      const raw = await call<unknown>('workspace_replace_status', { jobId });
      const status = parseWorkspaceReplaceJobStatus(raw);
      run.onProgress?.(status.progress);
      if (status.state === 'running') {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
        continue;
      }
      if (status.state === 'completed') {
        const result = status.result ?? parseWorkspaceReplaceResult(null);
        if (status.rollbackFailures.length > 0) {
          run.onWarning?.(
            t('替换已完成，但部分临时备份未能清理：{error}', {
              error: status.rollbackFailures.join('；'),
            }),
          );
        }
        return result;
      }
      if (status.state === 'cancelled' && status.rollbackFailures.length === 0) {
        throw new WorkspaceReplaceCancelledError();
      }
      const error = status.error ?? t('未知错误');
      if (status.rollbackFailures.length > 0) {
        throw new Error(
          t('批量替换失败，且部分文件恢复失败：{error}；{failures}', {
            error,
            failures: status.rollbackFailures.join('；'),
          }),
        );
      }
      if (status.state === 'rolled-back') {
        throw new Error(
          t('批量替换失败，已恢复所有已修改文件：{error}', {
            error,
          }),
        );
      }
      throw new Error(t('批量替换失败：{error}', { error }));
    }
  } finally {
    run.signal?.removeEventListener('abort', cancelJob);
  }
}

function parseWorkspaceReplaceProgress(value: unknown): WorkspaceReplaceProgress {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    phase: typeof record.phase === 'string' ? record.phase : 'scanning',
    processed: numberField(record, 'processed'),
    total: numberField(record, 'total'),
    filesChanged: numberField(record, 'filesChanged') || numberField(record, 'files_changed'),
    replacements: numberField(record, 'replacements'),
  };
}

function parseWorkspaceReplaceJobStatus(value: unknown): WorkspaceReplaceJobStatus {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const rawResult = record.result;
  const hasResult = typeof rawResult === 'object' && rawResult !== null;
  return {
    jobId: typeof record.jobId === 'string' ? record.jobId : String(record.job_id ?? ''),
    state: typeof record.state === 'string' ? record.state : 'failed',
    progress: parseWorkspaceReplaceProgress(record.progress),
    result: hasResult ? parseWorkspaceReplaceResult(rawResult) : null,
    error: typeof record.error === 'string' && record.error !== '' ? record.error : null,
    rollbackFailures: stringArray(record.rollbackFailures ?? record.rollback_failures),
  };
}

export async function desktopPreviewWorkspaceReplace(
  root: string,
  options: WorkspaceSearchOptions,
  replacement: string,
): Promise<WorkspaceReplacePreview> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const result = await call<unknown>('preview_workspace_replace', {
    root,
    query: options.query,
    replacement,
    caseSensitive: options.caseSensitive,
    regex: options.regex,
    wholeWord: options.wholeWord,
    fileFilter: options.fileFilter,
  });
  const record =
    typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : {};
  return {
    filesMatched: numberField(record, 'filesMatched') || numberField(record, 'files_matched'),
    replacements: numberField(record, 'replacements'),
    files: stringArray(record.files),
    scannedFiles: numberField(record, 'scannedFiles') || numberField(record, 'scanned_files'),
    skippedLargeFiles:
      numberField(record, 'skippedLargeFiles') || numberField(record, 'skipped_large_files'),
    skippedUnreadableFiles:
      numberField(record, 'skippedUnreadableFiles') ||
      numberField(record, 'skipped_unreadable_files'),
    scan: parseWorkspaceScanInfo(record.scan),
  };
}

export async function desktopListWorkspaceReplaceRecoveries(): Promise<WorkspaceReplaceRecovery[]> {
  const call = invoke();
  if (call === null) return [];
  const raw = await call<unknown>('list_workspace_replace_recoveries');
  if (!Array.isArray(raw)) return [];
  const recoveries: WorkspaceReplaceRecovery[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const taskId =
      typeof record.taskId === 'string'
        ? record.taskId
        : typeof record.task_id === 'string'
          ? record.task_id
          : '';
    if (taskId === '') continue;
    recoveries.push({
      taskId,
      createdAt: numberField(record, 'createdAt') || numberField(record, 'created_at'),
      files: numberField(record, 'files'),
      problem: typeof record.problem === 'string' && record.problem !== '' ? record.problem : null,
    });
  }
  return recoveries;
}

export async function desktopRecoverWorkspaceReplace(taskId: string): Promise<number> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const raw = await call<unknown>('recover_workspace_replace', { taskId });
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return numberField(record, 'restoredFiles') || numberField(record, 'restored_files');
}

export async function desktopDiscardWorkspaceReplace(taskId: string): Promise<boolean> {
  const call = invoke();
  if (call === null) return false;
  return (await call<boolean>('discard_workspace_replace', { taskId })) === true;
}

export async function desktopRead(path: string): Promise<DesktopFile> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const contents = await call<string>('read_text', { path });
  return { path, name: baseName(path), contents: String(contents ?? '') };
}

interface NativeHttpPoll {
  state: string;
  status: number | null;
  contentType: string;
  chunk: string;
  error: string | null;
}

function parseNativeHttpPoll(value: unknown): NativeHttpPoll {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const rawStatus = record.status;
  return {
    state: typeof record.state === 'string' ? record.state : 'failed',
    status:
      typeof rawStatus === 'number' && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null,
    contentType:
      typeof record.contentType === 'string'
        ? record.contentType
        : typeof record.content_type === 'string'
          ? record.content_type
          : '',
    chunk: typeof record.chunk === 'string' ? record.chunk : '',
    error: typeof record.error === 'string' && record.error !== '' ? record.error : null,
  };
}

function abortError(): DOMException {
  return new DOMException('The native network request was cancelled', 'AbortError');
}

function abortRequested(signal: AbortSignal | null | undefined): boolean {
  return signal?.aborted === true;
}

/** 桌面端 AI / 翻译请求统一经 Rust 网络代理，保留流式响应但绕过 WebView CORS/CSP。 */
export async function desktopFetch(
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> {
  const call = invoke();
  if (call === null) return fetch(input, init);
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const signal = init.signal ?? (input instanceof Request ? input.signal : null);
  if (abortRequested(signal)) throw abortError();
  const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const headers = new Headers(
    init.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const useStoredKey = headers.has('x-mdleaf-stored-key');
  headers.delete('x-mdleaf-stored-key');
  const rawBody = init.body ?? (input instanceof Request ? input.body : null);
  if (rawBody !== null && typeof rawBody !== 'string') {
    throw new Error(t('桌面网络代理仅支持文本请求体'));
  }
  const jobId = await call<string>('start_native_http', {
    method,
    url,
    headers: [...headers.entries()].map(([name, value]) => ({ name, value })),
    body: rawBody,
    useStoredKey,
  });
  if (typeof jobId !== 'string' || jobId === '') {
    throw new Error(t('无法启动桌面网络请求'));
  }
  let released = false;
  let cancelSent = false;
  const release = (): void => {
    if (released) return;
    released = true;
    void Promise.resolve(call('release_native_http', { jobId })).catch(() => undefined);
  };
  const cancel = (): void => {
    if (cancelSent || released) return;
    cancelSent = true;
    void Promise.resolve(call('cancel_native_http', { jobId })).catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  const poll = async (): Promise<NativeHttpPoll> =>
    parseNativeHttpPoll(await call<unknown>('poll_native_http', { jobId }));
  const wait = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 12));

  let first: NativeHttpPoll;
  try {
    for (;;) {
      if (abortRequested(signal)) {
        cancel();
        throw abortError();
      }
      first = await poll();
      if (first.status !== null) break;
      if (first.state === 'completed' || first.state === 'streaming') {
        throw new Error(t('桌面网络响应缺少 HTTP 状态码'));
      }
      if (first.state === 'cancelled') throw abortError();
      if (first.state === 'failed') {
        throw new Error(first.error ?? t('桌面网络请求失败'));
      }
      await wait();
    }
  } catch (error) {
    signal?.removeEventListener('abort', cancel);
    release();
    throw abortRequested(signal) ? abortError() : error;
  }

  const status = first.status;
  const responseHeaders = new Headers();
  if (first.contentType !== '') responseHeaders.set('content-type', first.contentType);
  if (status === 101 || status === 204 || status === 205 || status === 304) {
    signal?.removeEventListener('abort', cancel);
    release();
    return new Response(null, { status, headers: responseHeaders });
  }
  const encoder = new TextEncoder();
  let initialChunk = first.chunk;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (initialChunk !== '') {
        controller.enqueue(encoder.encode(initialChunk));
        initialChunk = '';
        return;
      }
      for (;;) {
        let current: NativeHttpPoll;
        try {
          current = await poll();
        } catch (error) {
          controller.error(error);
          signal?.removeEventListener('abort', cancel);
          release();
          return;
        }
        if (current.chunk !== '') {
          controller.enqueue(encoder.encode(current.chunk));
          return;
        }
        if (current.state === 'completed' || current.state === 'streaming') {
          if (current.state === 'completed') {
            controller.close();
            signal?.removeEventListener('abort', cancel);
            release();
            return;
          }
        } else if (current.state === 'cancelled' || abortRequested(signal)) {
          controller.error(abortError());
          release();
          return;
        } else {
          controller.error(new Error(current.error ?? t('桌面网络请求失败')));
          signal?.removeEventListener('abort', cancel);
          release();
          return;
        }
        await wait();
      }
    },
    cancel() {
      cancel();
      signal?.removeEventListener('abort', cancel);
      release();
    },
  });
  return new Response(stream, { status, headers: responseHeaders });
}

export async function desktopSave(
  path: string | null,
  contents: string,
  suggestedName: string = t('未命名.md'),
  filters: FileFilter[] = MARKDOWN_FILTER,
): Promise<string | null> {
  const call = invoke();
  if (call === null) return null;
  let target = path;
  if (target === null) {
    // 同上：保存路径也来自 Rust 侧的原生对话框，顺带让 Rust 补齐缺失的扩展名
    const picked = await call<string | null>('pick_save_path', {
      kind: saveKind(filters),
      defaultName: suggestedName,
    });
    if (typeof picked !== 'string' || picked === '') return null;
    target = picked;
  }
  await call('write_text', { path: target, contents });
  return target;
}

export async function desktopReadBinary(path: string): Promise<Uint8Array> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const bytes = await call<number[]>('read_binary', { path });
  return Uint8Array.from(bytes);
}

export async function desktopSaveDocument(
  defaultName: string,
  bytes: Uint8Array,
  kind: 'docx' | 'epub',
): Promise<string | null> {
  const call = invoke();
  if (call === null) return null;
  const picked = await call<string | null>('pick_save_path', { kind, defaultName });
  if (typeof picked !== 'string' || picked === '') return null;
  await call('write_document_binary', { path: picked, bytes: Array.from(bytes) });
  return picked;
}

export async function desktopWriteText(path: string, contents: string): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('write_text', { path, contents });
}

export interface DesktopPrinterList {
  printers: string[];
  defaultPrinter: string | null;
}

/** 列出本机打印机（桌面端） */
export async function desktopListPrinters(): Promise<DesktopPrinterList> {
  const call = invoke();
  if (call === null) return { printers: [], defaultPrinter: null };
  const raw = await call<unknown>('list_printers');
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const printers = Array.isArray(record.printers)
    ? record.printers.filter((entry): entry is string => typeof entry === 'string')
    : [];
  const defaultPrinter =
    typeof record.defaultPrinter === 'string' && record.defaultPrinter !== ''
      ? record.defaultPrinter
      : null;
  return { printers, defaultPrinter };
}

function printSettingsArgs(settings: PrintSettings, headerTitle: string) {
  return {
    paperSize: settings.paperSize,
    landscape: settings.orientation === 'landscape',
    margins: settings.margins,
    scale: settings.scale,
    pagesPerSide: settings.pagesPerSide,
    pageRanges: settings.pageRanges,
    colorMode: settings.colorMode,
    duplex: settings.duplex,
    collate: settings.collate,
    backgrounds: settings.backgrounds,
    headerFooter: settings.headerFooter,
    headerTitle,
  };
}

/** 桌面端静默打印到指定打印机 */
export async function desktopPrintToPrinter(
  printerName: string,
  copies: number,
  settings: PrintSettings,
  headerTitle = '',
): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('print_to_printer', {
    printerName,
    copies,
    settings: printSettingsArgs(settings, headerTitle),
  });
}

/** 桌面端选择 PDF 保存位置 */
export async function desktopPickPdfPath(defaultName: string): Promise<string | null> {
  const call = invoke();
  if (call === null) return null;
  const picked = await call<string | null>('pick_save_path', { kind: 'pdf', defaultName });
  return typeof picked === 'string' && picked !== '' ? picked : null;
}

/** 桌面端直接生成 PDF 并写入所选路径 */
export async function desktopPrintToPdf(
  pdfPath: string,
  settings: PrintSettings,
  headerTitle = '',
): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('print_to_pdf', {
    pdfPath,
    settings: printSettingsArgs(settings, headerTitle),
  });
}

export async function desktopHtmlToPdf(html: string, pdfPath: string): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('html_to_pdf', { html, pdfPath });
}

export async function desktopWriteBinary(path: string, bytes: Uint8Array): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('write_binary', { path, bytes: Array.from(bytes) });
}

export async function desktopBinaryExists(path: string): Promise<boolean> {
  const call = invoke();
  if (call === null) return false;
  try {
    return (await call<boolean>('binary_exists', { path })) === true;
  } catch {
    return false;
  }
}

export async function desktopRenameBinary(from: string, to: string): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('rename_binary', { from, to });
}

/** 桌面端走 Tauri 剪贴板插件，避免 WebView 的剪贴板权限提示 */
export async function desktopReadClipboard(): Promise<string> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  return String((await call<string>('plugin:clipboard-manager|read_text')) ?? '');
}

export async function desktopWriteClipboard(text: string): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('plugin:clipboard-manager|write_text', { text });
}

/** 首次启动时命令行里的 Markdown 路径（双击文件关联或 `mdleaf.exe note.md`） */
export async function desktopInitialFile(): Promise<string | null> {
  const call = invoke();
  if (call === null) return null;
  const path = await call<string | null>('initial_file');
  return typeof path === 'string' && path !== '' ? path : null;
}

/** 启动冒烟：前端初始化完成后通知桌面壳（仅 --smoke-test 启动时生效） */
export function desktopSignalReady(): void {
  const call = invoke();
  if (call === null) return;
  void Promise.resolve(call('smoke_ready')).catch(() => undefined);
}

/** 单实例验收：仅当原生壳以 `--smoke-forward` 启动时生效，其余情况为空操作。 */
export function desktopSmokeFileOpened(path: string): void {
  const call = invoke();
  if (call === null) return;
  void Promise.resolve(call('smoke_file_opened', { path })).catch(() => undefined);
}

export async function desktopSmokePrintTarget(): Promise<string | null> {
  const call = invoke();
  if (call === null) return null;
  const target = await call<string | null>('smoke_print_target');
  return typeof target === 'string' && target !== '' ? target : null;
}

export function desktopSmokePrintFinished(success: boolean, error: string | null): void {
  const call = invoke();
  if (call === null) return;
  void Promise.resolve(call('smoke_print_finished', { success, error })).catch(() => undefined);
}

export async function openExternal(url: string): Promise<void> {
  const target = url.trim();
  if (!/^(https?:|mailto:)/iu.test(target)) throw new Error(t('只允许打开 http(s) / mailto 链接'));
  const call = invoke();
  if (call === null) {
    window.open(target, '_blank', 'noopener,noreferrer');
    return;
  }
  await call('open_external', { url: target });
}

/** 订阅 Tauri 原生文件拖放；浏览器里由 DOM 的 drop 事件处理 */
export function desktopOnFileDrop(handler: (paths: string[]) => void): void {
  const webview = (window as TauriGlobal).__TAURI__?.webview?.getCurrentWebview?.();
  if (webview?.onDragDropEvent === undefined) return;
  void webview.onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload?.type !== 'drop' || !Array.isArray(payload.paths)) return;
    const paths = payload.paths.filter((path): path is string => typeof path === 'string');
    if (paths.length > 0) handler(paths);
  });
}

/** 订阅 Rust 侧发来的事件（原生菜单项点击、窗口关闭请求走这里） */
export function desktopListen(name: string, handler: (payload: unknown) => void): void {
  const listen = (window as TauriGlobal).__TAURI__?.event?.listen;
  if (typeof listen !== 'function') return;
  void listen(name, (event) => handler(event.payload));
}

function tauriWindow(): WindowHandle | null {
  return (window as TauriGlobal).__TAURI__?.window?.getCurrentWindow?.() ?? null;
}

/** 自定义标题栏的窗口操作 */
export function desktopMinimize(): void {
  void tauriWindow()?.minimize?.();
}

export function desktopToggleMaximize(): void {
  void tauriWindow()?.toggleMaximize?.();
}

export async function desktopIsMaximized(): Promise<boolean> {
  return (await tauriWindow()?.isMaximized?.()) ?? false;
}

export async function desktopSetFullscreen(fullscreen: boolean): Promise<void> {
  await tauriWindow()?.setFullscreen?.(fullscreen);
}

export async function desktopIsFullscreen(): Promise<boolean> {
  return (await tauriWindow()?.isFullscreen?.()) ?? false;
}

export async function desktopSetAlwaysOnTop(enabled: boolean): Promise<void> {
  if (!inDesktop()) return;
  await tauriWindow()?.setAlwaysOnTop?.(enabled);
}

/**
 * 让系统标题栏/边框与页面主题一致（无边框窗口下影响 DWM 描边和系统对话框）。
 * 传 null 表示跟随系统，避免把窗口主题锁死而阻断系统的深浅色自动切换。
 */
export async function desktopSetWindowTheme(theme: 'light' | 'dark' | null): Promise<void> {
  await tauriWindow()?.setTheme?.(theme);
}

/** 读取窗口当前实际生效的深浅色（跟随系统时为操作系统主题） */
export async function desktopWindowTheme(): Promise<'light' | 'dark' | null> {
  const theme = await tauriWindow()?.theme?.();
  return theme === 'light' || theme === 'dark' ? theme : null;
}

/** 监听系统深浅色变化（桌面端比 CSS 媒体查询更可靠） */
export function desktopOnThemeChanged(handler: (theme: 'light' | 'dark') => void): void {
  const handle = tauriWindow();
  if (handle?.onThemeChanged === undefined) return;
  void handle.onThemeChanged((event) => {
    if (event.payload === 'light' || event.payload === 'dark') handler(event.payload);
  });
}

export function desktopOnResized(handler: () => void): void {
  void tauriWindow()?.onResized?.(handler);
}

export async function quitApp(): Promise<void> {
  const call = invoke();
  if (call === null) return;
  await call('quit_app');
}

export type DesktopUpdateMode = 'portable' | 'installed';
export type DesktopUpdateKind = 'portable' | 'installer';

/** 当前程序是便携版还是 NSIS 安装版，决定应用内更新使用便携版替换还是安装包覆盖 */
export async function desktopUpdateMode(): Promise<DesktopUpdateMode> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const mode = await call<string>('update_target_mode');
  return mode === 'installed' ? 'installed' : 'portable';
}

/** 在应用内下载更新文件到临时目录，并由 Rust 校验大小与 SHA-256 */
export async function desktopDownloadUpdate(
  url: string,
  size: number,
  sha256: string,
): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('download_update', { url, size, sha256 });
}

/** 退出后由后台脚本覆盖安装或替换当前程序并重新启动 */
export async function desktopInstallUpdate(kind: DesktopUpdateKind): Promise<void> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  await call('install_update', { kind });
}

/** 隐藏主窗口到系统托盘（不退出应用），由托盘图标或菜单恢复 */
export async function desktopHideWindow(): Promise<void> {
  const call = invoke();
  if (call === null) return;
  await call('hide_main_window');
}

/** 同步原生托盘菜单与窗口标题到当前界面语言（英文界面不再显示中文原生文案） */
export async function desktopSetUiLanguage(language: 'zh' | 'en'): Promise<void> {
  const call = invoke();
  if (call === null) return;
  try {
    await call('set_ui_language', { language });
  } catch {
    /* 旧版桌面壳不认识该命令时忽略，界面主体仍可切换语言 */
  }
}

export interface LanShareInfo {
  url: string;
  localUrl: string;
  port: number;
}

/** 在系统临时目录创建并授权一个用于局域网分享的静态站点目录 */
export async function desktopCreateShareTempDir(): Promise<string> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const dir = await call<string>('create_share_temp_dir');
  return String(dir ?? '');
}

export async function desktopStartLanShare(root: string): Promise<LanShareInfo> {
  const call = invoke();
  if (call === null) throw new Error(t('当前不是桌面环境'));
  const raw = await call<unknown>('start_lan_share', { root });
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawUrl = record.url ?? record.url_url ?? record.urlUrl;
  const url = typeof rawUrl === 'string' ? rawUrl : '';
  const rawLocal = record.localUrl ?? record.local_url;
  const localUrl = typeof rawLocal === 'string' ? rawLocal : url;
  const port = typeof record.port === 'number' && Number.isFinite(record.port) ? record.port : 0;
  return { url, localUrl, port };
}

export async function desktopStopLanShare(): Promise<void> {
  const call = invoke();
  if (call === null) return;
  await call('stop_lan_share');
}
