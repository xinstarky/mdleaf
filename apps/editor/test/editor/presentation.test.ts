// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPresentation,
  type PresentationController,
  type PresentationElements,
  splitSlides,
} from '../../src/editor/presentation.js';

describe('splitSlides', () => {
  it('按 --- / *** / ___ 分隔线分页', () => {
    expect(splitSlides('# A\n\n---\n\n# B\n\n***\n\n# C')).toEqual(['# A', '# B', '# C']);
    expect(splitSlides('one\n___\ntwo')).toEqual(['one', 'two']);
    expect(splitSlides('one\n- - - no')).toEqual(['one\n- - - no']);
  });

  it('支持 CRLF 换行', () => {
    expect(splitSlides('A\r\n---\r\nB\r\n***\r\nC')).toEqual(['A', 'B', 'C']);
    expect(splitSlides('# A\r\nbody\r\n## B\r\nbody2')).toEqual(['# A\nbody', '## B\nbody2']);
  });

  it('移除 YAML frontmatter，不把其中的 --- 当分页符', () => {
    expect(splitSlides('---\ntitle: 演示\ntags: [a, b]\n---\n\n# A\n\n---\n\n# B')).toEqual([
      '# A',
      '# B',
    ]);
    expect(splitSlides('---\ntitle: 演示\n...\n# Only')).toEqual(['# Only']);
    expect(splitSlides('---\ntitle: 演示\nauthor: x\n---\n\n正文')).toEqual(['正文']);
  });

  it('围栏代码块内的分隔线与标题不切页', () => {
    const doc = '# A\n\n```md\n---\n# 不是标题\n***\n```\n\n---\n\n# B';
    expect(splitSlides(doc)).toEqual(['# A\n\n```md\n---\n# 不是标题\n***\n```', '# B']);
    expect(splitSlides('# One\n\n~~~\n# fake\n---\n~~~\n\n# Two')).toEqual([
      '# One\n\n~~~\n# fake\n---\n~~~',
      '# Two',
    ]);
  });

  it('丢弃空段', () => {
    expect(splitSlides('A\n---\n\n---\n\n---\nB')).toEqual(['A', 'B']);
    expect(splitSlides('\n\nA\n\n')).toEqual(['A']);
  });

  it('没有分隔线时按一级/二级标题分页，三级标题不切', () => {
    expect(splitSlides('# A\n内容\n\n## B\n内容\n\n### C\n内容')).toEqual([
      '# A\n内容',
      '## B\n内容\n\n### C\n内容',
    ]);
  });

  it('首个标题前的非空内容独立成页', () => {
    expect(splitSlides('前言段落\n\n# A\n正文\n\n# B\n正文')).toEqual([
      '前言段落',
      '# A\n正文',
      '# B\n正文',
    ]);
  });

  it('标题少于 2 个时回退整篇为一页', () => {
    expect(splitSlides('# 只有标题\n正文\n\n继续')).toEqual(['# 只有标题\n正文\n\n继续']);
    expect(splitSlides('没有任何标题的正文')).toEqual(['没有任何标题的正文']);
  });

  it('空文档返回空数组', () => {
    expect(splitSlides('')).toEqual([]);
    expect(splitSlides('   \n\n\t\n')).toEqual([]);
    expect(splitSlides('---\ntitle: only frontmatter\n---\n\n')).toEqual([]);
  });
});

interface SetupResult {
  controller: PresentationController;
  elements: PresentationElements;
  notify: ReturnType<typeof vi.fn>;
  renderMarkdown: ReturnType<typeof vi.fn>;
  decorateSlide: ReturnType<typeof vi.fn>;
  setMarkdown(markdown: string): void;
}

const controllers: PresentationController[] = [];

function setup(initial = '# 第一页\n\n---\n\n# 第二页'): SetupResult {
  const overlay = document.createElement('div');
  const stage = document.createElement('div');
  const slideEl = document.createElement('div');
  const counterEl = document.createElement('span');
  const progressBarEl = document.createElement('span');
  const prevButton = document.createElement('button');
  const nextButton = document.createElement('button');
  const closeButton = document.createElement('button');
  stage.append(slideEl);
  overlay.append(stage, prevButton, counterEl, nextButton, closeButton);
  document.body.append(overlay);

  let markdown = initial;
  const notify = vi.fn();
  const renderMarkdown = vi.fn((source: string) => `<p>${source}</p>`);
  const decorateSlide = vi.fn();
  const controller = createPresentation({
    elements: {
      overlay,
      slideEl,
      counterEl,
      progressBarEl,
      prevButton,
      nextButton,
      closeButton,
    },
    getMarkdown: () => markdown,
    renderMarkdown,
    decorateSlide,
    notify,
  });
  controllers.push(controller);
  return {
    controller,
    elements: {
      overlay,
      slideEl,
      counterEl,
      progressBarEl,
      prevButton,
      nextButton,
      closeButton,
    },
    notify,
    renderMarkdown,
    decorateSlide,
    setMarkdown: (next) => {
      markdown = next;
    },
  };
}

