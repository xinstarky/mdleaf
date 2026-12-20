import { describe, expect, it } from 'vitest';
import { createKnowledgeIndex, type KnowledgeEntry } from '../../src/knowledge/knowledge.js';
import { buildKnowledgeGraph, layoutKnowledgeGraph } from '../../src/knowledge/knowledge-graph.js';

const ROOT = '/docs';

function indexOf(entries: KnowledgeEntry[]) {
  return createKnowledgeIndex(entries, ROOT);
}

describe('buildKnowledgeGraph', () => {
  it('构建节点、去重无向边、忽略自链与未解析链接', () => {
    const index = indexOf([
      { path: '/docs/a.md', title: 'Alpha', tags: [], links: ['b', 'B', 'a', 'missing'] },
      { path: '/docs/b.md', title: 'Beta', tags: [], links: ['a'] },
      { path: '/docs/c.md', title: '', tags: [], links: [] },
    ]);
    const graph = buildKnowledgeGraph(index, '/docs/b.md');
    expect(graph.nodes.map((node) => node.path)).toEqual([
      '/docs/a.md',
      '/docs/b.md',
      '/docs/c.md',
    ]);
    expect(graph.nodes.map((node) => node.label)).toEqual(['Alpha', 'Beta', 'c']);
    expect(graph.nodes.map((node) => node.current)).toEqual([false, true, false]);
    expect(graph.edges).toEqual([{ from: '/docs/a.md', to: '/docs/b.md' }]);
  });

  it('保留孤立节点且单节点居中', () => {
    const single = buildKnowledgeGraph(
      indexOf([{ path: '/docs/only.md', title: 'Only', tags: [], links: [] }]),
      null,
      400,
      300,
    );
    expect(single.nodes).toHaveLength(1);
    expect(single.nodes[0]?.x).toBe(200);
    expect(single.nodes[0]?.y).toBe(150);
    expect(single.edges).toEqual([]);
  });

  it('确定性输出且坐标有限并限制在画布范围内', () => {
    const index = indexOf([
      { path: '/docs/a.md', title: 'A', tags: [], links: ['b', 'c'] },
      { path: '/docs/b.md', title: 'B', tags: [], links: ['c'] },
      { path: '/docs/c.md', title: 'C', tags: [], links: ['d'] },
      { path: '/docs/d.md', title: 'D', tags: [], links: [] },
    ]);
    const first = buildKnowledgeGraph(index, '/docs/a.md', 400, 300);
    const second = buildKnowledgeGraph(index, '/docs/a.md', 400, 300);
    expect(first).toEqual(second);
    for (const node of first.nodes) {
      expect(Number.isFinite(node.x)).toBe(true);
      expect(Number.isFinite(node.y)).toBe(true);
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.x).toBeLessThanOrEqual(400);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeLessThanOrEqual(300);
    }
    // 再次布局结果不变
    const snapshot = first.nodes.map((node) => ({ x: node.x, y: node.y }));
    layoutKnowledgeGraph(first, 400, 300);
    expect(first.nodes.map((node) => ({ x: node.x, y: node.y }))).toEqual(snapshot);
  });

  it('节点数超过 200 时退化为圆布局且稳定', () => {
    const many: KnowledgeEntry[] = [];
    for (let i = 0; i < 205; i += 1) {
      many.push({ path: `/docs/n${i}.md`, title: `N${i}`, tags: [], links: [] });
    }
    const index = indexOf(many);
    const graph = buildKnowledgeGraph(index, null, 900, 600);
    expect(graph.nodes).toHaveLength(205);
    expect(graph.edges).toEqual([]);
    const again = buildKnowledgeGraph(index, null, 900, 600);
    expect(graph).toEqual(again);
    for (const node of graph.nodes) {
      expect(Number.isFinite(node.x)).toBe(true);
      expect(Number.isFinite(node.y)).toBe(true);
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.x).toBeLessThanOrEqual(900);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeLessThanOrEqual(600);
    }
  });
});
