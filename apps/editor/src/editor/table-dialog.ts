import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import type { EditorHandle } from './editor.js';
import { type EditableTable, findTableAt, formatTable, type TableAlign } from './table-model.js';

interface TableEditorElements {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  grid: HTMLElement;
  summary?: HTMLElement;
  addRow: HTMLButtonElement;
  addCol: HTMLButtonElement;
  cancel: HTMLButtonElement;
  close: HTMLButtonElement;
}

export interface TableEditorOptions {
  editor: EditorHandle;
  elements: TableEditorElements;
}

export interface TableEditor {
  open(): void;
}

const ROW_LABEL_WIDTH = 30;
const DELETE_COL_WIDTH = 32;
const CELL_MIN_WIDTH = 140;
const CELL_GAP = 6;

/** 表格可视化编辑：光标在表格内时编辑原表格，否则先插入再打开。 */
export function createTableEditor(options: TableEditorOptions): TableEditor {
  const { editor, elements } = options;
  const { dialog, form, grid, summary, addRow, addCol, cancel, close } = elements;
  let table: EditableTable | null = null;
  /** 记录最近聚焦的数据列，删除行列后用来把焦点放回相邻单元格。 */
  let activeColumn = 0;

  function columnOf(target: EventTarget | null): number | null {
    if (!(target instanceof Element)) return null;
    if (target instanceof HTMLInputElement && target.dataset.tableCol !== undefined) {
      return Number(target.dataset.tableCol);
    }
    if (target instanceof HTMLSelectElement && target.dataset.tableAlign !== undefined) {
      return Number(target.dataset.tableAlign);
    }
    return null;
  }

  function focusCell(row: number, column: number, selectContent = true): void {
    const input = grid.querySelector<HTMLInputElement>(
      `input[data-table-row="${row}"][data-table-col="${column}"]`,
    );
    if (input !== null) {
      input.focus();
      if (selectContent) input.select();
      return;
    }
    grid.querySelector<HTMLElement>('input, select, button:not([disabled])')?.focus();
  }

  function render(): void {
    const state = table;
    if (state === null) return;
    const columns = state.aligns.length;
    const inner = document.createElement('div');
    inner.className = 'table-grid-inner';
    inner.style.gridTemplateColumns = `${ROW_LABEL_WIDTH}px repeat(${columns}, minmax(${CELL_MIN_WIDTH}px, 1fr)) ${DELETE_COL_WIDTH}px`;
    inner.style.minWidth = `${ROW_LABEL_WIDTH + columns * (CELL_MIN_WIDTH + CELL_GAP) + DELETE_COL_WIDTH}px`;

    const cornerStart = document.createElement('div');
    cornerStart.className = 'table-corner';
    inner.append(cornerStart);

    for (let column = 0; column < columns; column += 1) {
      const head = document.createElement('div');
      head.className = 'table-col-head';
      const select = document.createElement('select');
      select.dataset.tableAlign = String(column);
      select.setAttribute('aria-label', t('第 {column} 列对齐方式', { column: column + 1 }));
      for (const [value, label] of [
        ['default', t('默认')],
        ['left', t('左对齐')],
        ['center', t('居中')],
        ['right', t('右对齐')],
      ] as const) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        select.append(option);
      }
      select.value = state.aligns[column] ?? 'default';
      select.addEventListener('change', () => {
        state.aligns[column] = select.value as TableAlign;
      });

      const deleteColumnButton = document.createElement('button');
      deleteColumnButton.type = 'button';
      deleteColumnButton.className = 'table-col-del';
      deleteColumnButton.textContent = '×';
      const deleteColumnLabel = t('删除第 {column} 列', { column: column + 1 });
      deleteColumnButton.title = deleteColumnLabel;
      deleteColumnButton.setAttribute('aria-label', deleteColumnLabel);
      deleteColumnButton.disabled = columns <= 1;
      deleteColumnButton.addEventListener('click', () => deleteColumn(column));

      head.append(select, deleteColumnButton);
      inner.append(head);
    }

    const cornerEnd = document.createElement('div');
    cornerEnd.className = 'table-corner table-corner-end';
    inner.append(cornerEnd);

    state.rows.forEach((row, rowIndex) => {
      const rowLabel = document.createElement('div');
      rowLabel.className = 'table-row-label';
      rowLabel.textContent = rowIndex === 0 ? t('表头') : String(rowIndex);
      inner.append(rowLabel);

      for (let column = 0; column < columns; column += 1) {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = row[column] ?? '';
        input.className = rowIndex === 0 ? 'table-head' : '';
        input.dataset.tableRow = String(rowIndex);
        input.dataset.tableCol = String(column);
        input.setAttribute(
          'aria-label',
          t('第 {row} 行第 {column} 列', { row: rowIndex + 1, column: column + 1 }),
        );
        input.addEventListener('input', () => {
          row[column] = input.value;
        });
        inner.append(input);
      }

      const deleteRowButton = document.createElement('button');
      deleteRowButton.type = 'button';
      deleteRowButton.className = 'table-row-del';
      deleteRowButton.textContent = '×';
      const deleteRowLabel =
        rowIndex === 0 ? t('删除表头行') : t('删除第 {row} 行', { row: rowIndex });
      deleteRowButton.title = deleteRowLabel;
      deleteRowButton.setAttribute('aria-label', deleteRowLabel);
      deleteRowButton.disabled = state.rows.length <= 1;
      deleteRowButton.addEventListener('click', () => deleteRow(rowIndex));
      inner.append(deleteRowButton);
    });

    grid.replaceChildren(inner);
    if (summary !== undefined) {
      summary.textContent = t('{columns} 列 · {rows} 行', {
        columns,
        rows: state.rows.length,
      });
    }
  }

  function deleteRow(index: number): void {
    const state = table;
    if (state === null || state.rows.length <= 1) return;
    state.rows.splice(index, 1);
    const column = Math.min(activeColumn, state.aligns.length - 1);
    render();
    focusCell(Math.min(index, state.rows.length - 1), column, false);
  }

  function deleteColumn(index: number): void {
    const state = table;
    if (state === null || state.aligns.length <= 1) return;
    for (const row of state.rows) row.splice(index, 1);
    state.aligns.splice(index, 1);
    render();
    focusCell(0, Math.min(index, state.aligns.length - 1), false);
  }

  function start(source: EditableTable): void {
    table = {
      from: source.from,
      to: source.to,
      rows: source.rows.map((row) => [...row]),
      aligns: [...source.aligns],
    };
    activeColumn = 0;
    render();
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => {
      grid.querySelector<HTMLElement>('input, select')?.focus();
    });
  }

  function open(): void {
    const found = findTableAt(editor.getValue(), editor.getCursor());
    if (found !== null) {
      start(found);
      return;
    }
    editor.insertTable();
    requestAnimationFrame(() => {
      const inserted = findTableAt(editor.getValue(), editor.getCursor());
      if (inserted !== null) start(inserted);
    });
  }

  function apply(): void {
    if (table === null) return;
    const text = formatTable(table.rows, table.aligns);
    editor.view.dispatch({ changes: { from: table.from, to: table.to, insert: text } });
    dialog.close();
    toast(t('表格已更新'), 'success');
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    apply();
  });
  grid.addEventListener('focusin', (event) => {
    const column = columnOf(event.target);
    if (column !== null) activeColumn = column;
  });
  grid.addEventListener('keydown', (event) => {
    const input = (event.target as Element).closest<HTMLInputElement>('input');
    if (input === null || event.key !== 'Enter') return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      form.requestSubmit();
      return;
    }
    const inputs = [...grid.querySelectorAll<HTMLInputElement>('input')];
    const index = inputs.indexOf(input);
    const next = inputs[index + (event.shiftKey ? -1 : 1)];
    next?.focus();
    next?.select();
  });
  cancel.addEventListener('click', () => dialog.close());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    table = null;
    editor.focus();
  });
  addRow.addEventListener('click', () => {
    const state = table;
    if (state === null) return;
    state.rows.push(new Array(state.aligns.length).fill(''));
    const rowIndex = state.rows.length - 1;
    render();
    focusCell(rowIndex, 0);
  });
  addCol.addEventListener('click', () => {
    const state = table;
    if (state === null) return;
    for (const row of state.rows) row.push('');
    state.aligns.push('default');
    const column = state.aligns.length - 1;
    render();
    focusCell(0, column);
  });

  return { open };
}
