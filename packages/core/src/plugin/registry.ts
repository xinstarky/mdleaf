import { MdError, PluginConflictError, PluginMissingError, PluginShapeError } from '../errors.js';
import type { SanitizeContribution } from '../sanitize/policy.js';
import type { Diagnostic } from '../types/env.js';
import type { ParentNode } from '../types/node.js';
import { PRIORITY } from './priority.js';
import type {
  BlockRule,
  DelimiterRule,
  InlinePostProcess,
  InlineRule,
  Plugin,
  Renderer,
  RendererMap,
  ResolvedOptions,
  Transform,
} from './types.js';

const CORE_PLUGIN_NAME = '<core>';

/** 注册入口 accepts 单个插件或插件数组，`gfm()` 这类预设可以直接塞进去 */
export type PluginInput = Plugin | readonly PluginInput[];

export function flattenPlugins(input: readonly PluginInput[]): Plugin[] {
  const out: Plugin[] = [];
  const walk = (items: readonly unknown[]): void => {
    for (const item of items) {
      if (Array.isArray(item)) {
        walk(item);
        continue;
      }
      if (item === null || typeof item !== 'object' || typeof (item as Plugin).name !== 'string') {
        throw new PluginShapeError('插件必须是带 name 字符串的对象（或这类对象组成的数组）');
      }
      out.push(item as Plugin);
    }
  };
  walk(input);
  return out;
}

/**
 * 隔离期间收集到的插件错误（审计 M2）。
 *
 * 渲染器挂点的上下文里没有 `diagnostics`（`RenderContext` 不该为了报错去改公共契约），
 * 所以这类错误先落到注册结果上，由 `processor.render()` 在每次渲染后搬进当次解析的
 * `env.diagnostics`，最终从 `processor.diagnostics` 读出。
 */
export interface ResolvedPlugins {
  /** 已按 (priority DESC, 注册顺序 ASC) 排序 */
  readonly blockRules: readonly BlockRule[];
  /** 已按 (priority DESC, 注册顺序 ASC) 排序 */
  readonly inlineRules: readonly InlineRule[];
  readonly delimiterRules: readonly DelimiterRule[];
  readonly renderers: RendererMap;
  readonly transforms: readonly Transform[];
  readonly inlinePostProcess: readonly InlinePostProcess[];
  readonly teardowns: readonly (() => void)[];
  readonly warnings: readonly string[];
  /** 渲染器挂点的隔离错误，待搬进 env.diagnostics；非 strict 模式才会有内容 */
  readonly pluginDiagnostics: Diagnostic[];
}

/** 会被吞掉的错误类型白名单：只有"插件自己写错了"才隔离，内核护栏必须原样抛出 */
function isolatable(error: unknown): boolean {
  return (
    !(error instanceof MdError) && !(error instanceof RangeError) && !(error instanceof TypeError)
  );
}

function report(
  sink: Diagnostic[],
  ctxDiagnostics: Diagnostic[] | undefined,
  plugin: string,
  hook: string,
  error: unknown,
): void {
  const message = `插件 ${plugin} 的 ${hook} 抛错并已隔离：${(error as Error)?.message ?? String(error)}`;
  (ctxDiagnostics ?? sink).push({ severity: 'error', message, source: plugin });
}

export function collectSanitizeContributions(plugins: readonly Plugin[]): SanitizeContribution[] {
  const contributions: SanitizeContribution[] = [];
  for (const plugin of plugins) {
    if (plugin.sanitize) contributions.push(plugin.sanitize);
  }
  return contributions;
}

