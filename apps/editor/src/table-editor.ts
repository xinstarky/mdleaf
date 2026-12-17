import type { EditorHandle } from './editor.js';
import { t } from './i18n.js';
import { type EditableTable, findTableAt, formatTable, type TableAlign } from './table-edit.js';
import { toast } from './toast.js';

interface TableEditorElements {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  grid: HTMLElement;
  addRow: HTMLButtonElement;
  addCol: HTMLButtonElement;
  delRow: HTMLButtonElement;
  delCol: HTMLButtonElement;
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

/** 表格可视化编辑：光标在表格内时编辑原表格，否则先插入再打开。 */
export function createTableEditor(options: TableEditorOptions): TableEditor {
  const { editor, elements } = options;
  const { dialog, form, grid, addRow, addCol, delRow, delCol, cancel, close } = elements;
  let table: EditableTable | null = null;

  function render(): void {
    const state = table;
    if (state === null) return;
    const columns = state.aligns.length;
    grid.style.gridTemplateColumns = `repeat(${columns}, minmax(96px, 1fr))`;
    grid.replaceChildren();

    for (let column = 0; column < columns; column += 1) {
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
      grid.append(select);
    }

    state.rows.forEach((row, rowIndex) => {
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
        grid.append(input);
      }
    });
  }

  function start(source: EditableTable): void {
    table = {
      from: source.from,
      to: source.to,
      rows: source.rows.map((row) => [...row]),
      aligns: [...source.aligns],
    };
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
    if (table === null) return;
    table.rows.push(new Array(table.aligns.length).fill(''));
    render();
  });
  addCol.addEventListener('click', () => {
    if (table === null) return;
    for (const row of table.rows) row.push('');
    table.aligns.push('default');
    render();
  });
  delRow.addEventListener('click', () => {
    if (table === null || table.rows.length <= 1) return;
    table.rows.pop();
    render();
  });
  delCol.addEventListener('click', () => {
    if (table === null || table.aligns.length <= 1) return;
    for (const row of table.rows) row.pop();
    table.aligns.pop();
    render();
  });

  return { open };
}
