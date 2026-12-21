import type { CodeBlock, LiteralNode, Plugin, RendererMap, Transform } from '@mdleaf/core';
import { visit } from '@mdleaf/core';

export interface MermaidNode extends LiteralNode {
  readonly type: 'mermaid';
}

export interface MermaidOptions {
  /** 识别的代码围栏语言，默认 `['mermaid']` */
  languages?: readonly string[];
  /** 输出标签，默认 `pre` */
  tag?: string;
  /** 类名，默认取语言名 */
  className?: string;
  /** 附加属性（受消毒策略约束，插件会自动放行这些名字） */
  attributes?: Record<string, string>;
}

/**
 * ```mermaid 代码块 → 图表节点。
 * 内核不做渲染，只把它变成带 `class="mermaid"` 的元素，
 * 页面里引入 mermaid.js（`mermaid.run()`）即可出图；
 * 想接服务端渲染就覆盖 `mermaid` 这个节点类型的渲染器。
 */
export function mermaid(options: MermaidOptions = {}): Plugin {
  const languages = new Set(options.languages ?? ['mermaid']);
  const tag = options.tag ?? 'pre';

  const transform: Transform = (tree) => {
    visit(tree, (node, parent, index) => {
      if (parent === null || node.type !== 'codeBlock') return;
      const block = node as CodeBlock;
      const language = block.info.split(/\s+/u)[0]?.toLowerCase() ?? '';
      if (!languages.has(language)) return;
      const replaced: MermaidNode = {
        type: 'mermaid',
        position: block.position,
        value: block.value,
        data: {
          hProperties: {
            class: options.className ?? language,
            ...options.attributes,
          },
        },
      };
      parent.children[index] = replaced;
    });
  };

  const renderers: RendererMap = {
    mermaid: (node, ctx) =>
      `<${tag}${ctx.attrs(node, tag)}>${ctx.escape((node as MermaidNode).value)}</${tag}>\n`,
  };

  return {
    name: 'mermaid',
    transforms: [transform],
    renderers,
    sanitize: {
      attributes: { [tag]: Object.keys(options.attributes ?? {}) },
    },
  };
}
