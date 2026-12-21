import { createNode } from '../ast/create.js';
import { NestingLimitError, TokenizerStallError } from '../errors.js';
import { assertRewritesConsumed, takeLineRewrite } from '../inline/line-rewrite.js';
import { createInlineSource } from '../inline/offset-map.js';
import { applyInlinePostProcesses, parseInline } from '../inline/parse-inline.js';
import type {
  BlockRule,
  BlockRuleContext,
  BlockStart,
  ConsumeContext,
  ConsumeResult,
  Consumption,
  ContinueContext,
  DelimiterRule,
  InlinePostProcess,
  InlineRule,
  OpenBlockView,
  RawLine,
  ResolvedOptions,
} from '../plugin/types.js';
import { LineCursor } from '../source/cursor.js';
import type { LineInfo } from '../source/lines.js';
import { splitLines } from '../source/lines.js';
import { LineIndex } from '../source/point.js';
import type { ParseEnv } from '../types/env.js';
import type { List, Node, ParentNode, Root } from '../types/node.js';
import type { PendingInline } from './finalize.js';
import { finalizeLeaf } from './finalize.js';
import type { OpenBlock } from './open-block.js';
import { createOpenBlock } from './open-block.js';

export interface ParseBlocksOptions {
  /** 已按 (priority DESC, 注册顺序 ASC) 排序 */
  readonly rules: readonly BlockRule[];
  /** 已按 (priority DESC, 注册顺序 ASC) 排序 */
  readonly inlineRules: readonly InlineRule[];
  readonly delimiterRules: readonly DelimiterRule[];
  readonly inlinePostProcess: readonly InlinePostProcess[];
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  /**
   * 增量解析：只解析文档尾部时，尾部第一行的真实行号。
   * 行内规则与 `line === 1` 这类前置判断都依赖它，否则文档中部的 `---` 会被当成前置元数据。
   */
  readonly lineOffset?: number;
}

const EMPTY_LINE: LineInfo = {
  number: 1,
  start: 0,
  end: 0,
  eolLength: 0,
  text: '',
  indent: 0,
  nextNonSpace: 0,
  nextNonSpaceOffset: 0,
  blank: true,
};

/** 单行内的迭代上限：每次迭代要么开一个块、要么关一个块，都受嵌套上限约束 */
function maxLineIterations(maxNesting: number): number {
  return maxNesting * 2 + 64;
}

export function parseBlocks(src: string, options: ParseBlocksOptions): Root {
  return new BlockParser(src, options).parse();
}

class BlockParser {
  private readonly lines: LineInfo[];
  private readonly index: LineIndex;
  private readonly cursor: LineCursor;
  private readonly open: OpenBlock[] = [];
  private readonly flags = new Map<Node, { lastLineBlank: boolean }>();
  private readonly pendingInline: PendingInline[] = [];
  /** 空行紧跟在这些节点之后（列表松紧判定用），在节点关闭时并入 flags */
  private readonly blankAfter = new Set<Node>();
  private lineIdx = 0;
  private views: OpenBlockView[] = [];
  private viewsDepth = -1;
  /**
   * 块栈的变更计数。缓存的容器视图数组只在**栈内容变化**时才需要重建；
   * 单看 `open.length` 不够：同一行里"关掉一个再开一个"长度不变，
   * 却会把旧容器的视图交给规则（审计 M5）。
   */
  private viewsVersion = 0;
  private versionSeen = -1;
  /** 每次开/关块递增，用于检测规则空转 */
  private version = 0;
  /** 本行内新开启的块：它的 consume 首次调用针对的是开启行 */
  private openedThisLine: OpenBlock | null = null;

  constructor(
    private readonly src: string,
    private readonly opts: ParseBlocksOptions,
  ) {
    const lineOffset = opts.lineOffset ?? 0;
    const lines = splitLines(src);
    this.lines =
      lineOffset === 0
        ? lines
        : lines.map((line) => ({ ...line, number: line.number + lineOffset }));
    this.index = new LineIndex(this.lines);
    this.cursor = new LineCursor(this.lines[0] ?? EMPTY_LINE);
  }

