// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLanShareDialog,
  type LanShareDialogElements,
} from '../../src/export/lan-share-dialog.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { fakeDialog } from '../helpers.js';

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const statusEl = document.createElement('p');
  const urlsEl = document.createElement('div');
  const urlInput = document.createElement('input');
  const localUrlInput = document.createElement('input');
  const copyButton = document.createElement('button');
  const openButton = document.createElement('button');
  const stopButton = document.createElement('button');
  urlsEl.hidden = true;
  document.body.append(
    dialog,
    closeButton,
    statusEl,
    urlsEl,
    urlInput,
    localUrlInput,
    copyButton,
    openButton,
    stopButton,
  );

  const copyText = vi.fn();
  const openUrl = vi.fn();
  const onStop = vi.fn();
  const notify = vi.fn();
  const elements: LanShareDialogElements = {
    dialog,
    closeButton,
    statusEl,
    urlsEl,
    urlInput,
    localUrlInput,
    copyButton,
    openButton,
    stopButton,
  };
  const controller = createLanShareDialog({
    elements,
    copyText,
    openUrl,
    onStop,
    notify,
  });
  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    statusEl,
    urlsEl,
    urlInput,
    localUrlInput,
    copyButton,
    openButton,
    stopButton,
    copyText,
    openUrl,
    onStop,
    notify,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  setUiLanguage('zh');
});

describe('lan-share-dialog', () => {
  it('打开对话框并切换生成中与分享中状态', () => {
    const ctx = setup();
    ctx.controller.open();
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.controller.isOpen()).toBe(true);

    ctx.controller.setGenerating();
    expect(ctx.statusEl.hidden).toBe(false);
    expect(ctx.statusEl.textContent).toBe('正在生成站点…');
    expect(ctx.urlsEl.hidden).toBe(true);
    expect(ctx.stopButton.textContent).toBe('停止分享');

    ctx.controller.setInfo({
      url: 'http://192.168.1.10:8123/',
      localUrl: 'http://127.0.0.1:8123/',
      port: 8123,
    });
    expect(ctx.urlsEl.hidden).toBe(false);
    expect(ctx.statusEl.hidden).toBe(false);
    expect(ctx.statusEl.textContent).toBe('分享中');
    expect(ctx.urlInput.value).toBe('http://192.168.1.10:8123/');
    expect(ctx.localUrlInput.value).toBe('http://127.0.0.1:8123/');
    expect(ctx.stopButton.textContent).toBe('停止分享');
  });

  it('错误状态显示消息并隐藏地址', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.controller.setGenerating();
    ctx.controller.setError('启动局域网分享失败：boom');
    expect(ctx.statusEl.hidden).toBe(false);
    expect(ctx.statusEl.textContent).toBe('启动局域网分享失败：boom');
    expect(ctx.urlsEl.hidden).toBe(true);
  });

  it('复制与打开按钮分别调用回调', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.controller.setInfo({
      url: 'http://192.168.1.10:8123/',
      localUrl: 'http://127.0.0.1:8123/',
      port: 8123,
    });
    ctx.copyButton.click();
    expect(ctx.copyText).toHaveBeenCalledWith('http://192.168.1.10:8123/');
    expect(ctx.notify).toHaveBeenCalledWith('已复制分享地址', 'success');
    ctx.openButton.click();
    expect(ctx.openUrl).toHaveBeenCalledWith('http://127.0.0.1:8123/');
  });

  it('异步复制完成后通知成功', async () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.urlInput.value = 'http://192.168.1.10:8123/';
    ctx.copyText.mockResolvedValue(undefined);
    ctx.copyButton.click();
    expect(ctx.copyText).toHaveBeenCalledWith('http://192.168.1.10:8123/');
    await Promise.resolve();
    expect(ctx.notify).toHaveBeenCalledWith('已复制分享地址', 'success');
  });

  it('停止按钮触发 onStop 并关闭一次', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.stopButton.click();
    expect(ctx.onStop).toHaveBeenCalledTimes(1);
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(ctx.controller.isOpen()).toBe(false);
  });

  it('关闭按钮、Esc 与直接 close 事件都只触发一次 onStop', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.closeButton.click();
    expect(ctx.onStop).toHaveBeenCalledTimes(1);
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.controller.open();
    ctx.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(ctx.onStop).toHaveBeenCalledTimes(2);
    expect(ctx.close).toHaveBeenCalledTimes(2);

    ctx.controller.open();
    ctx.dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(ctx.onStop).toHaveBeenCalledTimes(3);
    expect(ctx.close).toHaveBeenCalledTimes(3);
  });

  it('dialog 原生 close 事件触发 onStop 一次', () => {
    const ctx = setup();
    ctx.controller.open();
    ctx.dialog.close();
    expect(ctx.onStop).toHaveBeenCalledTimes(1);
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('close() 在未打开时不调用 dialog.close', () => {
    const ctx = setup();
    ctx.controller.close();
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('英文界面下状态文案使用翻译', () => {
    setUiLanguage('en');
    const ctx = setup();
    ctx.controller.setGenerating();
    expect(ctx.statusEl.textContent).toBe('Generating site…');
    expect(ctx.stopButton.textContent).toBe('Stop sharing');
    ctx.controller.setInfo({
      url: 'http://192.168.1.10:8123/',
      localUrl: 'http://127.0.0.1:8123/',
      port: 8123,
    });
    expect(ctx.statusEl.textContent).toBe('Sharing');
  });
});
