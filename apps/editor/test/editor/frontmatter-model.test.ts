import { describe, expect, it } from 'vitest';
import {
  ensureFrontmatter,
  findFrontmatterBlock,
  minimalEdit,
  parseFrontmatter,
  quoteYamlScalar,
  removeFrontmatterField,
  serializeFieldValue,
  setFrontmatterField,
} from '../../src/editor/frontmatter-model.js';

describe('findFrontmatterBlock / parseFrontmatter', () => {
  it('解析 YAML frontmatter 块的偏移、正文与格式', () => {
    const markdown = '---\ntitle: Hello\ntags: [a, b]\n---\n\n# Body';
    const block = findFrontmatterBlock(markdown);
    expect(block).not.toBeNull();
    expect(block?.format).toBe('yaml');
    expect(block?.start).toBe(0);
    expect(block?.body).toBe('title: Hello\ntags: [a, b]');
    expect(markdown.slice(0, block!.end)).toBe('---\ntitle: Hello\ntags: [a, b]\n---');
    expect(markdown.slice(block!.end)).toBe('\n\n# Body');
  });

  it('解析 TOML 块', () => {
    const markdown = '+++\ntitle = "Hello"\ntags = ["a", "b"]\n+++\n\nBody';
    const parsed = parseFrontmatter(markdown);
    expect(parsed?.block.format).toBe('toml');
    expect(parsed?.fields).toEqual([
      { key: 'title', kind: 'text', value: 'Hello' },
      { key: 'tags', kind: 'list', value: ['a', 'b'] },
    ]);
  });

  it('开头有注释或空行时仍识别 frontmatter，不重复插入空块', () => {
    const withComment = '---\n# 说明\ntitle: 手册\n---\n\n正文\n';
    expect(parseFrontmatter(withComment)?.fields).toEqual([
      { key: 'title', kind: 'text', value: '手册' },
    ]);
    expect(ensureFrontmatter(withComment)).toBe(withComment);
    const withBlank = '---\n\ntitle: 手册\n---\n';
    expect(parseFrontmatter(withBlank)?.fields).toEqual([
      { key: 'title', kind: 'text', value: '手册' },
    ]);
    // 普通分隔线包围的标题不应误判为 frontmatter
    expect(parseFrontmatter('---\n# 标题\n---\n')).toBeNull();
  });

  it('空块被识别且没有字段', () => {
    const parsed = parseFrontmatter('---\n---\n\nbody');
    expect(parsed?.block.body).toBe('');
    expect(parsed?.fields).toEqual([]);
  });

  it('没有 frontmatter 时返回 null', () => {
    expect(findFrontmatterBlock('# 标题\n\n正文')).toBeNull();
    expect(findFrontmatterBlock('正文\n---\ntitle: x\n---')).toBeNull();
    expect(parseFrontmatter('---\ntitle: x\n')).toBeNull();
    expect(findFrontmatterBlock('---\n普通文本\n---')).toBeNull();
  });

  it('解析列表字段与内联数组并保持键顺序', () => {
    const markdown = [
      '---',
      'title: Doc',
      'tags:',
      '  - one',
      '  - two',
      'authors: [alice, bob]',
      'draft: true',
      '---',
    ].join('\n');
    const parsed = parseFrontmatter(markdown);
    expect(parsed?.fields.map((field) => field.key)).toEqual(['title', 'tags', 'authors', 'draft']);
    expect(parsed?.fields[1]).toEqual({ key: 'tags', kind: 'list', value: ['one', 'two'] });
    expect(parsed?.fields[2]).toEqual({ key: 'authors', kind: 'list', value: ['alice', 'bob'] });
    expect(parsed?.fields[3]).toEqual({ key: 'draft', kind: 'text', value: 'true' });
  });
});

