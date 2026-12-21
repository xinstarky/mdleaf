import { createProcessor } from '@mdleaf/core';
import { headingIds } from '@mdleaf/plugins';
import { describe, expect, it } from 'vitest';
import { activeOutlineId, buildOutline, filterOutline } from '../../src/editor/outline.js';

function outline(markdown: string, maxDepth = 4) {
  const processor = createProcessor({ plugins: [headingIds()], sanitize: false });
  const root = processor.run(processor.parse(markdown));
  return buildOutline(root, maxDepth);
}

const DOC = '# A\n\n## B\n\n### C\n\n# D\n';

describe('outline', () => {
  it('按层级组织标题，并保留源码偏移', () => {
    const result = outline(DOC);
    expect(result.roots.map((item) => item.text)).toEqual(['A', 'D']);
    expect(result.roots[0]?.children.map((item) => item.text)).toEqual(['B']);
    expect(result.roots[0]?.children[0]?.children.map((item) => item.text)).toEqual(['C']);
    expect(result.flat).toHaveLength(4);
    expect(result.flat[0]?.depth).toBe(1);
    expect(result.flat[0]?.offset).toBe(0);
  });

  it('maxDepth 过滤掉更深的标题', () => {
    const result = outline(DOC, 2);
    expect(result.flat.map((item) => item.text)).toEqual(['A', 'B', 'D']);
  });

  it('根据光标偏移定位当前小节', () => {
    const result = outline(DOC);
    const c = result.flat.find((item) => item.text === 'C');
    expect(c).toBeDefined();
    expect(activeOutlineId(result.flat, c!.offset)).toBe(c!.id);
    expect(activeOutlineId(result.flat, 0)).toBe(result.flat[0]?.id);
  });

  it('过滤时保留命中子节点的祖先链', () => {
    const result = outline(DOC);
    const filtered = filterOutline(result.roots, 'c');
    expect(filtered.map((item) => item.text)).toEqual(['A']);
    expect(filtered[0]?.children.map((item) => item.text)).toEqual(['B']);
    expect(filtered[0]?.children[0]?.children.map((item) => item.text)).toEqual(['C']);
  });

  it('父节点命中时保留整棵子树', () => {
    const result = outline(DOC);
    const filtered = filterOutline(result.roots, 'a');
    expect(filtered.map((item) => item.text)).toEqual(['A']);
    expect(filtered[0]?.children[0]?.children.map((item) => item.text)).toEqual(['C']);
  });

  it('大小写不敏感，无命中返回空树', () => {
    const result = outline(DOC);
    expect(filterOutline(result.roots, 'd').map((item) => item.text)).toEqual(['D']);
    expect(filterOutline(result.roots, 'zzz')).toEqual([]);
  });
});
