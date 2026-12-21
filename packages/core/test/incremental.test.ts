/**
 * 增量解析的**一致性**守卫：全部用例比的都是「增量 vs 整篇」两条路径的产物，
 * 两侧来自同一份内核实现。这意味着它抓的是「增量路径自己走偏」（区域切错、复用漏重解析、
 * 位置没平移），而**抓不到映射级的共同错误**——例如边界表整体错一位，
 * 增量与整篇会一起错，这里照样全绿。
 * 位置映射的**正确性**由 packages/core/test/gfm-tables.test.ts 里
 * 「节点区间必须回指真实源码」「格子内无无归属字符」那组平铺断言守，两边分工明确。
 *
 * 唯一的例外是 `非幂等 transform 会让增量与整篇不同` 那条用例：它**故意断言两者不同**，
 * 用来锁定 Transform 的幂等前提（契约写在 plugin/types.ts 与 processor.run()）。
 */
import type {
  BlockRule,
  InlineRule,
  Node,
  ParentNode,
  ParseEnv,
  Plugin,
  RendererMap,
  Root,
  SourceEdit,
  Text,
} from '@mdleaf/core';
import { createProcessor, gfm, PRIORITY, validateTree, visit } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';
import { makeRandom } from './helpers.js';

const KEY = 'testDefs';

interface Definition extends Node {
  readonly type: 'testDefinition';
  label: string;
}

function defsOf(env: ParseEnv): Map<string, Definition> {
  const existing = env[KEY];
  if (existing instanceof Map) return existing as Map<string, Definition>;
  const created = new Map<string, Definition>();
  env[KEY] = created;
  return created;
}

/**
 * 一个最小的「全文档定义」语法：`@词: 解释` 定义，正文里 `@词` 引用。
 * 它和脚注一样依赖 restoreEnv + incrementalKeys，用来在核心自己的测试里验证这两个挂点。
 */
const definitionRule: BlockRule = {
  name: 'test-definition',
  priority: PRIORITY.PLUGIN_BLOCK,
  trigger: '@',
  interruptsParagraph: true,
  tryStart(ctx) {
    const rest = ctx.cursor.rest();
    const match = /^@([^\s:]+):\s*(.*)$/.exec(rest.trimStart());
    if (match === null) return null;
    const node = ctx.createNode('testDefinition', {
      label: match[1],
      children: [],
    }) as Definition;
    defsOf(ctx.env).set(match[1] ?? '', node);
    return { mode: 'leaf', node, selfClosing: true, consumed: { chars: rest.length } };
  },
};

const referenceRule: InlineRule = {
  name: 'test-reference',
  priority: PRIORITY.PLUGIN_INLINE,
  trigger: '@',
  try(ctx) {
    const match = /^@([^\s:]+)/.exec(ctx.text.slice(ctx.pos));
    if (match === null) return null;
    if (!defsOf(ctx.env).has(match[1] ?? '')) return null;
    return { node: ctx.createNode('testRef', { label: match[1] }), consumed: match[0].length };
  },
};

const renderers: RendererMap = {
  testRef: (node) => `<i>${(node as Definition).label}</i>`,
  testDefinition: () => '',
};

const testPlugin: Plugin = {
  name: 'test-incremental',
  blockRules: [definitionRule],
  inlineRules: [referenceRule],
  renderers,
  incrementalKeys: [KEY],
  restoreEnv(env, kept) {
    const defs = defsOf(env);
    visit(kept, (node) => {
      if (node.type === 'testDefinition') defs.set((node as Definition).label, node as Definition);
    });
  },
};

const PLUGINS = () => [gfm(), testPlugin];

function assertSame(oldDoc: string, newDoc: string, edit: SourceEdit): void {
  const incremental = createProcessor({ plugins: PLUGINS() });
  const reference = createProcessor({ plugins: PLUGINS() });
  const expected = reference.toHtml(newDoc);
  incremental.toHtml(oldDoc);
  expect(incremental.toHtmlIncremental(newDoc, edit)).toBe(expected);
  expect(validateTree(incremental.run(incremental.parseIncremental(newDoc, edit)))).toEqual([]);
}

