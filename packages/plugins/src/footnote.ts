import type {
  BlockRule,
  InlineRule,
  Node,
  ParentNode,
  ParseEnv,
  Plugin,
  RawLine,
  RendererMap,
  Root,
} from '@mdleaf/core';
// encodeHref：内核渲染 href 用的同一套安全集，脚注锚点必须复用它（审计 A12）
import { encodeHref, PRIORITY, visit } from '@mdleaf/core';

export interface FootnoteRefNode extends Node {
  readonly type: 'footnoteRef';
  label: string;
  number: number;
  /**
   * 本次引用专属的元素 id（审计 A12）。
   * 同一条脚注被引用多次时，上游按出现序号区分：第一次 `fnref-<label>`，
   * 之后依次 `fnref-<label>-2`、`-3`……否则文档里会出现重复 id，
   * 反向链接永远只能跳回第一次引用处。
   */
  refId?: string;
}

/** 定义侧的一条反向链接目标（只服务本文件的节点形状，不进公共导出面） */
interface FootnoteBackRef {
  /** 引用节点的 id，用于 href */
  id: string;
  /** `data` 里的编号，形如 `1` / `1-2` / `1-3` */
  idx: string;
}

export interface FootnoteDefinitionNode extends ParentNode {
  readonly type: 'footnoteDefinition';
  label: string;
  number: number;
  /** 该定义被引用的全部位置，按出现顺序（多条引用 → 多个回链） */
  backRefs?: FootnoteBackRef[];
}

export interface FootnotesNode extends ParentNode {
  readonly type: 'footnotes';
}

type FootnoteDefs = Map<string, FootnoteDefinitionNode>;

export interface FootnoteOptions {
  /** 小节标题，默认 `脚注`；空串表示不输出 */
  title?: string;
  /** 小节类名，默认 `footnotes` */
  className?: string;
  /** 反向引用字符，默认 `↩` */
  backRef?: string;
  /** 标题标签，默认 `h2` */
  titleTag?: string;
}

const OPEN = '[^';
const KEY = 'footnoteDefs';

function defsOf(env: ParseEnv): FootnoteDefs {
  const existing = env[KEY];
  if (existing instanceof Map) return existing as FootnoteDefs;
  const created: FootnoteDefs = new Map();
  env[KEY] = created;
  return created;
}

/** 从 `pos` 起读一个 `[^label]`；形状不合法返回 null */
function readLabel(text: string, pos: number): { label: string; end: number } | null {
  if (!text.startsWith(OPEN, pos)) return null;
  const close = text.indexOf(']', pos + OPEN.length);
  if (close < 0) return null;
  const label = text.slice(pos + OPEN.length, close);
  if (!/^\S+$/u.test(label)) return null;
  return { label, end: close + 1 };
}

/**
 * `[^label]: 定义`。冒号之后到行尾，加上后续缩进 4 列的行，都属于这条定义。
 * 定义内容做行内解析后直接作为子节点（不再套一层 paragraph）。
 */
function definitionRule(): BlockRule {
  return {
    name: 'footnote-definition',
    priority: PRIORITY.PLUGIN_BLOCK,
    trigger: '[',
    interruptsParagraph: true,
    tryStart(ctx) {
      const cursor = ctx.cursor;
      if (cursor.indent() > 3) return null;
      const rest = cursor.rest();
      const at = cursor.nextNonSpace() - cursor.index;
      const parsed = readLabel(rest, at);
      if (parsed === null || rest.charAt(parsed.end) !== ':') return null;
      if (rest.slice(parsed.end + 1).trim() === '') return null;

      const defs = defsOf(ctx.env);
      if (defs.has(parsed.label)) return null;

      const body = rest.slice(parsed.end + 1);
      const contentStart = cursor.offset + parsed.end + 1 + (body.length - body.trimStart().length);

      const node = ctx.createNode('footnoteDefinition', {
        label: parsed.label,
        number: 0,
        children: [],
      }) as FootnoteDefinitionNode;

      const lines: RawLine[] = [{ start: contentStart, end: cursor.line.end }];
      ctx.parseInlineLater(node, lines);
      defs.set(parsed.label, node);

      return {
        mode: 'leaf',
        node,
        consumed: { chars: rest.length },
        consume(consumeCtx) {
          const line = consumeCtx.line;
          if (consumeCtx.first) {
            return { kind: 'keep', contentStart, contentEnd: line.end };
          }
          if (line.blank || consumeCtx.cursor.indent() < 4) return { kind: 'close' };
          const sliced = consumeCtx.cursor.sliceAfterColumns(4);
          lines.push({ start: sliced.offset, end: line.end, pad: sliced.pad });
          return {
            kind: 'keep',
            contentStart: sliced.offset,
            contentEnd: line.end,
            pad: sliced.pad,
          };
        },
      };
    },
  };
}

