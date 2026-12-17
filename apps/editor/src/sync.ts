import type { BlockAnchor } from './anchors.js';
import type { EditorHandle } from './editor.js';

interface SyncTargets {
  editor: EditorHandle;
  /** 预览区真正的滚动容器（.preview-pane），不是内部的 #preview */
  preview: HTMLElement;
  /** 滚动容器顶部被固定工具栏占用的高度 */
  getViewportInset?: () => number;
  getAnchors: () => readonly BlockAnchor[];
  isEnabled: () => boolean;
}

export interface SyncHandle {
  /** 光标移动时让预览跟随当前块 */
  followCaret(): void;
  /** 编辑器滚动但光标未动时跟随首个可见块 */
  followScroll(): void;
  /** 预览滚动时把编辑器定位到对应位置 */
  previewToEditor(): void;
}

interface ResolvedAnchor {
  anchor: BlockAnchor;
  element: HTMLElement;
}

interface ControlPoint {
  /** 预览内容坐标（使该块顶部刚好位于可见区顶部的 scrollTop 值） */
  preview: number;
  /** 编辑器内容纵坐标（与 scrollTop 同一坐标系） */
  editor: number;
}

const LOCK_MS = 100;
/** 双向同步时对齐在双方可视区 15% 处，与光标跟随保持一致 */
const REFERENCE_FRACTION = 0.15;

