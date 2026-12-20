// @vitest-environment happy-dom

import { NestingLimitError } from '@mdleaf/core';
import { describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { createRenderController, describeRenderError } = await import(
  '../../src/editor/render-controller.js'
);
const { DEFAULT_SETTINGS } = await import('../../src/settings/settings.js');

function makeController(overrides: Record<string, unknown> = {}) {
  const settings = {
    ...DEFAULT_SETTINGS,
    gfm: false,
    allowHtml: false,
    math: false,
    mermaid: false,
  };
  const statusBar = {
    updateStats: vi.fn(),
    updateEol: vi.fn(),
    updateEmpty: vi.fn(),
    updateSaveState: vi.fn(),
  };
  const outlineView = { render: vi.fn(), updateActive: vi.fn() };
  const frontmatterForm = { render: vi.fn() };
  const knowledgePanel = { update: vi.fn() };
  const deps = {
    getSettings: () => settings,
    getPreviewOptions: () => ({ theme: 'light' as const, math: false, mermaid: false }),
    getPreviewPatchOptions: () => ({ blockRemoteContent: false, remoteBlockedLabel: '' }),
    getCurrentPath: () => '/workspace/a.md',
    editor: {
      getValue: () => '# Title\n\nHello',
      getCursor: () => 0,
      view: {
        state: { doc: { lines: 1 } },
        dispatch: vi.fn(),
      },
    },
    outlineView,
    frontmatterForm,
    knowledgePanel,
    statusBar,
    previewTranslation: { isTranslated: () => false, onSourceChanged: vi.fn() },
    showNotice: vi.fn(),
    scheduleSession: vi.fn(),
    requireLicense: () => true,
    ...overrides,
  };
  return {
    settings,
    deps,
    statusBar,
    outlineView,
    frontmatterForm,
    knowledgePanel,
    controller: createRenderController(
      deps as unknown as Parameters<typeof createRenderController>[0],
    ),
  };
}

describe('render-controller', () => {
  it('describeRenderError 翻译内核错误与普通错误', () => {
    expect(describeRenderError(new RangeError('stack'))).not.toBe('stack');
    expect(describeRenderError(new Error('boom'))).toBe('boom');
    expect(describeRenderError(new NestingLimitError('nested'))).not.toBe('nested');
  });

  it('Processor 缓存按相关设置键失效', () => {
    const { settings, controller } = makeController();
    const firstSafe = controller.ensureSafeProcessor();
    expect(controller.ensureSafeProcessor()).toBe(firstSafe);
    const firstTranslated = controller.ensureTranslatedProcessor();
    expect(controller.ensureTranslatedProcessor()).toBe(firstTranslated);
    expect(firstTranslated).not.toBe(firstSafe);

    settings.gfm = true;
    expect(controller.ensureSafeProcessor()).not.toBe(firstSafe);
    expect(controller.ensureTranslatedProcessor()).not.toBe(firstTranslated);
  });

  it('renderNow 渲染预览并同步大纲、frontmatter、知识面板与状态栏', () => {
    const { controller, statusBar, outlineView, frontmatterForm, knowledgePanel, deps } =
      makeController();
    controller.renderNow();
    expect(outlineView.render).toHaveBeenCalledTimes(1);
    expect(controller.getOutlineResult().flat.map((item) => item.text)).toEqual(['Title']);
    expect(frontmatterForm.render).toHaveBeenCalledWith('# Title\n\nHello');
    expect(knowledgePanel.update).toHaveBeenCalledWith('# Title\n\nHello', '/workspace/a.md');
    expect(statusBar.updateStats).toHaveBeenCalledWith('# Title\n\nHello');
    expect(statusBar.updateSaveState).toHaveBeenCalled();
    expect(deps.scheduleSession).toHaveBeenCalled();
    expect(document.getElementById('preview')?.innerHTML).toContain('Title');
  });

  it('关闭原始 HTML 时，预览区保留转义后的 HTML 块文本', () => {
    const source = '# T\n\n<div>raw block</div>\n\n<img src="https://example.com/x.png" alt="x">\n';
    const { controller } = makeController({
      editor: {
        getValue: () => source,
        getCursor: () => 0,
        view: { state: { doc: { lines: 1 } }, dispatch: vi.fn() },
      },
    });
    controller.renderNow();
    const preview = document.getElementById('preview');
    expect(preview?.textContent).toContain('<div>raw block</div>');
    expect(preview?.textContent).toContain('<img src="https://example.com/x.png" alt="x">');
  });

  it('clearPreviousSource 与 scheduleRender 可安全调用', () => {
    const { controller } = makeController();
    controller.clearPreviousSource();
    controller.renderNow();
    controller.scheduleRender();
    controller.cancelScheduledRender();
    expect(controller.getAnchors().length).toBeGreaterThanOrEqual(0);
  });
});
