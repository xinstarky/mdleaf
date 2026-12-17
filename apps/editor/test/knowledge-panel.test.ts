// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUiLanguage } from '../src/i18n.js';
import { createKnowledgeIndex, type KnowledgeEntry } from '../src/knowledge.js';
import { createKnowledgePanel, type KnowledgePanelElements } from '../src/knowledge-panel.js';

const ROOT = '/docs';

function entries(): KnowledgeEntry[] {
  return [
    {
      path: '/docs/a.md',
      title: 'Alpha',
      tags: ['tag'],
      links: ['b'],
    },
    {
      path: '/docs/b.md',
      title: 'Beta',
      tags: ['tag', 'other'],
      links: [],
    },
  ];
}

function setup() {
  const card = document.createElement('div');
  const body = document.createElement('div');
  card.append(body);
  document.body.append(card);
  const onOpenFile = vi.fn();
  const onOpenGraph = vi.fn();
  const elements: KnowledgePanelElements = { card, body };
  const panel = createKnowledgePanel({ elements, onOpenFile, onOpenGraph });
  return { panel, body, onOpenFile, onOpenGraph };
}

function buttonByText(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === text,
  );
}

afterEach(() => {
  setUiLanguage('zh');
  document.body.replaceChildren();
});

describe('知识面板', () => {
  it('无工作区时展示提示、当前标签与关系图入口', () => {
    const { panel, body, onOpenGraph } = setup();
    panel.update('# 文档\n\n正文 #tag', null);

    expect(body.textContent).toContain('当前标签');
    const chips = [...body.querySelectorAll('.knowledge-chip')];
    expect(chips.map((chip) => chip.textContent)).toEqual(['#tag']);
    expect(body.textContent).toContain('工作区标签');
    expect(body.textContent).toContain('打开工作区后可查看全部标签与反向链接');
    expect(body.textContent).toContain('反向链接');
    expect(body.textContent).toContain('暂无反向链接');

    const action = body.querySelector<HTMLButtonElement>('.knowledge-action');
    expect(action?.textContent).toBe('关系图…');
    action?.click();
    expect(onOpenGraph).toHaveBeenCalledTimes(1);
  });

  it('无标签与无反向链接时显示对应文案', () => {
    const { panel, body } = setup();
    panel.setIndex(createKnowledgeIndex([], ROOT));
    panel.update('纯文本内容', null);
    expect(body.querySelectorAll('.knowledge-chip')).toHaveLength(0);
    expect(body.textContent).toContain('无标签');
    expect(body.textContent).toContain('暂无反向链接');
  });

  it('工作区标签点击展开/收起并打开文件', () => {
    const { panel, body, onOpenFile } = setup();
    panel.setIndex(createKnowledgeIndex(entries(), ROOT));
    panel.update('正文', null);

    const tagButton = buttonByText(body, '#tag (2)');
    expect(tagButton).toBeDefined();
    expect(body.querySelector('.knowledge-tag-files')).toBeNull();

    tagButton!.click();
    const files = body.querySelector('.knowledge-tag-files');
    expect(files).not.toBeNull();
    const fileButtons = [...files!.querySelectorAll<HTMLButtonElement>('button')];
    expect(fileButtons.map((button) => button.textContent)).toEqual(['Alpha', 'Beta']);
    expect(fileButtons[0]?.title).toBe('/docs/a.md');
    fileButtons[1]?.click();
    expect(onOpenFile).toHaveBeenCalledWith('/docs/b.md');

    // update 后展开状态保留
    panel.update('正文变化 #x', null);
    expect(body.querySelector('.knowledge-tag-files')).not.toBeNull();

    // 再次点击收起
    buttonByText(body, '#tag (2)')!.click();
    expect(body.querySelector('.knowledge-tag-files')).toBeNull();
  });

  it('反向链接点击打开对应文件，setIndex 后保留展开状态', () => {
    const { panel, body, onOpenFile } = setup();
    panel.setIndex(createKnowledgeIndex(entries(), ROOT));
    panel.update('正文', '/docs/b.md');

    const backlinkList = body.querySelector('.knowledge-link-list');
    expect(backlinkList).not.toBeNull();
    const buttons = [...backlinkList!.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['Alpha']);
    expect(buttons[0]?.title).toBe('/docs/a.md');
    buttons[0]?.click();
    expect(onOpenFile).toHaveBeenCalledWith('/docs/a.md');

    // 展开标签后重新 setIndex，展开状态仍在
    buttonByText(body, '#tag (2)')!.click();
    expect(body.querySelector('.knowledge-tag-files')).not.toBeNull();
    panel.setIndex(createKnowledgeIndex(entries(), ROOT));
    expect(body.querySelector('.knowledge-tag-files')).not.toBeNull();
  });

  it('setIndex(null) 清空工作区信息', () => {
    const { panel, body } = setup();
    panel.setIndex(createKnowledgeIndex(entries(), ROOT));
    panel.update('正文', '/docs/b.md');
    expect(body.querySelector('.knowledge-link-list')).not.toBeNull();

    panel.setIndex(null);
    expect(body.textContent).toContain('打开工作区后可查看全部标签与反向链接');
    expect(body.querySelector('.knowledge-link-list')).toBeNull();
  });
});
