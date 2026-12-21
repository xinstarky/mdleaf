// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorHandle } from '../../src/editor/editor.js';
import { createTableEditor } from '../../src/editor/table-dialog.js';
import { fakeDialog } from '../helpers.js';

const TABLE = ['| 名称 | 数量 |', '| :--- | ---: |', '| 苹果 | 3 |', '| 香蕉 | 5 |'].join('\n');

function setup(source: string, cursor: number) {
  const { dialog, showModal, close } = fakeDialog();

  const state = { value: source, cursor };
  const dispatch = vi.fn((transaction: { changes: { insert: string } }) => {
    state.value = transaction.changes.insert;
  });
  const insertTable = vi.fn(() => {
    state.value = TABLE;
    state.cursor = 0;
  });
  const focus = vi.fn();
  const editor = {
    getValue: () => state.value,
    getCursor: () => state.cursor,
    insertTable,
    focus,
    view: { dispatch },
  } as unknown as EditorHandle;

  const form = document.createElement('form');
  const grid = document.createElement('div');
  const summary = document.createElement('span');
  const addRow = document.createElement('button');
  const addCol = document.createElement('button');
  const cancel = document.createElement('button');
  const closeButton = document.createElement('button');
  for (const button of [addRow, addCol, cancel, closeButton]) button.type = 'button';
  form.append(grid, summary, addRow, addCol, cancel, closeButton);
  dialog.append(form);
  document.body.append(dialog);

  const tableEditor = createTableEditor({
    editor,
    elements: { dialog, form, grid, summary, addRow, addCol, cancel, close: closeButton },
  });

  return {
    tableEditor,
    dialog,
    showModal,
    close,
    form,
    grid,
    summary,
    addRow,
    addCol,
    dispatch,
    insertTable,
    focus,
    state,
  };
}

