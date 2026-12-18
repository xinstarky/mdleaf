import type { ParentNode, Plugin, PluginInput, SourceEdit, Text } from '@mdleaf/core';
import { createProcessor, gfm, validateTree, visit } from '@mdleaf/core';
import { container, footnote, headingIds, math, toc } from '@mdleaf/plugins';
import { describe, expect, it } from 'vitest';

/** 先按旧文档解析一次，再拿编辑后的新文档走增量，两者输出必须逐字相同 */
function assertSame(
  oldDoc: string,
  newDoc: string,
  edit: SourceEdit,
  plugins?: PluginInput[],
): void {
  const incremental = createProcessor(plugins === undefined ? {} : { plugins });
  const reference = createProcessor(plugins === undefined ? {} : { plugins });
  const expected = reference.toHtml(newDoc);
  incremental.toHtml(oldDoc);
  const actual = incremental.toHtmlIncremental(newDoc, edit);
  expect(actual).toBe(expected);
  const tree = incremental.run(incremental.parseIncremental(newDoc, edit));
  expect(validateTree(tree)).toEqual([]);
}

function firstDiff(a: string, b: string): number {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
}

const EDIT_PLUGINS = () => [gfm(), headingIds(), toc(), container(), footnote(), math()];

describe('增量解析', () => {
  const base = '# 标题\n\n第一段文字。\n\n- 甲\n- 乙\n\n> 引用\n\n```\n代码\n```\n\n结尾段落。\n';

  it('段落中间插入', () => {
    const next = base.replace('第一段文字。', '第一段插入了一些文字。');
    assertSame(base, next, { start: 12, oldEnd: 12 }, EDIT_PLUGINS());
  });

  it('删除整块', () => {
    const next = base.replace('> 引用\n\n', '');
    assertSame(
      base,
      next,
      { start: base.indexOf('> 引用'), oldEnd: base.indexOf('> 引用') + 7 },
      EDIT_PLUGINS(),
    );
  });

  it('两块之间的空行里插入新块', () => {
    const at = base.indexOf('结尾段落。');
    const next = `${base.slice(0, at)}新段落。\n\n${base.slice(at)}`;
    assertSame(base, next, { start: at, oldEnd: at }, EDIT_PLUGINS());
  });

  it('编辑表格单元格', () => {
    const doc = '| a | b |\n| - | - |\n| 1 | 2 |\n\n尾段\n';
    const next = doc.replace('| 1 | 2 |', '| 10 | 20 |');
    assertSame(
      doc,
      next,
      { start: doc.indexOf('| 1'), oldEnd: doc.indexOf('| 1') + 8 },
      EDIT_PLUGINS(),
    );
  });

  it('编辑围栏代码块内部', () => {
    const doc = '前段\n\n```ts\nconst a = 1;\n```\n\n后段\n';
    const next = doc.replace('const a = 1;', 'const a = 22;');
    assertSame(
      doc,
      next,
      { start: doc.indexOf('1;'), oldEnd: doc.indexOf('1;') + 1 },
      EDIT_PLUGINS(),
    );
  });

  it('改动跨越多块时整块重解析', () => {
    const from = base.indexOf('- 甲');
    const to = base.indexOf('> 引用') + 7;
    const next = `${base.slice(0, from)}合并成一段\n${base.slice(to)}`;
    assertSame(base, next, { start: from, oldEnd: to }, EDIT_PLUGINS());
  });

  it('新增引用式定义会让早先的行内结果失效，必须退回全量', () => {
    const doc = '看 [foo] 这个链接。\n\n尾段\n';
    const next = '看 [foo] 这个链接。\n\n[foo]: /bar\n\n尾段\n';
    const processor = createProcessor();
    processor.toHtml(doc);
    const before = processor.incrementalStats.fullParses;
    expect(processor.toHtmlIncremental(next, { start: 18, oldEnd: 18 })).toBe(
      createProcessor().toHtml(next),
    );
    expect(processor.incrementalStats.fullParses).toBeGreaterThan(before);
  });

  it('删除脚注定义后正文里的引用退回成普通文本', () => {
    const doc = '正文[^1]引用。\n\n[^1]: 说明文字\n';
    const next = '正文[^1]引用。\n';
    assertSame(doc, next, { start: 12, oldEnd: doc.length }, EDIT_PLUGINS());
  });

  it('文档开头插入内容', () => {
    const next = `引言段落\n\n${base}`;
    assertSame(base, next, { start: 0, oldEnd: 0 }, EDIT_PLUGINS());
  });

  it('空文档开始输入', () => {
    const next = '# 第一个标题\n';
    assertSame('', next, { start: 0, oldEnd: 0 }, EDIT_PLUGINS());
  });

  it('CRLF 文档编辑后位置仍然指向原始源码', () => {
    const doc = '# 标题\r\n\r\n段落一\r\n\r\n段落二\r\n';
    const next = doc.replace('段落一', '段落一改过');
    assertSame(doc, next, { start: 10, oldEnd: 10 }, EDIT_PLUGINS());
  });

  it('普通段落编辑确实复用了前面的块', () => {
    const doc = `${'# 段\n\n内容。\n\n'.repeat(20)}最后一行\n`;
    const next = doc.replace('最后一行', '最后一行改');
    const processor = createProcessor({ plugins: EDIT_PLUGINS() });
    processor.toHtml(doc);
    processor.toHtmlIncremental(next, { start: doc.length - 5, oldEnd: doc.length - 5 });
    expect(processor.incrementalStats.incrementalParses).toBe(1);
    expect(processor.incrementalStats.reusedBlocks).toBeGreaterThan(20);
  });

  it('尾部块编辑时前面的块保持同一批对象', () => {
    const processor = createProcessor({ plugins: EDIT_PLUGINS() });
    const before = processor.parse(base);
    const firstBlock = before.children[0]!;
    const next = base.replace('结尾段落。', '结尾段落改了。');
    const tree = processor.parseIncremental(next, {
      start: base.indexOf('结尾段落。'),
      oldEnd: base.indexOf('结尾段落。') + 5,
    });
    expect(tree.children[0]).toBe(firstBlock);
    expect(tree.children.length).toBe(before.children.length);
  });
});

