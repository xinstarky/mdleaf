import type { BlockRule, ParentNode, Plugin, RendererMap, Transform } from '@mdleaf/core';
import {
  createProcessor,
  PluginConflictError,
  PluginMissingError,
  PluginShapeError,
  PRIORITY,
  visit,
} from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

interface ContainerNode extends ParentNode {
  kind: string;
}

/** `:::note` 容器块：验证插件的四个挂点（语法、渲染、变换、消毒） */
const containerRule: BlockRule = {
  name: 'container',
  priority: PRIORITY.PLUGIN_BLOCK,
  trigger: ':',
  interruptsParagraph: true,
  tryStart(ctx) {
    const cursor = ctx.cursor;
    if (cursor.indent() > 3) return null;
    const rest = cursor.rest();
    const base = cursor.nextNonSpace() - cursor.index;
    if (!rest.startsWith(':::', base)) return null;

    const kind = rest.slice(base + 3).trim();
    if (kind === '') return null;

    const node = ctx.createNode('container', { kind, children: [] }) as ParentNode;
    return {
      mode: 'container',
      node,
      consumed: { chars: rest.length },
      continue(continueCtx) {
        const cur = continueCtx.cursor;
        const text = cur.rest();
        const at = cur.nextNonSpace() - cur.index;
        if (text.startsWith(':::', at) && text.slice(at + 3).trim() === '') {
          return { kind: 'close', consumed: { chars: text.length } };
        }
        return { kind: 'match' };
      },
    };
  },
};

const containerRenderers: RendererMap = {
  container: (node, ctx) => {
    const container = node as ContainerNode;
    return (
      `<div class="admonition"${ctx.attrs(node, 'div')}>\n` +
      `${ctx.renderChildren(container)}</div>\n`
    );
  },
};

const markContainers: Transform = (tree) => {
  visit(tree, (node) => {
    if (node.type !== 'container') return;
    node.data = {
      hProperties: {
        'data-kind': (node as ContainerNode).kind,
        onclick: 'alert(1)',
      },
    };
  });
};

const containerPlugin: Plugin = {
  name: 'container',
  blockRules: [containerRule],
  renderers: containerRenderers,
  transforms: [markContainers],
  sanitize: { attributes: { div: ['data-kind'] } },
};

describe('插件', () => {
  it('四个挂点同时生效', () => {
    const processor = createProcessor({ plugins: [containerPlugin] });
    expect(processor.toHtml(':::note\n正文\n:::\n')).toBe(
      '<div class="admonition" data-kind="note">\n<p>正文</p>\n</div>\n',
    );
  });

  it('插件规则不误吞核心语法', () => {
    const processor = createProcessor({ plugins: [containerPlugin] });
    expect(processor.toHtml(':::note\n# 标题\n:::\n')).toBe(
      '<div class="admonition" data-kind="note">\n<h1>标题</h1>\n</div>\n',
    );
    expect(processor.toHtml('普通段落 ::: 不是容器\n')).toBe('<p>普通段落 ::: 不是容器</p>\n');
  });

  it('消毒策略过滤插件注入的属性', () => {
    const processor = createProcessor({ plugins: [containerPlugin] });
    expect(processor.toHtml(':::note\nx\n:::\n')).not.toContain('onclick');
  });

  it('setup 钩子与 dispose', () => {
    let setupCalls = 0;
    let teardownCalls = 0;
    const plugin: Plugin = {
      name: 'lifecycle',
      setup() {
        setupCalls += 1;
        return () => {
          teardownCalls += 1;
        };
      },
    };
    const processor = createProcessor({ plugins: [plugin] });
    expect(setupCalls).toBe(0);
    processor.toHtml('x');
    expect(setupCalls).toBe(1);
    processor.dispose();
    expect(teardownCalls).toBe(1);
  });

  it('use() 注册，冻结后拒绝再注册', () => {
    const processor = createProcessor();
    processor.use(containerPlugin);
    expect(processor.toHtml(':::note\nx\n:::\n')).toContain('admonition');
    expect(() => processor.use(containerPlugin)).toThrow(/已冻结/);
  });

  it('依赖与互斥校验', () => {
    const needs: Plugin = { name: 'needs', requires: ['missing'] };
    expect(() => createProcessor({ plugins: [needs] }).toHtml('x')).toThrow(PluginMissingError);

    const a: Plugin = { name: 'a', conflicts: ['b'] };
    const b: Plugin = { name: 'b' };
    expect(() => createProcessor({ plugins: [a, b] }).toHtml('x')).toThrow(PluginConflictError);

    const dup: Plugin = { name: 'dup' };
    expect(() => createProcessor({ plugins: [dup, dup] }).toHtml('x')).toThrow(PluginConflictError);
  });

  it('同优先级且触发字符重叠时给出警告', () => {
    const first: Plugin = {
      name: 'first',
      blockRules: [{ name: 'r1', trigger: ':', tryStart: () => null }],
    };
    const second: Plugin = {
      name: 'second',
      blockRules: [{ name: 'r2', trigger: ':', tryStart: () => null }],
    };
    const processor = createProcessor({ plugins: [first, second] });
    expect(processor.warnings).toHaveLength(1);
    expect(processor.warnings[0]).toContain('first/r1');
  });

  it('后注册的渲染器覆盖先注册的', () => {
    const override: Plugin = {
      name: 'override',
      renderers: { paragraph: () => '<p>overridden</p>\n' },
    };
    const processor = createProcessor({ plugins: [override] });
    expect(processor.toHtml('x')).toBe('<p>overridden</p>\n');
  });

  it('注册项允许嵌套数组，预设可以直接放进列表', () => {
    const preset: Plugin[] = [
      { name: 'preset-a', renderers: { paragraph: () => '<p>A</p>\n' } },
      { name: 'preset-b', transforms: [(tree) => void tree] },
    ];
    const processor = createProcessor({ plugins: [preset, { name: 'extra' }] });
    expect(processor.toHtml('x')).toBe('<p>A</p>\n');
  });

  it('形状不对的注册项立刻报错', () => {
    expect(() => createProcessor({ plugins: [undefined as unknown as Plugin] })).toThrow(
      PluginShapeError,
    );
    expect(() => createProcessor().use(42 as unknown as Plugin)).toThrow(PluginShapeError);
  });
});
