import type { InlineRule, LiteralNode, Plugin, RendererMap } from '@mdleaf/core';
import { PRIORITY } from '@mdleaf/core';

export interface WikiLinkNode extends LiteralNode {
  readonly type: 'wikiLink';
  /** 括号内的原始文本（不含两侧方括号） */
  readonly target: string;
  /** `#` 后的小节名，没有则为空串 */
  readonly section: string;
  /** `|` 后的别名，没有则为空串 */
  readonly alias: string;
  /** 实际显示文本：别名优先，否则为括号内原始文本 trim */
  readonly display: string;
}

function wikiLinkRule(): InlineRule {
  return {
    name: 'wikilink',
    priority: PRIORITY.PLUGIN_INLINE,
    trigger: '[',
    try(ctx) {
      const text = ctx.text;
      const pos = ctx.pos;
      if (!text.startsWith('[[', pos)) return null;
      // 同一行前面还有未闭合的 `[[` 时整体视为无效写法（如 `[[a[[b]]`），不匹配内层
      if (pos > 0) {
        const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
        const previousOpen = text.lastIndexOf('[[', pos - 1);
        const previousClose = text.lastIndexOf(']]', pos - 1);
        if (previousOpen >= lineStart && previousOpen > previousClose) return null;
      }

      const newline = text.indexOf('\n', pos + 2);
      const lineEnd = newline < 0 ? text.length : newline;
      const close = text.indexOf(']]', pos + 2);
      if (close < 0 || close + 2 > lineEnd) return null;

      const raw = text.slice(pos + 2, close);
      if (raw.trim() === '' || /[[\]]/u.test(raw)) return null;

      const pipe = raw.indexOf('|');
      const targetPart = pipe >= 0 ? raw.slice(0, pipe) : raw;
      const alias = (pipe >= 0 ? raw.slice(pipe + 1) : '').trim();
      const hash = targetPart.indexOf('#');
      const target = (hash >= 0 ? targetPart.slice(0, hash) : targetPart).trim();
      const section = (hash >= 0 ? targetPart.slice(hash + 1) : '').trim();
      if (target === '') return null;

      const display = alias !== '' ? alias : raw.trim();
      return {
        node: ctx.createNode('wikiLink', { value: raw, target, section, alias, display }),
        consumed: close + 2 - pos,
      };
    },
  };
}

/**
 * Obsidian 风格双链：`[[目标]]`、`[[目标|别名]]`、`[[目标#小节]]`、`[[目标#小节|别名]]`。
 * 输出带 `data-wiki-target` / `data-wiki-section` 的链接，供编辑器预览拦截跳转与后续静态发布使用。
 */
export function wikilink(): Plugin {
  const renderers: RendererMap = {
    wikiLink: (node, ctx) => {
      const link = node as WikiLinkNode;
      const destination = link.target + (link.section !== '' ? `#${link.section}` : '');
      const href = `#wiki:${encodeURIComponent(destination)}`;
      const section = link.section !== '' ? ` data-wiki-section="${ctx.escape(link.section)}"` : '';
      return (
        `<a class="wiki-link" href="${ctx.escape(href)}"` +
        ` data-wiki-target="${ctx.escape(link.target)}"${section}` +
        ` title="${ctx.escape(link.target)}">${ctx.escape(link.display)}</a>`
      );
    },
  };

  return {
    name: 'wikilink',
    inlineRules: [wikiLinkRule()],
    renderers,
    sanitize: {
      attributes: {
        a: ['class', 'href', 'title', 'data-wiki-target', 'data-wiki-section'],
      },
    },
  };
}
