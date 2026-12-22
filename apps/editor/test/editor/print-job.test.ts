// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrintJob, type PrintJobOptions } from '../../src/editor/print-job.js';
import { DEFAULT_PRINT_SETTINGS, type PrintSettings } from '../../src/editor/print-settings.js';
import { fakeDialog } from '../helpers.js';

const flush = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

function selectWith(values: readonly string[]): HTMLSelectElement {
  const select = document.createElement('select');
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
  return select;
}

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
  const collationSelect = selectWith(['collated', 'uncollated']);
  const duplexSelect = selectWith(['one-sided', 'two-sided-long-edge', 'two-sided-short-edge']);
  const paperSelect = selectWith(['a4', 'a3', 'a5', 'b5', 'letter', 'legal']);
  const marginSelect = selectWith(['default', 'none', 'narrow', 'wide']);
  const scaleSelect = selectWith(['100', '90', '80', '70', '60', '50']);
  const pagesPerSideSelect = selectWith(['1', '2', '4', '6', '9', '16']);
  const colorSelect = selectWith(['color', 'grayscale']);
  const pageRangesInput = document.createElement('input');
  const backgroundsInput = document.createElement('input');
  backgroundsInput.type = 'checkbox';
  backgroundsInput.checked = true;
  const headerFooterInput = document.createElement('input');
  headerFooterInput.type = 'checkbox';
  const emptyHint = document.createElement('p');
  emptyHint.hidden = true;
  const errorMessageEl = document.createElement('p');
  form.append(
    printerMode,
    pdfMode,
    portrait,
    landscape,
    printerPanel,
    pdfPanel,
    paperSelect,
    marginSelect,
    scaleSelect,
    pagesPerSideSelect,
    colorSelect,
    duplexSelect,
    collationSelect,
    pageRangesInput,
    backgroundsInput,
    headerFooterInput,
    submitButton,
  );
  printerPanel.append(printerSelect, refreshButton, copiesInput);
  dialog.append(form);
  document.body.append(dialog);

  let settings: PrintSettings = { ...DEFAULT_PRINT_SETTINGS };
  const cleanup = vi.fn();
  const listPrinters = vi.fn(async () => ({
    printers: ['HP LaserJet', 'Microsoft Print to PDF'],
    defaultPrinter: 'Microsoft Print to PDF',
  }));
  const updateSettings = vi.fn((patch: Partial<PrintSettings>) => {
    settings = { ...settings, ...patch };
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
    collationSelect,
    duplexSelect,
    paperSelect,
    marginSelect,
    scaleSelect,
    pagesPerSideSelect,
    colorSelect,
    pageRangesInput,
    backgroundsInput,
    headerFooterInput,
    emptyHint,
    errorMessageEl,
    getFileName: () => 'note.md',
    getSettings: () => ({ ...settings }),
    updateSettings,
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
    collationSelect,
    duplexSelect,
    paperSelect,
    marginSelect,
    scaleSelect,
    pagesPerSideSelect,
    colorSelect,
    pageRangesInput,
    backgroundsInput,
    headerFooterInput,
    emptyHint,
    errorMessageEl,
    cleanup,
    listPrinters,
    updateSettings,
    getSettings: () => ({ ...settings }),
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
  it('打开时加载打印机、同步页面设置并默认选中系统默认打印机', async () => {
    const {
      job,
      showModal,
      documentLabel,
      paperLabel,
      printerSelect,
      submitLabel,
      pdfMode,
      paperSelect,
      marginSelect,
      scaleSelect,
      pagesPerSideSelect,
      colorSelect,
      duplexSelect,
      collationSelect,
      backgroundsInput,
      headerFooterInput,
    } = setup();
    await job.open();

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(documentLabel.textContent).toBe('note.md');
    expect(paperLabel.textContent).toBe('A4 · 纵向');
    expect(printerSelect.options).toHaveLength(2);
    expect(printerSelect.value).toBe('Microsoft Print to PDF');
    expect(submitLabel.textContent).toBe('打印');
    expect(pdfMode.getAttribute('aria-selected')).toBe('false');
    expect(paperSelect.value).toBe('a4');
    expect(marginSelect.value).toBe('default');
    expect(scaleSelect.value).toBe('100');
    expect(pagesPerSideSelect.value).toBe('1');
    expect(colorSelect.value).toBe('color');
    expect(duplexSelect.value).toBe('one-sided');
    expect(collationSelect.value).toBe('collated');
    expect(backgroundsInput.checked).toBe(true);
    expect(headerFooterInput.checked).toBe(false);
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
      updateSettings,
    } = setup();
    updateSettings({ orientation: 'landscape' });
    await job.open();

    printerSelect.value = 'HP LaserJet';
    copiesInput.value = '3';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(beforeJob).toHaveBeenCalledTimes(1);
    expect(printToPrinter).toHaveBeenCalledWith(
      'HP LaserJet',
      3,
      expect.objectContaining({ orientation: 'landscape' }),
    );
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(submitButton.disabled).toBe(false);
    expect(toastText()).toContain('已发送到打印机：HP LaserJet');
  });

  it('打印窗口的所有页面与高级设置都会传给打印任务', async () => {
    const {
      job,
      form,
      copiesInput,
      paperSelect,
      marginSelect,
      scaleSelect,
      pagesPerSideSelect,
      colorSelect,
      duplexSelect,
      collationSelect,
      pageRangesInput,
      backgroundsInput,
      headerFooterInput,
      paperLabel,
      printToPrinter,
    } = setup();
    await job.open();

    copiesInput.value = '2';
    paperSelect.value = 'a3';
    paperSelect.dispatchEvent(new Event('change'));
    marginSelect.value = 'wide';
    marginSelect.dispatchEvent(new Event('change'));
    scaleSelect.value = '80';
    scaleSelect.dispatchEvent(new Event('change'));
    pagesPerSideSelect.value = '4';
    pagesPerSideSelect.dispatchEvent(new Event('change'));
    colorSelect.value = 'grayscale';
    colorSelect.dispatchEvent(new Event('change'));
    duplexSelect.value = 'two-sided-long-edge';
    duplexSelect.dispatchEvent(new Event('change'));
    collationSelect.value = 'uncollated';
    collationSelect.dispatchEvent(new Event('change'));
    pageRangesInput.value = '1-3, 5';
    pageRangesInput.dispatchEvent(new Event('change'));
    backgroundsInput.checked = false;
    backgroundsInput.dispatchEvent(new Event('change'));
    headerFooterInput.checked = true;
    headerFooterInput.dispatchEvent(new Event('change'));
    copiesInput.dispatchEvent(new Event('input'));

    expect(paperLabel.textContent).toBe('A3 · 纵向 · 80%');
    expect(pageRangesInput.value).toBe('1-3,5');

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(printToPrinter).toHaveBeenCalledWith(
      'Microsoft Print to PDF',
      2,
      expect.objectContaining({
        paperSize: 'a3',
        orientation: 'portrait',
        margins: 'wide',
        scale: 80,
        pagesPerSide: 4,
        pageRanges: '1-3,5',
        colorMode: 'grayscale',
        duplex: 'two-sided-long-edge',
        collate: false,
        backgrounds: false,
        headerFooter: true,
      }),
    );
  });

  it('页码范围格式无效时提示错误并且不发送打印任务', async () => {
    const { job, form, pageRangesInput, errorMessageEl, printToPrinter, close } = setup();
    await job.open();

    pageRangesInput.value = '3-1';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(errorMessageEl.textContent).toBe('页码范围格式无效，示例：1-3,5');
    expect(printToPrinter).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('份数大于 1 时才启用多份排序，单份时禁用但保持默认逐份整理', async () => {
    const { job, copiesInput, collationSelect } = setup();
    await job.open();
    expect(collationSelect.disabled).toBe(true);

    copiesInput.value = '2';
    copiesInput.dispatchEvent(new Event('input'));
    expect(collationSelect.disabled).toBe(false);

    copiesInput.value = '1';
    copiesInput.dispatchEvent(new Event('input'));
    expect(collationSelect.disabled).toBe(true);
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

  it('保存为 PDF：取消路径不生成，选择路径后按页面设置导出', async () => {
    const pickPdfPath = vi
      .fn<PrintJobOptions['pickPdfPath']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('C:\\out\\note.pdf');
    const {
      job,
      form,
      beforeJob,
      printToPdf,
      cleanup,
      close,
      onDone,
      updateSettings,
      paperSelect,
      pageRangesInput,
    } = setup({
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

    updateSettings({ orientation: 'landscape' });
    paperSelect.value = 'a5';
    pageRangesInput.value = '2';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(beforeJob).toHaveBeenCalledTimes(1);
    expect(printToPdf).toHaveBeenCalledWith(
      'C:\\out\\note.pdf',
      expect.objectContaining({
        orientation: 'landscape',
        paperSize: 'a5',
        pageRanges: '2',
      }),
    );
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
    const { job, landscape, paperLabel, form, printToPrinter, updateSettings, getSettings } =
      setup();
    await job.open();

    expect(paperLabel.textContent).toBe('A4 · 纵向');
    expect(landscape.getAttribute('aria-pressed')).toBe('false');
    landscape.dispatchEvent(new Event('click'));
    expect(updateSettings).toHaveBeenCalledWith({ orientation: 'landscape' });
    expect(getSettings().orientation).toBe('landscape');
    expect(paperLabel.textContent).toBe('A4 · 横向');
    expect(landscape.getAttribute('aria-pressed')).toBe('true');

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(printToPrinter).toHaveBeenCalledWith(
      'Microsoft Print to PDF',
      1,
      expect.objectContaining({ orientation: 'landscape' }),
    );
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

  it('记住上次使用的打印机、份数、输出方式与页面设置', async () => {
    const {
      job,
      form,
      printerSelect,
      copiesInput,
      cancelButton,
      pdfMode,
      printerMode,
      paperSelect,
    } = setup();
    await job.open();
    printerSelect.value = 'HP LaserJet';
    copiesInput.value = '2';
    paperSelect.value = 'legal';
    paperSelect.dispatchEvent(new Event('change'));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    await job.open();
    expect(printerSelect.value).toBe('HP LaserJet');
    expect(copiesInput.value).toBe('2');
    expect(printerMode.classList.contains('is-active')).toBe(true);
    expect(paperSelect.value).toBe('legal');

    pdfMode.dispatchEvent(new Event('click'));
    cancelButton.dispatchEvent(new Event('click'));
    await job.open();
    expect(pdfMode.classList.contains('is-active')).toBe(true);
  });
});
