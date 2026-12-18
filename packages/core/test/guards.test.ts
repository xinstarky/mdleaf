import type { BlockRule, ParentNode, Plugin, Text } from '@mdleaf/core';
import {
  createProcessor,
  gfm,
  MdError,
  NestingLimitError,
  TokenizerStallError,
} from '@mdleaf/core';
import { describe, expect, it } from 'vitest';

describe('健壮性', () => {
  // 这条只覆盖**块级**：`maxNesting` 是块级容器深度上限，炸点在 parse 阶段，
  // 与渲染递归无关——行内深嵌套的渲染护栏见下面 S6 H1 那两条用例。
  it('块级嵌套超过 maxNesting 时在 parse 阶段抛 NestingLimitError，而不是爆栈', () => {
    const processor = createProcessor();
    const source = `${'>'.repeat(600)} x\n`;
    expect(() => processor.parse(source)).toThrow(NestingLimitError);
    // 块级上限管不到行内结构，这正是 H1 需要单独加渲染护栏的原因
    expect(() => processor.parse('普通段落\n')).not.toThrow();
  });

  it('上限内的深层嵌套可以正常解析', () => {
    const processor = createProcessor({ maxNesting: 5000 });
    const tree = processor.parse(`${'>'.repeat(2000)} x\n`);
    expect(tree.children[0]!.type).toBe('blockquote');
  });

  // 审计 H1：`maxNesting` 只约束块级容器，行内结构（嵌套强调 / 嵌套链接）不受限。
  // 实测（vitest / src 口径）：`'**'.repeat(n)` 在 n≥2200 时 parse 仍成功、渲染递归跑爆栈，
  // 抛出的是 RangeError——不属于 MdError 家族，上层（编辑器 describeRenderError）认不出来。
  it('行内深嵌套渲染抛 NestingLimitError，而不是 RangeError（S6 H1）', () => {
    const source = `${'**'.repeat(3000)}a${'**'.repeat(3000)}\n`;
    const processor = createProcessor();
    expect(() => processor.toHtml(source)).toThrow(NestingLimitError);
    expect(() => processor.toHtml(source)).toThrow(MdError);
    // 关键：漏出来的不能是裸 RangeError
    try {
      processor.toHtml(source);
      expect.unreachable('深嵌套必须被护栏拦下');
    } catch (error) {
      expect(error).toBeInstanceOf(NestingLimitError);
      expect(error).not.toBeInstanceOf(RangeError);
    }
  });

  it('手工构造的超深 AST 直接渲染也被翻译（护栏余量之外的路径）', () => {
    // 每层节点消耗的栈帧数取决于渲染器实现，固定的节点深度上限只是概率性余量：
    // 实测「emphasis 链 2100 层」会先跑爆栈、来不及触达 2048 的判定，
    // 所以 renderTree 入口还要把栈溢出翻译成 NestingLimitError。
    const point = { line: 1, column: 1, offset: 0 };
    let node: unknown = { type: 'text', value: 'a', position: { start: point, end: point } };
    for (let index = 0; index < 4000; index++) {
      node = { type: 'emphasis', children: [node], position: { start: point, end: point } };
    }
    const tree = {
      type: 'root',
      children: [node],
      position: { start: point, end: point },
    } as unknown as Parameters<ReturnType<typeof createProcessor>['render']>[0];
    expect(() => createProcessor().render(tree)).toThrow(NestingLimitError);
  });

  it('护栏不影响合法深度：几百层嵌套强调与深引用照常渲染', () => {
    const strong = createProcessor().toHtml(`${'**'.repeat(300)}a${'**'.repeat(300)}\n`);
    expect(strong.match(/<strong>/gu)?.length).toBe(300);
    const deep = createProcessor({ maxNesting: 5000 });
    const out = deep.toHtml(`${'>'.repeat(500)} x\n`);
    expect(out.match(/<blockquote>/gu)?.length).toBe(500);
  });

  it('病态的插件规则不会造成死循环', () => {
    const badRule: BlockRule = {
      name: 'bad',
      trigger: 'x',
      tryStart(ctx) {
        const node = ctx.createNode('bad', { children: [] }) as ParentNode;
        return {
          mode: 'container',
          node,
          canContain: () => false,
          continue: () => ({ kind: 'match' }),
        };
      },
    };
    const plugin: Plugin = { name: 'bad', blockRules: [badRule] };
    const processor = createProcessor({ plugins: [plugin] });
    expect(() => processor.parse('x\n')).toThrow(TokenizerStallError);
  });

  // 审计 M1：连续引用定义曾按「每条重新拼到段尾」实现，2 万条实测 15 秒。
  // lrd.ts 改成整段只拼一次、按绝对偏移推进之后应当是线性；这条断言把复杂度钉住。
  it('8000 条连续引用定义不再退化为 O(n²)', () => {
    const count = 8000;
    const source = `${Array.from({ length: count }, (_, index) => `[k${String(index)}]: /u${String(index)}`).join('\n')}\n`;
    expect(source.length).toBeGreaterThan(120_000);
    const processor = createProcessor();
    const started = Date.now();
    const html = processor.toHtml(source);
    const elapsed = Date.now() - started;
    // 全部定义都被识别：段落整体消失，只剩文末的空输出
    expect(html.trim()).toBe('');
    // 旧实现同量级要 6 秒以上（15 秒是 2 万条），线性实现应在几十毫秒级
    expect(elapsed, `耗时 ${elapsed.toFixed(1)} ms，疑似再次退化`).toBeLessThan(1500);
  });

  it('十万字符文档不出现 O(n²) 退化', () => {
    const processor = createProcessor();
    const source = `${'- item\n\n> quote\n\n```\ncode\n```\n\n'.repeat(4000)}`;
    expect(source.length).toBeGreaterThan(100_000);

    const started = Date.now();
    const tree = processor.parse(source);
    const elapsed = Date.now() - started;

    expect(tree.children.length).toBeGreaterThan(10_000);
    expect(elapsed).toBeLessThan(5000);
  });

  it('病态链接目标不会让每个 `]` 都扫到文末', () => {
    const processor = createProcessor();
    // 这两类输入在旧实现里是 O(n²)：没有右括号，或括号永远不平衡
    const sources = ['[a]('.repeat(25_000), '[a](foo'.repeat(12_500)];
    const started = Date.now();
    for (const source of sources) {
      expect(source.length).toBeGreaterThan(80_000);
      expect(processor.toHtml(source)).toContain('[a]');
    }
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('病态链接前缀不会吞掉后续正常链接', () => {
    const processor = createProcessor();
    const source = `${'[a]('.repeat(10_000)}[ok](/url)\n`;
    expect(processor.toHtml(source)).toContain('<a href="/url">ok</a>');
  });

  it('深层嵌套方括号 + 引用定义不会重复规范化超长标签', () => {
    const processor = createProcessor();
    const source = `[foo]: /url\n\n${'['.repeat(50_000)}${']'.repeat(50_000)}`;
    const started = Date.now();
    expect(processor.toHtml(source)).toContain('[');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('实体名命中 Object.prototype 时按普通文本处理，不崩溃', () => {
    const processor = createProcessor();
    for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
      expect(() => processor.toHtml(`&${name};`)).not.toThrow();
      expect(processor.toHtml(`&${name};`)).toContain(`&amp;${name};`);
    }
  });

  it('大量连续引用定义不爆调用栈且保持线性', () => {
    const count = 60_000;
    const source = `${Array.from({ length: count }, (_, index) => `[k${String(index)}]: /u${String(index)}`).join('\n')}\n`;
    const processor = createProcessor();
    const started = Date.now();
    expect(() => processor.toHtml(source)).not.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('大量 GFM 自动链接不会因展开参数爆栈', () => {
    const processor = createProcessor({ plugins: [gfm()] });
    const source = 'a@b.co '.repeat(20_000);
    const started = Date.now();
    expect(() => processor.toHtml(source)).not.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('未闭合的内联 HTML 注释 / 处理指令不会退化为 O(n²)', () => {
    const processor = createProcessor();
    const started = Date.now();
    expect(processor.toHtml(`x${'<!--'.repeat(20_000)}`)).toContain('&lt;!--');
    expect(processor.toHtml(`x${'<?'.repeat(20_000)}`)).toContain('&lt;?');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('行内深嵌套解析阶段抛 MdError，而不是裸 RangeError', () => {
    const processor = createProcessor();
    const source = `${'*a '.repeat(4000)} a${'*'.repeat(4000)}`;
    let caught: unknown;
    try {
      processor.toHtml(source);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MdError);
    expect(caught).not.toBeInstanceOf(RangeError);
  });

  it('NUL 字符被替换为 U+FFFD，且不破坏 offset', () => {
    const processor = createProcessor();
    const source = 'a\0b\n';
    const tree = processor.parse(source);
    const paragraph = tree.children[0] as ParentNode;
    expect((paragraph.children[0] as Text).value).toBe('a\uFFFDb');
    expect(paragraph.position.end.offset).toBe(3);
  });

  it('空文档与只有空行的文档', () => {
    const processor = createProcessor();
    expect(processor.toHtml('')).toBe('');
    expect(processor.toHtml('\n\n\n')).toBe('');
  });
});