  parse(): Root {
    const root = createNode('root', { children: [] }) as Root;
    this.open.push(
      createOpenBlock({
        node: root,
        isContainer: true,
        contentIndent: 0,
        survivesBlankLine: true,
        lastLineBlank: false,
        startOffset: 0,
        endOffset: this.src.length,
        lines: [],
        parentNode: null,
        canContain: null,
        cont: () => ({ kind: 'match' }),
        consume: null,
      }),
    );
    this.bumpViews();

    for (let i = 0; i < this.lines.length; i++) {
      this.lineIdx = i;
      this.processLine(this.lines[i]!);
    }
    this.closeFrom(1);
    this.runInline(root);
    root.position = {
      start: this.index.pointAt(0),
      end: this.index.pointAt(this.open[0]!.endOffset),
    };
    return root;
  }

  /** 块全部解析完成后统一做行内解析：引用定义可能出现在链接之后 */
  private runInline(root: Root): void {
    const config = {
      env: this.opts.env,
      options: this.opts.options,
      rules: this.opts.inlineRules,
      delimiterRules: this.opts.delimiterRules,
    };
    for (const entry of this.pendingInline) {
      const source = createInlineSource(this.src, entry.lines, this.index, entry.rewrite);
      entry.node.children = parseInline(source, config);
    }
    applyInlinePostProcesses(root, {
      env: this.opts.env,
      options: this.opts.options,
      postProcesses: this.opts.inlinePostProcess,
      pointAt: (offset: number) => this.index.pointAt(offset),
    });
    // 收尾断言：边界表挂了就必须被 parseInlineLater 取走，否则是插件实现错误
    assertRewritesConsumed();
  }

  private processLine(line: LineInfo): void {
    this.cursor.reset(line);
    this.openedThisLine = null;

    // ---- 阶段 A：容器延续 ----
    let failIndex = -1;
    for (let i = 0; i < this.open.length; i++) {
      const block = this.open[i]!;
      if (!block.isContainer || !block.cont) break;
      const result = block.cont(this.continueCtx(block));
      if (result.kind === 'fail') {
        failIndex = i;
        break;
      }
      this.applyConsumption(result.consumed);
      // 容器内容缩进（列）
      block.lastLineBlank = this.cursor.blankRest();
      if (result.kind === 'close') {
        // 结束行属于这个容器
        block.endOffset = line.end;
        this.closeFrom(i);
        break;
      }
    }

    // ---- 阶段 B：惰性延续 ----
    if (failIndex >= 0) {
      const tip = this.top();
      const outer = this.open[Math.max(failIndex - 1, 0)]!;
      if (tip.node.type === 'paragraph' && !line.blank && !this.startsNewBlock(outer)) {
        // 惰性行只取已匹配容器前缀之后的部分，并去掉前导空白
        tip.lines.push({ start: line.start + this.cursor.nextNonSpace(), end: line.end });
        for (const block of this.open) block.endOffset = line.end;
        return;
      }
      if (line.blank) {
        for (let i = failIndex; i < this.open.length; i++) {
          this.open[i]!.lastLineBlank = true;
        }
      }
      this.closeFrom(failIndex);
    }

    if (this.cursor.blankRest()) {
      this.handleBlankLine(line);
      return;
    }

    // ---- 阶段 C / D ----
    this.openNewBlocks(line);
    this.addText(line);

    // 仍然打开的容器都参与了本行
    for (const block of this.open) block.endOffset = line.end;
  }

  private handleBlankLine(line: LineInfo): void {
    const tip = this.top();
    // 段落遇到空行必须结束；只有代码块、HTML 块这类叶子块才继续吞空行
    if (!tip.isContainer && tip.consume && tip.node.type !== 'paragraph') {
      const result = tip.consume(this.consumeCtx(tip === this.openedThisLine));
      const belongs = result.kind === 'keep' || result.contentStart !== undefined;
      if (belongs) {
        tip.lines.push({
          start: result.contentStart ?? this.cursor.offset,
          end: result.contentEnd ?? line.end,
          pad: result.pad ?? 0,
        });
        tip.endOffset = line.end;
      }
      const ends = result.kind === 'close' || result.closeAfter === true;
      if (ends && this.open.length > 1) this.closeTip();
      return;
    }

    if (tip.node.type === 'paragraph' && this.open.length > 1) {
      this.blankAfter.add(tip.node);
      this.closeTip();
    }
    // 空行紧跟在某个已关闭的块之后：标记它，供列表松紧判定。
    // 只对「本层看到的就是空行」的容器生效。
    for (const block of this.open) {
      block.endOffset = line.end;
      if (!block.lastLineBlank) continue;
      const lastChild = (block.node as Partial<ParentNode>).children?.at(-1);
      if (lastChild) this.blankAfter.add(lastChild);
    }
  }

