import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import {
  isColorMode,
  isDuplex,
  isMarginPreset,
  isPaperSize,
  normalizePageRanges,
  PAGES_PER_SIDE_OPTIONS,
  type PrintSettings,
  paperSummary,
} from './print-settings.js';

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
  collationSelect: HTMLSelectElement;
  duplexSelect: HTMLSelectElement;
  paperSelect: HTMLSelectElement;
  marginSelect: HTMLSelectElement;
  scaleSelect: HTMLSelectElement;
  pagesPerSideSelect: HTMLSelectElement;
  colorSelect: HTMLSelectElement;
  pageRangesInput: HTMLInputElement;
  backgroundsInput: HTMLInputElement;
  headerFooterInput: HTMLInputElement;
  emptyHint: HTMLElement;
  errorMessageEl: HTMLElement;
  getFileName: () => string;
  getSettings: () => PrintSettings;
  updateSettings: (patch: Partial<PrintSettings>) => void;
  listPrinters: () => Promise<PrinterList>;
  beforeJob: () => () => void;
  printToPrinter: (printerName: string, copies: number, settings: PrintSettings) => Promise<void>;
  pickPdfPath: (defaultName: string) => Promise<string | null>;
  printToPdf: (pdfPath: string, settings: PrintSettings) => Promise<void>;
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

/** 应用内打印窗口：打印机/PDF、份数、纸张、页边距、缩放、页码范围与高级打印选项 */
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

  function parsedCopies(): number {
    const parsed = Number.parseInt(copiesInput.value, 10);
    return Number.isFinite(parsed) ? parsed : 1;
  }

  function syncPaperSummary(): void {
    const settings = options.getSettings();
    paperLabel.textContent = paperSummary(settings);
    for (const button of orientationButtons) {
      const active = button.dataset.printJobOrientation === settings.orientation;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  function populateControlsFromSettings(): void {
    const settings = options.getSettings();
    paperSelect.value = settings.paperSize;
    marginSelect.value = settings.margins;
    scaleSelect.value = String(settings.scale);
    pagesPerSideSelect.value = String(settings.pagesPerSide);
    colorSelect.value = settings.colorMode;
    duplexSelect.value = settings.duplex;
    collationSelect.value = settings.collate ? 'collated' : 'uncollated';
    pageRangesInput.value = settings.pageRanges;
    backgroundsInput.checked = settings.backgrounds;
    headerFooterInput.checked = settings.headerFooter;
    syncPaperSummary();
  }

  function applyControls(): void {
    for (const button of modeButtons) {
      const active = button.dataset.printJobMode === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.disabled =
        busy || loading || (!hasPrinters && button.dataset.printJobMode === 'printer');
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
    collationSelect.disabled = busy || loading || parsedCopies() <= 1;
    duplexSelect.disabled = busy || loading;
    paperSelect.disabled = busy || loading;
    marginSelect.disabled = busy || loading;
    scaleSelect.disabled = busy || loading;
    pagesPerSideSelect.disabled = busy || loading;
    colorSelect.disabled = busy || loading;
    pageRangesInput.disabled = busy || loading;
    backgroundsInput.disabled = busy || loading;
    headerFooterInput.disabled = busy || loading;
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

  type CollectResult = { ok: true; settings: PrintSettings } | { ok: false; message: string };

  function collectSettings(): CollectResult {
    const current = options.getSettings();
    const ranges = normalizePageRanges(pageRangesInput.value);
    if (!ranges.ok) return ranges;
    const scaleRaw = Number(scaleSelect.value);
    const pagesPerSideRaw = Number(pagesPerSideSelect.value);
    const settings: PrintSettings = {
      ...current,
      paperSize: isPaperSize(paperSelect.value) ? paperSelect.value : current.paperSize,
      margins: isMarginPreset(marginSelect.value) ? marginSelect.value : current.margins,
      scale: Number.isFinite(scaleRaw)
        ? Math.min(200, Math.max(10, Math.round(scaleRaw)))
        : current.scale,
      pagesPerSide: PAGES_PER_SIDE_OPTIONS.includes(pagesPerSideRaw)
        ? pagesPerSideRaw
        : current.pagesPerSide,
      pageRanges: ranges.value,
      colorMode: isColorMode(colorSelect.value) ? colorSelect.value : current.colorMode,
      duplex: isDuplex(duplexSelect.value) ? duplexSelect.value : current.duplex,
      collate: collationSelect.value !== 'uncollated',
      backgrounds: backgroundsInput.checked,
      headerFooter: headerFooterInput.checked,
    };
    options.updateSettings(settings);
    pageRangesInput.value = ranges.value;
    syncPaperSummary();
    return { ok: true, settings };
  }

  function applySettingsFromControls(): void {
    if (busy || loading) return;
    setError(null);
    const collected = collectSettings();
    if (!collected.ok) setError(collected.message);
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
    populateControlsFromSettings();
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
    const nextMode: PrintJobMode = !hasPrinters ? 'pdf' : lastMode === 'pdf' ? 'pdf' : 'printer';
    setMode(nextMode);
    submitButton.focus();
  }

  function finish(): void {
    if (dialog.open) dialog.close();
    options.onDone?.();
  }

  async function runPrinterJob(settings: PrintSettings): Promise<void> {
    const printerName = printerSelect.value.trim();
    if (printerName === '') {
      setError(t('未选择打印机'));
      return;
    }
    const copies = Math.min(99, Math.max(1, parsedCopies()));
    copiesInput.value = String(copies);
    rememberedPrinter = printerName;
    rememberedCopies = copies;
    lastMode = 'printer';
    setError(null);
    setBusy(true, '正在打印…');
    const cleanup = options.beforeJob();
    try {
      await options.printToPrinter(printerName, copies, settings);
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

  async function runPdfJob(settings: PrintSettings): Promise<void> {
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
      await options.printToPdf(pdfPath, settings);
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
    const collected = collectSettings();
    if (!collected.ok) {
      setError(collected.message);
      pageRangesInput.focus();
      return;
    }
    setError(null);
    if (mode === 'printer') {
      void runPrinterJob(collected.settings);
    } else {
      void runPdfJob(collected.settings);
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
      setError(null);
      options.updateSettings({ orientation: value });
      syncPaperSummary();
    });
  }

  for (const control of [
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
  ]) {
    control.addEventListener('change', applySettingsFromControls);
  }
  copiesInput.addEventListener('input', () => {
    if (!busy && !loading) applyControls();
  });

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
