/**
 * 性能基准：给内核几个有代表性的负载并计时，超过阈值就退出非零，
 * 可以直接挂在 CI 上当回归门禁（比单元测试里的时间断言更稳定，因为这里跑多次取中位数）。
 *
 *   node tooling/bench.mjs            # 跑基准
 *   MDLEAF_BENCH_GATE=1 node tooling/bench.mjs  # 阈值不达标时退出码 1
 *   node tooling/bench.mjs --json benchmark-current.json  # 额外保存结构化结果
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createProcessor, gfm } from '../packages/core/dist/index.js';

const repeat = (unit, times) => unit.repeat(times);

const DOCS = {
  '小文档（README 级别）': {
    source: '# 标题\n\n一段 **粗** 与 `代码`，外加 [链接](https://example.com)。\n\n- a\n- b\n',
    times: 2000,
    budget: 1_200,
  },
  十万字符混合文档: {
    source: repeat('- 项目 **一**\n\n> 引用 `code`\n\n```\nfenced\n```\n\n', 4_000),
    times: 3,
    budget: 4_000,
  },
  'GFM 表格文档': {
    source: repeat('| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n\n', 1_000),
    times: 20,
    budget: 3_000,
    plugins: true,
  },
  '病态强调（*a 重复 2 万次）': {
    source: repeat('*a', 20_000),
    times: 20,
    budget: 1_500,
  },
  病态链接括号: {
    source: repeat('[a](', 5_000),
    times: 20,
    budget: 1_500,
  },
  '病态链接括号（10 万字符）': {
    source: repeat('[a](', 25_000),
    times: 8,
    budget: 1_500,
  },
  '深层嵌套引用标签（10 万字符）': {
    source: `[foo]: /url\n\n${repeat('[', 50_000)}${repeat(']', 50_000)}`,
    times: 8,
    budget: 1_500,
  },
  '深层引用（500 层）': {
    source: `${'>'.repeat(500)} x\n`,
    times: 50,
    budget: 1_500,
  },
  '长单行（20 万字符）': {
    source: `${repeat('word ', 40_000)}\n`,
    times: 10,
    budget: 3_000,
  },
};

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

const gate = process.env.MDLEAF_BENCH_GATE === '1';
// CI 的小内存/少核 runner 用快速模式：减少样本数，预算与判定标准不变
const quick = process.env.MDLEAF_BENCH_QUICK === '1';
const jsonFlagIndex = process.argv.indexOf('--json');
const jsonOutput =
  jsonFlagIndex >= 0 ? process.argv[jsonFlagIndex + 1] : process.env.MDLEAF_BENCH_OUTPUT;
if (jsonFlagIndex >= 0 && !jsonOutput) {
  console.error('--json 需要指定输出文件路径');
  process.exit(2);
}
const results = [];

const pad = (text, width) => String(text).padEnd(width);
const padStart = (text, width) => String(text).padStart(width);

console.log(
  pad('负载', 26) +
    padStart('输入字符', 10) +
    padStart('次/秒', 10) +
    padStart('ms/次', 10) +
    padStart('预算', 8),
);
console.log('-'.repeat(64));
if (quick) console.log('快速模式：减少样本数（预算与判定不变）');

const sampleTimes = (times) => (quick ? Math.max(1, Math.ceil(times / 4)) : times);

for (const [name, doc] of Object.entries(DOCS)) {
  const processor = createProcessor(doc.plugins ? { plugins: gfm() } : {});
  const runs = [];
  const times = sampleTimes(doc.times);

  for (let attempt = 0; attempt < 3; attempt++) {
    const started = performance.now();
    for (let i = 0; i < times; i++) {
      const tree = processor.parse(doc.source);
      processor.run(tree);
      processor.render(tree);
    }
    runs.push((performance.now() - started) / times);
  }

  // 边跑边打印：进程被系统中断时（并行的原生构建、内存不足）还能看到已完成的行
  const perDoc = median(runs);
  const over = perDoc > doc.budget;
  results.push({ name, perDoc, budget: doc.budget, over });
  console.log(
    pad(name, 26) +
      padStart(doc.source.length.toLocaleString('en-US'), 10) +
      padStart((1000 / perDoc).toFixed(0), 10) +
      padStart(perDoc.toFixed(2), 10) +
      padStart(doc.budget, 8) +
      (over ? '  ✗ 超预算' : ''),
  );
}

let failed = results.filter((row) => row.over).length;

// 增量 vs 全量：模拟连续打字 200 次，分别在文档末尾追加（写作时的常态）与文档中部编辑
const typingDoc = repeat('- 项目 **一**\n\n> 引用 `code`\n\n```\nfenced\n```\n\n', 4_000);

function typingRun(at, rounds = quick ? 1 : 3) {
  const edits = quick ? 100 : 200;
  const out = { full: [], incremental: [] };
  for (let round = 0; round < rounds; round++) {
    // 两种模式交替跑，避免只有一侧享受了 JIT 预热
    for (const mode of ['full', 'incremental']) {
      const processor = createProcessor();
      processor.toHtml(typingDoc);
      let doc = typingDoc;
      const started = performance.now();
      for (let i = 0; i < edits; i++) {
        const position = at(doc.length, i);
        const next = `${doc.slice(0, position)}改${doc.slice(position + (i % 2 === 0 ? 1 : 0))}`;
        if (mode === 'full') processor.toHtml(next);
        else
          processor.toHtmlIncremental(next, {
            start: position,
            oldEnd: position + (i % 2 === 0 ? 1 : 0),
          });
        doc = next;
      }
      out[mode].push((performance.now() - started) / edits);
    }
  }
  return { full: median(out.full), incremental: median(out.incremental) };
}

const scenarios = [
  // 写作时的常态：在文档末尾连续输入，要求明显提速
  {
    name: '末尾追加打字',
    at: (length) => length - 1,
    expect: (run) => run.incremental * 2 < run.full,
  },
  // 在开头附近改：尾部几乎等于整篇，内核会主动退回全量，只要求不明显变慢
  {
    name: '文档中部打字',
    at: (length, i) => 1_000 + ((i * 37) % Math.max(1, length - 2_000)),
    expect: (run) => run.incremental <= run.full * 1.3,
  },
];

const incrementalResults = [];

for (const scenario of scenarios) {
  const run = typingRun(scenario.at);
  const speedup = run.full / Math.max(0.01, run.incremental);
  const ok = scenario.expect(run);
  console.log(
    `${scenario.name}：全量 ${run.full.toFixed(2)} ms/次，增量 ${run.incremental.toFixed(2)} ms/次，` +
      `${speedup.toFixed(1)}×${ok ? '' : '  ✗ 不符合预期'}`,
  );
  incrementalResults.push({
    name: scenario.name,
    fullMs: run.full,
    incrementalMs: run.incremental,
    ok,
  });
  if (!ok) failed += 1;
}

if (jsonOutput) {
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    commit: process.env.GITHUB_SHA ?? null,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    quick,
    results,
    incremental: incrementalResults,
  };
  writeFileSync(jsonOutput, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`\n已写入结构化结果：${jsonOutput}`);
}

if (gate && failed > 0) {
  console.error(`\n${failed} 个负载超出预算`);
  process.exit(1);
}
