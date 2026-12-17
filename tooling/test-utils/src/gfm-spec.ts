/**
 * 语料一致率的**唯一**测量入口是 `pnpm gfm:corpus`（即 vitest 跑
 * `test/gfm-official.test.ts`）。原因见 `assertCorpusHost`：同一份内核改动，
 * 经 `packages/core/dist` 的手写探针与经 vitest 的 `@mdleaf/core` → src 别名，
 * 会量出 656 与 660 两个数——数字本身没错，错在被当成同一个口径。
 *
 * cmark-gfm 上游测试语料（`spec.txt` / `extensions.txt`）的跑测工装。
 *
 * 与 `spec.ts` 的区别：CommonMark 那份是转换好的 JSON 固件，这里必须**保留原文**——
 * `→` 代表 TAB、围栏恰好 32 个反引号、`disabled` 标签、逐例扩展名都只在原文里。
 *
 * 解析与比较语义逐行对齐上游 `test/spec_tests.py`（行号按 0.29-gfm 的 master 版本）：
 *   - `:84`  只有恰好 `` ` ``×32 紧跟 ` example` 才开一个用例块
 *   - `:105` 示例编号在判 `disabled` **之前**自增，所以被禁用的用例照样占编号但不入表
 *   - `:109-110` `→` 在输入与期望**两侧**都替换成 TAB
 *   - `:49`  期望为 `<IGNORE>` 时直接判过
 *   - `:45,47` 只做 `\r\n` → `\n`，随后按 `--no-normalize` 走**精确相等**
 *
 * 另外对应上游 `CMakeLists.txt:58-60`：跑 `spec.txt` 时**不传全局扩展**，
 * 每个用例开哪些扩展完全由它自己的围栏标签决定。把 `--extensions` 全局带上是
 * 上一轮出现假失败的主要原因。
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createProcessor,
  gfmAutolink,
  gfmStrikeGfm,
  gfmTables,
  gfmTagfilter,
  gfmTasklist,
  type Plugin,
  type Root,
} from '@mdleaf/core';

/**
 * 口径守卫：语料必须在 vitest（src 别名）里跑，**而且必须验来源而不只是验宿主**。
 *
 * 两道检查各自挡不同的事故：
 * 1. `process.env.VITEST === 'true'` —— 挡「宿主不对」。裸 node 会把 `@mdleaf/core`
 *    解析到 `packages/core/dist/index.js`（上一次 `pnpm build` 的快照），
 *    上一轮同一份改动因此量出 656（dist）与 660（src）两个数。
 * 2. `coreMeasurement().origin === 'src'` —— 挡「宿主对但解析结果不对」。
 *    只查 VITEST 是宿主判定：别名一旦被人从 `vitest.config.ts` 里改掉、或 CI 换用
 *    预构建产物注入，宿主仍是 vitest 但测的已是 dist 快照，守卫就会假绿。
 *    来源判定用一个会穿过内核调用栈的合成错误，读出真实加载路径，
 *    `packages/core/src/**` 记为 `src`，`packages/core/dist/**` 记为 `dist`。
 *
 * 逃生阀 `MDLEAF_GFM_CORPUS_ALLOW_DIST=1`：留给「刻意复核发布物行为」的场景，
 * 打开后守卫只警告不拦截，`MEASURED.json` 的 origin 会如实记成 dist 从而与门禁记录不符，
 * 由 gfm-official.test.ts 断言挡下——放行不等于混数。
 * 需要发布物口径的性能数字请走 `pnpm bench`（它显式 import dist，含义不同）。
 */
export interface CoreMeasurement {
  /** 实际被加载的内核副本 */
  readonly origin: 'src' | 'dist' | 'unknown';
  /** 栈里出现过的内核文件绝对路径（去重） */
  readonly frames: readonly string[];
  /** 判定依据：命中的内核入口，相对仓库根的路径（如 `packages/core/src/processor.ts`） */
  readonly entry: string;
}

let measurement: CoreMeasurement | null = null;