/** `!` 与 `[` 的码元；核心在 `![` 处是一次性吃掉两个字符 */
const CODE_BANG = 33;
const CODE_OPEN_BRACKET = 91;

/**
 * `[^label]`：没有对应定义时不匹配，交回普通链接与文本语法。
 *
 * 触发字符集写成 `'[!'` 而不是单独的 `'['`：核心的 `parse-inline.ts` 在扫到 `!` 且下一个
 * 字符是 `[` 时，会把 `![` **两个字符一起**推进括号栈当作图片起始，
 * 于是只挂在 `'['` 上的本规则永远等不到 `![^1]` 里的那个 `[`——
 * `text![^1]` 会整条按字面输出，这是字符归属冲突而不是「脚注不支持感叹号前缀」。
 *
 * 修法留在插件侧（不动核心）：规则先在 `!` 上认领**只属于 `!` 的那一个字符**
 * （`consumed: 1`，不消耗 `[`），下一轮内核走到 `[` 时照常派发本规则处理 `[^1]`。
 * 前提是这个 `![` 后面确实跟着一个已定义的 `[^label]`；否则返回 null，
 * 普通图片 `![alt](u.png)` 完全按原路径解析（`readLabel` 要求 `[^` 开头，
 * `![alt]` 形状不合，天然不会被误认）。
 */
function referenceRule(): InlineRule {
  return {
    name: 'footnote-ref',
    priority: PRIORITY.PLUGIN_INLINE,
    trigger: '[!',
    try(ctx) {
      if (ctx.text.charCodeAt(ctx.pos) === CODE_BANG) {
        if (ctx.text.charCodeAt(ctx.pos + 1) !== CODE_OPEN_BRACKET) return null;
        const parsed = readLabel(ctx.text, ctx.pos + 1);
        if (parsed === null) return null;
        if (!defsOf(ctx.env).has(parsed.label)) return null;
        // 只认领 `!`；`[^label]` 留给下一次在 `[` 上的派发
        return { text: '!', consumed: 1 };
      }
      const parsed = readLabel(ctx.text, ctx.pos);
      if (parsed === null) return null;
      if (!defsOf(ctx.env).has(parsed.label)) return null;
      return {
        node: ctx.createNode('footnoteRef', { label: parsed.label, number: 0 }),
        consumed: parsed.end - ctx.pos,
      };
    },
  };
}

/**
 * 生成用于渲染的新树：去掉定义节点原位副本，其余节点共享（只复制包含定义的容器路径）。
 * 不能原地修改传入的解析树——它被增量缓存持有，下一轮还要从保留区恢复定义表；
 * 原地 `stripDefinitions` + `defs.clear()` 会让后续增量解析永远退回全量。
 */
function withoutDefinitions(node: Node, defs: ReadonlySet<FootnoteDefinitionNode>): Node | null {
  if (defs.has(node as FootnoteDefinitionNode)) return null;
  const children = (node as Partial<ParentNode>).children;
  if (!Array.isArray(children)) return node;
  let changed = false;
  const nextChildren: Node[] = [];
  for (const child of children) {
    const next = withoutDefinitions(child, defs);
    if (next !== child) changed = true;
    if (next !== null) nextChildren.push(next);
  }
  if (!changed) return node;
  return {
    ...(node as unknown as Record<string, unknown>),
    children: nextChildren,
  } as unknown as Node;
}

/**
 * 脚注：定义写在文档任意位置，`[^label]` 在正文里引用。
 * 编号按引用出现的顺序，未被引用的定义排在最后。
 * 每条定义渲染成一个段落（缩进续行接在同一段），不支持多段落定义。
 */