/** 随机编辑序列：增量结果必须始终等于整篇解析 */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const FRAGMENTS = [
  '# 标题\n\n',
  '段落文字\n\n',
  '- 项目\n',
  '> 引用\n\n',
  '```\ncode\n```\n\n',
  '| a | b |\n| - | - |\n| 1 | 2 |\n\n',
  '[x]: /y\n\n',
  '看 [x] 链接\n\n',
  '脚注[^a]。\n\n',
  '[^a]: 定义\n\n',
  ':::note 提示\n块\n:::\n\n',
  '$x+y$\n\n',
  '[[toc]]\n\n',
  '  续行\n\n',
  '\n',
  '---\n\n',
  '1. 有序\n\n',
];

describe('增量解析随机测试', () => {
  it('400 轮随机编辑与整篇解析结果一致', () => {
    const rand = makeRandom(90210);
    const plugins = EDIT_PLUGINS();
    const incremental = createProcessor({ plugins });
    const reference = createProcessor({ plugins });

    let doc = '起始文档\n\n段落\n';
    incremental.toHtml(doc);

    for (let round = 0; round < 400; round++) {
      const start = Math.floor(rand() * (doc.length + 1));
      const oldEnd = Math.min(doc.length, start + Math.floor(rand() * 12));
      const mode = rand();
      let inserted = '';
      if (mode < 0.45) inserted = FRAGMENTS[Math.floor(rand() * FRAGMENTS.length)] ?? '';
      else if (mode < 0.7) inserted = '改';
      const next = doc.slice(0, start) + inserted + doc.slice(oldEnd);

      const expected = reference.toHtml(next);
      const actual = incremental.toHtmlIncremental(next, { start, oldEnd });
      expect(
        actual,
        `第 ${round} 轮 旧=${JSON.stringify(doc)} 新=${JSON.stringify(next)} 编辑=[${start},${oldEnd})`,
      ).toBe(expected);
      doc = next;
    }
  });
});

