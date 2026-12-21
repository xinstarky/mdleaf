import type { SanitizeContribution, SanitizePolicy } from '../sanitize/policy.js';
import type { Cursor } from '../source/cursor.js';
import type { LineInfo } from '../source/lines.js';
import type { Diagnostic, ParseEnv } from '../types/env.js';
import type { Node, ParentNode, Root } from '../types/node.js';
import type { Point } from '../types/position.js';

export interface ResolvedOptions {
  /** 原始 HTML 的处理方式：`escape`（默认，安全）或 `allow`（透传，危险） */
  readonly html: 'escape' | 'allow';
  readonly maxNesting: number;
  /** 为 null 表示关闭消毒（仅在完全可信的内容上使用） */
  readonly policy: SanitizePolicy | null;
  /**
   * 插件挂点错误是否 fail-fast（审计 M2）。
   * - 缺省（false）：`setup` / 行内规则 / transform / 渲染器 / inlinePostProcess 抛错时
   *   只隔离该挂点、写一条 `severity: 'error'` 的诊断，渲染继续；
   *   内核自身的护栏类错误（NestingLimitError / MissingRendererError / RangeError 等）
   *   **不会被吞**，仍然原样抛出。
   * - `strict: true`：完全不包装，插件抛错即终止整次渲染（开发与测试首选）。
   */
  readonly strict?: boolean;
}

/** 叶子块累积的原始行范围（源码 offset） */
export interface RawLine {
  readonly start: number;
  readonly end: number;
  /** 内容起点落在 Tab 中间时，需要先补的空格数 */
  readonly pad?: number;
}

export interface OpenBlockView {
  readonly type: string;
  readonly node: Node;
  readonly isContainer: boolean;
  /** 容器内容缩进（列） */
  readonly contentIndent: number;
  readonly lines: readonly RawLine[];
  readonly startOffset: number;
  readonly endOffset: number;
}

/**
 * 规则声明自己消耗掉的前缀，按顺序应用：
 * 先按列消耗前导空白（`columns`），再按字符消耗（`chars`），
 * 最后再按列消耗空白（`columnsAfter`，用于「`>` 后面的一个空格」这类前缀）。
 * 规则只返回消耗量，由内核统一推进游标。
 */
export interface Consumption {
  readonly columns?: number;
  readonly chars?: number;
  readonly columnsAfter?: number;
}

export interface BlockRuleContext {
  readonly src: string;
  readonly line: LineInfo;
  readonly cursor: Cursor;
  /** 最内层未关闭的块 */
  readonly tip: OpenBlockView;
  /** 已匹配的容器链（自外向内） */
  readonly containers: readonly OpenBlockView[];
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  readonly diagnostics: Diagnostic[];
  /** 规则私有暂存区：返回 null 时内核直接丢弃，杜绝状态泄漏 */
  readonly scratch: Record<string, unknown>;
  createNode(type: string, init?: Record<string, unknown>): Node;
  pointAt(offset: number): Point;
  /** 只读前瞻：下一行（文档末尾返回 null） */
  peekLine(): LineInfo | null;
  /**
   * 登记「这个节点的内容要做行内解析」。
   * 规则在 tryStart 里直接创建的嵌套节点（如表格单元格）不进块栈，
   * 位置与行内内容都得显式登记；段落由内核自己登记。
   */
  parseInlineLater(node: ParentNode, lines: readonly RawLine[]): void;
}

export interface ContinueContext {
  readonly line: LineInfo;
  readonly cursor: Cursor;
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  readonly tip: OpenBlockView;
}

export interface ConsumeContext {
  readonly line: LineInfo;
  readonly cursor: Cursor;
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  /** 本次调用针对的是「块被开启的那一行」（而非后续行） */
  readonly first: boolean;
}

export type ContinueResult =
  | { kind: 'match'; consumed?: Consumption }
  | { kind: 'fail' }
  | { kind: 'close'; consumed?: Consumption };

export type ConsumeResult =
  /** `closeAfter`：本行属于该块，但块在本行之后结束（HTML 块 1–5 的结束行） */
  | {
      kind: 'keep';
      contentStart?: number;
      contentEnd?: number;
      closeAfter?: boolean;
      pad?: number;
    }
  /**
   * `contentStart` 省略表示本行不属于该块；
   * `consumedLine` 表示本行已被该规则消耗完（围栏代码块的结束围栏），无需再交给父级。
   */
  | {
      kind: 'close';
      contentStart?: number;
      contentEnd?: number;
      consumedLine?: boolean;
      pad?: number;
    };

