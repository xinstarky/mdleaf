// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createEditor, type EditorHandle } from '../../src/editor/editor.js';

function setup(doc: string): EditorHandle {
  const parent = document.createElement('div');
  document.body.append(parent);
  return createEditor({
    parent,
    doc,
    lineNumbers: false,
    spellcheck: false,
    onChange: vi.fn(),
    onSelection: vi.fn(),
    onScroll: vi.fn(),
    onSave: vi.fn(),
    onSaveAs: vi.fn(),
    onLink: vi.fn(),
    onNewTab: vi.fn(),
    onCloseTab: vi.fn(),
    onToggleFocus: vi.fn(),
  });
}

describe('editor insertAfterSelection', () => {
  it('无选区时在光标处插入并把光标移到插入内容之后', () => {
    const editor = setup('hello world');
    editor.setCursor(5);
    editor.insertAfterSelection(' there');
    expect(editor.getValue()).toBe('hello there world');
    expect(editor.getCursor()).toBe(11);
  });

  it('有选区时在选区末尾插入，不替换选区', () => {
    const editor = setup('hello world');
    editor.view.dispatch({ selection: { anchor: 0, head: 5 } });
    editor.insertAfterSelection('!');
    expect(editor.getValue()).toBe('hello! world');
    expect(editor.view.state.selection.main.from).toBe(6);
    expect(editor.view.state.selection.main.to).toBe(6);
  });

  it('插入操作可以通过撤销恢复', () => {
    const editor = setup('abc');
    editor.setCursor(3);
    editor.insertAfterSelection('d');
    expect(editor.getValue()).toBe('abcd');
    editor.command('undo');
    expect(editor.getValue()).toBe('abc');
  });
});

describe('editor replaceAllText', () => {
  it('替换文档中所有非重叠匹配并返回次数', () => {
    const editor = setup('a.png b.png a.png.png');
    expect(editor.replaceAllText('a.png', 'b.png')).toBe(2);
    expect(editor.getValue()).toBe('b.png b.png b.png.png');
  });

  it('非重叠从左到右替换', () => {
    const editor = setup('aaaa');
    expect(editor.replaceAllText('aa', 'b')).toBe(2);
    expect(editor.getValue()).toBe('bb');
  });

  it('空搜索或无匹配时不做修改', () => {
    const editor = setup('hello');
    expect(editor.replaceAllText('', 'x')).toBe(0);
    expect(editor.replaceAllText('missing', 'x')).toBe(0);
    expect(editor.getValue()).toBe('hello');
  });

  it('只读时不替换', () => {
    const onReadOnly = vi.fn();
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor({
      parent,
      doc: 'a.png',
      lineNumbers: false,
      spellcheck: false,
      onChange: vi.fn(),
      onSelection: vi.fn(),
      onScroll: vi.fn(),
      onSave: vi.fn(),
      onSaveAs: vi.fn(),
      onLink: vi.fn(),
      onNewTab: vi.fn(),
      onCloseTab: vi.fn(),
      onToggleFocus: vi.fn(),
      onReadOnly,
    });
    editor.setReadOnly(true);
    expect(editor.replaceAllText('a.png', 'b.png')).toBe(0);
    expect(editor.getValue()).toBe('a.png');
    expect(onReadOnly).toHaveBeenCalled();
  });
});

