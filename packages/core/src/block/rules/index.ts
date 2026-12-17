import type { BlockRule } from '../../plugin/types.js';
import { atxHeadingRule } from './atx-heading.js';
import { blockquoteRule } from './blockquote.js';
import { fencedCodeRule } from './fenced-code.js';
import { htmlBlockRule, htmlBlockType7Rule } from './html-block.js';
import { indentedCodeRule } from './indented-code.js';
import { listItemRule } from './list.js';
import { setextHeadingRule } from './setext-heading.js';
import { thematicBreakRule } from './thematic-break.js';

/** 内置块级规则。顺序即注册顺序，同优先级时先注册者胜。 */
export const BUILTIN_BLOCK_RULES: readonly BlockRule[] = [
  blockquoteRule,
  atxHeadingRule,
  fencedCodeRule,
  htmlBlockRule,
  htmlBlockType7Rule,
  setextHeadingRule,
  thematicBreakRule,
  listItemRule,
  indentedCodeRule,
];
