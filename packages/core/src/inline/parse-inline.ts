import { createNode } from '../ast/create.js';
import { normalizeLabel } from '../block/lrd.js';
import { NestingLimitError, TokenizerStallError } from '../errors.js';
import type {
  DelimiterRule,
  InlinePostProcess,
  InlinePostProcessContext,
  InlineRule,
  ResolvedOptions,
} from '../plugin/types.js';
import type { ParseEnv } from '../types/env.js';
import type { Image, Node, ParentNode, Text } from '../types/node.js';
import { isParentNode } from '../types/node.js';
import type { Point } from '../types/position.js';
import { resolveEmphasis } from './emphasis.js';
import { isPunctuation, isWhitespaceChar } from './flanking.js';
import { itemToNode } from './item-node.js';
import type { Item } from './items.js';
import { ItemList } from './items.js';
import type { InlineSource } from './offset-map.js';
import {
  CODE_CLOSE_BRACKET,
  CODE_LPAREN,
  CODE_OPEN_BRACKET,
  CODE_RPAREN,
  createLinkScanIndex,
  type LinkScanIndex,
  MAX_LINK_LABEL_LENGTH,
  type ScanBudget,
  scanLinkDestination,
  scanLinkLabel,
  scanLinkTitle,
  skipWhitespace,
} from './scan.js';
import { toPlainText } from './url.js';

interface InlineConfig {
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  /** 已按 (priority DESC, 注册顺序 ASC) 排序 */
  readonly rules: readonly InlineRule[];
  readonly delimiterRules: readonly DelimiterRule[];
}

const CODE_LF = 10;
const CODE_SPACE = 32;
const CODE_TAB = 9;
const CODE_BANG = 33;

interface LinkTail {
  readonly destination: string;
  readonly title: string;
  readonly end: number;
}

export function parseInline(source: InlineSource, config: InlineConfig): Node[] {
  return resolveList(tokenize(source, config), config, source, 0);
}

/**
 * 行内嵌套（链接 / 图片 / 强调子链表）的解析递归上限。
 * 与渲染护栏同量级但更保守：materializeSubLists 每层约消耗两帧栈，
 * 默认 2048 层远低于实测爆栈点（约 4000 层），把裸 RangeError 换成可识别的 NestingLimitError。
 */
function inlineDepthLimit(maxNesting: number): number {
  return Math.min(Math.max(maxNesting * 4, 512), 2048);
}

interface PostProcessConfig {
  readonly env: ParseEnv;
  readonly options: ResolvedOptions;
  readonly postProcesses: readonly InlinePostProcess[];
  /** 源码 offset → 位置点 */
  readonly pointAt: (offset: number) => Point;
}

/**
 * 行内后处理：整棵树建好之后逐节点执行。
 * 自底向上遍历，替换出来的新节点不会被再次扫描，
 * 因此裸 URL 之类的规则不会套娃生成链接。
 */
export function applyInlinePostProcesses(tree: Node, config: PostProcessConfig): void {
  if (config.postProcesses.length === 0) return;

  const walk = (node: Node, ancestors: readonly Node[]): void => {
    if (isParentNode(node)) {
      const snapshot = [...node.children];
      for (const child of snapshot) walk(child, [...ancestors, node]);
    }
    const ctx: InlinePostProcessContext = {
      env: config.env,
      options: config.options,
      diagnostics: config.env.diagnostics,
      ancestors: () => ancestors,
      pointAt: config.pointAt,
      createNode,
    };
    for (const postProcess of config.postProcesses) postProcess(node, ctx);
  };

  walk(tree, []);
}

/**
 * 先把链接/图片标签的子链表解析完（标签内的强调不能与外层配对），
 * 再决议本层的分隔符，最后解析本层强调产生的子链表。
 */
