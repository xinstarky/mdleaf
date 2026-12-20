import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  selectAll,
  undo,
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { type Diagnostic, linter } from '@codemirror/lint';
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  SearchQuery,
  search,
  searchKeymap,
  searchPanelOpen,
  selectMatches,
  setSearchQuery,
} from '@codemirror/search';
import { Compartment, EditorState, type Extension, Prec } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  type KeyBinding,
  keymap,
  lineNumbers,
  type Panel,
  placeholder,
  runScopeHandlers,
  scrollPastEnd,
  type ViewUpdate,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { searchPhrases, t } from '../shared/i18n.js';
import { lintMarkdown } from './markdown-lint.js';
import { snippetCompletionSource } from './snippets.js';

export type EditorCommand =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'ul'
  | 'ol'
  | 'quote'
  | 'link'
  | 'image'
  | 'undo'
  | 'redo'
  | 'selectAll';

interface EditorOptions {
  parent: HTMLElement;
  doc: string;
  lineNumbers: boolean;
  spellcheck: boolean;
  snippets?: boolean;
  lintHints?: boolean;
  placeholder?: string;
  onChange: () => void;
  onSelection: (offset: number, explicitSelection?: boolean) => void;
  onScroll: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onLink: () => void;
  onNewTab: () => void;
  onCloseTab: () => void;
  onToggleFocus: () => void;
  onReadOnly?: () => void;
}

export interface EditorHandle {
  readonly view: EditorView;
  getValue(): string;
  setDoc(value: string): void;
  getState(): EditorState;
  setState(state: EditorState): void;
  setCursor(offset: number): void;
  focus(): void;
  hasFocus(): boolean;
  getCursor(): number;
  getSelectedText(): string;
  replaceSelection(text: string, selectFrom?: number, selectTo?: number): void;
  /** 用 insert 替换 [from, to) 区间；返回是否应用（只读时 false）。 */
  replaceRange(from: number, to: number, insert: string): boolean;
  replaceDocument(text: string): void;
  /** 替换文档中所有 search 字符串（非重叠、从左到右），返回替换次数。 */
  replaceAllText(search: string, replacement: string): number;
  /** 在选区末尾（无选区时为光标处）插入文本，不替换选区。 */
  insertAfterSelection(text: string): void;
  command(name: EditorCommand): void;
  setHeading(depth: number): void;
  insertLink(text: string, url: string, title: string): void;
  insertImage(alt: string, src: string): void;
  insertTable(): void;
  openSearch(): void;
  syncLanguage(): void;
  setLineNumbers(enabled: boolean): void;
  setSpellcheck(enabled: boolean): void;
  setSnippets(enabled: boolean): void;
  setLintHints(enabled: boolean): void;
  setReadOnly(readOnly: boolean): void;
  getFirstVisibleOffset(): number;
  /** 可视区指定比例高度（0=顶部，0.15=参考线，1=底部）对应的源码偏移 */
  getVisibleOffset(fraction?: number): number;
  scrollToOffset(offset: number): void;
  /** 当前滚动位置、最大可滚动距离与可视高度（滚动同步用） */
  getScrollTop(): number;
  setScrollTop(top: number): void;
  getMaxScrollTop(): number;
  getViewportHeight(): number;
  /** 源码偏移所在行的内容纵坐标（与 scrollTop 同一坐标系） */
  getOffsetTop(offset: number): number;
  getLineCol(offset: number): { line: number; column: number };
}

