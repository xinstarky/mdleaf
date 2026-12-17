import { readFileSync } from 'node:fs';
import { createProcessor } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';
import { loadSpec, rate, runSpec } from '../src/spec.js';

// 规范跑测只衡量解析与渲染：消毒策略会按设计丢弃未知协议，这里关掉
const processor = createProcessor({ html: 'allow', sanitize: false });
const allCases = loadSpec();
const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
const readmeEn = readFileSync(new URL('../../../README.en.md', import.meta.url), 'utf8');

describe('CommonMark 0.31.2', () => {
  it('规范固件包含 652 个用例', () => {
    expect(allCases).toHaveLength(652);
  });

  it('全部 652 个用例都能解析，不抛异常', () => {
    const report = runSpec(
      allCases,
      (markdown) => processor.toHtml(markdown),
      () => true,
    );
    const crashed = report.failures.filter((failure) => failure.actual.startsWith('<<抛出异常'));
    expect(crashed).toEqual([]);
  });

  it('全部 652 个用例精确 HTML 通过', () => {
    const report = runSpec(
      allCases,
      (markdown) => processor.toHtml(markdown),
      (expected, actual) => expected === actual,
    );
    expect(report.failures).toEqual([]);
    expect(rate(report)).toBe(1);
    expect(readme).toContain(`**${report.passed}/${report.total}（100%）**`);
    // 英文 README 的对应数字（措辞见 README.en.md）
    expect(readmeEn).toContain(`**${report.passed}/${report.total} (100%)**`);
  });
});