/**
 * 让内核自己吐出一条穿过其内部实现的调用栈，据此判断加载的是源码还是产物。
 *
 * 探针故意**不经过任何插件挂点**：内核默认会隔离插件抛出的错误（S6 M2），
 * 用插件 transform 抛错的旧写法会被包装器吞掉，导致栈里看不到内核文件、来源判成 unknown。
 * 这里改用「渲染一个没有渲染器的节点类型」——`MissingRendererError` 由内核自己抛出，
 * 栈帧必然穿过 `processor.ts` 与 `render/html.ts`，且不属于被隔离的错误种类。
 */
export function coreMeasurement(): CoreMeasurement {
  if (measurement !== null) return measurement;
  const frames = new Set<string>();
  const point = { line: 1, column: 1, offset: 0 };
  try {
    createProcessor().render({
      type: 'core-origin-probe-node',
      children: [],
      position: { start: point, end: point },
    } as unknown as Root);
  } catch (error) {
    for (const line of String((error as Error).stack ?? '').split('\n')) {
      // 只取 `packages/core/{src|dist}/…` 这段相对路径：不带盘符与机器目录，也不带 :line:col，
      // 这样记录里的 kernelEntry 在任何人、任何 CI 上跑都相同
      const match = /(packages[\\/]core[\\/](?:src|dist)[\\/][^\s():]*)/u.exec(line);
      if (match !== null && match[1] !== undefined) frames.add(match[1].replaceAll('\\', '/'));
    }
  }
  const list = [...frames];
  const hitsSrc = list.some((frame) => frame.includes('packages/core/src/'));
  const hitsDist = list.some((frame) => frame.includes('packages/core/dist/'));
  const origin: CoreMeasurement['origin'] =
    hitsSrc && !hitsDist ? 'src' : hitsDist ? 'dist' : 'unknown';
  const entry = list.find((frame) =>
    origin === 'src' ? frame.includes('packages/core/src/') : frame.includes('packages/core/dist/'),
  );
  measurement = { origin, frames: list, entry: entry ?? '' };
  return measurement;
}

export function assertCorpusHost(): void {
  const wrongHost = process.env.VITEST !== 'true';
  const { origin, frames } = coreMeasurement();
  const allowDist = process.env.MDLEAF_GFM_CORPUS_ALLOW_DIST === '1';
  if (origin === 'src' && !wrongHost) return;
  if (allowDist && origin !== 'unknown') {
    console.warn(
      `MDLEAF_GFM_CORPUS_ALLOW_DIST=1：本次一致率实测口径为 ${origin}，与门禁记录不同源，数字不得并列。`,
    );
    return;
  }
  throw new Error(
    [
      'GFM 语料一致率必须在 vitest 宿主里测、且内核来源必须是 packages/core/src。',
      wrongHost ? '当前宿主不是 vitest：裸 node 会解析到 dist 快照。' : '',
      `当前内核来源判定：${origin}（栈内内核文件：${frames.slice(0, 3).join(', ') || '未捕获'}）`,
      '若别名被改动或注入了预构建产物，请恢复 vitest.config.ts 的 @mdleaf/core → packages/core/src/index.ts。',
      '要一致率：pnpm gfm:corpus　要性能（dist 口径）：pnpm bench　要刻意复核产物：加 MDLEAF_GFM_CORPUS_ALLOW_DIST=1',
    ]
      .filter((line) => line !== '')
      .join('\n'),
  );
}

const FENCE_OPEN = `${'`'.repeat(32)} example`;
const FENCE_CLOSE = '`'.repeat(32);
const HEADER_RE = /^#+ /u; // Python re.match 是行首锚定

export interface GfmCase {
  readonly markdown: string;
  readonly html: string;
  readonly example: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly section: string;
  readonly extensions: readonly string[];
}

export interface GfmParseResult {
  readonly tests: readonly GfmCase[];
  /** 围栏块总数，含 disabled（与上游 example_number 一致） */
  readonly totalBlocks: number;
  readonly disabledCount: number;
}

export interface GfmFailure {
  readonly example: number;
  readonly section: string;
  readonly extensions: readonly string[];
  readonly markdown: string;
  readonly expected: string;
  readonly actual: string;
}

export interface GfmReport {
  readonly total: number;
  readonly passed: number;
  readonly failures: readonly GfmFailure[];
}

/** 按 `\n` 切分并保留行尾换行，等价于 Python 以 newline='\n' 打开后逐行迭代 */
function splitLines(source: string): string[] {
  const parts = source.split('\n');
  const last = parts.pop() ?? '';
  const lines = parts.map((text) => `${text}\n`);
  if (last !== '') lines.push(last);
  return lines;
}

