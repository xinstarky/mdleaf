import { readFileSync } from 'node:fs';
import { createProcessor, gfm } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';
import { loadSpec, runSpec } from '../src/spec.js';

const processor = createProcessor({ html: 'allow', sanitize: false, plugins: gfm() });
const allCases = loadSpec();
const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
const readmeEn = readFileSync(new URL('../../../README.en.md', import.meta.url), 'utf8');

describe('GFM 对 CommonMark 规范的影响', () => {
  /** 与 presets/gfm.ts 里 gfmTagfilter 同一份名单：用来逐例证明差异只由 tagfilter 造成 */
  const TAGFILTER =
    /<(title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)(?=[\s/>])/giu;

  it('652 个用例中 641 个精确通过：5 例 Autolinks + 6 例 tagfilter，归属逐例可查', () => {
    const report = runSpec(
      allCases,
      (markdown) => processor.toHtml(markdown),
      (expected, actual) => expected === actual,
    );
    expect(report.total).toBe(652);
    expect(report.passed).toBe(641);
    expect(report.failures.map((failure) => failure.section)).toEqual([
      'HTML blocks',
      'HTML blocks',
      'HTML blocks',
      'HTML blocks',
      'HTML blocks',
      'HTML blocks',
      'Autolinks',
      'Autolinks',
      'Autolinks',
      'Autolinks',
      'Autolinks',
    ]);

    // tagfilter 那 6 例必须**只是**九个标签的 `<` 被转义：把 CommonMark 的期望
    // 施加同一条改写后与我们的输出逐字节相同，就证明不是解析行为的连带漂移。
    const htmlBlocks = report.failures.filter((failure) => failure.section === 'HTML blocks');
    expect(htmlBlocks.map((failure) => failure.example)).toEqual([170, 171, 172, 173, 176, 178]);
    for (const failure of htmlBlocks) {
      expect(failure.actual, `例 #${String(failure.example)} 的差异不止 tagfilter`).toBe(
        failure.expected.replace(TAGFILTER, '&lt;$1'),
      );
    }

    // 关掉 tagfilter 必须回到 S4 之前的口径：647/652，差异只剩 Autolinks。
    // 这条断言把「641 里的 6 例减少」严格归因给 tagfilter，而不是笼统的"预期差异"。
    const noTagfilter = createProcessor({
      html: 'allow',
      sanitize: false,
      plugins: gfm({ tagfilter: false }),
    });
    const baseline = runSpec(
      allCases,
      (markdown) => noTagfilter.toHtml(markdown),
      (expected, actual) => expected === actual,
    );
    expect(baseline.passed).toBe(647);
    expect([...new Set(baseline.failures.map((failure) => failure.section))]).toEqual([
      'Autolinks',
    ]);

    expect(readme).toContain(`${report.passed}/${report.total}`);
    // 英文 README 必须带上同样的数字：641/652 与关掉 tagfilter 后的 647/652
    expect(readmeEn).toContain(`${report.passed}/${report.total}`);
    expect(readmeEn).toContain(`${baseline.passed}/${baseline.total}`);
  });
});