describe('editor replaceRange', () => {
  it('替换指定区间并返回 true', () => {
    const editor = setup('hello world');
    expect(editor.replaceRange(6, 11, 'there')).toBe(true);
    expect(editor.getValue()).toBe('hello there');
  });

  it('边界夹紧到文档范围，to 小于 from 时按空区间处理', () => {
    const editor = setup('abcdef');
    editor.replaceRange(-5, 2, 'X');
    expect(editor.getValue()).toBe('Xcdef');
    editor.replaceRange(4, 1, 'Y');
    expect(editor.getValue()).toBe('XcdeYf');
    editor.replaceRange(100, 200, 'Z');
    expect(editor.getValue()).toBe('XcdeYfZ');
  });

  it('改动可撤销且不改变当前选区', () => {
    const editor = setup('abc');
    editor.view.dispatch({ selection: { anchor: 1 } });
    editor.replaceRange(0, 1, 'A');
    expect(editor.getValue()).toBe('Abc');
    expect(editor.getCursor()).toBe(1);
    editor.command('undo');
    expect(editor.getValue()).toBe('abc');
  });

  it('只读时返回 false 且不修改文档', () => {
    const onReadOnly = vi.fn();
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor({
      parent,
      doc: 'abc',
      lineNumbers: false,
      spellcheck: false,
      onChange: vi.fn(),
      onSelection: vi.fn(),
      onScroll: vi.fn(),
      onSave: vi.fn(),
      onSaveAs: vi.fn(),
      onLink: vi.fn(),
      onNewTab: vi.fn(),
      onCloseTab: vi.fn(),
      onToggleFocus: vi.fn(),
      onReadOnly,
    });
    editor.setReadOnly(true);
    expect(editor.replaceRange(0, 1, 'X')).toBe(false);
    expect(editor.getValue()).toBe('abc');
    expect(onReadOnly).toHaveBeenCalled();
  });
});

describe('editor onSelection 显式选区标志', () => {
  function setupWithSelection(): {
    editor: EditorHandle;
    onSelection: ReturnType<typeof vi.fn>;
  } {
    const parent = document.createElement('div');
    document.body.append(parent);
    const onSelection = vi.fn();
    const editor = createEditor({
      parent,
      doc: 'hello world',
      lineNumbers: false,
      spellcheck: false,
      onChange: vi.fn(),
      onSelection,
      onScroll: vi.fn(),
      onSave: vi.fn(),
      onSaveAs: vi.fn(),
      onLink: vi.fn(),
      onNewTab: vi.fn(),
      onCloseTab: vi.fn(),
      onToggleFocus: vi.fn(),
    });
    return { editor, onSelection };
  }

  it('仅程序化修改文档时传 explicitSelection=false', () => {
    const { editor, onSelection } = setupWithSelection();
    editor.view.dispatch({ changes: { from: 0, to: 1, insert: 'H' } });
    expect(onSelection).toHaveBeenLastCalledWith(0, false);
  });

  it('显式设置选区时传 explicitSelection=true', () => {
    const { editor, onSelection } = setupWithSelection();
    editor.view.dispatch({ selection: { anchor: 5 } });
    expect(onSelection).toHaveBeenLastCalledWith(5, true);

    editor.setCursor(2);
    expect(onSelection).toHaveBeenLastCalledWith(2, true);
  });

  it('文档变化同时显式设置选区时传 explicitSelection=true', () => {
    const { editor, onSelection } = setupWithSelection();
    editor.view.dispatch({ selection: { anchor: 1 } });
    onSelection.mockClear();
    editor.replaceSelection('X');
    expect(editor.getValue()).toBe('hXello world');
    expect(onSelection).toHaveBeenLastCalledWith(2, true);
  });
});

describe('editor 片段补全与检查提示开关', () => {
  it('默认启用，可通过开关重配且保留文档', () => {
    const editor = setup('# 标题');
    editor.setSnippets(false);
    editor.setLintHints(false);
    expect(editor.getValue()).toBe('# 标题');
    expect(editor.getState().selection.main.head).toBe(0);
    editor.setSnippets(true);
    editor.setLintHints(true);
    expect(editor.getValue()).toBe('# 标题');
  });

  it('创建时可传入关闭状态，setDoc 后仍保持当前开关', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor({
      parent,
      doc: ':note',
      lineNumbers: false,
      spellcheck: false,
      snippets: false,
      lintHints: false,
      onChange: vi.fn(),
      onSelection: vi.fn(),
      onScroll: vi.fn(),
      onSave: vi.fn(),
      onSaveAs: vi.fn(),
      onLink: vi.fn(),
      onNewTab: vi.fn(),
      onCloseTab: vi.fn(),
      onToggleFocus: vi.fn(),
    });
    expect(editor.getValue()).toBe(':note');
    editor.setSnippets(true);
    editor.setDoc('#标题');
    expect(editor.getValue()).toBe('#标题');
  });
});