const highlightStyle = HighlightStyle.define([
  { tag: tags.heading1, fontWeight: '700', fontSize: '1.28em', color: 'var(--fg)' },
  { tag: tags.heading2, fontWeight: '700', fontSize: '1.16em', color: 'var(--fg)' },
  { tag: tags.heading3, fontWeight: '650', color: 'var(--fg)' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '650', color: 'var(--fg)' },
  { tag: tags.strong, fontWeight: '700', color: 'var(--fg)' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--fg-muted)' },
  {
    tag: [tags.link, tags.url],
    color: 'var(--accent)',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
  },
  { tag: tags.monospace, color: 'var(--syntax-code)', fontFamily: 'var(--mono)' },
  { tag: [tags.quote, tags.comment], color: 'var(--fg-muted)', fontStyle: 'italic' },
  { tag: tags.meta, color: 'var(--fg-subtle)' },
  { tag: [tags.processingInstruction, tags.punctuation], color: 'var(--fg-subtle)' },
  { tag: tags.keyword, color: 'var(--syntax-keyword)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--syntax-string)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--syntax-number)' },
  { tag: tags.atom, color: 'var(--syntax-number)' },
  { tag: tags.invalid, color: 'var(--danger)' },
]);

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--fg)',
    fontSize: 'var(--editor-font-size)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--mono)',
    lineHeight: 'var(--editor-line-height)',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '20px 20px 40vh 8px',
    caretColor: 'var(--accent)',
  },
  '.cm-line': { padding: '0 6px' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--fg-subtle)',
    border: 'none',
    paddingLeft: '12px',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 0', minWidth: '28px' },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-muted)' },
  '.cm-selectionBackground': { backgroundColor: 'var(--selection)' },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--selection)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    backgroundColor: 'var(--selection)',
  },
  '.cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--selection)' },
  '& ::selection': { backgroundColor: 'var(--selection)', color: 'var(--selection-fg)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-placeholder': { color: 'var(--fg-subtle)', fontStyle: 'normal' },
  '.cm-panels': {
    backgroundColor: 'var(--surface)',
    color: 'var(--fg)',
    borderBottom: '1px solid var(--line)',
  },
  '.cm-panel.cm-search': {
    padding: '8px 40px 8px 12px',
    fontFamily: 'var(--ui)',
    fontSize: '12px',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px 10px',
    alignItems: 'center',
    position: 'relative',
  },
  '.cm-panel.cm-search .mdleaf-search-row': {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '6px',
    minWidth: '0',
  },
  '.cm-panel.cm-search .mdleaf-search-query': { flex: '1 1 250px' },
  '.cm-panel.cm-search .mdleaf-search-options': { flex: '0 1 auto', gap: '4px 10px' },
  '.cm-panel.cm-search .mdleaf-search-replace': { flex: '1 1 230px' },
  '.cm-panel.cm-search label': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    margin: '0',
    fontSize: '12px',
    color: 'var(--fg-muted)',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cm-panel.cm-search label:hover': { color: 'var(--fg)' },
  '.cm-panel.cm-search input[type=checkbox]': {
    accentColor: 'var(--accent)',
    width: '13px',
    height: '13px',
    margin: '0',
    cursor: 'pointer',
  },
  '.cm-panel.cm-search input[name=search], .cm-panel.cm-search input[name=replace]': {
    flex: '1 1 90px',
    width: 'auto',
    minWidth: '80px',
    margin: '0',
    backgroundColor: 'var(--editor-bg)',
    backgroundImage: 'none',
    boxShadow: 'none',
    border: '1px solid var(--line-strong)',
    color: 'var(--fg)',
    borderRadius: '6px',
    padding: '4px 8px',
    fontFamily: 'var(--ui)',
    fontSize: '12px',
    outline: 'none',
    minHeight: '26px',
    appearance: 'none',
  },
  '.cm-panel.cm-search input[name=search]::placeholder, .cm-panel.cm-search input[name=replace]::placeholder':
    { color: 'var(--fg-subtle)', opacity: '1' },
  '.cm-panel.cm-search input[name=search]:focus, .cm-panel.cm-search input[name=replace]:focus': {
    borderColor: 'var(--accent)',
    boxShadow: '0 0 0 2px var(--accent-soft)',
  },
  '.cm-panel.cm-search button': {
    backgroundColor: 'var(--surface-2)',
    backgroundImage: 'none',
    boxShadow: 'none',
    appearance: 'none',
    border: '1px solid var(--line-strong)',
    color: 'var(--fg)',
    borderRadius: '6px',
    margin: '0',
    padding: '4px 10px',
    minHeight: '26px',
    fontFamily: 'var(--ui)',
    fontSize: '12px',
    fontWeight: '550',
    lineHeight: '1.2',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    outline: 'none',
    transition: 'background 0.12s ease, border-color 0.12s ease, color 0.12s ease',
  },
  '.cm-panel.cm-search button:active': { backgroundImage: 'none' },
  '.cm-panel.cm-search button:focus-visible': {
    outline: '2px solid var(--accent)',
    outlineOffset: '1px',
  },
  '.cm-panel.cm-search button[name=next], .cm-panel.cm-search button[name=prev]': {
    backgroundColor: 'var(--accent-soft)',
    borderColor: 'color-mix(in srgb, var(--accent) 45%, var(--line))',
    color: 'var(--accent)',
    fontWeight: '600',
  },
  '.cm-panel.cm-search button[name=next]:hover, .cm-panel.cm-search button[name=prev]:hover': {
    backgroundColor: 'var(--accent)',
    borderColor: 'var(--accent)',
    color: 'var(--accent-fg)',
  },
  '.cm-panel.cm-search button[name=next]:active, .cm-panel.cm-search button[name=prev]:active': {
    backgroundColor: 'var(--accent-hover)',
    borderColor: 'var(--accent-hover)',
    color: 'var(--accent-fg)',
  },
  '.cm-panel.cm-search button[name=select]:hover, .cm-panel.cm-search button[name=replace]:hover, .cm-panel.cm-search button[name=replaceAll]:hover':
    {
      backgroundColor: 'var(--accent-soft)',
      borderColor: 'var(--accent)',
      color: 'var(--accent)',
    },
  '.cm-panel.cm-search button[name=select]:active, .cm-panel.cm-search button[name=replace]:active, .cm-panel.cm-search button[name=replaceAll]:active':
    {
      backgroundColor: 'color-mix(in srgb, var(--accent) 20%, var(--surface))',
      borderColor: 'var(--accent)',
      color: 'var(--accent)',
    },
  '.cm-panel.cm-search button[name=close]': {
    position: 'absolute',
    right: '8px',
    top: '8px',
    width: '26px',
    height: '26px',
    padding: '0',
    border: 'none',
    borderRadius: '6px',
    backgroundColor: 'transparent',
    color: 'var(--fg-muted)',
    fontSize: '16px',
    fontWeight: '400',
    lineHeight: '1',
  },
  '.cm-panel.cm-search button[name=close]:hover': {
    backgroundColor: 'var(--surface-2)',
    color: 'var(--fg)',
  },
  '.cm-panel.cm-search button[name=close]:active': { backgroundColor: 'var(--surface-3)' },
  '.cm-searchMatch': { backgroundColor: 'var(--find-match)', borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--find-selected)',
    color: 'var(--accent-fg)',
    borderRadius: '2px',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--accent) 65%, transparent)',
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--selection)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--surface)',
    border: '1px solid var(--line)',
    borderRadius: '8px',
    boxShadow: 'var(--shadow-md)',
  },
  '.cm-tooltip-autocomplete': {
    fontFamily: 'var(--ui)',
    fontSize: '12px',
  },
  '.cm-tooltip-autocomplete > ul': {
    maxHeight: '240px',
    fontFamily: 'var(--mono)',
  },
  '.cm-tooltip-autocomplete > ul > li': {
    padding: '4px 8px',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--accent-soft)',
    color: 'var(--fg)',
  },
  '.cm-completionDetail': {
    color: 'var(--fg-subtle)',
    fontFamily: 'var(--ui)',
    fontStyle: 'normal',
    marginLeft: '8px',
  },
  '.cm-content .cm-lintRange-warning': {
    backgroundImage: 'none',
    textDecoration: 'underline wavy var(--warning)',
    textDecorationSkipInk: 'none',
    textUnderlineOffset: '2px',
  },
  '.cm-content .cm-lintRange-info': {
    backgroundImage: 'none',
    textDecoration: 'underline wavy var(--accent)',
    textDecorationSkipInk: 'none',
    textUnderlineOffset: '2px',
  },
  '.cm-content .cm-lintRange-active': {
    backgroundColor: 'var(--accent-soft)',
  },
  '.cm-tooltip-lint .cm-diagnostic-warning': {
    borderLeftColor: 'var(--warning)',
  },
  '.cm-tooltip-lint .cm-diagnostic-info': {
    borderLeftColor: 'var(--accent)',
  },
});

