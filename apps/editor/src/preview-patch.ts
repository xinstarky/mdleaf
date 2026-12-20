/**
 * 预览区增量更新：按顶层块的 id 复用 DOM。
 *
 * 内核已经给每个顶层块打上稳定 id（`blockAnchors`），这里用「块 id + 原始 HTML」
 * 判断是否变化：没变的块原样保留（滚动位置、高亮、公式、Mermaid SVG 都不丢），
 * 只替换发生变化的块。没有 id 的顶层块（例如原始 HTML 块）按内容比较，变化即替换。
 */

import { blockRemoteContent as blockRemoteContentInNodes } from './remote-content.js';

const signatures = new WeakMap<HTMLElement, Map<string, string>>();

export interface PreviewPatchOptions {
  /** 插入预览 DOM 前移除 http(s) 与协议相对资源地址，避免产生网络请求 */
  readonly blockRemoteContent?: boolean;
  /** 被阻止图片的本地化替代文字前缀 */
  readonly remoteBlockedLabel?: string;
}

function elementsOf(fragment: DocumentFragment): HTMLElement[] {
  return [...fragment.children] as HTMLElement[];
}

function keyOf(node: HTMLElement): string | null {
  if (node.id !== '') return `id:${node.id}`;
  // 代码块与表格会被包装一层，id 留在内部的原元素上；用内部 id 仍能命中
  const inner = node.querySelector<HTMLElement>('[id]');
  return inner?.id ? `id:${inner.id}` : null;
}

function blockRemoteImages(nodes: readonly HTMLElement[], options: PreviewPatchOptions): void {
  if (options.blockRemoteContent !== true) return;
  for (const node of nodes) {
    blockRemoteContentInNodes(node, { label: options.remoteBlockedLabel });
  }
}

function storeSignatures(container: HTMLElement, nodes: readonly HTMLElement[]): void {
  const map = new Map<string, string>();
  for (const node of nodes) {
    const key = keyOf(node);
    if (key !== null) map.set(key, node.outerHTML);
  }
  signatures.set(container, map);
}

/** 全量替换：首次加载、设置切换或主题切换时使用 */
export function replacePreview(
  container: HTMLElement,
  html: string,
  options: PreviewPatchOptions = {},
): HTMLElement[] {
  const template = document.createElement('template');
  template.innerHTML = html;
  const nodes = elementsOf(template.content);
  blockRemoteImages(nodes, options);
  container.replaceChildren(...nodes);
  storeSignatures(container, nodes);
  return nodes;
}

export interface PatchResult {
  /** 需要重新做渐进增强的块 */
  readonly changed: readonly HTMLElement[];
  /** 原样复用的块数量 */
  readonly reused: number;
}

/** 增量替换：返回需要重新增强的块，未变化的块保持原 DOM */
export function patchPreview(
  container: HTMLElement,
  html: string,
  options: PreviewPatchOptions = {},
): PatchResult {
  const template = document.createElement('template');
  template.innerHTML = html;
  const nextNodes = elementsOf(template.content);
  blockRemoteImages(nextNodes, options);
  const previous = signatures.get(container) ?? new Map<string, string>();
  const current = new Map<string, { node: HTMLElement; signature: string }>();
  for (const node of [...container.children] as HTMLElement[]) {
    const key = keyOf(node);
    if (key !== null) current.set(key, { node, signature: previous.get(key) ?? '' });
  }

  const changed: HTMLElement[] = [];
  const sequence: HTMLElement[] = [];
  let reused = 0;

  for (const fresh of nextNodes) {
    const key = keyOf(fresh);
    const signature = fresh.outerHTML;
    const existing = key === null ? undefined : current.get(key);
    if (existing !== undefined && existing.signature === signature) {
      sequence.push(existing.node);
      current.delete(key!);
      reused += 1;
    } else {
      sequence.push(fresh);
      changed.push(fresh);
    }
  }

  // 按目标顺序摆放：原地保留的节点不移动，新节点插入，多余节点最后统一移除
  let cursor = container.firstElementChild;
  for (const node of sequence) {
    if (node === cursor) {
      cursor = cursor.nextElementSibling;
      continue;
    }
    container.insertBefore(node, cursor);
  }
  while (cursor !== null) {
    const next = cursor.nextElementSibling;
    cursor.remove();
    cursor = next;
  }

  storeSignatures(container, nextNodes);
  return { changed, reused };
}
