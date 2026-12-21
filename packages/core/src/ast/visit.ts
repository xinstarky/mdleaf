import type { Node, ParentNode } from '../types/node.js';

export type Visitor = (node: Node, parent: ParentNode | null, index: number) => void | 'skip';

/**
 * 深度优先遍历。返回 `'skip'` 可跳过该节点的子树。
 * 遍历过程中增删子节点是允许的：循环每次重新读取 `children.length`，
 * 被移除的节点不会被访问。
 */
export function visit(tree: Node, visitor: Visitor): void {
  const walk = (node: Node, parent: ParentNode | null, index: number): void => {
    if (visitor(node, parent, index) === 'skip') return;
    const children = (node as Partial<ParentNode>).children;
    if (!Array.isArray(children)) return;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child) walk(child, node as ParentNode, i);
    }
  };
  walk(tree, null, 0);
}
