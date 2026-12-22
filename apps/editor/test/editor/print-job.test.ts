// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrintJob, type PrintJobOptions } from '../../src/editor/print-job.js';
import { fakeDialog } from '../helpers.js';

const flush = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

function setup(overrides: Partial<PrintJobOptions> = {}) {
  const { dialog, showModal, close } = fakeDialog();
  const form = document.createElement('form');
  const documentLabel = document.createElement('span');
  const paperLabel = document.createElement('span');
  const closeButton = document.createElement('button');
  const cancelButton = document.createElement('button');
  const submitButton = document.createElement('button');
  const submitLabel = document.createElement('span');
  const printerMode = document.createElement('button');
  printerMode.dataset.printJobMode = 'printer';
  const pdfMode = document.createElement('button');
  pdfMode.dataset.printJobMode = 'pdf';
  const printerPanel = document.createElement('section');
  printerPanel.dataset.printJobPanel = 'printer';
  const pdfPanel = document.createElement('section');
  pdfPanel.dataset.printJobPanel = 'pdf';
  pdfPanel.hidden = true;
  const printerSelect = document.createElement('select');
  const refreshButton = document.createElement('button');
  const portrait = document.createElement('button');
  portrait.dataset.printJobOrientation = 'portrait';
  const landscape = document.createElement('button');
  landscape.dataset.printJobOrientation = 'landscape';
  const copiesInput = document.createElement('input');
  copiesInput.value = '1';
  const emptyHint = document.createElement('p');
  emptyHint.hidden = true;
  const errorMessageEl = document.createElement('p');
  form.append(printerMode, pdfMode, portrait, landscape, printerPanel, pdfPanel, submitButton);
  printerPanel.append(printerSelect, refreshButton, copiesInput);
  dialog.append(form);
  document.body.append(dialog);

  let orientation: 'portrait' | 'landscape' = 'portrait';
  const cleanup = vi.fn();
  const listPrinters = vi.fn(async () => ({
    printers: ['HP LaserJet', 'Microsoft Print to PDF'],
    defaultPrinter: 'Microsoft Print to PDF',
  }));
  const setOrientation = vi.fn((next: 'portrait' | 'landscape') => {
    orientation = next;
  });
  const beforeJob = vi.fn(() => cleanup);
  const printToPrinter = vi.fn(async () => {});
  const pickPdfPath = vi.fn(async (defaultName: string) => `C:\\out\\${defaultName}`);
  const printToPdf = vi.fn(async () => {});
  const onDone = vi.fn();

  const options: PrintJobOptions = {
    dialog,
    form,
    documentLabel,
    paperLabel,
    closeButton,
    cancelButton,
    submitButton,
    submitLabel,
    modeButtons: [printerMode, pdfMode],
    orientationButtons: [portrait, landscape],
    panels: [printerPanel, pdfPanel],
    printerSelect,
    refreshButton,
    copiesInput,
    emptyHint,
    errorMessageEl,
    getFileName: () => 'note.md',
    getOrientation: () => orientation,
    setOrientation,
    listPrinters,
    beforeJob,
    printToPrinter,
    pickPdfPath,
    printToPdf,
    onDone,
  };
  const job = createPrintJob({ ...options, ...overrides });

  return {
    job,
    dialog,
    showModal,
    close,
    form,
    documentLabel,
    paperLabel,
    closeButton,
    cancelButton,
    submitButton,
    submitLabel,
    printerMode,
    pdfMode,
    printerPanel,
    pdfPanel,
    printerSelect,
    refreshButton,
    portrait,
    landscape,
    copiesInput,
    emptyHint,
    errorMessageEl,
    cleanup,
    listPrinters,
    setOrientation,
    beforeJob,
    printToPrinter,
    pickPdfPath,
    printToPdf,
    onDone,
  };
}

function toastText(): string {
  return document.getElementById('toasts')?.textContent ?? '';
}