describe('增量解析（核心）', () => {
  it('编辑尾部块时前面的块被复用', () => {
    const doc = `${'# 段\n\n内容。\n\n'.repeat(12)}最后一行\n`;
    const next = doc.replace('最后一行', '最后一行改');
    const processor = createProcessor({ plugins: PLUGINS() });
    processor.toHtml(doc);
    processor.toHtmlIncremental(next, { start: doc.length - 5, oldEnd: doc.length - 5 });
    expect(processor.incrementalStats.incrementalParses).toBe(1);
    expect(processor.incrementalStats.reusedBlocks).toBeGreaterThan(20);
  });

  it('中部编辑留下大段尾部时主动全量，避免增量路径反而更慢', () => {
    const doc = '# 段\n\n内容。\n\n'.repeat(1_800);
    const marker = '内容。';
    const start = doc.indexOf(marker, Math.floor(doc.length * 0.45));
    const next = `${doc.slice(0, start)}已修改。${doc.slice(start + marker.length)}`;
    const processor = createProcessor({ plugins: PLUGINS() });
    processor.toHtml(doc);
    const before = processor.incrementalStats.fullParses;

    processor.toHtmlIncremental(next, { start, oldEnd: start + marker.length });

    expect(processor.incrementalStats.fullParses).toBe(before + 1);
    expect(processor.incrementalStats.incrementalParses).toBe(0);
  });

  it('保留区里的定义仍然能被尾部的新引用解析', () => {
    const doc = '@词: 解释\n\n第一段\n\n第二段\n';
    const next = `${doc.trimEnd()}\n\n再提到 @词 一次。\n`;
    assertSame(doc, next, { start: doc.length, oldEnd: doc.length });
    const processor = createProcessor({ plugins: PLUGINS() });
    processor.toHtml(doc);
    expect(processor.toHtmlIncremental(next, { start: doc.length, oldEnd: doc.length })).toContain(
      '<i>词</i>',
    );
  });

  it('删除定义会让早前的引用退回文本，且必须走全量', () => {
    const doc = '正文提到 @词。\n\n@词: 解释\n';
    const next = '正文提到 @词。\n';
    const processor = createProcessor({ plugins: PLUGINS() });
    processor.toHtml(doc);
    const before = processor.incrementalStats.fullParses;
    expect(processor.toHtmlIncremental(next, { start: 10, oldEnd: doc.length })).toBe(
      createProcessor({ plugins: PLUGINS() }).toHtml(next),
    );
    expect(processor.incrementalStats.fullParses).toBeGreaterThan(before);
  });

  it('改动吃掉空行时前一块一起重解析', () => {
    const doc = '段落一\n\n段落二\n\n段落三\n';
    const next = doc.replace('\n\n段落二\n', '\n段落二\n');
    assertSame(doc, next, { start: doc.indexOf('\n\n段落二'), oldEnd: doc.indexOf('段落二') + 4 });
  });

  it('引用式定义新增与删除都与整篇解析一致', () => {
    const doc = '看 [foo] 链接。\n\n尾段\n';
    const added = '看 [foo] 链接。\n\n[foo]: /bar\n\n尾段\n';
    assertSame(doc, added, { start: 14, oldEnd: 14 });
    assertSame(added, doc, { start: 14, oldEnd: 26 });
  });

  it('表格与代码块内部编辑', () => {
    const table = '| a | b |\n| - | - |\n| 1 | 2 |\n\n尾段\n';
    assertSame(table, table.replace('| 1 | 2 |', '| 10 | 2 |'), {
      start: table.indexOf('| 1'),
      oldEnd: table.indexOf('| 1') + 8,
    });
    const code = '前段\n\n```\ncode\n```\n\n尾段\n';
    assertSame(code, code.replace('code', 'codes'), {
      start: code.indexOf('code'),
      oldEnd: code.indexOf('code') + 4,
    });
  });

  it('起点之前的前缀不一致时退回全量', () => {
    const doc = '第一段\n\n第二段\n';
    const processor = createProcessor({ plugins: PLUGINS() });
    processor.toHtml(doc);
    // 声明的编辑区间与实际文本变化不一致（模拟调用方给错区间），结果仍须等于整篇解析
    const next = '改过的一段\n\n第二段\n';
    expect(processor.toHtmlIncremental(next, { start: 8, oldEnd: 8 })).toBe(
      createProcessor({ plugins: PLUGINS() }).toHtml(next),
    );
  });

  it('空文档与单行文档', () => {
    assertSame('', '# 标题\n', { start: 0, oldEnd: 0 });
    assertSame('# 标题\n', '# 标题改\n', { start: 2, oldEnd: 3 });
  });

  // S6 H2：Transform 契约的两条锁。
  it('transform 返回新树时，run 与 toHtml 都采用新树', () => {
    const boxRule: Plugin = {
      name: 'box-first-block',
      transforms: [
        (tree) => {
          const first = tree.children[0];
          if (first === undefined) return;
          const box = {
            type: 'box',
            children: (first as ParentNode).children,
            position: first.position,
          } as unknown as Node;
          // 返回新树而不是原地改：内核必须以返回的树为准
          return { ...tree, children: [box] } as Root;
        },
      ],
      renderers: {
        box: (node, ctx) => `<div class="box">${ctx.renderChildren(node as ParentNode)}</div>\n`,
      },
    };
    const processor = createProcessor({ plugins: [boxRule] });
    expect(processor.toHtml('**粗**\n')).toBe('<div class="box"><strong>粗</strong></div>\n');
    const tree = processor.run(processor.parse('x\n'));
    expect(tree.children[0]!.type).toBe('box');
    // 增量路径同样采用替换后的树
    const incremental = createProcessor({ plugins: [boxRule] });
    incremental.toHtml('第一段\n\n第二段\n');
    expect(
      incremental.toHtmlIncremental('第一段\n\n第二段改\n', { start: 10, oldEnd: 10 }),
    ).toContain('<div class="box">');
  });

  it('非幂等 transform 会让增量与整篇不同——这是写进契约的前提，不是内核缺陷', () => {
    // 增量解析复用上一轮的顶层节点对象，随后 run() 会对这批复用节点再次执行 transform。
    // 因此「相对当前状态再改一点」的实现必然叠加，内核不检测也不该检测：
    // 检测意味着给 transform 加"只跑一次"的状态，反而破坏合法的重复整理。
    // 契约见 plugin/types.ts 的 Transform 注释与 processor.run()。
    const append: Plugin = {
      name: 'non-idempotent',
      transforms: [
        (tree) => {
          visit(tree, (node) => {
            if (node.type === 'text') (node as Text).value += '@';
          });
        },
      ],
    };
    const base = '第一段\n\n第二段\n';
    const next = '第一段\n\n第二段改\n';
    const edit = { start: next.length - 1, oldEnd: next.length - 1 };

    const incremental = createProcessor({ plugins: [append] });
    incremental.toHtml(base);
    const incrementalOut = incremental.toHtmlIncremental(next, edit);
    const referenceOut = createProcessor({ plugins: [append] }).toHtml(next);

    // 被保留的第一段复用了上一轮的 text 节点，于是叠加出第二个 @
    expect(incrementalOut).toContain('第一段@@');
    expect(referenceOut).toContain('第一段@');
    expect(incrementalOut).not.toBe(referenceOut);
  });
});

