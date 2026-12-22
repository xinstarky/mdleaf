// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PreviewOptions } from '../../src/editor/preview.js';
import { createPrintPreview } from '../../src/editor/print-preview.js';
import { fakeDialog } from '../helpers.js';

function setup(theme: 'light' | 'dark' = 'light', showSystemPrint?: () => Promise<boolean>) {
  const { dialog, showModal, close } = fakeDialog();

  const sheet = document.createElement('div');
  const printDocument = document.createElement('div');
  const title = document.createElement('div');
  const meta = document.createElement('div');
  const cancelButton = document.createElement('button');
  const confirmButton = document.createElement('button');
  const portrait = document.createElement('button');
  portrait.dataset.printOrientation = 'portrait';
  const landscape = document.createElement('button');
  landscape.dataset.printOrientation = 'landscape';
  document.body.append(cancelButton, confirmButton, portrait, landscape);

  const preview = document.createElement('div');
  preview.innerHTML = [
    '<h1 id="h">标题<a class="heading-anchor"></a></h1>',
    '<div class="code-head"></div>',
    '<input type="checkbox" class="task-checkbox">',
    '<img class="zoomable" loading="lazy">',
  ].join('');

  const onBeforeOpen = vi.fn();
  const options = (): PreviewOptions => ({ theme: 'light', math: false, mermaid: false });
  const printPreview = createPrintPreview({
    getFileName: () => 'note.md',
    preview,
    previewOptions: options,
    getTheme: () => theme,
    dialog,
    sheet,
    document: printDocument,
    title,
    meta,
    cancelButton,
    confirmButton,
    orientationButtons: [portrait, landscape],
    ...(showSystemPrint === undefined ? {} : { showSystemPrint }),
    onBeforeOpen,
  });

  return {
    printPreview,
    dialog,
    showModal,
    close,
    sheet,
    printDocument,
    title,
    meta,
    cancelButton,
    confirmButton,
    portrait,
    landscape,
    preview,
    onBeforeOpen,
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('print-preview', () => {
  it('切换纵向/横向并更新 @page 规则', () => {
    const { printPreview, sheet, meta, portrait, landscape } = setup();
    printPreview.applyOrientation();

    expect(sheet.dataset.orientation).toBe('portrait');
    expect(meta.textContent).toBe('A4 · 纵向');
    expect(portrait.getAttribute('aria-pressed')).toBe('true');
    expect(landscape.getAttribute('aria-pressed')).toBe('false');
    expect(document.getElementById('print-page-style')?.textContent).toContain('A4 portrait');

    landscape.dispatchEvent(new Event('click'));
    expect(sheet.dataset.orientation).toBe('landscape');
    expect(meta.textContent).toBe('A4 · 横向');
    expect(landscape.classList.contains('is-active')).toBe(true);
    expect(document.getElementById('print-page-style')?.textContent).toContain('A4 landscape');
  });

  it('打开预览时清理交互控件并复制到打印区域', async () => {
    window.print = vi.fn();
    const { printPreview, sheet, title, showModal, onBeforeOpen, confirmButton } = setup();
    await printPreview.open();

    expect(onBeforeOpen).toHaveBeenCalledTimes(1);
    expect(title.textContent).toBe('note.md');
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(confirmButton);
    expect(sheet.querySelector('.heading-anchor')).toBeNull();
    expect(sheet.querySelector('.code-head')).toBeNull();
    const box = sheet.querySelector<HTMLInputElement>('input.task-checkbox');
    expect(box?.disabled).toBe(true);
    expect(box?.classList.contains('print-task-checkbox')).toBe(true);
    expect(sheet.querySelector('img')?.hasAttribute('loading')).toBe(false);
    expect(sheet.querySelector('img')?.classList.contains('zoomable')).toBe(false);
  });

  it('确认打印后写入打印文档并在 afterprint 清理', async () => {
    const print = vi.fn();
    window.print = print;
    const { printPreview, confirmButton, printDocument } = setup();
    await printPreview.open();

    confirmButton.dispatchEvent(new Event('click'));
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains('printing')).toBe(true);
    expect(printDocument.innerHTML).not.toBe('');
    expect(printDocument.dataset.orientation).toBe('portrait');

    window.dispatchEvent(new Event('afterprint'));
    expect(document.body.classList.contains('printing')).toBe(false);
    expect(printDocument.innerHTML).toBe('');
    expect(printDocument.hasAttribute('data-orientation')).toBe(false);
  });

  it('桌面端优先打开系统打印对话框，不调用 window.print', async () => {
    const print = vi.fn();
    window.print = print;
    const showSystemPrint = vi.fn(async () => true);
    const { printPreview, confirmButton, printDocument } = setup('light', showSystemPrint);
    await printPreview.open();

    confirmButton.dispatchEvent(new Event('click'));
    await Promise.resolve();
    await Promise.resolve();

    expect(showSystemPrint).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
    expect(document.body.classList.contains('printing')).toBe(true);
    expect(printDocument.innerHTML).not.toBe('');

    window.dispatchEvent(new Event('afterprint'));
    expect(document.body.classList.contains('printing')).toBe(false);
    expect(printDocument.innerHTML).toBe('');
  });

  it('系统打印不可用或报错时退回 window.print', async () => {
    const print = vi.fn();
    window.print = print;
    const { printPreview, confirmButton } = setup('light', async () => {
      throw new Error('unsupported');
    });
    await printPreview.open();

    confirmButton.dispatchEvent(new Event('click'));
    await Promise.resolve();
    await Promise.resolve();

    expect(print).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains('printing')).toBe(true);
    window.dispatchEvent(new Event('afterprint'));
  });

  it('系统打印未触发 afterprint 时，窗口重新聚焦后兜底清理', async () => {
    window.print = vi.fn();
    vi.useFakeTimers();
    const { printPreview, confirmButton, printDocument } = setup('light', async () => true);
    await printPreview.open();

    confirmButton.dispatchEvent(new Event('click'));
    await Promise.resolve();
    expect(document.body.classList.contains('printing')).toBe(true);

    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(1199);
    expect(document.body.classList.contains('printing')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(document.body.classList.contains('printing')).toBe(false);
    expect(printDocument.innerHTML).toBe('');
  });

  it('取消按钮关闭对话框', () => {
    const { printPreview, cancelButton, close } = setup();
    printPreview.applyOrientation();
    cancelButton.dispatchEvent(new Event('click'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('打印期间禁用自定义主题 CSS，afterprint 后恢复', async () => {
    window.print = vi.fn();
    const customTheme = document.createElement('style');
    customTheme.id = 'custom-theme-css';
    customTheme.textContent = 'body { color: red; }';
    document.head.append(customTheme);
    try {
      const { printPreview, confirmButton } = setup();
      await printPreview.open();
      expect(customTheme.disabled).toBe(false);

      confirmButton.dispatchEvent(new Event('click'));
      expect(customTheme.disabled).toBe(true);

      window.dispatchEvent(new Event('afterprint'));
      expect(customTheme.disabled).toBe(false);
    } finally {
      customTheme.remove();
    }
  });
});
