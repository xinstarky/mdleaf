import { describe, expect, it } from 'vitest';
import { run } from '../src/index.js';

interface FakeIo {
  readonly calls: string[];
  out: string[];
  err: string[];
  /** 触发一次 --watch 回调 */
  trigger(): void;
  run(argv: string[]): number;
}

function fakeIo(files: Record<string, string>, stdin = ''): FakeIo {
  const io: FakeIo = {
    calls: [],
    out: [],
    err: [],
    trigger: () => {
      throw new Error('尚未注册 watch');
    },
    run: (argv) =>
      run(argv, {
        exists: (path) => files[path] !== undefined,
        readFile: (path) => {
          io.calls.push(`read:${path}`);
          const content = files[path];
          if (content === undefined) throw new Error(`ENOENT: ${path}`);
          return content;
        },
        writeFile: (path, data) => {
          io.calls.push(`write:${path}`);
          files[path] = data;
        },
        stdout: (data) => io.out.push(data),
        stderr: (data) => io.err.push(data),
        stdin: () => stdin,
        watch: (paths, onChange) => {
          io.calls.push(`watch:${paths.join(',')}`);
          io.trigger = onChange;
          return () => {
            io.calls.push('unwatch');
          };
        },
      }),
  };
  return io;
}

describe('mdleaf html', () => {
  it('把文件渲染成 HTML 输出到标准输出', () => {
    const io = fakeIo({ 'a.md': '# 标题\n\n正文\n' });
    expect(io.run(['html', 'a.md'])).toBe(0);
    expect(io.out.join('')).toBe('<h1>标题</h1>\n<p>正文</p>\n');
  });

  it('多个文件按顺序输出', () => {
    const io = fakeIo({ 'a.md': '一\n', 'b.md': '二\n' });
    io.run(['html', 'a.md', 'b.md']);
    expect(io.out.join('')).toBe('<p>一</p>\n<p>二</p>\n');
  });

  it('--out 写入单个文件', () => {
    const files: Record<string, string> = { 'a.md': 'x\n' };
    const io = fakeIo(files);
    expect(io.run(['html', 'a.md', '--out', 'a.html'])).toBe(0);
    expect(files['a.html']).toBe('<p>x</p>\n');
    expect(io.out).toEqual([]);
  });

  it('--out 多文件输出出现同名冲突时报错且不覆盖已有结果', () => {
    const files: Record<string, string> = { 'a/note.md': '甲\n', 'b/note.md': '乙\n' };
    const io = fakeIo(files);
    const before = Object.keys(files).length;
    expect(io.run(['html', 'a/note.md', 'b/note.md', '--out', 'dist'])).toBe(1);
    expect(io.err.join('')).toContain('同一输出文件');
    expect(Object.keys(files).length).toBe(before);
    expect(files['dist/note.html']).toBeUndefined();
  });

  it('--out 用于多文件时按输入名生成同名输出', () => {
    const files: Record<string, string> = { 'a.md': 'x\n', 'b.md': 'y\n' };
    const io = fakeIo(files);
    io.run(['html', '--out', 'dist', 'a.md', 'b.md']);
    expect(files['dist/a.html']).toBe('<p>x</p>\n');
    expect(files['dist/b.html']).toBe('<p>y</p>\n');
  });

  it('没有文件参数时读标准输入', () => {
    const io = fakeIo({}, '*b*\n');
    expect(io.run(['html'])).toBe(0);
    expect(io.out.join('')).toBe('<p><em>b</em></p>\n');
  });

  it('默认转义原始 HTML，--html allow 透传', () => {
    const io = fakeIo({ 'a.md': 'a <b>c</b>\n' });
    io.run(['html', 'a.md']);
    expect(io.out.join('')).toBe('<p>a &lt;b&gt;c&lt;/b&gt;</p>\n');
    const allow = fakeIo({ 'a.md': 'a <b>c</b>\n' });
    allow.run(['html', 'a.md', '--html', 'allow']);
    expect(allow.out.join('')).toBe('<p>a <b>c</b></p>\n');
  });

  it('--gfm 打开表格等扩展', () => {
    const io = fakeIo({ 'a.md': '| a |\n|---|\n| b |\n' });
    io.run(['html', 'a.md', '--gfm']);
    expect(io.out.join('')).toContain('<table>');
    const plain = fakeIo({ 'a.md': '| a |\n|---|\n| b |\n' });
    plain.run(['html', 'a.md']);
    expect(plain.out.join('')).not.toContain('<table>');
  });

  it('--no-gfm 可显式关闭', () => {
    const io = fakeIo({ 'a.md': '~~x~~\n' });
    io.run(['html', 'a.md', '--gfm', '--no-gfm']);
    expect(io.out.join('')).toBe('<p>~~x~~</p>\n');
  });

  it('--no-sanitize 关闭消毒', () => {
    const io = fakeIo({ 'a.md': '[x](javascript:alert(1))\n' });
    io.run(['html', 'a.md', '--no-sanitize']);
    expect(io.out.join('')).toBe('<p><a href="javascript:alert(1)">x</a></p>\n');
  });

  it('文件不存在时报错并返回退出码 1', () => {
    const io = fakeIo({});
    expect(io.run(['html', 'missing.md'])).toBe(1);
    expect(io.err.join('')).toContain('missing.md');
  });

  it('--watch 在文件变化后重新渲染', () => {
    const files: Record<string, string> = { 'a.md': '# 一\n' };
    const io = fakeIo(files);
    expect(io.run(['html', '--out', 'a.html', 'a.md', '--watch'])).toBe(0);
    expect(files['a.html']).toBe('<h1>一</h1>\n');
    expect(io.calls).toContain('watch:a.md');

    files['a.md'] = '# 二\n';
    io.trigger();
    expect(files['a.html']).toBe('<h1>二</h1>\n');
  });

  it('--watch 读取失败时保留监听并报错', () => {
    const files: Record<string, string> = { 'a.md': '# 一\n' };
    const io = fakeIo(files);
    io.run(['html', '--out', 'a.html', 'a.md', '--watch']);
    delete files['a.md'];
    io.trigger();
    expect(io.err.join('')).toContain('无法读取 a.md');
  });
});

