// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createEditor, type EditorHandle } from '../src/editor.js';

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
