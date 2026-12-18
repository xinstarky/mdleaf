import { MissingRendererError, NestingLimitError } from '../errors.js';
import { encodeHref } from '../inline/url.js';
import type { RenderContext, RendererMap, ResolvedOptions } from '../plugin/types.js';
import type { SanitizePolicy } from '../sanitize/policy.js';
import { isAttributeAllowed } from '../sanitize/policy.js';
import { isSrcsetAttribute, isUrlAttribute, sanitizeSrcset, sanitizeUrl } from '../sanitize/url.js';
import type {
  CodeBlock,
  Heading,
  HtmlBlock,
  Image,
  Link,
  List,
  ListItem,
  LiteralNode,
  Node,
  ParentNode,
  Root,
} from '../types/node.js';
import { escapeHtml } from './escape.js';

export const BUILTIN_RENDERERS: RendererMap = {
  root: (node, ctx) => ctx.renderChildren(node as ParentNode),

  paragraph: (node, ctx) => {
    const inner = ctx.renderChildren(node as ParentNode);
    return ctx.tight ? inner : `<p${ctx.attrs(node, 'p')}>${inner}</p>\n`;
  },

  heading: (node, ctx) => {
    const heading = node as Heading;
    const tag = `h${heading.depth}`;
    return `<${tag}${ctx.attrs(node, tag)}>${ctx.renderChildren(heading)}</${tag}>\n`;
  },

  thematicBreak: (node, ctx) => `<hr${ctx.attrs(node, 'hr')} />\n`,

  codeBlock: (node, ctx) => {
    const block = node as CodeBlock;
    const language = block.info.split(/\s+/)[0] ?? '';
    const className = language === '' ? '' : ` class="language-${ctx.escape(language)}"`;
    return `<pre${ctx.attrs(node, 'pre')}><code${className}>${ctx.escape(block.value)}</code></pre>\n`;
  },

  htmlBlock: (node, ctx) => ctx.rawHtml((node as HtmlBlock).value),

  blockquote: (node, ctx) =>
    `<blockquote${ctx.attrs(node, 'blockquote')}>\n${ctx.renderChildren(node as ParentNode, false)}</blockquote>\n`,

  list: (node, ctx) => {
    const list = node as List;
    const tag = list.ordered ? 'ol' : 'ul';
    const start =
      list.ordered && list.start !== null && list.start !== 1 ? ` start="${list.start}"` : '';
    return `<${tag}${start}${ctx.attrs(node, tag)}>\n${ctx.renderChildren(list, list.tight)}</${tag}>\n`;
  },

  listItem: (node, ctx) => {
    const item = node as ListItem;
    const attrs = ctx.attrs(node, 'li');
    const box =
      item.checked === true
        ? '<input type="checkbox" checked disabled />'
        : item.checked === false
          ? '<input type="checkbox" disabled />'
          : '';
    if (item.children.length === 0) return `<li${attrs}>${box}</li>\n`;

    const tightFirst = ctx.tight && item.children[0]?.type === 'paragraph';
    let inner = '';
    for (let i = 0; i < item.children.length; i++) {
      const rendered = ctx.renderNode(item.children[i]!);
      inner += rendered;
      // 紧凑段落不输出换行，但后面还有兄弟块时需要补一个分隔
      if (i < item.children.length - 1 && !rendered.endsWith('\n')) inner += '\n';
    }

    if (box === '') return `<li${attrs}>${tightFirst ? '' : '\n'}${inner}</li>\n`;
    // 紧凑项里复选框跟内容同行；松散项里独占一行，紧跟 <li>
    if (tightFirst) return `<li${attrs}>${box} ${inner}</li>\n`;
    return `<li${attrs}>\n${box}\n${inner}</li>\n`;
  },

  linkRefDefinition: () => '',

  text: (node, ctx) => ctx.escape((node as LiteralNode).value),

  codeSpan: (node, ctx) =>
    `<code${ctx.attrs(node, 'code')}>${ctx.escape((node as LiteralNode).value)}</code>`,

  hardBreak: () => '<br />\n',

  softBreak: () => '\n',

  emphasis: (node, ctx) =>
    `<em${ctx.attrs(node, 'em')}>${ctx.renderChildren(node as ParentNode)}</em>`,

  strong: (node, ctx) =>
    `<strong${ctx.attrs(node, 'strong')}>${ctx.renderChildren(node as ParentNode)}</strong>`,

  link: (node, ctx) => {
    const link = node as Link;
    const destination = ctx.sanitizeUrl(link.destination);
    const href =
      destination === null || link.data?.urlBlocked === true
        ? ''
        : ` href="${encodeHref(destination)}"`;
    const title = link.title === '' ? '' : ` title="${ctx.escape(link.title)}"`;
    return `<a${href}${title}${ctx.attrs(node, 'a')}>${ctx.renderChildren(link)}</a>`;
  },

  image: (node, ctx) => {
    const image = node as Image;
    const destination = ctx.sanitizeUrl(image.destination);
    const src =
      destination === null || image.data?.urlBlocked === true
        ? ''
        : ` src="${encodeHref(destination)}"`;
    const title = image.title === '' ? '' : ` title="${ctx.escape(image.title)}"`;
    return `<img${src} alt="${ctx.escape(image.alt)}"${title}${ctx.attrs(node, 'img')} />`;
  },

  htmlInline: (node, ctx) => ctx.rawHtml((node as LiteralNode).value),
};

