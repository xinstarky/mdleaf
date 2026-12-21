import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  assertCorpusHost,
  coreMeasurement,
  GFM_TAG_PLUGINS,
  type GfmCorpus,
  type GfmFailure,
  type GfmParseResult,
  kernelFingerprint,
  loadGfmCorpus,
  MEASURED_FILE,
  type MeasuredRecord,
  parseGfmSpec,
  readMeasured,
  resetGfmProcessors,
  runGfmSpec,
  sha256Text,
  writeMeasured,
} from '../src/gfm-spec.js';

/**
 * 官方 cmark-gfm 语料的守门测试。
 *
 * **对外表述必须带前提**：这里跑的是 cmark-gfm 上游测试语料 + 官方 runner 语义
 * （恰好 32 个反引号、编号先自增再判 disabled、`→` 两侧替换成 TAB、`<IGNORE>` 判过、
 * `--no-normalize` 精确相等、逐例扩展），**不是** GitHub 生产环境的行为认证；
 * 且 spec.txt 的比较基准是 CommonMark **0.29**，与本项目已通过的 0.31.2 固件存在版本差异。
 */

interface SpecSourceRecord {
  sha256: string;
  bytes: number;
  blocks?: number;
  disabled?: number;
  inPlay?: number;
  examples?: number;
}

interface SpecSources {
  specs: Record<string, SpecSourceRecord>;
}

interface ExclusionGroup {
  id: string;
  reasonCode: string;
  detail?: string;
  examples: number[];
}

interface CorpusExclusions {
  groups: ExclusionGroup[];
}

function fixtureText(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8');
}

function fixtureSha256(name: string): string {
  const buffer = readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)));
  return createHash('sha256').update(buffer).digest('hex');
}

const sources = JSON.parse(fixtureText('SPECSOURCES.json')) as SpecSources;
const exclusionFile = JSON.parse(fixtureText('gfm-exclusions.json')) as {
  reasonCodes: Record<string, string>;
} & Record<GfmCorpus, CorpusExclusions>;

/** 两份语料的 runner 口径分别对齐 CMakeLists.txt 的 spectest_executable 与 extensions_executable */
const CORPORA: {
  name: GfmCorpus;
  globalExtensions?: readonly string[] | undefined;
}[] = [
  { name: 'gfm-spec.txt' },
  {
    name: 'gfm-extensions.txt',
    globalExtensions: ['table', 'strikethrough', 'autolink', 'tagfilter', 'footnotes', 'tasklist'],
  },
];

function excludedSet(corpus: GfmCorpus): number[] {
  return exclusionFile[corpus].groups.flatMap((group) => group.examples).sort((a, b) => a - b);
}

