// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  createCommandPalette,
  filterPalette,
  type PaletteCommand,
} from '../../src/ui/command-palette.js';
import { fakeDialog } from '../helpers.js';

function command(label: string, keywords: string, run = vi.fn()): PaletteCommand {
  return { label, hint: '', keywords, run };
}

const COMMANDS = [
  command('保存', 'save'),
  command('另存为', 'save as'),
  command('设置', 'settings'),
];

function setup(commands = COMMANDS) {
  const input = document.createElement('input');
  const list = document.createElement('div');
  const { dialog, showModal, close } = fakeDialog();
  const onBeforeOpen = vi.fn();
  const onAfterClose = vi.fn();
  const palette = createCommandPalette({
    dialog,
    input,
    list,
    getCommands: () => commands,
    onBeforeOpen,
    onAfterClose,
  });
  return { palette, input, list, dialog, showModal, close, onBeforeOpen, onAfterClose };
}

describe('command-palette', () => {
  it('filterPalette 同时匹配标签与关键词', () => {
    expect(filterPalette(COMMANDS, '')).toHaveLength(3);
    expect(filterPalette(COMMANDS, 'SAVE').map((item) => item.label)).toEqual(['保存', '另存为']);
    expect(filterPalette(COMMANDS, '  settings  ').map((item) => item.label)).toEqual(['设置']);
    expect(filterPalette(COMMANDS, 'zzz')).toEqual([]);
  });

  it('打开时重置输入、渲染全部命令并聚焦搜索框', () => {
    const { palette, input, list, showModal, onBeforeOpen } = setup();
    input.value = 'old';
    palette.open();

    expect(onBeforeOpen).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('');
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(list.querySelectorAll('.command-row')).toHaveLength(3);
    expect(list.getAttribute('aria-activedescendant')).toBe('command-row-0');
    expect(list.querySelector('#command-row-0')?.getAttribute('aria-selected')).toBe('true');
  });

  it('输入过滤、方向键移动并在回车时执行命令', async () => {
    const runs = [vi.fn(), vi.fn(), vi.fn()];
    const commands = COMMANDS.map((item, index) => ({ ...item, run: runs[index]! }));
    const { palette, input, list } = setup(commands);
    palette.open();

    input.value = 'save';
    input.dispatchEvent(new Event('input'));
    expect(list.querySelectorAll('.command-row')).toHaveLength(2);
    expect(list.textContent).toContain('保存');
    expect(list.textContent).toContain('另存为');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(list.querySelector('#command-row-1')?.getAttribute('aria-selected')).toBe('true');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs[1]).toHaveBeenCalledTimes(1);
  });

  it('没有匹配项时显示空状态', () => {
    const { palette, input, list } = setup();
    palette.open();
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));

    expect(list.querySelector('.command-empty')?.textContent).toBe('没有匹配的命令');
    expect(list.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('关闭后焦点在 body 时回调编辑器重新聚焦', () => {
    const { palette, input, dialog, onAfterClose } = setup();
    palette.open();
    input.blur();
    dialog.dispatchEvent(new Event('close'));
    expect(onAfterClose).toHaveBeenCalledTimes(1);
  });
});
