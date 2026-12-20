export interface AutosaveControllerOptions {
  readonly delayMs: number;
  readonly retryMs: number;
  readonly isLocked: () => boolean;
  readonly isEnabled: () => boolean;
  readonly isDirty: () => boolean;
  readonly isSaving: () => boolean;
  readonly canSave: () => boolean;
  readonly save: (silent: boolean) => Promise<boolean>;
}

export interface AutosaveController {
  schedule(delayMs?: number): void;
  cancel(): void;
  hasPending(): boolean;
  flush(): Promise<void>;
}

export function createAutosaveController(options: AutosaveControllerOptions): AutosaveController {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clear = (): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  };

  const schedule = (delayMs: number = options.delayMs): void => {
    if (options.isLocked()) {
      clear();
      return;
    }
    if (!options.isEnabled() || !options.isDirty() || !options.canSave()) return;
    clear();
    timer = setTimeout(() => {
      timer = undefined;
      if (options.isLocked()) return;
      if (options.isSaving()) {
        schedule(options.retryMs);
        return;
      }
      void options.save(true).catch(() => false);
    }, delayMs);
  };

  return {
    schedule,
    cancel: clear,
    hasPending: () => timer !== undefined,
    async flush(): Promise<void> {
      while (timer !== undefined) {
        clear();
        if (
          options.isLocked() ||
          !options.isEnabled() ||
          !options.isDirty() ||
          !options.canSave()
        ) {
          return;
        }
        const saved = await options.save(true);
        if (!saved) return;
      }
    },
  };
}
