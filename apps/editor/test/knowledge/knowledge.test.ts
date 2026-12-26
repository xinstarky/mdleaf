import { describe, expect, it } from 'vitest';
import knowledgeScanFixture from '../../../../tooling/test-utils/fixtures/knowledge-scan.json' with {
  type: 'json',
};
import {
  collectDocumentTags,
  createKnowledgeIndex,
  type KnowledgeEntry,
  normalizeTag,
  parseDocumentKnowledge,
  parseWikiLinks,
} from '../../src/knowledge/knowledge.js';

function entry(overrides: Partial<KnowledgeEntry> & { path: string }): KnowledgeEntry {
  return {
    title: '',
    tags: [],
    links: [],
    ...overrides,
  };
}

describe('normalizeTag', () => {
  it('去掉开头 #、裁剪并合并空白', () => {
    expect(normalizeTag('  #tag  ')).toBe('tag');
    expect(normalizeTag('#  foo   bar ')).toBe('foo bar');
    expect(normalizeTag('plain')).toBe('plain');
    expect(normalizeTag('   #   ')).toBe('');
    expect(normalizeTag('')).toBe('');
  });
});

describe('collectDocumentTags', () => {
  it('解析 frontmatter 列表、内联标签并跳过代码围栏', () => {
    const markdown = [
      '---',
      'title: 笔记',
      'tags:',
      '  - alpha',
      '  - "#Beta"',
      '---',
      '',
      '# 标题',
      '',
      '正文 #内联 与 #alpha。',
      '',
      '```md',
      '# 代码块里的标题',
      '#假标签',
      '```',
      '~~~',
      '#也不是标签',
      '~~~',
      '结尾 #Alpha',
    ].join('\n');
    expect(collectDocumentTags(markdown)).toEqual(['alpha', 'Beta', '内联', 'Alpha']);
  });

  it('支持内联数组与空白/逗号分隔的 frontmatter 标签', () => {
    expect(collectDocumentTags('---\ntags: [one, "#two"]\n---\n正文\n')).toEqual(['one', 'two']);
    expect(collectDocumentTags('+++\ntag: one, two three\n+++\n正文\n')).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('不把 # 后接空格的标题当标签', () => {
    expect(collectDocumentTags('# 标题\n\n## 小节\n\n正文 #real')).toEqual(['real']);
  });

  it('没有 frontmatter 时也能解析正文标签', () => {
    expect(collectDocumentTags('abc #tag，x #中文/路径-y')).toEqual(['tag', '中文/路径-y']);
  });
});

describe('parseWikiLinks', () => {
  it('提取目标、去掉别名与小节、去重并跳过代码围栏', () => {
    const markdown = [
      '正文 [[Alpha]]、[[Beta|别名]]、[[Gamma#小节|别名]]、[[Alpha#其他]]。',
      '```',
      '[[忽略]]',
      '```',
      '结尾 [[Alpha]]',
    ].join('\n');
    expect(parseWikiLinks(markdown)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('忽略空目标与空白', () => {
    expect(parseWikiLinks('[[]] [[ ]] [[#小节]] [[  |别名]]')).toEqual([]);
  });
});

describe('shared knowledge conformance corpus', () => {
  it('与桌面端 Rust 解析器遵守同一组标题、标签与双链规则', () => {
    for (const testCase of knowledgeScanFixture.cases) {
      expect(parseDocumentKnowledge(testCase.markdown, testCase.path), testCase.name).toEqual({
        title: testCase.title,
        tags: testCase.tags,
        links: testCase.links,
      });
    }
  });
});

describe('createKnowledgeIndex', () => {
  const root = 'C:\\Docs';
  const alpha = entry({
    path: 'C:\\Docs\\notes\\Alpha.md',
    title: 'Alpha Note',
    tags: ['project', 'TypeScript'],
    links: ['Beta', 'notes/Gamma#part', 'Alpha'],
  });
  const beta = entry({
    path: 'C:\\Docs\\Beta.md',
    title: 'Beta',
    tags: ['Project', '#misc'],
    links: ['alpha'],
  });
  const gamma = entry({
    path: 'C:\\Docs\\notes\\Gamma.markdown',
    title: 'Gamma',
    tags: ['typescript'],
    links: [],
  });
  const isolated = entry({
    path: 'C:\\Docs\\deep\\folder\\Dup.md',
    title: 'Dup Title',
    tags: ['project'],
    links: [],
  });
  const index = createKnowledgeIndex([alpha, beta, gamma, isolated], root);

  it('resolveLink 按相对路径、文件名、标题与路径后缀依次匹配', () => {
    expect(index.resolveLink('notes/Alpha')?.path).toBe(alpha.path);
    expect(index.resolveLink('notes\\Alpha.md')?.path).toBe(alpha.path);
    expect(index.resolveLink('./notes/Alpha.MD')?.path).toBe(alpha.path);
    expect(index.resolveLink('NOTES/ALPHA')?.path).toBe(alpha.path);
    expect(index.resolveLink('Beta.markdown')?.path).toBe(beta.path);
    expect(index.resolveLink('alpha note')?.path).toBe(alpha.path);
    expect(index.resolveLink('deep/folder/Dup')?.path).toBe(isolated.path);
    expect(index.resolveLink('folder/Dup.md')?.path).toBe(isolated.path);
    expect(index.resolveLink('missing')).toBeNull();
    expect(index.resolveLink('   ')).toBeNull();
  });

  it('resolveLink 同名文件按排序取首个', () => {
    const sameTitle = [
      entry({ path: '/docs/b/Note.md', title: 'Note' }),
      entry({ path: '/docs/a/Note.md', title: 'Note' }),
      entry({ path: '/docs/c/Other.md', title: 'Note' }),
    ];
    const sameIndex = createKnowledgeIndex(sameTitle, '/docs');
    expect(sameIndex.resolveLink('Note')?.path).toBe('/docs/a/Note.md');
    expect(sameIndex.resolveLink('c/Other')?.path).toBe('/docs/c/Other.md');
  });

  it('resolveLink 依据来源文档解析同目录与相对路径链接', () => {
    const entries = [
      entry({ path: 'C:\\Docs\\a\\Note.md', title: 'A' }),
      entry({ path: 'C:\\Docs\\b\\Note.md', title: 'B' }),
      entry({ path: 'C:\\Docs\\b\\index.md', title: 'Index' }),
      entry({ path: 'C:\\Docs\\top.md', title: 'Top' }),
    ];
    const local = createKnowledgeIndex(entries, 'C:\\Docs');
    expect(local.resolveLink('Note', 'C:\\Docs\\b\\index.md')?.path).toBe('C:\\Docs\\b\\Note.md');
    expect(local.resolveLink('./Note', 'C:\\Docs\\a\\index.md')?.path).toBe('C:\\Docs\\a\\Note.md');
    expect(local.resolveLink('../top', 'C:\\Docs\\b\\index.md')?.path).toBe('C:\\Docs\\top.md');
    // 越出根目录的相对路径不回退到全局匹配
    expect(local.resolveLink('../../top', 'C:\\Docs\\b\\index.md')).toBeNull();
  });

  it('解析结果为自身时返回自身', () => {
    expect(index.resolveLink('Alpha', alpha.path)?.path).toBe(alpha.path);
  });

  it('backlinks 返回链接指向当前文档的其他文档并忽略自身', () => {
    const alphaLinks = index.backlinks(alpha.path);
    expect(alphaLinks.map((item) => item.path)).toEqual([beta.path]);
    const betaLinks = index.backlinks('C:/DOCS/BETA.MD');
    expect(betaLinks.map((item) => item.path)).toEqual([alpha.path]);
    expect(index.backlinks(gamma.path)).toEqual([]);
    expect(index.backlinks('/not/in/index.md')).toEqual([]);
  });

  it('tagGroups 忽略大小写合并、保留首个写法并按数量与名称排序', () => {
    const groups = index.tagGroups();
    expect(groups.map((group) => [group.tag, group.entries.length])).toEqual([
      ['project', 3],
      ['TypeScript', 2],
      ['misc', 1],
    ]);
    expect(groups[0]?.entries.map((item) => item.path)).toEqual([
      alpha.path,
      beta.path,
      isolated.path,
    ]);
    expect(groups[1]?.entries.map((item) => item.path)).toEqual([alpha.path, gamma.path]);
  });
});
