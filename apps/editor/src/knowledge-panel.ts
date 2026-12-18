import { t } from './i18n.js';
import { collectDocumentTags, type KnowledgeEntry, type WorkspaceKnowledge } from './knowledge.js';

export interface KnowledgePanelElements {
  card: HTMLElement;
  body: HTMLElement;
}

export interface KnowledgePanelOptions {
  elements: KnowledgePanelElements;
  onOpenFile: (path: string) => void;
  onOpenGraph: () => void;
}

export interface KnowledgePanel {
  setIndex(index: WorkspaceKnowledge | null): void;
  update(markdown: string, currentPath: string | null): void;
}

type TagGroup = { tag: string; entries: KnowledgeEntry[] };

function baseName(path: string): string {
  const normalized = path.replace(/\\/gu, '/');
  return normalized.split('/').pop() ?? normalized;
}

function entryLabel(entry: KnowledgeEntry): string {
  const title = entry.title.trim();
  if (title !== '') return title;
  const name = baseName(entry.path);
  return name.replace(/\.(?:md|markdown)$/iu, '');
}

function sectionTitle(text: string): HTMLHeadingElement {
  const heading = document.createElement('h4');
  heading.className = 'knowledge-section-title';
  heading.textContent = text;
  return heading;
}

function emptyHint(text: string): HTMLParagraphElement {
  const hint = document.createElement('p');
  hint.className = 'knowledge-empty';
  hint.textContent = text;
  return hint;
}

function chipsContainer(): HTMLDivElement {
  const container = document.createElement('div');
  container.className = 'knowledge-chips';
  return container;
}

function fileButton(entry: KnowledgeEntry, onOpenFile: (path: string) => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'knowledge-link';
  button.dataset.path = entry.path;
  button.title = entry.path;
  button.textContent = entryLabel(entry);
  button.addEventListener('click', () => onOpenFile(entry.path));
  return button;
}

export function createKnowledgePanel(options: KnowledgePanelOptions): KnowledgePanel {
  const { body } = options.elements;
  let index: WorkspaceKnowledge | null = null;
  let markdown = '';
  let currentPath: string | null = null;
  const expandedTags = new Set<string>();

  function renderCurrentTags(parent: HTMLElement, tags: string[]): void {
    parent.append(sectionTitle(t('当前标签')));
    const chips = chipsContainer();
    for (const tag of tags) {
      const chip = document.createElement('span');
      chip.className = 'knowledge-chip';
      chip.textContent = `#${tag}`;
      chips.append(chip);
    }
    parent.append(chips);
  }

  function renderWorkspaceTags(parent: HTMLElement, groups: TagGroup[]): void {
    parent.append(sectionTitle(t('工作区标签')));
    const wrapper = document.createElement('div');
    wrapper.className = 'knowledge-tag-list';
    for (const group of groups) {
      const key = group.tag.toLowerCase();
      const expanded = expandedTags.has(key);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'knowledge-tag';
      button.dataset.tag = group.tag;
      button.setAttribute('aria-expanded', String(expanded));
      button.textContent = `#${group.tag} (${group.entries.length})`;
      button.addEventListener('click', () => {
        if (expandedTags.has(key)) expandedTags.delete(key);
        else expandedTags.add(key);
        render();
      });
      wrapper.append(button);
      if (expanded) {
        const files = document.createElement('div');
        files.className = 'knowledge-tag-files';
        for (const entry of group.entries) {
          files.append(fileButton(entry, options.onOpenFile));
        }
        wrapper.append(files);
      }
    }
    parent.append(wrapper);
  }

  function renderBacklinks(parent: HTMLElement, links: KnowledgeEntry[]): void {
    parent.append(sectionTitle(t('反向链接')));
    const list = document.createElement('div');
    list.className = 'knowledge-link-list';
    list.setAttribute('role', 'list');
    for (const entry of links) {
      const button = fileButton(entry, options.onOpenFile);
      button.setAttribute('role', 'listitem');
      list.append(button);
    }
    parent.append(list);
  }

  function actionButton(): HTMLButtonElement {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'knowledge-action';
    action.textContent = t('关系图…');
    action.addEventListener('click', () => options.onOpenGraph());
    return action;
  }

  function render(): void {
    body.replaceChildren();
    // 只渲染有内容的区块；三个区块都为空时合并成一行紧凑提示
    const tags = collectDocumentTags(markdown);
    const groups = index === null ? [] : index.tagGroups();
    const backlinks = currentPath === null || index === null ? [] : index.backlinks(currentPath);
    if (tags.length === 0 && groups.length === 0 && backlinks.length === 0) {
      const row = document.createElement('div');
      row.className = 'knowledge-empty-row';
      row.append(emptyHint(t('暂无标签与反向链接')), actionButton());
      body.append(row);
      return;
    }
    if (tags.length > 0) renderCurrentTags(body, tags);
    if (index !== null && groups.length > 0) renderWorkspaceTags(body, groups);
    if (backlinks.length > 0) renderBacklinks(body, backlinks);
    body.append(actionButton());
  }

  function setIndex(next: WorkspaceKnowledge | null): void {
    index = next;
    render();
  }

  function update(nextMarkdown: string, nextPath: string | null): void {
    markdown = nextMarkdown;
    currentPath = nextPath;
    render();
  }

  render();

  return { setIndex, update };
}