function resolveList(
  list: ItemList,
  config: InlineConfig,
  source: InlineSource,
  depth: number,
): Node[] {
  const limit = inlineDepthLimit(config.options.maxNesting);
  if (depth > limit) {
    throw new NestingLimitError(`行内嵌套超过上限 ${limit}`);
  }
  materializeSubLists(list, config, source, depth);
  resolveEmphasis(list, config.delimiterRules);
  materializeSubLists(list, config, source, depth);
  return buildTree(list, source);
}

function materializeSubLists(
  list: ItemList,
  config: InlineConfig,
  source: InlineSource,
  depth: number,
): void {
  for (let item = list.head; item !== null; item = item.next) {
    if (item.subList === null || item.node === null) continue;
    const sub = item.subList;
    item.subList = null;
    const node = item.node as ParentNode;
    node.children = resolveList(sub, config, source, depth + 1);
    if (node.type === 'image') {
      (node as Image).alt = toPlainText(node.children);
    }
  }
}

function tokenize(source: InlineSource, config: InlineConfig): ItemList {
  const text = source.text;
  const list = new ItemList();
  const dispatch = buildDispatch(config.rules);
  const delimiters = new Map<string, DelimiterRule>();
  for (const rule of config.delimiterRules) delimiters.set(rule.char, rule);
  const delimiterCodes = new Set<number>();
  for (const char of delimiters.keys()) delimiterCodes.add(char.charCodeAt(0));

  const isSpecial = (code: number): boolean =>
    code === CODE_LF ||
    code === CODE_OPEN_BRACKET ||
    code === CODE_CLOSE_BRACKET ||
    code === CODE_BANG ||
    dispatch.has(code) ||
    delimiterCodes.has(code);

  const brackets: Item[] = [];
  // 每个块一份链接扫描预算；正常文档远用不完，病态输入会被提前截断
  const scanBudget: ScanBudget = { remaining: Math.max(16_384, text.length * 8) };
  let scanIndex: LinkScanIndex | null = null;
  const linkScanIndex = (): LinkScanIndex | undefined => {
    // 短文本不需要括号索引，避免给每个段落都分配一份 Int32Array
    if (text.length < 512) return undefined;
    scanIndex ??= createLinkScanIndex(text);
    return scanIndex;
  };

  let pos = 0;
  while (pos < text.length) {
    const code = text.charCodeAt(pos);

    if (code === CODE_LF) {
      pushLineBreak(list, pos);
      pos += 1;
      continue;
    }

    // 插件规则先于内置方括号处理：`[^label]` 这类语法要用 `[` 触发
    const rules = dispatch.get(code);
    if (rules) {
      let matched = false;
      for (const rule of rules) {
        const result = rule.try({
          text,
          pos,
          env: config.env,
          options: config.options,
          diagnostics: config.env.diagnostics,
          createNode,
          pointAt: (virtual: number) => source.pointAt(virtual),
        });
        if (!result) continue;
        if (result.consumed <= 0) {
          throw new TokenizerStallError(`行内规则 ${rule.name} 没有推进游标`);
        }
        const end = pos + result.consumed;
        if (result.node) list.pushNode(result.node, pos, end);
        else if (result.text !== undefined) list.pushText(result.text, pos, end);
        else continue;
        pos = end;
        matched = true;
        break;
      }
      if (matched) continue;
    }

    if (
      code === CODE_OPEN_BRACKET ||
      (code === CODE_BANG && text.charCodeAt(pos + 1) === CODE_OPEN_BRACKET)
    ) {
      const image = code === CODE_BANG;
      const length = image ? 2 : 1;
      brackets.push(
        list.pushBracket(text.slice(pos, pos + length), image, pos + length, pos, pos + length),
      );
      pos += length;
      continue;
    }

    if (code === CODE_CLOSE_BRACKET) {
      const open = brackets.pop();
      const tail =
        open?.active === true
          ? parseLinkTail(text, pos + 1, open.labelStart, config.env, scanBudget, linkScanIndex())
          : null;
      if (open === undefined || tail === null) {
        list.pushText(']', pos, pos + 1);
        pos += 1;
        continue;
      }

      const sub = new ItemList();
      let inner: Item | null = open.next;
      while (inner !== null) {
        const next: Item | null = inner.next;
        list.unlink(inner);
        sub.push(inner);
        inner = next;
      }

      const node = createNode(
        open.image ? 'image' : 'link',
        open.image
          ? { destination: tail.destination, title: tail.title, alt: '', children: [] }
          : { destination: tail.destination, title: tail.title, children: [] },
      );

      const nodeItem = list.pushNode(node, open.start, tail.end);
      nodeItem.subList = sub;
      list.unlink(nodeItem);
      list.insertAfter(open, nodeItem);
      list.unlink(open);

      // 链接不能嵌套：外层尚未匹配的链接方括号全部失活（图片括号不受影响）
      if (!open.image) {
        for (const bracket of brackets) {
          if (!bracket.image) bracket.active = false;
        }
      }
      pos = tail.end;
      continue;
    }

    const delimiter = delimiters.get(text.charAt(pos));
    if (delimiter !== undefined) {
      pos = pushDelimiter(list, text, pos, delimiter);
      continue;
    }

    const start = pos;
    pos += 1;
    while (pos < text.length && !isSpecial(text.charCodeAt(pos))) pos += 1;
    list.pushText(text.slice(start, pos), start, pos);
  }

  // 块尾的空格也要剥掉（不产生换行节点）
  if (list.tail !== null && list.tail.kind === 'text') trimTrailingSpaces(list.tail);

  return list;
}

