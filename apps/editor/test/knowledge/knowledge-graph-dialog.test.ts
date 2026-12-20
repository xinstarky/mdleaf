// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKnowledgeIndex, type KnowledgeEntry } from '../../src/knowledge/knowledge.js';
import {
  createKnowledgeGraphDialog,
  type KnowledgeGraphDialogElements,
} from '../../src/knowledge/knowledge-graph-dialog.js';
import { setUiLanguage } from '../../src/shared/i18n.js';
import { fakeDialog } from '../helpers.js';

const ROOT = '/docs';

function entries(): KnowledgeEntry[] {
  return [
    { path: '/docs/a.md', title: 'Alpha', tags: [], links: ['b'] },
    { path: '/docs/b.md', title: 'Beta 很长很长很长很长很长很长的标题', tags: [], links: [] },
    { path: '/docs/c.md', title: 'Gamma', tags: [], links: [] },
  ];
}

function setup(options: { withExport?: boolean } = {}) {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const closeAction = document.createElement('button');
  const exportButton = document.createElement('button');
  const canvas = document.createElement('div');
  const hint = document.createElement('p');
  dialog.append(closeButton, closeAction, exportButton, canvas, hint);
  document.body.append(dialog);

  const onOpenFile = vi.fn();
  const onExportSvg = options.withExport === false ? undefined : vi.fn();
  const elements: KnowledgeGraphDialogElements = {
    dialog,
    closeButton,
    closeAction,
    canvas,
    exportButton,
    hint,
  };
  const controller = createKnowledgeGraphDialog({
    elements,
    onOpenFile,
    ...(onExportSvg === undefined ? {} : { onExportSvg }),
  });
  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    closeAction,
    exportButton,
    canvas,
    hint,
    onOpenFile,
    onExportSvg,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  setUiLanguage('zh');
  document.body.replaceChildren();
});

describe('知识关系图对话框', () => {
  it('打开时渲染节点、边并高亮当前文档', () => {
    const ctx = setup();
    const index = createKnowledgeIndex(entries(), ROOT);
    ctx.controller.open(index, '/docs/a.md');

    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    const svg = ctx.canvas.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('viewBox')).toBe('0 0 900 600');
    expect(ctx.canvas.querySelectorAll('.graph-node')).toHaveLength(3);
    expect(ctx.canvas.querySelectorAll('.graph-edge')).toHaveLength(1);
    expect(ctx.exportButton.disabled).toBe(false);

    const nodes = [...ctx.canvas.querySelectorAll<SVGGElement>('.graph-node')];
    expect(nodes.map((node) => node.dataset.path)).toEqual([
      '/docs/a.md',
      '/docs/b.md',
      '/docs/c.md',
    ]);
    expect(nodes[0]?.classList.contains('current')).toBe(true);
    expect(nodes[0]?.querySelector('circle')?.classList.contains('current')).toBe(true);
    expect(nodes[1]?.classList.contains('current')).toBe(false);
    expect(nodes[0]?.getAttribute('role')).toBe('button');
    expect(nodes[0]?.getAttribute('aria-label')).toBe('Alpha');

    const labels = [...ctx.canvas.querySelectorAll('text')].map((text) => text.textContent ?? '');
    expect(labels[0]).toBe('Alpha');
    expect(labels[1]?.length).toBeLessThanOrEqual(18);
    expect(labels[1]?.endsWith('…')).toBe(true);
  });

  it('点击节点或回车触发 onOpenFile', () => {
    const ctx = setup();
    ctx.controller.open(createKnowledgeIndex(entries(), ROOT), null);
    const nodes = [...ctx.canvas.querySelectorAll<SVGGElement>('.graph-node')];

    nodes[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(ctx.onOpenFile).toHaveBeenCalledWith('/docs/b.md');

    nodes[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(ctx.onOpenFile).toHaveBeenCalledWith('/docs/c.md');
  });

  it('关闭按钮、底部关闭按钮与 Esc 均可关闭', () => {
    const ctx = setup();
    ctx.controller.open(createKnowledgeIndex(entries(), ROOT), null);

    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.closeAction.click();
    expect(ctx.close).toHaveBeenCalledTimes(2);

    ctx.dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(ctx.close).toHaveBeenCalledTimes(3);

    const cancel = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(ctx.close).toHaveBeenCalledTimes(4);
  });

  it('导出按钮把 SVG 交给回调', () => {
    const ctx = setup();
    ctx.controller.open(createKnowledgeIndex(entries(), ROOT), null);
    ctx.exportButton.click();
    expect(ctx.onExportSvg).toHaveBeenCalledTimes(1);
    const svg = ctx.onExportSvg?.mock.calls[0]?.[0] as SVGSVGElement;
    expect(svg.tagName.toLowerCase()).toBe('svg');
  });

  it('未提供导出回调时内部下载 SVG', () => {
    const ctx = setup({ withExport: false });
    ctx.controller.open(createKnowledgeIndex(entries(), ROOT), null);
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:graph');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clicks: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push(this.download);
    });
    ctx.exportButton.click();
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(clicks).toEqual(['知识关系图.svg']);
    expect(revokeUrl).not.toHaveBeenCalled();
  });

  it('空工作区仍可打开并显示提示', () => {
    const ctx = setup();
    ctx.controller.open(null, null);
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.canvas.textContent).toContain('工作区暂无文档');
    expect(ctx.canvas.querySelector('svg')).toBeNull();
    expect(ctx.exportButton.disabled).toBe(true);

    ctx.controller.close();
    ctx.controller.open(createKnowledgeIndex([], ROOT), null);
    expect(ctx.canvas.textContent).toContain('工作区暂无文档');
    expect(ctx.exportButton.disabled).toBe(true);
  });

  it('打开时同步提示文案', () => {
    const ctx = setup();
    ctx.controller.open(null, null);
    expect(ctx.hint.textContent).toBe('展示当前工作区文档之间的双链关系；点击节点可打开对应笔记。');
  });
});