function selectedLineRange(view: EditorView): {
  from: number;
  to: number;
  fromLine: number;
  toLine: number;
} {
  const { from, to } = view.state.selection.main;
  const fromLine = view.state.doc.lineAt(from).number;
  const toOffset = to > from && view.state.doc.lineAt(to).from === to ? to - 1 : to;
  const toLine = view.state.doc.lineAt(toOffset).number;
  return { from, to, fromLine, toLine };
}

function linesOf(view: EditorView): { from: number; to: number; text: string; number: number }[] {
  const range = selectedLineRange(view);
  const lines: { from: number; to: number; text: string; number: number }[] = [];
  for (let number = range.fromLine; number <= range.toLine; number += 1) {
    const line = view.state.doc.line(number);
    lines.push({ from: line.from, to: line.to, text: line.text, number });
  }
  return lines;
}

function wrapSelection(view: EditorView, before: string, after = before): void {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);

  if (
    selected.length >= before.length + after.length &&
    selected.startsWith(before) &&
    selected.endsWith(after)
  ) {
    const inner = selected.slice(before.length, selected.length - after.length);
    view.dispatch({
      changes: { from, to, insert: inner },
      selection: { anchor: from, head: from + inner.length },
      scrollIntoView: true,
    });
    return;
  }

  const outerBefore = view.state.sliceDoc(Math.max(0, from - before.length), from);
  const outerAfter = view.state.sliceDoc(to, Math.min(view.state.doc.length, to + after.length));
  if (outerBefore === before && outerAfter === after) {
    view.dispatch({
      changes: [
        { from: from - before.length, to: from },
        { from: to, to: to + after.length },
      ],
      selection: { anchor: from - before.length, head: to - before.length },
    });
    return;
  }

  view.dispatch({
    changes: { from, to, insert: `${before}${selected}${after}` },
    selection: { anchor: from + before.length, head: from + before.length + selected.length },
    scrollIntoView: true,
  });
}

