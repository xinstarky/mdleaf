// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCsvDialog } from '../../src/editor/csv-dialog.js';
import { fakeDialog } from '../helpers.js';

function setup(convertOverride?: (text: string, header: boolean) => string) {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const input = document.createElement('textarea');
  const headerInput = document.createElement('input');
  headerInput.type = 'checkbox';
  const errorEl = document.createElement('p');
  errorEl.hidden = true;
  const previewEl = document.createElement('div');
  previewEl.hidden = true;
  const cancelButton = document.createElement('button');
  const insertButton = document.createElement('button');
  insertButton.disabled = true;
  document.body.append(
    dialog,
    closeButton,
    input,
    headerInput,
    errorEl,
    previewEl,
    cancelButton,
    insertButton,
  );

  const convert = vi.fn(
    convertOverride ??
      ((text: string, header: boolean) => {
        const rows = text.trim().split('\n');
        const cells = (line: string): string[] => line.split(',');
        const width = Math.max(...rows.map((row) => cells(row).length));
        const pad = (line: string): string => {
          const row = cells(line);
          while (row.length < width) row.push('');
          return `| ${row.join(' | ')} |`;
        };
        const body = header ? rows.slice(1) : rows;
        return [
          header ? pad(rows[0] ?? '') : `| ${new Array(width).fill('列').join(' | ')} |`,
          `| ${new Array(width).fill('---').join(' | ')} |`,
          ...body.map(pad),
        ].join('\n');
      }),
  );
  const renderMarkdown = vi.fn((markdown: string) => `<table>${markdown}</table>`);
  const onInsert = vi.fn();
  const controller = createCsvDialog({
    elements: {
      dialog,
      closeButton,
      input,
      headerInput,
      errorEl,
      previewEl,
      cancelButton,
      insertButton,
    },
    convert,
    renderMarkdown,
    onInsert,
  });

  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    input,
    headerInput,
    errorEl,
    previewEl,
    cancelButton,
    insertButton,
    convert,
    renderMarkdown,
    onInsert,
  };
}

async function flushFocus(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('csv-dialog', () => {
  it('打开时重置状态、显示对话框并聚焦输入框', async () => {
    const ctx = setup();
    ctx.input.value = 'old';
    ctx.headerInput.checked = false;
    ctx.errorEl.textContent = 'err';
    ctx.errorEl.hidden = false;
    ctx.previewEl.innerHTML = '<p>old</p>';
    ctx.previewEl.hidden = false;
    ctx.insertButton.disabled = false;

    ctx.controller.open();
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.input.value).toBe('');
    expect(ctx.headerInput.checked).toBe(true);
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.errorEl.textContent).toBe('');
    expect(ctx.previewEl.hidden).toBe(true);
    expect(ctx.previewEl.childElementCount).toBe(0);
    expect(ctx.insertButton.disabled).toBe(true);
    await flushFocus();
    expect(document.activeElement).toBe(ctx.input);
  });

  it('输入时实时更新预览并启用插入', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.input.value = 'a,b\n1,2';
    ctx.input.dispatchEvent(new Event('input'));

    expect(ctx.convert).toHaveBeenCalledWith('a,b\n1,2', true);
    expect(ctx.previewEl.hidden).toBe(false);
    expect(ctx.previewEl.innerHTML).toBe('<table>| a | b |\n| --- | --- |\n| 1 | 2 |</table>');
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.insertButton.disabled).toBe(false);
  });

  it('切换表头复选会重新计算预览', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.input.value = 'a,b\n1,2';
    ctx.input.dispatchEvent(new Event('input'));
    expect(ctx.convert).toHaveBeenLastCalledWith('a,b\n1,2', true);

    ctx.headerInput.checked = false;
    ctx.headerInput.dispatchEvent(new Event('change'));
    expect(ctx.convert).toHaveBeenLastCalledWith('a,b\n1,2', false);
    expect(ctx.previewEl.innerHTML).toContain('| 列 | 列 |');
    expect(ctx.previewEl.innerHTML).toContain('| a | b |');
  });

  it('空输入隐藏预览并禁用插入', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.input.value = 'a,b';
    ctx.input.dispatchEvent(new Event('input'));
    expect(ctx.insertButton.disabled).toBe(false);

    ctx.input.value = '   ';
    ctx.input.dispatchEvent(new Event('input'));
    expect(ctx.previewEl.hidden).toBe(true);
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.insertButton.disabled).toBe(true);
  });

  it('转换抛错时展示错误并禁用插入', () => {
    const ctx = setup(() => {
      throw new Error('bad csv');
    });
    ctx.controller.open();
    ctx.input.value = 'a,b';
    ctx.input.dispatchEvent(new Event('input'));

    expect(ctx.errorEl.hidden).toBe(false);
    expect(ctx.errorEl.textContent).toBe('CSV 转换失败：bad csv');
    expect(ctx.previewEl.hidden).toBe(true);
    expect(ctx.insertButton.disabled).toBe(true);
  });

  it('插入按钮调用 onInsert 并关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.input.value = 'a,b\n1,2';
    ctx.input.dispatchEvent(new Event('input'));
    ctx.insertButton.click();

    expect(ctx.onInsert).toHaveBeenCalledWith('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(ctx.close).toHaveBeenCalledTimes(1);

    // 空状态下点击不触发回调
    ctx.controller.open();
    ctx.insertButton.click();
    expect(ctx.onInsert).toHaveBeenCalledTimes(1);
  });

  it('取消、关闭按钮与 Esc 都会关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.cancelButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.controller.open();
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(2);

    ctx.controller.open();
    ctx.dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(ctx.close).toHaveBeenCalledTimes(3);
  });

  it('预览渲染抛错时回退为纯文本且仍可插入', () => {
    const ctx = setup();
    ctx.renderMarkdown.mockImplementation(() => {
      throw new Error('render failed');
    });
    ctx.controller.open();
    ctx.input.value = 'a,b\n1,2';
    ctx.input.dispatchEvent(new Event('input'));

    expect(ctx.previewEl.textContent).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(ctx.previewEl.hidden).toBe(false);
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.insertButton.disabled).toBe(false);
    ctx.insertButton.click();
    expect(ctx.onInsert).toHaveBeenCalledTimes(1);
  });
});
