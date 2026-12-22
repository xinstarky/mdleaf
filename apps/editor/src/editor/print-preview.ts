import { CUSTOM_THEME_STYLE_ID } from '../settings/custom-theme.js';
import type { ThemeTone } from '../settings/settings.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import { type PreviewOptions, renderAllMermaid } from './preview.js';

export type PrintOrientation = 'portrait' | 'landscape';

export interface PrintPreviewOptions {
  getFileName: () => string;
  preview: HTMLElement;
  previewOptions: () => PreviewOptions;
  getTheme: () => ThemeTone;
  dialog: HTMLDialogElement;
  sheet: HTMLElement;
  document: HTMLElement;
  title: HTMLElement;
  meta: HTMLElement;
  cancelButton: HTMLElement;
  confirmButton: HTMLButtonElement;
  orientationButtons: readonly HTMLButtonElement[];
  /** 桌面端确认后打开应用内打印窗口；未提供时退回浏览器打印 */
  onConfirm?: () => void;
  onBeforeOpen: () => void;
}

export interface PrintPreview {
  open(): Promise<void>;
  applyOrientation(): void;
  getOrientation(): PrintOrientation;
  setOrientation(orientation: PrintOrientation): void;
  /** 生成仅供打印管道使用的干净文档，返回清理函数 */
  preparePrintDocument(): () => void;
  close(): void;
}

/**
 * 通过 CSSOM 写入 @page，避免新增内联 <style>。
 * Tauri 的 CSP 会在页面含内联样式时启用 nonce，导致 CodeMirror 动态注入的
 * 样式表被浏览器拦截；使用已加载的外部样式表插入规则最稳妥。
 */
function setPrintPageRule(rule: string): void {
  const sheet = [...document.styleSheets].find(
    (candidate) => candidate.href?.endsWith('/styles/print-presentation.css') === true,
  );
  if (sheet !== undefined) {
    try {
      for (let index = sheet.cssRules.length - 1; index >= 0; index -= 1) {
        const target = sheet.cssRules[index];
        if (target !== undefined && target.type === CSSRule.PAGE_RULE) sheet.deleteRule(index);
      }
      sheet.insertRule(rule, sheet.cssRules.length);
      return;
    } catch {
      /* 样式表不可编辑时退回 DOM 注入 */
    }
  }

  let element = document.getElementById('print-page-style') as HTMLStyleElement | null;
  if (element === null) {
    element = document.createElement('style');
    element.id = 'print-page-style';
    document.head.append(element);
  }
  element.textContent = rule;
}