  private openNewBlocks(line: LineInfo): void {
    const limit = maxLineIterations(this.opts.options.maxNesting);
    for (let iterations = 0; ; iterations++) {
      if (iterations > limit) {
        throw new TokenizerStallError('单行内块开启次数过多');
      }
      const tip = this.top();
      // 只有段落这种叶子块允许被新块打断；代码块、HTML 块会吞掉后续所有行
      if (!tip.isContainer && tip.node.type !== 'paragraph') return;
      if (this.cursor.blankRest()) return;
      if (this.open.length > this.opts.options.maxNesting) {
        throw new NestingLimitError(`块嵌套超过上限 ${this.opts.options.maxNesting}`);
      }

      const beforeIndex = this.cursor.index;
      const beforeVersion = this.version;
      let started = false;
      for (const rule of this.candidates(tip)) {
        const scratch: Record<string, unknown> = {};
        const ctx = this.blockCtx(tip, scratch);
        if (rule.when && !rule.when(ctx)) continue;
        const start = rule.tryStart?.(ctx) ?? null;
        if (!start) continue;
        this.applyStart(start, ctx, line);
        started = true;
        break;
      }
      if (!started) return;
      if (this.cursor.index === beforeIndex && this.version === beforeVersion) {
        throw new TokenizerStallError('块级规则没有推进解析状态');
      }
    }
  }

  private addText(line: LineInfo): void {
    const limit = maxLineIterations(this.opts.options.maxNesting);
    for (let iterations = 0; !this.cursor.atEnd(); iterations++) {
      if (iterations > limit) {
        throw new TokenizerStallError('单行内文本追加次数过多');
      }
      const tip = this.top();
      if (tip.isContainer) {
        // 容器不接受段落时（例如列表），先关闭它再往外找
        if (tip.canContain && !tip.canContain('paragraph') && this.open.length > 1) {
          this.closeTip();
          continue;
        }
        this.openParagraph();
        continue;
      }
      if (!tip.consume) return;

      const beforeIndex = this.cursor.index;
      const beforeVersion = this.version;
      const result = tip.consume(this.consumeCtx(tip === this.openedThisLine));
      const belongs = result.kind === 'keep' || result.contentStart !== undefined;
      if (belongs) {
        tip.lines.push({
          start: result.contentStart ?? this.cursor.offset,
          end: result.contentEnd ?? line.end,
          pad: result.pad ?? 0,
        });
        tip.endOffset = line.end;
      }

      if (result.kind === 'keep') {
        tip.lastLineBlank = false;
        this.clearBlankMarks(this.open.length - 1);
        this.cursor.advanceChars(line.text.length);
        if (result.closeAfter === true && this.open.length > 1) this.closeTip();
        return;
      }
      if (this.open.length > 1) this.closeTip();
      if (result.consumedLine === true) {
        this.cursor.advanceChars(line.text.length);
        return;
      }
      if (this.cursor.index === beforeIndex && this.version === beforeVersion) {
        throw new TokenizerStallError('叶子块关闭后解析状态没有推进');
      }
      if (this.cursor.blankRest()) return;
      this.openNewBlocks(line);
    }
  }