function toggleLinePrefix(view: EditorView, prefix: string): void {
  const lines = linesOf(view);
  const allPrefixed = lines.every((line) => line.text.startsWith(prefix));
  const changes = lines.map((line) => {
    if (allPrefixed) {
      return { from: line.from, to: line.from + prefix.length, insert: '' };
    }
    const withoutHeading = line.text.replace(/^#{1,6}\s+/, '');
    const offset = line.text.length - withoutHeading.length;
    return { from: line.from + offset, to: line.to, insert: `${prefix}${withoutHeading}` };
  });
  view.dispatch({ changes, scrollIntoView: true });
}

function setHeading(view: EditorView, depth: number): void {
  const target = `${'#'.repeat(depth)} `;
  const lines = linesOf(view);
  const allTarget = lines.every((line) => line.text.startsWith(target));
  const changes = lines.map((line) => {
    const match = /^(#{1,6})\s+/.exec(line.text);
    if (allTarget) {
      return { from: line.from, to: line.from + (match?.[0].length ?? 0), insert: '' };
    }
    if (match !== null) {
      return { from: line.from, to: line.from + match[0].length, insert: target };
    }
    return { from: line.from, to: line.from, insert: target };
  });
  view.dispatch({ changes, scrollIntoView: true });
}

function blankLineBefore(view: EditorView, from: number): string {
  if (from === 0) return '';
  const before = view.state.sliceDoc(Math.max(0, from - 2), from);
  if (before.endsWith('\n\n')) return '';
  return before.endsWith('\n') ? '\n' : '\n\n';
}

function insertTable(view: EditorView): void {
  const header = t('| 列 1 | 列 2 | 列 3 |');
  const divider = '| --- | --- | --- |';
  const body = t('| 内容 | 内容 | 内容 |');
  const { from, to } = view.state.selection.main;
  const prefix = blankLineBefore(view, from);
  const text = `${prefix}${header}\n${divider}\n${body}\n\n`;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + prefix.length + 2, head: from + prefix.length + 5 },
    scrollIntoView: true,
  });
  view.focus();
}

/** 转义链接文字/图片替代文本中的 Markdown 定界符，避免 `[draft].png` 之类名称破坏语法 */
function escapeLinkLabel(value: string): string {
  return value.replace(/[\\[\]]/gu, '\\$&');
}

/** 查找/替换面板：按「查找导航 → 选项 → 替换」三组排列，避免窄面板下选项与按钮错位换行 */
class MdleafSearchPanel implements Panel {
  readonly dom: HTMLElement;
  private readonly view: EditorView;
  private query: SearchQuery;
  private readonly searchField: HTMLInputElement;
  private readonly replaceField: HTMLInputElement;
  private readonly caseField: HTMLInputElement;
  private readonly reField: HTMLInputElement;
  private readonly wordField: HTMLInputElement;

