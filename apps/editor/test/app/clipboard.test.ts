// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClipboardActions } from '../../src/app/clipboard.js';

function fakeEditor(selected: string) {
  const state = { selected, replaced: [] as string[], focused: 0 };
  const editor = {
    getSelectedText: () => state.selected,
    replaceSelection: (text: string) => {
      state.replaced.push(text);
    },
    focus: () => {
      state.focused += 1;
    },
  };
  return { editor, state };
}

function setClipboard(value: unknown): void {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

function toastText(): string {
  return document.getElementById('toasts')?.textContent ?? '';
}

beforeEach(() => {
  document.getElementById('toasts')?.remove();
});

afterEach(() => {
  setClipboard(undefined);
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  vi.restoreAllMocks();
});

describe('clipboard', () => {
  it('没有选区时提示而不是写入剪贴板', async () => {
    const { editor, state } = fakeEditor('');
    const writeText = vi.fn(async () => undefined);
    setClipboard({ writeText, readText: vi.fn() });

    const actions = createClipboardActions(editor);
    await actions.copy();

    expect(writeText).not.toHaveBeenCalled();
    expect(toastText()).toContain('请先选择要复制的内容');
    expect(state.focused).toBe(1);
  });

  it('复制与剪切写入选区内容', async () => {
    const { editor, state } = fakeEditor('abc');
    const writeText = vi.fn(async () => undefined);
    setClipboard({ writeText, readText: vi.fn() });

    const actions = createClipboardActions(editor);
    await actions.copy();
    expect(writeText).toHaveBeenCalledWith('abc');
    expect(toastText()).toContain('已复制');

    await actions.cut();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(state.replaced).toEqual(['']);
    expect(toastText()).toContain('已剪切');
  });

  it('写入失败时提示错误，粘贴读取后替换选区', async () => {
    const { editor } = fakeEditor('abc');
    setClipboard({
      writeText: vi.fn(async () => Promise.reject(new Error('denied'))),
      readText: vi.fn(async () => 'pasted'),
    });

    const actions = createClipboardActions(editor);
    await actions.copy();
    expect(toastText()).toContain('复制失败：denied');

    await actions.paste();
    expect(editor.getSelectedText()).toBe('abc');
  });

  it('桌面端走 Tauri 剪贴板插件', async () => {
    const { editor, state } = fakeEditor('abc');
    const invoke = vi.fn(async (command: string) =>
      command === 'plugin:clipboard-manager|read_text' ? 'from-desktop' : undefined,
    );
    (window as unknown as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke } };

    const actions = createClipboardActions(editor);
    await actions.copy();
    expect(invoke).toHaveBeenCalledWith('plugin:clipboard-manager|write_text', { text: 'abc' });

    await actions.paste();
    expect(state.replaced).toEqual(['from-desktop']);
  });

  it('浏览器没有 Clipboard API 时退回 execCommand', async () => {
    const { editor, state } = fakeEditor('abc');
    setClipboard(undefined);
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });

    const actions = createClipboardActions(editor);
    await actions.cut();

    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(state.replaced).toEqual(['']);
  });
});