function parseLinkTail(
  text: string,
  pos: number,
  labelStart: number,
  env: ParseEnv,
  budget: ScanBudget,
  index: LinkScanIndex | undefined,
): LinkTail | null {
  const code = text.charCodeAt(pos);

  if (code === CODE_LPAREN) {
    const inline = parseInlineLinkTail(text, pos, budget, index);
    // 行内链接不成立时退回引用式
    if (inline !== null) return inline;
    return shortcutReference(pos, text, labelStart, env);
  }

  if (code === CODE_OPEN_BRACKET) {
    if (env.refs.size === 0) return null;
    const label = scanLinkLabel(text, pos);
    if (label !== null) {
      // 折叠引用 [] 的标签来自当前 []，必须先确认原文长度未超限
      if (label.value === '' && pos - 1 - labelStart > MAX_LINK_LABEL_LENGTH) return null;
      const key =
        label.value === ''
          ? normalizeLabel(text.slice(labelStart, pos - 1))
          : normalizeLabel(label.value);
      const definition = env.refs.get(key);
      if (definition) {
        return { destination: definition.destination, title: definition.title, end: label.end };
      }
      return null;
    }
  }

  return shortcutReference(pos, text, labelStart, env);
}

function shortcutReference(
  pos: number,
  text: string,
  labelStart: number,
  env: ParseEnv,
): LinkTail | null {
  // 没有引用定义时不必构造并规范化标签，避免嵌套方括号下的重复切片
  if (env.refs.size === 0) return null;
  // 超过 CommonMark 标签上限就不可能匹配任何定义，直接拒绝，避免深层嵌套长标签重复切片
  if (pos - 1 - labelStart > MAX_LINK_LABEL_LENGTH) return null;
  const definition = env.refs.get(normalizeLabel(text.slice(labelStart, pos - 1)));
  if (!definition) return null;
  return { destination: definition.destination, title: definition.title, end: pos };
}