describe('官方 GFM 语料工装', () => {
  it('固件哈希与 SPECSOURCES 记录一致（防改考卷）', () => {
    for (const [name, record] of Object.entries(sources.specs)) {
      expect(fixtureSha256(name), `${name} 的 sha256 与记录不符`).toBe(record.sha256);
      if (record.bytes !== undefined) {
        expect(Buffer.byteLength(fixtureText(name), 'utf8'), `${name} 字节数不符`).toBe(
          record.bytes,
        );
      }
    }
  });

  it('runner 语义自测：编号先自增再判 disabled、→ 两侧替换、<IGNORE> 判过', () => {
    const fence = '`'.repeat(32);
    const source = [
      '# Section',
      '',
      `${fence} example`,
      'a',
      '.',
      '<p>a</p>',
      fence,
      `${fence} example disabled`,
      'b',
      '.',
      '<p>b</p>',
      fence,
      `${fence} example table`,
      'x→y',
      '.',
      '<p>x→y</p>',
      fence,
      `${fence} example`,
      'ignore me',
      '.',
      '<IGNORE>',
      fence,
      // 只差一个空白字符的两例：上游用 --no-normalize 走精确相等，这两例必须判负。
      // 若哪天有人把比较改成 trim/空白折叠（cmark 的 normalize_html 口径），
      // 整份语料会悄悄多通过若干例，数字看着变好但比较语义已经不再是上游的。
      `${fence} example`,
      'a',
      '.',
      '<p> a</p>',
      fence,
      `${fence} example`,
      'a',
      '.',
      '<p>a',
      '</p>',
      fence,
      '',
    ].join('\n');

    const parsed = parseGfmSpec(source);
    // disabled 用例照样占编号（#2），但不进跑测列表 —— 上游 spec_tests.py:105 vs :107
    expect(parsed.totalBlocks).toBe(6);
    expect(parsed.disabledCount).toBe(1);
    expect(parsed.tests.map((testCase) => testCase.example)).toEqual([1, 3, 4, 5, 6]);

    const arrowCase = parsed.tests.find((testCase) => testCase.example === 3);
    // → 在输入与期望两侧都被替换成 TAB（spec_tests.py:109-110）
    expect(arrowCase?.markdown).toBe('x\ty\n');
    expect(arrowCase?.html).toBe('<p>x\ty</p>\n');

    // <IGNORE> 直接判过（spec_tests.py:49）；table 标签会挂上 gfmTables 插件。
    // 参与跑测的是 5 例（disabled 的 #2 不入表），其中靠 <IGNORE> 判过的那例
    // 若不判过就会落到 failures 里；#5 / #6 是「只差空白」的两例，只能以精确相等判负
    const report = runGfmSpec(parsed.tests);
    expect(report.total).toBe(5);
    expect(report.failures.map((failure) => failure.example)).toEqual([5, 6]);
    expect(report.passed).toBe(3);
    // 精确相等：空白差异必须原样体现在报告里，不能被比较环节抹平
    const whitespaceOnly = report.failures.filter(
      (failure) => failure.expected.replace(/\s+/gu, '') === failure.actual.replace(/\s+/gu, ''),
    );
    expect(whitespaceOnly.map((failure) => failure.example)).toEqual([5, 6]);
  });

  it('口径守卫：验的是内核来源，不只是宿主', () => {
    // 上一轮同一改动量出 656（手写 node 探针读 dist 旧快照）与 660（vitest 走 src 别名）
    // 两个数。守卫必须能真的挡住，所以这里把宿主变量摘掉再调用一次，断言它拒绝。
    const previous = process.env.VITEST;
    expect(previous, '本用例依赖 vitest 注入的 VITEST 标记').toBe('true');

    // 来源判定：从内核自己的调用栈里读出真实加载路径，命中 src 才算数
    const kernel = coreMeasurement();
    expect(kernel.origin).toBe('src');
    expect(kernel.entry).toContain('packages/core/src/');
    expect(kernel.entry).not.toContain('packages/core/dist/');
    // 内容指纹必须稳定且非空（同一份源码两次采样同值，否则记录无从比对）
    expect(kernelFingerprint()).toBe(kernelFingerprint());
    expect(kernelFingerprint()).toMatch(/^[0-9a-f]{64}$/u);

    try {
      delete process.env.VITEST;
      expect(() => assertCorpusHost()).toThrow(/必须在 vitest 宿主里测/u);
      expect(() => loadGfmCorpus('gfm-spec.txt')).toThrow(/pnpm gfm:corpus/u);
      expect(() => runGfmSpec([])).toThrow(/pnpm bench/u);
    } finally {
      process.env.VITEST = previous;
    }
    expect(() => assertCorpusHost()).not.toThrow();
  });

  it('语料里出现的围栏标签要么有映射，要么被显式记为未实现', () => {
    // S5 之后 tagfilter 已有实现（presets/gfm.ts 的 gfmTagfilter），只剩 footnotes 在 packages/plugins。
    // 断言"未映射 ⊆ 已登记未实现"：将来上游新增一个我们没有插件的标签，这里会红，
    // 逼着显式登记而不是静默按不带插件跑。
    const unimplemented = ['footnotes'];
    const unmapped = new Set<string>();
    for (const corpus of CORPORA) {
      for (const testCase of loadGfmCorpus(corpus.name).tests) {
        for (const tag of testCase.extensions) {
          if (GFM_TAG_PLUGINS[tag] === undefined) unmapped.add(tag);
        }
      }
    }
    for (const tag of unmapped) {
      expect(unimplemented, `围栏标签 ${tag} 既没有插件映射也未登记为未实现`).toContain(tag);
    }
    // tagfilter 已在 S5 落地，映射表里不该再有缺口
    expect([...unmapped].sort()).toEqual([]);
    for (const corpus of CORPORA) {
      const groups = exclusionFile[corpus.name].groups;
      const reasons = groups.map((group) => `${group.id}:${group.reasonCode}`).join(',');
      expect(reasons.length, `${corpus.name} 至少要有一条排除理由`).toBeGreaterThan(0);
    }
  });

  it('排除清单分组的 reasonCode 都已定义，且没有重复例号', () => {
    const defined = Object.keys(exclusionFile.reasonCodes);
    for (const corpus of CORPORA) {
      const seen = new Set<number>();
      for (const group of exclusionFile[corpus.name].groups) {
        expect(defined, `${corpus.name} 分组 ${group.id} 用了未登记的 reasonCode`).toContain(
          group.reasonCode,
        );
        for (const example of group.examples) {
          expect(seen.has(example), `${corpus.name} 例 #${example} 重复出现在多个分组`).toBe(false);
          seen.add(example);
        }
      }
    }
  });

  it.each(CORPORA.map((entry) => [entry.name] as [GfmCorpus]))(
    '%s 的围栏块计数与记录一致',
    (name) => {
      const parsed = loadGfmCorpus(name);
      const record = sources.specs[name];
      expect(parsed.totalBlocks).toBe(record?.blocks);
      expect(parsed.disabledCount).toBe(record?.disabled);
      expect(parsed.tests.length).toBe(record?.inPlay);
    },
  );
});