function press(key: string, options: KeyboardEventInit = {}, target: EventTarget = document.body) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.close();
  document.body.replaceChildren();
  document.body.classList.remove('presenting');
});

describe('createPresentation', () => {
  it('构造后初始化为关闭状态', () => {
    const { controller, elements } = setup();
    expect(controller.isOpen()).toBe(false);
    expect(elements.overlay.hidden).toBe(true);
    expect(document.body.classList.contains('presenting')).toBe(false);
  });

  it('打开时切到第一页、显示界面并聚焦退出按钮', () => {
    const { controller, elements } = setup();
    expect(controller.open()).toBe(true);
    expect(controller.isOpen()).toBe(true);
    expect(elements.overlay.hidden).toBe(false);
    expect(document.body.classList.contains('presenting')).toBe(true);
    expect(elements.slideEl.innerHTML).toBe('<p># 第一页</p>');
    expect(elements.counterEl.textContent).toBe('第 1 / 2 页');
    expect(elements.prevButton.textContent).toBe('上一页');
    expect(elements.nextButton.textContent).toBe('下一页');
    expect(elements.closeButton.textContent).toBe('退出演示');
    expect(elements.progressBarEl.style.width).toBe('50%');
    expect(elements.prevButton.disabled).toBe(true);
    expect(elements.nextButton.disabled).toBe(false);
    expect(document.activeElement).toBe(elements.closeButton);
  });

  it('关闭时隐藏界面并移除 presenting 类', () => {
    const { controller, elements } = setup();
    controller.open();
    controller.close();
    expect(controller.isOpen()).toBe(false);
    expect(elements.overlay.hidden).toBe(true);
    expect(document.body.classList.contains('presenting')).toBe(false);
  });

  it('空文档不打开并提示', () => {
    const { controller, elements, notify } = setup('');
    expect(controller.open()).toBe(false);
    expect(controller.isOpen()).toBe(false);
    expect(elements.overlay.hidden).toBe(true);
    expect(notify).toHaveBeenCalledWith('没有可演示的内容', 'info');
  });

  it('翻页夹紧边界、按钮禁用态、页码与进度条同步', () => {
    const { controller, elements, renderMarkdown } = setup('一\n---\n二\n---\n三');
    controller.open();
    expect(controller.slideCount()).toBe(3);
    expect(controller.currentIndex()).toBe(0);
    expect(elements.progressBarEl.style.width).toBe(`${(1 / 3) * 100}%`);
    expect(elements.prevButton.disabled).toBe(true);

    controller.next();
    expect(controller.currentIndex()).toBe(1);
    expect(elements.counterEl.textContent).toBe('第 2 / 3 页');
    expect(elements.slideEl.innerHTML).toBe('<p>二</p>');
    expect(elements.prevButton.disabled).toBe(false);
    expect(elements.nextButton.disabled).toBe(false);

    controller.next();
    controller.next();
    expect(controller.currentIndex()).toBe(2);
    expect(elements.counterEl.textContent).toBe('第 3 / 3 页');
    expect(elements.progressBarEl.style.width).toBe('100%');
    expect(elements.nextButton.disabled).toBe(true);

    controller.prev();
    controller.prev();
    controller.prev();
    expect(controller.currentIndex()).toBe(0);
    expect(elements.prevButton.disabled).toBe(true);

    controller.go(99);
    expect(controller.currentIndex()).toBe(2);
    expect(elements.slideEl.innerHTML).toBe('<p>三</p>');
    controller.go(-5);
    expect(controller.currentIndex()).toBe(0);
    expect(elements.slideEl.innerHTML).toBe('<p>一</p>');
    expect(renderMarkdown).toHaveBeenCalledWith('一');
  });

  it('Home / End 跳到首页与末页', () => {
    const { controller } = setup('一\n---\n二\n---\n三');
    controller.open();
    press('End');
    expect(controller.currentIndex()).toBe(2);
    press('Home');
    expect(controller.currentIndex()).toBe(0);
  });

  it('键盘映射：前进、后退与 Esc 退出', () => {
    const { controller, elements } = setup('一\n---\n二\n---\n三');
    controller.open();
    for (const key of ['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter']) {
      controller.go(0);
      press(key);
      expect(controller.currentIndex(), key).toBe(1);
    }
    for (const key of ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']) {
      controller.go(2);
      press(key);
      expect(controller.currentIndex(), key).toBe(1);
    }
    press('Escape');
    expect(controller.isOpen()).toBe(false);
    expect(elements.overlay.hidden).toBe(true);
    expect(document.body.classList.contains('presenting')).toBe(false);
  });

  it('按键处理阻止默认行为与传播，其余按键也阻止传播但保留 Tab 默认行为', () => {
    const { controller } = setup();
    controller.open();
    const windowListener = vi.fn();
    const documentListener = vi.fn();
    window.addEventListener('keydown', windowListener);
    document.addEventListener('keydown', documentListener);

    const arrowEvent = press('ArrowRight');
    expect(arrowEvent.defaultPrevented).toBe(true);
    expect(windowListener).not.toHaveBeenCalled();
    expect(documentListener).not.toHaveBeenCalled();

    const keyEvent = press('a');
    expect(keyEvent.defaultPrevented).toBe(false);
    expect(windowListener).not.toHaveBeenCalled();
    expect(documentListener).not.toHaveBeenCalled();

    const tabEvent = press('Tab');
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(windowListener).not.toHaveBeenCalled();

    window.removeEventListener('keydown', windowListener);
    document.removeEventListener('keydown', documentListener);
  });

  it('关闭后不拦截按键', () => {
    const { controller } = setup();
    const windowListener = vi.fn();
    window.addEventListener('keydown', windowListener);
    const event = press('ArrowRight');
    expect(event.defaultPrevented).toBe(false);
    expect(windowListener).toHaveBeenCalledTimes(1);
    expect(controller.isOpen()).toBe(false);
    window.removeEventListener('keydown', windowListener);
  });

  it('渲染抛错时回退为纯文本', () => {
    const { controller, elements, renderMarkdown, decorateSlide } = setup();
    renderMarkdown.mockImplementation(() => {
      throw new Error('boom');
    });
    controller.open();
    expect(elements.slideEl.textContent).toBe('# 第一页');
    controller.next();
    expect(elements.slideEl.textContent).toBe('# 第二页');
    expect(decorateSlide).not.toHaveBeenCalled();
  });

  it('打开与翻页时在 renderMarkdown 之后调用 decorateSlide 增强幻灯片', () => {
    const { controller, elements, renderMarkdown, decorateSlide } = setup();
    decorateSlide.mockImplementation((root: HTMLElement) => {
      expect(renderMarkdown).toHaveBeenCalled();
      const mark = document.createElement('span');
      mark.className = 'decorated';
      root.append(mark);
    });
    controller.open();
    expect(decorateSlide).toHaveBeenCalledTimes(1);
    expect(decorateSlide).toHaveBeenCalledWith(elements.slideEl);
    expect(elements.slideEl.querySelector('.decorated')).not.toBeNull();
    expect(elements.slideEl.querySelector('p')?.textContent).toBe('# 第一页');

    controller.next();
    expect(decorateSlide).toHaveBeenCalledTimes(2);
    expect(elements.slideEl.querySelector('p')?.textContent).toBe('# 第二页');
    expect(elements.slideEl.querySelector('.decorated')).not.toBeNull();
  });

  it('按钮翻页与关闭', () => {
    const { controller, elements } = setup();
    controller.open();
    elements.nextButton.click();
    expect(controller.currentIndex()).toBe(1);
    elements.prevButton.click();
    expect(controller.currentIndex()).toBe(0);
    elements.closeButton.click();
    expect(controller.isOpen()).toBe(false);
  });

  it('重复 open 重置到第一页并重新读取文档', () => {
    const { controller, setMarkdown, elements } = setup();
    controller.open();
    controller.go(1);
    expect(controller.currentIndex()).toBe(1);
    setMarkdown('新一\n---\n新二\n---\n新三');
    expect(controller.open()).toBe(true);
    expect(controller.currentIndex()).toBe(0);
    expect(controller.slideCount()).toBe(3);
    expect(elements.slideEl.innerHTML).toBe('<p>新一</p>');
  });

  it('切换页面时滚动到顶部并触发切换动画类', () => {
    const { controller, elements } = setup();
    controller.open();
    elements.slideEl.scrollTop = 120;
    elements.slideEl.parentElement!.scrollTop = 80;
    expect(elements.slideEl.classList.contains('presentation-enter')).toBe(true);
    controller.next();
    expect(elements.slideEl.scrollTop).toBe(0);
    expect(elements.slideEl.parentElement!.scrollTop).toBe(0);
    expect(elements.slideEl.classList.contains('presentation-enter')).toBe(true);
  });
});
