import type { BlockAnchor } from '../editor/anchors.js';
import type { EditorHandle } from '../editor/editor.js';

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
  /** 当前预览滚动是否由编辑器同步或平滑跟随驱动（而不是用户直接滚动） */
  isPreviewScrollDriven(): boolean;
  /** 预览可视区参考线对应的源码偏移；预览不可见或没有锚点时返回 null */
  previewOffsetAtReference(): number | null;
  /** 把给定源码偏移滚动到预览的可视区（默认对齐到 15% 参考线） */
  scrollPreviewToOffset(offset: number, alignmentFraction?: number): void;
  /** 把给定源码偏移滚动到编辑器的可视区（默认对齐到 15% 参考线） */
  scrollEditorToOffset(offset: number, alignmentFraction?: number): void;
  /** 取消尚未完成的平滑跟随（切换视图、标签页或用户接管预览滚动时调用） */
  cancelFollow(): void;
}

interface ResolvedAnchor {
  anchor: BlockAnchor;
  element: HTMLElement;
}

const LOCK_MS = 100;
/** 双向同步时对齐在双方可视区 15% 处，与光标跟随保持一致 */
export const REFERENCE_FRACTION = 0.15;
/** 单帧预览跟随最多滚动的可视区比例 / 最小像素：目录、图片等高块不会让预览瞬移 */
const MAX_FOLLOW_STEP_FRACTION = 0.12;
const MIN_FOLLOW_STEP_PX = 48;

