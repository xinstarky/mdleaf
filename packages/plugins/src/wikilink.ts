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
  // 缓存（tokenizer 按位置递增调用 try）：
  // - 当前行起止位置，避免每个 `[[` 都对整段文本 indexOf('\n') / lastIndexOf('\n')；
  // - `[[` / `]]` 在当前位置之前的最近出现位置，单调推进游标，总代价线性；
  // - `]]` 之后再也找不到时记下起点，避免每个 `[[` 都扫到文末。
  let cachedText: string | null = null;
  let lineStart = 0;
  let lineEnd = -1;
  let scanCursor = 0;
  let lastOpen = -1;
  let lastCloseBefore = -1;
  let scanExhausted = false;
  let noCloseFrom = Number.POSITIVE_INFINITY;
  let failedLineEnd = -1;

  const resetFor = (text: string): void => {
    if (cachedText === text) return;
    cachedText = text;
    lineStart = 0;
    lineEnd = -1;
    scanCursor = 0;
    lastOpen = -1;
    lastCloseBefore = -1;
    scanExhausted = false;
    noCloseFrom = Number.POSITIVE_INFINITY;
    failedLineEnd = -1;
  };

  const lineBounds = (text: string, pos: number): { start: number; end: number } => {
    if (pos > lineEnd) {
      lineStart = text.lastIndexOf('\n', pos - 1) + 1;
      const newline = text.indexOf('\n', pos);
      lineEnd = newline < 0 ? text.length : newline;
    }
    return { start: lineStart, end: lineEnd };
  };

  const advanceOccurrences = (text: string, limit: number): void => {
    if (scanExhausted) return;
    for (;;) {
      const open = text.indexOf('[[', scanCursor);
      const close = text.indexOf(']]', scanCursor);
      const next = Math.min(
        open < 0 ? Number.POSITIVE_INFINITY : open,
        close < 0 ? Number.POSITIVE_INFINITY : close,
      );
      if (next === Number.POSITIVE_INFINITY) {
        scanExhausted = true;
        return;
      }
      if (next > limit) return;
      if (next === open) lastOpen = next;
      else lastCloseBefore = next;
      scanCursor = next + 1;
    }
  };

  return {
    name: 'wikilink',
    priority: PRIORITY.PLUGIN_INLINE,
    trigger: '[',
    try(ctx) {
      const text = ctx.text;
      const pos = ctx.pos;
      if (!text.startsWith('[[', pos)) return null;
      resetFor(text);

      // 同一行前面还有未闭合的 `[[` 时整体视为无效写法（如 `[[a[[b]]`），不匹配内层
      if (pos > 0) {
        const bounds = lineBounds(text, pos);
        advanceOccurrences(text, pos - 1);
        if (lastOpen >= bounds.start && lastOpen > lastCloseBefore) return null;
      } else {
        lineBounds(text, pos);
      }

      const from = pos + 2;
      if (failedLineEnd === lineEnd || from >= noCloseFrom) return null;
      const close = text.indexOf(']]', from);
      if (close < 0) {
        noCloseFrom = Math.min(noCloseFrom, from);
        failedLineEnd = lineEnd;
        return null;
      }
      if (close + 2 > lineEnd) {
        failedLineEnd = lineEnd;
        return null;
      }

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