/** 上游 get_tests() 的逐行等价移植 */
export function parseGfmSpec(source: string): GfmParseResult {
  const tests: GfmCase[] = [];
  let lineNumber = 0;
  let startLine = 0;
  let endLine = 0;
  let exampleNumber = 0;
  let markdownLines: string[] = [];
  let htmlLines: string[] = [];
  let state = 0; // 0 正文 / 1 markdown / 2 期望 HTML
  let extensions: string[] = [];
  let headerText = '';
  let disabledCount = 0;

  for (const line of splitLines(source)) {
    lineNumber += 1;
    const trimmed = line.trim();
    if (trimmed.startsWith(FENCE_OPEN)) {
      state = 1;
      extensions = trimmed
        .slice(FENCE_OPEN.length)
        .split(/\s+/u)
        .filter((token) => token !== '');
    } else if (trimmed === FENCE_CLOSE) {
      state = 0;
      exampleNumber += 1; // 先自增，再判 disabled
      endLine = lineNumber;
      if (extensions.includes('disabled')) {
        disabledCount += 1;
      } else {
        tests.push({
          markdown: markdownLines.join('').replaceAll('→', '\t'),
          html: htmlLines.join('').replaceAll('→', '\t'),
          example: exampleNumber,
          startLine,
          endLine,
          section: headerText,
          extensions: [...extensions],
        });
      }
      startLine = 0;
      markdownLines = [];
      htmlLines = [];
    } else if (trimmed === '.') {
      state = 2;
    } else if (state === 1) {
      if (startLine === 0) startLine = lineNumber - 1;
      markdownLines.push(line);
    } else if (state === 2) {
      htmlLines.push(line);
    } else if (state === 0 && HEADER_RE.test(line)) {
      headerText = line.replace(HEADER_RE, '').trim();
    }
  }
  return { tests, totalBlocks: exampleNumber, disabledCount };
}

/**
 * 围栏标签 → 内核插件。未实现的标签保留原名，便于诚实统计而非静默跳过。
 *
 * `strikethrough` 映射到 **gfm 档位**（`gfmStrikeGfm`）而不是预设默认：
 * 官方语料本身就是单波浪号口径（extensions #17 期望 `~strikethrough~` 成对），
 * 用默认档位跑测的话「通过」只说明我们比上游少认一种写法，不等于行为对齐。
 * 预设默认仍是 `'double'`，对外承诺没有因此改变。
 */
export const GFM_TAG_PLUGINS: Record<string, Plugin> = {
  table: gfmTables,
  strikethrough: gfmStrikeGfm,
  tasklist: gfmTasklist,
  autolink: gfmAutolink,
  tagfilter: gfmTagfilter,
};

export interface RunOptions {
  /** 追加插件（例如把 tagfilter 标签映射到内核实现） */
  readonly extraPlugins?: Record<string, Plugin> | undefined;
  /** 全局附加扩展，对应上游 `--extensions`；跑 spec.txt 时必须留空 */
  readonly globalExtensions?: readonly string[] | undefined;
}

const processorCache = new Map<string, ReturnType<typeof createProcessor>>();

function processorFor(
  tags: readonly string[],
  options: RunOptions,
): ReturnType<typeof createProcessor> {
  const wanted = [...new Set([...tags, ...(options.globalExtensions ?? [])])];
  const key = wanted.slice().sort().join(',');
  const cached = processorCache.get(key);
  if (cached !== undefined) return cached;
  const table = { ...GFM_TAG_PLUGINS, ...(options.extraPlugins ?? {}) };
  const plugins: Plugin[] = [];
  for (const tag of wanted) {
    const plugin = table[tag];
    if (plugin !== undefined) plugins.push(plugin);
  }
  const processor = createProcessor({ plugins, html: 'allow', sanitize: false });
  processorCache.set(key, processor);
  return processor;
}

/** 每次改动内核后重算缓存，避免把上一个进程的处理器复用过来 */
export function resetGfmProcessors(): void {
  processorCache.clear();
}

