import type { ParseBlocksOptions } from './block/parser.js';
import { parseBlocks } from './block/parser.js';
import { BUILTIN_BLOCK_RULES } from './block/rules/index.js';
import type { SourceEdit } from './incremental.js';
import {
  cutOffset,
  envSignature,
  keptChildren,
  lineOffsetFor,
  restoreDefinitions,
  shiftOffsets,
} from './incremental.js';
import { BUILTIN_DELIMITER_RULES, BUILTIN_INLINE_RULES } from './inline/rules.js';
import type { PluginInput, ResolvedPlugins } from './plugin/registry.js';
import { collectSanitizeContributions, flattenPlugins, resolvePlugins } from './plugin/registry.js';
import type { Plugin, RendererMap, ResolvedOptions } from './plugin/types.js';
import { BUILTIN_RENDERERS, renderTree } from './render/html.js';
import { sanitizeAst } from './sanitize/ast-pass.js';
import type { SanitizeContribution } from './sanitize/policy.js';
import { createPolicy } from './sanitize/policy.js';
import type { Diagnostic, ParseEnv } from './types/env.js';
import { createEnv } from './types/env.js';
import type { Root } from './types/node.js';

const NUL = String.fromCharCode(0);
const REPLACEMENT = String.fromCharCode(0xfffd);
/**
 * 增量路径除了解析尾部，仍要执行整棵树的 transform 与渲染。
 * 小文档解析本来就在微秒级，没必要减少增量命中；大文档的尾部超过这个比例时，
 * 收益不足以抵消保守回退、定义恢复和环境校验成本，直接全量更稳。
 */
const LARGE_INCREMENTAL_DOCUMENT_BYTES = 16 * 1024;
const MAX_INCREMENTAL_TAIL_RATIO = 0.35;
const SMALL_DOCUMENT_MAX_INCREMENTAL_TAIL_RATIO = 0.6;
/** 还没解析过时 `diagnostics` 的空返回（复用同一个冻结数组，避免每次新建） */
const EMPTY_DIAGNOSTICS: readonly Diagnostic[] = Object.freeze([]);

/** NUL → U+FFFD：与 CommonMark 一致，且长度 1:1，不破坏 offset */
function normalizeSource(src: string): string {
  return src.includes(NUL) ? src.split(NUL).join(REPLACEMENT) : src;
}

export interface ProcessorOptions {
  /** 单个插件或插件数组都可以，预设（`gfm()` 返回数组）能直接放进列表 */
  plugins?: PluginInput[];
  /** 原始 HTML 的处理方式，默认 `'escape'` */
  html?: 'escape' | 'allow';
  /** 块嵌套上限，默认 512 */
  maxNesting?: number;
  /** 额外放行的标签属性/协议；传 `false` 关闭消毒（仅用于完全可信的内容） */
  sanitize?: false | SanitizeContribution[];
  /**
   * 插件挂点错误是否 fail-fast，默认 `false`（隔离）。
   * `true` 时 `setup` / 行内规则 / transform / 渲染器 / inlinePostProcess 任一抛错
   * 都直接终止本次渲染；`false` 时只跳过该挂点并写一条诊断（见 `diagnostics`）。
   * 内核自身的护栏错误（NestingLimitError / MissingRendererError 等）两种模式下都原样抛出。
   */
  strict?: boolean;
}

export interface IncrementalStats {
  /** 增量解析累计复用的顶层块数量 */
  readonly reusedBlocks: number;
  /** 退回全量解析的次数 */
  readonly fullParses: number;
  /** 走增量路径的解析次数 */
  readonly incrementalParses: number;
}

export interface Processor {
  use(plugin: PluginInput): Processor;
  /** 解析为 AST（尚未执行 transform） */
  parse(src: string): Root;
  /**
   * 增量解析：`edit` 描述改动在**上一份文档**里的区间。
   * 保留区之前的顶层块直接复用，只重解析从最近一个干净断行处开始的尾部；
   * 前缀不一致、定义集合变化等情况会自动退回全量解析。
   *
   * 「与整篇解析一致」有一个前提：**插件的 transform 必须幂等**——同一棵（可能
   * 部分复用的）树在增量路径上可能被反复执行 transform，原地累加式的实现
   * （例如每次都给文本追加内容）会让增量结果偏离整篇结果。返回新树的写法天然幂等。
   */
  parseIncremental(src: string, edit: SourceEdit): Root;
  /** parseIncremental + run + render */
  toHtmlIncremental(src: string, edit: SourceEdit): string;
  readonly incrementalStats: IncrementalStats;
  /** 依次执行插件的 transform；transform 返回新树时以新树为准并作为返回值 */
  run(tree: Root): Root;
  render(tree: Root): string;
  /** parse + run + render */
  toHtml(src: string): string;
  /** 冻结时产生的告警（例如插件规则优先级冲突） */
  readonly warnings: readonly string[];
  /**
   * 最近一次解析的诊断（含被隔离的插件挂点错误，审计 M2）。
   * 诊断按解析累积：`parse` / `parseIncremental` 生成新 env，
   * 渲染器与 setup 挂点的错误在 `render()` 时搬入，因此读取时机是 render 之后。
   */
  readonly diagnostics: readonly Diagnostic[];
  dispose(): void;
}

