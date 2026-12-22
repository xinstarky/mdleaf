import { encodeHref } from '@mdleaf/core';
import type { AiWritingAction } from '../ai/ai-writing.js';
import type { EditorHandle } from '../editor/editor.js';
import type { ImageTools } from '../editor/image-tools.js';
import type { OutlineResult } from '../editor/outline.js';
import type { OutlineView } from '../editor/outline-view.js';
import { isExternalHref } from '../editor/preview.js';
import type { WorkspaceKnowledge } from '../knowledge/knowledge.js';
import type { Settings } from '../settings/settings.js';
import { previewEl } from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import type { ContextMenuEntry } from '../ui/context-menu.js';
import { toast } from '../ui/toast.js';
import type { SyncHandle } from '../workspace/sync.js';
import type { TabState } from '../workspace/tab-session.js';
import { inDesktop, openExternal } from './bridge.js';
import { writeClipboard } from './clipboard.js';

export function markdownHeadingLink(label: string, id: string): string {
  const escaped = label.replace(/([\\[\]])/gu, '\\$1');
  return `[${escaped}](#${id})`;
}

export function headingAnchorMarkdown(anchor: HTMLAnchorElement): string {
  const href = anchor.getAttribute('href') ?? '';
  const id = href.startsWith('#') ? href.slice(1) : '';
  let decoded = id;
  try {
    decoded = decodeURIComponent(id);
  } catch {
    /* 保留原始片段 */
  }
  const heading = anchor.closest<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6');
  let label = decoded;
  if (heading !== null) {
    const clone = heading.cloneNode(true) as HTMLElement;
    for (const marker of clone.querySelectorAll('.heading-anchor')) marker.remove();
    const text = (clone.textContent ?? '').replace(/\s+/gu, ' ').trim();
    if (text !== '') label = text;
  }
  return decoded === '' ? href : markdownHeadingLink(label, decoded);
}

export function selectionInside(root: HTMLElement): string {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return '';
  const anchorEl =
    selection.anchorNode instanceof Element
      ? selection.anchorNode
      : (selection.anchorNode?.parentElement ?? null);
  const focusEl =
    selection.focusNode instanceof Element
      ? selection.focusNode
      : (selection.focusNode?.parentElement ?? null);
  if (anchorEl === null || focusEl === null) return '';
  if (!root.contains(anchorEl) || !root.contains(focusEl)) return '';
  return selection.toString();
}

export interface ContextEntriesDeps {
  getSettings(): Settings;
  getTabs(): readonly TabState[];
  getOutlineResult(): OutlineResult;
  getKnowledgeIndex(): WorkspaceKnowledge | null;
  getCurrentPath(): string | null;
  getSync(): SyncHandle | null;
  editor: EditorHandle;
  outlineView: Pick<OutlineView, 'updateActive'>;
  imageTools: Pick<ImageTools, 'openLightbox' | 'canRenameImage' | 'renameImage'>;
  imageRenameDialogBox: { open(fileName: string): Promise<string | null> };
  cutSelection(): Promise<void> | void;
  copySelection(): Promise<void> | void;
  pasteClipboard(): Promise<void> | void;
  runEditorCommand(command: Parameters<EditorHandle['command']>[0]): void;
  openLinkDialog(): void;
  openTranslateDialog(preset?: { text: string; allowApply: false }): void;
  runAiWriting(action: AiWritingAction): void;
  openPath(path: string): Promise<void>;
  exportDocument(): void | Promise<void>;
  newFile(): Promise<void> | void;
  closeTab(id: string): Promise<void> | void;
  closeTabs(ids: readonly string[], preferredId?: string): Promise<void> | void;
  openFile(): Promise<void> | void;
  saveFile(): Promise<unknown> | void;
  openSettings(): void;
  openCommandPalette(): void;
  setSuppressCaretSync(value: boolean): void;
  cancelCaretFollow(): void;
  suppressEditorFollowBriefly(): void;
  narrowLayout(): boolean;
  closeOutlineDrawer(): void;
}

export interface ContextEntries {
  copyTextToClipboard(text: string, successMessage?: string): Promise<void>;
  headingAnchorMarkdown(anchor: HTMLAnchorElement): string;
  openPreviewLink(href: string): void;
  handleWikiLinkClick(target: string, section: string): void;
  prepareEditorContext(event: MouseEvent): void;
  editorContextEntries(): ContextMenuEntry[];
  previewContextEntries(target: Element): ContextMenuEntry[];
  tabContextEntries(tabElement: HTMLElement): ContextMenuEntry[];
  jumpToOutlineItem(item: { id: string; offset: number }): void;
  outlineContextEntries(itemElement: HTMLElement): ContextMenuEntry[];
  globalContextEntries(): ContextMenuEntry[];
}

