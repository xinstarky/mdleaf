// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PreviewOptions } from '../../src/editor/preview.js';
import { createPrintPreview } from '../../src/editor/print-preview.js';
import { fakeDialog } from '../helpers.js';

function setup(theme: 'light' | 'dark' = 'light', onConfirm?: () => void) {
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
    ...(onConfirm === undefined ? {} : { onConfirm }),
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

    printPreview.setOrientation('landscape');
    expect(sheet.dataset.orientation).toBe('landscape');
    expect(meta.textContent).toBe('A4 · 横向');
    printPreview.setOrientation('portrait');
    expect(sheet.dataset.orientation).toBe('portrait');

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

  it('配置 onConfirm 后确认按钮交给应用内打印窗口，不调用 window.print', async () => {
    const print = vi.fn();
    window.print = print;
    const onConfirm = vi.fn();
    const { printPreview, confirmButton } = setup('light', onConfirm);
    await printPreview.open();

    confirmButton.dispatchEvent(new Event('click'));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
  });

  it('preparePrintDocument 生成打印副本并返回可重复调用的清理函数', async () => {
    const { printPreview, printDocument } = setup();
    await printPreview.open();

    const cleanup = printPreview.preparePrintDocument();
    expect(document.body.classList.contains('printing')).toBe(true);
    expect(printDocument.innerHTML).not.toBe('');
    expect(printDocument.dataset.orientation).toBe('portrait');

    cleanup();
    cleanup();
    expect(document.body.classList.contains('printing')).toBe(false);
    expect(printDocument.innerHTML).toBe('');
    expect(printDocument.hasAttribute('data-orientation')).toBe(false);
  });

  it('取消按钮关闭对话框', () => {
    const { printPreview, cancelButton, close } = setup();
    printPreview.applyOrientation();
    cancelButton.dispatchEvent(new Event('click'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('纸张大小、页边距与缩放同步到元信息、@page 规则与打印副本', async () => {
    const { printPreview, sheet, meta, printDocument } = setup();
    await printPreview.open();

    printPreview.updateSettings({
      paperSize: 'a3',
      orientation: 'landscape',
      margins: 'wide',
      scale: 80,
    });

    expect(printPreview.getSettings()).toMatchObject({
      paperSize: 'a3',
      orientation: 'landscape',
      margins: 'wide',
      scale: 80,
    });
    expect(sheet.dataset.paper).toBe('a3');
    expect(sheet.dataset.orientation).toBe('landscape');
    expect(sheet.dataset.margins).toBe('wide');
    expect(meta.textContent).toBe('A3 · 横向 · 80%');
    expect(document.getElementById('print-page-style')?.textContent).toBe(
      '@page { size: A3 landscape; margin: 25mm 25mm 25mm 25mm; }',
    );

    const desktopCleanup = printPreview.preparePrintDocument();
    expect(printDocument.dataset.paper).toBe('a3');
    expect(printDocument.dataset.margins).toBe('wide');
    expect(printDocument.style.getPropertyValue('--print-scale')).toBe('');
    desktopCleanup();

    const browserCleanup = printPreview.preparePrintDocument({ cssScale: true });
    expect(printDocument.style.getPropertyValue('--print-scale')).toBe('0.8');
    browserCleanup();
    expect(printDocument.style.getPropertyValue('--print-scale')).toBe('');
    expect(printDocument.hasAttribute('data-paper')).toBe(false);
    expect(printDocument.hasAttribute('data-margins')).toBe(false);
  });

  it('updateSettings 返回副本，不暴露内部状态', async () => {
    const { printPreview } = setup();
    await printPreview.open();
    const snapshot = printPreview.getSettings();
    snapshot.paperSize = 'legal';
    expect(printPreview.getSettings().paperSize).toBe('a4');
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