export function runGfmSpec(cases: readonly GfmCase[], options: RunOptions = {}): GfmReport {
  assertCorpusHost();
  const failures: GfmFailure[] = [];
  let passed = 0;
  for (const testCase of cases) {
    const processor = processorFor(testCase.extensions, options);
    let actual: string;
    try {
      actual = processor.toHtml(testCase.markdown).replace(/\r\n/gu, '\n');
    } catch (error) {
      actual = `<<抛出异常: ${(error as Error).message}>>`;
    }
    const expected = testCase.html.replace(/\r\n/gu, '\n');
    if (expected.trim() === '<IGNORE>' || actual === expected) {
      passed += 1;
    } else {
      failures.push({
        example: testCase.example,
        section: testCase.section,
        extensions: testCase.extensions,
        markdown: testCase.markdown,
        expected,
        actual,
      });
    }
  }
  return { total: cases.length, passed, failures };
}

export type GfmCorpus = 'gfm-spec.txt' | 'gfm-extensions.txt';

export function loadGfmCorpus(name: GfmCorpus): GfmParseResult {
  assertCorpusHost();
  const path = fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
  return parseGfmSpec(readFileSync(path, 'utf8'));
}

/* ---------------- 实测记录（MEASURED.json） ---------------- */

/**
 * 一致率不是「跑一次就记住」的数字，它绑三件事：语料指纹、内核来源与内核内容指纹、取样时刻。
 * 上一轮的 656/660 分叉就是少了这层绑定——两个数都真实，但没人说得出各自测的是哪份代码。
 * 本文件由 `pnpm gfm:corpus:sync` 生成，由 gfm-official.test.ts 断言「本次实测 === 记录」，
 * 因此改完内核不重新采样就会红，而不是留下一个没人复核的旧数字。
 */
export interface MeasuredRecord {
  readonly corpus: GfmCorpus;
  readonly corpusSha256: string;
  readonly kernelOrigin: CoreMeasurement['origin'];
  readonly kernelEntry: string;
  /** packages/core/src 全部源码内容的聚合指纹（不是产物，也不是 mtime） */
  readonly kernelFingerprint: string;
  readonly total: number;
  readonly passed: number;
  readonly failures: readonly number[];
  readonly takenAt: string;
}

export interface MeasuredFile {
  readonly $comment: string;
  readonly records: readonly MeasuredRecord[];
}

export const MEASURED_FILE = 'MEASURED.json';

export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Windows 下 fileURLToPath 仍可能给出反斜杠，指纹里的路径统一成正斜杠 */
const SEPARATOR = '\\';

function walkTs(dir: URL, base: URL): string[] {
  const root = fileURLToPath(base);
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const here = new URL(name, dir);
    const path = fileURLToPath(here);
    if (statSync(path).isDirectory()) {
      out.push(...walkTs(new URL(`${name}/`, dir), base));
      continue;
    }
    if (!name.endsWith('.ts')) continue;
    const rel = path.slice(root.length).replaceAll(SEPARATOR, '/');
    out.push(`${rel}:${sha256Text(readFileSync(path, 'utf8'))}`);
  }
  return out;
}

/** 内核源码指纹：路径 + 内容逐条哈希后再聚合，任一文件改动都会变 */
export function kernelFingerprint(): string {
  const coreRoot = new URL('../../../packages/core/src/', import.meta.url);
  return sha256Text(walkTs(coreRoot, coreRoot).join('\n'));
}

function measuredPath(): string {
  return fileURLToPath(new URL(`../fixtures/${MEASURED_FILE}`, import.meta.url));
}

export function readMeasured(): MeasuredFile {
  try {
    return JSON.parse(readFileSync(measuredPath(), 'utf8')) as MeasuredFile;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new Error(
        `缺少实测记录 ${MEASURED_FILE}（${measuredPath()}）。跑 pnpm gfm:corpus:sync 生成后再比对。`,
        { cause: error },
      );
    }
    throw error;
  }
}

export function writeMeasured(records: readonly MeasuredRecord[]): MeasuredFile {
  const file: MeasuredFile = {
    $comment:
      'GFM 语料实测记录。由 pnpm gfm:corpus:sync 生成，gfm-official.test.ts 断言本次实测与记录逐字段一致（takenAt 只校验格式）。改内核后不重新采样就会红——这是有意的：数字必须绑得住它测的是哪份代码。',
    records: [...records],
  };
  writeFileSync(measuredPath(), `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  return file;
}