  constructor(view: EditorView) {
    this.view = view;
    this.query = getSearchQuery(view.state);
    const phrase = (name: string): string => view.state.phrase(name);

    const field = (
      name: string,
      value: string,
      placeholder: string,
      main = false,
    ): HTMLInputElement => {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'cm-textfield';
      input.name = name;
      input.value = value;
      input.placeholder = placeholder;
      input.setAttribute('aria-label', placeholder);
      input.setAttribute('form', '');
      input.autocomplete = 'off';
      input.spellcheck = false;
      if (main) input.setAttribute('main-field', 'true');
      return input;
    };

    const checkbox = (name: string, checked: boolean): HTMLInputElement => {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = name;
      input.checked = checked;
      input.setAttribute('form', '');
      return input;
    };

    const option = (input: HTMLInputElement, label: string): HTMLLabelElement => {
      const wrapper = document.createElement('label');
      wrapper.append(input, document.createTextNode(label));
      return wrapper;
    };

    const button = (name: string, label: string, onClick: () => unknown): HTMLButtonElement => {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'cm-button';
      element.name = name;
      element.textContent = label;
      element.addEventListener('click', () => {
        onClick();
      });
      return element;
    };

    const row = (...children: HTMLElement[]): HTMLDivElement => {
      const element = document.createElement('div');
      element.className = 'mdleaf-search-row';
      element.append(...children);
      return element;
    };

    this.searchField = field('search', this.query.search, phrase('Find'), true);
    this.replaceField = field('replace', this.query.replace, phrase('Replace'));
    this.caseField = checkbox('case', this.query.caseSensitive);
    this.reField = checkbox('re', this.query.regexp);
    this.wordField = checkbox('word', this.query.wholeWord);

    const queryRow = row(this.searchField);
    queryRow.classList.add('mdleaf-search-query');
    queryRow.append(
      button('prev', phrase('previous'), () => findPrevious(view)),
      button('next', phrase('next'), () => findNext(view)),
      button('select', phrase('all'), () => selectMatches(view)),
    );

    const optionsRow = row(
      option(this.caseField, phrase('match case')),
      option(this.reField, phrase('regexp')),
      option(this.wordField, phrase('by word')),
    );
    optionsRow.classList.add('mdleaf-search-options');

    const replaceRow = row(
      this.replaceField,
      button('replace', phrase('replace'), () => replaceNext(view)),
      button('replaceAll', phrase('replace all'), () => replaceAll(view)),
    );
    replaceRow.classList.add('mdleaf-search-replace');

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.name = 'close';
    closeButton.textContent = '×';
    closeButton.setAttribute('aria-label', phrase('close'));
    closeButton.addEventListener('click', () => closeSearchPanel(view));

    this.dom = document.createElement('div');
    this.dom.className = 'cm-search mdleaf-search';
    this.dom.append(queryRow, optionsRow, replaceRow, closeButton);
    this.dom.addEventListener('keydown', (event) => this.keydown(event));
    for (const input of [this.searchField, this.replaceField]) {
      input.addEventListener('input', this.commit);
      input.addEventListener('change', this.commit);
    }
    for (const input of [this.caseField, this.reField, this.wordField]) {
      input.addEventListener('change', this.commit);
    }
  }

  get top(): boolean {
    return true;
  }

  mount(): void {
    this.searchField.select();
  }

  update(update: ViewUpdate): void {
    for (const transaction of update.transactions) {
      for (const effect of transaction.effects) {
        if (effect.is(setSearchQuery) && !effect.value.eq(this.query)) {
          this.setQuery(effect.value);
        }
      }
    }
  }

  private readonly commit = (): void => {
    const query = new SearchQuery({
      search: this.searchField.value,
      caseSensitive: this.caseField.checked,
      regexp: this.reField.checked,
      wholeWord: this.wordField.checked,
      replace: this.replaceField.value,
    });
    if (!query.eq(this.query)) {
      this.query = query;
      this.view.dispatch({ effects: setSearchQuery.of(query) });
    }
  };

  private setQuery(query: SearchQuery): void {
    this.query = query;
    this.searchField.value = query.search;
    this.replaceField.value = query.replace;
    this.caseField.checked = query.caseSensitive;
    this.reField.checked = query.regexp;
    this.wordField.checked = query.wholeWord;
  }

  private keydown(event: KeyboardEvent): void {
    if (runScopeHandlers(this.view, event, 'search-panel')) {
      event.preventDefault();
    } else if (event.key === 'Enter' && event.target === this.searchField) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(this.view);
    } else if (event.key === 'Enter' && event.target === this.replaceField) {
      event.preventDefault();
      replaceNext(this.view);
    }
  }
}

