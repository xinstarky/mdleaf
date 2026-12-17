import type { Node, ParentNode, PluginInput } from '@mdleaf/core';
import { createProcessor, gfm, NestingLimitError, validateTree, visit } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';
import { makeRandom } from './helpers.js';

const TOKENS = [
  '*',
  '**',
  '_',
  '__',
  '`',
  '``',
  '~~',
  '[',
  ']',
  '(',
  ')',
  '!',
  '#',
  '###### ',
  '> ',
  '- ',
  '* ',
  '1. ',
  '    ',
  '\t',
  '|',
  '---',
  '***',
  ':::',
  '$',
  '$$',
  '<div>',
  '</div>',
  '<!--',
  '-->',
  '&amp;',
  '&',
  '&#0;',
  '&#xZZ;',
  '\\',
  '\\*',
  'http://example.com',
  'mailto:a@b.c',
  '[^1]',
  ']:',
  '](/u "t")',
  'a',
  ' ',
  '\n',
  '\n\n',
];

function generate(rand: () => number, tokens: number): string {
  let out = '';
  for (let i = 0; i < tokens; i++) {
    out += TOKENS[Math.floor(rand() * TOKENS.length)] ?? 'a';
  }
  return out;
}

function check(source: string, plugins?: PluginInput[]): void {
  const processor = plugins === undefined ? createProcessor() : createProcessor({ plugins });
  let tree: ReturnType<typeof processor.run>;
  try {
    tree = processor.run(processor.parse(source));
  } catch (error) {
    // 深层嵌套是刻意设的护栏，触发它说明行为正确
    if (error instanceof NestingLimitError) return;
    throw error;
  }

  expect(validateTree(tree), `validateTree: ${JSON.stringify(source)}`).toEqual([]);
  expect(processor.render(tree)).toBe(processor.render(tree));

  let nodes = 0;
  visit(tree, (node: Node, parent: ParentNode | null) => {
    nodes += 1;
    const start = node.position.start.offset;
    const end = node.position.end.offset;
    expect(start, `起点越界: ${node.type}`).toBeGreaterThanOrEqual(0);
    expect(end, `终点越界: ${node.type}`).toBeLessThanOrEqual(source.length);
    if (parent !== null) {
      expect(start, `子节点起点早于父节点`).toBeGreaterThanOrEqual(parent.position.start.offset);
      expect(end, `子节点终点晚于父节点`).toBeLessThanOrEqual(parent.position.end.offset);
    }
  });
  expect(nodes).toBeGreaterThan(0);
}

describe('随机测试', () => {
  it('核心语法在 600 个随机文档上稳定', () => {
    const rand = makeRandom(20261208);
    for (let caseIndex = 0; caseIndex < 600; caseIndex++) {
      check(generate(rand, 1 + Math.floor(rand() * 120)), undefined);
    }
  });

  it('开启 GFM 后同样稳定', () => {
    const rand = makeRandom(777);
    for (let caseIndex = 0; caseIndex < 400; caseIndex++) {
      check(generate(rand, 1 + Math.floor(rand() * 100)), gfm());
    }
  });

  it('随机文档换行风格不影响结构', () => {
    const rand = makeRandom(4242);
    for (let caseIndex = 0; caseIndex < 200; caseIndex++) {
      const source = generate(rand, 20 + Math.floor(rand() * 60));
      const processor = createProcessor();
      const withLf = processor.parse(source.replace(/\r\n?/gu, '\n'));
      const withCrlf = processor.parse(source.replace(/\n/gu, '\r\n'));
      expect(withCrlf.children.map((child) => child.type)).toEqual(
        withLf.children.map((child) => child.type),
      );
    }
  });
});
