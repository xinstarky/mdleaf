import { t } from '../shared/i18n.js';

export interface PresentationElements {
  overlay: HTMLElement;
  slideEl: HTMLElement;
  counterEl: HTMLElement;
  progressBarEl: HTMLElement;
  prevButton: HTMLButtonElement;
  nextButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
}

export interface PresentationOptions {
  elements: PresentationElements;
  getMarkdown: () => string;
  renderMarkdown: (markdown: string) => string;
  /** 把 HTML 写入幻灯片后做渐进增强（公式渲染、表格包裹等）。 */
  decorateSlide?: (root: HTMLElement) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface PresentationController {
  open(): boolean;
  close(): void;
  isOpen(): boolean;
  next(): void;
  prev(): void;
  go(index: number): void;
  currentIndex(): number;
  slideCount(): number;
}

const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})(.*)$/u;
const FENCE_CLOSE = /^\s{0,3}(`{3,}|~{3,})\s*$/u;
const SEPARATOR = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/u;
const HEADING = /^#{1,2}\s+/u;
const FRONTMATTER_LIMIT = 50;

interface ScanResult {
  separatorIndices: number[];
  headingIndices: number[];
}

function stripFrontmatter(lines: string[]): string[] {
  if (lines.length === 0 || lines[0]!.trim() !== '---') return lines;
  const limit = Math.min(lines.length - 1, FRONTMATTER_LIMIT);
  for (let index = 1; index <= limit; index += 1) {
    const trimmed = lines[index]!.trim();
    if (trimmed === '---' || trimmed === '...') return lines.slice(index + 1);
  }
  return lines;
}

function matchFenceOpen(line: string): { char: string; length: number } | null {
  const match = FENCE_OPEN.exec(line);
  if (match === null) return null;
  const marker = match[1]!;
  const char = marker[0]!;
  // 反引号围栏的 info string 里不能再出现反引号（CommonMark 规则）
  if (char === '`' && (match[2] ?? '').includes('`')) return null;
  return { char, length: marker.length };
}

function scanLines(lines: string[]): ScanResult {
  const separatorIndices: number[] = [];
  const headingIndices: number[] = [];
  let fenceChar: string | null = null;
  let fenceLength = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (fenceChar !== null) {
      const close = FENCE_CLOSE.exec(line);
      if (close !== null && close[1]![0] === fenceChar && close[1]!.length >= fenceLength) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }
    const open = matchFenceOpen(line);
    if (open !== null) {
      fenceChar = open.char;
      fenceLength = open.length;
      continue;
    }
    if (SEPARATOR.test(line)) {
      separatorIndices.push(index);
      continue;
    }
    if (HEADING.test(line)) headingIndices.push(index);
  }
  return { separatorIndices, headingIndices };
}

function segmentLines(lines: string[], cuts: number[]): string[] {
  const segments: string[] = [];
  let start = 0;
  const push = (end: number): void => {
    const segment = lines.slice(start, end).join('\n').trim();
    if (segment !== '') segments.push(segment);
  };
  for (const cut of cuts) {
    push(cut);
    start = cut + 1;
  }
  push(lines.length);
  return segments;
}

/** 按分隔线或一级/二级标题把 Markdown 拆成幻灯片。 */
export function splitSlides(markdown: string): string[] {
  const rawLines = markdown.split(/\r\n|\r|\n/u);
  const lines = stripFrontmatter(rawLines);
  const whole = lines.join('\n').trim();
  if (whole === '') return [];

  const { separatorIndices, headingIndices } = scanLines(lines);
  const bySeparator = segmentLines(lines, separatorIndices);
  if (bySeparator.length > 1) return bySeparator;

  // 没有有效分隔线：回退到按 H1/H2 分页；标题少于 2 个时整篇作为一页
  if (headingIndices.length < 2) return [whole];

  const slides: string[] = [];
  const firstHeading = headingIndices[0]!;
  const preamble = lines.slice(0, firstHeading).join('\n').trim();
  if (preamble !== '') slides.push(preamble);
  for (let i = 0; i < headingIndices.length; i += 1) {
    const start = headingIndices[i]!;
    const end = i + 1 < headingIndices.length ? headingIndices[i + 1]! : lines.length;
    const segment = lines.slice(start, end).join('\n').trim();
    if (segment !== '') slides.push(segment);
  }
  return slides.length > 0 ? slides : [whole];
}

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

export function createPresentation(options: PresentationOptions): PresentationController {
  const { elements } = options;
  let slides: string[] = [];
  let index = 0;
  let open = false;

  function renderCurrentSlide(): void {
    const slide = slides[index] ?? '';
    try {
      elements.slideEl.innerHTML = options.renderMarkdown(slide);
      options.decorateSlide?.(elements.slideEl);
    } catch {
      elements.slideEl.textContent = slide;
    }
    elements.slideEl.scrollTop = 0;
    const stage = elements.slideEl.parentElement;
    if (stage !== null) stage.scrollTop = 0;
    elements.slideEl.classList.remove('presentation-enter');
    if (!prefersReducedMotion()) {
      void elements.slideEl.offsetWidth;
      elements.slideEl.classList.add('presentation-enter');
    }
  }

  function updateUi(): void {
    const total = slides.length;
    elements.prevButton.textContent = t('上一页');
    elements.nextButton.textContent = t('下一页');
    elements.closeButton.textContent = t('退出演示');
    elements.counterEl.textContent = t('第 {current} / {total} 页', {
      current: index + 1,
      total,
    });
    const progress = total === 0 ? 0 : ((index + 1) / total) * 100;
    elements.progressBarEl.style.width = `${progress}%`;
    elements.prevButton.disabled = index <= 0;
    elements.nextButton.disabled = index >= total - 1;
  }

  function go(target: number): void {
    if (slides.length === 0) return;
    const clamped = Math.min(slides.length - 1, Math.max(0, Math.trunc(target)));
    if (clamped === index) return;
    index = clamped;
    renderCurrentSlide();
    updateUi();
  }

  function next(): void {
    go(index + 1);
  }

  function prev(): void {
    go(index - 1);
  }

  function openPresentation(): boolean {
    const nextSlides = splitSlides(options.getMarkdown());
    if (nextSlides.length === 0) {
      options.notify?.(t('没有可演示的内容'), 'info');
      return false;
    }
    slides = nextSlides;
    index = 0;
    open = true;
    elements.overlay.hidden = false;
    document.body.classList.add('presenting');
    renderCurrentSlide();
    updateUi();
    elements.closeButton.focus();
    return true;
  }

  function close(): void {
    open = false;
    index = 0;
    slides = [];
    elements.overlay.hidden = true;
    document.body.classList.remove('presenting');
    elements.slideEl.classList.remove('presentation-enter');
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (!open) return;
    const { key } = event;
    let handled = true;
    if (
      key === 'ArrowRight' ||
      key === 'ArrowDown' ||
      key === ' ' ||
      key === 'Spacebar' ||
      key === 'PageDown' ||
      key === 'Enter'
    ) {
      next();
    } else if (
      key === 'ArrowLeft' ||
      key === 'ArrowUp' ||
      key === 'PageUp' ||
      key === 'Backspace'
    ) {
      prev();
    } else if (key === 'Home') {
      go(0);
    } else if (key === 'End') {
      go(slides.length - 1);
    } else if (key === 'Escape') {
      close();
    } else {
      handled = false;
    }
    if (handled) event.preventDefault();
    // 演示期间拦截所有按键，避免触发编辑器全局快捷键；不阻止 Tab 的默认焦点切换
    event.stopPropagation();
  }

  elements.prevButton.addEventListener('click', () => {
    prev();
  });

  elements.nextButton.addEventListener('click', () => {
    next();
  });

  elements.closeButton.addEventListener('click', () => {
    close();
  });

  document.addEventListener('keydown', handleKeyDown, true);

  close();

  return {
    open: openPresentation,
    close,
    isOpen: () => open,
    next,
    prev,
    go,
    currentIndex: () => index,
    slideCount: () => slides.length,
  };
}