export type BlockStart =
  | {
      mode: 'container';
      node: ParentNode;
      consumed?: Consumption;
      contentIndent?: number;
      /** 遇到空行时是否保持打开（列表项为 true） */
      survivesBlankLine?: boolean;
      selfClosing?: boolean;
      /** 该容器允许容纳哪些子节点类型；默认全部允许 */
      canContain?: (type: string) => boolean;
      /**
       * 接管当前 tip 末尾的 n 行（GFM 表格用：表头行原本是段落的一行）。
       * 内核会先把 tip 关掉（剩余行照常成块），再把本块接在它后面。
       */
      replacesTip?: number;
      /** 后续每一行调用：匹配容器前缀 */
      continue(ctx: ContinueContext): ContinueResult;
    }
  | {
      mode: 'leaf';
      node: Node;
      consumed?: Consumption;
      selfClosing?: boolean;
      /** 后续每一行调用：决定这一行是否属于本块 */
      consume?(ctx: ConsumeContext): ConsumeResult;
    }
  | {
      /** 不产生新块，只结束当前 tip（setext 把段落提升为标题时用） */
      mode: 'none';
      endTip: true;
      /** tip 关闭后调用，返回替换节点（位置由内核补齐到当前行行尾） */
      transformTip?(node: ParentNode, ctx: BlockRuleContext): ParentNode;
    };

export interface BlockRule {
  name: string;
  /** 数值越大越先尝试，默认 `PRIORITY.PLUGIN_BLOCK` */
  priority?: number;
  /**
   * 触发字符集：内核据此构建首字符派发表。
   * 强烈建议提供——既是性能优化，也防止插件误吞核心语法。
   * 不提供表示「任意首字符都可能匹配」。
   */
  trigger?: string;
  /** 是否允许打断尚未关闭的段落，默认 false */
  interruptsParagraph?: boolean;
  /** 仅在「段落打开」时尝试（setext 下划线、GFM 表格分隔行） */
  requiresParagraph?: boolean;
  /** tryStart 之前的廉价前置判断 */
  when?(ctx: BlockRuleContext): boolean;
  tryStart?(ctx: BlockRuleContext): BlockStart | null;
}

export interface InlineRuleContext {
  /** 虚拟文本：块内容的各行用 `\n` 连接 */
  readonly text: string;
  /** 当前下标（规则只能向前扫描） */
  readonly pos: number;
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  readonly diagnostics: Diagnostic[];
  /** 创建节点；顶层节点的 position 由内核按规则消耗的范围填充 */
  createNode(type: string, init?: Record<string, unknown>): Node;
  /** 虚拟下标 → 源码位置点（规则自己创建子节点时用） */
  pointAt(virtual: number): Point;
}

export interface InlineRuleResult {
  /** 成型节点；与 `text` 二选一 */
  node?: Node;
  /** 纯文本内容（内核包成 text 节点） */
  text?: string;
  /** 消耗的字符数，必须 > 0 */
  consumed: number;
}

export interface InlineRule {
  name: string;
  /** 数值越大越先尝试，默认 `PRIORITY.PLUGIN_INLINE` */
  priority?: number;
  /**
   * 触发字符集（必填）。既是派发表的键，也是文本兜底的停止字符——
   * 不提供的话规则永远等不到被调用。
   */
  trigger: string;
  try(ctx: InlineRuleContext): InlineRuleResult | null;
}

export interface DelimiterContext {
  /** run 之前的字符；位于块首时为空串 */
  readonly before: string;
  /** run 之后的字符；位于块尾时为空串 */
  readonly after: string;
  readonly leftFlanking: boolean;
  readonly rightFlanking: boolean;
  /** 本次 run 的长度 */
  readonly length: number;
}

/**
 * 分隔符规则：参与阶段 2 的分隔符栈决议（强调、GFM 删除线等）。
 * 与 `InlineRule` 的区别是它不直接产出节点，而是先落成分隔符项，
 * 开闭配对在整段扫描完成后统一决议。
 */
export interface DelimiterRule {
  name: string;
  /** 分隔符字符（单字符） */
  char: string;
  /** 决议顺序：数值小的先决议，默认 0 */
  order?: number;
  /** `'any'`（默认）或 `'equal'`（两侧 run 长度必须相等） */
  matchLength?: 'any' | 'equal';
  /** 每次配对最少消耗的分隔符个数（删除线要求 2，`~x~` 因此不成对） */
  minCount?: number;
  /**
   * 单侧 run 的最大长度；任一两侧超过它就整对不成立（按字面保留）。
   *
   * 删除线必须要它：cmark-gfm 的 `extensions/strikethrough.c` 只承认 1 或 2 个 `~`
   * 的游程，`~~~three~~~`、`~~~~~one~~~~~` 在官方语料里都是字面文本。
   * 光靠 `minCount` + `matchLength:'equal'` 挡不住——两侧都是 3 时既等长又够数，
   * rule of three 的豁免（"不都是 3 的倍数"）也刚好放过 3+3，于是错误地成了对。
   * 比较的是**原始 run 长度**（`origCount`），不是配对后剩余的数量。
   */
  maxCount?: number;
  /** 消耗 `use` 个分隔符时产生的节点类型 */
  nodeType(use: number): string;
  canOpen?(ctx: DelimiterContext): boolean;
  canClose?(ctx: DelimiterContext): boolean;
}

