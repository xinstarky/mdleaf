// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createExportThemeDialog,
  type ExportThemeDialogElements,
} from '../../src/export/export-theme-dialog.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { fakeDialog } from '../helpers.js';

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const select = document.createElement('select');
  const tocCheckbox = document.createElement('input');
  tocCheckbox.type = 'checkbox';
  const headerInput = document.createElement('input');
  const footerInput = document.createElement('input');
  const paperSelect = document.createElement('select');
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  document.body.append(
    dialog,
    closeButton,
    select,
    tocCheckbox,
    headerInput,
    footerInput,
    paperSelect,
    cancelButton,
    runButton,
  );

  const onExport = vi.fn();
  const elements: ExportThemeDialogElements = {
    dialog,
    closeButton,
    select,
    tocCheckbox,
    headerInput,
    footerInput,
    paperSelect,
    cancelButton,
    runButton,
  };
  const controller = createExportThemeDialog({ elements, onExport });
  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    select,
    tocCheckbox,
    headerInput,
    footerInput,
    paperSelect,
    cancelButton,
    runButton,
    onExport,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  setUiLanguage('zh');
});

describe('export-theme-dialog', () => {
  it('打开时填充模板与纸张选项并重置默认值', () => {
    const ctx = setup();
    ctx.select.innerHTML = '<option value="stale">stale</option>';
    ctx.paperSelect.innerHTML = '<option value="stale">stale</option>';
    ctx.tocCheckbox.checked = true;
    ctx.headerInput.value = '旧页眉';
    ctx.footerInput.value = '旧页脚';
    ctx.controller.open();
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    const options = [...ctx.select.options];
    expect(options.map((option) => option.value)).toEqual(['default', 'paper', 'dark']);
    expect(options.map((option) => option.textContent)).toEqual([
      '默认（跟随系统）',
      '暖纸阅读',
      '深色演示',
    ]);
    expect(ctx.select.value).toBe('default');

    const papers = [...ctx.paperSelect.options];
    expect(papers.map((option) => option.value)).toEqual(['a4', 'a4-landscape', 'letter', 'a5']);
    expect(papers.map((option) => option.textContent)).toEqual([
      'A4 纵向',
      'A4 横向',
      'Letter 纵向',
      'A5 纵向',
    ]);
    expect(ctx.paperSelect.value).toBe('a4');
    expect(ctx.tocCheckbox.checked).toBe(false);
    expect(ctx.headerInput.value).toBe('');
    expect(ctx.footerInput.value).toBe('');
  });

  it('英文界面下选项文案使用翻译', () => {
    setUiLanguage('en');
    const ctx = setup();
    ctx.controller.open();
    expect([...ctx.select.options].map((option) => option.textContent)).toEqual([
      'Default (follow system)',
      'Warm paper reading',
      'Dark presentation',
    ]);
    expect([...ctx.paperSelect.options].map((option) => option.textContent)).toEqual([
      'A4 portrait',
      'A4 landscape',
      'Letter portrait',
      'A5 portrait',
    ]);
  });

  it('填写模板与布局选项后点击导出回调对应配置并关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.select.value = 'paper';
    ctx.tocCheckbox.checked = true;
    ctx.headerInput.value = '  我的页眉  ';
    ctx.footerInput.value = ' 页脚 ';
    ctx.paperSelect.value = 'letter';
    ctx.runButton.click();
    expect(ctx.onExport).toHaveBeenCalledWith({
      templateId: 'paper',
      layout: {
        includeToc: true,
        header: '我的页眉',
        footer: '页脚',
        paper: 'letter',
      },
    });
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('取消、关闭按钮与 Esc 都会关闭且不触发导出', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.cancelButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.controller.open();
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(2);

    ctx.controller.open();
    ctx.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(ctx.close).toHaveBeenCalledTimes(3);
    expect(ctx.onExport).not.toHaveBeenCalled();
  });
});