  private applyStart(start: BlockStart, ctx: BlockRuleContext, line: LineInfo): void {
    if (start.mode === 'none') {
      if (this.open.length === 1) return;
      const block = this.closeTip();
      // 这一行已经被该规则用掉（例如 setext 下划线），不能再去匹配别的块起始
      this.cursor.advanceChars(line.text.length);
      const parent = block.parentNode;
      if (start.transformTip && parent) {
        const replacement = start.transformTip(block.node as ParentNode, ctx);
        const siblings = parent.children;
        const at = siblings.indexOf(block.node);
        if (at >= 0) {
          siblings[at] = replacement;
          replacement.position = {
            start: this.index.pointAt(block.startOffset),
            end: this.index.pointAt(line.end),
          };
          this.flags.set(replacement, { lastLineBlank: block.lastLineBlank });
          this.flags.delete(block.node);
          // 行内解析排队的是替换后的节点（setext 把段落提升为标题）
          for (const entry of this.pendingInline) {
            if (entry.node === block.node) entry.node = replacement;
          }
        }
      }
      return;
    }

    // 新块打断段落：先关闭段落，再把新块挂到外层容器上
    let tip = this.top();
    let takenStart: number | null = null;
    if (start.mode === 'container' && start.replacesTip !== undefined && this.open.length > 1) {
      // GFM 表格：表头行原本是段落的最后一行，交给新块
      const from = Math.max(tip.lines.length - start.replacesTip, 0);
      takenStart = tip.lines[from]?.start ?? null;
      tip.lines.splice(from);
      this.closeTip();
      tip = this.top();
    } else if (!tip.isContainer && this.open.length > 1) {
      this.closeTip();
      tip = this.top();
    }
    if (tip.canContain && !tip.canContain(start.node.type)) {
      if (this.open.length > 1) this.closeTip();
      return;
    }

    const startOffset = takenStart ?? this.cursor.offset;
    this.applyConsumption(start.consumed);

    const parent = tip.node as ParentNode;
    const block = createOpenBlock({
      node: start.node,
      isContainer: start.mode === 'container',
      contentIndent: start.mode === 'container' ? (start.contentIndent ?? 0) : 0,
      survivesBlankLine: start.mode === 'container' ? (start.survivesBlankLine ?? false) : false,
      lastLineBlank: false,
      startOffset,
      endOffset: line.end,
      lines: [],
      parentNode: parent,
      canContain: start.mode === 'container' ? (start.canContain ?? null) : null,
      cont: start.mode === 'container' ? start.continue : null,
      consume: start.mode === 'leaf' ? (start.consume ?? null) : null,
    });
    parent.children.push(start.node);
    this.clearBlankMarks(this.open.length - 1);
    this.open.push(block);
    this.bumpViews();
    this.version += 1;
    this.openedThisLine = block;
    if (start.selfClosing && this.open.length > 1) this.closeTip();
  }

  private openParagraph(): void {
    const tip = this.top();
    const parent = tip.node as ParentNode;
    const node = createNode('paragraph', { children: [] });
    const startOffset = this.cursor.offset;
    this.clearBlankMarks(this.open.length - 1);
    parent.children.push(node);
    this.open.push(
      createOpenBlock({
        node,
        isContainer: false,
        contentIndent: 0,
        survivesBlankLine: false,
        lastLineBlank: false,
        startOffset,
        endOffset: startOffset,
        lines: [],
        parentNode: parent,
        canContain: null,
        cont: null,
        consume: (ctx: ConsumeContext): ConsumeResult => ({
          kind: 'keep',
          // 段落各行的前导空白不计入内容
          contentStart: ctx.line.start + ctx.cursor.nextNonSpace(),
          contentEnd: ctx.line.end,
        }),
      }),
    );
    this.bumpViews();
    this.version += 1;
    this.openedThisLine = this.top();
  }

  /**
   * 惰性延续的判定：容器前缀失配后，如果本行在**外层容器**的上下文里能开启新块，
   * 就不是惰性延续。判定位置是已匹配前缀之后的当前游标；
   * 只有「能打断段落」的规则才参与判定（缩进代码块之类不能打断段落，
   * 因而不会破坏惰性延续），并且不套用段落限制——外层上下文里并没有打开的段落。
   */
  private startsNewBlock(outer: OpenBlock): boolean {
    for (const rule of this.opts.rules) {
      if (rule.requiresParagraph || !rule.interruptsParagraph) continue;
      if (!this.triggerMatches(rule)) continue;
      const ctx = this.blockCtx(outer, {});
      if (rule.when && !rule.when(ctx)) continue;
      if (rule.tryStart?.(ctx)) return true;
    }
    return false;
  }

  private candidates(tip: OpenBlock): BlockRule[] {
    const isParagraph = tip.node.type === 'paragraph';
    const result: BlockRule[] = [];
    for (const rule of this.opts.rules) {
      if (rule.requiresParagraph) {
        if (!isParagraph) continue;
      } else if (isParagraph && !rule.interruptsParagraph) {
        continue;
      }
      if (!this.triggerMatches(rule)) continue;
      result.push(rule);
    }
    return result;
  }

  private triggerMatches(rule: BlockRule): boolean {
    if (!rule.trigger) return true;
    const char = this.cursor.charAt(this.cursor.nextNonSpace() - this.cursor.index);
    return char !== '' && rule.trigger.includes(char);
  }

  private applyConsumption(consumed: Consumption | undefined): void {
    if (!consumed) return;
    if (consumed.columns) this.cursor.advanceColumns(consumed.columns);
    if (consumed.chars) this.cursor.advanceChars(consumed.chars);
    if (consumed.columnsAfter) this.cursor.advanceColumns(consumed.columnsAfter);
  }