const DEFAULT_MAX_NESTING = 512;

export function createProcessor(options: ProcessorOptions = {}): Processor {
  return new ProcessorImpl(options);
}

class ProcessorImpl implements Processor {
  private readonly plugins: Plugin[] = [];
  private incrementalState: { source: string; root: Root; signature: string } | null = null;
  private stats: IncrementalStats = { reusedBlocks: 0, fullParses: 0, incrementalParses: 0 };
  private readonly envs = new WeakMap<Root, ParseEnv>();
  private resolved: ResolvedPlugins | null = null;
  private resolvedOptions: ResolvedOptions;
  private renderers: RendererMap = { ...BUILTIN_RENDERERS };
  private warningsValue: readonly string[] = [];

  constructor(private readonly options: ProcessorOptions) {
    this.plugins.push(...flattenPlugins(options.plugins ?? []));
    this.resolvedOptions = {
      html: options.html ?? 'escape',
      maxNesting: options.maxNesting ?? DEFAULT_MAX_NESTING,
      policy: null,
    };
  }

  get warnings(): readonly string[] {
    this.freeze();
    return this.warningsValue;
  }

  use(plugin: PluginInput): Processor {
    if (this.resolved !== null) {
      throw new Error('processor 已冻结，不能再注册插件');
    }
    this.plugins.push(...flattenPlugins([plugin]));
    return this;
  }

  parse(src: string): Root {
    return this.parseFull(normalizeSource(src));
  }

  get incrementalStats(): IncrementalStats {
    return this.stats;
  }

  parseIncremental(src: string, edit: SourceEdit): Root {
    const source = normalizeSource(src);
    const state = this.incrementalState;
    if (state === null || edit.start > state.source.length || edit.oldEnd < edit.start) {
      return this.parseFull(source, true);
    }

    const cut = cutOffset(state.root, edit, state.source);
    const kept = keptChildren(state.root, cut);
    const maxTailRatio =
      source.length >= LARGE_INCREMENTAL_DOCUMENT_BYTES
        ? MAX_INCREMENTAL_TAIL_RATIO
        : SMALL_DOCUMENT_MAX_INCREMENTAL_TAIL_RATIO;
    // 尾部较大时，增量仍要承担全树 transform/渲染，直接全量更快也更稳定
    if (cut <= 0 || source.length - cut > source.length * maxTailRatio) {
      return this.parseFull(source, true);
    }
    // 前缀必须逐字相同，否则保留区那些块的 position 已经不可信
    if (source.slice(0, cut) !== state.source.slice(0, cut)) {
      return this.parseFull(source, true);
    }

    this.freeze();
    const env = createEnv();
    restoreDefinitions(env, kept);
    const keptRoot: Root = { type: 'root', position: state.root.position, children: kept };
    for (const plugin of this.plugins) plugin.restoreEnv?.(env, keptRoot);

    const tailTree = parseBlocks(source.slice(cut), {
      ...this.blockOptions(env),
      lineOffset: lineOffsetFor(source, kept, cut),
    });

    const signature = envSignature(env, this.incrementalKeys());
    if (signature !== state.signature) {
      // 定义集合变了会影响早已解析完的行内内容（引用式链接与脚注都是全文档依赖），只能整篇重来
      return this.parseFull(source, true);
    }

    shiftOffsets(tailTree, cut);
    const children = [...kept, ...tailTree.children];
    const root: Root = {
      type: 'root',
      position: {
        start: kept.length > 0 ? kept[0]!.position.start : tailTree.position.start,
        end: tailTree.position.end,
      },
      children,
    };
    this.envs.set(root, env);
    this.incrementalState = { source, root, signature };
    this.stats = {
      reusedBlocks: this.stats.reusedBlocks + kept.length,
      fullParses: this.stats.fullParses,
      incrementalParses: this.stats.incrementalParses + 1,
    };
    return root;
  }

  toHtmlIncremental(src: string, edit: SourceEdit): string {
    const tree = this.parseIncremental(src, edit);
    // 与 toHtml 同理：run 返回的新树才是最终渲染对象
    return this.render(this.run(tree));
  }

