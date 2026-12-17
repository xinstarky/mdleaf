import type { DelimiterRule } from '../plugin/types.js';
import type { Node } from '../types/node.js';

type ItemKind = 'text' | 'node' | 'delim' | 'bracket';

/**
 * 阶段 1 产出的扁平项。行内结构（强调、链接）必须先落成扁平链表，
 * 因为它们的开闭判定依赖后面还没扫描到的字符。
 */
export interface Item {
  kind: ItemKind;
  /** `kind === 'node'` 时成型 */
  node: Node | null;
  /** `kind === 'text'` 时的文本内容（已解码） */
  text: string;
  /** 在虚拟文本中的范围 `[start, end)` */
  start: number;
  end: number;
  /** `kind === 'delim'` 时的分隔符信息 */
  char: string;
  /** 尚未被消耗的分隔符个数 */
  count: number;
  /** 原始 run 长度（rule of three 必须用它，而不是被消耗后的 count） */
  origCount: number;
  canOpen: boolean;
  canClose: boolean;
  rule: DelimiterRule | null;
  /** `kind === 'bracket'`：是否是图片 `![`，以及是否还能被链接匹配 */
  image: boolean;
  active: boolean;
  /** `kind === 'bracket'`：标签内容在虚拟文本中的起始下标 */
  labelStart: number;
  /** 链接/图片标签的内容：作为独立链表解析，标签内的强调与外层互不干扰 */
  subList: ItemList | null;
  prev: Item | null;
  next: Item | null;
}

function baseItem(kind: ItemKind, start: number, end: number): Item {
  return {
    kind,
    node: null,
    text: '',
    start,
    end,
    char: '',
    count: 0,
    origCount: 0,
    canOpen: false,
    canClose: false,
    rule: null,
    image: false,
    active: true,
    labelStart: 0,
    subList: null,
    prev: null,
    next: null,
  };
}

export class ItemList {
  head: Item | null = null;
  tail: Item | null = null;

  push(item: Item): void {
    item.prev = this.tail;
    item.next = null;
    if (this.tail === null) this.head = item;
    else this.tail.next = item;
    this.tail = item;
  }

  insertAfter(reference: Item, item: Item): void {
    item.prev = reference;
    item.next = reference.next;
    if (reference.next === null) this.tail = item;
    else reference.next.prev = item;
    reference.next = item;
  }

  pushText(text: string, start: number, end: number): Item {
    const item = baseItem('text', start, end);
    item.text = text;
    this.push(item);
    return item;
  }

  pushNode(node: Node, start: number, end: number): Item {
    const item = baseItem('node', start, end);
    item.node = node;
    this.push(item);
    return item;
  }

  pushDelimiter(
    char: string,
    count: number,
    canOpen: boolean,
    canClose: boolean,
    rule: DelimiterRule,
    start: number,
    end: number,
  ): Item {
    const item = baseItem('delim', start, end);
    item.char = char;
    item.count = count;
    item.origCount = count;
    item.canOpen = canOpen;
    item.canClose = canClose;
    item.rule = rule;
    this.push(item);
    return item;
  }

  pushBracket(text: string, image: boolean, labelStart: number, start: number, end: number): Item {
    const item = baseItem('bracket', start, end);
    item.text = text;
    item.image = image;
    item.labelStart = labelStart;
    this.push(item);
    return item;
  }

  unlink(item: Item): void {
    if (item.prev === null) this.head = item.next;
    else item.prev.next = item.next;
    if (item.next === null) this.tail = item.prev;
    else item.next.prev = item.prev;
    item.prev = null;
    item.next = null;
  }
}
