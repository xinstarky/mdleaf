import type { EditorHandle } from '../editor/editor.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import { desktopReadClipboard, desktopWriteClipboard, inDesktop } from './bridge.js';

type ClipboardEditor = Pick<EditorHandle, 'getSelectedText' | 'replaceSelection' | 'focus'>;

function fallbackClipboardWrite(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    /* 交给调用方提示 */
  } finally {
    area.remove();
  }
  return copied;
}

export async function writeClipboard(text: string): Promise<void> {
  if (inDesktop()) {
    await desktopWriteClipboard(text);
    return;
  }
  if (navigator.clipboard !== undefined) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (!fallbackClipboardWrite(text)) throw new Error(t('浏览器不允许写入剪贴板'));
}

async function readClipboard(): Promise<string> {
  if (inDesktop()) return desktopReadClipboard();
  if (navigator.clipboard === undefined) throw new Error(t('浏览器不支持读取剪贴板'));
  return navigator.clipboard.readText();
}

export interface ClipboardActions {
  copy(): Promise<void>;
  cut(): Promise<void>;
  paste(): Promise<void>;
}

/** 复制/剪切/粘贴统一走桌面原生插件或浏览器 Clipboard API。 */
export function createClipboardActions(editor: ClipboardEditor): ClipboardActions {
  async function copy(): Promise<void> {
    const text = editor.getSelectedText();
    if (text === '') {
      toast(t('请先选择要复制的内容'), 'info', 1800);
      editor.focus();
      return;
    }
    try {
      await writeClipboard(text);
      toast(t('已复制'), 'success', 1200);
    } catch (error) {
      toast(t('复制失败：{error}', { error: errorMessage(error) }), 'error', 2600);
    }
    editor.focus();
  }

  async function cut(): Promise<void> {
    const text = editor.getSelectedText();
    if (text === '') {
      toast(t('请先选择要剪切的内容'), 'info', 1800);
      editor.focus();
      return;
    }
    try {
      await writeClipboard(text);
    } catch (error) {
      toast(t('剪切失败：{error}', { error: errorMessage(error) }), 'error', 2600);
      editor.focus();
      return;
    }
    editor.replaceSelection('');
    toast(t('已剪切'), 'success', 1200);
  }

  async function paste(): Promise<void> {
    try {
      const text = await readClipboard();
      if (text !== '') editor.replaceSelection(text);
    } catch (error) {
      const message = errorMessage(error);
      toast(t('粘贴失败：{message}，可使用 Ctrl+V', { message }), 'error', 3200);
    }
  }

  return { copy, cut, paste };
}