function escapeId(id: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(id);
  return id.replace(/["\\]/gu, '\\$&');
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function interpolate(
  start: ControlPoint,
  end: ControlPoint,
  from: 'preview' | 'editor',
  value: number,
): number {
  const origin = start[from];
  const target = end[from];
  const ratio = target > origin ? clamp01((value - origin) / (target - origin)) : 0;
  return from === 'preview'
    ? start.editor + ratio * (end.editor - start.editor)
    : start.preview + ratio * (end.preview - start.preview);
}

/**
 * 顶层块区间 ↔ 预览元素的双向映射。
 * 以每个顶层块在两侧的起始坐标为控制点做分段线性映射：块内按像素比例连续插值，
 * 块边界处连续衔接，避免按行吸附或按块进度映射造成的速度突变与跳动。
 * 程序化滚动后按目标位置判定并短暂上锁，避免双向回环。
 */
export function createSync(targets: SyncTargets): SyncHandle {
  let previewLocked = false;
  let editorLocked = false;
  let expectedPreviewTop: number | null = null;
  let expectedEditorTop: number | null = null;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let editorTimer: ReturnType<typeof setTimeout> | undefined;

  let cachedAnchors: readonly BlockAnchor[] | null = null;
  let resolved: ResolvedAnchor[] = [];

  function holdPreviewLock(top: number): void {
    previewLocked = true;
    expectedPreviewTop = top;
    if (previewTimer !== undefined) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewLocked = false;
      expectedPreviewTop = null;
      previewTimer = undefined;
    }, LOCK_MS);
  }

  function holdEditorLock(top: number): void {
    editorLocked = true;
    expectedEditorTop = top;
    if (editorTimer !== undefined) clearTimeout(editorTimer);
    editorTimer = setTimeout(() => {
      editorLocked = false;
      expectedEditorTop = null;
      editorTimer = undefined;
    }, LOCK_MS);
  }

  function isSelfPreviewScroll(): boolean {
    if (!previewLocked) return false;
    if (
      expectedPreviewTop !== null &&
      Math.abs(targets.preview.scrollTop - expectedPreviewTop) <= 2
    ) {
      return true;
    }
    previewLocked = false;
    expectedPreviewTop = null;
    if (previewTimer !== undefined) {
      clearTimeout(previewTimer);
      previewTimer = undefined;
    }
    return false;
  }

  function isSelfEditorScroll(): boolean {
    if (!editorLocked) return false;
    if (
      expectedEditorTop !== null &&
      Math.abs(targets.editor.getScrollTop() - expectedEditorTop) <= 2
    ) {
      return true;
    }
    editorLocked = false;
    expectedEditorTop = null;
    if (editorTimer !== undefined) {
      clearTimeout(editorTimer);
      editorTimer = undefined;
    }
    return false;
  }

  function resolvedAnchors(): ResolvedAnchor[] {
    const anchors = targets.getAnchors();
    if (anchors === cachedAnchors) return resolved;
    cachedAnchors = anchors;
    resolved = [];
    for (const anchor of anchors) {
      const element = targets.preview.querySelector<HTMLElement>(`#${escapeId(anchor.id)}`);
      if (element !== null) resolved.push({ anchor, element });
    }
    return resolved;
  }

  function previewViewport(): { top: number; height: number } {
    const rect = targets.preview.getBoundingClientRect();
    const inset = Math.max(0, targets.getViewportInset?.() ?? 0);
    return {
      top: rect.top + inset,
      height: Math.max(1, rect.height - inset),
    };
  }

  function previewMaxScroll(): number {
    return Math.max(0, targets.preview.scrollHeight - targets.preview.clientHeight);
  }

  function editorMaxScroll(): number {
    return Math.max(0, targets.editor.getMaxScrollTop());
  }

  function editorViewportHeight(): number {
    return Math.max(1, targets.editor.getViewportHeight());
  }

  function previewPoint(entry: ResolvedAnchor, viewTop: number): number {
    const box = entry.element.getBoundingClientRect();
    return targets.preview.scrollTop + (box.top - viewTop);
  }

  function controlOf(entry: ResolvedAnchor, viewTop: number): ControlPoint {
    return {
      preview: previewPoint(entry, viewTop),
      editor: targets.editor.getOffsetTop(entry.anchor.offset),
    };
  }

  function bracket(
    entries: readonly ResolvedAnchor[],
    index: number,
    viewTop: number,
    previewHeight: number,
    previewMax: number,
    editorHeight: number,
    editorMax: number,
  ): { start: ControlPoint; end: ControlPoint } {
    const virtualBegin: ControlPoint = {
      preview: previewHeight * REFERENCE_FRACTION,
      editor: editorHeight * REFERENCE_FRACTION,
    };
    const virtualFinish: ControlPoint = {
      preview: previewMax + previewHeight * REFERENCE_FRACTION,
      editor: editorMax + editorHeight * REFERENCE_FRACTION,
    };
    if (index < 0) {
      return {
        start: virtualBegin,
        end: entries.length > 0 ? controlOf(entries[0]!, viewTop) : virtualFinish,
      };
    }
    if (index >= entries.length - 1) {
      return {
        start: controlOf(entries[index]!, viewTop),
        end: virtualFinish,
      };
    }
    return {
      start: controlOf(entries[index]!, viewTop),
      end: controlOf(entries[index + 1]!, viewTop),
    };
  }

  function scrollPreviewTo(top: number, max: number): void {
    const clamped = Math.min(max, Math.max(0, top));
    if (Math.abs(clamped - targets.preview.scrollTop) < 1) return;
    holdPreviewLock(clamped);
    targets.preview.scrollTo({ top: clamped, behavior: 'instant' });
  }

  function scrollEditorTo(top: number, max: number): void {
    const clamped = Math.min(max, Math.max(0, top));
    if (Math.abs(clamped - targets.editor.getScrollTop()) < 1) return;
    holdEditorLock(clamped);
    targets.editor.setScrollTop(clamped);
  }

  const editorToPreview = (): void => {
    if (!targets.isEnabled() || isSelfEditorScroll()) return;
    const entries = resolvedAnchors();
    if (entries.length === 0) return;
    const view = previewViewport();
    const previewMax = previewMaxScroll();
    const editorHeight = editorViewportHeight();
    const editorMax = editorMaxScroll();

    const editorScroll = targets.editor.getScrollTop();
    if (editorScroll <= 0) {
      scrollPreviewTo(0, previewMax);
      return;
    }
    if (editorMax > 0 && editorScroll >= editorMax) {
      scrollPreviewTo(previewMax, previewMax);
      return;
    }

    const editorY = editorScroll + editorHeight * REFERENCE_FRACTION;
    let low = 0;
    let high = entries.length - 1;
    let index = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const top = targets.editor.getOffsetTop(entries[mid]!.anchor.offset);
      if (top <= editorY) {
        index = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const { start, end } = bracket(
      entries,
      index,
      view.top,
      view.height,
      previewMax,
      editorHeight,
      editorMax,
    );
    const previewY = interpolate(start, end, 'editor', editorY);
    scrollPreviewTo(previewY - view.height * REFERENCE_FRACTION, previewMax);
  };

  const previewToEditor = (): void => {
    if (!targets.isEnabled() || isSelfPreviewScroll()) return;

    const entries = resolvedAnchors();
    if (entries.length === 0) return;
    const view = previewViewport();
    const previewMax = previewMaxScroll();
    const editorHeight = editorViewportHeight();
    const editorMax = editorMaxScroll();

    const previewScroll = targets.preview.scrollTop;
    if (previewScroll <= 0) {
      scrollEditorTo(0, editorMax);
      return;
    }
    if (previewMax > 0 && previewScroll >= previewMax) {
      scrollEditorTo(editorMax, editorMax);
      return;
    }

    const referenceY = view.top + view.height * REFERENCE_FRACTION;

    // 块按文档顺序垂直排列：二分找到最后一个顶部不高于参考线的块
    let low = 0;
    let high = entries.length - 1;
    let index = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const box = entries[mid]!.element.getBoundingClientRect();
      if (box.top <= referenceY) {
        index = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const { start, end } = bracket(
      entries,
      index,
      view.top,
      view.height,
      previewMax,
      editorHeight,
      editorMax,
    );
    const previewY = targets.preview.scrollTop + view.height * REFERENCE_FRACTION;
    const editorY = interpolate(start, end, 'preview', previewY);
    scrollEditorTo(editorY - editorHeight * REFERENCE_FRACTION, editorMax);
  };

  const followCaret = (): void => {
    if (!targets.isEnabled()) return;
    const entries = resolvedAnchors();
    if (entries.length === 0) return;
    const cursorOffset = targets.editor.getCursor();
    let low = 0;
    let high = entries.length - 1;
    let index = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (entries[mid]!.anchor.offset <= cursorOffset) {
        index = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const entry = entries[index]!;
    const view = previewViewport();
    const box = entry.element.getBoundingClientRect();
    const span = Math.max(1, entry.anchor.end - entry.anchor.offset);
    const progress = clamp01((cursorOffset - entry.anchor.offset) / span);
    const cursorY = targets.preview.scrollTop + (box.top - view.top) + progress * box.height;
    const previewMax = previewMaxScroll();
    const top = Math.min(previewMax, Math.max(0, cursorY - view.height * REFERENCE_FRACTION));
    if (Math.abs(top - targets.preview.scrollTop) < 1) return;
    holdPreviewLock(top);
    targets.preview.scrollTo({ top, behavior: 'instant' });
  };

  return {
    followCaret,
    followScroll: editorToPreview,
    previewToEditor,
  };
}