describe('quoteYamlScalar / serializeFieldValue', () => {
  it('安全字符串原样输出，特殊字符加引号并转义', () => {
    expect(quoteYamlScalar('hello')).toBe('hello');
    expect(quoteYamlScalar('2024-01-01')).toBe('2024-01-01');
    expect(quoteYamlScalar('has space')).toBe('has space');
    expect(quoteYamlScalar('true')).toBe('"true"');
    expect(quoteYamlScalar('null')).toBe('"null"');
    expect(quoteYamlScalar('123')).toBe('"123"');
    expect(quoteYamlScalar('-dash')).toBe('"-dash"');
    expect(quoteYamlScalar(' padded ')).toBe('" padded "');
    expect(quoteYamlScalar('a: b')).toBe('"a: b"');
    expect(quoteYamlScalar('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteYamlScalar('back\\slash')).toBe('"back\\\\slash"');
    expect(quoteYamlScalar('line1\nline2')).toBe('"line1\\nline2"');
    expect(quoteYamlScalar('')).toBe('""');
    expect(quoteYamlScalar('#tag')).toBe('"#tag"');
  });

  it('序列化 YAML/TOML 的 text 与 list', () => {
    expect(serializeFieldValue('yaml', 'text', 'value')).toBe('value');
    expect(serializeFieldValue('yaml', 'text', 'a: b')).toBe('"a: b"');
    expect(serializeFieldValue('yaml', 'list', ['a', 'b c'])).toBe('[a, b c]');
    expect(serializeFieldValue('yaml', 'list', ['a,b'])).toBe('["a,b"]');
    expect(serializeFieldValue('toml', 'text', 'value')).toBe('"value"');
    expect(serializeFieldValue('toml', 'text', 'a"b')).toBe('"a\\"b"');
    expect(serializeFieldValue('toml', 'list', ['a', 'b'])).toBe('["a", "b"]');
  });
});

describe('setFrontmatterField / removeFrontmatterField', () => {
  const base = '---\ntitle: Old\ntags: [a, b]\n---\n\n# Body';

  it('更新已有字段并保留其他内容', () => {
    expect(setFrontmatterField(base, 'title', 'New')).toBe(
      '---\ntitle: New\ntags: [a, b]\n---\n\n# Body',
    );
    expect(setFrontmatterField(base, 'tags', ['x', 'y'])).toBe(
      '---\ntitle: Old\ntags: [x, y]\n---\n\n# Body',
    );
  });

  it('新增标题、日期与自定义字段到闭合分隔符之前', () => {
    const doc = '---\ntitle: Old\n---\nbody';
    expect(setFrontmatterField(doc, 'date', '2024-01-01')).toBe(
      '---\ntitle: Old\ndate: 2024-01-01\n---\nbody',
    );
    expect(setFrontmatterField(doc, 'author', 'Alice')).toBe(
      '---\ntitle: Old\nauthor: Alice\n---\nbody',
    );
  });

  it('空块追加字段', () => {
    expect(setFrontmatterField('---\n---\nbody', 'title', 'Hi')).toBe('---\ntitle: Hi\n---\nbody');
  });

  it('空值删除字段，removeFrontmatterField 等价于传空字符串', () => {
    expect(setFrontmatterField(base, 'title', '')).toBe('---\ntags: [a, b]\n---\n\n# Body');
    expect(setFrontmatterField(base, 'tags', [])).toBe('---\ntitle: Old\n---\n\n# Body');
    expect(removeFrontmatterField(base, 'title')).toBe('---\ntags: [a, b]\n---\n\n# Body');
    expect(removeFrontmatterField(base, 'missing')).toBe(base);
  });

  it('删除或替换键时清理旧列表续行', () => {
    const doc = '---\ntags:\n  - a\n  - b\ntitle: x\n---\n';
    expect(setFrontmatterField(doc, 'tags', 'text')).toBe('---\ntags: text\ntitle: x\n---\n');
    expect(setFrontmatterField(doc, 'tags', ['c'])).toBe('---\ntags: [c]\ntitle: x\n---\n');
    expect(removeFrontmatterField(doc, 'tags')).toBe('---\ntitle: x\n---\n');
  });

  it('特殊字符写入时使用引号', () => {
    expect(setFrontmatterField(base, 'title', 'a: b')).toBe(
      '---\ntitle: "a: b"\ntags: [a, b]\n---\n\n# Body',
    );
    expect(setFrontmatterField(base, 'tags', ['hello world', 'x,y'])).toBe(
      '---\ntitle: Old\ntags: [hello world, "x,y"]\n---\n\n# Body',
    );
  });

  it('保留注释、未知行与嵌套结构', () => {
    const doc = [
      '---',
      'title: a',
      '# 顶部注释',
      'nested:',
      '  child: 1',
      '  - item',
      '---',
      'content',
    ].join('\n');
    const next = setFrontmatterField(doc, 'title', 'b');
    expect(next).toBe(
      ['---', 'title: b', '# 顶部注释', 'nested:', '  child: 1', '  - item', '---', 'content'].join(
        '\n',
      ),
    );
  });

  it('键名中的正则特殊字符按字面匹配', () => {
    const doc = '---\na.b: one\naxb: two\n---\n';
    expect(setFrontmatterField(doc, 'a.b', 'changed')).toBe('---\na.b: changed\naxb: two\n---\n');
  });

  it('无 frontmatter 时按需创建，删除则返回原串', () => {
    expect(setFrontmatterField('# Doc', 'title', 'Hi')).toBe('---\ntitle: Hi\n---\n\n# Doc');
    expect(setFrontmatterField('', 'title', 'Hi')).toBe('---\ntitle: Hi\n---\n');
    expect(setFrontmatterField('# Doc', 'title', '')).toBe('# Doc');
    expect(setFrontmatterField('# Doc', 'title', 'Hi', 'toml')).toBe(
      '+++\ntitle = "Hi"\n+++\n\n# Doc',
    );
  });

  it('TOML 块使用 = 语法更新字段', () => {
    const doc = '+++\ntitle = "Old"\n+++\nbody';
    expect(setFrontmatterField(doc, 'title', 'New')).toBe('+++\ntitle = "New"\n+++\nbody');
    expect(setFrontmatterField(doc, 'tags', ['a', 'b'])).toBe(
      '+++\ntitle = "Old"\ntags = ["a", "b"]\n+++\nbody',
    );
  });
});

describe('ensureFrontmatter', () => {
  it('已有 frontmatter 原样返回', () => {
    const doc = '---\ntitle: x\n---\nbody';
    expect(ensureFrontmatter(doc)).toBe(doc);
  });

  it('空文档插入空块', () => {
    expect(ensureFrontmatter('')).toBe('---\n---\n');
  });

  it('已有内容时在块后保留空行', () => {
    expect(ensureFrontmatter('# Doc')).toBe('---\n---\n\n# Doc');
  });
});

describe('minimalEdit', () => {
  it('相同文本返回 null', () => {
    expect(minimalEdit('abc', 'abc')).toBeNull();
    expect(minimalEdit('', '')).toBeNull();
  });

  it('计算公共前缀与后缀', () => {
    expect(minimalEdit('hello world', 'hello brave world')).toEqual({
      from: 6,
      to: 6,
      insert: 'brave ',
    });
    expect(minimalEdit('abc', 'axc')).toEqual({ from: 1, to: 2, insert: 'x' });
    expect(minimalEdit('abc', 'ac')).toEqual({ from: 1, to: 2, insert: '' });
    expect(minimalEdit('abc', 'abcd')).toEqual({ from: 3, to: 3, insert: 'd' });
    expect(minimalEdit('abc', 'xbc')).toEqual({ from: 0, to: 1, insert: 'x' });
  });

  it('不拆开代理对', () => {
    const oldText = 'a😀b';
    const newText = 'a😁b';
    const edit = minimalEdit(oldText, newText);
    expect(edit).toEqual({ from: 1, to: 3, insert: '😁' });
    const rebuilt = oldText.slice(0, edit!.from) + edit!.insert + oldText.slice(edit!.to);
    expect(rebuilt).toBe(newText);
  });

  it('代理对位于公共前缀/后缀时保持完整', () => {
    expect(minimalEdit('😀a', '😀b')).toEqual({ from: 2, to: 3, insert: 'b' });
    expect(minimalEdit('a😀', 'b😀')).toEqual({ from: 0, to: 1, insert: 'b' });
  });
});
