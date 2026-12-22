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
  orientationButtons: readonly HTMLButtonElement[];
  panels: readonly HTMLElement[];
  printerSelect: HTMLSelectElement;
  refreshButton: HTMLButtonElement;
  copiesInput: HTMLInputElement;
  emptyHint: HTMLElement;
  errorMessageEl: HTMLElement;
  getFileName: () => string;
  getOrientation: () => PrintOrientation;
  setOrientation: (orientation: PrintOrientation) => void;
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
    orientationButtons,
    panels,
    printerSelect,
    refreshButton,
    copiesInput,
    emptyHint,
    errorMessageEl,
  } = options;

  let mode: PrintJobMode = 'printer';
  let busy = false;
  let loading = false;
  let busyLabel = '打印';
  let hasPrinters = false;
  let rememberedPrinter: string | null = null;
  let rememberedCopies = 1;
  let lastMode: PrintJobMode | null = null;

  function setError(message: string | null): void {
    errorMessageEl.textContent = message ?? '';
  }

  function syncOrientation(): void {
    const landscape = options.getOrientation() === 'landscape';
    paperLabel.textContent = t(landscape ? 'A4 · 横向' : 'A4 · 纵向');
    for (const button of orientationButtons) {
      const active = button.dataset.printJobOrientation === (landscape ? 'landscape' : 'portrait');
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  function applyControls(): void {
    for (const button of modeButtons) {
      const active = button.dataset.printJobMode === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.disabled = busy || loading || (!hasPrinters && button.dataset.printJobMode === 'printer');
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.printJobPanel !== mode;
    }
    for (const button of orientationButtons) {
      button.disabled = busy || loading;
    }
    submitLabel.textContent = busy ? t(busyLabel) : t(mode === 'printer' ? '打印' : '保存为 PDF');
    submitButton.disabled = busy || loading || (mode === 'printer' && !hasPrinters);
    closeButton.disabled = busy;
    cancelButton.disabled = busy;
    printerSelect.disabled = busy || loading;
    refreshButton.disabled = busy || loading;
    copiesInput.disabled = busy || loading;
  }

  function setMode(next: PrintJobMode, remember = false): void {
    mode = next;
    if (remember) lastMode = next;
    applyControls();
  }

  function setBusy(next: boolean, label?: string): void {
    busy = next;
    if (next && label !== undefined) busyLabel = label;
    applyControls();
  }

  async function loadPrinters(initial: boolean): Promise<void> {
    loading = true;
    applyControls();
    let result: PrinterList | null = null;
    try {
      result = await options.listPrinters();
    } catch (error) {
      setError(errorMessage(error));
    }
    if (result !== null) {
      const previous = initial ? '' : printerSelect.value;
      hasPrinters = result.printers.length > 0;
      printerSelect.replaceChildren();
      if (hasPrinters) {
        for (const name of result.printers) {
          const option = document.createElement('option');
          option.value = name;
          option.textContent = name;
          printerSelect.append(option);
        }
        const candidates: Array<string | null> = [
          previous,
          rememberedPrinter,
          result.defaultPrinter,
        ];
        const chosen = candidates.find(
          (name): name is string => name !== null && result.printers.includes(name),
        );
        printerSelect.value = chosen ?? result.printers[0] ?? '';
        emptyHint.hidden = true;
      } else {
        emptyHint.hidden = false;
      }
    } else if (initial) {
      hasPrinters = false;
      printerSelect.replaceChildren();
      emptyHint.hidden = false;
    }
    loading = false;
    applyControls();
  }

  async function open(): Promise<void> {
    busy = false;
    loading = false;
    hasPrinters = false;
    setError(null);
    documentLabel.textContent = t(options.getFileName());
    copiesInput.value = String(rememberedCopies);
    syncOrientation();
    mode = lastMode === 'pdf' ? 'pdf' : 'printer';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = t('正在读取打印机…');
    printerSelect.replaceChildren(placeholder);
    emptyHint.hidden = true;
    applyControls();
    if (!dialog.open) dialog.showModal();
    submitButton.focus();
    await loadPrinters(true);
    const nextMode: PrintJobMode = !hasPrinters
      ? 'pdf'
      : lastMode === 'pdf'
        ? 'pdf'
        : 'printer';
    setMode(nextMode);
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
    rememberedPrinter = printerName;
    rememberedCopies = copies;
    lastMode = 'printer';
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
    lastMode = 'pdf';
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
    if (busy || loading) return;
    if (mode === 'printer') {
      void runPrinterJob();
    } else {
      void runPdfJob();
    }
  });

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      if (busy || loading) return;
      const value = button.dataset.printJobMode;
      if (value !== 'printer' && value !== 'pdf') return;
      if (value === 'printer' && !hasPrinters) return;
      setError(null);
      setMode(value, true);
    });
  }

  for (const button of orientationButtons) {
    button.addEventListener('click', () => {
      if (busy || loading) return;
      const value = button.dataset.printJobOrientation;
      if (value !== 'portrait' && value !== 'landscape') return;
      options.setOrientation(value);
      syncOrientation();
    });
  }

  refreshButton.addEventListener('click', () => {
    if (busy || loading) return;
    setError(null);
    void loadPrinters(false).then(() => {
      if (!hasPrinters && mode === 'printer') setMode('pdf');
    });
  });

  closeButton.addEventListener('click', close);
  cancelButton.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });

  return { open, close };
}
