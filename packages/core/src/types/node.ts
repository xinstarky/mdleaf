import type { Position } from './position.js';

/**
 * 插件可挂载的数据。约定命名空间，避免插件互相踩字段。
 * `hProperties` 会被渲染器输出为 HTML 属性，并受消毒策略约束。
 */
export interface NodeData {
  hProperties?: Record<string, string | number | boolean | null | undefined>;
  [key: string]: unknown;
}

export interface Node {
  readonly type: string;
  position: Position;
  data?: NodeData;
}

export interface ParentNode extends Node {
  children: Node[];
}

export interface LiteralNode extends Node {
  value: string;
}

/** 插件自定义节点的兜底形状（未在 NodeTypeMap 中声明时）。 */
export interface CustomNode extends Node {
  children?: Node[];
  value?: string;
}

export interface Root extends ParentNode {
  readonly type: 'root';
}

export interface Paragraph extends ParentNode {
  readonly type: 'paragraph';
}

export interface Heading extends ParentNode {
  readonly type: 'heading';
  depth: 1 | 2 | 3 | 4 | 5 | 6;
}

export interface ThematicBreak extends Node {
  readonly type: 'thematicBreak';
}

export interface CodeBlock extends LiteralNode {
  readonly type: 'codeBlock';
  /** 围栏信息串（缩进代码块为空串） */
  info: string;
  fenced: boolean;
}

export interface HtmlBlock extends LiteralNode {
  readonly type: 'htmlBlock';
  /** CommonMark HTML 块类型 1–7 */
  htmlType: 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

export interface Blockquote extends ParentNode {
  readonly type: 'blockquote';
}

export interface List extends ParentNode {
  readonly type: 'list';
  ordered: boolean;
  /** 有序列表的起始序号；无序列表为 null */
  start: number | null;
  /** 列表标记字符：`-` `*` `+` 或 `.` `)` */
  delimiter: string;
  tight: boolean;
}

export interface ListItem extends ParentNode {
  readonly type: 'listItem';
  /** 任务列表项：true/false 为勾选状态，null 表示普通列表项 */
  checked?: boolean | null;
}

export interface LinkRefDefinition extends Node {
  readonly type: 'linkRefDefinition';
  label: string;
  destination: string;
  title: string;
}

export interface Text extends LiteralNode {
  readonly type: 'text';
}

export interface CodeSpan extends LiteralNode {
  readonly type: 'codeSpan';
}

export interface HardBreak extends Node {
  readonly type: 'hardBreak';
}

export interface SoftBreak extends Node {
  readonly type: 'softBreak';
}

export interface Emphasis extends ParentNode {
  readonly type: 'emphasis';
}

export interface Strong extends ParentNode {
  readonly type: 'strong';
}

export interface Link extends ParentNode {
  readonly type: 'link';
  /** 已做转义与实体解码；百分号编码在渲染时进行 */
  destination: string;
  title: string;
}

export interface Image extends ParentNode {
  readonly type: 'image';
  destination: string;
  title: string;
  /** 标签的纯文本 */
  alt: string;
}

export interface HtmlInline extends LiteralNode {
  readonly type: 'htmlInline';
}

export interface Delete extends ParentNode {
  readonly type: 'delete';
}

export type CellAlignment = 'left' | 'right' | 'center' | null;

export interface Table extends ParentNode {
  readonly type: 'table';
  /** 每列的对齐方式，长度即列数 */
  alignments: CellAlignment[];
  children: TableRow[];
}

export interface TableRow extends ParentNode {
  readonly type: 'tableRow';
  kind: 'header' | 'body';
  children: TableCell[];
}

export interface TableCell extends ParentNode {
  readonly type: 'tableCell';
  kind: 'header' | 'body';
  align: CellAlignment;
}

export function isParentNode(node: Node): node is ParentNode {
  return Array.isArray((node as ParentNode).children);
}

export function isLiteralNode(node: Node): node is LiteralNode {
  return typeof (node as LiteralNode).value === 'string';
}
