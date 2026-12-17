import type { KnowledgeEntry, WorkspaceKnowledge } from './knowledge.js';

interface GraphNode {
  id: string;
  path: string;
  label: string;
  current: boolean;
  x: number;
  y: number;
}

interface GraphEdge {
  from: string;
  to: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const DEFAULT_WIDTH = 900;
const DEFAULT_HEIGHT = 600;
const PADDING = 36;
const FORCE_ITERATIONS = 200;
const CIRCLE_FALLBACK_THRESHOLD = 200;

function normalizeKey(path: string): string {
  const normalized = path
    .trim()
    .replace(/\\/gu, '/')
    .replace(/\/{2,}/gu, '/')
    .replace(/\/+$/u, '');
  return normalized.toLowerCase();
}

function baseName(path: string): string {
  const normalized = path.replace(/\\/gu, '/');
  return normalized.split('/').pop() ?? normalized;
}

function labelFor(entry: KnowledgeEntry): string {
  const title = entry.title.trim();
  if (title !== '') return title;
  const name = baseName(entry.path);
  return name.replace(/\.(?:md|markdown)$/iu, '');
}

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function positiveSize(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * 根据工作区知识索引构建关系图：每个文档一个节点，双链解析成功后连一条无向边。
 * 初始坐标与力导向布局都是确定性的（不使用随机数），便于测试与稳定展示。
 */
export function buildKnowledgeGraph(
  index: WorkspaceKnowledge,
  currentPath: string | null,
  width: number = DEFAULT_WIDTH,
  height: number = DEFAULT_HEIGHT,
): GraphData {
  const w = positiveSize(width, DEFAULT_WIDTH);
  const h = positiveSize(height, DEFAULT_HEIGHT);
  const currentKey = currentPath === null ? null : normalizeKey(currentPath);
  const nodes: GraphNode[] = [];
  const nodeIds = new Set<string>();
  for (const entry of index.entries) {
    const id = normalizeKey(entry.path);
    if (id === '' || nodeIds.has(id)) continue;
    nodeIds.add(id);
    nodes.push({
      id,
      path: entry.path,
      label: labelFor(entry),
      current: currentKey !== null && id === currentKey,
      x: 0,
      y: 0,
    });
  }

  const edges: GraphEdge[] = [];
  const seenEdges = new Set<string>();
  for (const entry of index.entries) {
    const from = normalizeKey(entry.path);
    if (!nodeIds.has(from)) continue;
    for (const link of entry.links) {
      const resolved = index.resolveLink(link, entry.path);
      if (resolved === null) continue;
      const target = normalizeKey(resolved.path);
      if (target === from || !nodeIds.has(target)) continue;
      const [first, second] = from < target ? [from, target] : [target, from];
      const key = `${first}\u0000${second}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      edges.push({ from: first, to: second });
    }
  }
  edges.sort((left, right) => {
    const byFrom = compareStrings(left.from, right.from);
    return byFrom !== 0 ? byFrom : compareStrings(left.to, right.to);
  });

  const graph: GraphData = { nodes, edges };
  layoutKnowledgeGraph(graph, w, h);
  return graph;
}

function placeOnCircle(nodes: readonly GraphNode[], width: number, height: number): void {
  const count = nodes.length;
  const centerX = width / 2;
  const centerY = height / 2;
  if (count <= 1) {
    const node = nodes[0];
    if (node !== undefined) {
      node.x = centerX;
      node.y = centerY;
    }
    return;
  }
  const radius = Math.min(width, height) * 0.38;
  for (let index = 0; index < count; index += 1) {
    const angle = (2 * Math.PI * index) / count - Math.PI / 2;
    const node = nodes[index]!;
    node.x = centerX + Math.cos(angle) * radius;
    node.y = centerY + Math.sin(angle) * radius;
  }
}

/**
 * 确定性力导向布局，就地写入节点的 x / y。
 * 相同输入重复调用得到相同坐标；节点数超过 200 时退化为圆布局避免 O(n²) 卡顿。
 */
export function layoutKnowledgeGraph(graph: GraphData, width: number, height: number): void {
  const w = positiveSize(width, DEFAULT_WIDTH);
  const h = positiveSize(height, DEFAULT_HEIGHT);
  const { nodes } = graph;
  const count = nodes.length;
  if (count === 0) return;

  placeOnCircle(nodes, w, h);
  if (count === 1 || count > CIRCLE_FALLBACK_THRESHOLD) return;

  const padX = Math.min(PADDING, w / 2);
  const padY = Math.min(PADDING, h / 2);
  const minX = padX;
  const maxX = Math.max(padX, w - padX);
  const minY = padY;
  const maxY = Math.max(padY, h - padY);
  const clampX = (value: number): number =>
    Number.isFinite(value) ? Math.min(maxX, Math.max(minX, value)) : w / 2;
  const clampY = (value: number): number =>
    Number.isFinite(value) ? Math.min(maxY, Math.max(minY, value)) : h / 2;

  const x = nodes.map((node) => clampX(node.x));
  const y = nodes.map((node) => clampY(node.y));
  const fx = new Array<number>(count).fill(0);
  const fy = new Array<number>(count).fill(0);
  const indexById = new Map<string, number>();
  for (let index = 0; index < count; index += 1) indexById.set(nodes[index]!.id, index);

  const edgePairs: Array<[number, number]> = [];
  for (const edge of graph.edges) {
    const from = indexById.get(edge.from);
    const to = indexById.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    edgePairs.push([from, to]);
  }

  const centerX = w / 2;
  const centerY = h / 2;
  const k = Math.sqrt((w * h) / count) * 0.5;

  for (let iteration = 0; iteration < FORCE_ITERATIONS; iteration += 1) {
    fx.fill(0);
    fy.fill(0);

    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        let dx = x[i]! - x[j]!;
        let dy = y[i]! - y[j]!;
        let distanceSquared = dx * dx + dy * dy;
        if (distanceSquared < 0.01) {
          dx = (i - j) * 0.1;
          dy = 0.1;
          distanceSquared = dx * dx + dy * dy;
        }
        const distance = Math.sqrt(distanceSquared);
        const repulsion = (k * k) / distance;
        const ux = dx / distance;
        const uy = dy / distance;
        fx[i]! += ux * repulsion;
        fy[i]! += uy * repulsion;
        fx[j]! -= ux * repulsion;
        fy[j]! -= uy * repulsion;
      }
    }

    for (const [from, to] of edgePairs) {
      const dx = x[to]! - x[from]!;
      const dy = y[to]! - y[from]!;
      const distanceSquared = dx * dx + dy * dy;
      const distance = Math.max(Math.sqrt(distanceSquared), 0.01);
      const attraction = distanceSquared / k;
      const ux = dx / distance;
      const uy = dy / distance;
      fx[from]! += ux * attraction;
      fy[from]! += uy * attraction;
      fx[to]! -= ux * attraction;
      fy[to]! -= uy * attraction;
    }

    const gravity = 0.05;
    for (let i = 0; i < count; i += 1) {
      fx[i]! += (centerX - x[i]!) * gravity;
      fy[i]! += (centerY - y[i]!) * gravity;
    }

    const temperature = Math.max(
      1,
      Math.min(w, h) * 0.05 * (1 - iteration / (FORCE_ITERATIONS + 1)),
    );
    for (let i = 0; i < count; i += 1) {
      const magnitude = Math.hypot(fx[i]!, fy[i]!);
      if (!Number.isFinite(magnitude) || magnitude <= 0) continue;
      const step = Math.min(magnitude, temperature);
      x[i] = clampX(x[i]! + (fx[i]! / magnitude) * step);
      y[i] = clampY(y[i]! + (fy[i]! / magnitude) * step);
    }
  }

  for (let index = 0; index < count; index += 1) {
    const node = nodes[index]!;
    node.x = clampX(x[index]!);
    node.y = clampY(y[index]!);
  }
}
