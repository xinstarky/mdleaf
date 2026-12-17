import { PRIORITY } from '../plugin/priority.js';
import type { DelimiterRule, InlineRule } from '../plugin/types.js';
import { isAsciiPunctuation } from '../source/chars.js';
import { decodeEntity } from './entities.js';
import { isPunctuation } from './flanking.js';
import { scanAutolink, scanHtmlTag } from './scan.js';

const CODE_BACKTICK = 96;
const CODE_LF = 10;

const escapeRule: InlineRule = {
  name: 'escape',
  priority: PRIORITY.ESCAPE,
  trigger: '\\',
  try(ctx) {
    const next = ctx.text.charCodeAt(ctx.pos + 1);
    if (isAsciiPunctuation(next)) {
      return { text: ctx.text.charAt(ctx.pos + 1), consumed: 2 };
    }
    if (next === CODE_LF) {
      return { node: ctx.createNode('hardBreak'), consumed: 2 };
    }
    // 反斜杠后跟普通字符：按字面输出，交给文本兜底
    return null;
  },
};

const entityRule: InlineRule = {
  name: 'entity',
  priority: PRIORITY.ENTITY,
  trigger: '&',
  try(ctx) {
    const decoded = decodeEntity(ctx.text, ctx.pos);
    if (!decoded) return null;
    return { text: decoded.value, consumed: decoded.end - ctx.pos };
  },
};

const codeSpanRule: InlineRule = {
  name: 'codeSpan',
  priority: PRIORITY.CODE_SPAN,
  trigger: '`',
  try(ctx) {
    const { text, pos } = ctx;
    let runLength = 0;
    while (text.charCodeAt(pos + runLength) === CODE_BACKTICK) runLength += 1;

    let cursor = pos + runLength;
    while (cursor < text.length) {
      if (text.charCodeAt(cursor) !== CODE_BACKTICK) {
        cursor += 1;
        continue;
      }
      let closing = 0;
      while (text.charCodeAt(cursor + closing) === CODE_BACKTICK) closing += 1;
      if (closing === runLength) {
        let value = text.slice(pos + runLength, cursor).replace(/\r\n|\r|\n/g, ' ');
        if (
          value.length >= 2 &&
          value.startsWith(' ') &&
          value.endsWith(' ') &&
          value.trim() !== ''
        ) {
          value = value.slice(1, -1);
        }
        return {
          node: ctx.createNode('codeSpan', { value }),
          consumed: cursor + closing - pos,
        };
      }
      cursor += closing;
    }

    // 未闭合：整段 run 一次性按文本输出，避免与后面的 run 错配
    return { text: text.slice(pos, pos + runLength), consumed: runLength };
  },
};

const autolinkRule: InlineRule = {
  name: 'autolink',
  priority: PRIORITY.AUTOLINK,
  trigger: '<',
  try(ctx) {
    const found = scanAutolink(ctx.text, ctx.pos);
    if (!found) return null;
    const label = ctx.createNode('text', { value: found.label });
    label.position = {
      start: ctx.pointAt(ctx.pos + 1),
      end: ctx.pointAt(found.end - 1),
    };
    return {
      node: ctx.createNode('link', {
        destination: found.destination,
        title: '',
        children: [label],
      }),
      consumed: found.end - ctx.pos,
    };
  },
};

const rawHtmlRule: InlineRule = {
  name: 'rawHtml',
  priority: PRIORITY.RAW_HTML,
  trigger: '<',
  try(ctx) {
    const end = scanHtmlTag(ctx.text, ctx.pos);
    if (end < 0) return null;
    return {
      node: ctx.createNode('htmlInline', { value: ctx.text.slice(ctx.pos, end) }),
      consumed: end - ctx.pos,
    };
  },
};

export const BUILTIN_INLINE_RULES: readonly InlineRule[] = [
  codeSpanRule,
  rawHtmlRule,
  autolinkRule,
  entityRule,
  escapeRule,
];

const emphasisNodeType = (use: number): string => (use === 2 ? 'strong' : 'emphasis');

const starDelimiter: DelimiterRule = {
  name: 'emphasis-star',
  char: '*',
  order: 0,
  nodeType: emphasisNodeType,
  canOpen: (ctx) => ctx.leftFlanking,
  canClose: (ctx) => ctx.rightFlanking,
};

const underscoreDelimiter: DelimiterRule = {
  name: 'emphasis-underscore',
  char: '_',
  order: 0,
  nodeType: emphasisNodeType,
  // 下划线不能在词内成对：既能开又能闭时，要求旁边是标点
  canOpen: (ctx) => ctx.leftFlanking && (!ctx.rightFlanking || isPunctuation(ctx.before)),
  canClose: (ctx) => ctx.rightFlanking && (!ctx.leftFlanking || isPunctuation(ctx.after)),
};

export const BUILTIN_DELIMITER_RULES: readonly DelimiterRule[] = [
  starDelimiter,
  underscoreDelimiter,
];
