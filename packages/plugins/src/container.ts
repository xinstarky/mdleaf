import type { BlockRule, ParentNode, Plugin, RendererMap } from '@mdleaf/core';
import { PRIORITY } from '@mdleaf/core';

export interface ContainerNode extends ParentNode {
  readonly type: 'container';
  /** `:::note` 的类型名 */
  kind: string;
  /** `:::note 标题` 里类型名之后的文字，无标题时为空串 */
  title: string;
}

export interface ContainerOptions {
  /** 允许的类型；省略表示任意类型都识别为容器 */
  kinds?: readonly string[];
  /** 容器类名前缀，默认 `admonition` */
  className?: string;
  /** 标题段落的类名；`null` 表示不单独输出标题段落，默认 `admonition-title` */
  titleClassName?: string | null;
  /** 渲染用的标签名，默认 `div` */
  tag?: string;
}

const FENCE = ':::';

/** `:::note 标题` 起始行 → 类型名 + 标题；不是容器起始行时返回 null */
function parseOpen(line: string, kinds: readonly string[] | undefined): [string, string] | null {
  const body = line.slice(FENCE.length);
  const match = /^([^\s]+)([\s\S]*)$/.exec(body);
  if (match === null) return null;
  const kind = match[1];
  if (kind === undefined || kind.startsWith(FENCE)) return null;
  if (kinds !== undefined && !kinds.includes(kind)) return null;
  return [kind, match[2]?.trim() ?? ''];
}

function containerRule(options: ContainerOptions): BlockRule {
  const kinds = options.kinds;
  return {
    name: 'container',
    priority: PRIORITY.PLUGIN_BLOCK,
    trigger: ':',
    interruptsParagraph: true,
    when: (ctx) =>
      ctx.cursor.indent() <= 3 &&
      ctx.cursor.rest().startsWith(FENCE, ctx.cursor.nextNonSpace() - ctx.cursor.index),
    tryStart(ctx) {
      const cursor = ctx.cursor;
      const base = cursor.nextNonSpace() - cursor.index;
      const rest = cursor.rest();
      const parsed = parseOpen(rest.slice(base), kinds);
      if (parsed === null) return null;

      const node = ctx.createNode('container', {
        kind: parsed[0],
        title: parsed[1],
        children: [],
      }) as ContainerNode;

      return {
        mode: 'container',
        node,
        consumed: { chars: rest.length },
        continue(continueCtx) {
          const cur = continueCtx.cursor;
          const line = cur.rest();
          const at = cur.nextNonSpace() - cur.index;
          if (line.startsWith(FENCE, at) && line.slice(at + FENCE.length).trim() === '') {
            return { kind: 'close', consumed: { chars: line.length } };
          }
          return { kind: 'match' };
        },
      };
    },
  };
}

const renderers = (options: ContainerOptions): RendererMap => {
  const className = options.className ?? 'admonition';
  const titleClassName =
    options.titleClassName === null ? null : (options.titleClassName ?? 'admonition-title');
  const tag = options.tag ?? 'div';

  return {
    container: (node, ctx) => {
      const container = node as ContainerNode;
      const classes = [className, container.kind]
        .filter((c) => c !== '')
        .map(ctx.escape)
        .join(' ');
      const title =
        container.title !== '' && titleClassName !== null
          ? `<p class="${ctx.escape(titleClassName)}">${ctx.escape(container.title)}</p>\n`
          : '';
      return `<${tag} class="${classes}"${ctx.attrs(node, tag)}>\n${title}${ctx.renderChildren(container as ParentNode)}</${tag}>\n`;
    },
  };
};

/**
 * `:::note 标题` 容器块（Docusaurus / VuePress 风格的提示块）。
 * 嵌套容器与容器内的任意块级语法都照常解析；未闭合的容器一直开到文档末尾。
 */
export function container(options: ContainerOptions = {}): Plugin {
  return {
    name: 'container',
    blockRules: [containerRule(options)],
    renderers: renderers(options),
  };
}