/** 把树拍成「类型@源码区间」序列：增量与整篇必须逐节点同位置，不只看渲染结果 */
function shapeOf(tree: Root): string[] {
  const out: string[] = [];
  visit(tree, (node) => {
    out.push(`${node.type}@${node.position.start.offset}-${node.position.end.offset}`);
  });
  return out;
}

const FRAGMENTS = [
  '# 标题\n\n',
  '段落文字\n\n',
  '- 项目\n',
  '> 引用\n\n',
  '```\ncode\n```\n\n',
  '| a | b |\n| - | - |\n| 1 | 2 |\n\n',
  // 转义竖线族：单元格内容在行内解析前会被改写（\| → |），
  // 增量路径要与整篇在**位置**上也逐节点一致，只比 HTML 会漏掉错位
  '| \\|a | `c\\|d` |\n| - | - |\n| e\\| | f |\n\n',
  '段落里的 \\| 转义\n\n',
  '强调 *a* 与 \\| 混排\n\n',
  '[x]: /y\n\n',
  '看 [x] 链接\n\n',
  '@词: 解释\n\n',
  '提到 @词。\n\n',
  '    续行\n\n',
  '---\n\n',
  '1. 有序\n\n',
  '\n',
];

describe('增量解析随机测试（核心）', () => {
  it('300 轮随机编辑与整篇解析结果一致', () => {
    const rand = makeRandom(31337);
    const incremental = createProcessor({ plugins: PLUGINS() });
    const reference = createProcessor({ plugins: PLUGINS() });
    let doc = '起始文档\n\n段落\n';
    incremental.toHtml(doc);

    for (let round = 0; round < 300; round++) {
      const start = Math.floor(rand() * (doc.length + 1));
      const oldEnd = Math.min(doc.length, start + Math.floor(rand() * 12));
      const mode = rand();
      const inserted =
        mode < 0.5
          ? (FRAGMENTS[Math.floor(rand() * FRAGMENTS.length)] ?? '')
          : mode < 0.8
            ? '改'
            : '';
      const next = doc.slice(0, start) + inserted + doc.slice(oldEnd);
      const where = `第 ${round} 轮 旧=${JSON.stringify(doc)} 新=${JSON.stringify(next)} 编辑=[${start},${oldEnd})`;
      const incTree = incremental.run(incremental.parseIncremental(next, { start, oldEnd }));
      const refTree = reference.run(reference.parse(next));
      expect(incremental.render(incTree), `${where}（HTML）`).toBe(reference.render(refTree));
      // 位置逐节点比对：转义竖线这类「行内容被改写」的形态，真正的回归面在位置上
      expect(shapeOf(incTree), `${where}（位置）`).toEqual(shapeOf(refTree));
      expect(validateTree(incTree), `${where}（不变量）`).toEqual([]);
      doc = next;
    }
    // 必须真的走过增量路径，否则上面的比对会退化成「全量 == 全量」的空断言
    expect(incremental.incrementalStats.incrementalParses).toBeGreaterThan(50);
  });

  it('逐字符输入含转义竖线的表格：增量与整篇逐字节相同、位置零偏差', () => {
    const doc =
      '# 标题\n\n段落 a\\|b\n\n| 姓名 | 备注 |\n|:--|:-:|\n' +
      '| \\|张三 | `c\\|d` |\n| 李四 \\| | 尾格 \\|\\n\n> 引用 \\|\n\n- [ ] 项 \\|\n';
    const incremental = createProcessor({ plugins: PLUGINS() });
    const reference = createProcessor({ plugins: PLUGINS() });
    let current = '';
    for (let i = 0; i < doc.length; i++) {
      const next = current + doc.charAt(i);
      const incTree = incremental.run(incremental.parseIncremental(next, { start: i, oldEnd: i }));
      const refTree = reference.run(reference.parse(next));
      expect(incremental.render(incTree), `第 ${i} 步 HTML 不一致：${JSON.stringify(next)}`).toBe(
        reference.render(refTree),
      );
      expect(shapeOf(incTree), `第 ${i} 步位置不一致：${JSON.stringify(next)}`).toEqual(
        shapeOf(refTree),
      );
      expect(validateTree(incTree), `第 ${i} 步不变量破坏：${JSON.stringify(next)}`).toEqual([]);
      current = next;
    }
    expect(current).toBe(doc);
    // 每一键都只解析了一次；末行未闭合的键会合法退回全量，
    // 但多数步数必须真的走增量，否则这条用例只是在重复跑全量
    const stats = incremental.incrementalStats;
    expect(stats.incrementalParses + stats.fullParses).toBe(doc.length);
    expect(stats.incrementalParses).toBeGreaterThan(doc.length / 3);
    expect(stats.reusedBlocks).toBeGreaterThan(0);
  });

  it('增量解析出的树位置仍然自洽', () => {
    const rand = makeRandom(2024);
    const processor = createProcessor({ plugins: PLUGINS() });
    let doc = '# 标题\n\n段落 [x]。\n\n- 甲\n';
    processor.toHtml(doc);
    for (let round = 0; round < 60; round++) {
      const start = Math.floor(rand() * (doc.length + 1));
      const next = `${doc.slice(0, start)}写点东西${doc.slice(Math.min(doc.length, start + 3))}`;
      const tree: Root = processor.run(
        processor.parseIncremental(next, { start, oldEnd: start + 3 }),
      );
      expect(validateTree(tree)).toEqual([]);
      doc = next;
    }
  });

  it('追加文字可能让保留块懒续行时，增量与整篇逐字节一致', () => {
    for (const base of ['para\n***', '> a\n---', '- a\n***', 'a\n===']) {
      const next = `${base}x`;
      const incremental = createProcessor();
      incremental.parse(base);
      const incTree = incremental.run(
        incremental.parseIncremental(next, { start: base.length, oldEnd: base.length }),
      );
      const reference = createProcessor();
      const refTree = reference.parse(next);
      expect(incremental.render(incTree), JSON.stringify(next)).toBe(reference.render(refTree));
    }
  });

  it('仅 CR 换行的文档，增量解析行号与整篇一致', () => {
    const base = 'a\r\rb\r\r';
    const next = `${base}c`;
    const incremental = createProcessor();
    incremental.parse(base);
    const incTree = incremental.parseIncremental(next, {
      start: base.length,
      oldEnd: base.length,
    });
    const refTree = createProcessor().parse(next);
    expect(shapeOf(incTree)).toEqual(shapeOf(refTree));
  });
});
