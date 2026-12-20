import type { Plugin, Root } from '@mdleaf/core';

/**
 * 给每个顶层块打上 `id`，让滚动同步和大纲跳转能直接 `getElementById` 定位。
 * 只用插件的 transform 挂点实现，不改动内核渲染器。
 */
export function blockAnchors(prefix = 'md-block'): Plugin {
  return {
    name: 'block-anchors',
    transforms: [
      (tree) => {
        let index = 0;
        for (const child of tree.children) {
          if (child.type === 'frontmatter') continue;
          const existing = child.data?.hProperties?.id;
          // 已有 id 的块（比如带锚点的标题）不能覆盖，否则目录链接会失效
          if (typeof existing !== 'string' || existing === '') {
            child.data = {
              ...child.data,
              hProperties: { ...child.data?.hProperties, id: `${prefix}-${index}` },
            };
          }
          index += 1;
        }
      },
    ],
  };
}

/** 顶层块的源码起点与其实际 `id`，与 `blockAnchors` 打的标记一致 */
export interface BlockAnchor {
  id: string;
  offset: number;
  end: number;
}

export function blockAnchorsOf(root: Root): BlockAnchor[] {
  const anchors: BlockAnchor[] = [];
  for (const child of root.children) {
    if (child.type === 'frontmatter') continue;
    const id = child.data?.hProperties?.id;
    if (typeof id !== 'string' || id === '') continue;
    anchors.push({ id, offset: child.position.start.offset, end: child.position.end.offset });
  }
  return anchors;
}
