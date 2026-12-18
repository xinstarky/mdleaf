const DEFAULT_SIDEBAR_WIDTH = 252;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 480;
const MAX_VIEWPORT_RATIO = 0.4;

/** 按视口宽度计算侧栏最大宽度：不超过 480px，也不超过视口约 40%，且不低于最小宽度。 */
export function sidebarMaxWidth(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return MAX_SIDEBAR_WIDTH;
  const ratioMax = Math.round(viewportWidth * MAX_VIEWPORT_RATIO);
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, ratioMax));
}

export function clampSidebarWidth(width: number, min: number, max: number): number {
  const lower = Number.isFinite(min) ? min : MIN_SIDEBAR_WIDTH;
  const upper = Number.isFinite(max) ? Math.max(lower, max) : MAX_SIDEBAR_WIDTH;
  const value = Number.isFinite(width) ? width : lower;
  return Math.round(Math.min(upper, Math.max(lower, value)));
}

export interface SidebarResizeOptions {
  handle: HTMLElement;
  getWidth: () => number;
  setWidth: (width: number) => void;
  getMin?: () => number;
  getMax?: () => number;
  onCommit: () => void;
  defaultWidth?: number;
}

export interface SidebarResizeController {
  clamp: (width: number) => number;
  syncBounds: () => void;
  syncAria: () => void;
}

/** 左侧栏分隔条的拖动调宽、双击复位与键盘调整。 */
export function createSidebarResize(options: SidebarResizeOptions): SidebarResizeController {
  const { handle, getWidth, setWidth, onCommit } = options;
  const defaultWidth = options.defaultWidth ?? DEFAULT_SIDEBAR_WIDTH;
  const getMin = options.getMin ?? ((): number => MIN_SIDEBAR_WIDTH);
  const getMax = options.getMax ?? ((): number => sidebarMaxWidth(window.innerWidth));
  let dragStart: { pointerId: number; startX: number; startWidth: number } | null = null;

  function clamp(width: number): number {
    return clampSidebarWidth(width, getMin(), getMax());
  }

  function syncAria(): void {
    const min = getMin();
    const max = Math.max(min, getMax());
    handle.setAttribute('aria-valuenow', String(clamp(getWidth())));
    handle.setAttribute('aria-valuemin', String(min));
    handle.setAttribute('aria-valuemax', String(max));
  }

  function applyWidth(width: number): void {
    setWidth(clamp(width));
    syncAria();
  }

  function syncBounds(): void {
    const current = clamp(getWidth());
    if (current !== getWidth()) applyWidth(current);
    else syncAria();
  }

  function onPointerMove(event: PointerEvent): void {
    if (dragStart === null) return;
    event.preventDefault();
    applyWidth(dragStart.startWidth + (event.clientX - dragStart.startX));
  }

  function endDrag(): void {
    if (dragStart === null) return;
    const { pointerId } = dragStart;
    dragStart = null;
    document.body.classList.remove('sidebar-resizing');
    try {
      handle.releasePointerCapture(pointerId);
    } catch {
      /* 忽略未捕获指针的实现 */
    }
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    onCommit();
  }

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragStart = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: clamp(getWidth()),
    };
    document.body.classList.add('sidebar-resizing');
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* 忽略未支持指针捕获的实现 */
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  });

  handle.addEventListener('dblclick', () => {
    applyWidth(defaultWidth);
    onCommit();
  });

  handle.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 48 : 16;
    const current = clamp(getWidth());
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = current - step;
        break;
      case 'ArrowRight':
        next = current + step;
        break;
      case 'Home':
        next = getMin();
        break;
      case 'End':
        next = getMax();
        break;
      default:
        return;
    }
    event.preventDefault();
    applyWidth(next);
    onCommit();
  });

  syncAria();

  return { clamp, syncBounds, syncAria };
}
