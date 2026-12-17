// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createExportThemeDialog,
  type ExportThemeDialogElements,
} from '../src/export-theme-dialog.js';
import { setUiLanguage } from '../src/i18n.js';
import { fakeDialog } from './helpers.js';

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const select = document.createElement('select');
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  document.body.append(dialog, closeButton, select, cancelButton, runButton);

  const onExport = vi.fn();
  const elements: ExportThemeDialogElements = {
    dialog,
    closeButton,
    select,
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
  it('打开时填充模板选项并默认选中 default', () => {
    const ctx = setup();
    ctx.select.innerHTML = '<option value="stale">stale</option>';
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
  });

  it('选择模板后点击导出回调对应 id 并关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.select.value = 'paper';
    ctx.runButton.click();
    expect(ctx.onExport).toHaveBeenCalledWith('paper');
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
