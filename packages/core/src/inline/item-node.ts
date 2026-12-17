import type { Node } from '../types/node.js';
import type { Item } from './items.js';
import type { InlineSource } from './offset-map.js';

/** 把扁平项转成节点；分隔符项按剩余长度还原成文本 */
export function itemToNode(item: Item, source: InlineSource): Node {
  const position = { start: source.pointAt(item.start), end: source.pointAt(item.end) };
  if (item.kind === 'node' && item.node !== null) {
    item.node.position = position;
    return item.node;
  }
  const value = item.kind === 'delim' ? item.char.repeat(item.count) : item.text;
  return { type: 'text', value, position } as Node;
}