function inputs(grid: HTMLElement): HTMLInputElement[] {
  return [...grid.querySelectorAll<HTMLInputElement>('input')];
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('table-editor', () => {
  it('光标在表格内时打开并渲染单元格、表头与删除按钮', () => {
    const { tableEditor, showModal, grid, summary } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(grid.querySelectorAll('select')).toHaveLength(2);
    expect(grid.querySelectorAll('input')).toHaveLength(6);
    expect(grid.querySelector<HTMLInputElement>('input')?.value).toBe('名称');
    expect(grid.querySelectorAll('select')[1]?.value).toBe('right');
    expect(grid.querySelectorAll('.table-col-head')).toHaveLength(2);
    expect(grid.querySelectorAll('.table-col-del')).toHaveLength(2);
    expect(grid.querySelectorAll('.table-row-del')).toHaveLength(3);
    expect([...grid.querySelectorAll('.table-row-label')].map((node) => node.textContent)).toEqual([
      '表头',
      '1',
      '2',
    ]);
    expect(grid.querySelectorAll('input.table-head')).toHaveLength(2);
    expect(summary.textContent).toBe('2 列 · 3 行');
  });

  it('提交后写回源码并关闭', () => {
    const { tableEditor, form, grid, dispatch, close } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    const first = grid.querySelector<HTMLInputElement>('input');
    first!.value = '品名';
    first!.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('submit', { cancelable: true }));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]?.[0].changes.insert).toContain('品名');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('可以精确删除指定行，数据与对齐保持正确', () => {
    const { tableEditor, grid } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    // 删除中间数据行「苹果」
    grid.querySelectorAll<HTMLButtonElement>('.table-row-del')[1]?.click();
    expect(inputs(grid).map((input) => input.value)).toEqual(['名称', '数量', '香蕉', '5']);
    expect(grid.querySelectorAll('.table-row-label')[1]?.textContent).toBe('1');
    expect(
      [...grid.querySelectorAll<HTMLSelectElement>('select')].map((select) => select.value),
    ).toEqual(['left', 'right']);

    // 删除表头行，原第二行成为新表头
    grid.querySelectorAll<HTMLButtonElement>('.table-row-del')[0]?.click();
    expect(inputs(grid).map((input) => input.value)).toEqual(['香蕉', '5']);
    expect(grid.querySelector('input')?.classList.contains('table-head')).toBe(true);
    expect(grid.querySelectorAll('.table-row-label')).toHaveLength(1);
    expect(grid.querySelector('.table-row-label')?.textContent).toBe('表头');

    const remainingDelete = grid.querySelector<HTMLButtonElement>('.table-row-del');
    expect(remainingDelete?.disabled).toBe(true);
    remainingDelete?.click();
    expect(inputs(grid).map((input) => input.value)).toEqual(['香蕉', '5']);
  });

  it('可以精确删除指定列，至少保留一列', () => {
    const { tableEditor, grid, addCol } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    addCol.click();
    expect(grid.querySelectorAll('select')).toHaveLength(3);
    expect(inputs(grid).map((input) => input.value)).toEqual([
      '名称',
      '数量',
      '',
      '苹果',
      '3',
      '',
      '香蕉',
      '5',
      '',
    ]);

    // 删除中间列「数量」
    grid.querySelectorAll<HTMLButtonElement>('.table-col-del')[1]?.click();
    expect(inputs(grid).map((input) => input.value)).toEqual(['名称', '', '苹果', '', '香蕉', '']);
    expect(
      [...grid.querySelectorAll<HTMLSelectElement>('select')].map((select) => select.value),
    ).toEqual(['left', 'default']);

    // 继续删除到只剩一列，剩余删除按钮禁用
    grid.querySelectorAll<HTMLButtonElement>('.table-col-del')[1]?.click();
    expect(grid.querySelectorAll('select')).toHaveLength(1);
    expect(inputs(grid).map((input) => input.value)).toEqual(['名称', '苹果', '香蕉']);
    const remainingDelete = grid.querySelector<HTMLButtonElement>('.table-col-del');
    expect(remainingDelete?.disabled).toBe(true);
    remainingDelete?.click();
    expect(grid.querySelectorAll('input')).toHaveLength(3);
  });

  it('添加行列后追加空数据并聚焦新单元格', () => {
    const { tableEditor, grid, addRow, addCol } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    addRow.click();
    expect(grid.querySelectorAll('input')).toHaveLength(8);
    const lastRowFirst = grid.querySelector<HTMLInputElement>(
      'input[data-table-row="3"][data-table-col="0"]',
    );
    expect(lastRowFirst?.value).toBe('');
    expect(document.activeElement).toBe(lastRowFirst);

    addCol.click();
    expect(grid.querySelectorAll('input')).toHaveLength(12);
    expect(grid.querySelectorAll('select')).toHaveLength(3);
    expect(
      [...grid.querySelectorAll<HTMLSelectElement>('select')].map((select) => select.value),
    ).toEqual(['left', 'right', 'default']);
    const newHead = grid.querySelector<HTMLInputElement>(
      'input[data-table-row="0"][data-table-col="2"]',
    );
    expect(newHead?.value).toBe('');
    expect(document.activeElement).toBe(newHead);
  });

  it('删除行列后聚焦相邻单元格', () => {
    const { tableEditor, grid } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    const target = grid.querySelector<HTMLInputElement>(
      'input[data-table-row="1"][data-table-col="1"]',
    );
    target?.focus();
    target?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    grid.querySelectorAll<HTMLButtonElement>('.table-row-del')[1]?.click();

    const adjacent = grid.querySelector<HTMLInputElement>(
      'input[data-table-row="1"][data-table-col="1"]',
    );
    expect(adjacent?.value).toBe('5');
    expect(document.activeElement).toBe(adjacent);

    grid.querySelectorAll<HTMLButtonElement>('.table-col-del')[1]?.click();
    const header = grid.querySelector<HTMLInputElement>(
      'input[data-table-row="0"][data-table-col="0"]',
    );
    expect(document.activeElement).toBe(header);
    expect(grid.contains(document.activeElement)).toBe(true);
  });

  it('修改列对齐后提交输出正确的 Markdown 对齐规则', () => {
    const { tableEditor, form, grid, dispatch } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    const [first, second] = grid.querySelectorAll<HTMLSelectElement>('select');
    first!.value = 'center';
    first!.dispatchEvent(new Event('change'));
    second!.value = 'left';
    second!.dispatchEvent(new Event('change'));
    form.dispatchEvent(new Event('submit', { cancelable: true }));

    const markdown = dispatch.mock.calls[0]?.[0].changes.insert as string;
    expect(markdown.split('\n')[1]).toBe('| :---: | :--- |');
  });

  it('输入框 Enter/Shift+Enter 切换焦点，Ctrl+Enter 提交', () => {
    const { tableEditor, grid, dispatch } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    const all = inputs(grid);
    const first = all[0]!;
    const second = all[1]!;
    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(second);

    second.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(first);

    first.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('光标不在表格内时先插入表格', () => {
    const { tableEditor, insertTable } = setup('正文', 0);
    tableEditor.open();
    expect(insertTable).toHaveBeenCalledTimes(1);
  });

  it('关闭后清空编辑状态并聚焦编辑器', () => {
    const { tableEditor, grid, form, dialog, focus } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();
    expect(grid.querySelectorAll('input')).toHaveLength(6);

    dialog.dispatchEvent(new Event('close'));
    expect(focus).toHaveBeenCalledTimes(1);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(grid.querySelectorAll('input')).toHaveLength(6);
  });
});
