import { PluginShapeError } from '../errors.js';
import type { RawLine } from '../plugin/types.js';
import type { ParentNode } from '../types/node.js';

/**
 * 行内容改写的**内部旁路**：块级规则改写了某一行喂给行内解析的文本时，
 * 用这里把「虚拟下标 → 源码位置」的边界表带到行内阶段。
 *
 * 为什么放在内部而不是 `RawLine` 上：`RawLine` 是每个插件作者都会看到的公共类型，
 * 把「内容被改写过」这种只有表格用得上的旁路挂在它上面，等于让公共契约承载
 * 单个语法的实现细节，而且没有任何机制能保证调用方给出的映射是自洽的。
 * 这里改成内部通道 + 具名类型 + 工厂校验：写错就立刻抛，不会静默产生错位。
 * 本模块不经 `index.ts` 导出，外部插件拿不到。
 */
export interface LineRewrite {
  /** 被改写的行；未改写部分仍然由 `src.slice(line.start, line.end)` 提供 */
  readonly line: RawLine;
  /** 实际喂给行内解析的文本（长度 = boundaries.length - 1） */
  readonly text: string;
  /**
   * 边界表，长度**必须**等于 `text.length + 1`：
   * `boundaries[i]` 是第 i 个虚拟字符所对应源码构造的起点，
   * `boundaries[text.length]` 恒等于 `line.end`（行尾只有一种算法）。
   * 相邻两个边界之间就是该虚拟字符占用的源码范围，因此被删掉的字符
   * （例如还原 `\|` 时吃掉的那个反斜杠）天然落在「产生它的那个字符」的范围内，
   * 不会变成无归属源码字符。
   *
   * 单位是 UTF-16 码元，与行内分词器的下标口径一致；代理对不会被折叠，
   * 因为折叠只针对反斜杠与竖线，两者都不是前导代理。
   *
   * **工厂能挡住的与挡不住的**：长度不符、边界倒挂、末位不是行尾、越出行范围都会抛。
   * 但一张「自洽却指错」的表不会抛——比如把某个字符的起点写成它后面那个字符的位置，
   * 单调性与两条边界都仍然成立。这是这张表固有的自由度：内核无从知道源码在该处
   * 究竟想映射到哪里，只有生产者（目前只有 `presets/gfm-tables.ts` 的单元格还原）
   * 与它的平铺断言能保证。改这里时同步改 packages/core/test/inline-rewrite.test.ts
   * 与 gfm-tables.test.ts 的「无无归属源码字符」用例，别指望工厂替你兜。
   */
  readonly boundaries: readonly number[];
}

/**
 * 构造并校验边界表。不变量破坏属于插件实现错误（不是用户输入错误），
 * 用 `PluginShapeError`：编辑器侧 `describeRenderError` 已经认识这一族。
 */
export function rewriteLine(
  line: RawLine,
  text: string,
  boundaries: readonly number[],
): LineRewrite {
  const fail = (reason: string): never => {
    throw new PluginShapeError(
      `行内容改写的边界表不合法（${reason}）：行范围 [${line.start},${line.end})，文本长度 ${text.length}，边界长度 ${boundaries.length}`,
    );
  };
  if (boundaries.length !== text.length + 1) {
    fail('长度必须是文本长度 + 1');
  }
  if (boundaries[text.length] !== line.end) {
    fail('末位必须是行尾源码位置');
  }
  if ((boundaries[0] ?? -1) < line.start) {
    fail('首位不能早于行起点');
  }
  let previous = boundaries[0] ?? line.start;
  for (let i = 1; i < boundaries.length; i++) {
    const at = boundaries[i] ?? line.end;
    if (at < previous) fail(`第 ${i} 项比前一项小，位置会倒序`);
    if (i < boundaries.length - 1 && at >= line.end) fail(`第 ${i} 项越过行尾`);
    previous = at;
  }
  return { line, text, boundaries };
}

/** 按节点暂存，块规则入队行内解析时一次性取走，避免同一个节点二次用到旧表 */
const pending = new WeakMap<ParentNode, LineRewrite>();

/**
 * 已挂载但还没被取走的节点。
 *
 * 光有 WeakMap 无法发现"attach 了却没接着调 parseInlineLater"：那张表会静默留在表里，
 * 下一次解析同一节点时才被取走——错位在时间与位置上都很隐蔽。所以额外记一份待消费清单，
 * 由块解析结束时（`runInline` 末尾）的 `assertRewritesConsumed()` 收尾判死。
 * 这里用强引用数组而不是 WeakSet：每次解析收尾都会清空，生命周期只有一篇文档，
 * 换不来泄漏，却能把违规立刻暴露出来。
 */
let attached: ParentNode[] = [];

/** 块规则在 `parseInlineLater` **之前**调用 */
export function attachLineRewrite(node: ParentNode, rewrite: LineRewrite): void {
  pending.set(node, rewrite);
  attached.push(node);
}

/** 取出并清除：只有紧随其后的那次入队会看到它 */
export function takeLineRewrite(node: ParentNode): LineRewrite | undefined {
  const rewrite = pending.get(node);
  if (rewrite !== undefined) {
    pending.delete(node);
    attached = attached.filter((item) => item !== node);
  }
  return rewrite;
}

/**
 * 一次块级解析收尾时调用：仍有未消费的挂载就是插件实现错误（挂了表却没入队）。
 * 报完立刻清空，避免一次违规把后续所有解析都带崩。
 */
export function assertRewritesConsumed(): void {
  if (attached.length === 0) return;
  const leaked = attached.map((node) => node.type).join(', ');
  const count = attached.length;
  attached = [];
  throw new PluginShapeError(
    `${String(count)} 个行内容改写的边界表挂载后没有被 parseInlineLater 消费（节点类型：${leaked}）；` +
      'attachLineRewrite 必须紧跟着 ctx.parseInlineLater(node, lines)',
  );
}

/** 测试与排障用：当前待消费的挂载数量 */
export function pendingRewriteCount(): number {
  return attached.length;
}
