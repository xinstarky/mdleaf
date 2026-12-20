import { parseArgs } from 'node:util';
import type { Plugin } from '@mdleaf/core';
import { createProcessor, gfm } from '@mdleaf/core';
import {
  container,
  footnote,
  frontmatter,
  headingIds,
  math,
  mermaid,
  toc,
  wikilink,
} from '@mdleaf/plugins';

export interface CliIo {
  readFile(path: string): string;
  writeFile(path: string, data: string): void;
  stdout(data: string): void;
  stderr(data: string): void;
  stdin(): string;
  /** 监听输入文件变化；返回清理函数。不实现时 --watch 静默退化为单次渲染 */
  watch?(paths: readonly string[], onChange: () => void): () => void;
}

export const VERSION = '1.3.0';

export const USAGE = `mdleaf — 轻量 Markdown 编译器

用法:
  mdleaf html [文件...] [选项]     渲染为 HTML
  mdleaf ast  [文件...] [选项]     输出 JSON 语法树

选项:
  --out <路径>            输出目标。单个输入时是文件名；多个输入时是目录，
                          按输入文件名生成同名输出
  --gfm | --no-gfm        开启 GFM 扩展（表格、删除线、任务列表、裸 URL），默认关闭
  --plugin <名字>         加载官方插件，可重复。可选：
                          container / heading-ids / toc / frontmatter / footnote / math / mermaid / wikilink
  --html escape|allow     原始 HTML 的处理方式，默认 escape（转义，安全）
  --no-sanitize           关闭消毒，仅在内容完全可信时使用
  --watch                 监听输入文件变化并重新输出（Ctrl+C 退出）
  --pretty                ast 子命令：缩进 JSON
  -h, --help              显示用法
  -v, --version           显示版本

没有文件参数时从标准输入读取。
`;

/** 官方插件的命令行名字 → 工厂 */
const OFFICIAL: Record<string, () => Plugin | Plugin[]> = {
  container: () => container(),
  'heading-ids': () => headingIds(),
  toc: () => toc(),
  frontmatter: () => frontmatter(),
  footnote: () => footnote(),
  math: () => math(),
  mermaid: () => mermaid(),
  wikilink: () => wikilink(),
};

