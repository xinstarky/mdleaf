import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import type { PrintOrientation } from './print-preview.js';

type PrintJobMode = 'printer' | 'pdf';

interface PrinterList {
  printers: string[];
  defaultPrinter: string | null;
}

export interface PrintJobOptions {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  documentLabel: HTMLElement;
  paperLabel: HTMLElement;
  closeButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
  submitButton: HTMLButtonElement;
  submitLabel: HTMLElement;
  modeButtons: readonly HTMLButtonElement[];
  panels: readonly HTMLElement[];
  printerSelect: HTMLSelectElement;
  copiesInput: HTMLInputElement;
  emptyHint: HTMLElement;
  errorMessageEl: HTMLElement;
  getFileName: () => string;
  getOrientation: () => PrintOrientation;
  listPrinters: () => Promise<PrinterList>;
  beforeJob: () => () => void;
  printToPrinter: (printerName: string, copies: number, landscape: boolean) => Promise<void>;
  pickPdfPath: (defaultName: string) => Promise<string | null>;
  printToPdf: (pdfPath: string, landscape: boolean) => Promise<void>;
  onDone?: () => void;
}

export interface PrintJob {
  open(): Promise<void>;
  close(): void;
}

function pdfDefaultName(fileName: string): string {
  const base = fileName
    .trim()
    .replace(/\.(?:md|markdown|mdx|txt)$/iu, '')
    .trim();
  return `${base === '' ? t('未命名') : base}.pdf`;
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/u);
  const last = parts[parts.length - 1];
  return last === undefined || last === '' ? path : last;
}

/** 应用内打印窗口：选择打印机与份数静默打印，或保存为 PDF，不经过系统/浏览器打印窗口 */
export function createPrintJob(options: PrintJobOptions): PrintJob {
  const {
    dialog,
    form,
    documentLabel,
    paperLabel,
    closeButton,
    cancelButton,
    submitButton,
    submitLabel,
    modeButtons,
    panels,
    printerSelect,
    copiesInput,
    emptyHint,
    errorMessageEl,
  } = options;

  let mode: PrintJobMode = 'printer';
  let busy = false;
  let busyLabel = '打印';
  let hasPrinters = false;

  function setError(message: string | null): void {
    errorMessageEl.textContent = message ?? '';
  }

  function applyControls(): void {
    for (const button of modeButtons) {
      const active = button.dataset.printJobMode === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.disabled = busy || (!hasPrinters && button.dataset.printJobMode === 'printer');
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.printJobPanel !== mode;
    }
    submitLabel.textContent = busy ? t(busyLabel) : t(mode === 'printer' ? '打印' : '保存为 PDF');
    submitButton.disabled = busy || (mode === 'printer' && !hasPrinters);
    closeButton.disabled = busy;
    cancelButton.disabled = busy;
    printerSelect.disabled = busy;
    copiesInput.disabled = busy;
  }

  function setMode(next: PrintJobMode): void {
    mode = next;
    applyControls();
  }

  function setBusy(next: boolean, label?: string): void {
    busy = next;
    if (next && label !== undefined) busyLabel = label;
    applyControls();
  }

  async function loadPrinters(): Promise<void> {
    printerSelect.replaceChildren();
    emptyHint.hidden = true;
    let result: PrinterList = { printers: [], defaultPrinter: null };
    try {
      result = await options.listPrinters();
    } catch (error) {
      setError(errorMessage(error));
    }
    for (const name of result.printers) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      printerSelect.append(option);
    }
    hasPrinters = result.printers.length > 0;
    if (!hasPrinters) {
      emptyHint.hidden = false;
      return;
    }
    const preferred =
      result.defaultPrinter !== null && result.printers.includes(result.defaultPrinter)
        ? result.defaultPrinter
        : result.printers[0];
    printerSelect.value = preferred ?? '';
  }

  async function open(): Promise<void> {
    busy = false;
    hasPrinters = false;
    setError(null);
    documentLabel.textContent = t(options.getFileName());
    paperLabel.textContent = t(
      options.getOrientation() === 'landscape' ? 'A4 · 横向' : 'A4 · 纵向',
    );
    copiesInput.value = '1';
    setBusy(false);
    setMode('printer');
    await loadPrinters();
    setMode(hasPrinters ? 'printer' : 'pdf');
    if (!dialog.open) dialog.showModal();
    submitButton.focus();
  }

  function finish(): void {
    if (dialog.open) dialog.close();
    options.onDone?.();
  }

  async function runPrinterJob(): Promise<void> {
    const printerName = printerSelect.value.trim();
    if (printerName === '') {
      setError(t('未选择打印机'));
      return;
    }
    const parsed = Number.parseInt(copiesInput.value, 10);
    const copies = Math.min(99, Math.max(1, Number.isFinite(parsed) ? parsed : 1));
    copiesInput.value = String(copies);
    const landscape = options.getOrientation() === 'landscape';
    setError(null);
    setBusy(true, '正在打印…');
    const cleanup = options.beforeJob();
    try {
      await options.printToPrinter(printerName, copies, landscape);
      cleanup();
      setBusy(false);
      finish();
      toast(t('已发送到打印机：{printer}', { printer: printerName }), 'success');
    } catch (error) {
      cleanup();
      setError(errorMessage(error));
      setBusy(false);
    }
  }

  async function runPdfJob(): Promise<void> {
    const landscape = options.getOrientation() === 'landscape';
    setError(null);
    let pdfPath: string | null = null;
    try {
      pdfPath = await options.pickPdfPath(pdfDefaultName(options.getFileName()));
    } catch (error) {
      setError(errorMessage(error));
      return;
    }
    if (pdfPath === null) return;
    setBusy(true, '正在生成 PDF…');
    const cleanup = options.beforeJob();
    try {
      await options.printToPdf(pdfPath, landscape);
      cleanup();
      setBusy(false);
      finish();
      toast(t('已保存 PDF：{name}', { name: baseName(pdfPath) }), 'success');
    } catch (error) {
      cleanup();
      setError(errorMessage(error));
      setBusy(false);
    }
  }

  function close(): void {
    if (!busy && dialog.open) dialog.close();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    if (mode === 'printer') {
      void runPrinterJob();
    } else {
      void runPdfJob();
    }
  });

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      if (busy) return;
      const value = button.dataset.printJobMode;
      if (value !== 'printer' && value !== 'pdf') return;
      if (value === 'printer' && !hasPrinters) return;
      setError(null);
      setMode(value);
    });
  }

  closeButton.addEventListener('click', close);
  cancelButton.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });

  return { open, close };
}
