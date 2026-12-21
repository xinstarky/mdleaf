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