afterEach(() => {
  document.getElementById('toasts')?.remove();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('print-job', () => {
  it('打开时加载打印机并默认选中系统默认打印机', async () => {
    const { job, showModal, documentLabel, paperLabel, printerSelect, submitLabel, pdfMode } =
      setup();
    await job.open();

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(documentLabel.textContent).toBe('note.md');
    expect(paperLabel.textContent).toBe('A4 · 纵向');
    expect(printerSelect.options).toHaveLength(2);
    expect(printerSelect.value).toBe('Microsoft Print to PDF');
    expect(submitLabel.textContent).toBe('打印');
    expect(pdfMode.getAttribute('aria-selected')).toBe('false');
  });

  it('提交后按所选打印机、份数与方向打印，并清理打印状态', async () => {
    const {
      job,
      form,
      printerSelect,
      copiesInput,
      submitButton,
      close,
      beforeJob,
      printToPrinter,
      cleanup,
      onDone,
      setOrientation,
    } = setup();
    setOrientation('landscape');
    await job.open();

    printerSelect.value = 'HP LaserJet';
    copiesInput.value = '3';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(beforeJob).toHaveBeenCalledTimes(1);
    expect(printToPrinter).toHaveBeenCalledWith('HP LaserJet', 3, true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(submitButton.disabled).toBe(false);
    expect(toastText()).toContain('已发送到打印机：HP LaserJet');
  });

  it('没有可用打印机时自动切到保存为 PDF 并禁用打印机选项', async () => {
    const {
      job,
      printerMode,
      pdfMode,
      printerPanel,
      pdfPanel,
      submitLabel,
      submitButton,
      emptyHint,
    } = setup({
      listPrinters: async () => ({ printers: [], defaultPrinter: null }),
    });
    await job.open();

    expect(printerMode.disabled).toBe(true);
    expect(pdfMode.classList.contains('is-active')).toBe(true);
    expect(printerPanel.hidden).toBe(true);
    expect(pdfPanel.hidden).toBe(false);
    expect(emptyHint.hidden).toBe(false);
    expect(submitLabel.textContent).toBe('保存为 PDF');
    expect(submitButton.disabled).toBe(false);
  });

  it('保存为 PDF：取消路径不生成，选择路径后调用导出', async () => {
    const pickPdfPath = vi
      .fn<PrintJobOptions['pickPdfPath']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('C:\\out\\note.pdf');
    const { job, form, beforeJob, printToPdf, cleanup, close, onDone, setOrientation } = setup({
      listPrinters: async () => ({ printers: [], defaultPrinter: null }),
      pickPdfPath,
    });
    await job.open();

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(pickPdfPath).toHaveBeenLastCalledWith('note.pdf');
    expect(beforeJob).not.toHaveBeenCalled();
    expect(printToPdf).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();

    setOrientation('landscape');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(beforeJob).toHaveBeenCalledTimes(1);
    expect(printToPdf).toHaveBeenCalledWith('C:\\out\\note.pdf', true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(toastText()).toContain('已保存 PDF：note.pdf');
  });

  it('打印失败时在窗口内显示错误、保持打开并恢复控件', async () => {
    const { job, form, errorMessageEl, close, onDone } = setup({
      printToPrinter: async () => {
        throw new Error('找不到所选打印机');
      },
    });
    await job.open();

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(errorMessageEl.textContent).toBe('找不到所选打印机');
    expect(close).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('关闭与取消按钮只关闭打印窗口，忙碌时取消事件被拦截', async () => {
    const deferred = { resolve: (): void => {} };
    const { job, dialog, close, closeButton, cancelButton } = setup({
      printToPrinter: () =>
        new Promise<void>((resolve) => {
          deferred.resolve = resolve;
        }),
    });
    await job.open();

    cancelButton.dispatchEvent(new Event('click'));
    expect(close).toHaveBeenCalledTimes(1);
    close.mockClear();

    await job.open();
    const form = dialog.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    const cancelEvent = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(closeButton.disabled).toBe(true);
    deferred.resolve();
    await flush();
  });

  it('在打印窗口内切换纸张方向，并同步到打印任务', async () => {
    const { job, landscape, paperLabel, form, printToPrinter, setOrientation } = setup();
    await job.open();

    expect(paperLabel.textContent).toBe('A4 · 纵向');
    expect(landscape.getAttribute('aria-pressed')).toBe('false');
    landscape.dispatchEvent(new Event('click'));
    expect(setOrientation).toHaveBeenCalledWith('landscape');
    expect(paperLabel.textContent).toBe('A4 · 横向');
    expect(landscape.getAttribute('aria-pressed')).toBe('true');

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(printToPrinter).toHaveBeenCalledWith('Microsoft Print to PDF', 1, true);
  });

  it('刷新打印机列表并保留当前选择；刷新为空时回退到保存为 PDF', async () => {
    const listPrinters = vi
      .fn<PrintJobOptions['listPrinters']>()
      .mockResolvedValueOnce({
        printers: ['HP LaserJet', 'Microsoft Print to PDF'],
        defaultPrinter: 'Microsoft Print to PDF',
      })
      .mockResolvedValueOnce({
        printers: ['New Printer', 'HP LaserJet'],
        defaultPrinter: 'New Printer',
      })
      .mockResolvedValueOnce({ printers: [], defaultPrinter: null });
    const { job, refreshButton, printerSelect, pdfMode, printerMode } = setup({ listPrinters });
    await job.open();
    expect(printerSelect.value).toBe('Microsoft Print to PDF');
    printerSelect.value = 'HP LaserJet';

    refreshButton.dispatchEvent(new Event('click'));
    await flush();
    expect([...printerSelect.options].map((option) => option.value)).toEqual([
      'New Printer',
      'HP LaserJet',
    ]);
    expect(printerSelect.value).toBe('HP LaserJet');

    refreshButton.dispatchEvent(new Event('click'));
    await flush();
    expect(printerMode.disabled).toBe(true);
    expect(pdfMode.classList.contains('is-active')).toBe(true);
  });

  it('记住上次使用的打印机、份数与输出方式', async () => {
    const { job, form, printerSelect, copiesInput, cancelButton, pdfMode, printerMode } = setup();
    await job.open();
    printerSelect.value = 'HP LaserJet';
    copiesInput.value = '2';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    await job.open();
    expect(printerSelect.value).toBe('HP LaserJet');
    expect(copiesInput.value).toBe('2');
    expect(printerMode.classList.contains('is-active')).toBe(true);

    pdfMode.dispatchEvent(new Event('click'));
    cancelButton.dispatchEvent(new Event('click'));
    await job.open();
    expect(pdfMode.classList.contains('is-active')).toBe(true);
  });
});
