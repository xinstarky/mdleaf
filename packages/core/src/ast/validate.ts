import type { Node, ParentNode } from '../types/node.js';

export interface TreeProblem {
  readonly path: string;
  readonly message: string;
}

/**
 * 校验 AST 的位置不变量：
 * - 每个节点都有 position，且 start ≤ end（合成子树也照查）
 * - 子节点范围落在父节点范围内
 * - 同级子节点按 offset 单调不减
 *
 * 例外：`data.synthetic === true` 的节点是插件**合成**出来的容器（如脚注小节），
 * 它自己只有一个零宽的落点位置，孩子却保留真实源码区间、并按语义顺序（引用顺序）排列。
 * 对这类节点豁免「子 ⊆ 父」与同级排序两项检查——否则合法的合成结构会一直报乱序。
 * 判定标准是父节点的 `data.synthetic`，不会让普通节点逃避检查。
 */
export function validateTree(tree: Node): TreeProblem[] {
  const problems: TreeProblem[] = [];

  const walk = (node: Node, parent: Node | null, index: number, path: string): void => {
    const here = `${path}/${node.type}[${index}]`;
    const position = node.position;
    if (!position) {
      problems.push({ path: here, message: '缺少 position' });
      return;
    }
    if (position.start.offset > position.end.offset) {
      problems.push({ path: here, message: 'start.offset 大于 end.offset' });
    }
    // 合成子树（父节点 `data.synthetic === true`）里的孩子带着**真实**源码区间，
    // 但输出顺序是语义顺序（如脚注按引用顺序），父节点本身只有零宽落点位置。
    // 因此对这类子树豁免「子 ⊆ 父」的包含性与同级排序检查；
    // position 必须存在、start ≤ end 仍然照查（见文件头说明）。
    const synthetic = node.data?.synthetic === true;
    const parentSynthetic = parent?.data?.synthetic === true;
    if (!parentSynthetic && parent?.position) {
      if (position.start.offset < parent.position.start.offset) {
        problems.push({ path: here, message: '子节点起点早于父节点起点' });
      }
      if (position.end.offset > parent.position.end.offset) {
        problems.push({ path: here, message: '子节点终点晚于父节点终点' });
      }
    }

    const children = (node as Partial<ParentNode>).children;
    if (!Array.isArray(children)) return;
    let previousEnd = -1;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child) continue;
      if (!synthetic && child.position && child.position.start.offset < previousEnd) {
        problems.push({ path: `${here}/${child.type}[${i}]`, message: '同级节点 offset 乱序' });
      }
      previousEnd = child.position ? child.position.end.offset : previousEnd;
      walk(child, node, i, here);
    }
  };

  walk(tree, null, 0, '');
  return problems;
}
