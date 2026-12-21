// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createStatusBar } from '../../src/editor/status-bar.js';

function setup() {
  const stats = document.createElement('div');
  const eol = document.createElement('span');
  const cursor = document.createElement('span');
  const saveState = document.createElement('button');
  const dirtyDot = document.createElement('span');
  const emptyEditor = document.createElement('div');
  const emptyPreview = document.createElement('div');
  const state = { selected: '', saving: false, dirty: false, persisted: false, fileName: 'a.md' };
  const goal = { value: 0 };
  const cursors: number[] = [];
  const bar = createStatusBar({
    stats,
    eol,
    cursor,
    saveState,
    dirtyDot,
    emptyEditor,
    emptyPreview,
    getSelectedText: () => state.selected,
    getLineCol: () => ({ line: 2, column: 3 }),
    getSaveState: () => ({
      saving: state.saving,
      dirty: state.dirty,
      persisted: state.persisted,
    }),
    getFileName: () => state.fileName,
    getWritingGoal: () => goal.value,
    onCursor: (offset) => cursors.push(offset),
  });
  return {
    bar,
    state,
    goal,
    cursors,
    stats,
    eol,
    cursor,
    saveState,
    dirtyDot,
    emptyEditor,
    emptyPreview,
  };
}

describe('status-bar', () => {
  it('统计全文与选区字数', () => {
    const { bar, state, stats } = setup();
    bar.updateStats('你好 world');
    expect(stats.textContent).toBe('3 字 · 8 字符 · 1 行 · 约 1 分钟');

    bar.applySelectionStats();
    expect(stats.textContent).toBe('3 字 · 8 字符 · 1 行 · 约 1 分钟');

    state.selected = 'abc def';
    bar.applySelectionStats();
    expect(stats.textContent).toBe('已选 2 字 · 7 字符 · 1 行');
  });

  it('带任务清单的文档在全文统计后追加任务进度', () => {
    const { bar, stats } = setup();
    bar.updateStats('- [x] a\n- [ ] b\n- [ ] c');
    expect(stats.textContent).toBe('4 字 · 23 字符 · 3 行 · 约 1 分钟 · 任务 1/3');
  });

  it('写作目标显示百分比并在超目标时封顶 100%', () => {
    const { bar, goal, stats } = setup();
    bar.updateStats('你好 world');

    goal.value = 100;
    bar.updateStats('你好 world');
    expect(stats.textContent).toBe('3 字 · 8 字符 · 1 行 · 约 1 分钟 · 目标 3%');
    expect(stats.title).toBe('写作目标：3/100 字');

    goal.value = 6;
    bar.updateStats('你好 world');
    expect(stats.textContent).toContain(' · 目标 50%');
    expect(stats.title).toBe('写作目标：3/6 字');

    goal.value = 1;
    bar.updateStats('你好 world');
    expect(stats.textContent).toContain(' · 目标 100%');

    goal.value = 0;
    bar.updateStats('你好 world');
    expect(stats.textContent).toBe('3 字 · 8 字符 · 1 行 · 约 1 分钟');
    expect(stats.hasAttribute('title')).toBe(false);
  });

  it('无任务无目标时不追加，选区状态仍显示已选', () => {
    const { bar, state, goal, stats } = setup();
    bar.updateStats('普通文档 abc');
    expect(stats.textContent).toBe('5 字 · 8 字符 · 1 行 · 约 1 分钟');

    goal.value = 10;
    bar.updateStats('- [x] a\n- [ ] b');
    expect(stats.textContent).toBe('3 字 · 15 字符 · 2 行 · 约 1 分钟 · 任务 1/2 · 目标 30%');
    expect(stats.title).toBe('写作目标：3/10 字');

    state.selected = 'abc def';
    bar.applySelectionStats();
    expect(stats.textContent).toBe('已选 2 字 · 7 字符 · 1 行');
    expect(stats.title).toBe('写作目标：3/10 字');
  });

  it('显示换行风格与光标位置', () => {
    const { bar, cursors, eol, cursor } = setup();
    bar.updateEol('a\nb');
    expect(eol.textContent).toBe('LF');
    expect(eol.title).toBe('行尾符：LF');
    bar.updateEol('a\r\nb');
    expect(eol.textContent).toBe('CRLF');
    expect(eol.title).toBe('行尾符：CRLF');
    bar.updateEol('a\r\nb\nc');
    expect(eol.textContent).toBe('混合');
    expect(eol.title).toBe('行尾符：混合');

    bar.updateCursor(42);
    expect(cursor.textContent).toBe('行 2，列 3');
    expect(cursors).toEqual([42]);
  });

  it('空文档占位只对空白内容隐藏', () => {
    const { bar, emptyEditor, emptyPreview } = setup();
    bar.updateEmpty('');
    expect(emptyEditor.hidden).toBe(false);
    expect(emptyPreview.hidden).toBe(false);

    bar.updateEmpty(' ');
    expect(emptyEditor.hidden).toBe(true);
    expect(emptyPreview.hidden).toBe(false);

    bar.updateEmpty('x');
    expect(emptyEditor.hidden).toBe(true);
    expect(emptyPreview.hidden).toBe(true);
  });

  it('保存状态、脏标记与窗口标题', () => {
    const { bar, state, saveState, dirtyDot } = setup();

    bar.updateSaveState();
    expect(saveState.textContent).toBe('未保存');
    expect(saveState.dataset.state).toBe('unsaved');
    expect(saveState.title).toContain('尚未保存到文件');
    expect(dirtyDot.hidden).toBe(true);
    expect(document.title).toBe('a.md — Mdleaf');

    state.dirty = true;
    bar.updateSaveState();
    expect(saveState.dataset.state).toBe('dirty');
    expect(saveState.title).toContain('有未保存的修改');
    expect(dirtyDot.hidden).toBe(false);
    expect(document.title).toBe('a.md • — Mdleaf');

    state.dirty = false;
    state.persisted = true;
    bar.updateSaveState();
    expect(saveState.textContent).toBe('已保存');
    expect(saveState.dataset.state).toBe('saved');
    expect(saveState.title).toContain('已保存到文件');

    state.saving = true;
    bar.updateSaveState();
    expect(saveState.textContent).toBe('保存中…');
    expect(saveState.dataset.state).toBe('saving');
  });
});
