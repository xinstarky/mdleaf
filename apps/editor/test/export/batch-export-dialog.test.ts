// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type BatchExportDialogElements,
  createBatchExportDialog,
} from '../../src/export/batch-export-dialog.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { fakeDialog } from '../helpers.js';

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const formatSelect = document.createElement('select');
  const closeButton = document.createElement('button');
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  document.body.append(dialog, formatSelect, closeButton, cancelButton, runButton);

  const onExport = vi.fn();
  const elements: BatchExportDialogElements = {
    dialog,
    formatSelect,
    closeButton,
    cancelButton,
    runButton,
  };
  const controller = createBatchExportDialog({ elements, onExport });
  return {
    controller,
    dialog,
    showModal,
    close,
    formatSelect,
    closeButton,
    cancelButton,
    runButton,
    onExport,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  setUiLanguage('zh');
});

describe('batch-export-dialog', () => {
  it('打开时填充格式选项并默认选中 html', () => {
    const ctx = setup();
    ctx.formatSelect.innerHTML = '<option value="stale">stale</option>';
    ctx.controller.open();
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    const options = [...ctx.formatSelect.options];
    expect(options.map((option) => option.value)).toEqual(['html', 'pdf', 'both']);
    expect(options.map((option) => option.textContent)).toEqual([
      '仅 HTML',
      '仅 PDF',
      'HTML + PDF',
    ]);
    expect(ctx.formatSelect.value).toBe('html');
  });

  it('英文界面下选项文案使用翻译', () => {
    setUiLanguage('en');
    const ctx = setup();
    ctx.controller.open();
    expect([...ctx.formatSelect.options].map((option) => option.textContent)).toEqual([
      'HTML only',
      'PDF only',
      'HTML + PDF',
    ]);
  });

  it('选择格式后点击导出回调对应格式并关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.formatSelect.value = 'both';
    ctx.runButton.click();
    expect(ctx.onExport).toHaveBeenCalledWith('both');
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