export function renderTree(root: Root, renderers: RendererMap, options: ResolvedOptions): string {
  try {
    return new HtmlRenderer(renderers, options).renderRoot(root);
  } catch (error) {
    // 兜底转换：每层节点实际消耗的栈帧数取决于渲染器实现（插件渲染器可能更重），
    // 固定的深度上限只能给概率性的余量。实测「手工构造 2040 层 emphasis 直接渲染」
    // 会先跑爆栈、来不及触达 2048 的判定，所以在入口把栈溢出翻译成 MdError 家族的
    // NestingLimitError——上层（编辑器 describeRenderError）才能识别并降级提示。
    // 只认栈溢出这一种 RangeError，其它 RangeError 原样抛出，不掩盖真实 bug。
    if (error instanceof RangeError && /maximum call stack size exceeded/iu.test(error.message)) {
      throw new NestingLimitError('渲染递归超过 JavaScript 调用栈上限：文档嵌套过深，已停止渲染', {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * 渲染递归的节点深度上限（审计 H1）。
 *
 * `maxNesting` 只约束块级容器；行内结构（嵌套强调、嵌套链接）不受它管，
 * 于是 `**`×4000 这类输入会在 `renderNode` 的递归里把 JS 栈跑爆，
 * 抛出来的是 `RangeError: Maximum call stack size exceeded`——不属于 `MdError` 家族，
 * 上层（编辑器 `describeRenderError`）无法识别，也无法给用户一句能懂的提示。
 *
 * 上限取值依据本轮实测（vitest / src 口径）：节点深度 ~4000 仍可正常渲染，
 * ~5000 起真实爆栈。所以默认 2048（≈ 默认 maxNesting 512 的四倍，也是实测崩溃点的
 * 一半以下），并允许随 `maxNesting` 放大、硬夹 3000，保证任何配置都在崩溃点之下。
 * 这个护栏只把「已经会崩」的输入换成可识别的错误，合法文档（含 500 层引用、
 * 300 层强调）深度远低于它，CommonMark 652 例与 GFM 语料的最大深度都在几十以内。
 */
function renderDepthLimit(maxNesting: number): number {
  return Math.min(Math.max(maxNesting * 4, 2048), 3000);
}

class HtmlRenderer implements RenderContext {
  tight = false;
  readonly options: ResolvedOptions;
  private readonly renderers: RendererMap;
  private readonly depthLimit: number;
  private depth = 0;

  constructor(renderers: RendererMap, options: ResolvedOptions) {
    this.renderers = renderers;
    this.options = options;
    this.depthLimit = renderDepthLimit(options.maxNesting);
  }

  get policy(): SanitizePolicy | null {
    return this.options.policy;
  }

  attrs(node: Node, tag: string): string {
    const properties = node.data?.hProperties;
    if (!properties) return '';
    const policy = this.options.policy;
    let out = '';
    for (const [name, value] of Object.entries(properties)) {
      if (value === null || value === undefined || value === false) continue;
      if (policy !== null && !isAttributeAllowed(policy, tag, name)) continue;
      const text = value === true ? '' : String(value);
      // 第二层防线：即使插件绕过 AST 消毒直接改写节点，URL 属性仍需通过协议白名单
      if (policy !== null && value !== true) {
        if (isUrlAttribute(name) && sanitizeUrl(text, policy) === null) continue;
        if (isSrcsetAttribute(name) && sanitizeSrcset(text, policy) === null) continue;
      }
      out += ` ${name}="${escapeHtml(text)}"`;
    }
    return out;
  }

  renderChildren(node: ParentNode, tight?: boolean): string {
    const previous = this.tight;
    if (tight !== undefined) this.tight = tight;
    let out = '';
    for (const child of node.children) out += this.renderNode(child);
    this.tight = previous;
    return out;
  }

  escape(text: string): string {
    return escapeHtml(text);
  }

  sanitizeUrl(url: string): string | null {
    const policy = this.options.policy;
    return policy === null ? url : sanitizeUrl(url, policy);
  }

  rawHtml(value: string): string {
    return this.options.html === 'allow' ? value : escapeHtml(value);
  }

  renderRoot(root: Root): string {
    return this.renderNode(root);
  }

  renderNode(node: Node): string {
    this.depth += 1;
    try {
      if (this.depth > this.depthLimit) {
        throw new NestingLimitError(
          `渲染深度超过上限 ${String(this.depthLimit)}（当前节点 ${node.type}）：文档的嵌套过深，` +
            '已停止渲染以避免调用栈溢出',
        );
      }
      const renderer = this.renderers[node.type];
      if (!renderer) {
        throw new MissingRendererError(`没有为节点类型 ${node.type} 注册渲染器`);
      }
      return renderer(node, this);
    } finally {
      this.depth -= 1;
    }
  }
}
