import { CUSTOM_THEME_STYLE_ID } from '../settings/custom-theme.js';
import type { ThemeTone } from '../settings/settings.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import { type PreviewOptions, renderAllMermaid } from './preview.js';

type PrintOrientation = 'portrait' | 'landscape';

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
  /** 桌面端原生系统打印对话框；未提供或返回 false 时退回 window.print() */
  showSystemPrint?: () => Promise<boolean>;
  onBeforeOpen: () => void;
}

export interface PrintPreview {
  open(): Promise<void>;
  applyOrientation(): void;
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

/** 应用内打印预览：A4 纵向/横向、干净副本与系统打印。 */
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
    if (typeof window.print !== 'function') {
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

  async function startPrint(): Promise<void> {
    const content = sheet.innerHTML;
    if (content === '') {
      void open();
      return;
    }

    dialog.close();
    printDocument.innerHTML = content;
    printDocument.dataset.orientation = orientation;
    document.body.classList.add('printing');

    // 隐私承诺：打印结果不包含自定义主题 CSS。自定义样式挂在主文档 <head> 上，
    // 克隆预览不会带走它，但 window.print() 会按整页样式表渲染，所以打印期间临时禁用。
    const customThemeNode = document.getElementById(CUSTOM_THEME_STYLE_ID);
    const customThemeStyle = customThemeNode instanceof HTMLStyleElement ? customThemeNode : null;
    const customThemeWasDisabled = customThemeStyle?.disabled ?? false;
    if (customThemeStyle !== null) customThemeStyle.disabled = true;

    let cleaned = false;
    let focusTimer: number | undefined;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener('afterprint', cleanup);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pointerdown', cleanup, true);
      window.removeEventListener('keydown', cleanup, true);
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      if (customThemeStyle !== null) customThemeStyle.disabled = customThemeWasDisabled;
      document.body.classList.remove('printing');
      printDocument.innerHTML = '';
      printDocument.removeAttribute('data-orientation');
    };
    // 系统打印对话框关闭后窗口重新获得焦点；WebView 未派发 afterprint 时兜底清理
    const onFocus = (): void => {
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(cleanup, 1200);
    };
    window.addEventListener('afterprint', cleanup);
    window.addEventListener('focus', onFocus);
    // 最后兜底：若对话框关闭后上述事件都未触发，用户下一次操作时恢复界面
    window.addEventListener('pointerdown', cleanup, true);
    window.addEventListener('keydown', cleanup, true);

    try {
      let nativeShown = false;
      if (options.showSystemPrint !== undefined) {
        try {
          nativeShown = await options.showSystemPrint();
        } catch {
          nativeShown = false;
        }
      }
      if (!nativeShown) window.print();
    } catch (error) {
      cleanup();
      toast(t('打开打印对话框失败：{error}', { error: errorMessage(error) }), 'error');
    }
  }

  cancelButton.addEventListener('click', () => dialog.close());
  confirmButton.addEventListener('click', () => {
    void startPrint();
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

  return { open, applyOrientation };
}
