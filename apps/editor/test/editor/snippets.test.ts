// @vitest-environment happy-dom
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import {
  matchSnippetTrigger,
  SNIPPETS,
  snippetCompletionSource,
} from '../../src/editor/snippets.js';
import { setUiLanguage } from '../../src/shared/i18n.js';

afterEach(() => {
  setUiLanguage('zh');
});

function contextAt(doc: string, pos: number, explicit = false): CompletionContext {
  const state = EditorState.create({ doc });
  return new CompletionContext(state, pos, explicit);
}

describe('Markdown 片段表', () => {
  it('包含要求的触发词且不重复', () => {
    const triggers = SNIPPETS.map((snippet) => snippet.trigger);
    expect(triggers).toEqual([
      ':note',
      ':tip',
      ':warning',
      ':danger',
      ':toc',
      ':math',
      ':mermaid',
      ':code',
      ':task',
      ':table',
      ':frontmatter',
      ':footnote',
      ':link',
      ':image',
    ]);
    expect(new Set(triggers).size).toBe(triggers.length);
    for (const snippet of SNIPPETS) {
      expect(snippet.label).toBe(snippet.trigger);
      expect(snippet.keyword).toBe(snippet.trigger.slice(1));
      expect(snippet.detailKey.length).toBeGreaterThan(0);
      expect(snippet.template.length).toBeGreaterThan(0);
    }
  });

  it('关键模板包含正确的 Markdown 结构', () => {
    const templateOf = (keyword: string): string =>
      SNIPPETS.find((snippet) => snippet.keyword === keyword)?.template ?? '';

    expect(templateOf('note')).toContain(':::note');
    expect(templateOf('note')).toContain(`${'$'}{标题}`);
    expect(templateOf('tip')).toContain(':::tip');
    expect(templateOf('warning')).toContain(':::warning');
    expect(templateOf('danger')).toContain(':::danger');
    expect(templateOf('toc')).toBe('[[toc]]');
    expect(templateOf('math')).toBe(`$$\n${'$'}{}\n$$`);
    expect(templateOf('mermaid')).toContain('```mermaid');
    expect(templateOf('mermaid')).toContain('flowchart LR');
    expect(templateOf('code')).toContain(`\`\`\`\n${'$'}{}\n\`\`\``);
    expect(templateOf('task')).toContain('- [ ] ');
    expect(templateOf('table')).toContain('| --- | --- | --- |');
    expect(templateOf('table').split('\n')).toHaveLength(4);
    expect(templateOf('frontmatter')).toContain('title:');
    expect(templateOf('frontmatter')).toMatch(/^---\n/);
    expect(templateOf('footnote')).toContain('[^1]:');
    expect(templateOf('link')).toContain('](https://)');
    expect(templateOf('image')).toMatch(/^!\[/);
  });
});

describe('matchSnippetTrigger', () => {
  it('行首触发', () => {
    expect(matchSnippetTrigger(':no')).toEqual({ query: 'no', fromOffset: 0 });
    expect(matchSnippetTrigger(':')).toEqual({ query: '', fromOffset: 0 });
    expect(matchSnippetTrigger(':front-matter')).toEqual({
      query: 'front-matter',
      fromOffset: 0,
    });
  });

  it('空白、括号等非单词字符后触发', () => {
    expect(matchSnippetTrigger('hello :war')).toEqual({ query: 'war', fromOffset: 6 });
    expect(matchSnippetTrigger('(:no')).toEqual({ query: 'no', fromOffset: 1 });
    expect(matchSnippetTrigger('[x] :table')).toEqual({ query: 'table', fromOffset: 4 });
    expect(matchSnippetTrigger('- :task')).toEqual({ query: 'task', fromOffset: 2 });
  });

  it('只在当前行内匹配', () => {
    expect(matchSnippetTrigger('first line\n:note')).toEqual({ query: 'note', fromOffset: 11 });
    expect(matchSnippetTrigger('first\r\n:tip')).toEqual({ query: 'tip', fromOffset: 7 });
    expect(matchSnippetTrigger('foo :no\nbar')).toBeNull();
    expect(matchSnippetTrigger(':note\n')).toBeNull();
  });

  it('单词中间与中文之后不触发', () => {
    expect(matchSnippetTrigger('foo:no')).toBeNull();
    expect(matchSnippetTrigger('abc:note')).toBeNull();
    expect(matchSnippetTrigger('你好:no')).toBeNull();
    expect(matchSnippetTrigger('A1_:no')).toBeNull();
  });

  it('多个冒号不触发', () => {
    expect(matchSnippetTrigger('::no')).toBeNull();
    expect(matchSnippetTrigger(':::note')).toBeNull();
    expect(matchSnippetTrigger('a ::no')).toBeNull();
  });

  it('冒号后有非法字符时仍返回空查询或 null', () => {
    expect(matchSnippetTrigger('a:no!')).toBeNull();
    expect(matchSnippetTrigger('a:no ')).toBeNull();
    expect(matchSnippetTrigger('')).toBeNull();
  });
});

describe('snippetCompletionSource', () => {
  it('匹配触发词时返回按前缀过滤的片段', () => {
    const result = snippetCompletionSource(contextAt(':no', 3));
    expect(result).not.toBeNull();
    expect(result?.from).toBe(0);
    expect(result?.options.map((option) => option.label)).toEqual([':note']);
    expect(result?.options[0]?.type).toBe('snippet');
    expect(result?.options[0]?.detail).toBe('提示块（note）');
    expect(typeof result?.options[0]?.apply).toBe('function');
  });

  it('空格后的触发词 from 指向冒号位置', () => {
    const result = snippetCompletionSource(contextAt('hello :war', 10));
    expect(result?.from).toBe(6);
    expect(result?.options.map((option) => option.label)).toEqual([':warning']);
  });

  it('空查询列出全部片段', () => {
    const result = snippetCompletionSource(contextAt(':', 1));
    expect(result?.from).toBe(0);
    expect(result?.options).toHaveLength(SNIPPETS.length);
  });

  it('第二行的触发词 from 计算正确', () => {
    const doc = 'intro\n:tab';
    const result = snippetCompletionSource(contextAt(doc, doc.length));
    expect(result?.from).toBe(6);
    expect(result?.options.map((option) => option.label)).toEqual([':table']);
  });

  it('不匹配且非 explicit 时返回 null', () => {
    expect(snippetCompletionSource(contextAt('hello world', 11))).toBeNull();
    expect(snippetCompletionSource(contextAt('foo:note', 8))).toBeNull();
    expect(snippetCompletionSource(contextAt(':zzz', 4))).toBeNull();
    expect(snippetCompletionSource(contextAt('你好:no', 5))).toBeNull();
  });

  it('explicit 时没有触发词也返回全部片段，从光标处插入', () => {
    const result = snippetCompletionSource(contextAt('hello ', 6, true));
    expect(result).not.toBeNull();
    expect(result?.from).toBe(6);
    expect(result?.options).toHaveLength(SNIPPETS.length);
  });

  it('explicit 但有不匹配的触发词前缀时仍返回 null', () => {
    expect(snippetCompletionSource(contextAt(':zzz', 4, true))).toBeNull();
  });

  it('大小写不敏感过滤', () => {
    const result = snippetCompletionSource(contextAt(':NOT', 4));
    expect(result?.options.map((option) => option.label)).toEqual([':note']);
  });

  it('detail 在生成补全项时按当前界面语言翻译', () => {
    setUiLanguage('en');
    expect(SNIPPETS.find((snippet) => snippet.keyword === 'note')?.detailKey).toBe(
      '提示块（note）',
    );
    expect(snippetCompletionSource(contextAt(':no', 3))?.options[0]?.detail).toBe('Note callout');

    setUiLanguage('zh');
    expect(snippetCompletionSource(contextAt(':no', 3))?.options[0]?.detail).toBe('提示块（note）');
  });
});