const OPTIONS = {
  out: { type: 'string' },
  plugin: { type: 'string', multiple: true },
  gfm: { type: 'boolean' },
  html: { type: 'string' },
  sanitize: { type: 'boolean' },
  watch: { type: 'boolean' },
  pretty: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

/** node:util 的 parseArgs 不认 `--no-x`，这里自己翻译成取反 */
const NEGATABLE = ['gfm', 'sanitize', 'pretty', 'help', 'version'];

interface Argv {
  readonly out: string | undefined;
  readonly plugins: readonly string[];
  readonly html: string | undefined;
  readonly gfm: boolean;
  readonly sanitize: boolean;
  readonly watch: boolean;
  readonly pretty: boolean;
  readonly help: boolean;
  readonly version: boolean;
  readonly files: readonly string[];
  readonly error: string | undefined;
}

const DEFAULTS: Argv = {
  out: undefined,
  plugins: [],
  html: undefined,
  gfm: false,
  sanitize: true,
  watch: false,
  pretty: false,
  help: false,
  version: false,
  files: [],
  error: undefined,
};

function parseArgv(args: readonly string[]): Argv {
  const negated = new Set<string>();
  const cleaned: string[] = [];
  for (const arg of args) {
    if (arg.startsWith('--no-')) {
      const name = arg.slice(5);
      if (NEGATABLE.includes(name)) {
        negated.add(name);
        continue;
      }
    }
    cleaned.push(arg);
  }

  try {
    const parsed = parseArgs({
      args: cleaned,
      options: OPTIONS,
      allowPositionals: true,
    });
    const values: Record<string, unknown> = { ...parsed.values };
    for (const name of negated) values[name] = false;
    return {
      ...DEFAULTS,
      out: typeof values.out === 'string' ? values.out : undefined,
      plugins: (values.plugin as string[] | undefined) ?? [],
      html: typeof values.html === 'string' ? values.html : undefined,
      gfm: values.gfm === true,
      sanitize: values.sanitize !== false,
      watch: values.watch === true,
      pretty: values.pretty === true,
      help: values.help === true,
      version: values.version === true,
      files: parsed.positionals,
    };
  } catch (error) {
    return { ...DEFAULTS, error: (error as Error).message };
  }
}

export function run(argv: readonly string[], io: CliIo): number {
  const [command, ...rest] = argv;

  if (command === undefined) {
    io.stdout(USAGE);
    return 0;
  }
  if (command === '--help' || command === '-h' || command === 'help') {
    io.stdout(USAGE);
    return 0;
  }
  if (command === '--version' || command === '-v') {
    io.stdout(`${VERSION}\n`);
    return 0;
  }
  if (command !== 'html' && command !== 'ast') {
    io.stderr(`mdleaf: 未知子命令 ${command}\n`);
    return 1;
  }

  const args = parseArgv(rest);
  if (args.error !== undefined) {
    io.stderr(`mdleaf: ${args.error}\n`);
    return 1;
  }
  const files = args.files;

  if (args.help) {
    io.stdout(USAGE);
    return 0;
  }
  if (args.version) {
    io.stdout(`${VERSION}\n`);
    return 0;
  }

  const html = args.html ?? 'escape';
  if (html !== 'escape' && html !== 'allow') {
    io.stderr(`mdleaf: --html 只接受 escape 或 allow，收到 ${html}\n`);
    return 1;
  }

  const official: Plugin[] = [];
  for (const name of args.plugins) {
    const factory = OFFICIAL[name];
    if (factory === undefined) {
      io.stderr(`mdleaf: 未知插件 ${name}，可选：${Object.keys(OFFICIAL).join(' / ')}\n`);
      return 1;
    }
    const created = factory();
    if (Array.isArray(created)) official.push(...created);
    else official.push(created);
  }

  const processor = createProcessor({
    html,
    sanitize: args.sanitize ? [] : false,
    plugins: [...(args.gfm ? gfm() : []), ...official],
  });

  const render = (source: string): string =>
    command === 'html'
      ? processor.toHtml(source)
      : `${JSON.stringify(processor.run(processor.parse(source)), null, args.pretty ? 2 : 0)}\n`;

  const out = args.out;

  const renderOnce = (): number => {
    const sources: string[] = [];
    for (const file of files) {
      try {
        sources.push(io.readFile(file));
      } catch (error) {
        io.stderr(`mdleaf: 无法读取 ${file}（${(error as Error).message}）\n`);
        return 1;
      }
    }
    if (sources.length === 0) sources.push(io.stdin());

    const outputs = sources.map(render);

    if (out === undefined) {
      for (const content of outputs) io.stdout(content);
      return 0;
    }

    if (files.length <= 1) {
      io.writeFile(out, outputs[0] ?? '');
      return 0;
    }

    const extension = command === 'html' ? '.html' : '.json';
    const outDir = out.replace(/[\\/]$/, '');
    const targets: { file: string; path: string; content: string }[] = [];
    const seen = new Map<string, string>();
    for (const [index, file] of files.entries()) {
      const base = (file.split(/[\\/]/).pop() ?? 'input').replace(/\.[^.]+$/, '');
      const path = `${outDir}/${base}${extension}`;
      // Windows 文件系统大小写不敏感，用小写键检测目标冲突；其它平台按原路径区分
      const key = process.platform === 'win32' ? path.toLowerCase() : path;
      const previous = seen.get(key);
      if (previous !== undefined) {
        io.stderr(
          `mdleaf: 多个输入会写入同一输出文件 ${path}（${previous} 与 ${file}），请分别指定 --out 或使用不同文件名\n`,
        );
        return 1;
      }
      seen.set(key, file);
      targets.push({ file, path, content: outputs[index] ?? '' });
    }
    for (const target of targets) io.writeFile(target.path, target.content);
    return 0;
  };

  const first = renderOnce();
  if (first !== 0) return first;

  if (args.watch && files.length > 0 && io.watch !== undefined) {
    io.watch(files, () => {
      if (renderOnce() !== 0) io.stderr('mdleaf: 监听中重新渲染失败\n');
    });
  }
  return 0;
}
