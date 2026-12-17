import type {
  ConsumeContext,
  ConsumeResult,
  ContinueContext,
  ContinueResult,
  OpenBlockView,
  RawLine,
} from '../plugin/types.js';
import type { Node, ParentNode } from '../types/node.js';

export interface OpenBlock {
  node: Node;
  isContainer: boolean;
  contentIndent: number;
  survivesBlankLine: boolean;
  /** 最近一行是否为空行（列表松紧判定用） */
  lastLineBlank: boolean;
  startOffset: number;
  endOffset: number;
  /** 叶子块累积的原始行 */
  lines: RawLine[];
  parentNode: ParentNode | null;
  canContain: ((type: string) => boolean) | null;
  cont: ((ctx: ContinueContext) => ContinueResult) | null;
  consume: ((ctx: ConsumeContext) => ConsumeResult) | null;
  view: OpenBlockView;
}

type OpenBlockInit = Omit<OpenBlock, 'view'>;

export function createOpenBlock(init: OpenBlockInit): OpenBlock {
  const block = { ...init } as OpenBlock;
  block.view = {
    get type(): string {
      return block.node.type;
    },
    get node(): Node {
      return block.node;
    },
    get isContainer(): boolean {
      return block.isContainer;
    },
    get contentIndent(): number {
      return block.contentIndent;
    },
    get lines(): readonly RawLine[] {
      return block.lines;
    },
    get startOffset(): number {
      return block.startOffset;
    },
    get endOffset(): number {
      return block.endOffset;
    },
  };
  return block;
}
