import { desktopOpen, desktopRead, inDesktop } from '../app/bridge.js';
import { addRecent, type RecentFile, sampleDocument } from '../app/state.js';
import type { DocTemplate } from '../editor/doc-templates.js';
import { recentList } from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import type { ExternalFileWatch } from './external-file-watch.js';
import { renderRecentList } from './recent-view.js';
import type { WorkspaceController } from './workspace.js';

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function templateDocumentBaseName(title: string, templateName: string): string {
  const raw = title.trim() || templateName;
  return (
    raw
      .trim()
      .replace(/[\\/:*?"<>|\s]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 60) || '未命名'
  );
}

export interface WorkspaceFileFlowDeps {
  requireLicense(): boolean;
  closePopovers(): void;
  showDocument(
    name: string,
    contents: string,
    path: string | null,
    handle: FileSystemFileHandle | null,
    persisted?: boolean,
  ): Promise<void>;
  getCurrentPath(): string | null;
  getExternalWatch(): Pick<ExternalFileWatch, 'noteSaved'> | null;
  getWorkspaceController(): Pick<WorkspaceController, 'setActiveFile'> | null;
  getRecentFiles(): RecentFile[];
  setRecentFiles(files: RecentFile[]): void;
}

export interface WorkspaceFileFlow {
  newFile(): Promise<void>;
  createDocumentFromTemplate(template: DocTemplate, content: string, title: string): void;
  loadSample(): Promise<void>;
  saveFilePicker():
    | ((options?: {
        suggestedName?: string;
        types?: { description?: string; accept: Record<string, string[]> }[];
      }) => Promise<FileSystemFileHandle>)
    | null;
  writeHandle(handle: FileSystemFileHandle, contents: string): Promise<void>;
  openDroppedFile(file: File): Promise<void>;
  openFile(): Promise<void>;
  openPath(path: string): Promise<void>;
  rememberRecent(path: string, name: string): void;
}

export function createWorkspaceFileFlow(deps: WorkspaceFileFlowDeps): WorkspaceFileFlow {
  async function newFile(): Promise<void> {
    if (!deps.requireLicense()) return;
    deps.closePopovers();
    await deps.showDocument('未命名.md', '', null, null);
  }

  function createDocumentFromTemplate(template: DocTemplate, content: string, title: string): void {
    if (!deps.requireLicense()) return;
    const fileName = `${templateDocumentBaseName(title, template.name)}.md`;
    void deps.showDocument(fileName, content, null, null, false).then(() => {
      toast(t('已根据模板新建文档'), 'success');
    });
  }

  async function loadSample(): Promise<void> {
    if (!deps.requireLicense()) return;
    await deps.showDocument('未命名.md', sampleDocument(), null, null);
    toast(t('已载入示例文档'), 'success');
  }

  function openFilePicker():
    | ((options?: {
        multiple?: boolean;
        types?: { description?: string; accept: Record<string, string[]> }[];
      }) => Promise<FileSystemFileHandle[]>)
    | null {
    const picker = (
      window as unknown as {
        showOpenFilePicker?: (options?: {
          multiple?: boolean;
          types?: { description?: string; accept: Record<string, string[]> }[];
        }) => Promise<FileSystemFileHandle[]>;
      }
    ).showOpenFilePicker;
    return typeof picker === 'function' ? picker.bind(window) : null;
  }

  function saveFilePicker():
    | ((options?: {
        suggestedName?: string;
        types?: { description?: string; accept: Record<string, string[]> }[];
      }) => Promise<FileSystemFileHandle>)
    | null {
    const picker = (
      window as unknown as {
        showSaveFilePicker?: (options?: {
          suggestedName?: string;
          types?: { description?: string; accept: Record<string, string[]> }[];
        }) => Promise<FileSystemFileHandle>;
      }
    ).showSaveFilePicker;
    return typeof picker === 'function' ? picker.bind(window) : null;
  }

  async function writeHandle(handle: FileSystemFileHandle, contents: string): Promise<void> {
    const writable = await handle.createWritable();
    await writable.write(contents);
    await writable.close();
  }

  async function openBrowserFile(): Promise<void> {
    const picker = openFilePicker();
    if (picker !== null) {
      const handles = await picker({
        multiple: false,
        types: [
          {
            description: 'Markdown',
            accept: {
              'text/markdown': ['.md', '.markdown', '.mdx'],
              'text/plain': ['.txt'],
            },
          },
        ],
      });
      const handle = handles[0];
      if (handle === undefined) return;
      const file = await handle.getFile();
      const contents = await file.text();
      await deps.showDocument(handle.name, contents, null, handle);
      toast(t('已打开 {name}', { name: handle.name }), 'success');
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,.markdown,.mdx,.txt,text/markdown,text/plain';
    const file = await new Promise<File | null>((resolve) => {
      input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
      input.addEventListener('cancel', () => resolve(null), { once: true });
      input.click();
    });
    input.remove();
    if (file === null) return;
    const contents = await file.text();
    await deps.showDocument(file.name, contents, null, null, true);
    toast(t('已打开 {name}', { name: file.name }), 'success');
  }

  async function openDroppedFile(file: File): Promise<void> {
    try {
      const contents = await file.text();
      await deps.showDocument(file.name, contents, null, null, true);
      toast(t('已打开 {name}', { name: file.name }), 'success');
    } catch (error) {
      toast(t('打开失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function openFile(): Promise<void> {
    deps.closePopovers();
    try {
      if (inDesktop()) {
        const file = await desktopOpen();
        if (file === null) return;
        await deps.showDocument(file.name, file.contents, file.path, null);
        const nextRecent = addRecent({ path: file.path, name: file.name });
        deps.setRecentFiles(nextRecent);
        renderRecentList(recentList, nextRecent, inDesktop());
        toast(t('已打开 {name}', { name: file.name }), 'success');
      } else {
        await openBrowserFile();
      }
    } catch (error) {
      if (isAbort(error)) return;
      toast(t('打开失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function openPath(path: string): Promise<void> {
    if (!inDesktop()) {
      toast(t('浏览器模式无法按路径重新打开文件'), 'warning');
      return;
    }
    try {
      const file = await desktopRead(path);
      await deps.showDocument(file.name, file.contents, file.path, null);
      const currentPath = deps.getCurrentPath();
      if (inDesktop() && currentPath !== null) void deps.getExternalWatch()?.noteSaved(currentPath);
      deps.getWorkspaceController()?.setActiveFile(file.path);
      const nextRecent = addRecent({ path: file.path, name: file.name });
      deps.setRecentFiles(nextRecent);
      renderRecentList(recentList, nextRecent, inDesktop());
      toast(t('已打开 {name}', { name: file.name }), 'success');
    } catch (error) {
      toast(t('打开失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  function rememberRecent(path: string, name: string): void {
    if (!inDesktop()) return;
    const nextRecent = addRecent({ path, name });
    deps.setRecentFiles(nextRecent);
    renderRecentList(recentList, nextRecent, inDesktop());
  }

  return {
    newFile,
    createDocumentFromTemplate,
    loadSample,
    saveFilePicker,
    writeHandle,
    openDroppedFile,
    openFile,
    openPath,
    rememberRecent,
  };
}