describe('Transform 幂等前提（S6 H2）', () => {
  it('非幂等 transform 在增量路径上会叠加，与整篇不同——这是文档化的契约', () => {
    // 与 packages/core/test/incremental.test.ts 的同名用例配对：内核不禁止非幂等
    // transform，但把后果写进契约（plugin/types.ts 的 Transform / processor.run 的注释）。
    // 本包的 transform（headingIds、toc、footnote 编号）都必须是「整理式」的，
    // 这条用例锁定不满足前提时的可见后果，避免将来误以为内核会兜住。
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
    const base = '# 标题\n\n正文段落。\n\n尾段\n';
    const next = '# 标题\n\n正文段落。\n\n尾段改\n';
    const at = next.indexOf('尾段改') + 3;
    const incremental = createProcessor({ plugins: [append] });
    incremental.toHtml(base);
    const incrementalOut = incremental.toHtmlIncremental(next, { start: at, oldEnd: at });
    const referenceOut = createProcessor({ plugins: [append] }).toHtml(next);
    expect(incrementalOut).toContain('正文段落。@@');
    expect(referenceOut).toContain('正文段落。@');
    expect(incrementalOut).not.toBe(referenceOut);
  });
});

describe('脚注增量一致性与位置（S6 任务5）', () => {
  it('脚注文档走增量后 validateTree 仍为空，且与整篇逐字相同', () => {
    const base = '正文[^a] 引用。\n\n[^a]: 说明文字。\n\n尾段\n';
    const next = '正文[^a] 引用。\n\n[^a]: 说明文字。\n\n尾段改\n';
    // assertSame 里已经带 validateTree(tree) === []，这里显式再点一次脚注专属断言
    const incremental = createProcessor({ plugins: [footnote()] });
    incremental.toHtml(base);
    // SourceEdit 描述的是**旧文档**里的区间：'改' 插在 base 末尾换行之前
    const at = base.length - 1;
    const tree = incremental.run(incremental.parseIncremental(next, { start: at, oldEnd: at }));
    expect(validateTree(tree)).toEqual([]);
    // 合成小节不能被复用：每次由 transform 重建，否则一次编辑会攒出两个 footnotes 节点
    const sections = tree.children.filter((child) => child.type === 'footnotes');
    expect(sections.length).toBe(1);
    const html = incremental.render(tree);
    expect(html).toBe(createProcessor({ plugins: [footnote()] }).toHtml(next));
    // 合成小节在末尾且零宽，回链 id 唯一
    const section = tree.children.at(-1) as ParentNode & { data?: Record<string, unknown> };
    expect(section.type).toBe('footnotes');
    expect(section.data?.synthetic).toBe(true);
    expect(section.position.start.offset).toBe(section.position.end.offset);
  });

  it('脚注文档的增量编辑确实走增量路径，不因定义表被清空退回全量解析', () => {
    const base = '正文[^a] 引用。\n\n[^a]: 说明文字。\n\n尾段\n';
    const cases = [
      base.replace('尾段', '尾段改'),
      `${base}\n补充段落\n`,
      `${base}\n第二段[^a] 再引用。\n`,
    ];
    for (const next of cases) {
      const incremental = createProcessor({ plugins: [footnote()] });
      incremental.toHtml(base);
      const editStart = firstDiff(base, next);
      const html = incremental.toHtmlIncremental(next, {
        start: editStart,
        oldEnd: base.length,
      });
      expect(incremental.incrementalStats.incrementalParses).toBe(1);
      expect(incremental.incrementalStats.fullParses).toBe(0);
      expect(incremental.incrementalStats.reusedBlocks).toBeGreaterThanOrEqual(2);
      expect(html).toBe(createProcessor({ plugins: [footnote()] }).toHtml(next));
    }

    // 改动定义正文时切点落在文档首块之前，允许退回全量解析，但输出必须一致
    const defNext = base.replace('说明文字', '说明文字改');
    const defProcessor = createProcessor({ plugins: [footnote()] });
    defProcessor.toHtml(base);
    const defHtml = defProcessor.toHtmlIncremental(defNext, {
      start: firstDiff(base, defNext),
      oldEnd: base.length,
    });
    expect(defHtml).toBe(createProcessor({ plugins: [footnote()] }).toHtml(defNext));
  });
});

describe('标题锚点增量一致性', () => {
  it('增量解析不会让重复标题得到相同 id', () => {
    const doc = '# 安装\n\n# 安装\n\n尾段\n';
    const next = doc.replace('尾段', '尾段改');
    const processor = createProcessor({ plugins: [headingIds()] });
    processor.toHtml(doc);
    const html = processor.toHtmlIncremental(next, {
      start: doc.indexOf('尾段'),
      oldEnd: doc.indexOf('尾段') + 2,
    });
    expect((html.match(/id="安装"/gu) ?? []).length).toBe(1);
    expect(html).toContain('id="安装-1"');
  });
});