export function createEditor(options: EditorOptions): EditorHandle {
  let currentLineNumbers = options.lineNumbers;
  let currentSpellcheck = options.spellcheck;
  let currentSnippets = options.snippets ?? true;
  let currentLintHints = options.lintHints ?? true;
  let readOnly = false;
  let suppressChange = false;

  const lineNumberCompartment = new Compartment();
  const spellcheckCompartment = new Compartment();
  const phrasesCompartment = new Compartment();
  const snippetsCompartment = new Compartment();
  const lintCompartment = new Compartment();
  const readOnlyCompartment = new Compartment();

  const readOnlyExtension = (locked: boolean): Extension => [
    EditorView.editable.of(!locked),
    EditorState.readOnly.of(locked),
  ];

  const notifyReadOnly = (): boolean => {
    if (!readOnly) return false;
    options.onReadOnly?.();
    return true;
  };

  const lineNumberExtension = (enabled: boolean): Extension =>
    enabled ? [lineNumbers(), highlightActiveLineGutter()] : [];

  const snippetsExtension = (enabled: boolean): Extension =>
    enabled
      ? autocompletion({
          override: [snippetCompletionSource],
          activateOnTyping: true,
          maxRenderedOptions: 12,
        })
      : [];

  const lintExtension = (enabled: boolean): Extension =>
    enabled
      ? linter(
          (view): Diagnostic[] =>
            lintMarkdown(view.state.doc.toString()).map((issue) => ({
              from: issue.from,
              to: issue.to,
              severity: issue.severity,
              message: issue.message,
            })),
          { delay: 300 },
        )
      : [];

  const customKeys: KeyBinding[] = [
    {
      key: 'Mod-b',
      run: (view) => {
        if (notifyReadOnly()) return true;
        wrapSelection(view, '**');
        return true;
      },
    },
    {
      key: 'Mod-i',
      run: (view) => {
        if (notifyReadOnly()) return true;
        wrapSelection(view, '*');
        return true;
      },
    },
    {
      key: 'Mod-Shift-x',
      run: (view) => {
        if (notifyReadOnly()) return true;
        wrapSelection(view, '~~');
        return true;
      },
    },
    {
      key: 'Mod-e',
      run: (view) => {
        if (notifyReadOnly()) return true;
        wrapSelection(view, '`');
        return true;
      },
    },
    {
      key: 'Mod-k',
      run: () => {
        if (notifyReadOnly()) return true;
        options.onLink();
        return true;
      },
    },
    {
      key: 'Mod-s',
      run: () => {
        if (notifyReadOnly()) return true;
        options.onSave();
        return true;
      },
    },
    {
      key: 'Mod-Shift-s',
      run: () => {
        if (notifyReadOnly()) return true;
        options.onSaveAs();
        return true;
      },
    },
    // CodeMirror 默认把 Ctrl-t 绑给 transposeChars，会 preventDefault 并吞掉全局快捷键
    {
      key: 'Mod-t',
      run: () => {
        if (notifyReadOnly()) return true;
        options.onNewTab();
        return true;
      },
    },
    { key: 'Mod-w', run: () => (options.onCloseTab(), true) },
    { key: 'Mod-Shift-f', run: () => (options.onToggleFocus(), true) },
    {
      key: 'Alt-1',
      run: (view) => {
        if (notifyReadOnly()) return true;
        setHeading(view, 1);
        return true;
      },
    },
    {
      key: 'Alt-2',
      run: (view) => {
        if (notifyReadOnly()) return true;
        setHeading(view, 2);
        return true;
      },
    },
    {
      key: 'Alt-3',
      run: (view) => {
        if (notifyReadOnly()) return true;
        setHeading(view, 3);
        return true;
      },
    },
    {
      key: 'Alt-4',
      run: (view) => {
        if (notifyReadOnly()) return true;
        setHeading(view, 4);
        return true;
      },
    },
    {
      key: 'Alt-5',
      run: (view) => {
        if (notifyReadOnly()) return true;
        setHeading(view, 5);
        return true;
      },
    },
    {
      key: 'Alt-6',
      run: (view) => {
        if (notifyReadOnly()) return true;
        setHeading(view, 6);
        return true;
      },
    },
    {
      key: 'Alt-u',
      run: (view) => {
        if (notifyReadOnly()) return true;
        toggleLinePrefix(view, '- ');
        return true;
      },
    },
    {
      key: 'Alt-o',
      run: (view) => {
        if (notifyReadOnly()) return true;
        toggleLinePrefix(view, '1. ');
        return true;
      },
    },
    {
      key: 'Alt-q',
      run: (view) => {
        if (notifyReadOnly()) return true;
        toggleLinePrefix(view, '> ');
        return true;
      },
    },
  ];

  const baseExtensions = (): Extension[] => [
    lineNumberCompartment.of(lineNumberExtension(currentLineNumbers)),
    history(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    bracketMatching(),
    EditorView.lineWrapping,
    highlightActiveLine(),
    scrollPastEnd(),
    markdown(),
    syntaxHighlighting(highlightStyle),
    indentUnit.of('  '),
    EditorState.tabSize.of(2),
    search({ top: true, createPanel: (view) => new MdleafSearchPanel(view) }),
    phrasesCompartment.of(EditorState.phrases.of(searchPhrases())),
    placeholder(options.placeholder ?? t('在这里写 Markdown…')),
    spellcheckCompartment.of(
      EditorView.contentAttributes.of({ spellcheck: String(currentSpellcheck) }),
    ),
    snippetsCompartment.of(snippetsExtension(currentSnippets)),
    lintCompartment.of(lintExtension(currentLintHints)),
    readOnlyCompartment.of(readOnlyExtension(readOnly)),
    editorTheme,
    Prec.high(keymap.of(customKeys)),
    keymap.of([
      ...completionKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      ...searchKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((update) => {
      if (suppressChange) return;
      if (update.docChanged) options.onChange();
      if (update.selectionSet || update.docChanged)
        options.onSelection(
          update.state.selection.main.head,
          update.selectionSet === true ? true : !update.docChanged,
        );
    }),
  ];

  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({ doc: options.doc, extensions: baseExtensions() }),
  });

  const scrollListener = (): void => options.onScroll();
  view.scrollDOM.addEventListener('scroll', scrollListener, { passive: true });

  const replaceSelection = (text: string, selectFrom?: number, selectTo?: number): void => {
    if (notifyReadOnly()) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: {
        anchor: from + (selectFrom ?? text.length),
        head: from + (selectTo ?? selectFrom ?? text.length),
      },
      scrollIntoView: true,
    });
    view.focus();
  };

  return {
    view,
    getValue: () => view.state.doc.toString(),
    setDoc(value: string): void {
      suppressChange = true;
      try {
        const scrollTop = view.scrollDOM.scrollTop;
        view.setState(EditorState.create({ doc: value, extensions: baseExtensions() }));
        view.scrollDOM.scrollTop = Math.min(scrollTop, view.scrollDOM.scrollHeight);
      } finally {
        suppressChange = false;
      }
      options.onSelection(0);
    },
    getState: () => view.state,
    setState(state: EditorState): void {
      suppressChange = true;
      try {
        view.setState(state);
        view.dispatch({
          effects: readOnlyCompartment.reconfigure(readOnlyExtension(readOnly)),
        });
      } finally {
        suppressChange = false;
      }
      options.onSelection(view.state.selection.main.head);
    },
    setCursor(offset: number): void {
      const clamped = Math.max(0, Math.min(view.state.doc.length, offset));
      view.dispatch({ selection: { anchor: clamped }, scrollIntoView: true });
    },
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus,
    getCursor: () => view.state.selection.main.head,
    getSelectedText: () =>
      view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
    replaceSelection,
    replaceRange(from: number, to: number, insert: string): boolean {
      if (notifyReadOnly()) return false;
      const length = view.state.doc.length;
      const safeFrom = Math.max(0, Math.min(length, from));
      const safeTo = Math.max(safeFrom, Math.min(length, to));
      view.dispatch({ changes: { from: safeFrom, to: safeTo, insert } });
      return true;
    },
    replaceDocument(text: string): void {
      if (notifyReadOnly()) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
      view.focus();
    },
    insertAfterSelection(text: string): void {
      if (notifyReadOnly()) return;
      const to = view.state.selection.main.to;
      view.dispatch({
        changes: { from: to, insert: text },
        selection: { anchor: to + text.length },
        scrollIntoView: true,
      });
      view.focus();
    },
    command(name: EditorCommand): void {
      if (name !== 'selectAll' && notifyReadOnly()) return;
      switch (name) {
        case 'bold':
          wrapSelection(view, '**');
          break;
        case 'italic':
          wrapSelection(view, '*');
          break;
        case 'strike':
          wrapSelection(view, '~~');
          break;
        case 'code': {
          const selected = view.state.sliceDoc(
            view.state.selection.main.from,
            view.state.selection.main.to,
          );
          wrapSelection(view, selected.includes('`') ? '``' : '`');
          break;
        }
        case 'ul':
          toggleLinePrefix(view, '- ');
          break;
        case 'ol':
          toggleLinePrefix(view, '1. ');
          break;
        case 'quote':
          toggleLinePrefix(view, '> ');
          break;
        case 'link':
          options.onLink();
          break;
        case 'undo':
          undo(view);
          break;
        case 'redo':
          redo(view);
          break;
        case 'selectAll':
          selectAll(view);
          break;
        case 'image':
          document.getElementById('image-input')?.click();
          break;
      }
    },
    setHeading(depth: number): void {
      if (notifyReadOnly()) return;
      setHeading(view, depth);
      view.focus();
    },
    insertLink(text: string, url: string, title: string): void {
      if (notifyReadOnly()) return;
      const rawLabel = text.length > 0 ? text : t('链接文字');
      const label = escapeLinkLabel(rawLabel);
      const safeUrl = /[\s()<>]/.test(url) ? `<${url}>` : url;
      const titlePart = title.length > 0 ? ` "${title.replaceAll('"', '\\"')}"` : '';
      replaceSelection(`[${label}](${safeUrl}${titlePart})`, 1, 1 + label.length);
    },
    insertImage(alt: string, src: string): void {
      if (notifyReadOnly()) return;
      const label = escapeLinkLabel(alt);
      replaceSelection(`![${label}](${src})`, 2, 2 + label.length);
    },
    replaceAllText(search: string, replacement: string): number {
      if (notifyReadOnly()) return 0;
      if (search === '') return 0;
      const text = view.state.doc.toString();
      const changes: { from: number; to: number; insert: string }[] = [];
      let index = text.indexOf(search);
      while (index !== -1) {
        changes.push({ from: index, to: index + search.length, insert: replacement });
        index = text.indexOf(search, index + search.length);
      }
      if (changes.length === 0) return 0;
      view.dispatch({ changes });
      return changes.length;
    },
    insertTable(): void {
      if (notifyReadOnly()) return;
      insertTable(view);
    },
    openSearch(): void {
      view.focus();
      openSearchPanel(view);
    },
    syncLanguage(): void {
      const wasOpen = searchPanelOpen(view.state);
      const activeElement = document.activeElement;
      view.dispatch({
        effects: phrasesCompartment.reconfigure(EditorState.phrases.of(searchPhrases())),
      });
      if (!wasOpen) return;
      closeSearchPanel(view);
      openSearchPanel(view);
      if (
        activeElement instanceof HTMLElement &&
        activeElement !== document.body &&
        activeElement.isConnected &&
        typeof activeElement.focus === 'function'
      ) {
        activeElement.focus();
      }
    },
    setLineNumbers(enabled: boolean): void {
      currentLineNumbers = enabled;
      view.dispatch({ effects: lineNumberCompartment.reconfigure(lineNumberExtension(enabled)) });
    },
    setSpellcheck(enabled: boolean): void {
      currentSpellcheck = enabled;
      view.dispatch({
        effects: spellcheckCompartment.reconfigure(
          EditorView.contentAttributes.of({ spellcheck: String(enabled) }),
        ),
      });
    },
    setSnippets(enabled: boolean): void {
      currentSnippets = enabled;
      view.dispatch({ effects: snippetsCompartment.reconfigure(snippetsExtension(enabled)) });
    },
    setLintHints(enabled: boolean): void {
      currentLintHints = enabled;
      view.dispatch({ effects: lintCompartment.reconfigure(lintExtension(enabled)) });
    },
    setReadOnly(enabled: boolean): void {
      readOnly = enabled;
      view.dispatch({
        effects: readOnlyCompartment.reconfigure(readOnlyExtension(enabled)),
      });
    },
    getFirstVisibleOffset(): number {
      const top = Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top);
      return view.lineBlockAtHeight(top).from;
    },
    getVisibleOffset(fraction = 0): number {
      const ratio = Math.min(1, Math.max(0, fraction));
      const top = Math.max(
        0,
        view.scrollDOM.scrollTop - view.documentPadding.top + view.scrollDOM.clientHeight * ratio,
      );
      return view.lineBlockAtHeight(Math.min(top, view.contentHeight)).from;
    },
    scrollToOffset(offset: number): void {
      const clamped = Math.max(0, Math.min(view.state.doc.length, offset));
      view.dispatch({ effects: EditorView.scrollIntoView(clamped, { y: 'start', yMargin: 24 }) });
    },
    getScrollTop: () => view.scrollDOM.scrollTop,
    setScrollTop(top: number): void {
      const max = Math.max(0, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight);
      view.scrollDOM.scrollTo({ top: Math.min(max, Math.max(0, top)), behavior: 'instant' });
    },
    getMaxScrollTop: () => Math.max(0, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight),
    getViewportHeight: () => view.scrollDOM.clientHeight,
    getOffsetTop(offset: number): number {
      const clamped = Math.max(0, Math.min(view.state.doc.length, offset));
      return view.lineBlockAt(clamped).top + view.documentPadding.top;
    },
    getLineCol(offset: number): { line: number; column: number } {
      const clamped = Math.max(0, Math.min(view.state.doc.length, offset));
      const line = view.state.doc.lineAt(clamped);
      return { line: line.number, column: clamped - line.from + 1 };
    },
  };
}
