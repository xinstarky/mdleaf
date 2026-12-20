// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PromptTemplate } from '../../src/ai/ai-writing.js';
import {
  createPromptTemplateDialog,
  type PromptTemplateDialogElements,
} from '../../src/ai/prompt-template-dialog.js';
import { fakeDialog } from '../helpers.js';

const TEMPLATES: PromptTemplate[] = [
  { name: '要点提炼', prompt: '请提炼要点' },
  { name: '自定义模板', prompt: '请自定义处理' },
];

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const select = document.createElement('select');
  const preview = document.createElement('p');
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  document.body.append(dialog, closeButton, select, preview, cancelButton, runButton);

  const onRun = vi.fn();
  const elements: PromptTemplateDialogElements = {
    dialog,
    closeButton,
    select,
    preview,
    cancelButton,
    runButton,
  };
  const controller = createPromptTemplateDialog({ elements, onRun });
  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    select,
    preview,
    cancelButton,
    runButton,
    onRun,
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('prompt-template-dialog', () => {
  it('打开时填充选项并默认选中第一个，展示对应提示词', () => {
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    const options = [...ctx.select.options];
    expect(options.map((option) => option.textContent)).toEqual(['要点提炼', '自定义模板']);
    expect(ctx.select.value).toBe('0');
    expect(ctx.preview.textContent).toBe('请提炼要点');
  });

  it('切换选项更新提示词预览', () => {
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    ctx.select.value = '1';
    ctx.select.dispatchEvent(new Event('change'));
    expect(ctx.preview.textContent).toBe('请自定义处理');
  });

  it('点击运行回调当前模板并关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    ctx.select.value = '1';
    ctx.select.dispatchEvent(new Event('change'));
    ctx.runButton.click();
    expect(ctx.onRun).toHaveBeenCalledWith(TEMPLATES[1]);
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('取消、关闭与 Esc 都会关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    ctx.cancelButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(2);

    const cancelEvent = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(ctx.close).toHaveBeenCalledTimes(3);
  });

  it('没有模板时预览为空且运行不回调', () => {
    const ctx = setup();
    ctx.controller.open([]);
    expect(ctx.select.options).toHaveLength(0);
    expect(ctx.preview.textContent).toBe('');
    ctx.runButton.click();
    expect(ctx.onRun).not.toHaveBeenCalled();
    expect(ctx.close).not.toHaveBeenCalled();
  });
});