export function createContextEntries(deps: ContextEntriesDeps): ContextEntries {
  function copyTextToClipboard(text: string, successMessage = t('已复制')): Promise<void> {
    if (text === '') {
      toast(t('没有可复制的内容'), 'info', 1800);
      return Promise.resolve();
    }
    return writeClipboard(text).then(
      () => toast(successMessage, 'success', 1200),
      (error: unknown) =>
        toast(t('复制失败：{error}', { error: errorMessage(error) }), 'error', 2600),
    );
  }

  function openPreviewLink(href: string): void {
    if (!isExternalHref(href)) return;
    void openExternal(href).catch((error: unknown) => {
      toast(t('无法打开链接：{error}', { error: errorMessage(error) }), 'error', 3200);
    });
  }

  function handleWikiLinkClick(target: string, section: string): void {
    void section;
    const knowledgeIndex = deps.getKnowledgeIndex();
    if (!inDesktop() || knowledgeIndex === null) {
      toast(t('双链跳转需要先打开工作区文件夹'), 'info', 3200);
      return;
    }
    const resolved = knowledgeIndex.resolveLink(target, deps.getCurrentPath() ?? undefined);
    if (resolved === null) {
      toast(t('未找到笔记：{target}', { target }), 'warning', 3200);
      return;
    }
    void deps.openPath(resolved.path);
  }

  function prepareEditorContext(event: MouseEvent): void {
    const pos = deps.editor.view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return;
    const { from, to } = deps.editor.view.state.selection.main;
    if (pos < from || pos > to) {
      deps.setSuppressCaretSync(true);
      try {
        deps.editor.view.dispatch({ selection: { anchor: pos } });
      } finally {
        deps.setSuppressCaretSync(false);
      }
    }
  }

  function editorContextEntries(): ContextMenuEntry[] {
    const hasSelection = deps.editor.getSelectedText() !== '';
    return [
      {
        label: t('剪切'),
        shortcut: 'Ctrl+X',
        disabled: !hasSelection,
        run: () => void deps.cutSelection(),
      },
      {
        label: t('复制'),
        shortcut: 'Ctrl+C',
        disabled: !hasSelection,
        run: () => void deps.copySelection(),
      },
      { label: t('粘贴'), shortcut: 'Ctrl+V', run: () => void deps.pasteClipboard() },
      { type: 'separator' },
      { label: t('加粗'), shortcut: 'Ctrl+B', run: () => deps.runEditorCommand('bold') },
      { label: t('斜体'), shortcut: 'Ctrl+I', run: () => deps.runEditorCommand('italic') },
      { label: t('行内代码'), shortcut: 'Ctrl+E', run: () => deps.runEditorCommand('code') },
      { label: t('链接…'), shortcut: 'Ctrl+K', run: () => deps.openLinkDialog() },
      { type: 'separator' },
      {
        label: t(hasSelection ? '翻译选中内容…' : '翻译…'),
        run: () => deps.openTranslateDialog(),
      },
      { type: 'separator' },
      {
        label: t('AI 润色'),
        disabled: !hasSelection,
        run: () => deps.runAiWriting('polish'),
      },
      {
        label: t('AI 改写'),
        disabled: !hasSelection,
        run: () => deps.runAiWriting('rewrite'),
      },
      {
        label: t('AI 摘要'),
        disabled: !hasSelection,
        run: () => deps.runAiWriting('summarize'),
      },
      {
        label: t('AI 校对'),
        disabled: !hasSelection,
        run: () => deps.runAiWriting('proofread'),
      },
      { label: t('AI 续写'), run: () => deps.runAiWriting('continue') },
      { type: 'separator' },
      { label: t('查找与替换…'), shortcut: 'Ctrl+F', run: () => deps.editor.openSearch() },
      { type: 'separator' },
      { label: t('撤销'), shortcut: 'Ctrl+Z', run: () => deps.runEditorCommand('undo') },
      { label: t('重做'), shortcut: 'Ctrl+Y', run: () => deps.runEditorCommand('redo') },
      { label: t('全选'), shortcut: 'Ctrl+A', run: () => deps.editor.command('selectAll') },
    ];
  }

  function previewRenderedText(): string {
    const clone = previewEl.cloneNode(true) as HTMLElement;
    for (const control of clone.querySelectorAll('.code-head, .heading-anchor')) control.remove();
    // biome-ignore lint/performance/useDomNodeTextContent: 需要保留可见块的换行排版
    return (clone.innerText ?? clone.textContent ?? '').trim();
  }

  async function renamePreviewImage(oldSrc: string): Promise<void> {
    const fileName = oldSrc.split(/[\\/]/u).pop() ?? oldSrc;
    const next = await deps.imageRenameDialogBox.open(fileName);
    if (next === null) return;
    try {
      const newSrc = await deps.imageTools.renameImage(oldSrc, next);
      if (newSrc === oldSrc) return;
      // oldSrc 来自预览的渲染 href（已百分号编码），Markdown 原文可能是原始写法，
      // 两种写法都替换；新引用按各自写法编码，避免含中文/空格的旧路径改名失败后引用残留。
      let decodedOld = oldSrc;
      try {
        decodedOld = decodeURIComponent(oldSrc);
      } catch {
        /* 保留原始写法 */
      }
      if (decodedOld !== oldSrc) deps.editor.replaceAllText(decodedOld, newSrc);
      if (decodedOld !== oldSrc) deps.editor.replaceAllText(oldSrc, encodeHref(newSrc));
      else deps.editor.replaceAllText(oldSrc, newSrc);
      toast(
        t('图片已重命名为 {name}', { name: newSrc.split(/[\\/]/u).pop() ?? newSrc }),
        'success',
      );
    } catch (error) {
      toast(t('图片重命名失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  function previewContextEntries(target: Element): ContextMenuEntry[] {
    const entries: ContextMenuEntry[] = [];
    const addSeparator = (): void => {
      const last = entries[entries.length - 1];
      if (last !== undefined && last.type !== 'separator') entries.push({ type: 'separator' });
    };

    const selection = selectionInside(previewEl);
    if (selection.trim() !== '') {
      entries.push(
        {
          label: t('复制选中文本'),
          shortcut: 'Ctrl+C',
          run: () => void copyTextToClipboard(selection),
        },
        {
          label: t('翻译选中文本…'),
          run: () => deps.openTranslateDialog({ text: selection, allowApply: false }),
        },
      );
    }

    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (anchor !== null) {
      addSeparator();
      if (anchor.classList.contains('wiki-link')) {
        const wikiTarget = anchor.dataset.wikiTarget ?? '';
        const wikiSection = anchor.dataset.wikiSection ?? '';
        if (wikiTarget !== '') {
          entries.push(
            {
              label: t('打开双链目标'),
              run: () => handleWikiLinkClick(wikiTarget, wikiSection),
            },
            {
              label: t('复制双链目标'),
              run: () => void copyTextToClipboard(wikiTarget, t('已复制双链目标')),
            },
          );
        }
      } else if (anchor.classList.contains('heading-anchor')) {
        entries.push({
          label: t('复制 Markdown 链接'),
          run: () =>
            void copyTextToClipboard(headingAnchorMarkdown(anchor), t('已复制 Markdown 链接')),
        });
      } else {
        const href = anchor.getAttribute('href') ?? '';
        if (href !== '') {
          if (isExternalHref(href)) {
            entries.push({ label: t('打开链接'), run: () => openPreviewLink(href) });
          }
          entries.push({
            label: t('复制链接地址'),
            run: () => void copyTextToClipboard(anchor.href || href),
          });
        }
      }
    }

    const image = target.closest<HTMLImageElement>('img');
    if (image !== null) {
      addSeparator();
      const markdownSrc = image.dataset.originalSrc ?? image.getAttribute('src') ?? image.src;
      const alt = image.alt.replace(/([\\[\]])/gu, '\\$1');
      entries.push(
        {
          label: t('查看大图'),
          run: () => deps.imageTools.openLightbox(image.currentSrc || image.src, image.alt),
        },
        {
          label: t('复制图片地址'),
          run: () => void copyTextToClipboard(markdownSrc),
        },
        {
          label: t('复制图片 Markdown'),
          run: () => void copyTextToClipboard(`![${alt}](${markdownSrc})`),
        },
      );
      if (deps.imageTools.canRenameImage(markdownSrc)) {
        entries.push({ label: t('重命名图片…'), run: () => void renamePreviewImage(markdownSrc) });
      }
    }

    const codeWrapper = target.closest<HTMLElement>('.code-block');
    const pre = target.closest('pre') ?? codeWrapper?.querySelector('pre') ?? null;
    if (pre !== null) {
      addSeparator();
      const code = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
      entries.push({ label: t('复制代码'), run: () => void copyTextToClipboard(code) });
    }

    if (entries.length === 0) {
      entries.push(
        {
          label: t('复制 Markdown 原文'),
          run: () => void copyTextToClipboard(deps.editor.getValue()),
        },
        {
          label: t('复制渲染文本'),
          run: () => void copyTextToClipboard(previewRenderedText()),
        },
        { type: 'separator' },
        { label: t('导出独立 HTML…'), run: () => void deps.exportDocument() },
      );
    }
    return entries;
  }

  function tabContextEntries(tabElement: HTMLElement): ContextMenuEntry[] {
    const tabId = tabElement.dataset.tabId ?? '';
    const tabs = deps.getTabs();
    const index = tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0) return globalContextEntries();
    const otherIds = tabs.filter((tab) => tab.id !== tabId).map((tab) => tab.id);
    const rightIds = tabs.slice(index + 1).map((tab) => tab.id);
    return [
      { label: t('新建标签页'), shortcut: 'Ctrl+T', run: () => void deps.newFile() },
      { type: 'separator' },
      { label: t('关闭标签页'), shortcut: 'Ctrl+W', run: () => void deps.closeTab(tabId) },
      {
        label: t('关闭其他标签页'),
        disabled: otherIds.length === 0,
        run: () => void deps.closeTabs(otherIds, tabId),
      },
      {
        label: t('关闭右侧标签页'),
        disabled: rightIds.length === 0,
        run: () => void deps.closeTabs(rightIds, tabId),
      },
    ];
  }

  /** 大纲/目录跳转：预览模式下直接滚动预览，避免操作被隐藏的编辑器 */
  function jumpToOutlineItem(item: { id: string; offset: number }): void {
    const settings = deps.getSettings();
    const sync = deps.getSync();
    deps.outlineView.updateActive(item.offset);
    if (document.body.dataset.view === 'preview') {
      sync?.scrollPreviewToOffset(item.offset, 0);
    } else if (settings.syncScroll && sync !== null && document.body.dataset.view === 'split') {
      // 分栏同步开启时让编辑区和预览同时跳到标题：先把光标移到标题，
      // 由 CodeMirror 处理长文档虚拟行测量后的滚动定位，再按锚点对齐预览；
      // 期间忽略编辑器滚动触发的比例同步，避免预览被拉回比例位置。
      deps.cancelCaretFollow();
      deps.suppressEditorFollowBriefly();
      deps.setSuppressCaretSync(true);
      deps.editor.view.dispatch({ selection: { anchor: item.offset } });
      deps.setSuppressCaretSync(false);
      deps.editor.scrollToOffset(item.offset);
      sync.scrollPreviewToOffset(item.offset, 0);
      deps.editor.focus();
    } else {
      // 仅编辑或分栏未同步时也要跳过滚动触发的大纲回写，避免跳到文档末尾标题后被参考线改回上一节
      deps.suppressEditorFollowBriefly();
      deps.editor.scrollToOffset(item.offset);
      deps.editor.focus();
    }
    if (deps.narrowLayout()) deps.closeOutlineDrawer();
  }

  function outlineContextEntries(itemElement: HTMLElement): ContextMenuEntry[] {
    const id = itemElement.dataset.id ?? '';
    const item = deps.getOutlineResult().flat.find((entry) => entry.id === id);
    if (item === undefined) return globalContextEntries();
    return [
      {
        label: t('跳转到标题'),
        run: () => jumpToOutlineItem(item),
      },
      { label: t('复制标题文字'), run: () => void copyTextToClipboard(item.text) },
      {
        label: t('复制标题链接'),
        run: () =>
          void copyTextToClipboard(
            markdownHeadingLink(item.text, item.id),
            t('已复制 Markdown 链接'),
          ),
      },
    ];
  }

  function globalContextEntries(): ContextMenuEntry[] {
    return [
      { label: t('新建标签页'), shortcut: 'Ctrl+T', run: () => void deps.newFile() },
      { label: t('打开文件…'), shortcut: 'Ctrl+O', run: () => void deps.openFile() },
      { label: t('保存'), shortcut: 'Ctrl+S', run: () => void deps.saveFile() },
      { type: 'separator' },
      { label: t('查找与替换…'), shortcut: 'Ctrl+F', run: () => deps.editor.openSearch() },
      { label: t('翻译…'), run: () => deps.openTranslateDialog() },
      { type: 'separator' },
      { label: t('打开设置…'), shortcut: 'Ctrl+,', run: () => deps.openSettings() },
      {
        label: t('命令面板…'),
        shortcut: 'Ctrl+Shift+P',
        run: () => deps.openCommandPalette(),
      },
    ];
  }

  return {
    copyTextToClipboard,
    headingAnchorMarkdown,
    openPreviewLink,
    handleWikiLinkClick,
    prepareEditorContext,
    editorContextEntries,
    previewContextEntries,
    tabContextEntries,
    jumpToOutlineItem,
    outlineContextEntries,
    globalContextEntries,
  };
}
