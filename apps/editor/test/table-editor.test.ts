// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorHandle } from '../src/editor.js';
import { createTableEditor } from '../src/table-editor.js';
import { fakeDialog } from './helpers.js';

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
  const addRow = document.createElement('button');
  const addCol = document.createElement('button');
  const delRow = document.createElement('button');
  const delCol = document.createElement('button');
  const cancel = document.createElement('button');
  const closeButton = document.createElement('button');

  const tableEditor = createTableEditor({
    editor,
    elements: { dialog, form, grid, addRow, addCol, delRow, delCol, cancel, close: closeButton },
  });

  return {
    tableEditor,
    dialog,
    showModal,
    close,
    form,
    grid,
    addRow,
    addCol,
    delRow,
    delCol,
    dispatch,
    insertTable,
    focus,
    state,
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('table-editor', () => {
  it('光标在表格内时打开并渲染单元格', () => {
    const { tableEditor, showModal, grid } = setup(TABLE, TABLE.indexOf('香蕉'));
    tableEditor.open();

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(grid.querySelectorAll('select')).toHaveLength(2);
    expect(grid.querySelectorAll('input')).toHaveLength(6);
    expect(grid.querySelector<HTMLInputElement>('input')?.value).toBe('名称');
    expect(grid.querySelectorAll('select')[1]?.value).toBe('right');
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

  it('增删行列会重排网格', () => {
    const { tableEditor, grid, addRow, addCol, delRow, delCol } = setup(
      TABLE,
      TABLE.indexOf('香蕉'),
    );
    tableEditor.open();

    addRow.click();
    expect(grid.querySelectorAll('input')).toHaveLength(8);
    addCol.click();
    expect(grid.querySelectorAll('input')).toHaveLength(12);
    expect(grid.querySelectorAll('select')).toHaveLength(3);

    delRow.click();
    expect(grid.querySelectorAll('input')).toHaveLength(9);
    delCol.click();
    expect(grid.querySelectorAll('input')).toHaveLength(6);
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