  private top(): OpenBlock {
    return this.open[this.open.length - 1]!;
  }

  private closeTip(): OpenBlock {
    const block = this.open.pop()!;
    this.bumpViews();
    this.version += 1;
    this.finalize(block);
    // 子块的源码区间必须并进父块，否则父块 end 会小于子节点（位置契约要求子 ⊆ 父）
    const parent = this.open[this.open.length - 1];
    if (parent !== undefined && block.endOffset > parent.endOffset) {
      parent.endOffset = block.endOffset;
    }
    return block;
  }

  private closeFrom(index: number): void {
    while (this.open.length > Math.max(index, 1)) this.closeTip();
  }

  private finalize(block: OpenBlock): void {
    const node = block.node;
    const keep = finalizeLeaf(
      {
        src: this.src,
        index: this.index,
        env: this.opts.env,
        options: this.opts.options,
        inlineRules: this.opts.inlineRules,
        delimiterRules: this.opts.delimiterRules,
        pendingInline: this.pendingInline,
      },
      block,
    );
    if (!keep && block.parentNode) {
      const siblings = block.parentNode.children;
      const at = siblings.indexOf(node);
      if (at >= 0) siblings.splice(at, 1);
      return;
    }
    node.position = {
      start: this.index.pointAt(block.startOffset),
      end: this.index.pointAt(block.endOffset),
    };
    this.flags.set(node, { lastLineBlank: block.lastLineBlank });
    if (node.type === 'list') {
      (node as List).tight = computeTight(node as List, this);
    }
  }

  /** 节点的最后一行是否为空行：关闭时记录的标志，或之后被空行紧跟 */
  isLastLineBlank(node: Node): boolean {
    return this.flags.get(node)?.lastLineBlank === true || this.blankAfter.has(node);
  }

  /**
   * 某个块收到了新内容：它自己以及所有祖先的「后面跟着空行」标记作废。
   * 空行只有在块之后确实没有再收到内容时，才说明它把两个兄弟块隔开了。
   */
  private clearBlankMarks(upToIndex: number): void {
    for (let i = 0; i <= upToIndex && i < this.open.length; i++) {
      this.blankAfter.delete(this.open[i]!.node);
    }
  }

  private blockCtx(tip: OpenBlock, scratch: Record<string, unknown>): BlockRuleContext {
    return {
      src: this.src,
      line: this.cursor.line,
      cursor: this.cursor,
      tip: tip.view,
      containers: this.currentViews(),
      env: this.opts.env,
      options: this.opts.options,
      diagnostics: this.opts.env.diagnostics,
      scratch,
      createNode,
      pointAt: (offset: number) => this.index.pointAt(offset),
      peekLine: () => this.lines[this.lineIdx + 1] ?? null,
      parseInlineLater: (node: ParentNode, lines: readonly RawLine[]) => {
        // 改写过的行把边界表随条目一起入队；没改写过的就是普通线性映射
        this.pendingInline.push({ node, lines, rewrite: takeLineRewrite(node) });
      },
    };
  }

  private continueCtx(block: OpenBlock): ContinueContext {
    return {
      line: this.cursor.line,
      cursor: this.cursor,
      env: this.opts.env,
      options: this.opts.options,
      tip: block.view,
    };
  }

  private consumeCtx(first: boolean): ConsumeContext {
    return {
      line: this.cursor.line,
      cursor: this.cursor,
      env: this.opts.env,
      options: this.opts.options,
      first,
    };
  }

  private bumpViews(): void {
    this.viewsVersion += 1;
  }

  private currentViews(): readonly OpenBlockView[] {
    if (this.viewsVersion !== this.versionSeen || this.viewsDepth !== this.open.length) {
      this.views = this.open.map((block) => block.view);
      this.viewsDepth = this.open.length;
      this.versionSeen = this.viewsVersion;
    }
    return this.views;
  }
}

function computeTight(list: List, parser: BlockParser): boolean {
  const items = list.children;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (parser.isLastLineBlank(item) && i < items.length - 1) return false;
    const blocks = (item as ParentNode).children ?? [];
    for (let j = 0; j < blocks.length; j++) {
      if (parser.isLastLineBlank(blocks[j]!) && j < blocks.length - 1) return false;
    }
  }
  return true;
}