export function footnote(options: FootnoteOptions = {}): Plugin {
  const title = options.title ?? '脚注';
  const className = options.className ?? 'footnotes';
  const backRef = options.backRef ?? '↩';
  const titleTag = options.titleTag ?? 'h2';

  const renderers: RendererMap = {
    footnoteRef: (node) => {
      const ref = node as FootnoteRefNode;
      // 锚点用 encodeHref 而不是 escape：label 里可能有 `"`、`>`、`<`、非 ASCII，
      // HTML 转义会得到 `#fn-&quot;…` 这种引用不到的 id，上游是百分号编码（#25）。
      const anchor = encodeHref(ref.label);
      const id = ref.refId ?? `fnref-${anchor}`;
      return `<sup class="footnote-ref" id="${id}"><a href="#fn-${anchor}">${ref.number}</a></sup>`;
    },
    footnoteDefinition: (node, ctx) => {
      const def = node as FootnoteDefinitionNode;
      const anchor = encodeHref(def.label);
      const refs = def.backRefs ?? [{ id: `fnref-${anchor}`, idx: String(def.number) }];
      const back = refs
        .map(
          (entry, index) =>
            `<a href="#${entry.id}" class="footnote-backref">${ctx.escape(backRef)}${
              index === 0 ? '' : `<sup class="footnote-ref">${index + 1}</sup>`
            }</a>`,
        )
        .join(' ');
      return `<li id="fn-${anchor}"${ctx.attrs(node, 'li')}>${ctx.renderChildren(def)}${back}</li>\n`;
    },
    footnotes: (node, ctx) => {
      const section = node as FootnotesNode;
      if (section.children.length === 0) return '';
      const heading = title === '' ? '' : `<${titleTag}>${ctx.escape(title)}</${titleTag}>\n`;
      return `<section class="${ctx.escape(className)}"${ctx.attrs(node, 'section')}>\n${heading}<hr />\n<ol>\n${ctx.renderChildren(section)}</ol>\n</section>\n`;
    },
  };

  return {
    name: 'footnote',
    blockRules: [definitionRule()],
    inlineRules: [referenceRule()],
    renderers,
    incrementalKeys: [KEY],
    /**
     * 增量解析时保留区的定义块不会再走块级规则，
     * 这里按保留区子树把定义表重建起来，正文里的 `[^label]` 才知道标签存在。
     */
    restoreEnv(env: ParseEnv, kept: Root) {
      const defs = defsOf(env);
      visit(kept, (node) => {
        if (node.type === 'footnoteDefinition') {
          const def = node as FootnoteDefinitionNode;
          defs.set(def.label, def);
        }
      });
    },
    transforms: [
      (tree, transformCtx) => {
        const defs = defsOf(transformCtx.env);
        if (defs.size === 0) return;

        const ordered: FootnoteDefinitionNode[] = [];
        visit(tree, (node) => {
          if (node.type !== 'footnoteRef') return;
          const def = defs.get((node as FootnoteRefNode).label);
          if (def !== undefined && !ordered.includes(def)) ordered.push(def);
        });
        for (const def of defs.values()) {
          if (!ordered.includes(def)) ordered.push(def);
        }
        ordered.forEach((def, index) => {
          def.number = index + 1;
          // 幂等前提（S6 H2）：同一棵树可能被再次 transform，回链列表必须先清空再重建，
          // 不能往上追加——否则多次引用会翻倍出重复回链。
          def.backRefs = [];
        });
        // 同一条脚注的多次引用要各自有唯一 id，定义侧按出现顺序回链（审计 A12）。
        // 与上游 #24 一致：第一次 `fnref-<label>`，之后 `-2`、`-3`。
        const occurrences = new Map<string, number>();
        visit(tree, (node) => {
          if (node.type !== 'footnoteRef') return;
          const ref = node as FootnoteRefNode;
          const def = defs.get(ref.label);
          ref.number = def?.number ?? 0;
          const seen = (occurrences.get(ref.label) ?? 0) + 1;
          occurrences.set(ref.label, seen);
          const anchor = encodeHref(ref.label);
          ref.refId = seen === 1 ? `fnref-${anchor}` : `fnref-${anchor}-${String(seen)}`;
          if (def !== undefined) {
            def.backRefs?.push({
              id: ref.refId,
              idx: seen === 1 ? String(def.number) : `${String(def.number)}-${String(seen)}`,
            });
          }
        });

        // 返回一棵新的渲染树：去掉定义节点原位副本、把定义挂到末尾合成小节；
        // 原解析树保持完整（保留定义表与节点），供下一轮增量解析复用。
        const rendered = withoutDefinitions(tree, new Set(defs.values()));
        if (rendered === null) return;
        // 合成的脚注小节没有自己的源码范围：给它一个文档末尾的**零宽落点**，
        // 并标记 data.synthetic，让 validateTree 对这段合成子树豁免包含性/排序检查
        // （里面的定义仍保留真实源码区间，供点击定位使用）。
        const end = tree.position.end;
        const section: FootnotesNode = {
          type: 'footnotes',
          position: { start: { ...end }, end: { ...end } },
          data: { synthetic: true },
          children: ordered,
        };
        (rendered as Root).children.push(section as unknown as Node);
        return rendered as Root;
      },
    ],
  };
}