export function resolvePlugins(
  input: readonly PluginInput[],
  options: ResolvedOptions,
  builtinBlockRules: readonly BlockRule[] = [],
  builtinInlineRules: readonly InlineRule[] = [],
  builtinDelimiterRules: readonly DelimiterRule[] = [],
): ResolvedPlugins {
  const plugins = flattenPlugins(input);
  // strict 时完全不包装挂点，保留 fail-fast 语义（开发与测试用）
  const strict = options.strict === true;
  /** 渲染器与 setup 挂点的隔离错误；由 processor 搬进 env.diagnostics */
  const sink: Diagnostic[] = [];
  const names = new Set<string>();
  for (const plugin of plugins) {
    if (names.has(plugin.name)) {
      throw new PluginConflictError(`插件名重复：${plugin.name}`);
    }
    names.add(plugin.name);
  }

  for (const plugin of plugins) {
    for (const required of plugin.requires ?? []) {
      if (!names.has(required)) {
        throw new PluginMissingError(`插件 ${plugin.name} 依赖的 ${required} 未注册`);
      }
    }
    for (const conflict of plugin.conflicts ?? []) {
      if (names.has(conflict)) {
        throw new PluginConflictError(`插件 ${plugin.name} 与 ${conflict} 互斥`);
      }
    }
  }

  const rules: Array<{ rule: BlockRule; order: number; plugin: string }> = [];
  const inlineRules: Array<{ rule: InlineRule; order: number }> = [];
  const delimiterRules: DelimiterRule[] = [...builtinDelimiterRules];
  const renderers: RendererMap = {};
  const transforms: Transform[] = [];
  const inlinePostProcess: InlinePostProcess[] = [];
  const teardowns: Array<() => void> = [];

  builtinBlockRules.forEach((rule, order) => {
    rules.push({ rule, order, plugin: CORE_PLUGIN_NAME });
  });
  builtinInlineRules.forEach((rule, order) => {
    inlineRules.push({ rule, order });
  });

  plugins.forEach((plugin, index) => {
    const order = builtinBlockRules.length + index;
    for (const rule of plugin.blockRules ?? []) {
      rules.push({ rule, order, plugin: plugin.name });
    }
    for (const rule of plugin.inlineRules ?? []) {
      inlineRules.push({ rule: strict ? rule : guardInlineRule(rule, plugin.name, sink), order });
    }
    delimiterRules.push(...(plugin.delimiterRules ?? []));
    if (strict) Object.assign(renderers, plugin.renderers ?? {});
    else {
      for (const [type, render] of Object.entries(plugin.renderers ?? {})) {
        renderers[type] = guardRenderer(type, render, plugin.name, sink);
      }
    }
    transforms.push(
      ...(plugin.transforms ?? []).map((transform) =>
        strict ? transform : guardTransform(transform, plugin.name, sink),
      ),
    );
    inlinePostProcess.push(
      ...(plugin.inlinePostProcess ?? []).map((postProcess) =>
        strict ? postProcess : guardPostProcess(postProcess, plugin.name, sink),
      ),
    );
    // setup 抛错：插件未初始化成功，记录后跳过它的 teardown，其余插件照常冻结
    try {
      const teardown = plugin.setup?.({ options });
      if (typeof teardown === 'function') teardowns.push(teardown);
    } catch (error) {
      if (strict || !isolatable(error)) throw error;
      report(sink, undefined, plugin.name, 'setup', error);
    }
  });

  rules.sort((a, b) => {
    const pa = a.rule.priority ?? PRIORITY.PLUGIN_BLOCK;
    const pb = b.rule.priority ?? PRIORITY.PLUGIN_BLOCK;
    if (pa !== pb) return pb - pa;
    return a.order - b.order;
  });

  inlineRules.sort((a, b) => {
    const pa = a.rule.priority ?? PRIORITY.PLUGIN_INLINE;
    const pb = b.rule.priority ?? PRIORITY.PLUGIN_INLINE;
    if (pa !== pb) return pb - pa;
    return a.order - b.order;
  });

  return {
    pluginDiagnostics: sink,
    blockRules: rules.map((entry) => entry.rule),
    inlineRules: inlineRules.map((entry) => entry.rule),
    delimiterRules,
    renderers,
    transforms,
    inlinePostProcess,
    teardowns,
    warnings: collectWarnings(rules),
  };
}

/**
 * transform 包装：抛错就跳过这一步变换（树保持上一步的样子），记一条诊断。
 * 返回 `Root | void` 的语义与不包装时一致，所以合法的"返回新树"写法不受影响。
 */
function guardTransform(transform: Transform, plugin: string, sink: Diagnostic[]): Transform {
  return (tree, ctx) => {
    try {
      return transform(tree, ctx);
    } catch (error) {
      if (!isolatable(error)) throw error;
      report(sink, ctx.diagnostics, plugin, 'transform', error);
      return undefined;
    }
  };
}

/** 行内规则包装：抛错当作"这条规则没匹配"，让内核继续按其它语法解析 */
function guardInlineRule(rule: InlineRule, plugin: string, sink: Diagnostic[]): InlineRule {
  return {
    ...rule,
    try: (ctx) => {
      try {
        return rule.try(ctx);
      } catch (error) {
        if (!isolatable(error)) throw error;
        report(sink, ctx.diagnostics, plugin, `inlineRule ${rule.name}`, error);
        return null;
      }
    },
  };
}

/** inlinePostProcess 包装：跳过后处理，已解析出的 AST 原样保留 */
function guardPostProcess(
  postProcess: InlinePostProcess,
  plugin: string,
  sink: Diagnostic[],
): InlinePostProcess {
  return (node, ctx) => {
    try {
      postProcess(node, ctx);
    } catch (error) {
      if (!isolatable(error)) throw error;
      report(sink, ctx.diagnostics, plugin, 'inlinePostProcess', error);
    }
  };
}

/**
 * 渲染器包装：抛错时**降级为透传子节点**——丢这一个节点的样式，
 * 而不是让整篇预览变成错误页（编辑器场景里"内容还在"比"格式完整"重要）。
 * 叶子节点没有子可透传，降级为空串，内容由它自己的 `value` 丢失承担。
 */
function guardRenderer(
  type: string,
  render: Renderer,
  plugin: string,
  sink: Diagnostic[],
): Renderer {
  return (node, ctx) => {
    try {
      return render(node, ctx);
    } catch (error) {
      if (!isolatable(error)) throw error;
      report(sink, undefined, plugin, `renderer ${type}`, error);
      const children = (node as Partial<ParentNode>).children;
      return Array.isArray(children) ? ctx.renderChildren(node as ParentNode) : '';
    }
  };
}

/** 同优先级 + 同触发字符的插件规则会互相抢位置，冻结时给出警告。 */
function collectWarnings(
  rules: ReadonlyArray<{ rule: BlockRule; order: number; plugin: string }>,
): string[] {
  const warnings: string[] = [];
  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const a = rules[i]!;
      const b = rules[j]!;
      if (a.plugin === b.plugin || a.plugin === CORE_PLUGIN_NAME) continue;
      if (b.plugin === CORE_PLUGIN_NAME) continue;
      const pa = a.rule.priority ?? PRIORITY.PLUGIN_BLOCK;
      const pb = b.rule.priority ?? PRIORITY.PLUGIN_BLOCK;
      if (pa !== pb) continue;
      if (!a.rule.trigger || !b.rule.trigger) continue;
      const shared = [...a.rule.trigger].some((char) => b.rule.trigger!.includes(char));
      if (shared) {
        warnings.push(
          `规则 ${a.plugin}/${a.rule.name} 与 ${b.plugin}/${b.rule.name} 优先级相同且触发字符重叠，冲突时先注册者胜`,
        );
      }
    }
  }
  return warnings;
}
