export interface SessionSchedulerDeps<TSnapshot> {
  delayMs: number;
  snapshot(): TSnapshot;
  handles(): Record<string, FileSystemFileHandle>;
  save(snapshot: TSnapshot, handles: Record<string, FileSystemFileHandle>): Promise<boolean>;
  onFailure(): void;
}

export interface SessionScheduler {
  schedule(): void;
  cancel(): void;
}

/** 会话自动保存的防抖调度：写入失败只提示一次，取消后不再触发。 */
export function createSessionScheduler<TSnapshot>(
  deps: SessionSchedulerDeps<TSnapshot>,
): SessionScheduler {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failureReported = false;

  function cancel(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function schedule(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      const snapshot = deps.snapshot();
      const handles = deps.handles();
      void deps.save(snapshot, handles).then((saved) => {
        if (saved || failureReported) return;
        failureReported = true;
        deps.onFailure();
      });
    }, deps.delayMs);
  }

  return { schedule, cancel };
}
