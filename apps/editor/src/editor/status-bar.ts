import { t } from '../shared/i18n.js';
import { countStats, countTaskProgress, eolKind, formatNumber } from './stats.js';

interface SaveStateSnapshot {
  saving: boolean;
  dirty: boolean;
  persisted: boolean;
}

export interface StatusBarOptions {
  stats: HTMLElement;
  eol: HTMLElement;
  cursor: HTMLElement;
  saveState: HTMLElement;
  dirtyDot: HTMLElement;
  emptyEditor: HTMLElement;
  emptyPreview: HTMLElement;
  getSelectedText: () => string;
  getLineCol: (offset: number) => { line: number; column: number };
  getSaveState: () => SaveStateSnapshot;
  getFileName: () => string;
  getWritingGoal?: (() => number) | undefined;
  onCursor?: ((offset: number) => void) | undefined;
}

export interface StatusBar {
  updateStats(value: string): void;
  applySelectionStats(): void;
  updateEol(value: string): void;
  updateCursor(offset: number): void;
  updateEmpty(value: string): void;
  updateSaveState(): void;
}

/** 底部状态栏：字数、换行、光标位置与保存状态。 */
export function createStatusBar(options: StatusBarOptions): StatusBar {
  let documentStats = '';

  function applySelectionStats(): void {
    const selected = options.getSelectedText();
    if (selected.length === 0) {
      options.stats.textContent = documentStats;
      return;
    }
    const stats = countStats(selected);
    options.stats.textContent = t('已选 {words} 字 · {chars} 字符 · {lines} 行', {
      words: formatNumber(stats.words),
      chars: formatNumber(stats.chars),
      lines: formatNumber(stats.lines),
    });
  }

  function updateStats(value: string): void {
    const stats = countStats(value);
    const minutes = Math.max(1, Math.round(stats.words / 300));
    let summary = t('{words} 字 · {chars} 字符 · {lines} 行 · 约 {minutes} 分钟', {
      words: formatNumber(stats.words),
      chars: formatNumber(stats.chars),
      lines: formatNumber(stats.lines),
      minutes,
    });
    const tasks = countTaskProgress(value);
    if (tasks.total > 0) {
      summary += ` · ${t('任务 {done}/{total}', { done: tasks.done, total: tasks.total })}`;
    }
    const goal = options.getWritingGoal?.() ?? 0;
    if (goal > 0) {
      const percent = Math.min(100, Math.round((stats.words / goal) * 100));
      summary += ` · ${t('目标 {percent}%', { percent })}`;
      options.stats.title = t('写作目标：{words}/{goal} 字', {
        words: stats.words,
        goal,
      });
    } else {
      options.stats.removeAttribute('title');
    }
    documentStats = summary;
    applySelectionStats();
  }

  function updateEol(value: string): void {
    const kind = eolKind(value);
    options.eol.textContent = kind;
    options.eol.title = t('行尾符：{kind}', { kind });
  }

  function updateCursor(offset: number): void {
    const { line, column } = options.getLineCol(offset);
    options.cursor.textContent = t('行 {line}，列 {column}', { line, column });
    options.onCursor?.(offset);
  }

  function updateEmpty(value: string): void {
    options.emptyEditor.hidden = value.length > 0;
    options.emptyPreview.hidden = value.trim().length > 0;
  }

  function updateSaveState(): void {
    const { saving, dirty, persisted } = options.getSaveState();
    const state = saving ? 'saving' : dirty ? 'dirty' : persisted ? 'saved' : 'unsaved';
    options.saveState.textContent =
      state === 'saving' ? t('保存中…') : state === 'saved' ? t('已保存') : t('未保存');
    options.saveState.dataset.state = state;
    options.saveState.title =
      state === 'saving'
        ? t('正在保存…')
        : state === 'dirty'
          ? t('有未保存的修改，点击保存 (Ctrl+S)')
          : state === 'saved'
            ? t('已保存到文件 (Ctrl+S)')
            : t('尚未保存到文件，点击保存 (Ctrl+S)');
    options.dirtyDot.hidden = !dirty;
    document.title = `${t(options.getFileName())}${dirty ? ' •' : ''} — Mdleaf`;
  }

  return {
    updateStats,
    applySelectionStats,
    updateEol,
    updateCursor,
    updateEmpty,
    updateSaveState,
  };
}
