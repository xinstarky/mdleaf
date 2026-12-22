import { addHistorySnapshot, type HistoryKind, historyKeyForTab } from './history.js';

export interface HistorySchedulerTab {
  id: string;
  path: string | null;
  contents: string;
}

export interface HistorySchedulerDeps {
  /** 编辑停顿多久后自动保存快照 */
  delayMs: number;
  getActiveTab(): { id: string; path: string | null } | undefined;
  getFallbackTab(): { id: string; path: string | null };
  getActiveContents(): string;
  getTabs(): readonly HistorySchedulerTab[];
  writeSnapshot?: (docKey: string, contents: string, kind: HistoryKind) => Promise<unknown>;
}

export interface HistoryScheduler {
  activeKey(): string;
  captureForActive(kind: HistoryKind): void;
  captureForTab(tab: HistorySchedulerTab, kind: HistoryKind): void;
  cancel(): void;
  schedule(): void;
  captureForExit(): Promise<void>;
}

/** 历史版本自动快照的定时与批量捕获，独立于编辑器主装配逻辑以便单测。 */
export function createHistoryScheduler(deps: HistorySchedulerDeps): HistoryScheduler {
  const writeSnapshot = deps.writeSnapshot ?? addHistorySnapshot;
  let timer = 0;

  function activeKey(): string {
    return historyKeyForTab(deps.getActiveTab() ?? deps.getFallbackTab());
  }

  function captureForActive(kind: HistoryKind): void {
    void writeSnapshot(activeKey(), deps.getActiveContents(), kind).catch(() => undefined);
  }

  function captureForTab(tab: HistorySchedulerTab, kind: HistoryKind): void {
    void writeSnapshot(historyKeyForTab(tab), tab.contents, kind).catch(() => undefined);
  }

  function cancel(): void {
    if (timer !== 0) {
      clearTimeout(timer);
      timer = 0;
    }
  }

  function schedule(): void {
    cancel();
    timer = window.setTimeout(() => {
      timer = 0;
      captureForActive('auto');
    }, deps.delayMs);
  }

  function captureForExit(): Promise<void> {
    cancel();
    const active = deps.getActiveTab();
    const activeId = active?.id;
    const activeContents = deps.getActiveContents();
    const jobs: Promise<unknown>[] = [];
    for (const tab of deps.getTabs()) {
      if (tab.id === activeId) {
        jobs.push(
          writeSnapshot(historyKeyForTab(tab), activeContents, 'auto').catch(() => undefined),
        );
      } else {
        jobs.push(
          writeSnapshot(historyKeyForTab(tab), tab.contents, 'auto').catch(() => undefined),
        );
      }
    }
    return Promise.allSettled(jobs).then(() => undefined);
  }

  return { activeKey, captureForActive, captureForTab, cancel, schedule, captureForExit };
}
