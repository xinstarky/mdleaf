import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippetCompletion,
} from '@codemirror/autocomplete';
import { t } from '../shared/i18n.js';

/** 一条 Markdown 片段：`:note` 等触发词对应一段插入模板（`${...}` 为占位符）。 */
export interface MarkdownSnippet {
  /** 补全列表中显示的标签，含冒号，如 `:note` */
  label: string;
  /** 输入时匹配的触发词，如 `:note` */
  trigger: string;
  /** 不带冒号的关键词，用于按前缀过滤，如 `note` */
  keyword: string;
  /** 补全列表说明文案的中文原文 key，在展示时按当前界面语言调用 t() */
  detailKey: string;
  /** 插入模板，使用 @codemirror/autocomplete 的 snippet 语法 */
  template: string;
}

const placeholder = (name = ''): string => `\${${name}}`;

export const SNIPPETS: readonly MarkdownSnippet[] = [
  {
    label: ':note',
    trigger: ':note',
    keyword: 'note',
    detailKey: '提示块（note）',
    template: `:::note ${placeholder('标题')}\n${placeholder('内容')}\n:::`,
  },
  {
    label: ':tip',
    trigger: ':tip',
    keyword: 'tip',
    detailKey: '提示块（tip）',
    template: `:::tip ${placeholder('标题')}\n${placeholder('内容')}\n:::`,
  },
  {
    label: ':warning',
    trigger: ':warning',
    keyword: 'warning',
    detailKey: '警告块',
    template: `:::warning ${placeholder('标题')}\n${placeholder('内容')}\n:::`,
  },
  {
    label: ':danger',
    trigger: ':danger',
    keyword: 'danger',
    detailKey: '危险块',
    template: `:::danger ${placeholder('标题')}\n${placeholder('内容')}\n:::`,
  },
  {
    label: ':toc',
    trigger: ':toc',
    keyword: 'toc',
    detailKey: '插入目录',
    template: '[[toc]]',
  },
  {
    label: ':math',
    trigger: ':math',
    keyword: 'math',
    detailKey: '数学公式块',
    template: `$$\n${placeholder()}\n$$`,
  },
  {
    label: ':mermaid',
    trigger: ':mermaid',
    keyword: 'mermaid',
    detailKey: 'Mermaid 图表',
    template: '```mermaid\nflowchart LR\n  A --> B\n```',
  },
  {
    label: ':code',
    trigger: ':code',
    keyword: 'code',
    detailKey: '代码块',
    template: `\`\`\`\n${placeholder()}\n\`\`\``,
  },
  {
    label: ':task',
    trigger: ':task',
    keyword: 'task',
    detailKey: '任务清单项',
    template: `- [ ] ${placeholder()}`,
  },
  {
    label: ':table',
    trigger: ':table',
    keyword: 'table',
    detailKey: '3 列表格',
    template: `| ${placeholder('列 1')} | ${placeholder('列 2')} | ${placeholder('列 3')} |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |`,
  },
  {
    label: ':frontmatter',
    trigger: ':frontmatter',
    keyword: 'frontmatter',
    detailKey: '前置元数据',
    template: `---\ntitle: ${placeholder()}\n---\n`,
  },
  {
    label: ':footnote',
    trigger: ':footnote',
    keyword: 'footnote',
    detailKey: '脚注定义',
    template: `[^1]: ${placeholder()}`,
  },
  {
    label: ':link',
    trigger: ':link',
    keyword: 'link',
    detailKey: '链接',
    template: `[${placeholder('链接文本')}](https://)`,
  },
  {
    label: ':image',
    trigger: ':image',
    keyword: 'image',
    detailKey: '图片',
    template: `![${placeholder('替代文本')}](${placeholder('路径')})`,
  },
];

export interface SnippetTriggerMatch {
  /** 冒号之后的查询前缀，不含冒号，如 `:war` → `war` */
  query: string;
  /**
   * 触发词开头的 `:` 在传入的 `textBeforeCursor` 中的 0 起始下标。
   * 换算成文档偏移：`cursorPos - (textBeforeCursor.length - fromOffset)`。
   */
  fromOffset: number;
}

// 触发词前必须是行首或非单词、非冒号字符（中文等 Unicode 字母也算单词字符）。
const TRIGGER_RE = /(?:^|[^\p{L}\p{N}_:]):([\w-]*)$/u;

/**
 * 检测光标前文本是否以 `:片段前缀` 结尾（仅匹配当前行）。
 * 返回查询文本与触发词在传入文本中的起始下标；不匹配时返回 null。
 */
export function matchSnippetTrigger(textBeforeCursor: string): SnippetTriggerMatch | null {
  const lineBreak = Math.max(
    textBeforeCursor.lastIndexOf('\n'),
    textBeforeCursor.lastIndexOf('\r'),
  );
  const line = lineBreak === -1 ? textBeforeCursor : textBeforeCursor.slice(lineBreak + 1);
  const match = TRIGGER_RE.exec(line);
  if (match === null) return null;
  const query = match[1] ?? '';
  return { query, fromOffset: textBeforeCursor.length - query.length - 1 };
}

function snippetOptions(snippets: readonly MarkdownSnippet[]): Completion[] {
  return snippets.map((snippet) =>
    snippetCompletion(snippet.template, {
      label: snippet.label,
      detail: t(snippet.detailKey),
      type: 'snippet',
    }),
  );
}

/** CodeMirror 补全源：输入 `:片段前缀` 时给出匹配的 Markdown 片段。 */
export function snippetCompletionSource(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos);
  const textBefore = context.state.sliceDoc(line.from, context.pos);
  const match = matchSnippetTrigger(textBefore);
  if (match === null) {
    if (!context.explicit) return null;
    return { from: context.pos, options: snippetOptions(SNIPPETS), filter: false };
  }
  const query = match.query.toLowerCase();
  const matched = SNIPPETS.filter(
    (snippet) =>
      snippet.keyword.startsWith(query) || snippet.trigger.toLowerCase().startsWith(`:${query}`),
  );
  if (matched.length === 0) return null;
  const from = context.pos - (textBefore.length - match.fromOffset);
  return { from, options: snippetOptions(matched), filter: false };
}