function parseInlineLinkTail(
  text: string,
  pos: number,
  budget: ScanBudget,
  index: LinkScanIndex | undefined,
): LinkTail | null {
  let cursor = skipWhitespace(text, pos + 1);
  const destination = scanLinkDestination(text, cursor, budget, index);
  if (destination === null) return null;
  cursor = destination.end;

  const afterDestination = skipWhitespace(text, cursor);
  let title = '';
  if (afterDestination < text.length && text.charCodeAt(afterDestination) !== CODE_RPAREN) {
    // 标题必须与目标由空白分隔
    if (afterDestination === cursor) return null;
    const parsed = scanLinkTitle(text, afterDestination, budget);
    if (parsed === null) return null;
    title = parsed.value;
    cursor = skipWhitespace(text, parsed.end);
  } else {
    cursor = afterDestination;
  }

  if (text.charCodeAt(cursor) !== CODE_RPAREN) return null;
  return { destination: destination.value, title, end: cursor + 1 };
}

function buildDispatch(rules: readonly InlineRule[]): Map<number, InlineRule[]> {
  const dispatch = new Map<number, InlineRule[]>();
  for (const rule of rules) {
    for (const char of rule.trigger) {
      const code = char.charCodeAt(0);
      const bucket = dispatch.get(code);
      if (bucket) bucket.push(rule);
      else dispatch.set(code, [rule]);
    }
  }
  return dispatch;
}

/** 扫描一段连续的分隔符，按 flanking 规则判定它能否开/闭 */
function pushDelimiter(list: ItemList, text: string, pos: number, rule: DelimiterRule): number {
  const char = rule.char;
  let end = pos;
  while (end < text.length && text.charAt(end) === char) end += 1;
  const length = end - pos;

  const before = pos === 0 ? '' : text.charAt(pos - 1);
  const after = end >= text.length ? '' : text.charAt(end);
  const beforeIsSpace = isWhitespaceChar(before);
  const afterIsSpace = isWhitespaceChar(after);
  const beforeIsPunct = isPunctuation(before);
  const afterIsPunct = isPunctuation(after);

  const leftFlanking = !afterIsSpace && (!afterIsPunct || beforeIsSpace || beforeIsPunct);
  const rightFlanking = !beforeIsSpace && (!beforeIsPunct || afterIsSpace || afterIsPunct);

  const ctx = { before, after, leftFlanking, rightFlanking, length };
  const canOpen = rule.canOpen ? rule.canOpen(ctx) : leftFlanking;
  const canClose = rule.canClose ? rule.canClose(ctx) : rightFlanking;

  list.pushDelimiter(char, length, canOpen, canClose, rule, pos, end);
  return end;
}

function trimTrailingSpaces(item: Item): number {
  let spaces = 0;
  let trim = 0;
  while (trim < item.text.length) {
    const code = item.text.charCodeAt(item.text.length - 1 - trim);
    if (code !== CODE_SPACE && code !== CODE_TAB) break;
    if (code === CODE_SPACE) spaces += 1;
    trim += 1;
  }
  if (trim > 0) {
    item.text = item.text.slice(0, item.text.length - trim);
    item.end -= trim;
  }
  return spaces;
}

/** 换行：行尾空白一律剥掉；剥掉两个以上空格时是硬换行，否则是软换行 */
function pushLineBreak(list: ItemList, pos: number): void {
  const last = list.tail;
  const spaces = last !== null && last.kind === 'text' ? trimTrailingSpaces(last) : 0;
  list.pushNode(createNode(spaces >= 2 ? 'hardBreak' : 'softBreak'), pos, pos + 1);
}

function buildTree(list: ItemList, source: InlineSource): Node[] {
  const nodes: Node[] = [];
  for (let item = list.head; item !== null; item = item.next) {
    const node = itemToNode(item, source);
    const previous = nodes[nodes.length - 1];
    // 合并相邻文本：未配对的括号/分隔符还原成文字后不该留下碎片节点
    if (node.type === 'text' && previous !== undefined && previous.type === 'text') {
      (previous as Text).value += (node as Text).value;
      previous.position = { start: previous.position.start, end: node.position.end };
      continue;
    }
    nodes.push(node);
  }
  return nodes;
}