export interface RenderContext {
  readonly options: ResolvedOptions;
  readonly policy: SanitizePolicy | null;
  /** 当前是否处于紧凑列表项中（段落不输出 `<p>`） */
  readonly tight: boolean;
  /** 渲染 `data.hProperties`，经属性白名单过滤；返回形如 ` id="x"` 的字符串 */
  attrs(node: Node, tag: string): string;
  /** 渲染单个节点（不含 `tight` 变更），供需要逐个处理子节点的渲染器使用 */
  renderNode(node: Node): string;
  renderChildren(node: ParentNode, tight?: boolean): string;
  escape(text: string): string;
  /** 允许时返回原值，否则返回 null */
  sanitizeUrl(url: string): string | null;
  /** 按 `options.html` 处理原始 HTML */
  rawHtml(value: string): string;
}

export type Renderer = (node: Node, ctx: RenderContext) => string;
export type RendererMap = Record<string, Renderer>;

export interface InlinePostProcessContext {
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  readonly diagnostics: Diagnostic[];
  /** 祖先链（自外向内），用于判断当前节点是否在链接内部 */
  ancestors(): readonly Node[];
  /** 源码 offset → 位置点 */
  pointAt(offset: number): Point;
  createNode(type: string, init?: Record<string, unknown>): Node;
}

/**
 * 行内后处理：AST 已经建好之后逐个节点调用。
 * GFM 的裸 URL 自动链接就走这里——必须在强调与链接都成型后，
 * 只处理 text 节点，并跳过祖先链里已有 link 的文本。
 */
export type InlinePostProcess = (node: Node, ctx: InlinePostProcessContext) => void;

export interface TransformContext {
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  readonly diagnostics: Diagnostic[];
}

/**
 * AST 变换挂点。
 *
 * 返回 `void` 表示原地改 `tree`；返回 `Root` 表示**用新树替换**当前树——
 * 后续 transform、消毒与渲染都以返回的树为准（`processor.run()` 负责替换与迁移上下文）。
 *
 * **必须幂等**：同一棵树可能被反复执行 transform——增量解析会复用上一轮的顶层块，
 * `toHtml` / `run` 在一次编辑会话里也可能对同一棵树再次调用（编辑器渲染管线就是这样）。
 * 因此实现只能是「把树整理成目标形态」，不能是「相对当前状态再改一点」：
 * 后者在第二次执行时会重复叠加（例如给每个 text 追加一个标记），
 * 增量结果就会与整篇解析不一致，而这不一致无法由内核检测。
 * 两种写法各自如何满足幂等：
 * - 返回新树：从输入构造一棵全新的输出树，重复执行的输入相同、输出相同，天然幂等；
 * - 原地改：必须自己写成幂等（如先 `strip` 再 `wrap`，或检查 `data` 标记后再动）。
 */
export type Transform = (tree: Root, ctx: TransformContext) => Root | void;

export interface PluginSetupContext {
  readonly options: ResolvedOptions;
}

export interface Plugin {
  /** 全局唯一名：用于依赖/冲突声明、错误信息 */
  name: string;
  /** 依赖的插件名；缺失时 createProcessor 抛错 */
  requires?: string[];
  /** 互斥插件名；同时注册时抛错 */
  conflicts?: string[];
  /** 扩展语法：块级规则 */
  blockRules?: BlockRule[];
  /** 扩展语法：行内规则 */
  inlineRules?: InlineRule[];
  /** 扩展语法：分隔符规则（强调类语法） */
  delimiterRules?: DelimiterRule[];
  /** 接管渲染：节点类型 → 渲染器。后注册的插件覆盖先注册的。 */
  renderers?: RendererMap;
  /** AST 变换：按插件注册顺序依次执行 */
  transforms?: Transform[];
  /** 行内后处理：在 AST 建好之后、transform 之前逐个节点执行 */
  inlinePostProcess?: InlinePostProcess[];
  /** 安全策略的增量放行 */
  sanitize?: SanitizeContribution;
  /**
   * 增量解析：保留区的块被直接复用，不会再走块级规则，
   * 因此插件需要在这里根据保留区子树重建自己的解析环境（登记定义等）。
   */
  restoreEnv?(env: ParseEnv, kept: Root): void;
  /**
   * 参与「定义集合指纹」的 `env` 命名空间名（值必须是 Map）。
   * 这些键的集合与上次解析不一致时，内核放弃增量结果改走全量解析——
   * 因为定义变化会影响早已解析完的行内内容。
   */
  incrementalKeys?: string[];
  /** 冻结前钩子；可返回 teardown（processor.dispose() 时调用） */
  setup?(ctx: PluginSetupContext): void | (() => void);
}

export type PluginFactory<O = undefined> = (options?: O) => Plugin;
