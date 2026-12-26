/* 类型 */

/* AST 工具 */
export { createNode } from './ast/create.js';
export type { TreeProblem } from './ast/validate.js';
export { validateTree } from './ast/validate.js';
export type { Visitor } from './ast/visit.js';
export { visit } from './ast/visit.js';
/* 错误 */
export {
  MdError,
  MissingRendererError,
  NestingLimitError,
  PluginConflictError,
  PluginMissingError,
  PluginShapeError,
  SanitizePolicyError,
  TokenizerStallError,
} from './errors.js';
export { formatMarkdown } from './format.js';
export type { SourceEdit } from './incremental.js';
// 链接/锚点编码工具：脚注等插件要生成 `#fn-…` 这类片段标识，
// 必须与内核渲染 href 时同一套安全集，否则会出现两种转义风格（审计 A12）。
export { encodeHref } from './inline/url.js';
/* 知识元数据规范解析 */
export {
  collectDocumentTags,
  KNOWLEDGE_CONTRACT_VERSION,
  normalizeTag,
  type ParsedDocumentKnowledge,
  parseDocumentKnowledge,
  parseWikiLinks,
} from './knowledge.js';
export type { MarkdownLintIssue, MarkdownLintRule, MarkdownLintSeverity } from './lint.js';
export { lintMarkdown } from './lint.js';
export { PRIORITY } from './plugin/priority.js';
export type { PluginInput } from './plugin/registry.js';
/* 插件 API */
export type {
  BlockRule,
  BlockRuleContext,
  BlockStart,
  ConsumeContext,
  ConsumeResult,
  Consumption,
  ContinueContext,
  ContinueResult,
  DelimiterContext,
  DelimiterRule,
  InlinePostProcess,
  InlinePostProcessContext,
  InlineRule,
  InlineRuleContext,
  InlineRuleResult,
  OpenBlockView,
  Plugin,
  PluginFactory,
  PluginSetupContext,
  RawLine,
  RenderContext,
  Renderer,
  RendererMap,
  ResolvedOptions,
  Transform,
  TransformContext,
} from './plugin/types.js';
export type { GfmOptions } from './presets/gfm.js';
/* 内置预设 */
export {
  gfm,
  gfmAutolink,
  gfmStrike,
  gfmStrikeGfm,
  gfmTables,
  gfmTagfilter,
  gfmTasklist,
} from './presets/gfm.js';
export type { IncrementalStats, Processor, ProcessorOptions } from './processor.js';
/* 处理器 */
export { createProcessor } from './processor.js';
export { sanitizeAst } from './sanitize/ast-pass.js';
/* 消毒策略 */
export type { SanitizeContribution, SanitizePolicy } from './sanitize/policy.js';
export { createPolicy, DEFAULT_POLICY, isAttributeAllowed } from './sanitize/policy.js';
export { sanitizeUrl } from './sanitize/url.js';
export type { Cursor } from './source/cursor.js';
export type { LineInfo } from './source/lines.js';
export type { Diagnostic, DiagnosticSeverity, ParseEnv, RefDefinition } from './types/env.js';
export type {
  Blockquote,
  CellAlignment,
  CodeBlock,
  CodeSpan,
  CustomNode,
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
  LiteralNode,
  Node,
  NodeData,
  Paragraph,
  ParentNode,
  Root,
  SoftBreak,
  Strong,
  Table,
  TableCell,
  TableRow,
  Text,
  ThematicBreak,
} from './types/node.js';
export { isLiteralNode, isParentNode } from './types/node.js';
export type { BlockNodeMap, InlineNodeMap, NodeOf, NodeTypeMap } from './types/node-map.js';
export type { Point, Position } from './types/position.js';
