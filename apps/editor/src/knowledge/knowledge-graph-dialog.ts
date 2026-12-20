import { downloadFile } from '../export/export.js';
import { t } from '../shared/i18n.js';
import type { WorkspaceKnowledge } from './knowledge.js';
import { buildKnowledgeGraph, type GraphData, layoutKnowledgeGraph } from './knowledge-graph.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CANVAS_WIDTH = 900;
const CANVAS_HEIGHT = 600;
const MAX_LABEL_LENGTH = 18;

export interface KnowledgeGraphDialogElements {
  dialog: HTMLDialogElement;
  closeButton: HTMLButtonElement;
  closeAction?: HTMLButtonElement;
  canvas: HTMLElement;
  exportButton: HTMLButtonElement;
  hint?: HTMLElement;
}

export interface KnowledgeGraphDialogOptions {
  elements: KnowledgeGraphDialogElements;
  onOpenFile: (path: string) => void;
  onExportSvg?: (svg: SVGSVGElement) => void;
}

export interface KnowledgeGraphDialog {
  open(index: WorkspaceKnowledge | null, currentPath: string | null): void;
  close(): void;
}

function truncateLabel(label: string): string {
  const trimmed = label.trim();
  if (trimmed.length <= MAX_LABEL_LENGTH) return trimmed;
  return `${trimmed.slice(0, MAX_LABEL_LENGTH - 1)}…`;
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  return element;
}

function renderGraph(
  canvas: HTMLElement,
  graph: GraphData,
  onOpenFile: (path: string) => void,
): void {
  const svg = createSvgElement('svg', {
    xmlns: SVG_NS,
    viewBox: `0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`,
    class: 'knowledge-graph-svg',
    role: 'img',
    'aria-label': t('知识关系图'),
  });
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));

  for (const edge of graph.edges) {
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    if (from === undefined || to === undefined) continue;
    const line = createSvgElement('line', {
      class: 'graph-edge',
      x1: String(from.x),
      y1: String(from.y),
      x2: String(to.x),
      y2: String(to.y),
    });
    svg.append(line);
  }

  for (const node of graph.nodes) {
    const group = createSvgElement('g', {
      class: node.current ? 'graph-node current' : 'graph-node',
      'data-path': node.path,
      tabindex: '0',
      role: 'button',
      'aria-label': node.label,
    });
    const circle = createSvgElement('circle', {
      class: node.current ? 'current' : 'graph-node-circle',
      cx: String(node.x),
      cy: String(node.y),
      r: node.current ? '14' : '10',
    });
    const text = createSvgElement('text', {
      class: 'graph-node-label',
      x: String(node.x),
      y: String(node.y + (node.current ? 14 : 10) + 14),
      'text-anchor': 'middle',
    });
    text.textContent = truncateLabel(node.label);
    const activate = (): void => onOpenFile(node.path);
    group.addEventListener('click', activate);
    group.addEventListener('keydown', (event: Event) => {
      const keyboard = event as KeyboardEvent;
      if (keyboard.key !== 'Enter' && keyboard.key !== ' ') return;
      keyboard.preventDefault();
      activate();
    });
    group.append(circle, text);
    svg.append(group);
  }

  canvas.replaceChildren(svg);
}

export function createKnowledgeGraphDialog(
  options: KnowledgeGraphDialogOptions,
): KnowledgeGraphDialog {
  const { elements } = options;

  function close(): void {
    if (elements.dialog.open) elements.dialog.close();
  }

  function open(index: WorkspaceKnowledge | null, currentPath: string | null): void {
    if (elements.hint !== undefined) {
      elements.hint.textContent = t('展示当前工作区文档之间的双链关系；点击节点可打开对应笔记。');
    }
    const graph =
      index === null
        ? { nodes: [], edges: [] }
        : buildKnowledgeGraph(index, currentPath, CANVAS_WIDTH, CANVAS_HEIGHT);
    const hasGraph = index !== null && graph.nodes.length > 0;
    elements.exportButton.disabled = !hasGraph;
    if (hasGraph) {
      layoutKnowledgeGraph(graph, CANVAS_WIDTH, CANVAS_HEIGHT);
      renderGraph(elements.canvas, graph, options.onOpenFile);
    } else {
      const empty = document.createElement('p');
      empty.className = 'knowledge-empty';
      empty.textContent = t('工作区暂无文档');
      elements.canvas.replaceChildren(empty);
    }
    if (!elements.dialog.open) elements.dialog.showModal();
  }

  elements.closeButton.addEventListener('click', () => {
    elements.dialog.close();
  });
  elements.closeAction?.addEventListener('click', () => {
    elements.dialog.close();
  });
  elements.dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    elements.dialog.close();
  });
  elements.dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    elements.dialog.close();
  });
  elements.exportButton.addEventListener('click', () => {
    const svg = elements.canvas.querySelector<SVGSVGElement>('svg');
    if (svg === null) return;
    if (options.onExportSvg !== undefined) {
      options.onExportSvg(svg);
      return;
    }
    const serialized = new XMLSerializer().serializeToString(svg);
    downloadFile('知识关系图.svg', serialized, 'image/svg+xml');
  });

  return { open, close };
}
