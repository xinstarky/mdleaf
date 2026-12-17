import type {
  Blockquote,
  CodeBlock,
  CodeSpan,
  Delete,
  Emphasis,
  HardBreak,
  Heading,
  HtmlBlock,
  HtmlInline,
  Image,
  Link,
  LinkRefDefinition,
  List,
  ListItem,
  Paragraph,
  Root,
  SoftBreak,
  Strong,
  Table,
  TableCell,
  TableRow,
  Text,
  ThematicBreak,
} from './node.js';

/**
 * 全部节点类型注册表（开放，可声明合并）。
 * 插件通过 `declare module '@mdleaf/core'` 追加自己的节点类型。
 */
export interface NodeTypeMap {
  root: Root;
  paragraph: Paragraph;
  heading: Heading;
  thematicBreak: ThematicBreak;
  codeBlock: CodeBlock;
  htmlBlock: HtmlBlock;
  blockquote: Blockquote;
  list: List;
  listItem: ListItem;
  linkRefDefinition: LinkRefDefinition;
  text: Text;
  codeSpan: CodeSpan;
  hardBreak: HardBreak;
  softBreak: SoftBreak;
  emphasis: Emphasis;
  strong: Strong;
  link: Link;
  image: Image;
  htmlInline: HtmlInline;
  delete: Delete;
  table: Table;
  tableRow: TableRow;
  tableCell: TableCell;
}

/** 块级节点注册表（开放）。 */
export interface BlockNodeMap {
  paragraph: Paragraph;
  heading: Heading;
  thematicBreak: ThematicBreak;
  codeBlock: CodeBlock;
  htmlBlock: HtmlBlock;
  blockquote: Blockquote;
  list: List;
  listItem: ListItem;
  linkRefDefinition: LinkRefDefinition;
  table: Table;
  tableRow: TableRow;
  tableCell: TableCell;
}

/** 行内节点注册表（开放）。 */
export interface InlineNodeMap {
  text: Text;
  codeSpan: CodeSpan;
  hardBreak: HardBreak;
  softBreak: SoftBreak;
  emphasis: Emphasis;
  strong: Strong;
  link: Link;
  image: Image;
  htmlInline: HtmlInline;
  delete: Delete;
  table: Table;
  tableRow: TableRow;
  tableCell: TableCell;
}

export type NodeOf<T extends keyof NodeTypeMap> = NodeTypeMap[T];
