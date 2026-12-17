// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockAnchor } from '../src/anchors.js';
import type { EditorHandle } from '../src/editor.js';
import { createSync } from '../src/sync.js';

const ANCHORS: readonly BlockAnchor[] = [
  { id: 'a', offset: 0, end: 100 },
  { id: 'b', offset: 100, end: 200 },
  { id: 'c', offset: 200, end: 300 },
];

const PREVIEW_BLOCKS: Record<string, { contentTop: number; height: number }> = {
  a: { contentTop: 50, height: 100 },
  b: { contentTop: 300, height: 100 },
  c: { contentTop: 600, height: 100 },
};

const EDITOR_TOPS: Record<number, number> = { 0: 0, 100: 200, 200: 400 };

function rect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 600,
    bottom: top + height,
    width: 600,
    height,
    toJSON: () => ({}),
  } as DOMRect;
}

function setup(anchors: readonly BlockAnchor[] = ANCHORS) {
  const pane = document.createElement('div');
  Object.defineProperty(pane, 'clientHeight', { value: 500, configurable: true });
  Object.defineProperty(pane, 'scrollHeight', { value: 1500, configurable: true });
  pane.getBoundingClientRect = () => rect(100, 500);
  const toolbar = document.createElement('div');
  toolbar.className = 'preview-toolbar';
  Object.defineProperty(toolbar, 'offsetHeight', { value: 40, configurable: true });
  pane.append(toolbar);
  const scrollTo = vi.fn((options?: ScrollToOptions | number) => {
    if (typeof options === 'object' && options !== null && typeof options.top === 'number') {
      pane.scrollTop = options.top;
    }
  });
  pane.scrollTo = scrollTo as typeof pane.scrollTo;

  for (const anchor of anchors) {
    const layout = PREVIEW_BLOCKS[anchor.id];
    if (layout === undefined) continue;
    const block = document.createElement('div');
    block.id = anchor.id;
    block.getBoundingClientRect = () =>
      rect(140 + layout.contentTop - pane.scrollTop, layout.height);
    pane.append(block);
  }
  document.body.append(pane);
  pane.scrollTop = 0;

  let editorScrollTop = 0;
  const editor = {
    getCursor: vi.fn(() => 0),
    getScrollTop: vi.fn(() => editorScrollTop),
    setScrollTop: vi.fn((top: number) => {
      editorScrollTop = top;
    }),
    getMaxScrollTop: vi.fn(() => 1200),
    getViewportHeight: vi.fn(() => 500),
    getOffsetTop: vi.fn((offset: number) => EDITOR_TOPS[offset] ?? 0),
    scrollToOffset: vi.fn(),
  } as unknown as EditorHandle & {
    getCursor: ReturnType<typeof vi.fn>;
    getScrollTop: ReturnType<typeof vi.fn>;
    setScrollTop: ReturnType<typeof vi.fn>;
    getOffsetTop: ReturnType<typeof vi.fn>;
  };

  let enabled = true;
  const sync = createSync({
    editor,
    preview: pane,
    getViewportInset: () => toolbar.offsetHeight,
    getAnchors: () => anchors,
    isEnabled: () => enabled,
  });

  return {
    pane,
    editor,
    scrollTo,
    sync,
    setEditorScrollTop: (top: number) => {
      editorScrollTop = top;
    },
    getEditorScrollTop: () => editorScrollTop,
    setEnabled: (next: boolean) => {
      enabled = next;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('sync', () => {
  it('光标移动时把对应位置滚到预览可视区 15% 处', () => {
    const ctx = setup();
    ctx.editor.getCursor.mockReturnValue(50);
    ctx.sync.followCaret();
    // a 块内容坐标 50、高 100，progress=0.5 → 光标内容坐标 100；
    // 可视高 460，15% = 69 → scrollTop = 100 - 69 = 31
    expect(ctx.scrollTo).toHaveBeenCalledWith({ top: 31, behavior: 'instant' });
  });

  it('预览滚到顶部与底部时分别对齐到编辑器顶部与底部', () => {
    const ctx = setup();
    ctx.pane.scrollTop = 0;
    ctx.sync.previewToEditor();
    expect(ctx.editor.setScrollTop).not.toHaveBeenCalled();

    ctx.pane.scrollTop = 1000;
    ctx.sync.previewToEditor();
    expect(ctx.editor.setScrollTop).toHaveBeenLastCalledWith(1200);
  });

  it('编辑区滚到顶部与底部时分别对齐到预览顶部与底部', () => {
    const ctx = setup();
    ctx.setEditorScrollTop(1200);
    ctx.sync.followScroll();
    expect(ctx.scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: 'instant' });
  });

  it('块内按像素比例连续插值，块边界处衔接不跳变', () => {
    const ctx = setup();
    ctx.pane.scrollTop = 250;
    ctx.sync.previewToEditor();
    // 参考线内容坐标 250 + 69 = 319，位于 b(300) 与 c(600) 之间：
    // 编辑器坐标 200 + (19/300)*200 = 212.667，减去 15% 可视高度 75 = 137.667
    expect(ctx.editor.setScrollTop).toHaveBeenLastCalledWith(expect.closeTo(137.667, 1));

    // 连续小步滚动时目标单调且步长平滑，不出现 0 平台后突跳
    const targets: number[] = [];
    for (let scroll = 0; scroll <= 900; scroll += 5) {
      ctx.pane.scrollTop = scroll;
      ctx.sync.previewToEditor();
      targets.push(ctx.getEditorScrollTop());
    }
    for (let index = 1; index < targets.length; index += 1) {
      const delta = (targets[index] as number) - (targets[index - 1] as number);
      expect(delta).toBeGreaterThanOrEqual(-0.01);
      expect(delta).toBeLessThan(12);
    }
  });

  it('双向映射互为逆映射', () => {
    const ctx = setup();
    ctx.pane.scrollTop = 250;
    ctx.sync.previewToEditor();
    const editorTop = ctx.getEditorScrollTop();
    expect(editorTop).toBeGreaterThan(0);

    // 等程序化滚动的锁定过期，再用编辑器位置反推预览
    vi.advanceTimersByTime(101);
    ctx.pane.scrollTop = 0;
    ctx.sync.followScroll();
    expect(ctx.scrollTo).toHaveBeenLastCalledWith({
      top: expect.closeTo(250, 1),
      behavior: 'instant',
    });
  });

  it('程序化滚动后的锁定期内忽略反向同步', () => {
    const ctx = setup();
    ctx.editor.getCursor.mockReturnValue(50);
    ctx.sync.followCaret();
    expect(ctx.scrollTo).toHaveBeenCalledTimes(1);

    // 仍停留在程序化滚动落点时忽略
    ctx.sync.previewToEditor();
    expect(ctx.editor.setScrollTop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(101);
    ctx.pane.scrollTop = 500;
    ctx.sync.previewToEditor();
    expect(ctx.editor.setScrollTop).toHaveBeenCalledTimes(1);
  });

  it('锁定期内用户把预览滚到别处时仍会同步编辑器', () => {
    const ctx = setup();
    ctx.editor.getCursor.mockReturnValue(50);
    ctx.sync.followCaret();
    ctx.pane.scrollTop = 500;
    ctx.sync.previewToEditor();
    expect(ctx.editor.setScrollTop).toHaveBeenCalledTimes(1);
  });

  it('预览滚动锁不阻断编辑器侧的即时滚动同步', () => {
    const ctx = setup();
    ctx.editor.getCursor.mockReturnValue(50);
    ctx.sync.followCaret();
    expect(ctx.scrollTo).toHaveBeenCalledTimes(1);

    ctx.setEditorScrollTop(300);
    ctx.sync.followScroll();
    expect(ctx.scrollTo).toHaveBeenCalledTimes(2);
  });

  it('关闭同步或没有锚点时不做滚动', () => {
    const ctx = setup();
    ctx.setEnabled(false);
    ctx.editor.getCursor.mockReturnValue(50);
    ctx.sync.followCaret();
    ctx.pane.scrollTop = 400;
    ctx.sync.previewToEditor();
    expect(ctx.scrollTo).not.toHaveBeenCalled();
    expect(ctx.editor.setScrollTop).not.toHaveBeenCalled();

    const empty = setup([]);
    empty.editor.getCursor.mockReturnValue(0);
    empty.sync.followCaret();
    empty.sync.previewToEditor();
    empty.sync.followScroll();
    expect(empty.scrollTo).not.toHaveBeenCalled();
    expect(empty.editor.setScrollTop).not.toHaveBeenCalled();
  });

  it('忽略没有渲染元素的锚点', () => {
    const anchors: readonly BlockAnchor[] = [
      { id: 'a', offset: 0, end: 100 },
      { id: 'missing', offset: 100, end: 200 },
      { id: 'c', offset: 200, end: 300 },
    ];
    const ctx = setup(anchors);
    ctx.pane.scrollTop = 500;
    ctx.sync.previewToEditor();
    expect(ctx.editor.setScrollTop).toHaveBeenCalledTimes(1);
    const [target] = ctx.editor.setScrollTop.mock.calls[0] as [number];
    expect(Number.isFinite(target)).toBe(true);
  });

  it('对齐完成后不重复写入滚动位置', () => {
    const ctx = setup();
    ctx.pane.scrollTop = 100;
    ctx.sync.previewToEditor();
    const first = ctx.getEditorScrollTop();
    ctx.editor.setScrollTop.mockClear();
    ctx.sync.previewToEditor();
    expect(ctx.editor.setScrollTop).not.toHaveBeenCalled();
    expect(ctx.getEditorScrollTop()).toBe(first);
  });
});
