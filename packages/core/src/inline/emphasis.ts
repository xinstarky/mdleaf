import { createNode } from '../ast/create.js';
import type { DelimiterRule } from '../plugin/types.js';
import type { Item } from './items.js';
import { ItemList } from './items.js';

/**
 * 阶段 2：分隔符栈决议。
 *
 * 同一 `order` 的规则放在同一遍里决议——`*` 与 `_` 必须互相看得见，
 * 否则 `*_foo_*` 这类嵌套会被先处理的那一方提前固化。
 *
 * `openersBottom` 是线性时间的唯一保证：某个键下一旦找不到 opener，
 * 就把「之前不可能再有 opener」记下来，否则 `*a*a*a...` 会退化成 O(n²)。
 */
export function resolveEmphasis(list: ItemList, rules: readonly DelimiterRule[]): void {
  for (const group of groupByOrder(rules)) resolveGroup(list, group);
}

function groupByOrder(rules: readonly DelimiterRule[]): DelimiterRule[][] {
  const groups = new Map<number, DelimiterRule[]>();
  for (const rule of rules) {
    const order = rule.order ?? 0;
    const bucket = groups.get(order);
    if (bucket) bucket.push(rule);
    else groups.set(order, [rule]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
}

function resolveGroup(list: ItemList, rules: readonly DelimiterRule[]): void {
  const inGroup = new Set(rules);
  const openersBottom = new Map<string, Item | null>();

  let closer: Item | null = list.head;
  while (closer !== null) {
    const rule = closer.rule;
    if (closer.kind !== 'delim' || rule === null || !inGroup.has(rule) || !closer.canClose) {
      closer = closer.next;
      continue;
    }

    // 键里必须带上 run 长度对 3 取模：否则前一个失败的分隔符会挡住
    // 后面长度不同的 closer 去匹配更早的 opener
    const key = `${rule.name}\u0000${closer.origCount % 3}\u0000${closer.canOpen ? 1 : 0}`;
    const bottom = openersBottom.get(key) ?? null;

    let opener: Item | null = closer.prev;
    let found: Item | null = null;
    while (opener !== null && opener !== bottom) {
      if (
        opener.kind === 'delim' &&
        opener.rule === rule &&
        opener.canOpen &&
        opener.char === closer.char &&
        enoughDelims(opener, closer, rule) &&
        lengthMatches(opener, closer, rule) &&
        !oddMatch(opener, closer)
      ) {
        found = opener;
        break;
      }
      opener = opener.prev;
    }

    if (found === null) {
      openersBottom.set(key, closer.prev);
      closer = closer.next;
      continue;
    }

    // 消耗量：带 minCount 的规则（删除线）按 cmark-gfm 的写法取两侧游程的较小值——
    // 游程已被 maxCount 限到 ≤2，所以 `~~two~~` 一次吃掉 2 个。
    // 早先直接拿 `rule.minCount` 当消耗量，在 `minCount: 1` 的上游档位里
    // `~~two~~` 只会被吃掉一个波浪号，剩下的一对再套一层 <del>。
    const use =
      rule.minCount !== undefined
        ? Math.min(closer.count, found.count)
        : closer.count >= 2 && found.count >= 2
          ? 2
          : 1;
    const nodeStart = found.end - use;
    const nodeEnd = closer.start + use;

    // 被包住的内容进入子链表：里面可能还有别的分隔符规则没轮到
    const sub = new ItemList();
    let inner: Item | null = found.next;
    while (inner !== null && inner !== closer) {
      const next: Item | null = inner.next;
      list.unlink(inner);
      sub.push(inner);
      inner = next;
    }

    const node = createNode(rule.nodeType(use), { children: [] });
    const nodeItem = list.pushNode(node, nodeStart, nodeEnd);
    nodeItem.subList = sub;
    list.unlink(nodeItem);
    list.insertAfter(found, nodeItem);

    // 消耗的是紧贴内容的分隔符：opener 取右侧，closer 取左侧
    found.count -= use;
    found.end -= use;
    closer.count -= use;
    closer.start += use;

    if (found.count === 0) list.unlink(found);
    if (closer.count === 0) {
      const next: Item | null = closer.next;
      list.unlink(closer);
      closer = next;
    }
    // closer 还有剩余时不推进：同一个 closer 可能继续匹配
  }
}

function enoughDelims(opener: Item, closer: Item, rule: DelimiterRule): boolean {
  // 游程上限：任一侧超过 maxCount 就整对不成立（删除线只认 1~2 个 `~`）。
  // 这里必须看 origCount 而不是 count：count 会随配对递减，
  // 一个 5 连号的 run 在消耗后可能剩 3，看着"没超"却是同一个非法游程。
  if (rule.maxCount !== undefined) {
    if (opener.origCount > rule.maxCount || closer.origCount > rule.maxCount) return false;
  }
  if (rule.minCount === undefined) return true;
  return opener.count >= rule.minCount && closer.count >= rule.minCount;
}

function lengthMatches(opener: Item, closer: Item, rule: DelimiterRule): boolean {
  if (rule.matchLength === 'equal') return opener.origCount === closer.origCount;
  return true;
}

/**
 * rule of three：两侧任一既能开又能闭，且原始长度之和是 3 的倍数、
 * 且不都是 3 的倍数时，这一对不匹配。
 */
function oddMatch(opener: Item, closer: Item): boolean {
  const eitherIsBoth = (opener.canOpen && opener.canClose) || (closer.canOpen && closer.canClose);
  if (!eitherIsBoth) return false;
  const sum = opener.origCount + closer.origCount;
  if (sum % 3 !== 0) return false;
  return !(opener.origCount % 3 === 0 && closer.origCount % 3 === 0);
}
