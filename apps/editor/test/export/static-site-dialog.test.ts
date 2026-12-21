// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStaticSiteDialog,
  type StaticSiteDialogElements,
} from '../../src/export/static-site-dialog.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { fakeDialog } from '../helpers.js';

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const titleInput = document.createElement('input');
  const templateSelect = document.createElement('select');
  const tocCheckbox = document.createElement('input');
  tocCheckbox.type = 'checkbox';
  const homeCheckbox = document.createElement('input');
  homeCheckbox.type = 'checkbox';
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  document.body.append(
    dialog,
    closeButton,
    titleInput,
    templateSelect,
    tocCheckbox,
    homeCheckbox,
    cancelButton,
    runButton,
  );

  const onRun = vi.fn();
  const elements: StaticSiteDialogElements = {
    dialog,
    closeButton,
    titleInput,
    templateSelect,
    tocCheckbox,
    homeCheckbox,
    cancelButton,
    runButton,
  };
  const controller = createStaticSiteDialog({ elements, onRun });
  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    titleInput,
    templateSelect,
    tocCheckbox,
    homeCheckbox,
    cancelButton,
    runButton,
    onRun,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  setUiLanguage('zh');
});

describe('static-site-dialog', () => {
  it('打开时填充模板、默认标题并重置勾选状态', () => {
    const ctx = setup();
    ctx.templateSelect.innerHTML = '<option value="stale">stale</option>';
    ctx.titleInput.value = '旧标题';
    ctx.tocCheckbox.checked = false;
    ctx.homeCheckbox.checked = false;
    ctx.controller.open('工作区');
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    const options = [...ctx.templateSelect.options];
    expect(options.map((option) => option.value)).toEqual(['default', 'paper', 'dark']);
    expect(options.map((option) => option.textContent)).toEqual([
      '默认（跟随系统）',
      '暖纸阅读',
      '深色演示',
    ]);
    expect(ctx.templateSelect.value).toBe('default');
    expect(ctx.titleInput.value).toBe('工作区');
    expect(ctx.tocCheckbox.checked).toBe(true);
    expect(ctx.homeCheckbox.checked).toBe(true);
    expect(document.activeElement).toBe(ctx.titleInput);
  });

  it('默认标题为空时使用我的文档站点', () => {
    const ctx = setup();
    ctx.controller.open('');
    expect(ctx.titleInput.value).toBe('我的文档站点');
    ctx.controller.open('   ');
    expect(ctx.titleInput.value).toBe('我的文档站点');
  });

  it('英文界面下模板文案使用翻译', () => {
    setUiLanguage('en');
    const ctx = setup();
    ctx.controller.open('Workspace');
    expect([...ctx.templateSelect.options].map((option) => option.textContent)).toEqual([
      'Default (follow system)',
      'Warm paper reading',
      'Dark presentation',
    ]);
  });

  it('点击导出回调配置并关闭对话框', () => {
    const ctx = setup();
    ctx.controller.open('站点');
    ctx.titleInput.value = '  我的站点  ';
    ctx.templateSelect.value = 'paper';
    ctx.tocCheckbox.checked = false;
    ctx.homeCheckbox.checked = false;
    ctx.runButton.click();
    expect(ctx.onRun).toHaveBeenCalledWith({
      siteTitle: '我的站点',
      templateId: 'paper',
      layout: {
        includeToc: false,
        paper: 'a4',
        header: '',
        footer: '',
      },
      includeHome: false,
    });
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('标题为空白时导出回退默认站点标题', () => {
    const ctx = setup();
    ctx.controller.open('站点');
    ctx.titleInput.value = '   ';
    ctx.runButton.click();
    expect(ctx.onRun).toHaveBeenCalledWith(expect.objectContaining({ siteTitle: '我的文档站点' }));
  });

  it('取消、关闭按钮与 Esc 都会关闭且不触发导出', () => {
    const ctx = setup();
    ctx.controller.open('站点');
    ctx.cancelButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.controller.open('站点');
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(2);

    ctx.controller.open('站点');
    ctx.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(ctx.close).toHaveBeenCalledTimes(3);
    expect(ctx.onRun).not.toHaveBeenCalled();
  });
});