  private incrementalKeys(): string[] {
    const keys: string[] = [];
    for (const plugin of this.plugins) keys.push(...(plugin.incrementalKeys ?? []));
    return keys;
  }

  private blockOptions(env: ParseEnv): ParseBlocksOptions {
    const resolved = this.resolved!;
    return {
      rules: resolved.blockRules,
      inlineRules: resolved.inlineRules,
      delimiterRules: resolved.delimiterRules,
      inlinePostProcess: resolved.inlinePostProcess,
      env,
      options: this.resolvedOptions,
    };
  }

  private parseFull(source: string, countedAsFallback = false): Root {
    this.freeze();
    const env = createEnv();
    const tree = parseBlocks(source, this.blockOptions(env));
    this.envs.set(tree, env);
    this.incrementalState = {
      source,
      root: tree,
      signature: envSignature(env, this.incrementalKeys()),
    };
    if (countedAsFallback) {
      this.stats = { ...this.stats, fullParses: this.stats.fullParses + 1 };
    }
    return tree;
  }

  /**
   * 依次执行插件 transform。
   *
   * 契约（见 `plugin/types.ts` 的 `Transform`）：transform 可以原地改树并返回 `void`，
   * 也可以返回一棵**新树**；一旦返回新树，后续 transform 与消毒都以新树为准，
   * `env ↔ Root` 的关联也迁移到新树，保证 `toHtml` / `render` 不会渲染被换掉的旧树。
   *
   * 关于重入：`run()` 本身不做"同一棵树只跑一次"的保护——增量解析与
   * `toHtmlIncremental` 可能对同一棵（部分复用的）树多次执行 transform，
   * 因此**插件的 transform 必须幂等**；返回新树的写法天然满足。
   */
  run(tree: Root): Root {
    this.freeze();
    let current = tree;
    const env = this.envs.get(tree) ?? createEnv();
    const ctx = { env, options: this.resolvedOptions, diagnostics: env.diagnostics };
    for (const transform of this.resolved!.transforms) {
      const next = transform(current, ctx);
      if (next !== undefined && next !== current) {
        // 换树：把 env 关联到新树，否则后续 render 会找不到上下文；
        // 旧树也保留映射——增量缓存与 diagnostics 以解析树（incrementalState.root）为准，
        // transform 返回的新树只是渲染视图，不应替换解析树。
        this.envs.set(next, env);
        current = next;
      }
    }
    const policy = this.resolvedOptions.policy;
    if (policy !== null) sanitizeAst(current, policy);
    return current;
  }

  render(tree: Root): string {
    this.freeze();
    const html = renderTree(tree, this.renderers, this.resolvedOptions);
    // 渲染器 / setup 挂点的隔离错误落在注册结果上（RenderContext 没有 diagnostics 字段），
    // 这里搬进当次解析的诊断，让 `processor.diagnostics` 成为唯一读取口。
    const env = this.envs.get(tree);
    const pending = this.resolved?.pluginDiagnostics;
    if (env !== undefined && pending !== undefined && pending.length > 0) {
      env.diagnostics.push(...pending.splice(0));
    }
    return html;
  }

  get diagnostics(): readonly Diagnostic[] {
    const root = this.incrementalState?.root;
    if (root === undefined) return EMPTY_DIAGNOSTICS;
    return this.envs.get(root)?.diagnostics ?? EMPTY_DIAGNOSTICS;
  }

  toHtml(src: string): string {
    const tree = this.parse(src);
    // run 可能返回替换后的新树（Transform 契约），必须用它渲染
    return this.render(this.run(tree));
  }

  dispose(): void {
    if (this.resolved === null) return;
    for (const teardown of this.resolved.teardowns) teardown();
    this.resolved = null;
  }

  private freeze(): void {
    if (this.resolved !== null) return;

    const contributions = collectSanitizeContributions(this.plugins);
    const extra = this.options.sanitize;
    const policy = extra === false ? null : createPolicy([...contributions, ...(extra ?? [])]);

    this.resolvedOptions = {
      html: this.options.html ?? 'escape',
      maxNesting: this.options.maxNesting ?? DEFAULT_MAX_NESTING,
      policy,
      strict: this.options.strict === true,
    };

    const resolved = resolvePlugins(
      this.plugins,
      this.resolvedOptions,
      BUILTIN_BLOCK_RULES,
      BUILTIN_INLINE_RULES,
      BUILTIN_DELIMITER_RULES,
    );
    this.resolved = resolved;
    this.renderers = { ...BUILTIN_RENDERERS, ...resolved.renderers };
    this.warningsValue = resolved.warnings;
  }
}
