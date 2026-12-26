/**
 * 比较两次性能基准产物。默认允许 60% 的相对回退，避免共享 CI runner 的
 * 轻微硬件波动误报，同时拦截数量级退化。
 *
 *   node tooling/bench-compare.mjs current.json previous.json [--tolerance 1.6]
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function readReport(path) {
  const report = JSON.parse(readFileSync(path, 'utf8'));
  if (
    report === null ||
    typeof report !== 'object' ||
    report.version !== 1 ||
    !Array.isArray(report.results) ||
    !Array.isArray(report.incremental)
  ) {
    throw new Error(`${path} 不是受支持的性能基准产物`);
  }
  return report;
}

function collect(report) {
  const values = new Map();
  for (const row of report.results) {
    if (
      row !== null &&
      typeof row === 'object' &&
      typeof row.name === 'string' &&
      typeof row.perDoc === 'number'
    ) {
      values.set(`parse:${row.name}:perDoc`, row.perDoc);
    }
  }
  for (const row of report.incremental) {
    if (row === null || typeof row !== 'object' || typeof row.name !== 'string') continue;
    for (const metric of ['fullMs', 'incrementalMs']) {
      const value = row[metric];
      if (typeof value === 'number') values.set(`incremental:${row.name}:${metric}`, value);
    }
  }
  return values;
}

export function compareBenchmarks(current, previous, tolerance = 1.6) {
  const baseline = collect(previous);
  const currentValues = collect(current);
  const regressions = [];
  const rows = [];
  for (const [metric, value] of currentValues) {
    const old = baseline.get(metric);
    if (old === undefined || old <= 0) continue;
    const ratio = value / old;
    const regressed = ratio > tolerance;
    rows.push({ metric, current: value, previous: old, ratio, regressed });
    if (regressed) regressions.push(rows[rows.length - 1]);
  }
  return { rows, regressions, tolerance };
}

export function reportSummary(comparison) {
  const lines = [];
  for (const row of comparison.rows) {
    lines.push(
      `${row.regressed ? '✗' : '✓'} ${row.metric}: ${row.current.toFixed(2)} ms ` +
        `vs ${row.previous.toFixed(2)} ms (${row.ratio.toFixed(2)}×)`,
    );
  }
  if (comparison.rows.length === 0) lines.push('没有可比较的相同指标（首次运行或指标名已变化）。');
  if (comparison.regressions.length > 0) {
    lines.push(
      `\n${comparison.regressions.length} 项超过 ${comparison.tolerance.toFixed(2)}× 相对回退阈值。`,
    );
  }
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const positional = [];
  let tolerance = Number(process.env.MDLEAF_BENCH_TOLERANCE ?? 1.6);
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--tolerance') {
      tolerance = Number(args[index + 1]);
      index += 1;
    } else {
      positional.push(args[index]);
    }
  }
  if (positional.length !== 2 || !Number.isFinite(tolerance) || tolerance <= 1) {
    console.error(
      '用法：node tooling/bench-compare.mjs current.json previous.json [--tolerance 1.6]',
    );
    process.exit(2);
  }
  const comparison = compareBenchmarks(
    readReport(positional[0]),
    readReport(positional[1]),
    tolerance,
  );
  console.log(reportSummary(comparison));
  process.exit(comparison.regressions.length > 0 ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
