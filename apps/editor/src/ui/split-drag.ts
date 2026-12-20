const MIN_RATIO = 0.2;
const MAX_RATIO = 0.8;

function clamp(value: number): number {
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, value));
}

export interface SplitDragOptions {
  divider: HTMLElement;
  panes: HTMLElement;
  getRatio: () => number;
  setRatio: (ratio: number) => void;
  onCommit: () => void;
}

/** 分栏分隔条的鼠标拖动、双击复位与键盘调整。 */
export function createSplitDrag(options: SplitDragOptions): void {
  const { divider, panes, getRatio, setRatio, onCommit } = options;
  let dragging = false;

  divider.addEventListener('pointerdown', (event) => {
    dragging = true;
    document.body.classList.add('resizing');
    try {
      divider.setPointerCapture(event.pointerId);
    } catch {
      /* 忽略 */
    }
    event.preventDefault();
  });

  divider.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const rect = panes.getBoundingClientRect();
    const vertical = window.matchMedia('(max-width: 820px)').matches;
    const ratio = vertical
      ? (event.clientY - rect.top) / Math.max(1, rect.height)
      : (event.clientX - rect.left) / Math.max(1, rect.width);
    setRatio(clamp(ratio));
  });

  function endDrag(): void {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('resizing');
    onCommit();
  }

  divider.addEventListener('pointerup', endDrag);
  divider.addEventListener('pointercancel', endDrag);
  divider.addEventListener('dblclick', () => {
    setRatio(0.5);
    onCommit();
  });
  divider.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const vertical = window.matchMedia('(max-width: 820px)').matches;
    const back = vertical ? event.key === 'ArrowUp' : event.key === 'ArrowLeft';
    const forward = vertical ? event.key === 'ArrowDown' : event.key === 'ArrowRight';
    if (event.key === 'Home') setRatio(MIN_RATIO);
    else if (event.key === 'End') setRatio(MAX_RATIO);
    else if (back) setRatio(clamp(getRatio() - 0.02));
    else if (forward) setRatio(clamp(getRatio() + 0.02));
    onCommit();
  });
}
