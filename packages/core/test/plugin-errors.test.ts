import type { Node, Plugin, Text } from '@mdleaf/core';
import { createProcessor, MissingRendererError, PluginShapeError, visit } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

/**
 * 审计 M2：插件挂点错误隔离。
 *
 * 默认（非 strict）：`setup` / 行内规则 / transform / 渲染器 / inlinePostProcess 任一抛错，
 * 只跳过该挂点并留一条 `severity: 'error'` 诊断，渲染继续——编辑器里"内容还在"比
 * "整页错误"重要。strict: true 保留原来的 fail-fast。
 * 内核自身的护栏类错误（MdError 家族、RangeError、TypeError）不在吞掉的范围内。
 */

const brokenPlugin = (): Plugin => ({
  name: 'broken',
  setup: () => {
    throw new Error('setup 炸了');
  },
  transforms: [
    () => {
      throw new Error('transform 炸了');
    },
  ],
  inlineRules: [
    {
      name: 'bad-inline',
      trigger: 'q',
      try: () => {
        throw new Error('rule 炸了');
      },
    },
  ],
  inlinePostProcess: [
    () => {
      throw new Error('post 炸了');
    },
  ],
  renderers: {
    paragraph: () => {
      throw new Error('renderer 炸了');
    },
  },
});

describe('插件错误隔离（S6 M2）', () => {
  it('五类挂点抛错都不终止渲染，并且各留一条诊断', () => {
    const processor = createProcessor({ plugins: [brokenPlugin()] });
    const out = processor.toHtml('q 一段文字\n');
    // 段落渲染器降级为透传子节点：丢的是 <p>，内容还在
    expect(out).toContain('一段文字');
    expect(out).not.toContain('<p>');
    const messages = processor.diagnostics.map((item) => item.message).join('\n');
    for (const expected of [
      'setup 炸了',
      'transform 炸了',
      'rule 炸了',
      'post 炸了',
      'renderer 炸了',
    ]) {
      expect(messages, `诊断里应包含 ${expected}`).toContain(expected);
    }
    expect([...new Set(processor.diagnostics.map((item) => item.source))]).toEqual(['broken']);
    expect(processor.diagnostics.every((item) => item.severity === 'error')).toBe(true);
  });

  it('strict: true 时仍然 fail-fast（默认行为可回退）', () => {
    expect(() =>
      createProcessor({ plugins: [brokenPlugin()], strict: true }).toHtml('q 一段文字\n'),
    ).toThrow('setup 炸了');

    const badRender: Plugin = {
      name: 'bad-render',
      renderers: {
        paragraph: () => {
          throw new Error('renderer 炸了');
        },
      },
    };
    expect(() => createProcessor({ plugins: [badRender], strict: true }).toHtml('x\n')).toThrow(
      'renderer 炸了',
    );
    // 非 strict：降级为透传子节点，输出只剩内容（段落尾随换行随 <p> 一起丢），并留下一条诊断
    const lenient = createProcessor({ plugins: [badRender] });
    expect(lenient.toHtml('x\n')).toBe('x');
    expect(lenient.diagnostics.length).toBe(1);
    expect(lenient.diagnostics[0]?.message).toContain('renderer 炸了');
  });

  it('内核护栏错误不被隔离吞掉（M2 与 H1 的边界）', () => {
    // 缺渲染器属于 MdError 家族：吞掉它会让"结构失败"伪装成"正常输出"
    const badNode: Plugin = {
      name: 'bad-node',
      renderers: {
        paragraph: (_node, ctx) =>
          ctx.renderNode({ type: 'no-such-type', children: [] } as unknown as Node),
      },
    };
    expect(() => createProcessor({ plugins: [badNode] }).toHtml('x\n')).toThrow(
      MissingRendererError,
    );
  });

  it('坏插件与好插件共存时，好插件照常生效', () => {
    const good: Plugin = {
      name: 'good',
      transforms: [
        (tree) => {
          visit(tree, (node) => {
            if (node.type === 'text') (node as Text).value = (node as Text).value.toUpperCase();
          });
        },
      ],
    };
    const bad: Plugin = {
      name: 'bad',
      transforms: [
        () => {
          throw new Error('只坏我自己');
        },
      ],
    };
    expect(createProcessor({ plugins: [bad, good] }).toHtml('abc\n')).toBe('<p>ABC</p>\n');
    // 形状错误仍然直接抛（那是注册期问题，不是运行时挂点错误）
    expect(() => createProcessor().use(42 as unknown as Plugin)).toThrow(PluginShapeError);
  });

  it('诊断按解析隔离：下一次解析不会带上上一次的记录', () => {
    const bad: Plugin = {
      name: 'once-bad',
      transforms: [
        (tree) => {
          if (tree.children.length === 1) throw new Error('只在单块文档炸');
        },
      ],
    };
    const processor = createProcessor({ plugins: [bad] });
    expect(processor.toHtml('单块\n')).toContain('<p>');
    expect(processor.diagnostics.length).toBe(1);
    expect(processor.toHtml('两块\n\n再一段\n')).toContain('再一段');
    expect(processor.diagnostics.length).toBe(0);
  });
});