describe('mdleaf ast', () => {
  it('输出 JSON 语法树', () => {
    const io = fakeIo({ 'a.md': '# 标题\n' });
    expect(io.run(['ast', 'a.md'])).toBe(0);
    const tree = JSON.parse(io.out.join(''));
    expect(tree.type).toBe('root');
    expect(tree.children[0].type).toBe('heading');
    expect(tree.children[0].depth).toBe(1);
  });

  it('--pretty 缩进输出', () => {
    const io = fakeIo({ 'a.md': 'x\n' });
    io.run(['ast', 'a.md', '--pretty']);
    expect(io.out.join('').includes('\n  "type"')).toBe(true);
  });
});

describe('mdleaf 通用', () => {
  it('--version 打印版本号', () => {
    const io = fakeIo({});
    expect(io.run(['--version'])).toBe(0);
    expect(io.out.join('')).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('--help 与无参数都打印用法', () => {
    const io = fakeIo({});
    expect(io.run(['--help'])).toBe(0);
    expect(io.out.join('')).toContain('mdleaf html');
    const bare = fakeIo({});
    expect(bare.run([])).toBe(0);
    expect(bare.out.join('')).toContain('用法');
  });

  it('未知子命令报错', () => {
    const io = fakeIo({});
    expect(io.run(['nope'])).toBe(1);
    expect(io.err.join('')).toContain('nope');
  });

  it('未知参数报错', () => {
    const io = fakeIo({});
    expect(io.run(['html', '--wat'])).toBe(1);
    expect(io.err.join('')).toContain('--wat');
  });
});

describe('mdleaf --plugin', () => {
  it('加载 container 插件渲染提示块', () => {
    const io = fakeIo({ 'a.md': ':::note 提示\n正文\n:::\n' });
    expect(io.run(['html', '--plugin', 'container', 'a.md'])).toBe(0);
    expect(io.out.join('')).toContain('<div class="admonition note">');
  });

  it('加载 footnote 插件渲染脚注', () => {
    const io = fakeIo({ 'a.md': '正文[^1]。\n\n[^1]: 说明\n' });
    expect(io.run(['html', '--plugin', 'footnote', 'a.md'])).toBe(0);
    expect(io.out.join('')).toContain('<sup class="footnote-ref"');
    expect(io.out.join('')).toContain('<section class="footnotes">');
  });

  it('可以重复传多个插件', () => {
    const io = fakeIo({ 'a.md': '# 标题\n\n[[toc]]\n\n## 小节\n' });
    expect(io.run(['html', '--plugin', 'heading-ids', '--plugin', 'toc', 'a.md'])).toBe(0);
    expect(io.out.join('')).toContain('<nav class="table-of-contents">');
    expect(io.out.join('')).toContain('<h2 id="小节">');
  });

  it('未知插件名报错并列出可选，退出码 1', () => {
    const io = fakeIo({ 'a.md': 'x\n' });
    expect(io.run(['html', '--plugin', 'nope', 'a.md'])).toBe(1);
    expect(io.err.join('')).toContain('未知插件 nope');
    expect(io.err.join('')).toContain('mermaid');
  });

  it('math 插件与 --gfm 同时开启', () => {
    // 表格要成立必须有合法分隔行，且与表头列数一致；所以让表格独立成段
    const io = fakeIo({ 'a.md': '公式 $E=mc^2$ 与\n\n| a |\n| - |\n| 1 |\n' });
    expect(io.run(['html', '--gfm', '--plugin', 'math', 'a.md'])).toBe(0);
    expect(io.out.join('')).toContain('data-tex="E=mc^2"');
    expect(io.out.join('')).toContain('<table');
  });

  it('ast 子命令同样接受插件', () => {
    const io = fakeIo({ 'a.md': ':::note\nx\n:::\n' });
    expect(io.run(['ast', '--plugin', 'container', 'a.md'])).toBe(0);
    expect(io.out.join('')).toContain('"type":"container"');
  });

  it('wikilink 插件可从 CLI 加载并渲染双链', () => {
    const io = fakeIo({ 'a.md': '见 [[目标笔记|别名]]\n' });
    expect(io.run(['html', '--plugin', 'wikilink', 'a.md'])).toBe(0);
    const html = io.out.join('');
    expect(html).toContain('class="wiki-link"');
    expect(html).toContain('data-wiki-target="目标笔记"');
    expect(html).toContain('>别名</a>');
  });
});

describe('mdleaf lint', () => {
  it('干净文档退出码 0 且不输出内容', () => {
    const io = fakeIo({ 'a.md': '# 标题\n\n正文\n' });
    expect(io.run(['lint', 'a.md'])).toBe(0);
    expect(io.out.join('')).toBe('');
  });

  it('报告警告问题并以退出码 1 结束', () => {
    const io = fakeIo({ 'a.md': '#标题\n>引用\n\n\n正文\n' });
    expect(io.run(['lint', 'a.md'])).toBe(1);
    const lines = io.out.join('').trimEnd().split('\n');
    expect(lines).toEqual([
      'a.md:1:1: warning 标题 # 后应有一个空格 (heading-no-space)',
      'a.md:2:1: warning 引用符号 > 后应有一个空格 (quote-no-space)',
      'a.md:4:1: info 存在连续的空行 (multiple-blank-lines)',
    ]);
  });

  it('仅有提示级问题时退出码为 0', () => {
    const io = fakeIo({ 'a.md': 'a\n\n\nb\n' });
    expect(io.run(['lint', 'a.md'])).toBe(0);
    expect(io.out.join('')).toContain('info 存在连续的空行 (multiple-blank-lines)');
  });

  it('标题层级跳跃提示包含前后层级', () => {
    const io = fakeIo({ 'a.md': '# A\n### C\n' });
    expect(io.run(['lint', 'a.md'])).toBe(1);
    expect(io.out.join('')).toContain('a.md:2:1: warning 标题层级跳跃：从 H1 跳到 H3');
  });

  it('--json 输出结构化数组', () => {
    const io = fakeIo({ 'a.md': '#标题\n[x]()\n' });
    expect(io.run(['lint', 'a.md', '--json'])).toBe(1);
    const entries = JSON.parse(io.out.join(''));
    expect(entries).toEqual([
      {
        file: 'a.md',
        line: 1,
        column: 1,
        severity: 'warning',
        rule: 'heading-no-space',
        message: '标题 # 后应有一个空格',
      },
      {
        file: 'a.md',
        line: 2,
        column: 1,
        severity: 'warning',
        rule: 'empty-link',
        message: '链接地址为空',
      },
    ]);
  });

  it('没有文件参数时检查标准输入并标记为 <stdin>', () => {
    const io = fakeIo({}, '#标题\n');
    expect(io.run(['lint'])).toBe(1);
    expect(io.out.join('')).toContain('<stdin>:1:1: warning');
  });

  it('多文件按顺序报告，读取失败返回 1', () => {
    const io = fakeIo({ 'a.md': '#A\n', 'b.md': '>B\n' });
    expect(io.run(['lint', 'a.md', 'b.md'])).toBe(1);
    expect(io.out.join('')).toContain('a.md:1:1');
    expect(io.out.join('')).toContain('b.md:1:1');

    const missing = fakeIo({});
    expect(missing.run(['lint', 'missing.md'])).toBe(1);
    expect(missing.err.join('')).toContain('无法读取 missing.md');
  });

  it('跳过代码围栏内的内容', () => {
    const io = fakeIo({ 'a.md': '```\n#不是标题\n[x]()\n```\n' });
    expect(io.run(['lint', 'a.md'])).toBe(0);
    expect(io.out.join('')).toBe('');
  });
});

describe('mdleaf fmt', () => {
  it('默认把格式化结果写到标准输出', () => {
    const io = fakeIo({ 'a.md': '#标题\n\n\n>引用\n' });
    expect(io.run(['fmt', 'a.md'])).toBe(0);
    expect(io.out.join('')).toBe('# 标题\n\n> 引用\n');
    expect(io.calls).toEqual(['read:a.md']);
  });

  it('没有文件参数时格式化标准输入', () => {
    const io = fakeIo({}, '#题目\n');
    expect(io.run(['fmt'])).toBe(0);
    expect(io.out.join('')).toBe('# 题目\n');
  });

  it('--write 原地写回且只写入有变化的文件', () => {
    const files: Record<string, string> = { 'a.md': '#标题\n', 'b.md': '# 已规范\n' };
    const io = fakeIo(files);
    expect(io.run(['fmt', '--write', 'a.md', 'b.md'])).toBe(0);
    expect(files['a.md']).toBe('# 标题\n');
    expect(io.calls).not.toContain('write:b.md');
    expect(io.out).toEqual([]);
  });

  it('-w 短选项等价于 --write', () => {
    const files: Record<string, string> = { 'a.md': '>引用\n' };
    const io = fakeIo(files);
    expect(io.run(['fmt', '-w', 'a.md'])).toBe(0);
    expect(files['a.md']).toBe('> 引用\n');
  });

  it('--check 在需要格式化时列出文件并返回 1', () => {
    const io = fakeIo({ 'a.md': '# 标题\n', 'b.md': '#标题\n' });
    expect(io.run(['fmt', '--check', 'a.md', 'b.md'])).toBe(1);
    expect(io.out.join('')).toBe('b.md\n');
    expect(io.calls).toEqual(['read:a.md', 'read:b.md']);
  });

  it('--check 在全部已格式化时返回 0 且无输出', () => {
    const io = fakeIo({ 'a.md': '# 标题\n' });
    expect(io.run(['fmt', '--check', 'a.md'])).toBe(0);
    expect(io.out).toEqual([]);
  });

  it('--check 支持标准输入', () => {
    const io = fakeIo({}, '#标题\n');
    expect(io.run(['fmt', '--check'])).toBe(1);
    expect(io.out.join('')).toBe('<stdin>\n');
  });

  it('--out 写入单个文件与多个文件目录', () => {
    const files: Record<string, string> = { 'a.md': '#A\n', 'b.md': '#B\n' };
    const single = fakeIo(files);
    expect(single.run(['fmt', 'a.md', '--out', 'x.md'])).toBe(0);
    expect(files['x.md']).toBe('# A\n');

    const multi = fakeIo(files);
    expect(multi.run(['fmt', '--out', 'dist', 'a.md', 'b.md'])).toBe(0);
    expect(files['dist/a.md']).toBe('# A\n');
    expect(files['dist/b.md']).toBe('# B\n');
  });

  it('重复格式化保持幂等，且保留围栏内内容', () => {
    const files: Record<string, string> = { 'a.md': '```\n#x\n\n\n```\n\n\n##标题\n' };
    const io = fakeIo(files);
    expect(io.run(['fmt', '--write', 'a.md'])).toBe(0);
    const once = files['a.md'];
    expect(once).toBe('```\n#x\n\n\n```\n\n## 标题\n');
    const again = fakeIo(files);
    expect(again.run(['fmt', '--write', 'a.md'])).toBe(0);
    expect(files['a.md']).toBe(once);
  });

  it('互斥选项与缺少文件时报错', () => {
    const io = fakeIo({ 'a.md': '#标题\n' });
    expect(io.run(['fmt', '--write', '--check', 'a.md'])).toBe(1);
    expect(io.err.join('')).toContain('--write 与 --check');
    expect(io.run(['fmt', '--write'])).toBe(1);
    expect(io.run(['fmt', '--write', '--out', 'x.md', 'a.md'])).toBe(1);
    expect(io.run(['fmt', '--check', '--out', 'x.md', 'a.md'])).toBe(1);
    expect(io.run(['fmt', 'missing.md'])).toBe(1);
  });
});

describe('mdleaf check-links', () => {
  it('有效的本地链接、图片与外部链接都不报错', () => {
    const files: Record<string, string> = {
      'notes/a.md':
        '[文档](other.md) ![图](img/pic.png) [外部](https://example.com) [邮件](mailto:a@b.test) [锚](#小节) [无扩展](other)\n\n## 小节\n',
      'notes/other.md': '# 其他\n',
      'notes/img/pic.png': '',
    };
    const io = fakeIo(files);
    expect(io.run(['check-links', 'notes/a.md'])).toBe(0);
    expect(io.out).toEqual([]);
  });

  it('报告不存在的相对链接与图片', () => {
    const files: Record<string, string> = {
      'notes/a.md': '见 [文档](missing.md)\n\n![图](no.png)\n',
    };
    const io = fakeIo(files);
    expect(io.run(['check-links', 'notes/a.md'])).toBe(1);
    expect(io.out.join('')).toContain('notes/a.md:1:3: 链接目标不存在：missing.md');
    expect(io.out.join('')).toContain('notes/a.md:3:1: 图片不存在：no.png');
  });

  it('解析 ../ 相对路径、查询串与 URL 编码', () => {
    const files: Record<string, string> = {
      'a/b/note.md': '[上级](../c.md?x=1) [中文](%E4%B8%AD%E6%96%87.md)\n',
      'a/c.md': '# C\n',
      'a/b/中文.md': '# 中文\n',
    };
    const io = fakeIo(files);
    expect(io.run(['check-links', 'a/b/note.md'])).toBe(0);
  });

  it('检查页内锚点与其它文档的锚点', () => {
    const files: Record<string, string> = {
      'a.md':
        '# Hello World\n\n[好](#hello-world) [坏](#缺失) [他](other.md#sec) [缺](other.md#nope)\n',
      'other.md': '## Sec\n',
    };
    const io = fakeIo(files);
    expect(io.run(['check-links', 'a.md', 'other.md'])).toBe(1);
    const out = io.out.join('');
    expect(out).toContain('页内锚点不存在：#缺失');
    expect(out).toContain('链接目标的锚点不存在：other.md#nope');
    expect(out).not.toContain('#hello-world');
    expect(out).not.toContain('other.md#sec');
  });

  it('检查 [[双链]] 的目标、别名、相对路径与全局名称', () => {
    const files: Record<string, string> = {
      'notes/a.md': '[[other]] [[other|别名]] [[other#小节]] [[sub/deep]]\n',
      'notes/other.md': '## 小节\n',
      'notes/sub/deep.md': '# Deep\n',
    };
    const io = fakeIo(files);
    expect(io.run(['check-links', 'notes/a.md'])).toBe(0);

    const global = fakeIo({
      'sub/b.md': '[[note]]\n',
      'a/note.md': '# 笔记\n',
    });
    expect(global.run(['check-links', 'sub/b.md', 'a/note.md'])).toBe(0);
  });

  it('报告失效的双链目标与小节', () => {
    const files: Record<string, string> = {
      'a.md': '[[缺失]]\n[[目标#没有]]\n',
      '目标.md': '## 存在\n',
    };
    const io = fakeIo(files);
    expect(io.run(['check-links', 'a.md'])).toBe(1);
    const out = io.out.join('');
    expect(out).toContain('a.md:1:1: 双链目标不存在：[[缺失]]');
    expect(out).toContain('a.md:2:1: 双链小节不存在：[[目标#没有]]');
  });

  it('--json 输出结构化结果', () => {
    const io = fakeIo({ 'a.md': '[x](missing.md)\n' });
    expect(io.run(['check-links', 'a.md', '--json'])).toBe(1);
    const issues = JSON.parse(io.out.join(''));
    expect(issues).toEqual([
      {
        file: 'a.md',
        line: 1,
        column: 1,
        kind: 'link',
        target: 'missing.md',
        message: '链接目标不存在：missing.md',
      },
    ]);
  });

  it('跳过代码围栏中的链接，读取失败返回 1', () => {
    const ok = fakeIo({ 'a.md': '```\n[x](missing.md)\n```\n' });
    expect(ok.run(['check-links', 'a.md'])).toBe(0);

    const missing = fakeIo({});
    expect(missing.run(['check-links', 'missing.md'])).toBe(1);
    expect(missing.err.join('')).toContain('无法读取 missing.md');
  });

  it('标准输入以 <stdin> 为文件名并检查相对链接', () => {
    const io = fakeIo({}, '[x](missing.md)\n');
    expect(io.run(['check-links'])).toBe(1);
    expect(io.out.join('')).toContain('<stdin>:1:1: 链接目标不存在：missing.md');
  });
});
