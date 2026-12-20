import type { FileStamp } from '../app/bridge.js';
import { t } from '../shared/i18n.js';

export interface ExternalFileWatchOptions {
  intervalMs?: number;
  getActiveFile: () => { path: string; dirty: boolean } | null;
  readStamp: (path: string) => Promise<FileStamp | null>;
  readContents: (path: string) => Promise<string>;
  onReload: (path: string, contents: string) => void;
  notify?: (message: string, kind?: 'info' | 'warning') => void;
  /** 如 document.hidden；为真时跳过本轮检查 */
  isPaused?: () => boolean;
}

export interface ExternalFileWatch {
  start(): void;
  stop(): void;
  check(): Promise<void>;
  /** 应用内打开/保存后刷新基线（记下当前 stamp） */
  noteSaved(path: string): Promise<void>;
  forget(path: string): void;
}

function sameStamp(left: FileStamp, right: FileStamp): boolean {
  return left.modifiedMs === right.modifiedMs && left.size === right.size;
}

function stampKey(stamp: FileStamp): string {
  return `${stamp.modifiedMs}:${stamp.size}`;
}

/** 轮询外部文件变化：非脏时自动重载，脏时只提示一次，不覆盖未保存内容。 */
export function createExternalFileWatch(options: ExternalFileWatchOptions): ExternalFileWatch {
  const intervalMs = options.intervalMs ?? 3000;
  const baseline = new Map<string, FileStamp | null>();
  /** 已经提示过的「外部修改但当前有未保存修改」的 stamp 键 */
  const warnedDirtyStamp = new Map<string, string>();
  /** 已经提示过的「文件缺失」路径 */
  const reportedMissing = new Set<string>();
  let checking = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const onFocus = (): void => {
    void check();
  };

  async function check(): Promise<void> {
    if (checking) return;
    if (options.isPaused?.() === true) return;
    checking = true;
    try {
      const active = options.getActiveFile();
      if (active === null) return;
      const { path, dirty } = active;
      let stamp: FileStamp | null;
      try {
        stamp = await options.readStamp(path);
      } catch {
        stamp = null;
      }

      if (stamp === null) {
        if (!baseline.has(path)) {
          baseline.set(path, null);
          return;
        }
        if (baseline.get(path) === null) return;
        if (!reportedMissing.has(path)) {
          reportedMissing.add(path);
          options.notify?.(t('当前文件已在外部被删除或移动'), 'warning');
        }
        return;
      }

      reportedMissing.delete(path);
      if (!baseline.has(path)) {
        baseline.set(path, stamp);
        return;
      }
      const previous = baseline.get(path);
      if (previous === null || previous === undefined) {
        baseline.set(path, stamp);
        return;
      }
      if (sameStamp(previous, stamp)) return;

      if (!dirty) {
        let contents: string;
        try {
          contents = await options.readContents(path);
        } catch {
          // 读取失败时保留旧基线，下轮再试
          return;
        }
        baseline.set(path, stamp);
        warnedDirtyStamp.delete(path);
        options.onReload(path, contents);
        options.notify?.(t('检测到文件外部修改，已自动重新载入'), 'info');
        return;
      }

      const key = stampKey(stamp);
      if (warnedDirtyStamp.get(path) !== key) {
        warnedDirtyStamp.set(path, key);
        options.notify?.(t('文件已在外部被修改，当前有未保存的修改'), 'warning');
      }
    } finally {
      checking = false;
    }
  }

  async function noteSaved(path: string): Promise<void> {
    let stamp: FileStamp | null;
    try {
      stamp = await options.readStamp(path);
    } catch {
      return;
    }
    baseline.set(path, stamp);
    warnedDirtyStamp.delete(path);
    reportedMissing.delete(path);
  }

  function forget(path: string): void {
    baseline.delete(path);
    warnedDirtyStamp.delete(path);
    reportedMissing.delete(path);
  }

  function start(): void {
    if (timer !== null) return;
    timer = setInterval(() => {
      void check();
    }, intervalMs);
    window.addEventListener('focus', onFocus);
  }

  function stop(): void {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    window.removeEventListener('focus', onFocus);
  }

  return { start, stop, check, noteSaved, forget };
}
