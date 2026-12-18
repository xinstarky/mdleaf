import { visit } from '../ast/visit.js';
import type { Image, Link, Node } from '../types/node.js';
import type { SanitizePolicy } from './policy.js';
import { isSrcsetAttribute, isUrlAttribute, sanitizeSrcset, sanitizeUrl } from './url.js';

const ATTRIBUTE_NAME = /^[a-zA-Z_:][-a-zA-Z0-9_.:]*$/;
const EVENT_HANDLER = /^on[a-z]/i;

/** 内核节点的渲染标签；插件自定义节点不在其中（内核不知道它会渲染成什么） */
const CORE_TAGS: Record<string, string[]> = {
  paragraph: ['p'],
  heading: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  blockquote: ['blockquote'],
  list: ['ul', 'ol'],
  listItem: ['li'],
  codeBlock: ['pre', 'code'],
  thematicBreak: ['hr'],
  link: ['a'],
  image: ['img'],
  emphasis: ['em'],
  strong: ['strong'],
  delete: ['del'],
  codeSpan: ['code'],
};

function allowedNames(policy: SanitizePolicy, tags: readonly string[]): Set<string> {
  const names = new Set<string>();
  const global = policy.allowedAttributes.get('*');
  if (global) for (const name of global) names.add(name);
  for (const tag of tags) {
    const set = policy.allowedAttributes.get(tag);
    if (set) for (const name of set) names.add(name);
  }
  return names;
}

/**
 * AST 层消毒：把危险目标与非法属性在渲染之前就清掉，
 * 让下游消费者（编辑器、其他渲染器、插件）看到的已经是安全数据。
 *
 * 对内核已知节点按标签白名单收紧；对插件自定义节点只做「名称格式 + 事件处理属性」
 * 两道底线检查——它的目标标签由插件的渲染器决定，那层还有一次按标签的过滤。
 */
export function sanitizeAst(tree: Node, policy: SanitizePolicy): void {
  visit(tree, (node) => {
    if (node.type === 'link' || node.type === 'image') {
      const target = node as Link | Image;
      if (sanitizeUrl(target.destination, policy) === null) {
        target.destination = '';
        // 渲染器据此省略 href/src，与「作者写了空目标」区分开
        target.data = { ...target.data, urlBlocked: true };
      }
    }

    const properties = node.data?.hProperties;
    if (!properties) return;

    const tags = CORE_TAGS[node.type];
    const allowed = tags === undefined ? null : allowedNames(policy, tags);
    const kept: Record<string, string | number | boolean | null | undefined> = {};
    for (const [name, value] of Object.entries(properties)) {
      if (!ATTRIBUTE_NAME.test(name)) continue;
      if (EVENT_HANDLER.test(name)) continue;
      if (allowed !== null && !allowed.has(name.toLowerCase())) continue;
      // 插件节点没有内核标签白名单（allowed === null），但 URL 属性无论来自哪种节点
      // 都必须走协议白名单，否则 `hProperties.href = "javascript:..."` 会原样渲染出去。
      if (value !== null && value !== undefined && value !== false) {
        const text = String(value);
        if (isUrlAttribute(name) && sanitizeUrl(text, policy) === null) continue;
        if (isSrcsetAttribute(name) && sanitizeSrcset(text, policy) === null) continue;
      }
      kept[name] = value;
    }
    node.data = { ...node.data, hProperties: kept };
  });
}
