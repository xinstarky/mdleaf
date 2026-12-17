import type { Plugin } from '@mdleaf/core';
import type { ContainerNode } from './container.js';
import { container } from './container.js';
import type { FootnoteDefinitionNode, FootnoteRefNode, FootnotesNode } from './footnote.js';
import { footnote } from './footnote.js';
import type { FrontmatterNode } from './frontmatter.js';
import { extractFrontmatter, frontmatter, parseFields } from './frontmatter.js';
import { headingIds } from './heading-id.js';
import type { InlineMathNode, MathBlockNode } from './math.js';
import type { MermaidNode } from './mermaid.js';
import type { TocNode } from './toc.js';
import { extractOutline, toc } from './toc.js';
import type { WikiLinkNode } from './wikilink.js';

export type { ContainerNode, ContainerOptions } from './container.js';
export type {
  FootnoteDefinitionNode,
  FootnoteOptions,
  FootnoteRefNode,
  FootnotesNode,
} from './footnote.js';
export type { FrontmatterNode, FrontmatterOptions } from './frontmatter.js';
export type { HeadingIdsOptions } from './heading-id.js';
export type { InlineMathNode, MathBlockNode, MathOptions } from './math.js';
export { math } from './math.js';
export type { MermaidNode, MermaidOptions } from './mermaid.js';
export { mermaid } from './mermaid.js';
export type { HeadingCollectOptions, HeadingEntry } from './slug.js';
export { collectHeadings, slugify, toPlainText } from './slug.js';
export type { TocItem, TocNode, TocOptions } from './toc.js';
export type { WikiLinkNode } from './wikilink.js';
export { wikilink } from './wikilink.js';
export {
  container,
  extractFrontmatter,
  extractOutline,
  footnote,
  frontmatter,
  headingIds,
  parseFields,
  toc,
};

/** 常用组合：提示块 + 标题锚点 + 目录 + 前置元数据 + 脚注 */
export function standard(options: StandardOptions = {}): Plugin[] {
  return [
    container(options.container),
    headingIds(options.headingIds),
    toc(options.toc),
    frontmatter(options.frontmatter),
    footnote(options.footnote),
  ];
}

export interface StandardOptions {
  container?: Parameters<typeof container>[0];
  headingIds?: Parameters<typeof headingIds>[0];
  toc?: Parameters<typeof toc>[0];
  frontmatter?: Parameters<typeof frontmatter>[0];
  footnote?: Parameters<typeof footnote>[0];
}

declare module '@mdleaf/core' {
  interface NodeTypeMap {
    container: ContainerNode;
    toc: TocNode;
    frontmatter: FrontmatterNode;
    mermaid: MermaidNode;
    inlineMath: InlineMathNode;
    mathBlock: MathBlockNode;
    footnoteRef: FootnoteRefNode;
    footnoteDefinition: FootnoteDefinitionNode;
    footnotes: FootnotesNode;
    wikiLink: WikiLinkNode;
  }

  interface BlockNodeMap {
    container: ContainerNode;
    toc: TocNode;
    frontmatter: FrontmatterNode;
    mermaid: MermaidNode;
    mathBlock: MathBlockNode;
    footnoteDefinition: FootnoteDefinitionNode;
    footnotes: FootnotesNode;
  }

  interface InlineNodeMap {
    inlineMath: InlineMathNode;
    footnoteRef: FootnoteRefNode;
    wikiLink: WikiLinkNode;
  }
}
