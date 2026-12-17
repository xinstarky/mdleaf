import type { BlockRule, LiteralNode, Plugin, Root } from '@mdleaf/core';
import { PRIORITY } from '@mdleaf/core';

export interface FrontmatterNode extends LiteralNode {
  readonly type: 'frontmatter';
  /** 按分隔符判定：`---` → yaml，`+++` → toml */
  format: string;
  /** 解析出来的扁平字段，无法识别的行忽略 */
  fields: Record<string, string | string[]>;
}

export interface FrontmatterOptions {
  /** 设为 false 时不注册渲染器，节点交由调用方的渲染器处理 */
  render?: boolean;
}

const OPEN = '---';
const ALT = '+++';

/** 只解析 `key: value` 标量、`- item` 列表与 `[a, b]` 内联数组；嵌套结构留在 `value` 里 */
export function parseFields(body: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  let listKey: string | null = null;

  for (const raw of body.split(/\r?\n/u)) {
    const line = raw.replace(/\s+$/u, '');
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const item = /^\s+-\s+(.*)$/u.exec(line);
    if (item !== null && listKey !== null) {
      const list = out[listKey];
      if (Array.isArray(list)) list.push(unquote(item[1] ?? ''));
      continue;
    }

    const pair = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/u.exec(line);
    if (pair === null) {
      listKey = null;
      continue;
    }
    const key = pair[1] ?? '';
    const value = (pair[2] ?? '').trim();
    if (value === '') {
      out[key] = [];
      listKey = key;
      continue;
    }
    listKey = null;
    out[key] =
      value.startsWith('[') && value.endsWith(']')
        ? value
            .slice(1, -1)
            .split(',')
            .map((part) => unquote(part.trim()))
            .filter((part) => part !== '')
        : unquote(value);
  }
  return out;
}

function unquote(value: string): string {
  const quote = value.charAt(0);
  if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length > 1) {
    return value.slice(1, -1);
  }
  return value;
}

const frontmatterRule: BlockRule = {
  name: 'frontmatter',
  priority: PRIORITY.DOC_PREPROCESS,
  trigger: '-+',
  when: (ctx) => ctx.line.number === 1 && ctx.line.indent === 0,
  tryStart(ctx) {
    const text = ctx.line.text.trim();
    if (text !== OPEN && text !== ALT) return null;

    // 只认「下一行像键值对」或「紧接一个闭合分隔符」的开头，
    // 否则文档首行的 `---` 应当是分隔线（CommonMark 语义）。
    const next = ctx.peekLine();
    if (next === null) return null;
    const looksLikeData = /^[A-Za-z_][A-Za-z0-9_.-]*\s*[:=]/u.test(next.text);
    if (!looksLikeData && next.text.trim() !== text) return null;

    const node = ctx.createNode('frontmatter', {
      value: '',
      format: text === ALT ? 'toml' : 'yaml',
      fields: {},
    }) as FrontmatterNode;

    return {
      mode: 'leaf',
      node,
      consume(consumeCtx) {
        const line = consumeCtx.line;
        // 起始分隔符本身不算内容
        if (consumeCtx.first) {
          return { kind: 'keep', contentStart: line.end, contentEnd: line.end };
        }
        if (line.text.trim() === text) return { kind: 'close', consumedLine: true };
        node.value += `${node.value === '' ? '' : '\n'}${line.text}`;
        return { kind: 'keep', contentStart: line.start, contentEnd: line.end };
      },
    };
  },
};

/**
 * 文档开头的前置元数据块（`---` YAML / `+++` TOML）。
 * 节点保留在 AST 首位但不产出 HTML；字段用 `extractFrontmatter` 读取。
 * 内核零依赖，因此这里只做扁平键值解析，完整 YAML 请把 `node.value` 交给专门的解析器。
 */
export function frontmatter(options: FrontmatterOptions = {}): Plugin {
  return {
    name: 'frontmatter',
    blockRules: [frontmatterRule],
    ...(options.render === false ? {} : { renderers: { frontmatter: (): string => '' } }),
    transforms: [
      (tree) => {
        for (const child of tree.children) {
          if (child.type !== 'frontmatter') continue;
          const node = child as FrontmatterNode;
          node.fields = parseFields(node.value);
        }
      },
    ],
  };
}

/** 取文档头部的元数据节点（没有则返回 null） */
export function extractFrontmatter(tree: Root): FrontmatterNode | null {
  for (const child of tree.children) {
    if (child.type === 'frontmatter') return child as FrontmatterNode;
  }
  return null;
}
