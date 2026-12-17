import type { Plugin } from '@mdleaf/core';
import type { HeadingCollectOptions } from './slug.js';
import { collectHeadings } from './slug.js';

export interface HeadingIdsOptions extends HeadingCollectOptions {}

/**
 * 给每个标题补上 GitHub 风格的 `id` 锚点。
 * 已显式写好的 `id`（如 `{#custom}` 语法或上游 transform 设置的）默认保留。
 */
export function headingIds(options: HeadingIdsOptions = {}): Plugin {
  return {
    name: 'heading-ids',
    transforms: [(tree) => void collectHeadings(tree, options)],
  };
}
