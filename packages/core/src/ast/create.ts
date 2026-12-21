import type { Node } from '../types/node.js';
import { EMPTY_POSITION } from '../types/position.js';

/**
 * 创建节点。字段顺序固定（type → position → 其余），保证 V8 隐藏类稳定。
 * `init` 里没给 `position` 时留占位，由内核在块关闭时统一填充；
 * 行内后处理这类自己掌控范围的调用方可以直接给出 `position`。
 */
export function createNode(type: string, init?: Record<string, unknown>): Node {
  const node: Record<string, unknown> = { type, position: EMPTY_POSITION };
  if (init) {
    for (const [key, value] of Object.entries(init)) {
      if (key !== 'type') node[key] = value;
    }
  }
  return node as unknown as Node;
}