function escapeId(id: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(id);
  return id.replace(/["\\]/gu, '\\$&');
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

interface ControlPoint {
  /** 源码侧内容坐标（含文档内边距，与 editor.getOffsetTop 一致） */
  editor: number;
  /** 预览侧内容坐标（相对可视区顶部，不受当前 scrollTop 影响） */
  preview: number;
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
 * 编辑器与预览的滚动同步。
 * 在顶层块锚点之间做分段线性映射，使两侧对应内容对齐在同一参考线；
 * 锚点间距按渲染后的真实尺寸换算，因此预览可能随版式略微快进或慢进。
 * 目标位移超过单帧步长时逐帧平滑跟随，避免目录、脚注等高块造成瞬移；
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

  let followFrame = 0;
  let followTarget: number | null = null;
  let followAnimating = false;

  function cancelFollow(): void {
    if (followFrame !== 0) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(followFrame);
      followFrame = 0;
    }
    followTarget = null;
    followAnimating = false;
  }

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
    // 平滑跟随过程中只有落在动画预期步长位置上的滚动才算自身滚动；
    // 用户在中途把预览滚到别处时必须交还滚动控制权。
    if (followAnimating) {
      return (
        expectedPreviewTop !== null && Math.abs(targets.preview.scrollTop - expectedPreviewTop) <= 2
      );
    }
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
      // 零长度块（例如被插件移到末尾的脚注定义）与上一块共享同一行起点，不能作为控制点
      if (anchor.end <= anchor.offset) continue;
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

  /** 视图切换到仅编辑模式时预览区被隐藏，布局尺寸为 0，此时不能参与滚动计算 */
  function previewVisible(): boolean {
    const rect = targets.preview.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function editorVisible(): boolean {
    return targets.editor.getViewportHeight() > 0;
  }

  function editorMaxScroll(): number {
    return Math.max(0, targets.editor.getMaxScrollTop());
  }

  function editorViewportHeight(): number {
    return Math.max(1, targets.editor.getViewportHeight());
  }

  function previewContentTop(entry: ResolvedAnchor, view: { top: number; height: number }): number {
    const box = entry.element.getBoundingClientRect();
    return targets.preview.scrollTop + (box.top - view.top);
  }

  function controlOf(entry: ResolvedAnchor, view: { top: number; height: number }): ControlPoint {
    return {
      editor: targets.editor.getOffsetTop(entry.anchor.offset),
      preview: previewContentTop(entry, view),
    };
  }

  /**
   * 只保留滚动范围内有效的锚点：顶部位于参考线上方的块、底部超出最大滚动范围
   * 的块（如文档末尾追加的脚注区）不能作为控制点，改由首尾虚拟控制点衔接。
   */
  function validControlRange(
    entries: readonly ResolvedAnchor[],
    view: { top: number; height: number },
    previewMax: number,
    editorMax: number,
  ): { start: number; end: number } {
    const editorRef = editorViewportHeight() * REFERENCE_FRACTION;
    const previewRef = view.height * REFERENCE_FRACTION;
    const isValid = (point: ControlPoint): boolean => {
      const editor = point.editor - editorRef;
      const preview = point.preview - previewRef;
      return (
        editor > 0.5 && preview > 0.5 && editor < editorMax - 0.5 && preview < previewMax - 0.5
      );
    };
    let start = 0;
    let end = entries.length - 1;
    while (start <= end && !isValid(controlOf(entries[start]!, view))) start += 1;
    while (end >= start && !isValid(controlOf(entries[end]!, view))) end -= 1;
    return { start, end };
  }

  function bracketControl(
    entries: readonly ResolvedAnchor[],
    index: number,
    range: { start: number; end: number },
    view: { top: number; height: number },
    previewMax: number,
    editorMax: number,
  ): { start: ControlPoint; end: ControlPoint } {
    const editorRef = editorViewportHeight() * REFERENCE_FRACTION;
    const previewRef = view.height * REFERENCE_FRACTION;
    const virtualBegin: ControlPoint = { editor: editorRef, preview: previewRef };
    const virtualFinish: ControlPoint = {
      editor: editorMax + editorRef,
      preview: previewMax + previewRef,
    };
    if (range.start > range.end) return { start: virtualBegin, end: virtualFinish };
    const first = controlOf(entries[range.start]!, view);
    const last = controlOf(entries[range.end]!, view);
    if (index < range.start) return { start: virtualBegin, end: first };
    if (index >= range.end) return { start: last, end: virtualFinish };
    const start = controlOf(entries[index]!, view);
    const end = controlOf(entries[index + 1]!, view);
    if (end.editor <= start.editor || end.preview <= start.preview) {
      return { start, end: virtualFinish };
    }
    return { start, end };
  }

  function scrollPreviewTo(top: number, max: number): void {
    cancelFollow();
    const clamped = Math.min(max, Math.max(0, top));
    if (Math.abs(clamped - targets.preview.scrollTop) < 1) return;
    holdPreviewLock(clamped);
    targets.preview.scrollTo({ top: clamped, behavior: 'instant' });
  }

  function maxFollowStep(): number {
    return Math.max(MIN_FOLLOW_STEP_PX, previewViewport().height * MAX_FOLLOW_STEP_FRACTION);
  }

  /**
   * 编辑器驱动的预览跟随。小幅移动直接落位；跨越目录、大图等高块时
   * 目标位置与当前差距很大，改为逐帧平滑滚动，避免预览一帧内瞬间跳到底。
   */
  function followPreviewTo(top: number, max: number): void {
    const clamped = Math.min(max, Math.max(0, top));
    const current = targets.preview.scrollTop;
    if (
      typeof requestAnimationFrame !== 'function' ||
      Math.abs(clamped - current) <= maxFollowStep()
    ) {
      scrollPreviewTo(clamped, max);
      return;
    }
    followTarget = clamped;
    followAnimating = true;
    if (followFrame === 0) followFrame = requestAnimationFrame(stepFollowAnimation);
  }

  function stepFollowAnimation(): void {
    followFrame = 0;
    if (!followAnimating || followTarget === null) return;
    if (!previewVisible()) {
      cancelFollow();
      return;
    }
    const max = previewMaxScroll();
    const target = Math.min(max, Math.max(0, followTarget));
    const current = targets.preview.scrollTop;
    const remaining = target - current;
    if (Math.abs(remaining) < 0.5) {
      holdPreviewLock(target);
      cancelFollow();
      return;
    }
    if (Math.abs(remaining) <= maxFollowStep()) {
      scrollPreviewTo(target, max);
      return;
    }
    const next = current + Math.sign(remaining) * maxFollowStep();
    holdPreviewLock(next);
    targets.preview.scrollTo({ top: next, behavior: 'instant' });
    followFrame = requestAnimationFrame(stepFollowAnimation);
  }

  function scrollEditorTo(top: number, max: number): void {
    const clamped = Math.min(max, Math.max(0, top));
    if (Math.abs(clamped - targets.editor.getScrollTop()) < 1) return;
    holdEditorLock(clamped);
    targets.editor.setScrollTop(clamped);
  }

  const editorToPreview = (): void => {
    if (!targets.isEnabled() || isSelfEditorScroll()) return;
    if (!previewVisible() || !editorVisible()) return;
    const entries = resolvedAnchors();
    if (entries.length === 0) return;
    const view = previewViewport();
    const previewMax = previewMaxScroll();
    const editorMax = editorMaxScroll();
    const editorRef = editorViewportHeight() * REFERENCE_FRACTION;
    const previewRef = view.height * REFERENCE_FRACTION;
    const editorScroll = targets.editor.getScrollTop();
    if (editorMax <= 0) {
      followPreviewTo(0, previewMax);
      return;
    }
    if (editorScroll <= 0) {
      followPreviewTo(0, previewMax);
      return;
    }
    if (editorScroll >= editorMax) {
      followPreviewTo(previewMax, previewMax);
      return;
    }

    const editorY = editorScroll + editorRef;
    const range = validControlRange(entries, view, previewMax, editorMax);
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
    const { start, end } = bracketControl(entries, index, range, view, previewMax, editorMax);
    const previewY = interpolate(start, end, 'editor', editorY);
    followPreviewTo(previewY - previewRef, previewMax);
  };

  const previewToEditor = (): void => {
    if (!targets.isEnabled() || isSelfPreviewScroll()) return;
    if (!previewVisible() || !editorVisible()) return;
    const entries = resolvedAnchors();
    if (entries.length === 0) return;
    const view = previewViewport();
    const previewMax = previewMaxScroll();
    const editorMax = editorMaxScroll();
    const editorRef = editorViewportHeight() * REFERENCE_FRACTION;
    const previewRef = view.height * REFERENCE_FRACTION;
    const previewScroll = targets.preview.scrollTop;
    if (previewScroll <= 0 || previewMax <= 0) {
      scrollEditorTo(0, editorMax);
      return;
    }
    if (previewScroll >= previewMax) {
      scrollEditorTo(editorMax, editorMax);
      return;
    }

    const previewY = previewScroll + previewRef;
    const referenceY = view.top + previewRef;
    const range = validControlRange(entries, view, previewMax, editorMax);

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
    const { start, end } = bracketControl(entries, index, range, view, previewMax, editorMax);
    const editorY = interpolate(start, end, 'preview', previewY);
    scrollEditorTo(editorY - editorRef, editorMax);
  };

  const followCaret = (): void => {
    if (!targets.isEnabled()) return;
    if (!previewVisible()) return;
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
    followPreviewTo(top, previewMax);
  };

  const previewOffsetAtReference = (): number | null => {
    if (!previewVisible()) return null;
    const entries = resolvedAnchors();
    if (entries.length === 0) return null;
    const view = previewViewport();
    const referenceY = view.top + view.height * REFERENCE_FRACTION;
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
    if (index < 0) return entries[0]!.anchor.offset;
    const entry = entries[index]!;
    const box = entry.element.getBoundingClientRect();
    const progress = clamp01((referenceY - box.top) / Math.max(1, box.height));
    return entry.anchor.offset + progress * Math.max(1, entry.anchor.end - entry.anchor.offset);
  };

  const scrollPreviewToOffset = (
    offset: number,
    alignmentFraction: number = REFERENCE_FRACTION,
  ): void => {
    if (!previewVisible()) return;
    const entries = resolvedAnchors();
    if (entries.length === 0) return;
    const view = previewViewport();
    let low = 0;
    let high = entries.length - 1;
    let index = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (entries[mid]!.anchor.offset <= offset) {
        index = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const entry = entries[index]!;
    const span = Math.max(1, entry.anchor.end - entry.anchor.offset);
    const progress = clamp01((offset - entry.anchor.offset) / span);
    const box = entry.element.getBoundingClientRect();
    const point = targets.preview.scrollTop + (box.top - view.top) + progress * box.height;
    scrollPreviewTo(point - view.height * alignmentFraction, previewMaxScroll());
  };

  const scrollEditorToOffset = (
    offset: number,
    alignmentFraction: number = REFERENCE_FRACTION,
  ): void => {
    if (!editorVisible()) return;
    const target = targets.editor.getOffsetTop(offset) - editorViewportHeight() * alignmentFraction;
    scrollEditorTo(target, editorMaxScroll());
  };

  return {
    followCaret,
    followScroll: editorToPreview,
    previewToEditor,
    isPreviewScrollDriven: isSelfPreviewScroll,
    previewOffsetAtReference,
    scrollPreviewToOffset,
    scrollEditorToOffset,
    cancelFollow,
  };
}
