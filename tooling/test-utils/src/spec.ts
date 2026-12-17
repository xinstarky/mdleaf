import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

interface SpecCase {
  readonly markdown: string;
  readonly html: string;
  readonly example: number;
  readonly start_line: number;
  readonly end_line: number;
  readonly section: string;
}

export function loadSpec(): SpecCase[] {
  const path = fileURLToPath(new URL('../fixtures/commonmark-spec.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as SpecCase[];
}

interface SpecFailure {
  readonly example: number;
  readonly section: string;
  readonly markdown: string;
  readonly expected: string;
  readonly actual: string;
}

interface SpecReport {
  readonly total: number;
  readonly passed: number;
  readonly failures: readonly SpecFailure[];
}

export function runSpec(
  cases: readonly SpecCase[],
  render: (markdown: string) => string,
  matches: (expected: string, actual: string) => boolean,
): SpecReport {
  const failures: SpecFailure[] = [];
  let passed = 0;
  for (const testCase of cases) {
    let actual: string;
    try {
      actual = render(testCase.markdown);
    } catch (error) {
      actual = `<<抛出异常: ${(error as Error).message}>>`;
    }
    if (matches(testCase.html, actual)) {
      passed += 1;
    } else {
      failures.push({
        example: testCase.example,
        section: testCase.section,
        markdown: testCase.markdown,
        expected: testCase.html,
        actual,
      });
    }
  }
  return { total: cases.length, passed, failures };
}

export function rate(report: SpecReport): number {
  return report.total === 0 ? 0 : report.passed / report.total;
}