/** 应用内打印预览：A4 纵向/横向、干净副本与打印文档准备。 */
export function createPrintPreview(options: PrintPreviewOptions): PrintPreview {
  const {
    dialog,
    sheet,
    document: printDocument,
    title,
    meta,
    cancelButton,
    confirmButton,
    orientationButtons,
  } = options;
  let orientation: PrintOrientation = 'portrait';

  function applyOrientation(): void {
    const landscape = orientation === 'landscape';
    sheet.dataset.orientation = orientation;
    meta.textContent = t(landscape ? 'A4 · 横向' : 'A4 · 纵向');
    for (const button of orientationButtons) {
      const active = button.dataset.printOrientation === orientation;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    setPrintPageRule(
      landscape
        ? '@page { size: A4 landscape; margin: 12mm 14mm 14mm; }'
        : '@page { size: A4 portrait; margin: 16mm 15mm 18mm; }',
    );
  }

  function setOrientation(next: PrintOrientation): void {
    orientation = next;
    applyOrientation();
  }

  /** Mermaid 在深色主题下会内联深色配色；打印纸张始终是浅色，这里换成浅色 */
  function lightenMermaid(clone: HTMLElement): void {
    if (options.getTheme() !== 'dark') return;
    for (const style of clone.querySelectorAll<SVGStyleElement>('.mermaid svg style')) {
      style.textContent = (style.textContent ?? '')
        .replaceAll('#ccc', '#334155')
        .replaceAll('#1f2020', '#f1f5f9')
        .replaceAll('#81B1DB', '#64748b')
        .replaceAll('lightgrey', '#94a3b8')
        .replaceAll('#F9FFFE', '#334155')
        .replaceAll('#ddd', '#52525b')
        .replaceAll('#a44141', '#b91c1c')
        .replace(/hsl\(0,\s*0%,\s*34\.4117647059%\)/gu, 'hsl(210, 20%, 96%)')
        .replace(/rgba\(87\.75,\s*87\.75,\s*87\.75,\s*0\.5\)/gu, 'rgba(226, 232, 240, 0.75)')
        .replace(/hsl\(180,\s*1\.5873015873%,\s*28\.3529411765%\)/gu, 'hsl(210, 20%, 97%)')
        .replace(/rgba\(255,\s*255,\s*255,\s*0\.25\)/gu, 'rgba(100, 116, 139, 0.28)');
    }
  }

  /** 打印/预览用的干净副本：去掉交互控件，保留高亮、公式和图表 */
  function printContent(): HTMLElement {
    const clone = options.preview.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');

    for (const element of clone.querySelectorAll('.heading-anchor, .code-copy, .diagram-error')) {
      element.remove();
    }
    for (const head of clone.querySelectorAll('.code-head')) head.remove();

    for (const box of clone.querySelectorAll<HTMLInputElement>('input.task-checkbox')) {
      box.disabled = true;
      box.classList.add('print-task-checkbox');
      box.removeAttribute('aria-label');
      box.removeAttribute('title');
    }
    for (const image of clone.querySelectorAll<HTMLImageElement>('img')) {
      image.classList.remove('zoomable');
      image.removeAttribute('loading');
      image.removeAttribute('decoding');
    }

    lightenMermaid(clone);
    return clone;
  }

  async function open(): Promise<void> {
    options.onBeforeOpen();
    if (options.onConfirm === undefined && typeof window.print !== 'function') {
      toast(t('当前环境不支持打印'), 'error');
      return;
    }
    title.textContent = t(options.getFileName());
    await renderAllMermaid(options.preview, options.previewOptions());
    sheet.innerHTML = printContent().innerHTML;
    applyOrientation();
    sheet.parentElement?.scrollTo({ top: 0 });
    if (!dialog.open) dialog.showModal();
    confirmButton.focus();
  }

  /** 把当前预览副本放进只供打印媒体显示的容器，返回幂等清理函数 */
  function preparePrintDocument(): () => void {
    printDocument.innerHTML = sheet.innerHTML;
    printDocument.dataset.orientation = orientation;
    document.body.classList.add('printing');

    // 隐私承诺：打印结果不包含自定义主题 CSS。自定义样式挂在主文档 <head> 上，
    // 克隆预览不会带走它，但打印会按整页样式表渲染，所以打印期间临时禁用。
    const customThemeNode = document.getElementById(CUSTOM_THEME_STYLE_ID);
    const customThemeStyle = customThemeNode instanceof HTMLStyleElement ? customThemeNode : null;
    const customThemeWasDisabled = customThemeStyle?.disabled ?? false;
    if (customThemeStyle !== null) customThemeStyle.disabled = true;

    let cleaned = false;
    return () => {
      if (cleaned) return;
      cleaned = true;
      if (customThemeStyle !== null) customThemeStyle.disabled = customThemeWasDisabled;
      document.body.classList.remove('printing');
      printDocument.innerHTML = '';
      printDocument.removeAttribute('data-orientation');
    };
  }

  /** 浏览器环境（或未接应用内打印窗口时）退回 window.print() */
  function startBrowserPrint(): void {
    if (sheet.innerHTML === '') {
      void open();
      return;
    }
    const cleanup = preparePrintDocument();
    const onAfterPrint = (): void => {
      cleanup();
      window.removeEventListener('afterprint', onAfterPrint);
    };
    window.addEventListener('afterprint', onAfterPrint);
    try {
      window.print();
    } catch (error) {
      onAfterPrint();
      toast(t('打开打印对话框失败：{error}', { error: errorMessage(error) }), 'error');
    }
  }

  cancelButton.addEventListener('click', () => dialog.close());
  confirmButton.addEventListener('click', () => {
    if (options.onConfirm !== undefined) {
      options.onConfirm();
      return;
    }
    startBrowserPrint();
  });
  dialog.addEventListener('close', () => {
    sheet.innerHTML = '';
  });
  for (const button of orientationButtons) {
    button.addEventListener('click', () => {
      const value = button.dataset.printOrientation;
      if (value !== 'portrait' && value !== 'landscape') return;
      orientation = value;
      applyOrientation();
    });
  }

  return {
    open,
    applyOrientation,
    getOrientation: () => orientation,
    setOrientation,
    preparePrintDocument,
    close: () => dialog.close(),
  };
}