describe('Mdleaf 在官方 GFM 语料上的一致率', () => {
  // 处理器按扩展组合缓存；清一次保证每条断言看到的都是当前源码构建出的实例
  beforeEach(() => {
    resetGfmProcessors();
  });

  it.each(CORPORA.map((entry) => [entry.name, entry.globalExtensions] as const))(
    '%s：实际失败集合 === 排除清单集合',
    (name, globalExtensions) => {
      const parsed: GfmParseResult = loadGfmCorpus(name);
      const report = runGfmSpec(parsed.tests, { globalExtensions });
      const actual = report.failures.map((failure) => failure.example).sort((a, b) => a - b);
      const expected = excludedSet(name);
      // pnpm gfm:corpus 的可读输出：口径 = vitest 的 src 别名，不是 dist 快照
      console.info(
        `${name}：${report.passed}/${report.total} 精确一致，失败例号 [${actual.join(', ')}]（= 排除清单）`,
      );

      // 断言用集合比对，失败时把逐例细节打出来，便于定位而不是只看一个数字
      expect(
        { passed: report.passed, total: report.total, failures: actual },
        `${name} 失败集合与排除清单不符`,
      ).toEqual({
        passed: report.total - expected.length,
        total: report.total,
        failures: expected,
      });
    },
  );

  it('实测记录 MEASURED.json 与本次跑测逐字段一致', () => {
    // 数字要绑得住「测的是哪份代码」：语料指纹 + 内核来源 + 内核内容指纹 + 计数 + 失败例号。
    // 改完内核不重新采样就会红，重新采样只有一条命令：pnpm gfm:corpus:sync
    const kernel = coreMeasurement();
    expect(
      kernel.origin,
      `内核来源必须是 src，实测栈：${kernel.frames.join(', ') || '未捕获'}`,
    ).toBe('src');
    // 记录里的入口必须是仓库相对路径，否则换台机器记录就对不上，绑定就成了假门禁
    expect(
      kernel.entry.startsWith('packages/core/src/'),
      `内核入口应为仓库相对路径，实测：${kernel.entry}`,
    ).toBe(true);
    const fingerprint = kernelFingerprint();
    const records: MeasuredRecord[] = CORPORA.map((entry) => {
      const parsed = loadGfmCorpus(entry.name);
      const report = runGfmSpec(parsed.tests, { globalExtensions: entry.globalExtensions });
      return {
        corpus: entry.name,
        corpusSha256: sha256Text(fixtureText(entry.name)),
        kernelOrigin: kernel.origin,
        kernelEntry: kernel.entry,
        kernelFingerprint: fingerprint,
        total: report.total,
        passed: report.passed,
        failures: report.failures.map((failure) => failure.example).sort((a, b) => a - b),
        takenAt: new Date().toISOString(),
      };
    });

    if (process.env.MDLEAF_MEASURED_WRITE === '1') {
      writeMeasured(records);
      const roundTrip = readMeasured().records;
      expect(roundTrip.map((record) => record.corpus)).toEqual([
        'gfm-spec.txt',
        'gfm-extensions.txt',
      ]);
      return;
    }

    const recorded = readMeasured().records;
    for (const record of records) {
      const previous = recorded.find((item) => item.corpus === record.corpus);
      expect(
        previous,
        `${MEASURED_FILE} 里没有 ${record.corpus} 的记录，跑 pnpm gfm:corpus:sync 采样`,
      ).toBeDefined();
      // 身份字段必须逐字相同：语料没被换、测的是 src、内核内容就是采样时那一份
      expect(
        {
          corpusSha256: record.corpusSha256,
          kernelOrigin: record.kernelOrigin,
          kernelEntry: record.kernelEntry,
          kernelFingerprint: record.kernelFingerprint,
          total: record.total,
        },
        `${record.corpus} 的实测身份与 ${MEASURED_FILE} 不符（内核或语料变了却没重新采样）`,
      ).toEqual({
        corpusSha256: previous?.corpusSha256,
        kernelOrigin: previous?.kernelOrigin,
        kernelEntry: previous?.kernelEntry,
        kernelFingerprint: previous?.kernelFingerprint,
        total: previous?.total,
      });
      // 结果字段只允许不变差：passed 不得低于记录，failures 不得出现记录里没有的例号。
      // 这样「偷偷变差」必须改 MEASURED.json 才能过，而改记录会在评审里显形，
      // 不再只是重跑一条命令。变好则直接红在这里之外的 exclusions 断言上。
      expect(
        record.passed,
        `${record.corpus} 一致率低于记录值（${String(previous?.passed)}）`,
      ).toBeGreaterThanOrEqual(previous?.passed ?? 0);
      const known = new Set<number>(previous?.failures ?? []);
      const fresh = record.failures.filter((example) => !known.has(example));
      expect(fresh, `${record.corpus} 出现了记录之外的新失败例号`).toEqual([]);
      expect(previous?.takenAt, '记录里的 takenAt 必须是 ISO 时刻').toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u,
      );
      // 记录里的语料指纹必须仍是防篡改清单里的那一份
      expect(record.corpusSha256).toBe(fixtureSha256(record.corpus));
    }
  });

  it('失败条目带可读的定位信息', () => {
    const parsed = loadGfmCorpus('gfm-spec.txt');
    const report = runGfmSpec(parsed.tests);
    // 修完的表格族应当真的不再出现
    const tableExamples = report.failures
      .filter((failure) => failure.section === 'Tables (extension)')
      .map((failure) => failure.example);
    expect(tableExamples).toEqual([]);

    for (const failure of report.failures) {
      const detail: GfmFailure = failure;
      expect(typeof detail.markdown).toBe('string');
      expect(typeof detail.expected).toBe('string');
      expect(typeof detail.actual).toBe('string');
      expect(detail.extensions.length).toBeGreaterThanOrEqual(0);
    }
  });

  it('README 的 GFM 语料数字与本次实测一致，且带齐口径前提', () => {
    // 与 commonmark.test.ts 绑定 `652/652（100%）` 同一做法：数字变了而文档没跟着改，这里就红
    const readme = readFileSync(
      fileURLToPath(new URL('../../../README.md', import.meta.url)),
      'utf8',
    );
    const readmeEn = readFileSync(
      fileURLToPath(new URL('../../../README.en.md', import.meta.url)),
      'utf8',
    );
    for (const entry of CORPORA) {
      const parsed = loadGfmCorpus(entry.name);
      const report = runGfmSpec(parsed.tests, { globalExtensions: entry.globalExtensions });
      expect(
        readme,
        `README 里应包含 ${entry.name} 的 ${String(report.passed)}/${String(report.total)}`,
      ).toContain(`${report.passed}/${report.total}`);
      // 英文 README 的对应数字（措辞见 README.en.md）
      expect(
        readmeEn,
        `README.en 里应包含 ${entry.name} 的 ${String(report.passed)}/${String(report.total)}`,
      ).toContain(`${report.passed}/${report.total}`);
    }
    // 引用这组数字必须带的三句前提，缺一句就可能被摘成"GitHub 行为认证"
    expect(readme).toContain('GitHub 生产环境的行为认证');
    expect(readme).toContain('CommonMark **0.29**');
    expect(readme).toContain('--no-normalize');
    // 英文 README 的对应口径前提
    expect(readmeEn).toContain('GitHub production behavior');
    expect(readmeEn).toContain('CommonMark **0.29**');
    expect(readmeEn).toContain('--no-normalize');
  });
});
